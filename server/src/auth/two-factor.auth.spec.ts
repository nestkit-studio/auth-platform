import { randomBytes } from 'node:crypto';
import { SocialVerifier } from '../ports/auth-ports';
import { MemoryUserStore, MemoryMail, MemoryThrottleStore, MemoryTokenStore, MemoryTwoFactorStore, fakeHasher } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { base32Decode, stepOf, totpAt } from '../two-factor/totp';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { AuthError, AuthService } from './auth.service';

const reason = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AuthError).reason ?? `other:${String(e)}`; }
  return 'no error';
};
const challengeOf = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AuthError).challenge; }
  return undefined;
};

function setup(opts: { signUp?: boolean } = {}) {
  let now = new Date('2026-03-01T12:00:10Z');
  const clock = () => now;
  const users = new MemoryUserStore();
  const mail = new MemoryMail();
  const issued: string[] = [];
  const events: string[] = [];
  const store = new MemoryTwoFactorStore();
  const twoFactor = new TwoFactorService(store, { issuer: 'App', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: 'test-pepper-0123456789', now: clock });
  const google: SocialVerifier = {
    verify: async (t: string) => {
      const [, sub, email] = t.split(':');
      return { providerUserId: sub, email, emailVerified: true };
    },
  };
  const sessions = {
    issue: async (u: { id: string }) => (issued.push(u.id), { accessToken: `access-${u.id}` }),
    revoke: async () => undefined,
    revokeAll: async () => undefined,
  } as never;
  const auth = new AuthService(
    {
      users, hasher: fakeHasher, mail, sessions, throttle: new MemoryThrottleStore(), twoFactor,
      tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789', now: clock }),
      events: { emit: (e) => void events.push(e.type) },
      social: { google },
    },
    { verification: 'code', passwordless: { signUp: opts.signUp }, now: clock, deletionGraceMs: 86_400_000 },
  );
  const addUser = async (email: string, password: string | null = 'password-1') => {
    const u = await users.create({ email, passwordHash: password ? `h(${password})` : null, emailVerified: true, locale: 'en' });
    return users.users.get(u.id)!;
  };
  const code = (secret: string, offset = 0) => totpAt(base32Decode(secret), stepOf(now) + offset);
  const advance = (ms: number) => (now = new Date(now.getTime() + ms));
  /** Turns 2FA on for a user and returns the secret and recovery codes. */
  const enable = async (userId: string, password = 'password-1') => {
    const s = await auth.beginTwoFactorSetup(userId, { password });
    const codes = await auth.enableTwoFactor(userId, code(s.secret));
    advance(31_000); // the step used to enable is spent: move on, as a real person would
    return { secret: s.secret, codes };
  };
  return { auth, users, mail, issued, events, store, addUser, code, advance, enable, twoFactor, now: () => now, setNow: (d: Date) => (now = d) };
}

