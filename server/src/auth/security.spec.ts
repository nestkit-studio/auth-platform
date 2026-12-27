import { randomBytes } from 'node:crypto';
import { InvitationService } from '../invitations/invitation.service';
import { fakeHasher, MemoryInvitationStore, MemoryMail, MemoryThrottleStore, MemoryTokenStore, MemoryTwoFactorStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { base32Decode, stepOf, totpAt } from '../two-factor/totp';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { AuthError, AuthService, AuthServiceOptions } from './auth.service';

const reason = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AuthError).reason ?? `other:${String(e)}`; }
  return 'no error';
};

function setup(options: Partial<AuthServiceOptions> = {}, withTwoFactor = false) {
  let now = new Date('2026-04-01T12:00:10Z');
  const clock = () => now;
  const users = new MemoryUserStore();
  const mail = new MemoryMail();
  const sessions = { issue: async (u: { id: string }) => ({ accessToken: `access-${u.id}` }), revoke: async () => undefined, revokeAll: async () => undefined } as never;
  const twoFactor = withTwoFactor
    ? new TwoFactorService(new MemoryTwoFactorStore(), { issuer: 'App', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: 'test-pepper-0123456789', now: clock })
    : undefined;
  const auth = new AuthService(
    { users, hasher: fakeHasher, mail, sessions, throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789', now: clock }), twoFactor },
    { verification: 'code', passwordless: {}, now: clock, resendCooldownMs: 0, ...options },
  );
  const advance = (ms: number) => (now = new Date(now.getTime() + ms));
  const wrong = (real: string) => (real === '000000' ? '111111' : '000000');
  return { auth, users, mail, advance, wrong, twoFactor, now: () => now };
}

describe('guessing short codes cannot be made easier by asking for new ones', () => {
  it('emailed sign-in code: five wrong guesses lock the address even across fresh codes', async () => {
    const { auth, users, mail, advance, wrong } = setup();
    await users.create({ email: 'a@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    for (let i = 0; i < 5; i++) await reason(auth.loginWithCode('a@example.com', wrong(mail.sent.at(-1)!.params.code!)));
    // A brand-new code does not give a brand-new set of guesses: even the right one is refused while locked.
    advance(61_000);
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const fresh = mail.sent.at(-1)!.params.code!;
    expect(await reason(auth.loginWithCode('a@example.com', fresh))).toBe('too_many_attempts');
    advance(61 * 60_000);
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    expect((await auth.loginWithCode('a@example.com', mail.sent.at(-1)!.params.code!)).accessToken).toMatch(/^access-/);
  });

  it('password-reset code: the same lock, so a reset cannot be brute-forced in a day', async () => {
    const { auth, users, mail, advance, wrong } = setup();
    await users.create({ email: 'a@example.com', passwordHash: 'h(old-password)', emailVerified: true, locale: 'en' });
    const results: string[] = [];
    for (let round = 0; round < 3; round++) {
      await auth.forgotPassword('a@example.com');
      await auth.idle();
      const real = mail.sent.at(-1)!.params.code!;
      for (let i = 0; i < 5; i++) results.push(await reason(auth.verifyResetCode('a@example.com', wrong(real))));
      advance(61_000);
    }
    // After the first five wrong tries every later attempt is turned away without even looking at the code.
    expect(results.slice(5).every((r) => r === 'too_many_attempts')).toBe(true);
  });

  it('email confirmation code and the reauth code are covered too', async () => {
    const { auth, users, mail, advance, wrong } = setup();
    await auth.register({ email: 'a@example.com', password: 'password-1' });
    for (let i = 0; i < 6; i++) await reason(auth.verifyEmailWithCode('a@example.com', wrong(mail.sent.at(-1)!.params.code!)));
    advance(61_000);
    await auth.resendVerification('a@example.com');
    await auth.idle();
    expect(await reason(auth.verifyEmailWithCode('a@example.com', mail.sent.at(-1)!.params.code!))).toBe('too_many_attempts');

    const u = await users.create({ email: 'b@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    await auth.requestReauthCode(u.id);
    const real = mail.sent.at(-1)!.params.code!;
    for (let i = 0; i < 5; i++) await reason(auth.deleteAccount(u.id, { emailCode: wrong(real) }));
    advance(61_000);
    await auth.requestReauthCode(u.id);
    expect(await reason(auth.deleteAccount(u.id, { emailCode: mail.sent.at(-1)!.params.code! }))).toBe('too_many_attempts');
  });

  it('a right code resets the counter, so honest typos never add up across days', async () => {
    const { auth, users, mail, advance, wrong } = setup();
    await users.create({ email: 'a@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    for (let day = 0; day < 4; day++) {
      await auth.requestLoginCode('a@example.com');
      await auth.idle();
      const real = mail.sent.at(-1)!.params.code!;
      await reason(auth.loginWithCode('a@example.com', wrong(real)));
      await reason(auth.loginWithCode('a@example.com', wrong(real)));
      expect((await auth.loginWithCode('a@example.com', real)).accessToken).toMatch(/^access-/);
      advance(61_000);
    }
  });

  it('a different address is not locked by someone else\'s failures', async () => {
    const { auth, users, mail, wrong } = setup();
    await users.create({ email: 'a@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    await users.create({ email: 'b@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    await auth.requestLoginCode('a@example.com');
    await auth.requestLoginCode('b@example.com');
    await auth.idle();
    const codeA = mail.sent.find((m) => m.to === 'a@example.com')!.params.code!;
    const codeB = mail.sent.find((m) => m.to === 'b@example.com')!.params.code!;
    for (let i = 0; i < 6; i++) await reason(auth.loginWithCode('a@example.com', wrong(codeA)));
    expect((await auth.loginWithCode('b@example.com', codeB)).accessToken).toMatch(/^access-/);
  });
});

describe('email confirmation does not bypass the second factor', () => {
  it('a code that confirms the email still ends in two_factor_required when 2FA is on', async () => {
    const { auth, users, mail, twoFactor, now } = setup({ allowUnverifiedLogin: true }, true);
    await auth.register({ email: 'a@example.com', password: 'password-1' });
    const user = (await users.findByEmail('a@example.com'))!;
    const setupInfo = await twoFactor!.beginSetup(user.id, 'a@example.com');
    await twoFactor!.enable(user.id, totpAt(base32Decode(setupInfo.secret), stepOf(now())));
    expect(await reason(auth.verifyEmailWithCode('a@example.com', mail.sent.at(-1)!.params.code!))).toBe('two_factor_required');
  });
});

describe('client-controlled names never reach built-in object properties', () => {
  it('scope types like constructor or toString are unknown scopes, not crashes', async () => {
    const users = new MemoryUserStore();
    const u = await users.create({ email: 'a@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    const svc = new InvitationService(new MemoryInvitationStore(), users, {
      handlers: {
        home: {
          scopeName: async () => 'x', canInvite: async () => true, canManage: async () => true, isMember: async () => false,
          inviterStillAllowed: async () => true, join: async () => undefined,
        },
      },
    });
    for (const type of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(await reason(svc.create({ scope: { type, id: '1' }, email: 'b@example.com', role: 'member' }, u.id))).toBe('unknown_scope');
      expect(await reason(svc.listForScope({ type, id: '1' }, u.id))).toBe('unknown_scope');
    }
  });
});

describe('the two-factor challenge survives unusual user ids', () => {
  it('an id that contains the separator still maps to exactly that user', async () => {
    let now = new Date('2026-04-01T12:00:10Z');
    const clock = () => now;
    const users = new MemoryUserStore();
    const issued: string[] = [];
    const sessions = { issue: async (u: { id: string }) => (issued.push(u.id), { accessToken: 'a' }), revoke: async () => undefined, revokeAll: async () => undefined } as never;
    const twoFactor = new TwoFactorService(new MemoryTwoFactorStore(), { issuer: 'App', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: 'test-pepper-0123456789', now: clock });
    const auth = new AuthService(
      { users, hasher: fakeHasher, mail: new MemoryMail(), sessions, throttle: new MemoryThrottleStore(), twoFactor, tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789', now: clock }) },
      { verification: 'code', now: clock },
    );
    const make = async (id: string, email: string) => {
      const u = await users.create({ email, passwordHash: 'h(password-1)', emailVerified: true, locale: 'en' });
      users.users.delete(u.id);
      u.id = id;
      users.users.set(id, u);
      return u;
    };
    await make('victim', 'victim@example.com');
    const tricky = await make('password|x|victim', 'tricky@example.com');
    const s = await twoFactor.beginSetup(tricky.id, 'tricky@example.com');
    await twoFactor.enable(tricky.id, totpAt(base32Decode(s.secret), stepOf(now)));
    now = new Date(now.getTime() + 31_000);

    let challenge = '';
    try { await auth.login({ email: 'tricky@example.com', password: 'password-1' }); } catch (e) { challenge = (e as AuthError).challenge!; }
    const session = await auth.completeTwoFactor(challenge, totpAt(base32Decode(s.secret), stepOf(now)));
    expect(session).toBeDefined();
    expect(issued).toEqual(['password|x|victim']);
  });
});

describe('an unknown address costs the same work as a known one', () => {
  /** Counts what a code check asks of the stores: if it matches for known and unknown addresses, timing cannot tell them apart. */
  function counting() {
    const calls: string[] = [];
    const wrap = <T extends object>(name: string, target: T): T =>
      new Proxy(target, {
        get(t, prop, r) {
          const v = Reflect.get(t, prop, r);
          return typeof v === 'function' ? (...a: unknown[]) => (calls.push(`${name}.${String(prop)}`), v.apply(t, a)) : v;
        },
      });
    return { calls, wrap };
  }

  it('verify-email and the reset code ask the stores the same questions for a registered and an unknown address', async () => {
    for (const run of [
      (a: AuthService, email: string) => a.verifyEmailWithCode(email, '123456'),
      (a: AuthService, email: string) => a.verifyResetCode(email, '123456'),
    ]) {
      const { calls, wrap } = counting();
      const users = new MemoryUserStore();
      await users.create({ email: 'known@example.com', passwordHash: 'x', emailVerified: false, locale: 'en' });
      const auth = new AuthService(
        {
          users, hasher: fakeHasher, mail: new MemoryMail(), sessions: { issue: async () => ({ accessToken: 'a' }), revoke: async () => undefined, revokeAll: async () => undefined } as never,
          throttle: wrap('throttle', new MemoryThrottleStore()), tokens: new OneTimeTokenService(wrap('tokens', new MemoryTokenStore()), { pepper: 'test-pepper-0123456789' }),
        },
        { verification: 'code' },
      );
      const shape = async (email: string) => {
        calls.length = 0;
        expect(await reason(run(auth, email))).toBe('invalid_code');
        return [...calls].sort();
      };
      expect(await shape('unknown@example.com')).toEqual(await shape('known@example.com'));
      expect(calls.length).toBeGreaterThan(0);
    }
  });
});
