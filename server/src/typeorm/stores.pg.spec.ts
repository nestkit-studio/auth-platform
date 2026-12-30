import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { SessionService } from '../sessions/session.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { createAuthPlatform } from '../http/create-auth-platform';
import { fakeHasher, MemoryMail, MemoryUserStore } from '../testing/memory';
import { createAuthPlatformEntities } from './entities';
import { TypeOrmConsentStore, TypeOrmLoginAuditStore, typeOrmStores, TypeOrmInvitationStore, TypeOrmLegalStore, TypeOrmReminderStore, TypeOrmTwoFactorStore, TypeOrmLoginThrottleStore, TypeOrmSessionStore, TypeOrmSocialTokenStore, TypeOrmTokenStore } from './stores';

/**
 * Справжній Postgres. Запуск:
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=test -e POSTGRES_DB=authcore postgres:16
 *   AUTH_PG_URL=postgres://postgres:test@localhost:55432/authcore pnpm test stores.pg
 * Без змінної тести пропускаються.
 */
const url = process.env.AUTH_PG_URL;
const d = url ? describe : describe.skip;

d('TypeORM stores on Postgres', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      url,
      entities: createAuthPlatformEntities({ dateType: 'timestamptz' }),
      synchronize: true,
      dropSchema: true,
    });
    await ds.initialize();
  });
  afterAll(() => ds?.destroy());

  it('only one of many parallel refreshes with the same token succeeds', async () => {
    const svc = new SessionService(new TypeOrmSessionStore(ds), { pepper: 'test-pepper-0123456789' });
    const { refreshToken } = await svc.start('u1');
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => svc.rotate(refreshToken)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const reasons = results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.reason);
    expect(new Set(reasons)).toEqual(new Set(['rotated_recently']));
  });

  it('parallel failed logins are all counted and the lock engages exactly at the limit', async () => {
    const t = new TypeOrmLoginThrottleStore(ds);
    const now = new Date();
    await Promise.all(Array.from({ length: 20 }, () => t.recordFailure('race@x.com', 5, 60_000, now)));
    const state = await t.get('race@x.com');
    expect(state.failures).toBe(20);
    expect(state.lockedUntil).not.toBeNull();
  });

  it('parallel code issuing for one subject never violates the primary key', async () => {
    const svc = new OneTimeTokenService(new TypeOrmTokenStore(ds), { pepper: 'test-pepper-0123456789' });
    const results = await Promise.allSettled(Array.from({ length: 15 }, () => svc.issueCode('u9', 'verify', { ttlMs: 60_000 })));
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    const codes = results.map((r) => (r as PromiseFulfilledResult<string>).value);
    const winners = await Promise.allSettled(codes.map((c) => svc.verifyCode('u9', 'verify', c)));
    expect(winners.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('timestamps survive a round trip regardless of the session time zone', async () => {
    const store = new TypeOrmTokenStore(ds);
    const at = new Date('2026-06-15T23:30:00.000Z');
    await store.put({ subject: 'tz', purpose: 'p', tokenHash: 'h', expiresAt: at, issuedAt: at, attempts: 0 });
    await ds.query(`SET TIME ZONE 'Pacific/Auckland'`);
    expect((await store.find('tz', 'p'))?.expiresAt.toISOString()).toBe(at.toISOString());
    await ds.query(`SET TIME ZONE 'UTC'`);
  });

  it('social token store upserts and deletes', async () => {
    const s = new TypeOrmSocialTokenStore(ds);
    await s.save('u1', 'apple', 'cipher-1');
    await s.save('u1', 'apple', 'cipher-2');
    expect(await s.get('u1', 'apple')).toBe('cipher-2');
    await s.delete('u1', 'apple');
    expect(await s.get('u1', 'apple')).toBeNull();
  });

  it('parallel consent changes for one subject never collide', async () => {
    const store = new TypeOrmConsentStore(ds);
    const at = new Date();
    await Promise.all(Array.from({ length: 12 }, (_, i) => store.save('user:race', [{ category: 'analytics', granted: i % 2 === 0 }], at, {})));
    expect(await store.get('user:race')).toHaveLength(1);
    expect(await store.history('user:race', 50)).toHaveLength(12);
  });

  it('legal admin store round-trips sections and timestamps in every time zone', async () => {
    const store = new TypeOrmLegalStore(ds);
    const at = new Date('2026-06-15T23:30:00.000Z');
    await store.insert({ type: 'privacy', language: 'uk', version: 1, title: 'П', effectiveDate: '2026-06-16', isPublished: true, material: false, graceDays: 14, changeSummary: 'змінили', publishedAt: at, createdAt: at, updatedAt: at,
      sections: [{ heading: 'Розділ', blocks: [{ type: 'bullets', items: ['а', 'б'] }] }] });
    await ds.query(`SET TIME ZONE 'Pacific/Auckland'`);
    const got = await store.find('privacy', 'uk', 1);
    await ds.query(`SET TIME ZONE 'UTC'`);
    expect(got).toMatchObject({ material: false, graceDays: 14, changeSummary: 'змінили' });
    expect(got!.publishedAt!.toISOString()).toBe(at.toISOString());
    expect(got!.sections[0].blocks[0]).toEqual({ type: 'bullets', items: ['а', 'б'] });
  });
  it('twenty parallel invitations to one address leave a single pending row, and one accept wins', async () => {
    const store = new TypeOrmInvitationStore(ds);
    const d = { scopeType: 'home', scopeId: 'h9', email: 'p@example.com', invitedById: 'u1', expiresAt: new Date(Date.now() + 86_400_000), role: 'member' };
    const rows = await Promise.all(Array.from({ length: 20 }, () => store.upsertPending(d)));
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    expect(await store.listByScope({ type: 'home', id: 'h9' })).toHaveLength(1);
    const won = await Promise.all(Array.from({ length: 20 }, (_, i) => store.respond(rows[0].id, 'accepted', `u${i}`, new Date())));
    expect(won.filter(Boolean)).toHaveLength(1);
  });

  it('twenty parallel verifications of one code or link token let exactly one through', async () => {
    const svc = new OneTimeTokenService(new TypeOrmTokenStore(ds), { pepper: 'test-pepper-0123456789' });
    const code = await svc.issueCode('race-1', 'verify', { ttlMs: 60_000 });
    const byCode = await Promise.allSettled(Array.from({ length: 20 }, () => svc.verifyCode('race-1', 'verify', code)));
    expect(byCode.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const token = await svc.issueToken('race-2', 'reset', { ttlMs: 60_000 });
    const byToken = await Promise.allSettled(Array.from({ length: 20 }, () => svc.verifyToken('reset', token)));
    expect(byToken.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('twenty parallel reminder claims send once', async () => {
    const store = new TypeOrmReminderStore(ds);
    const won = await Promise.all(Array.from({ length: 20 }, () => store.claim('n1', 'verify-email', new Date(), 1, 3_600_000)));
    expect(won.filter(Boolean)).toHaveLength(1);
  });
  it('twenty parallel uses of one TOTP step and one recovery code let one through', async () => {
    const store = new TypeOrmTwoFactorStore(ds);
    await store.save({ userId: 'tf1', secret: 'enc', enabledAt: new Date(), lastStep: 10, createdAt: new Date() });
    const steps = await Promise.all(Array.from({ length: 20 }, () => store.claimStep('tf1', 11)));
    expect(steps.filter(Boolean)).toHaveLength(1);
    await store.saveRecovery('tf1', ['h1']);
    const codes = await Promise.all(Array.from({ length: 20 }, () => store.consumeRecovery('tf1', 'h1')));
    expect(codes.filter(Boolean)).toHaveLength(1);
  });

  it('createAuthPlatform over typeOrmStores: register, confirm, refresh, sign out and the one-time use of a refresh token on real tables', async () => {
    const mail = new MemoryMail();
    const p = createAuthPlatform({
      stores: typeOrmStores(ds),
      users: new MemoryUserStore(),
      hasher: fakeHasher,
      mail,
      secrets: { jwt: 'j'.repeat(40), sessionPepper: 'session-pepper-0123456789', tokenPepper: 'token-pepper-0123456789' },
      auth: { supportedLocales: ['en'] },
    });
    await p.auth.register({ email: 'stack@example.com', password: 'password1' });
    const first = await p.auth.verifyEmailWithCode('stack@example.com', mail.sent.at(-1)!.params.code!);
    const { userId, sid } = await p.issuer.verifyAccess(first.accessToken);
    expect(userId).toBeTruthy();

    const old = first.refreshToken!;
    const next = await p.issuer.refresh(old);
    expect(next.refreshToken).not.toBe(old);
    await expect(p.issuer.refresh(old)).rejects.toMatchObject({ reason: expect.stringMatching(/reuse|rotated|revoked/) });

    await p.auth.logout(userId, sid);
    await expect(p.issuer.verifyAccess(next.accessToken)).rejects.toThrow();
  });

  it('erasing an account deletes its session rows and its sign-in log (also the failed attempts under its email), not the others', async () => {
    const svc = new SessionService(new TypeOrmSessionStore(ds), { pepper: 'test-pepper-0123456789' });
    await svc.start('gone', { ip: '1.1.1.1', deviceName: 'Phone' });
    await svc.start('gone');
    await svc.start('stays');
    await svc.purgeUser('gone');
    expect(await ds.query(`SELECT 1 FROM "auth_core_sessions" WHERE "userId" = 'gone'`)).toHaveLength(0);
    expect((await ds.query(`SELECT 1 FROM "auth_core_sessions" WHERE "userId" = 'stays'`)).length).toBeGreaterThan(0);

    const audit = new TypeOrmLoginAuditStore(ds);
    const at = new Date();
    await audit.record({ userId: 'gone', email: 'gone@x.com', method: 'password', success: true, at, ip: '1.1.1.1', userAgent: 'ua', deviceId: 'd' });
    await audit.record({ userId: null, email: 'gone@x.com', method: 'password', success: false, at, ip: '2.2.2.2', userAgent: null, deviceId: null });
    await audit.record({ userId: 'stays', email: 'stays@x.com', method: 'password', success: true, at, ip: '3.3.3.3', userAgent: null, deviceId: null });
    await audit.deleteForUser('gone', 'gone@x.com');
    expect(await ds.query(`SELECT 1 FROM "auth_core_login_events" WHERE "email" = 'gone@x.com' OR "userId" = 'gone'`)).toHaveLength(0);
    expect(await ds.query(`SELECT 1 FROM "auth_core_login_events" WHERE "userId" = 'stays'`)).toHaveLength(1);
  });
});
