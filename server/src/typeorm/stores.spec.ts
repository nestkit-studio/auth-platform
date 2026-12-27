import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { SessionService } from '../sessions/session.service';
import { LegalService } from '../legal/legal.service';
import { authPlatformEntities, ENTITY } from './entities';
import {
  TypeOrmConsentStore,
  TypeOrmInvitationStore,
  TypeOrmReminderStore,
  TypeOrmTwoFactorStore,
  TypeOrmLegalStore,
  TypeOrmLoginAuditStore,
  TypeOrmLoginThrottleStore,
  TypeOrmSessionStore,
  TypeOrmTokenStore,
} from './stores';

describe('TypeORM stores (sql.js)', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'sqljs', entities: authPlatformEntities, synchronize: true });
    await ds.initialize();
  });

  afterEach(() => ds.destroy());

  it('token store: one-time code end to end, replaces the previous one', async () => {
    const svc = new OneTimeTokenService(new TypeOrmTokenStore(ds), { pepper: 'test-pepper-0123456789' });
    const first = await svc.issueCode('u1', 'verify', { ttlMs: 60_000 });
    const second = await svc.issueCode('u1', 'verify', { ttlMs: 60_000 });
    if (first !== second) await expect(svc.verifyCode('u1', 'verify', first)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(svc.verifyCode('u1', 'verify', second)).resolves.toBeUndefined();
    await expect(svc.verifyCode('u1', 'verify', second)).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('token store: link token resolves its subject; attempts are counted', async () => {
    const store = new TypeOrmTokenStore(ds);
    const svc = new OneTimeTokenService(store, { pepper: 'test-pepper-0123456789', maxAttempts: 2 });
    const token = await svc.issueToken('u1', 'reset', { ttlMs: 60_000 });
    await expect(svc.verifyToken('reset', token)).resolves.toBe('u1');

    const code = await svc.issueCode('u2', 'verify', { ttlMs: 60_000 });
    const wrong = code === '000000' ? '111111' : '000000';
    await expect(svc.verifyCode('u2', 'verify', wrong)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(svc.verifyCode('u2', 'verify', wrong)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(svc.verifyCode('u2', 'verify', code)).rejects.toMatchObject({ reason: 'too_many_attempts' });
  });

  it('throttle store: locks at the limit, restarts after the lock expires, resets', async () => {
    const t = new TypeOrmLoginThrottleStore(ds);
    const now = new Date('2026-01-01T12:00:00Z');
    expect((await t.recordFailure('a', 3, 60_000, now)).lockedUntil).toBeNull();
    await t.recordFailure('a', 3, 60_000, now);
    const locked = await t.recordFailure('a', 3, 60_000, now);
    expect(locked.lockedUntil).toEqual(new Date(now.getTime() + 60_000));
    expect((await t.get('a')).lockedUntil).not.toBeNull();

    const later = new Date(now.getTime() + 61_000);
    const fresh = await t.recordFailure('a', 3, 60_000, later);
    expect(fresh).toEqual({ failures: 1, lockedUntil: null });

    await t.reset('a');
    expect(await t.get('a')).toEqual({ failures: 0, lockedUntil: null });
  });

  it('session store: rotation, reuse detection, listing and revoking', async () => {
    let now = new Date('2026-01-01T12:00:00Z');
    const svc = new SessionService(new TypeOrmSessionStore(ds), {
      pepper: 'test-pepper-0123456789',
      reuseGraceMs: 1_000,
      now: () => now,
    });
    const a = await svc.start('u1', { deviceName: 'Phone' });
    now = new Date(now.getTime() + 5_000);
    const b = await svc.rotate(a.refreshToken);
    expect(b.familyId).toBe(a.familyId);
    expect(await svc.list('u1', a.familyId)).toHaveLength(1);

    now = new Date(now.getTime() + 5_000);
    await expect(svc.rotate(a.refreshToken)).rejects.toMatchObject({ reason: 'reuse_detected' });
    await expect(svc.rotate(b.refreshToken)).rejects.toMatchObject({ reason: 'revoked' });

    const c = await svc.start('u1');
    const d = await svc.start('u1');
    await svc.revokeOthers('u1', c.familyId);
    await expect(svc.rotate(d.refreshToken)).rejects.toMatchObject({ reason: 'revoked' });
    expect(await svc.revoke('u2', c.familyId)).toBe(false);
    expect(await svc.revoke('u1', c.familyId)).toBe(true);
  });

  it('audit store: device and success tracking, newest first', async () => {
    const a = new TypeOrmLoginAuditStore(ds);
    const base = { userId: 'u1', email: 'a@b.c', method: 'password' as const, ip: null, userAgent: null };
    await a.record({ ...base, success: false, at: new Date('2026-01-01T10:00:00Z'), deviceId: 'd1' });
    expect(await a.hasAnySuccess('u1')).toBe(false);
    await a.record({ ...base, success: true, at: new Date('2026-01-01T11:00:00Z'), deviceId: 'd1' });
    await a.record({ ...base, success: true, at: new Date('2026-01-01T12:00:00Z'), deviceId: 'd2' });
    expect(await a.hasSeenDevice('u1', 'd1')).toBe(true);
    expect(await a.hasSeenDevice('u1', 'd3')).toBe(false);
    const recent = await a.recent('u1', 2);
    expect(recent.map((e) => e.deviceId)).toEqual(['d2', 'd1']);
  });

  it('legal store: latest published, consent log drives reaccept', async () => {
    const doc = (version: number, isPublished = true) => ({
      type: 'terms',
      language: 'en',
      version,
      title: `T${version}`,
      sections: JSON.stringify([{ heading: 'h', paragraphs: ['p'] }]),
      effectiveDate: '2026-01-01',
      isPublished,
    });
    await ds.getRepository(ENTITY.legalDocument).insert([doc(1), doc(2), doc(3, false)]);

    const store = new TypeOrmLegalStore(ds);
    const svc = new LegalService(store, { requiredTypes: ['terms'] });
    expect((await svc.getPublished('terms', 'en')).version).toBe(2);
    expect((await svc.getPublished('terms', 'en')).sections).toEqual([{ heading: 'h', paragraphs: ['p'] }]);
    expect((await svc.getStatus('u1')).needsReaccept).toBe(true);

    await svc.accept('u1', { terms: 2 }, { ip: '1.1.1.1' });
    expect((await svc.getStatus('u1')).needsReaccept).toBe(false);
    expect(await store.getAcceptedVersions('u1')).toEqual({ terms: 2 });
    const history = await store.listConsents('u1');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ type: 'terms', version: 2, ip: '1.1.1.1' });
    expect(history[0].acceptedAt).toBeInstanceOf(Date);
    expect(await store.listConsents('nobody')).toEqual([]);
  });

  it('consent store: upsert, log, history order, erase', async () => {
    const store = new TypeOrmConsentStore(ds);
    const t1 = new Date('2026-01-01T10:00:00Z');
    const t2 = new Date('2026-01-02T10:00:00Z');
    await store.save('user:1', [{ category: 'analytics', granted: true }, { category: 'ads', granted: false }], t1, { ip: '1.1.1.1' });
    await store.save('user:1', [{ category: 'analytics', granted: false }], t2, { userAgent: 'UA' });
    const now = Object.fromEntries((await store.get('user:1')).map((c) => [c.category, c.granted]));
    expect(now).toEqual({ analytics: false, ads: false });
    const hist = await store.history('user:1', 10);
    expect(hist.map((h) => [h.category, h.granted])).toEqual([['analytics', false], ['ads', false], ['analytics', true]]);
    expect(hist[2].ip).toBe('1.1.1.1');
    expect(await store.history('user:1', 1)).toHaveLength(1);
    await store.save('device:x', [{ category: 'analytics', granted: true }], t1, {});
    await store.erase('user:1');
    expect(await store.get('user:1')).toEqual([]);
    expect(await store.history('user:1', 10)).toEqual([]);
    expect(await store.get('device:x')).toHaveLength(1);
  });

  it('legal admin store: insert, find, update, delete and the sections round trip', async () => {
    const store = new TypeOrmLegalStore(ds);
    const doc = { type: 'terms', language: 'en', version: 1, title: 'T', effectiveDate: '2026-01-01', isPublished: false, material: true, graceDays: 7, changeSummary: 'x', publishedAt: null, createdAt: new Date(), updatedAt: new Date(),
      sections: [{ heading: 'H', blocks: [{ type: 'table' as const, headers: ['a'], rows: [['b']] }] }] };
    await store.insert(doc);
    expect(await store.find('terms', 'en', 1)).toMatchObject({ graceDays: 7, material: true, isPublished: false, sections: doc.sections });
    expect(await store.find('terms', 'en', 2)).toBeNull();
    await store.update('terms', 'en', 1, { isPublished: true, publishedAt: new Date('2026-01-03T00:00:00Z'), title: 'T2' });
    const got = await store.find('terms', 'en', 1);
    expect(got).toMatchObject({ isPublished: true, title: 'T2' });
    expect(got!.publishedAt).toBeInstanceOf(Date);
    expect((await store.listAll())).toHaveLength(1);
    await store.delete('terms', 'en', 1);
    expect(await store.listAll()).toEqual([]);
  });
  it('invitation store: one pending row per address, single winner on respond, one mail per window, erase', async () => {
    const store = new TypeOrmInvitationStore(ds);
    const now = new Date('2026-01-01T10:00:00Z');
    const later = new Date(now.getTime() + 7 * 86_400_000);
    const base = { scopeType: 'home', scopeId: 'h1', email: 'a@example.com', invitedById: 'u1', expiresAt: later };

    const a = await store.upsertPending({ ...base, role: 'member' });
    const b = await store.upsertPending({ ...base, role: 'admin' });
    expect(b.id).toBe(a.id);
    expect((await store.listByScope({ type: 'home', id: 'h1' })).map((r) => r.role)).toEqual(['admin']);
    expect((await store.listPendingForEmail('a@example.com', now)).map((r) => r.id)).toEqual([a.id]);
    expect(await store.listPendingForEmail('a@example.com', new Date(later.getTime() + 1))).toEqual([]);

    const since = new Date(now.getTime() - 86_400_000);
    expect(await store.claimEmail(a.id, since, now)).toBe(true);
    expect(await store.claimEmail(a.id, since, now)).toBe(false);
    await store.releaseEmail(a.id);
    expect(await store.claimEmail(a.id, since, now)).toBe(true);

    const results = await Promise.all([store.respond(a.id, 'accepted', 'u2', now), store.respond(a.id, 'accepted', 'u3', now)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.respond(a.id, 'cancelled', null, now)).toBe(false);
    expect((await store.findById(a.id))!.status).toBe('accepted');
    await store.reopen(a.id);
    expect(await store.findById(a.id)).toMatchObject({ status: 'pending', acceptedById: null });

    // Скасоване запрошення звільняє місце для нового, але лист на ту саму адресу вже не піде.
    await store.respond(a.id, 'cancelled', null, now);
    const again = await store.upsertPending({ ...base, role: 'member' });
    expect(again.id).not.toBe(a.id);
    expect(await store.claimEmail(again.id, since, new Date(now.getTime() + 1000))).toBe(false);
    expect(await store.countSentSince('u1', since)).toBe(2);

    await store.eraseUser('u1', 'a@example.com');
    expect(await store.listByScope({ type: 'home', id: 'h1' })).toEqual([]);
  });
  it('reminder store: limits, gap, a single winner for concurrent claims, rollback and erase', async () => {
    const store = new TypeOrmReminderStore(ds);
    const t0 = new Date('2026-01-01T10:00:00Z');
    const t1 = new Date(t0.getTime() + 2 * 3600_000);
    const hour = 3600_000;

    const won = await Promise.all([store.claim('u1', 'k', t0, 2, hour), store.claim('u1', 'k', t0, 2, hour)]);
    expect(won.filter(Boolean)).toHaveLength(1);
    expect(await store.claim('u1', 'k', new Date(t0.getTime() + 60_000), 2, hour)).toBeNull();

    const second = await store.claim('u1', 'k', t1, 2, hour);
    expect(second).toEqual({ count: 2, previousSentAt: t0 });
    expect(await store.claim('u1', 'k', new Date(t1.getTime() + 24 * hour), 2, hour)).toBeNull();

    await store.release('u1', 'k', second!);
    expect(await store.list('u1')).toEqual([{ kind: 'k', count: 1, lastSentAt: t0 }]);
    await store.release('u1', 'k', { count: 1, previousSentAt: null });
    expect(await store.list('u1')).toEqual([]);

    await store.claim('u2', 'a', t0, 1, hour);
    await store.eraseUser('u2');
    expect(await store.list('u2')).toEqual([]);
  });
  it('two-factor store: replace on setup, activate once, one winner per step and per recovery code, erase', async () => {
    const store = new TypeOrmTwoFactorStore(ds);
    const at = new Date('2026-01-01T10:00:00Z');
    await store.save({ userId: 'u1', secret: 'enc', enabledAt: null, lastStep: null, createdAt: at });
    expect(await store.activate('u1', at, 100)).toBe(true);
    expect(await store.activate('u1', at, 101)).toBe(false);
    expect((await store.get('u1'))!.lastStep).toBe(100);

    const steps = await Promise.all([store.claimStep('u1', 101), store.claimStep('u1', 101), store.claimStep('u1', 101)]);
    expect(steps.filter(Boolean)).toHaveLength(1);
    expect(await store.claimStep('u1', 101)).toBe(false);
    expect(await store.claimStep('u1', 99)).toBe(false);

    await store.saveRecovery('u1', ['a', 'b', 'c']);
    expect(await store.countRecovery('u1')).toBe(3);
    const used = await Promise.all([store.consumeRecovery('u1', 'a'), store.consumeRecovery('u1', 'a')]);
    expect(used.filter(Boolean)).toHaveLength(1);
    expect(await store.consumeRecovery('u1', 'zzz')).toBe(false);
    expect(await store.countRecovery('u1')).toBe(2);

    // A new setup throws away the old secret and every old recovery code.
    await store.save({ userId: 'u1', secret: 'enc2', enabledAt: null, lastStep: null, createdAt: at });
    expect(await store.countRecovery('u1')).toBe(0);
    expect((await store.get('u1'))!.secret).toBe('enc2');

    await store.saveRecovery('u1', ['x']);
    await store.delete('u1');
    expect(await store.get('u1')).toBeNull();
    expect(await store.countRecovery('u1')).toBe(0);
  });
});
