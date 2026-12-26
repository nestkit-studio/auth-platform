import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { SessionService } from '../sessions/session.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { createAuthCoreEntities } from './entities';
import { TypeOrmLoginThrottleStore, TypeOrmSessionStore, TypeOrmSocialTokenStore, TypeOrmTokenStore } from './stores';

/**
 * Справжній Postgres. Запуск:
 *   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=test -e POSTGRES_DB=authcore postgres:16
 *   AUTH_CORE_PG_URL=postgres://postgres:test@localhost:55432/authcore pnpm test stores.pg
 * Без змінної тести пропускаються.
 */
const url = process.env.AUTH_CORE_PG_URL;
const d = url ? describe : describe.skip;

d('TypeORM stores on Postgres', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      url,
      entities: createAuthCoreEntities({ dateType: 'timestamptz' }),
      synchronize: true,
      dropSchema: true,
    });
    await ds.initialize();
  });
  afterAll(() => ds?.destroy());

  it('only one of many parallel refreshes with the same token succeeds', async () => {
    const svc = new SessionService(new TypeOrmSessionStore(ds), { pepper: 'p' });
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
    const svc = new OneTimeTokenService(new TypeOrmTokenStore(ds), { pepper: 'p' });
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
});
