import { createHash, generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, importSPKI, SignJWT } from 'jose';
import { SocialProvider, SocialTokenStore } from '../ports/auth-ports';
import { HibpBreachChecker } from '../hashers/breach';
import { AppleOAuthClient, AppleVerifier, EncryptingSocialTokenStore, GoogleVerifier } from './index';

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const sign = (claims: Record<string, unknown>, iss: string, aud: string) =>
    new SignJWT({ email: 'a@b.c', email_verified: true, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(iss).setAudience(aud).setSubject('s1').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  return { set: createLocalJWKSet({ keys: [jwk] }), sign };
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('nonce', () => {
  it('apple requires a nonce by default and compares against the SHA-256 of the raw one', async () => {
    const { set, sign } = await keys();
    const v = new AppleVerifier({ audiences: ['app'], keys: set });
    const iss = 'https://appleid.apple.com';
    await expect(v.verify(await sign({ nonce: sha('raw') }, iss, 'app'))).rejects.toThrow(/Nonce is required/);
    await expect(v.verify(await sign({ nonce: sha('raw') }, iss, 'app'), { nonce: 'raw' })).resolves.toMatchObject({ providerUserId: 's1' });
    await expect(v.verify(await sign({ nonce: sha('other') }, iss, 'app'), { nonce: 'raw' })).rejects.toThrow(/mismatch/);
    await expect(v.verify(await sign({}, iss, 'app'), { nonce: 'raw' })).rejects.toThrow(/mismatch/);
  });

  it('google: a nonce is optional, but when the client sends one it must match', async () => {
    const { set, sign } = await keys();
    const v = new GoogleVerifier({ audiences: ['web'], keys: set });
    const iss = 'https://accounts.google.com';
    await expect(v.verify(await sign({}, iss, 'web'))).resolves.toBeDefined();
    await expect(v.verify(await sign({ nonce: 'raw' }, iss, 'web'), { nonce: 'raw' })).resolves.toBeDefined();
    await expect(v.verify(await sign({ nonce: 'x' }, iss, 'web'), { nonce: 'raw' })).rejects.toThrow(/mismatch/);
    const strict = new GoogleVerifier({ audiences: ['web'], keys: set, requireNonce: true });
    await expect(strict.verify(await sign({}, iss, 'web'))).rejects.toThrow(/required/);
  });
});

describe('AppleOAuthClient', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const spki = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  it('signs a short-lived ES256 client secret and exchanges, then revokes', async () => {
    const calls: { url: string; body: URLSearchParams }[] = [];
    const fakeFetch = (async (url: string, init: { body: URLSearchParams }) => {
      calls.push({ url, body: init.body });
      return new Response(JSON.stringify({ refresh_token: 'rt-1' }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = new AppleOAuthClient({ teamId: 'TEAM', keyId: 'KID', clientId: 'ua.pp.app', privateKeyPem: pem, fetch: fakeFetch });

    expect(await c.exchangeCode('code-1')).toEqual({ refreshToken: 'rt-1' });
    await c.revoke('rt-1');

    expect(calls[0].url).toBe('https://appleid.apple.com/auth/token');
    expect(calls[0].body.get('grant_type')).toBe('authorization_code');
    expect(calls[0].body.get('code')).toBe('code-1');
    expect(calls[1].url).toBe('https://appleid.apple.com/auth/revoke');
    expect(calls[1].body.get('token_type_hint')).toBe('refresh_token');

    const secret = calls[0].body.get('client_secret')!;
    const { payload, protectedHeader } = await jwtVerify(secret, await importSPKI(spki, 'ES256'), { audience: 'https://appleid.apple.com' });
    expect(protectedHeader).toMatchObject({ alg: 'ES256', kid: 'KID' });
    expect(payload).toMatchObject({ iss: 'TEAM', sub: 'ua.pp.app' });
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(600);
  });

  it('fails on a non-2xx answer or a missing refresh token', async () => {
    const mk = (res: Response) =>
      new AppleOAuthClient({ teamId: 'T', keyId: 'K', clientId: 'c', privateKeyPem: pem, fetch: (async () => res) as unknown as typeof fetch });
    await expect(mk(new Response('{}', { status: 400 })).revoke('x')).rejects.toThrow(/400/);
    await expect(mk(new Response('{}', { status: 200 })).exchangeCode('x')).rejects.toThrow(/no refresh token/);
  });
});

describe('EncryptingSocialTokenStore', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  class Mem implements SocialTokenStore {
    m = new Map<string, string>();
    async save(u: string, p: SocialProvider, t: string) { this.m.set(`${u}:${p}`, t); }
    async get(u: string, p: SocialProvider) { return this.m.get(`${u}:${p}`) ?? null; }
    async delete(u: string, p: SocialProvider) { this.m.delete(`${u}:${p}`); }
  }

  it('round-trips and never stores plaintext', async () => {
    const inner = new Mem();
    const s = new EncryptingSocialTokenStore(inner, key);
    await s.save('u1', 'apple', 'secret-refresh-token');
    expect([...inner.m.values()][0]).not.toContain('secret-refresh-token');
    expect(await s.get('u1', 'apple')).toBe('secret-refresh-token');
    expect(await s.get('u2', 'apple')).toBeNull();
  });

  it('a record cannot be moved to another user, a wrong key or a tampered blob fails', async () => {
    const inner = new Mem();
    const s = new EncryptingSocialTokenStore(inner, key);
    await s.save('u1', 'apple', 'tok');
    inner.m.set('u2:apple', inner.m.get('u1:apple')!);
    await expect(s.get('u2', 'apple')).rejects.toThrow();
    await expect(new EncryptingSocialTokenStore(inner, Buffer.alloc(32, 9).toString('base64')).get('u1', 'apple')).rejects.toThrow();
    const parts = inner.m.get('u1:apple')!.split('.');
    parts[3] = Buffer.from('tampered').toString('base64');
    inner.m.set('u1:apple', parts.join('.'));
    await expect(s.get('u1', 'apple')).rejects.toThrow();
  });

  it('rejects a key of the wrong size', () => {
    expect(() => new EncryptingSocialTokenStore(new Mem(), 'c2hvcnQ=')).toThrow(/32 bytes/);
  });
});

describe('HibpBreachChecker', () => {
  const sha1 = (p: string) => createHash('sha1').update(p).digest('hex').toUpperCase();
  const reply = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;

  it('sends only the 5-char prefix and matches the suffix', async () => {
    const urls: string[] = [];
    const h = sha1('password123');
    const fetchFn = (async (url: string, init: { headers: Record<string, string> }) => {
      urls.push(url);
      expect(init.headers['Add-Padding']).toBe('true');
      return new Response(`0000000000000000000000000000000000A:0\n${h.slice(5)}:42\n`, { status: 200 });
    }) as unknown as typeof fetch;
    expect(await new HibpBreachChecker({ fetch: fetchFn }).isBreached('password123')).toBe(true);
    expect(urls).toEqual([`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`]);
  });

  it('padding rows with a zero count do not count, unknown passwords pass', async () => {
    const h = sha1('rare-pass-1');
    expect(await new HibpBreachChecker({ fetch: reply(`${h.slice(5)}:0\n`) }).isBreached('rare-pass-1')).toBe(false);
    expect(await new HibpBreachChecker({ fetch: reply('ABC:5\n') }).isBreached('rare-pass-1')).toBe(false);
  });

  it('fails open by default and closed on request', async () => {
    expect(await new HibpBreachChecker({ fetch: reply('', 503) }).isBreached('x')).toBe(false);
    await expect(new HibpBreachChecker({ fetch: reply('', 503), failClosed: true }).isBreached('x')).rejects.toThrow();
  });
});
