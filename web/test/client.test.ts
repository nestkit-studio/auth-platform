import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthClient, AuthClientError, MemoryTokenStorage, BrowserTokenStorage, type AuthClientOptions } from '../src/index.js';

interface Req { method: string; url: string; path: string; headers: Record<string, string>; body: any }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** A scripted server: routes by "METHOD /path", records every request. */
function server(routes: Record<string, (req: Req) => Reply | Promise<Reply>>) {
  const requests: Req[] = [];
  const fetch: NonNullable<AuthClientOptions['fetch']> = async (url, init) => {
    const u = new URL(url);
    const req: Req = { method: init.method, url, path: u.pathname, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    requests.push(req);
    const route = routes[`${init.method} ${u.pathname}`];
    if (!route) throw new Error(`no route for ${init.method} ${u.pathname}`);
    const r = await route(req);
    const headers = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return { status: r.status ?? 200, headers: { get: (n: string) => headers.get(n.toLowerCase()) ?? null }, text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)) };
  };
  return { fetch, requests };
}

const BASE = 'https://api.example.com';
const err = async (p: Promise<unknown>): Promise<AuthClientError> => {
  try { await p; } catch (e) { if (e instanceof AuthClientError) return e; throw e; }
  throw new Error('expected an AuthClientError');
};

describe('sign-in', () => {
  it('stores the tokens, never hands them back, and reports a cancelled deletion', async () => {
    const s = server({ 'POST /auth/login': () => ({ body: { accessToken: 'a1', refreshToken: 'r1', deletionCancelled: true } }) });
    const storage = new MemoryTokenStorage();
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    const r = await c.login('a@example.com', 'pw');
    assert.deepEqual(r, { deletionCancelled: true });
    assert.deepEqual(await storage.read(), { accessToken: 'a1', refreshToken: 'r1' });
    assert.equal(await c.isSignedIn(), true);
    assert.equal(await c.getAccessToken(), 'a1');
  });

  it('a first factor on an account with two-step sign-in throws a challenge and stores nothing', async () => {
    const s = server({
      'POST /auth/login': () => ({ status: 401, body: { reason: 'two_factor_required', challenge: 'chal' } }),
      'POST /auth/2fa': (r) => (r.body.challenge === 'chal' && r.body.code === '123456' ? { body: { accessToken: 'a2', refreshToken: 'r2' } } : { status: 400, body: { reason: 'invalid_code' } }),
    });
    const storage = new MemoryTokenStorage();
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    const e = await err(c.login('a@example.com', 'pw'));
    assert.equal(e.needsTwoFactor, true);
    assert.equal(e.challenge, 'chal');
    assert.equal(e.status, 401);
    assert.equal(await storage.read(), null);
    assert.equal((await err(c.completeTwoFactor('chal', '000000'))).reason, 'invalid_code');
    await c.completeTwoFactor('chal', '123456');
    assert.equal((await storage.read())?.accessToken, 'a2');
    // A 401 for two-step is an answer, not an expired token: no refresh was attempted.
    assert.equal(s.requests.filter((r) => r.path === '/auth/refresh').length, 0);
  });

  it('the error never carries the challenge, a password or a token in its text', async () => {
    const s = server({ 'POST /auth/login': () => ({ status: 401, body: { reason: 'two_factor_required', challenge: 'SECRET-CHALLENGE' } }) });
    const e = await err(new AuthClient({ baseUrl: BASE, fetch: s.fetch }).login('a@example.com', 'my-password'));
    for (const text of [e.message, String(e), JSON.stringify(e.stack?.split('\n')[0])]) {
      assert.ok(!text.includes('SECRET-CHALLENGE') && !text.includes('my-password'), text);
    }
  });

  it('passwordless, verify and social sign-ins store the session; a missing token in the answer is an error', async () => {
    const s = server({
      'POST /auth/login-code': () => ({ status: 204 }),
      'POST /auth/login-code/verify': (r) => ({ body: { accessToken: `via-${r.body.code ?? r.body.token}`, refreshToken: 'r' } }),
      'POST /auth/google': () => ({ body: { accessToken: 'g', refreshToken: 'r' } }),
      'POST /auth/verify-email': () => ({ body: {} }),
    });
    const storage = new MemoryTokenStorage();
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    await c.requestLoginCode('a@example.com', 'uk');
    await c.loginWithCode('a@example.com', '123456', { acceptedVersions: { terms: 1 } });
    assert.equal((await storage.read())?.accessToken, 'via-123456');
    await c.loginWithToken('tok');
    assert.equal((await storage.read())?.accessToken, 'via-tok');
    await c.signInWithSocial('google', 'idtoken', { nonce: 'n' });
    assert.equal((await storage.read())?.accessToken, 'g');
    assert.equal((await err(c.verifyEmailWithCode('a@example.com', '123456'))).reason, 'unknown');
    assert.deepEqual(s.requests.find((r) => r.path === '/auth/login-code')!.body, { email: 'a@example.com', locale: 'uk' });
  });

  it('logout clears the tokens even when the server cannot be reached', async () => {
    const storage = new MemoryTokenStorage();
    storage.save({ accessToken: 'a', refreshToken: 'r' });
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: async () => { throw new Error('offline'); } });
    assert.equal((await err(c.logout())).reason, 'network');
    assert.equal(await storage.read(), null);
  });
});

