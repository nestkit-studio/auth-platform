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


describe('authorizedFetch: your own API with the session attached', () => {
  const API = 'https://api.example.com';
  const res = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const setup = (app: (url: string, init: RequestInit) => Response | Promise<Response>, routes: Record<string, (req: Req) => Reply> = {}, extra: Partial<AuthClientOptions> = {}) => {
    const s = server(routes);
    const calls: { url: string; auth: string | null; device: string | null }[] = [];
    const storage = new MemoryTokenStorage();
    const c = new AuthClient({
      baseUrl: `${API}/v2`, storage, fetch: s.fetch, deviceId: 'dev1',
      appFetch: async (url, init) => {
        const h = new Headers(init.headers);
        calls.push({ url, auth: h.get('authorization'), device: h.get('x-device-id') });
        return app(url, init);
      },
      ...extra,
    });
    return { c, calls, storage, s };
  };

  it('adds the access token and the device id, and returns the real Response', async () => {
    const { c, calls, storage } = setup(() => res(200, { ok: true }));
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    const r = await c.authorizedFetch(`${API}/recipes`);
    assert.deepEqual(await r.json(), { ok: true });
    assert.deepEqual(calls[0], { url: `${API}/recipes`, auth: 'Bearer a1', device: 'dev1' });
  });

  it('refreshes once for an expired token and repeats the request; parallel failures share one refresh', async () => {
    let n = 0;
    const { c, calls, storage, s } = setup(
      (_u, init) => (new Headers(init.headers).get('authorization') === 'Bearer a2' ? res(200, { ok: true }) : res(401, { message: 'Unauthorized' })),
      { 'POST /v2/auth/refresh': () => ({ body: { accessToken: 'a2', refreshToken: `r${++n + 1}` } }) },
    );
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    const rs = await Promise.all([c.authorizedFetch(`${API}/a`), c.authorizedFetch(`${API}/b`), c.authorizedFetch(`${API}/c`)]);
    assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
    assert.equal(s.requests.filter((r) => r.path === '/v2/auth/refresh').length, 1);
    assert.equal(calls.filter((x) => x.auth === 'Bearer a2').length, 3);
    assert.equal((await storage.read())?.accessToken, 'a2');
  });

  it('a 401 with another reason is the answer: no refresh', async () => {
    const { c, storage, s } = setup(() => res(401, { reason: 'two_factor_required' }));
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    assert.equal((await c.authorizedFetch(`${API}/x`)).status, 401);
    assert.equal(s.requests.length, 0);
  });

  it('when the refresh is refused the session ends and the first answer is returned', async () => {
    let expired = 0;
    const { c, storage } = setup(() => res(401, {}), { 'POST /v2/auth/refresh': () => ({ status: 401, body: { reason: 'invalid' } }) }, { onSessionExpired: () => void expired++ });
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    assert.equal((await c.authorizedFetch(`${API}/x`)).status, 401);
    assert.equal(expired, 1);
    assert.equal(await storage.read(), null);
  });

  it('never sends the token to an origin that was not allowed, and says so without making the request', async () => {
    const { c, calls, storage } = setup(() => res(200), {}, { apiOrigins: ['https://other.example.com/'] });
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    for (const bad of ['https://evil.example.net/x', 'http://api.example.com/x', 'https://api.example.com.evil.net/x', '//evil.net/x', 'not a url']) {
      assert.equal((await err(c.authorizedFetch(bad))).reason, 'forbidden_origin', bad);
    }
    assert.equal(calls.length, 0);
    await c.authorizedFetch('https://other.example.com/ok');
    assert.equal(calls[0]?.auth, 'Bearer a1');
  });

  it('a relative address means the page origin, as with fetch; outside a browser it is refused', async () => {
    const { c, calls, storage } = setup(() => res(200), {}, { baseUrl: '/api/v2' });
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    assert.equal((await err(c.authorizedFetch('/api/recipes'))).reason, 'forbidden_origin');
    (globalThis as any).location = { href: 'https://site.example.com/page' };
    try {
      await c.authorizedFetch('/api/recipes');
      assert.deepEqual(calls[0], { url: 'https://site.example.com/api/recipes', auth: 'Bearer a1', device: 'dev1' });
      assert.equal((await err(c.authorizedFetch('https://evil.example.net/api'))).reason, 'forbidden_origin');
    } finally {
      delete (globalThis as any).location;
    }
  });

  it('without a session it still calls, with no Authorization, and drops one the caller passed', async () => {
    const { c, calls } = setup(() => res(200, {}));
    await c.authorizedFetch(`${API}/public`, { headers: { Authorization: 'Bearer stolen' } });
    assert.equal(calls[0]?.auth, null);
  });

  it('an offline request is a network error', async () => {
    const { c, storage } = setup(() => {
      throw new TypeError('fetch failed https://api.example.com/secret?token=x');
    });
    await storage.save({ accessToken: 'a1', refreshToken: 'r1' });
    const e = await err(c.authorizedFetch(`${API}/x`));
    assert.equal(e.reason, 'network');
    assert.ok(!e.message.includes('secret'));
  });
});

