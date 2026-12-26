import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { SessionService } from '../sessions/session.service';
import { LegalService } from '../legal/legal.service';
import { authCoreEntities, ENTITY } from './entities';
import {
  TypeOrmLegalStore,
  TypeOrmLoginAuditStore,
  TypeOrmLoginThrottleStore,
  TypeOrmSessionStore,
  TypeOrmTokenStore,
} from './stores';

describe('TypeORM stores (sql.js)', () => {
  let ds: DataSource;

  beforeEach(async () => {
    ds = new DataSource({ type: 'sqljs', entities: authCoreEntities, synchronize: true });
    await ds.initialize();
  });

  afterEach(() => ds.destroy());

  it('token store: one-time code end to end, replaces the previous one', async () => {
    const svc = new OneTimeTokenService(new TypeOrmTokenStore(ds), { pepper: 'p' });
    const first = await svc.issueCode('u1', 'verify', { ttlMs: 60_000 });
    const second = await svc.issueCode('u1', 'verify', { ttlMs: 60_000 });
    if (first !== second) await expect(svc.verifyCode('u1', 'verify', first)).rejects.toMatchObject({ reason: 'invalid' });
    await expect(svc.verifyCode('u1', 'verify', second)).resolves.toBeUndefined();
    await expect(svc.verifyCode('u1', 'verify', second)).rejects.toMatchObject({ reason: 'invalid' });
  });

  it('token store: link token resolves its subject; attempts are counted', async () => {
    const store = new TypeOrmTokenStore(ds);
    const svc = new OneTimeTokenService(store, { pepper: 'p', maxAttempts: 2 });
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
      pepper: 'p',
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
});
