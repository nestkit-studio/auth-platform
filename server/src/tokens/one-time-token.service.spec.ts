import { OneTimeTokenError, OneTimeTokenService } from './one-time-token.service';
import { TokenRecord, TokenStore } from '../ports/token-store';

class MemoryTokenStore implements TokenStore {
  rows = new Map<string, TokenRecord>();
  private key = (s: string, p: string) => `${p}:${s}`;
  async put(r: TokenRecord) {
    this.rows.set(this.key(r.subject, r.purpose), r);
  }
  async find(s: string, p: string) {
    return this.rows.get(this.key(s, p)) ?? null;
  }
  async findByHash(p: string, h: string) {
    return [...this.rows.values()].find((r) => r.purpose === p && r.tokenHash === h) ?? null;
  }
  async incrementAttempts(s: string, p: string) {
    const r = this.rows.get(this.key(s, p));
    if (r) r.attempts += 1;
  }
  async delete(s: string, p: string) {
    this.rows.delete(this.key(s, p));
  }
}

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as OneTimeTokenError).reason;
  }
  return 'ok';
};

describe('OneTimeTokenService', () => {
  let now: Date;
  let store: MemoryTokenStore;
  let svc: OneTimeTokenService;
  const ttl = { ttlMs: 10 * 60_000 };

  beforeEach(() => {
    now = new Date('2026-01-01T12:00:00Z');
    store = new MemoryTokenStore();
    svc = new OneTimeTokenService(store, { pepper: 'pepper', maxAttempts: 3, now: () => now });
  });

  it('requires a pepper', () => {
    expect(() => new OneTimeTokenService(store, { pepper: '' })).toThrow();
  });

  it('issues a numeric code of the requested length and stores only its hash', async () => {
    const code = await svc.issueCode('u1', 'verify', ttl, 6);
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify([...store.rows.values()])).not.toContain(code);
  });

  it('accepts the right code once', async () => {
    const code = await svc.issueCode('u1', 'verify', ttl);
    expect(await fail(svc.verifyCode('u1', 'verify', code))).toBe('ok');
    expect(await fail(svc.verifyCode('u1', 'verify', code))).toBe('invalid');
  });

  it('rejects a wrong code and locks after max attempts', async () => {
    const code = await svc.issueCode('u1', 'verify', ttl);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await fail(svc.verifyCode('u1', 'verify', wrong))).toBe('invalid');
    expect(await fail(svc.verifyCode('u1', 'verify', wrong))).toBe('invalid');
    expect(await fail(svc.verifyCode('u1', 'verify', wrong))).toBe('invalid');
    expect(await fail(svc.verifyCode('u1', 'verify', code))).toBe('too_many_attempts');
  });

  it('expires', async () => {
    const code = await svc.issueCode('u1', 'verify', ttl);
    now = new Date(now.getTime() + 11 * 60_000);
    expect(await fail(svc.verifyCode('u1', 'verify', code))).toBe('expired');
  });

  it('does not mix purposes', async () => {
    const code = await svc.issueCode('u1', 'verify', ttl);
    expect(await fail(svc.verifyCode('u1', 'reset', code))).toBe('invalid');
  });

  it('a new code replaces the old one', async () => {
    const first = await svc.issueCode('u1', 'verify', ttl);
    const second = await svc.issueCode('u1', 'verify', ttl);
    if (first !== second) expect(await fail(svc.verifyCode('u1', 'verify', first))).toBe('invalid');
    expect(await fail(svc.verifyCode('u1', 'verify', second))).toBe('ok');
  });

  it('link token resolves to its subject once', async () => {
    const token = await svc.issueToken('u1', 'reset', ttl);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(await svc.verifyToken('reset', token)).toBe('u1');
    expect(await fail(svc.verifyToken('reset', token))).toBe('invalid');
  });

  it('expired link token is consumed and rejected', async () => {
    const token = await svc.issueToken('u1', 'reset', ttl);
    now = new Date(now.getTime() + 11 * 60_000);
    expect(await fail(svc.verifyToken('reset', token))).toBe('expired');
    expect(await fail(svc.verifyToken('reset', token))).toBe('invalid');
  });
});