describe('two-factor sign-in', () => {
  it('does nothing to accounts that did not turn it on', async () => {
    const { auth, addUser, issued } = setup();
    const u = await addUser('a@example.com');
    expect((await auth.login({ email: 'a@example.com', password: 'password-1' })).accessToken).toBe(`access-${u.id}`);
    expect(issued).toHaveLength(1);
  });

  it('setup needs proof of who you are: a stolen session alone cannot turn it on', async () => {
    const { auth, addUser } = setup();
    const u = await addUser('a@example.com');
    expect(await reason(auth.beginTwoFactorSetup(u.id))).toBe('wrong_password');
    expect(await reason(auth.beginTwoFactorSetup(u.id, { password: 'nope' }))).toBe('wrong_password');
    expect(await reason(auth.enableTwoFactor(u.id, '123456'))).toBe('two_factor_not_started');
  });

  it('enabling gives recovery codes once, mails a notice and is only on after the first correct code', async () => {
    const { auth, addUser, mail, events, code } = setup();
    const u = await addUser('a@example.com');
    const s = await auth.beginTwoFactorSetup(u.id, { password: 'password-1' });
    expect(await reason(auth.enableTwoFactor(u.id, '000000'))).toBe('invalid_code');
    expect(await auth.twoFactorStatus(u.id)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    const codes = await auth.enableTwoFactor(u.id, code(s.secret));
    await auth.idle();
    expect(codes).toHaveLength(10);
    expect(await auth.twoFactorStatus(u.id)).toEqual({ enabled: true, recoveryCodesLeft: 10 });
    expect(events).toContain('two_factor_enabled');
    expect(mail.sent.at(-1)).toMatchObject({ template: 'two-factor-enabled', to: 'a@example.com' });
    expect(await reason(auth.beginTwoFactorSetup(u.id, { password: 'password-1' }))).toBe('two_factor_enabled');
  });

  it('a password alone no longer signs in: a challenge comes back and no session is issued', async () => {
    const { auth, addUser, enable, issued } = setup();
    const u = await addUser('a@example.com');
    await enable(u.id);
    issued.length = 0;
    const p = auth.login({ email: 'a@example.com', password: 'password-1' });
    expect(await reason(p)).toBe('two_factor_required');
    expect(await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' }))).toMatch(/^[0-9a-f]{64}$/);
    expect(issued).toEqual([]);
    // A wrong password still does not reveal anything about 2FA.
    expect(await reason(auth.login({ email: 'a@example.com', password: 'wrong-password' }))).toBe('invalid_credentials');
  });

  it('the code completes the sign-in once; the challenge cannot be reused', async () => {
    const { auth, addUser, enable, code, issued } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    const challenge = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect((await auth.completeTwoFactor(challenge, code(secret))).accessToken).toBe(`access-${u.id}`);
    expect(await reason(auth.completeTwoFactor(challenge, code(secret, 1)))).toBe('invalid_code');
    expect(issued.filter((x) => x === u.id)).toHaveLength(1);
  });

  it('a spent code, an old code and a made-up code all fail', async () => {
    const { auth, addUser, enable, code, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    const c1 = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    const used = code(secret);
    await auth.completeTwoFactor(c1, used);
    const c2 = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect(await reason(auth.completeTwoFactor(c2, used))).toBe('invalid_code'); // replay of the same code
    expect(await reason(auth.completeTwoFactor(c2, '000000'))).toBe('invalid_code');
    advance(31_000);
    expect((await auth.completeTwoFactor(c2, code(secret))).accessToken).toMatch(/^access-/);
  });

  it('wrong codes lock the second step for that account, and the right code does not unlock early', async () => {
    const { auth, addUser, enable, code, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    const challenge = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) seen.push(await reason(auth.completeTwoFactor(challenge, '000000')));
    expect(seen[0]).toBe('invalid_code');
    expect(seen).toContain('account_locked');
    expect(await reason(auth.completeTwoFactor(challenge, code(secret)))).toBe('account_locked');
    advance(16 * 60_000);
    const fresh = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect((await auth.completeTwoFactor(fresh, code(secret))).accessToken).toMatch(/^access-/);
  });

  it('a recovery code signs in once, warns the owner, and is gone afterwards', async () => {
    const { auth, addUser, enable, mail, events } = setup();
    const u = await addUser('a@example.com');
    const { codes } = await enable(u.id);
    const c1 = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect((await auth.completeTwoFactor(c1, codes[0].toLowerCase())).accessToken).toBe(`access-${u.id}`);
    await auth.idle();
    expect(events).toContain('recovery_code_used');
    expect(mail.sent.at(-1)).toMatchObject({ template: 'recovery-code-used' });
    const c2 = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect(await reason(auth.completeTwoFactor(c2, codes[0]))).toBe('invalid_code');
    expect((await auth.twoFactorStatus(u.id)).recoveryCodesLeft).toBe(9);
  });

  it('a challenge is tied to its account: another user\'s code does not complete it', async () => {
    const { auth, addUser, enable, code } = setup();
    const a = await addUser('a@example.com');
    const b = await addUser('b@example.com');
    await enable(a.id);
    const eb = await enable(b.id);
    const challengeA = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect(await reason(auth.completeTwoFactor(challengeA, code(eb.secret)))).toBe('invalid_code');
    expect(await reason(auth.completeTwoFactor(challengeA, eb.codes[0]))).toBe('invalid_code');
  });

  it('an expired challenge is refused', async () => {
    const { auth, addUser, enable, code, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    const challenge = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    advance(6 * 60_000);
    expect(await reason(auth.completeTwoFactor(challenge, code(secret)))).toBe('expired_code');
  });

  it('a garbage or foreign challenge is refused', async () => {
    const { auth } = setup();
    expect(await reason(auth.completeTwoFactor('x'.repeat(64), '123456'))).toBe('invalid_code');
  });

  it('two parallel completions with one challenge and one code open one session', async () => {
    const { auth, addUser, enable, code, issued } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    const challenge = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    issued.length = 0;
    const c = code(secret);
    const r = await Promise.allSettled([auth.completeTwoFactor(challenge, c), auth.completeTwoFactor(challenge, c)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(issued).toHaveLength(1);
  });

  it('a scheduled deletion is NOT cancelled by a password; only the finished sign-in cancels it', async () => {
    const { auth, addUser, enable, code, users, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    users.users.get(u.id)!.deletionDueAt = new Date(Date.now() + 10 * 86_400_000);
    const due = users.users.get(u.id)!.deletionDueAt;
    const challenge = (await challengeOf(auth.login({ email: 'a@example.com', password: 'password-1' })))!;
    expect(users.users.get(u.id)!.deletionDueAt).toEqual(due);
    advance(1000);
    const s = await auth.completeTwoFactor(challenge, code(secret));
    expect(s.deletionCancelled).toBe(true);
    expect(users.users.get(u.id)!.deletionDueAt ?? null).toBeNull();
  });

  it('there is no way around it through the other ways in: code by email and Google both ask for the second factor', async () => {
    const { auth, addUser, enable, mail, users, code } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);

    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const gated = auth.loginWithCode('a@example.com', mail.sent.at(-1)!.params.code!);
    expect(await reason(gated)).toBe('two_factor_required');

    await users.linkIdentity(u.id, 'google', 'sub-1');
    const g = auth.socialLogin('google', 'fake:sub-1:a@example.com');
    expect(await reason(g)).toBe('two_factor_required');
    const gc = await challengeOf(auth.socialLogin('google', 'fake:sub-1:a@example.com'));
    expect((await auth.completeTwoFactor(gc!, code(secret))).accessToken).toBe(`access-${u.id}`);
  });

  it('linking Google to an existing account with 2FA still stops at the second factor', async () => {
    const { auth, addUser, enable } = setup();
    const u = await addUser('a@example.com');
    await enable(u.id);
    expect(await reason(auth.socialLogin('google', 'fake:new-sub:a@example.com'))).toBe('two_factor_required');
  });
});

describe('two-factor on sensitive actions', () => {
  it('deleting, changing the email and exporting need the code on top of the password', async () => {
    const { auth, addUser, enable, code, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    expect(await reason(auth.deleteAccount(u.id, { password: 'password-1' }))).toBe('two_factor_required');
    expect(await reason(auth.deleteAccount(u.id, { password: 'wrong', twoFactorCode: code(secret) }))).toBe('wrong_password');
    expect(await reason(auth.deleteAccount(u.id, { password: 'password-1', twoFactorCode: '000000' }))).toBe('invalid_code');
    expect(await reason(auth.requestEmailChange(u.id, 'new@example.com', { password: 'password-1' }))).toBe('two_factor_required');
    advance(31_000);
    const r = await auth.deleteAccount(u.id, { password: 'password-1', twoFactorCode: code(secret) });
    expect(r.scheduledFor).toBeInstanceOf(Date);
  });

  it('a stolen session with the password cannot switch 2FA off or mint new recovery codes without the second factor', async () => {
    const { auth, addUser, enable, code, advance, mail } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    expect(await reason(auth.disableTwoFactor(u.id, { password: 'password-1' }))).toBe('two_factor_required');
    expect(await reason(auth.regenerateRecoveryCodes(u.id, { password: 'password-1' }))).toBe('two_factor_required');
    expect(await reason(auth.disableTwoFactor(u.id, { password: 'password-1', twoFactorCode: '000000' }))).toBe('invalid_code');
    expect(await auth.twoFactorStatus(u.id)).toMatchObject({ enabled: true });
    advance(31_000);
    const fresh = await auth.regenerateRecoveryCodes(u.id, { password: 'password-1', twoFactorCode: code(secret) });
    expect(fresh).toHaveLength(10);
    advance(31_000);
    await auth.disableTwoFactor(u.id, { password: 'password-1', twoFactorCode: code(secret) });
    await auth.idle();
    expect(await auth.twoFactorStatus(u.id)).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    expect(mail.sent.at(-1)).toMatchObject({ template: 'two-factor-disabled' });
    expect(await reason(auth.disableTwoFactor(u.id, { password: 'password-1' }))).toBe('two_factor_not_enabled');
  });

  it('after switching it off, a password signs in again', async () => {
    const { auth, addUser, enable, code, advance } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    await auth.disableTwoFactor(u.id, { password: 'password-1', twoFactorCode: code(secret) });
    advance(31_000);
    expect((await auth.login({ email: 'a@example.com', password: 'password-1' })).accessToken).toBe(`access-${u.id}`);
  });

  it('repeated wrong codes while enabling lock the attempts', async () => {
    const { auth, addUser } = setup();
    const u = await addUser('a@example.com');
    await auth.beginTwoFactorSetup(u.id, { password: 'password-1' });
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) seen.push(await reason(auth.enableTwoFactor(u.id, '000000')));
    expect(seen).toContain('account_locked');
  });

  it('erasing the account erases the second factor too', async () => {
    const { auth, addUser, enable, code, advance, store } = setup();
    const u = await addUser('a@example.com');
    const { secret } = await enable(u.id);
    advance(31_000);
    await auth.deleteAccount(u.id, { password: 'password-1', twoFactorCode: code(secret) });
    expect(store.records.has(u.id)).toBe(true); // scheduled, not erased yet
    advance(2 * 86_400_000);
    expect(await auth.purgeDueDeletions()).toEqual({ erased: 1, failed: 0 });
    expect(store.records.has(u.id)).toBe(false);
    expect(store.recovery.has(u.id)).toBe(false);
  });
});

describe('accounts without a password (sign-in by emailed code)', () => {
  it('cannot be used for sensitive actions with nothing but a session, and an emailed code is the proof', async () => {
    const { auth, addUser, mail } = setup();
    const u = await addUser('a@example.com', null);
    expect(await reason(auth.deleteAccount(u.id, {}))).toBe('reauth_required');
    expect(await reason(auth.deleteAccount(u.id, { emailCode: '123456' }))).toBe('invalid_code');
    await auth.requestReauthCode(u.id);
    const code = mail.sent.at(-1)!.params.code!;
    expect(mail.sent.at(-1)).toMatchObject({ template: 'reauth-code', to: 'a@example.com' });
    expect(await reason(auth.deleteAccount(u.id, { emailCode: code === '000000' ? '111111' : '000000' }))).toBe('invalid_code');
    await auth.requestReauthCode(u.id);
    const real = mail.sent.at(-1)!.params.code ?? code;
    const r = await auth.deleteAccount(u.id, { emailCode: real });
    expect(r.scheduledFor).toBeInstanceOf(Date);
  });

  it('an emailed code works once and not for another user', async () => {
    const { auth, addUser, mail } = setup();
    const a = await addUser('a@example.com', null);
    const b = await addUser('b@example.com', null);
    await auth.requestReauthCode(a.id);
    const code = mail.sent.at(-1)!.params.code!;
    expect(await reason(auth.deleteAccount(b.id, { emailCode: code }))).toBe('invalid_code');
    await auth.deleteAccount(a.id, { emailCode: code });
    expect(await reason(auth.deleteAccount(a.id, { emailCode: code }))).not.toBe('no error');
  });

  it('an account with a password gets no emailed reauth code', async () => {
    const { auth, addUser } = setup();
    const u = await addUser('a@example.com');
    expect(await reason(auth.requestReauthCode(u.id))).toBe('not_found');
  });

  it('can set up 2FA with an emailed code, and then needs the second factor too', async () => {
    const { auth, addUser, mail, code, advance } = setup();
    const u = await addUser('a@example.com', null);
    await auth.requestReauthCode(u.id);
    const s = await auth.beginTwoFactorSetup(u.id, { emailCode: mail.sent.at(-1)!.params.code! });
    await auth.enableTwoFactor(u.id, code(s.secret));
    advance(31_000);
    await auth.requestReauthCode(u.id);
    expect(await reason(auth.deleteAccount(u.id, { emailCode: mail.sent.at(-1)!.params.code! }))).toBe('two_factor_required');
  });
});
