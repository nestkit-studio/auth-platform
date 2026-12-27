import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthClient, AuthClientError, MemoryTokenStorage } from '../src/index.js';

/**
 * Runs the TypeScript client against a live auth-core server (in-memory stores):
 *   cd ../server && pnpm build && PORT=4010 ACCESS_TTL=2 node dist/testing/contract-server.js
 *   AUTH_CLIENT_E2E_URL=http://127.0.0.1:4010 pnpm test
 * Skipped without the variable.
 */
const url = process.env.AUTH_CLIENT_E2E_URL;
const PASSWORD = 'correct-horse-battery';
const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

async function lastMail(to: string, template: string): Promise<{ params: Record<string, string> }> {
  const mails = (await (await fetch(`${url}/__test/mail`)).json()) as { to: string; template: string; params: Record<string, string> }[];
  const m = [...mails].reverse().find((x) => x.to === to && x.template === template);
  assert.ok(m, `no ${template} mail to ${to}`);
  return m;
}
const totp = async (secret: string, offset = 0) => ((await (await fetch(`${url}/__test/totp?secret=${secret}&offset=${offset}`)).json()) as { code: string }).code;
const reasonOf = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { if (e instanceof AuthClientError) return e; throw e; }
  assert.fail('expected the call to fail');
};

describe('against a live server', { skip: url ? false : 'set AUTH_CLIENT_E2E_URL to run' }, () => {
  const client = (deviceId = `web-${unique()}`) => {
    const storage = new MemoryTokenStorage();
    let expired = 0;
    return { storage, c: new AuthClient({ baseUrl: url!, storage, deviceId, onSessionExpired: () => expired++ }), expired: () => expired };
  };

  it('registers, confirms the email, and a short-lived access token is refreshed without the caller noticing', async () => {
    const { c, storage } = client();
    const email = `ts${unique()}@example.com`;
    assert.equal((await reasonOf(c.register({ email, password: PASSWORD }))).reason, 'terms_not_accepted');
    await c.register({ email, password: PASSWORD, acceptedVersions: { terms: 1 } });
    assert.equal((await reasonOf(c.login(email, PASSWORD))).reason, 'email_not_verified');
    await c.verifyEmailWithCode(email, (await lastMail(email, 'verify-email')).params.code!);
    assert.equal((await c.me()).email, email);

    const before = (await storage.read())!.accessToken;
    await new Promise((r) => setTimeout(r, 3000)); // the server issues 2-second access tokens
    assert.equal((await c.me()).emailVerified, true);
    assert.notEqual((await storage.read())!.accessToken, before);
  });

  it('the session ends for good when the refresh token is revoked', async () => {
    const { c, expired } = client();
    const email = `ts${unique()}@example.com`;
    await c.register({ email, password: PASSWORD, acceptedVersions: { terms: 1 } });
    await c.verifyEmailWithCode(email, (await lastMail(email, 'verify-email')).params.code!);
    const second = client();
    await second.c.login(email, PASSWORD);
    await second.c.sessions.revokeOthers();
    await new Promise((r) => setTimeout(r, 3000));
    assert.equal((await reasonOf(c.me())).status, 401);
    assert.equal(expired(), 1);
    assert.equal(await c.isSignedIn(), false);
  });

  it('two-step sign-in end to end: setup needs proof, a password stops at a challenge, codes work once, a recovery code works once', async () => {
    const { c, storage } = client();
    const email = `ts${unique()}@example.com`;
    await c.register({ email, password: PASSWORD, acceptedVersions: { terms: 1 } });
    await c.verifyEmailWithCode(email, (await lastMail(email, 'verify-email')).params.code!);

    assert.equal((await reasonOf(c.twoFactor.begin({ password: 'wrong-password-1' }))).reason, 'wrong_password');
    const setup = await c.twoFactor.begin({ password: PASSWORD });
    assert.match(setup.otpauthUri, /^otpauth:\/\/totp\//);
    const recovery = await c.twoFactor.enable(await totp(setup.secret));
    assert.equal(recovery.length, 10);
    assert.deepEqual(await c.twoFactor.status(), { enabled: true, recoveryCodesLeft: 10 });

    await c.logout();
    const stopped = await reasonOf(c.login(email, PASSWORD));
    assert.equal(stopped.needsTwoFactor, true);
    assert.equal(await storage.read(), null);
    assert.equal((await reasonOf(c.completeTwoFactor(stopped.challenge!, '000000'))).reason, 'invalid_code');
    await c.completeTwoFactor(stopped.challenge!, await totp(setup.secret, 1));
    assert.equal(await c.isSignedIn(), true);

    await c.logout();
    const second = (await reasonOf(c.login(email, PASSWORD))).challenge!;
    await c.completeTwoFactor(second, recovery[0]!);
    await c.logout();
    const third = (await reasonOf(c.login(email, PASSWORD))).challenge!;
    assert.equal((await reasonOf(c.completeTwoFactor(third, recovery[0]!))).reason, 'invalid_code');
    await c.completeTwoFactor(third, recovery[1]!);

    assert.equal((await reasonOf(c.deleteAccount({ password: PASSWORD }))).reason, 'two_factor_required');
    await c.twoFactor.disable({ password: PASSWORD, twoFactorCode: recovery[2]! });
    assert.equal((await c.twoFactor.status()).enabled, false);
  });

  it('passwordless sign-in, legal documents, consent before and after sign-in', async () => {
    const { c } = client('web-fixed-device');
    const email = `ts${unique()}@example.com`;
    await c.requestLoginCode(email);
    await new Promise((r) => setTimeout(r, 200));
    const code = (await lastMail(email, 'login-code')).params.code!;
    assert.equal((await reasonOf(c.loginWithCode(email, code))).reason, 'terms_not_accepted'); // a new account needs the documents
    await c.loginWithCode(email, code, { acceptedVersions: { terms: 1 } });
    assert.equal((await c.me()).hasPassword, false);

    const docs = await c.legal.list();
    assert.ok(docs.some((d) => d.type === 'terms'));
    const doc = await c.legal.get('terms', 'en');
    assert.ok(doc.sections.length > 0);
    assert.equal((await c.legal.status()).needsReaccept, false);

    const anon = new AuthClient({ baseUrl: url!, deviceId: 'web-fixed-device' });
    const states = await anon.consents.anonymous.set({ analytics: true });
    assert.equal(states.find((s) => s.category === 'analytics')!.granted, true);
    const claimed = await c.consents.claim();
    assert.equal(claimed.find((s) => s.category === 'analytics')!.granted, true);
    assert.ok((await c.sessions.list()).length >= 1);
  });
});