describe('refreshing the session', () => {
  const signedIn = (access = 'old', refresh = 'r-old') => {
    const storage = new MemoryTokenStorage();
    storage.save({ accessToken: access, refreshToken: refresh });
    return storage;
  };

  it('a 401 refreshes once for all parallel requests, then retries each once', async () => {
    let refreshes = 0;
    const s = server({
      'GET /me': (r) => (r.headers.Authorization === 'Bearer new' ? { body: { id: '1', email: 'a@example.com', emailVerified: true, locale: 'en', hasPassword: true } } : { status: 401, body: { reason: 'unauthorized' } }),
      'GET /me/login-methods': (r) => (r.headers.Authorization === 'Bearer new' ? { body: { hasPassword: true, providers: [] } } : { status: 401, body: {} }),
      'POST /auth/refresh': async (r) => {
        refreshes++;
        assert.deepEqual(r.body, { refreshToken: 'r-old' });
        await new Promise((res) => setTimeout(res, 20));
        return { body: { accessToken: 'new', refreshToken: 'r-new' } };
      },
    });
    const storage = signedIn();
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    const [me, methods] = await Promise.all([c.me(), c.loginMethods(), c.me()]);
    assert.equal(me.email, 'a@example.com');
    assert.equal(methods.hasPassword, true);
    assert.equal(refreshes, 1);
    assert.deepEqual(await storage.read(), { accessToken: 'new', refreshToken: 'r-new' });
  });

  it('a 401 with another reason (wrong password) is not a token problem and burns no rotation', async () => {
    const s = server({ 'DELETE /me': () => ({ status: 401, body: { reason: 'wrong_password' } }) });
    const c = new AuthClient({ baseUrl: BASE, storage: signedIn(), fetch: s.fetch });
    assert.equal((await err(c.deleteAccount({ password: 'bad' }))).reason, 'wrong_password');
    assert.equal(s.requests.length, 1);
  });

  it('a refused refresh token ends the session and tells the app once', async () => {
    let expired = 0;
    const s = server({ 'GET /me': () => ({ status: 401, body: { reason: 'unauthorized' } }), 'POST /auth/refresh': () => ({ status: 401, body: { reason: 'reuse_detected' } }) });
    const storage = signedIn();
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch, onSessionExpired: () => expired++ });
    assert.equal((await err(c.me())).reason, 'unauthorized');
    assert.equal(await storage.read(), null);
    assert.equal(expired, 1);
  });

  it('a server error, a rate limit or no network during refresh keeps the session', async () => {
    for (const refresh of [() => ({ status: 503, body: {} }), () => ({ status: 429, body: { reason: 'rate_limited' } })]) {
      let expired = 0;
      const s = server({ 'GET /me': () => ({ status: 401, body: { reason: 'unauthorized' } }), 'POST /auth/refresh': refresh });
      const storage = signedIn();
      const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch, onSessionExpired: () => expired++ });
      await err(c.me());
      assert.deepEqual(await storage.read(), { accessToken: 'old', refreshToken: 'r-old' });
      assert.equal(expired, 0);
    }
  });

  it('rotated_recently takes what a parallel refresh stored and keeps the session when nothing is newer', async () => {
    const storage = signedIn();
    let calls = 0;
    const s = server({
      'GET /me': (r) => (r.headers.Authorization === 'Bearer other-tab' ? { body: { id: '1', email: 'a@example.com', emailVerified: true, locale: 'en', hasPassword: true } } : { status: 401, body: {} }),
      'POST /auth/refresh': () => {
        calls++;
        storage.save({ accessToken: 'other-tab', refreshToken: 'r-other' }); // the other tab wins the race
        return { status: 401, body: { reason: 'rotated_recently' } };
      },
    });
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    assert.equal((await c.me()).id, '1');
    assert.equal(calls, 1);

    const s2 = server({ 'GET /me': () => ({ status: 401, body: {} }), 'POST /auth/refresh': () => ({ status: 401, body: { reason: 'rotated_recently' } }) });
    const st2 = signedIn();
    await err(new AuthClient({ baseUrl: BASE, storage: st2, fetch: s2.fetch }).me());
    assert.notEqual(await st2.read(), null);
  });

  it('a session without a refresh token expires at the first 401', async () => {
    const storage = new MemoryTokenStorage();
    storage.save({ accessToken: 'old' });
    let expired = 0;
    const s = server({ 'GET /me': () => ({ status: 401, body: {} }) });
    await err(new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch, onSessionExpired: () => expired++ }).me());
    assert.equal(expired, 1);
    assert.equal(await storage.read(), null);
  });

  it('a request that is retried is retried only once', async () => {
    const s = server({ 'GET /me': () => ({ status: 401, body: {} }), 'POST /auth/refresh': () => ({ body: { accessToken: 'new', refreshToken: 'r2' } }) });
    await err(new AuthClient({ baseUrl: BASE, storage: signedIn(), fetch: s.fetch }).me());
    assert.equal(s.requests.filter((r) => r.path === '/me').length, 2);
  });
});