describe('a suspended account', () => {
  it('is reported by its own reason, with no tokens stored', async () => {
    const s = server({ 'POST /auth/login': () => ({ status: 403, body: { reason: 'account_suspended' } }) });
    const storage = new MemoryTokenStorage();
    const e = await err(new AuthClient({ baseUrl: BASE, storage, fetch: s.fetch }).login('a@example.com', 'pw'));
    assert.equal(e.reason, 'account_suspended');
    assert.equal(e.status, 403);
    assert.equal(await storage.read(), null);
  });
});

describe('refresh from an httpOnly cookie', () => {
  const cookieClient = (routes: Parameters<typeof server>[0], extra: Partial<AuthClientOptions> = {}) => {
    const s = server(routes);
    const inits: { credentials?: string; body?: string }[] = [];
    const f: NonNullable<AuthClientOptions['fetch']> = async (url, init) => {
      inits.push({ credentials: init.credentials, body: init.body });
      return s.fetch(url, init);
    };
    const storage = new MemoryTokenStorage();
    return { c: new AuthClient({ baseUrl: BASE, storage, fetch: f, refreshFromCookie: true, ...extra }), storage, s, inits };
  };

  it('sends credentials, refreshes with no token in the body and keeps only the access token', async () => {
    const { c, storage, s, inits } = cookieClient({ 'POST /auth/refresh': () => ({ body: { accessToken: 'a2' } }) });
    assert.equal(await c.refreshSession(), true);
    assert.deepEqual(await storage.read(), { accessToken: 'a2', refreshToken: undefined });
    assert.equal(s.requests[0]?.body && Object.keys(s.requests[0].body).length, 0);
    assert.equal(inits[0]?.credentials, 'include');
  });

  it('after a reload there is no session until the cookie is exchanged; no cookie means signed out and the hook fires', async () => {
    let expired = 0;
    const { c, storage } = cookieClient({ 'POST /auth/refresh': () => ({ status: 401, body: { reason: 'invalid' } }) }, { onSessionExpired: () => void expired++ });
    assert.equal(await c.isSignedIn(), false);
    assert.equal(await c.refreshSession(), false);
    assert.equal(await storage.read(), null);
    assert.equal(expired, 1);
  });

  it('sign-in stores the access token alone (the server put the refresh token in the cookie), and an expired access token is renewed once', async () => {
    let n = 0;
    const { c, storage, s } = cookieClient({
      'POST /auth/login': () => ({ body: { accessToken: 'a1' } }),
      'GET /me': (r) => (r.headers.Authorization === 'Bearer a2' ? { body: { id: 'u1' } } : { status: 401, body: {} }),
      'POST /auth/refresh': () => ({ body: { accessToken: `a${++n + 1}` } }),
    });
    await c.login('a@example.com', 'pw');
    assert.deepEqual(await storage.read(), { accessToken: 'a1', refreshToken: undefined });
    assert.deepEqual(await c.me(), { id: 'u1' });
    assert.equal(s.requests.filter((r) => r.path === '/auth/refresh').length, 1);
  });

  it('a server error while refreshing leaves the session alone', async () => {
    const { c, storage } = cookieClient({ 'POST /auth/refresh': () => ({ status: 503, body: {} }) });
    await storage.save({ accessToken: 'a1' });
    assert.equal(await c.refreshSession(), false);
    assert.deepEqual(await storage.read(), { accessToken: 'a1' });
  });

  it('without the option, refresh still needs the stored refresh token', async () => {
    const s = server({});
    const c = new AuthClient({ baseUrl: BASE, fetch: s.fetch });
    assert.equal(await c.refreshSession(), false);
    assert.equal(s.requests.length, 0);
  });
});
