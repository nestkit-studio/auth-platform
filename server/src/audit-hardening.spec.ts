import { SignJWT } from 'jose';
import { JwtSessionIssuer } from './http/jwt-session-issuer';
import { clientKey, MemoryRateLimitStore } from './http/rate-limit';
import { SessionService } from './sessions/session.service';
import { MemorySessionStore, MemoryTokenStore, MemoryTwoFactorStore } from './testing/memory';
import { OneTimeTokenService } from './tokens/one-time-token.service';
import { TwoFactorService } from './two-factor/two-factor.service';
import { randomBytes } from 'node:crypto';

const SECRET = 'a'.repeat(40);

describe('secrets that can be guessed are refused at start-up', () => {
  it('every pepper must be at least 16 characters', () => {
    for (const weak of ['', 'p', 'secret', 'fifteen-chars-x']) {
      expect(() => new SessionService(new MemorySessionStore(), { pepper: weak })).toThrow(/pepper/);
      expect(() => new OneTimeTokenService(new MemoryTokenStore(), { pepper: weak })).toThrow(/pepper/);
      expect(() => new TwoFactorService(new MemoryTwoFactorStore(), { issuer: 'a', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: weak })).toThrow(/recoveryPepper/);
    }
    expect(() => new SessionService(new MemorySessionStore(), { pepper: 'sixteen-chars-ok!' })).not.toThrow();
  });

  it('the error tells how to make a good one', () => {
    expect(() => new SessionService(new MemorySessionStore(), { pepper: 'x' })).toThrow(/openssl rand/);
  });
});

describe('the access token must be one of ours', () => {
  const issuer = () => new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: SECRET, issuer: 'app' });

  it('a token with the same secret but another type is refused', async () => {
    const key = new TextEncoder().encode(SECRET);
    const make = (typ: string) => new SignJWT({ sid: 's1' }).setProtectedHeader({ alg: 'HS256', typ }).setSubject('u1').setIssuer('app').setIssuedAt().setExpirationTime('5m').sign(key);
    const i = issuer();
    expect(await i.verifyAccess(await make('at+jwt'))).toEqual({ userId: 'u1', sid: 's1' });
    await expect(i.verifyAccess(await make('JWT'))).rejects.toThrow();
    await expect(i.verifyAccess(await make('refresh+jwt'))).rejects.toThrow();
  });

  it('a token signed with another algorithm, or none at all, is refused', async () => {
    const i = issuer();
    const none = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString('base64url')}.${Buffer.from('{"sub":"u1","sid":"s","iss":"app"}').toString('base64url')}.`;
    await expect(i.verifyAccess(none)).rejects.toThrow();
    const hs512 = await new SignJWT({ sid: 's' }).setProtectedHeader({ alg: 'HS512', typ: 'at+jwt' }).setSubject('u1').setIssuer('app').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(SECRET));
    await expect(i.verifyAccess(hs512)).rejects.toThrow();
  });
});

describe('a sign-in has an absolute lifetime', () => {
  it('refreshing does not extend it past maxSessionAgeMs, and the whole family ends', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const store = new MemorySessionStore();
    const svc = new SessionService(store, { pepper: 'test-pepper-0123456789', maxSessionAgeMs: 10 * 86_400_000, now: () => now });
    let { refreshToken, familyId } = await svc.start('u1');
    for (let day = 0; day < 9; day++) {
      now = new Date(now.getTime() + 86_400_000);
      ({ refreshToken } = await svc.rotate(refreshToken));
    }
    now = new Date(now.getTime() + 2 * 86_400_000);
    await expect(svc.rotate(refreshToken)).rejects.toMatchObject({ reason: 'expired' });
    expect(await svc.isActive(familyId)).toBe(false);
  });

  it('defaults to 180 days', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const svc = new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789', now: () => now });
    let { refreshToken } = await svc.start('u1');
    for (let i = 0; i < 6; i++) {
      now = new Date(now.getTime() + 29 * 86_400_000);
      ({ refreshToken } = await svc.rotate(refreshToken));
    }
    now = new Date(now.getTime() + 10 * 86_400_000);
    await expect(svc.rotate(refreshToken)).rejects.toMatchObject({ reason: 'expired' });
  });
});

describe('rate limits count people, not addresses', () => {
  it('IPv6 is counted per /64 and IPv4-mapped addresses as IPv4', () => {
    expect(clientKey('2001:db8:abcd:12::1')).toBe(clientKey('2001:db8:abcd:12:ffff:ffff:ffff:ffff'));
    expect(clientKey('2001:db8:abcd:12::1')).not.toBe(clientKey('2001:db8:abcd:13::1'));
    expect(clientKey('2001:DB8:abcd:0012:0:0:0:1')).toBe(clientKey('2001:db8:abcd:12::1'));
    expect(clientKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('::1')).toBe(clientKey('0:0:0:0:0:0:0:1'));
    expect(clientKey(undefined)).toBe('unknown');
    expect(clientKey('fe80::1%eth0')).toBe(clientKey('fe80::2'));
  });

  it('the in-memory store is bounded: a flood of addresses cannot grow it without limit', async () => {
    const store = new MemoryRateLimitStore(100);
    for (let i = 0; i < 1000; i++) await store.hit(`k${i}`, 60_000, 1);
    // @ts-expect-error reaching into the private map to check the bound
    expect(store.windows.size).toBeLessThanOrEqual(100);
    // The newest keys still count.
    expect(await store.hit('k999', 60_000, 2)).toMatchObject({ count: 2 });
  });
});

describe('test tools refuse to run in production', () => {
  const withEnv = async (fn: () => Promise<void>) => {
    const was = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try { await fn(); } finally { process.env.NODE_ENV = was; }
  };

  it('the fake hasher and the contract server', async () => {
    const { fakeHasher } = await import('./testing/memory');
    const { startContractServer } = await import('./testing/contract-server');
    await withEnv(async () => {
      await expect(fakeHasher.hash('x')).rejects.toThrow(/production/);
      await expect(fakeHasher.verify('x', 'h(x)')).rejects.toThrow(/production/);
      await expect(startContractServer(0)).rejects.toThrow(/production/);
    });
    expect(await fakeHasher.hash('x')).toBe('h(x)');
  });
});

describe('two-factor window', () => {
  it('is limited to two steps either side', () => {
    const mk = (window: number) => new TwoFactorService(new MemoryTwoFactorStore(), { issuer: 'a', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: 'test-pepper-0123456789', window });
    expect(() => mk(3)).toThrow(/window/);
    expect(() => mk(-1)).toThrow(/window/);
    expect(() => mk(1.5)).toThrow(/window/);
    expect(() => mk(0)).not.toThrow();
    expect(() => mk(2)).not.toThrow();
  });
});