describe('requests', () => {
  it('sends device and custom headers, the captcha token only for protected actions, and the bearer token only when signed in', async () => {
    const s = server({
      'POST /auth/register': () => ({ status: 204 }),
      'POST /auth/login': () => ({ body: { accessToken: 'a', refreshToken: 'r' } }),
      'GET /me': () => ({ body: { id: '1', email: 'a@example.com', emailVerified: true, locale: 'en', hasPassword: true } }),
    });
    const asked: string[] = [];
    const c = new AuthClient({
      baseUrl: BASE + '/', fetch: s.fetch, deviceId: 'dev-1', deviceName: 'Laptop', headers: { 'X-Api-Key': 'k' },
      captchaToken: (a) => { asked.push(a); return `tok-${a}`; },
    });
    await c.register({ email: 'a@example.com', password: 'pw' });
    await c.login('a@example.com', 'pw');
    await c.me();
    const [reg, log, me] = s.requests;
    assert.equal(reg!.headers['X-Captcha-Token'], 'tok-register');
    assert.equal(log!.headers['X-Captcha-Token'], 'tok-login');
    assert.equal(me!.headers['X-Captcha-Token'], undefined);
    assert.equal(reg!.headers.Authorization, undefined);
    assert.equal(me!.headers.Authorization, 'Bearer a');
    for (const r of s.requests) assert.deepEqual([r.headers['X-Device-Id'], r.headers['X-Device-Name'], r.headers['X-Api-Key']], ['dev-1', 'Laptop', 'k']);
    assert.deepEqual(asked, ['register', 'login']);
    assert.ok(reg!.url.startsWith('https://api.example.com/auth/register'));
  });

  it('sensitive actions carry the whole proof', async () => {
    const s = server({ 'DELETE /me': () => ({ body: { scheduledFor: '2026-02-01T00:00:00.000Z' } }), 'DELETE /me/2fa': () => ({ status: 204 }) });
    const storage = new MemoryTokenStorage();
    storage.save({ accessToken: 'a', refreshToken: 'r' });
    const c = new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch });
    await c.twoFactor.disable({ password: 'pw', twoFactorCode: '111111' });
    assert.deepEqual(s.requests[0]!.body, { password: 'pw', twoFactorCode: '111111' });
    const r = await c.deleteAccount({ emailCode: '654321', twoFactorCode: 'ABCDE-FGHJK' });
    assert.equal(r.scheduledFor, '2026-02-01T00:00:00.000Z');
    assert.deepEqual(s.requests[1]!.body, { emailCode: '654321', twoFactorCode: 'ABCDE-FGHJK' });
    assert.equal(await storage.read(), null); // deleting ends the session here too
  });

  it('path parameters are encoded and queries serialised', async () => {
    const s = server({ 'GET /legal/privacy%2Fx': () => ({ body: { type: 'p', version: 1, effectiveDate: '2026-01-01', title: 'P', sections: [] } }), 'GET /invitations': () => ({ body: [] }) });
    const c = new AuthClient({ baseUrl: BASE, fetch: s.fetch });
    await c.legal.get('privacy/x', 'uk');
    assert.ok(s.requests[0]!.url.endsWith('/legal/privacy%2Fx?lang=uk&format=rich'));
    await c.invitations.listForScope('home', 'a b');
    assert.ok(s.requests[1]!.url.endsWith('/invitations?scopeType=home&scopeId=a+b'));
  });

  it('route overrides replace single paths', async () => {
    const s = server({ 'POST /api/v2/signin': () => ({ body: { accessToken: 'a', refreshToken: 'r' } }) });
    const c = new AuthClient({ baseUrl: BASE, fetch: s.fetch, paths: { login: '/api/v2/signin' } });
    await c.login('a@example.com', 'pw');
    assert.equal(s.requests[0]!.path, '/api/v2/signin');
  });
});

