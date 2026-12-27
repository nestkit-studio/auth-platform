import { startContractServer, ContractServer } from '../testing/contract-server';

/**
 * Throws garbage at every route the HTTP layer registers, signed in and signed out, and checks the three things that matter when
 * someone hostile is on the other end: nothing answers 5xx, no answer shows internals, and no one gets in by sending nonsense.
 */
describe('every route survives hostile input', () => {
  let server: ContractServer;
  let token = '';
  const routes: { method: string; path: string }[] = [];

  const fetchJson = async (method: string, path: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
    const res = await fetch(`${server.url}${path}`, { method, headers: { 'content-type': 'application/json', ...init.headers }, body: method === 'GET' ? undefined : init.body });
    return { status: res.status, text: await res.text(), type: res.headers.get('content-type') ?? '' };
  };

  beforeAll(async () => {
    server = await startContractServer(0);
    // Learn every route from the router itself, so a new route is covered without anyone remembering to add it here.
    const adapter = server.app.getHttpAdapter().getInstance() as { router?: { stack: any[] }; _router?: { stack: any[] } };
    const stack = (adapter.router ?? adapter._router)!.stack;
    for (const layer of stack) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) {
        const path = String(layer.route.path).replace(/:[A-Za-z]+/g, 'x');
        if (!path.startsWith('/__test')) routes.push({ method: method.toUpperCase(), path });
      }
    }
    token = await signIn();
  });

  /** A real signed-in session, to reach the routes behind the guard. The fuzzing itself signs sessions out, so each test takes its own. */
  let n = 0;
  const signIn = async () => {
    const email = `fuzz${Date.now()}${n++}@example.com`;
    await fetchJson('POST', '/auth/register', { body: JSON.stringify({ email, password: 'correct-horse-battery', acceptedVersions: { terms: 1 } }) });
    const mails = JSON.parse((await fetchJson('GET', '/__test/mail')).text) as { to: string; template: string; params: { code: string } }[];
    const code = mails.filter((m) => m.to === email && m.template === 'verify-email').at(-1)!.params.code;
    return JSON.parse((await fetchJson('POST', '/auth/verify-email', { body: JSON.stringify({ email, code }) })).text).accessToken as string;
  };
  afterAll(() => server.close());

  const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth);
  const bodies: (string | undefined)[] = [
    undefined, '', '{}', '[]', 'null', '"text"', '12345', 'true', '{', '{"a":', '\u0000', '{"__proto__":{"admin":true}}', '{"constructor":{"prototype":{"x":1}}}',
    '{"email":{"$ne":null},"password":{"$gt":""}}', '{"email":["a@example.com"],"password":["x"],"code":[1]}', '{"email":"a@example.com","password":null}',
    JSON.stringify({ email: 'a'.repeat(5000) + '@example.com', password: 'p'.repeat(100_000) }), JSON.stringify({ code: '1'.repeat(1000), token: 't'.repeat(10_000) }),
    JSON.stringify({ choices: { analytics: 'yes', __proto__: 1, '': true } }), JSON.stringify({ acceptedVersions: { terms: -1, '__proto__': 1, ['x'.repeat(100)]: 1e9 } }),
    JSON.stringify({ email: 'a@example.com', code: '123456', twoFactorCode: { x: 1 }, social: { provider: 'google', idToken: 5 } }),
    JSON.stringify({ scopeType: 'constructor', scopeId: '../../etc/passwd', email: 'x@example.com', role: '<script>' }), nested(5000), JSON.stringify({ a: nested(200) }),
    JSON.stringify({ email: 'a@example.com\r\nBcc: evil@example.com', locale: '\r\nX-Injected: 1' }), JSON.stringify({ versions: { terms: 1.5 } }),
  ];
  const headerSets: Record<string, string>[] = [
    {}, { 'x-device-id': '\u0000'.repeat(10) }, { 'x-device-id': 'd'.repeat(10_000) }, { 'x-device-name': '<img src=x onerror=alert(1)>' }, { 'x-captcha-token': 'c'.repeat(100_000) },
    { 'x-forwarded-for': '1.1.1.1, 2.2.2.2, ::1' }, { 'accept-language': '\u0000' },
  ];

  const clean = (text: string) => {
    expect(text).not.toMatch(/at\s+\S+\s+\(.*:\d+:\d+\)|node_modules|\/Users\/|\.ts:\d+|Error: |stack/i);
  };

  it('discovers a believable number of routes', () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it('no garbage body or header makes any route answer 5xx or show internals', async () => {
    const problems: string[] = [];
    for (const authed of [false, true]) {
      for (const r of routes) {
        for (const body of bodies) {
          const headers: Record<string, string> = authed ? { authorization: `Bearer ${token}` } : {};
          const res = await fetchJson(r.method, r.path, { headers, body });
          if (res.status >= 500) problems.push(`${r.method} ${r.path} ${authed ? 'authed' : 'anon'} -> ${res.status}: ${res.text.slice(0, 100)}`);
          else if (/Error: |node_modules|\/Users\/|at \S+ \(/.test(res.text)) problems.push(`${r.method} ${r.path} leaks: ${res.text.slice(0, 100)}`);
        }
        for (const h of headerSets) {
          const res = await fetchJson(r.method, r.path, { headers: { ...(authed ? { authorization: `Bearer ${token}` } : {}), ...h }, body: '{}' }).catch(() => ({ status: 0, text: '', type: '' }));
          if (res.status >= 500) problems.push(`${r.method} ${r.path} headers ${JSON.stringify(h).slice(0, 40)} -> ${res.status}`);
        }
      }
    }
    expect(problems).toEqual([]);
  }, 300_000);

  it('hostile query strings and path segments do not crash anything', async () => {
    token = await signIn();
    const queries = ['?lang[]=x&format={}', '?scopeType[]=a&scopeId[]=b', '?x=' + 'y'.repeat(20_000), '?__proto__[a]=1', '?format=%00&lang=%ff%fe', '?scopeType=constructor&scopeId=1'];
    const problems: string[] = [];
    for (const r of routes.filter((x) => x.method === 'GET')) {
      for (const q of queries) {
        const res = await fetchJson('GET', `${r.path}${q}`, { headers: { authorization: `Bearer ${token}` } });
        if (res.status >= 500) problems.push(`GET ${r.path}${q.slice(0, 30)} -> ${res.status}`);
      }
    }
    for (const seg of ['%00', '..%2f..%2fetc%2fpasswd', '%E0%A4%A', 'a'.repeat(5000), '<script>', '%2e%2e']) {
      for (const base of ['/legal/', '/me/sessions/', '/invitations/', '/me/invitations/']) {
        const res = await fetchJson('GET', `${base}${seg}`, { headers: { authorization: `Bearer ${token}` } });
        if (res.status >= 500) problems.push(`GET ${base}${seg.slice(0, 20)} -> ${res.status}`);
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);

  it('an unsigned or tampered token never opens a protected route', async () => {
    token = await signIn();
    const [h, p, s] = token.split('.');
    const forged = [`${h}.${p}.${s!.split('').reverse().join('')}`, `${h}.${Buffer.from('{"sub":"u1","sid":"x"}').toString('base64url')}.${s}`, `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`, 'Bearer', '', 'Basic abc', `Bearer ${token} extra`];
    for (const auth of forged) {
      const res = await fetchJson('GET', '/me', { headers: { authorization: auth } });
      expect(res.status).toBe(401);
      clean(res.text);
    }
    expect((await fetchJson('GET', '/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  it('protected routes need a session: every route except the public ones answers 401 without one', async () => {
    const open = /^\/(auth\/|legal|consents$|health)/;
    const missing: string[] = [];
    for (const r of routes) {
      if (open.test(r.path)) continue;
      const res = await fetchJson(r.method, r.path, { body: '{}' });
      if (res.status !== 401) missing.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(missing).toEqual([]);
  });
});
