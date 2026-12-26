import { exportJWK, generateKeyPair, createLocalJWKSet, SignJWT } from 'jose';
import { AppleVerifier, GoogleVerifier } from './index';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, issuer: string, audience: string, expSec = 300) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('sub-1')
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + expSec)
      .sign(privateKey);
  return { keys, sign };
}

describe('social verifiers', () => {
  it('google: accepts a valid token and maps the profile', async () => {
    const { keys, sign } = await setup();
    const v = new GoogleVerifier({ audiences: ['web-id', 'android-id'], keys });
    const token = await sign({ email: 'a@b.c', email_verified: true, name: 'Ann' }, 'https://accounts.google.com', 'web-id');
    expect(await v.verify(token)).toEqual({
      providerUserId: 'sub-1',
      email: 'a@b.c',
      emailVerified: true,
      name: 'Ann',
    });
  });

  it('google: rejects a wrong audience, wrong issuer and an expired token', async () => {
    const { keys, sign } = await setup();
    const v = new GoogleVerifier({ audiences: ['web-id'], keys });
    await expect(v.verify(await sign({ email: 'a@b.c' }, 'https://accounts.google.com', 'other'))).rejects.toThrow();
    await expect(v.verify(await sign({ email: 'a@b.c' }, 'https://evil.example', 'web-id'))).rejects.toThrow();
    await expect(
      v.verify(await sign({ email: 'a@b.c' }, 'https://accounts.google.com', 'web-id', -60)),
    ).rejects.toThrow();
  });

  it('rejects a token signed by an unknown key', async () => {
    const { keys } = await setup();
    const other = await setup();
    const v = new GoogleVerifier({ audiences: ['web-id'], keys });
    const forged = await other.sign({ email: 'a@b.c' }, 'https://accounts.google.com', 'web-id');
    await expect(v.verify(forged)).rejects.toThrow();
  });

  it('apple: email_verified arrives as the string "true"', async () => {
    const { keys, sign } = await setup();
    const v = new AppleVerifier({ audiences: ['ua.pp.app'], keys, requireNonce: false });
    const ok = await sign({ email: 'x@privaterelay.appleid.com', email_verified: 'true' }, 'https://appleid.apple.com', 'ua.pp.app');
    expect((await v.verify(ok)).emailVerified).toBe(true);
    const no = await sign({ email: 'x@b.c', email_verified: 'false' }, 'https://appleid.apple.com', 'ua.pp.app');
    expect((await v.verify(no)).emailVerified).toBe(false);
  });

  it('needs at least one audience and an email in the token', async () => {
    expect(() => new GoogleVerifier({ audiences: [] })).toThrow();
    const { keys, sign } = await setup();
    const v = new GoogleVerifier({ audiences: ['web-id'], keys });
    await expect(v.verify(await sign({}, 'https://accounts.google.com', 'web-id'))).rejects.toThrow(/email/);
  });
});