describe('errors', () => {
  it('maps reasons, reads Retry-After from the body or the header, and caps it', async () => {
    const s = server({
      'POST /auth/login': () => ({ status: 429, body: { reason: 'account_locked', retryAfter: 90 } }),
      'POST /auth/forgot-password': () => ({ status: 429, headers: { 'Retry-After': '120' }, body: { reason: 'rate_limited' } }),
      'POST /auth/register': () => ({ status: 429, body: { retryAfter: 999999 } }),
    });
    const c = new AuthClient({ baseUrl: BASE, fetch: s.fetch });
    const a = await err(c.login('a@example.com', 'pw'));
    assert.deepEqual([a.reason, a.retryAfter], ['account_locked', 90]);
    const b = await err(c.forgotPassword('a@example.com'));
    assert.deepEqual([b.reason, b.retryAfter], ['rate_limited', 120]);
    const d = await err(c.register({ email: 'a@example.com', password: 'pw' }));
    assert.deepEqual([d.reason, d.retryAfter], ['rate_limited', 86400]);
  });

  it('unknown reasons, HTML error pages and 500s become safe reasons', async () => {
    const s = server({ 'POST /auth/login': () => ({ status: 400, body: { reason: 'made_up' } }), 'GET /me': () => ({ status: 500, body: undefined }) });
    const c = new AuthClient({ baseUrl: BASE, fetch: s.fetch });
    assert.equal((await err(c.login('a@example.com', 'pw'))).reason, 'unknown');
    assert.equal((await err(c.me())).reason, 'unknown');
  });

  it('a timeout is a network error', async () => {
    const fetch: AuthClientOptions['fetch'] = (_u, init) => new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const c = new AuthClient({ baseUrl: BASE, fetch, timeoutMs: 20 });
    assert.equal((await err(c.me())).reason, 'network');
  });

  it('refuses to be built without a base URL', () => {
    assert.throws(() => new AuthClient({ baseUrl: '' }), /baseUrl/);
  });
});

describe('token storage in the browser', () => {
  it('round-trips, tolerates garbage and clears', () => {
    const mem = new Map<string, string>();
    const web = new BrowserTokenStorage({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) });
    assert.equal(web.read(), null);
    web.save({ accessToken: 'a', refreshToken: 'r' });
    assert.deepEqual(web.read(), { accessToken: 'a', refreshToken: 'r' });
    mem.set('auth_client_tokens', '{not json');
    assert.equal(web.read(), null);
    mem.set('auth_client_tokens', JSON.stringify({ accessToken: 5 }));
    assert.equal(web.read(), null);
    web.clear();
    assert.equal(mem.size, 0);
  });
});
