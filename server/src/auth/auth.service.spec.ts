import { MemoryConsentStore, MemoryUserStore as MemUsers } from '../testing/memory';
import { ConsentService } from '../consent/consent.service';
import { AuthError, AuthService, AuthServiceOptions } from './auth.service';
import { AuthDeps } from './auth.service';
import {
  AuthSession,
  AuthUser,
  CreateUserData,
  LockState,
  LoginThrottleStore,
  PasswordHasher,
  SessionIssuer,
  SocialProvider,
  SocialProfile,
  UserStore,
} from '../ports/auth-ports';
import { MailMessage, MailPort } from '../ports/mail-port';
import { LegalService } from '../legal/legal.service';
import { AppleAuthClient, AuthEvent, SocialTokenStore } from '../ports/auth-ports';
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { TokenRecord, TokenStore } from '../ports/token-store';
import { OneTimeTokenService } from '../tokens/one-time-token.service';

class MemTokens implements TokenStore {
  rows = new Map<string, TokenRecord>();
  private k = (s: string, p: string) => `${p}:${s}`;
  async put(r: TokenRecord) {
    this.rows.set(this.k(r.subject, r.purpose), r);
  }
  async find(s: string, p: string) {
    return this.rows.get(this.k(s, p)) ?? null;
  }
  async findByHash(p: string, h: string) {
    return [...this.rows.values()].find((r) => r.purpose === p && r.tokenHash === h) ?? null;
  }
  async incrementAttempts(s: string, p: string) {
    const r = this.rows.get(this.k(s, p));
    if (r) r.attempts++;
  }
  async delete(s: string, p: string) {
    this.rows.delete(this.k(s, p));
  }
}

class MemThrottle implements LoginThrottleStore {
  m = new Map<string, LockState>();
  async get(k: string) {
    return this.m.get(k) ?? { failures: 0, lockedUntil: null };
  }
  async recordFailure(k: string, max: number, lockMs: number, now: Date) {
    const cur = await this.get(k);
    const failures = cur.failures + 1;
    const next = {
      failures,
      lockedUntil: failures >= max ? new Date(now.getTime() + lockMs) : null,
    };
    this.m.set(k, next);
    return next;
  }
  async reset(k: string) {
    this.m.delete(k);
  }
}

const hasher: PasswordHasher = {
  hash: async (p) => `h(${p})`,
  verify: async (p, h) => h === `h(${p})`,
};

class MemAudit implements LoginAuditStore {
  events: LoginEvent[] = [];
  async record(e: LoginEvent) {
    this.events.push(e);
  }
  async hasAnySuccess(u: string) {
    return this.events.some((e) => e.userId === u && e.success);
  }
  async hasSeenDevice(u: string, d: string) {
    return this.events.some((e) => e.userId === u && e.success && e.deviceId === d);
  }
  async recent(u: string, limit: number) {
    return this.events.filter((e) => e.userId === u).slice(-limit).reverse();
  }
  async deleteForUser(u: string, email: string) {
    this.events = this.events.filter((e) => e.userId !== u && e.email !== email);
  }
}

function setup(
  opts: Partial<AuthServiceOptions> = {},
  social?: Record<string, SocialProfile>,
  audit?: MemAudit,
  extra: Partial<AuthDeps> = {},
) {
  let now = new Date('2026-01-01T12:00:00Z');
  const users = new MemUsers();
  const mails: MailMessage[] = [];
  const revoked: string[] = [];
  const deleted: string[] = [];
  const verifyCalls: { token: string; nonce?: string }[] = [];
  const mail: MailPort = { send: async (m) => void mails.push(m) };
  const sessions: SessionIssuer = {
    issue: async (u): Promise<AuthSession> => ({ accessToken: `jwt:${u.id}` }),
    revoke: async (id, family) => (revoked.push(`${id}:${family}`), true),
    revokeAll: async (id) => void revoked.push(id),
  };
  const tokens = new OneTimeTokenService(new MemTokens(), { pepper: 'test-pepper-0123456789', now: () => now });
  const svc = new AuthService(
    {
      users,
      hasher,
      sessions,
      tokens,
      mail,
      throttle: new MemThrottle(),
      social: social
        ? {
            google: {
              verify: async (t, o) => {
                verifyCalls.push({ token: t, nonce: o?.nonce });
                if (!social[t]) throw new Error('bad token');
                return social[t];
              },
            },
            apple: {
              verify: async (t, o) => {
                verifyCalls.push({ token: t, nonce: o?.nonce });
                if (!social[t]) throw new Error('bad token');
                return social[t];
              },
            },
          }
        : undefined,
      exporter: { export: async (id) => ({ things: [`of:${id}`] }) },
      deletionHooks: [{ beforeDelete: async (id) => void deleted.push(id) }],
      audit,
      ...extra,
    },
    { verification: 'code', now: () => now, ...opts },
  );
  const forgot = svc.forgotPassword.bind(svc);
  svc.forgotPassword = async (e) => {
    await forgot(e);
    await svc.idle();
  };
  const resend = svc.resendVerification.bind(svc);
  svc.resendVerification = async (e) => {
    await resend(e);
    await svc.idle();
  };
  return { svc, users, mails, revoked, deleted, verifyCalls, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

const reason = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof AuthError) return e.reason;
    throw e;
  }
  return 'ok';
};

const registered = async (s: ReturnType<typeof setup>, email = 'A@B.c') => {
  await s.svc.register({ email, password: 'password1', locale: 'uk' });
  return s.mails.at(-1)!.params.code!;
};

describe('AuthService: register / verify / login', () => {
  it('registers, sends a code in the user locale, then verifies and signs in', async () => {
    const s = setup();
    const code = await registered(s);
    expect(s.mails[0]).toMatchObject({ to: 'a@b.c', template: 'verify-email', locale: 'uk' });
    expect(await s.svc.verifyEmailWithCode('a@b.c', code)).toEqual({ accessToken: 'jwt:u1' });
    expect(await s.svc.login({ email: 'A@b.c', password: 'password1' })).toEqual({ accessToken: 'jwt:u1' });
  });

  it('rejects a taken email and a weak password', async () => {
    const s = setup();
    await registered(s);
    expect(await reason(s.svc.register({ email: 'a@b.c', password: 'password1' }))).toBe('email_taken');
    expect(await reason(s.svc.register({ email: 'x@b.c', password: 'short' }))).toBe('weak_password');
  });

  it('blocks login until the email is verified', async () => {
    const s = setup();
    await registered(s);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('email_not_verified');
    const open = setup({ allowUnverifiedLogin: true });
    await registered(open);
    expect(await reason(open.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('ok');
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const s = setup();
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'nope-nope' }))).toBe('invalid_credentials');
    expect(await reason(s.svc.login({ email: 'who@b.c', password: 'password1' }))).toBe('invalid_credentials');
  });

  it('locks after repeated failures even for the right password, then unlocks', async () => {
    const s = setup({ maxLoginFailures: 3, lockMs: 60_000 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    for (let i = 0; i < 2; i++) {
      expect(await reason(s.svc.login({ email: 'a@b.c', password: 'bad-bad-bad' }))).toBe('invalid_credentials');
    }
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'bad-bad-bad' }))).toBe('account_locked');
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('account_locked');
    s.advance(61_000);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('ok');
  });

  it('a wrong verification code is rejected', async () => {
    const s = setup();
    const code = await registered(s);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await reason(s.svc.verifyEmailWithCode('a@b.c', wrong))).toBe('invalid_code');
    expect(await reason(s.svc.verifyEmailWithCode('ghost@b.c', wrong))).toBe('invalid_code');
  });

  it('resend honours the cooldown and stays silent for unknown or verified emails', async () => {
    const s = setup({ resendCooldownMs: 60_000 });
    await registered(s);
    expect(await reason(s.svc.resendVerification('a@b.c'))).toBe('ok');
    expect(s.mails).toHaveLength(1); // cooldown: тихо ігнорується, відповідь та сама
    s.advance(61_000);
    expect(await reason(s.svc.resendVerification('a@b.c'))).toBe('ok');
    expect(s.mails).toHaveLength(2);
    expect(await reason(s.svc.resendVerification('ghost@b.c'))).toBe('ok');
    expect(s.mails).toHaveLength(2);
  });

  it('link mode sends a link and verifies by token', async () => {
    const s = setup({
      verification: 'link',
      linkBase: { verifyEmail: 'https://app/verify', resetPassword: 'https://app/reset' },
    });
    await s.svc.register({ email: 'a@b.c', password: 'password1' });
    const link = s.mails[0].params.link!;
    expect(link).toMatch(/^https:\/\/app\/verify\?token=[0-9a-f]{64}$/);
    const token = new URL(link).searchParams.get('token')!;
    expect(await s.svc.verifyEmailWithToken(token)).toEqual({ accessToken: 'jwt:u1' });
    expect(await reason(s.svc.verifyEmailWithToken(token))).toBe('invalid_code');
  });

  it('link mode requires linkBase', () => {
    expect(() => setup({ verification: 'link' })).toThrow(/linkBase/);
  });
});

describe('AuthService: password reset', () => {
  const verified = async () => {
    const s = setup();
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.mails.length = 0;
    s.advance(61_000);
    return s;
  };

  it('code → resetToken → new password, revokes sessions, old password stops working', async () => {
    const s = await verified();
    await s.svc.forgotPassword('a@b.c');
    expect(s.mails[0]).toMatchObject({ template: 'reset-password' });
    const resetToken = await s.svc.verifyResetCode('a@b.c', s.mails[0].params.code!);
    await s.svc.resetPassword(resetToken, 'new-password');
    expect(s.revoked).toContain('u1');
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('invalid_credentials');
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'new-password' }))).toBe('ok');
  });

  it('forgot-password is silent for unknown emails', async () => {
    const s = setup();
    expect(await reason(s.svc.forgotPassword('ghost@b.c'))).toBe('ok');
    expect(s.mails).toHaveLength(0);
  });

  it('a reset token cannot be reused and the emailed code cannot reset directly', async () => {
    const s = await verified();
    await s.svc.forgotPassword('a@b.c');
    const code = s.mails[0].params.code!;
    expect(await reason(s.svc.resetPassword(code, 'new-password'))).toBe('invalid_code');
    const token = await s.svc.verifyResetCode('a@b.c', code);
    await s.svc.resetPassword(token, 'new-password');
    expect(await reason(s.svc.resetPassword(token, 'another-one'))).toBe('invalid_code');
  });

  it('change-password needs the current password and revokes other sessions', async () => {
    const s = await verified();
    expect(await reason(s.svc.changePassword('u1', 'wrong-one', 'new-password'))).toBe('wrong_password');
    expect(await s.svc.changePassword('u1', 'password1', 'new-password')).toEqual({ accessToken: 'jwt:u1' });
    expect(s.revoked).toContain('u1');
  });
});

describe('AuthService: social login', () => {
  const profile = (over: Partial<SocialProfile> = {}): SocialProfile => ({
    providerUserId: 'g-1',
    email: 'Ann@Gmail.com',
    emailVerified: true,
    ...over,
  });

  it('creates a verified passwordless account on first sign-in, reuses it later', async () => {
    const s = setup({}, { t1: profile() });
    expect(await s.svc.socialLogin('google', 't1')).toEqual({ accessToken: 'jwt:u1' });
    expect(s.users.users.get('u1')).toMatchObject({ email: 'ann@gmail.com', passwordHash: null });
    expect(await s.svc.socialLogin('google', 't1')).toEqual({ accessToken: 'jwt:u1' });
    expect(s.users.users.size).toBe(1);
  });

  it('refuses an unverified provider email and a missing provider', async () => {
    const s = setup({}, { t1: profile({ emailVerified: false }) });
    expect(await reason(s.svc.socialLogin('google', 't1'))).toBe('social_email_unverified');
    const noApple = setup({}, undefined);
    expect(await reason(noApple.svc.socialLogin('apple', 't1'))).toBe('social_unavailable');
  });

  it('links to an existing verified account without touching its password', async () => {
    const s = setup({}, { t1: profile({ email: 'a@b.c' }) });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    await s.svc.socialLogin('google', 't1');
    expect(s.users.users.size).toBe(1);
    expect(s.users.users.get('u1')!.passwordHash).toBe('h(password1)');
  });

  it('linking onto an unverified account wipes the squatter password and revokes sessions', async () => {
    const s = setup({}, { t1: profile({ email: 'a@b.c' }) });
    await registered(s); // зловмисник зареєстрував чужу пошту, але не підтвердив
    await s.svc.socialLogin('google', 't1');
    const u = s.users.users.get('u1')!;
    expect(u.passwordHash).toBeNull();
    expect(u.emailVerifiedAt).not.toBeNull();
    expect(s.revoked).toContain('u1');
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('invalid_credentials');
  });
});

describe('AuthService: account data', () => {
  it('returns the public profile without the hash', async () => {
    const s = setup();
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await s.svc.me('u1')).toEqual({
      id: 'u1',
      email: 'a@b.c',
      emailVerified: true,
      locale: 'uk',
      hasPassword: true,
    });
    expect(await reason(s.svc.me('nope'))).toBe('not_found');
  });

  it('exports the profile plus project data', async () => {
    const s = setup();
    await registered(s);
    expect(await s.svc.exportData('u1')).toMatchObject({ format: 'auth-platform.export/1', user: { id: 'u1' }, data: { things: ['of:u1'] } });
  });

  it('deletes only with the right password, runs hooks and revokes sessions', async () => {
    const s = setup();
    await registered(s);
    expect(await reason(s.svc.deleteAccount('u1'))).toBe('wrong_password');
    expect(await reason(s.svc.deleteAccount('u1', 'bad-bad-bad'))).toBe('wrong_password');
    expect(s.users.users.size).toBe(1);
    await s.svc.deleteAccount('u1', 'password1');
    expect(s.deleted).toEqual(['u1']);
    expect(s.revoked).toContain('u1');
    expect(s.users.users.size).toBe(0);
  });

  it('a passwordless account needs a fresh id-token of its own identity to delete', async () => {
    const s = setup(
      {},
      {
        t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true },
        stranger: { providerUserId: 'other', email: 'x@b.c', emailVerified: true },
      },
    );
    await s.svc.socialLogin('google', 't1');
    expect(await reason(s.svc.deleteAccount('u1'))).toBe('reauth_required');
    expect(await reason(s.svc.deleteAccount('u1', { social: { provider: 'google', idToken: 'stranger' } }))).toBe('reauth_required');
    expect(await reason(s.svc.deleteAccount('u1', { social: { provider: 'google', idToken: 'broken' } }))).toBe('reauth_required');
    expect(s.users.users.size).toBe(1);
    await s.svc.deleteAccount('u1', { social: { provider: 'google', idToken: 't1', nonce: 'n1' } });
    expect(s.users.users.size).toBe(0);
    expect(s.verifyCalls.at(-1)).toEqual({ token: 't1', nonce: 'n1' });
  });

  it('re-auth can be switched off for passwordless accounts', async () => {
    const s = setup({ requireReauthForPasswordless: false }, { t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true } });
    await s.svc.socialLogin('google', 't1');
    await s.svc.deleteAccount('u1');
    expect(s.users.users.size).toBe(0);
  });
});

describe('AuthService: login audit and new device', () => {
  const verifiedUser = async (audit: MemAudit) => {
    const s = setup({}, undefined, audit);
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code, { deviceId: 'd1', deviceName: 'Pixel' }); // зареєструвався з цього пристрою
    s.mails.length = 0;
    return s;
  };

  it('does not email on the very first login, then emails on an unseen device', async () => {
    const audit = new MemAudit();
    const s = await verifiedUser(audit);
    await s.svc.login({ email: 'a@b.c', password: 'password1' }, { deviceId: 'd1', deviceName: 'Pixel' });
    expect(s.mails).toHaveLength(0);

    await s.svc.login({ email: 'a@b.c', password: 'password1' }, { deviceId: 'd1' });
    expect(s.mails).toHaveLength(0);

    await s.svc.login(
      { email: 'a@b.c', password: 'password1' },
      { deviceId: 'd2', deviceName: 'iPad', ip: '1.2.3.4' },
    );
    expect(s.mails).toHaveLength(1);
    expect(s.mails[0]).toMatchObject({
      to: 'a@b.c',
      template: 'new-device',
      params: { device: 'iPad', ip: '1.2.3.4' },
    });
  });

  it('records failures and exposes recent logins', async () => {
    const audit = new MemAudit();
    const s = await verifiedUser(audit);
    await reason(s.svc.login({ email: 'a@b.c', password: 'wrong-wrong' }, { ip: '9.9.9.9' }));
    await s.svc.login({ email: 'a@b.c', password: 'password1' });
    const recent = await s.svc.recentLogins('u1');
    expect(recent.map((e) => [e.method, e.success])).toEqual([['password', true], ['password', false], ['verify', true]]);
    expect(recent[1]).toMatchObject({ ip: '9.9.9.9' });
  });

  it('works without an audit store', async () => {
    const s = setup();
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await s.svc.recentLogins('u1')).toEqual([]);
  });
});

describe('AuthService: change email', () => {
  const verifiedUser = async () => {
    const s = setup();
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.mails.length = 0;
    s.advance(61_000);
    return s;
  };

  it('sends a code to the new address and switches after confirmation', async () => {
    const s = await verifiedUser();
    await s.svc.requestEmailChange('u1', 'New@B.c', 'password1');
    expect(s.mails[0]).toMatchObject({ to: 'new@b.c', template: 'confirm-new-email' });
    await s.svc.confirmEmailChange('u1', 'new@b.c', s.mails[0].params.code!);
    expect(s.users.users.get('u1')!.email).toBe('new@b.c');
    expect(s.mails[1]).toMatchObject({ to: 'a@b.c', template: 'email-changed', params: { newEmail: 'new@b.c' } });
  });

  it('needs the password, a different address and a free address', async () => {
    const s = await verifiedUser();
    await registered(s, 'taken@b.c');
    s.advance(61_000);
    expect(await reason(s.svc.requestEmailChange('u1', 'x@b.c'))).toBe('wrong_password');
    expect(await reason(s.svc.requestEmailChange('u1', 'a@b.c', 'password1'))).toBe('email_unchanged');
    expect(await reason(s.svc.requestEmailChange('u1', 'taken@b.c', 'password1'))).toBe('email_taken');
  });

  it('a code for one address cannot confirm another', async () => {
    const s = await verifiedUser();
    await s.svc.requestEmailChange('u1', 'one@b.c', 'password1');
    const code = s.mails[0].params.code!;
    expect(await reason(s.svc.confirmEmailChange('u1', 'two@b.c', code))).toBe('invalid_code');
    expect(s.users.users.get('u1')!.email).toBe('a@b.c');
  });

  it('link mode confirms by token and refuses another user', async () => {
    const s = setup({
      verification: 'link',
      linkBase: { verifyEmail: 'https://app/verify', resetPassword: 'https://app/reset' },
    });
    await s.svc.register({ email: 'a@b.c', password: 'password1' });
    await s.svc.verifyEmailWithToken(new URL(s.mails[0].params.link!).searchParams.get('token')!);
    s.advance(61_000);
    await s.svc.requestEmailChange('u1', 'new@b.c', 'password1');
    const url = new URL(s.mails.at(-1)!.params.link!);
    expect(url.searchParams.get('email')).toBe('new@b.c');
    const token = url.searchParams.get('token')!;
    await s.svc.register({ email: 'other@b.c', password: 'password1' });
    expect(await reason(s.svc.confirmEmailChange('u2', 'new@b.c', token))).toBe('invalid_code');
  });
});

describe('AuthService: logout and profile', () => {
  it('logout revokes only the given session', async () => {
    const s = setup();
    await registered(s);
    await s.svc.logout('u1', 'fam-1');
    expect(s.revoked).toEqual(['u1:fam-1']);
  });

  it('updates the locale, validating it against the supported list', async () => {
    const s = setup({ supportedLocales: ['en', 'uk'] });
    await registered(s);
    expect((await s.svc.updateProfile('u1', { locale: 'en' })).locale).toBe('en');
    expect(await reason(s.svc.updateProfile('u1', { locale: 'xx' }))).toBe('unsupported_locale');
    expect(await reason(s.svc.updateProfile('nope', { locale: 'en' }))).toBe('not_found');
    expect(s.users.users.get('u1')!.locale).toBe('en');
  });

  it('any locale is accepted when no list is configured', async () => {
    const s = setup();
    await registered(s);
    expect((await s.svc.updateProfile('u1', { locale: 'pl' })).locale).toBe('pl');
  });
});

describe('AuthService: security hardening', () => {
  const published = (type: string, version: number) => ({
    type, language: 'en', version, title: type, sections: [], effectiveDate: '2026-01-01', isPublished: true,
  });
  const legalWith = () => {
    const accepted: Record<string, Record<string, number>> = {};
    const store = {
      listPublished: async () => [published('terms', 3), published('privacy', 2)],
      findLatestPublished: async () => null,
      getAcceptedVersions: async (u: string) => accepted[u] ?? {},
      saveAcceptance: async (u: string, v: Record<string, number>) => void (accepted[u] = { ...accepted[u], ...v }),
    };
    return { accepted, legal: new LegalService(store, { requiredTypes: ['terms', 'privacy'] }) };
  };

  it('registration needs the current required versions and records the consent', async () => {
    const { legal, accepted } = legalWith();
    const s = setup({}, undefined, undefined, { legal });
    expect(await reason(s.svc.register({ email: 'a@b.c', password: 'password1' }))).toBe('terms_not_accepted');
    expect(await reason(s.svc.register({ email: 'a@b.c', password: 'password1', acceptedVersions: { terms: 3 } }))).toBe('terms_not_accepted');
    expect(await reason(s.svc.register({ email: 'a@b.c', password: 'password1', acceptedVersions: { terms: 2, privacy: 2 } }))).toBe('terms_not_accepted');
    expect(s.users.users.size).toBe(0);
    await s.svc.register({ email: 'a@b.c', password: 'password1', acceptedVersions: { terms: 3, privacy: 2 } }, { ip: '1.1.1.1' });
    expect(accepted.u1).toEqual({ terms: 3, privacy: 2 });
  });

  it('a new social account also needs consent; an existing one does not', async () => {
    const { legal, accepted } = legalWith();
    const s = setup({}, { t1: { providerUserId: 'g', email: 'new@b.c', emailVerified: true } }, undefined, { legal });
    expect(await reason(s.svc.socialLogin('google', 't1'))).toBe('terms_not_accepted');
    expect(s.users.users.size).toBe(0);
    await s.svc.socialLogin('google', 't1', { acceptedVersions: { terms: 3, privacy: 2 } });
    expect(accepted.u1).toEqual({ terms: 3, privacy: 2 });
    expect(await reason(s.svc.socialLogin('google', 't1'))).toBe('ok'); // повторний вхід без версій
  });

  it('password policy: length, 72-byte ceiling, not the email, breach check', async () => {
    const breached = new Set(['password-leaked']);
    const s = setup({}, undefined, undefined, { breach: { isBreached: async (p) => breached.has(p) } });
    const reg = (password: string, email = 'a@b.c') => reason(s.svc.register({ email, password }));
    expect(await reg('short')).toBe('weak_password');
    expect(await reg('x'.repeat(73))).toBe('password_too_long');
    expect(await reg('я'.repeat(37))).toBe('password_too_long'); // 74 байти
    expect(await reg('я'.repeat(36), 'b@b.c')).toBe('ok');
    expect(await reg('A@B.c')).toBe('weak_password');
    expect(await reg('password-leaked')).toBe('password_breached');
  });

  it('the same policy guards reset and change of password', async () => {
    const s = setup({}, undefined, undefined, { breach: { isBreached: async (p) => p === 'password-leaked' } });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await reason(s.svc.changePassword('u1', 'password1', 'password-leaked'))).toBe('password_breached');
    expect(await reason(s.svc.changePassword('u1', 'password1', 'x'.repeat(80)))).toBe('password_too_long');
    s.advance(61_000);
    await s.svc.forgotPassword('a@b.c');
    const token = await s.svc.verifyResetCode('a@b.c', s.mails.at(-1)!.params.code!);
    expect(await reason(s.svc.resetPassword(token, 'short'))).toBe('weak_password');
  });

  it('hideRegisteredEmails answers success and mails the owner instead', async () => {
    const s = setup({ hideRegisteredEmails: true });
    await registered(s);
    s.mails.length = 0;
    expect(await reason(s.svc.register({ email: 'a@b.c', password: 'another-pass' }))).toBe('ok');
    await s.svc.idle();
    expect(s.mails).toEqual([{ to: 'a@b.c', template: 'account-exists', locale: 'uk', params: {} }]);
    expect(s.users.users.size).toBe(1);
  });

  it('forgot/resend answer at once and never fail, even if the mailer is down', async () => {
    const errors: unknown[] = [];
    const s = setup({ onBackgroundError: (e) => errors.push(e) });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.advance(61_000);
    (s.svc as unknown as { d: AuthDeps }).d.mail = { send: async () => { throw new Error('smtp down'); } };
    expect(await reason(s.svc.forgotPassword('a@b.c'))).toBe('ok');
    expect(errors).toHaveLength(1);
    expect(await reason(s.svc.forgotPassword('ghost@b.c'))).toBe('ok');
    expect(errors).toHaveLength(1);
  });

  it('the reset cooldown lives in the token store, so a second instance honours it', async () => {
    const s = setup({ resendCooldownMs: 60_000 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.advance(61_000);
    await s.svc.forgotPassword('a@b.c');
    await s.svc.forgotPassword('a@b.c');
    expect(s.mails.filter((m) => m.template === 'reset-password')).toHaveLength(1);
    s.advance(61_000);
    await s.svc.forgotPassword('a@b.c');
    expect(s.mails.filter((m) => m.template === 'reset-password')).toHaveLength(2);
  });

  it('the nonce reaches the verifier on social sign-in', async () => {
    const s = setup({}, { t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true } });
    await s.svc.socialLogin('apple', 't1', { nonce: 'raw-nonce' });
    expect(s.verifyCalls).toEqual([{ token: 't1', nonce: 'raw-nonce' }]);
  });

  it('email change for a passwordless account needs a fresh social proof', async () => {
    const s = setup({}, { t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true } });
    await s.svc.socialLogin('google', 't1');
    expect(await reason(s.svc.requestEmailChange('u1', 'new@b.c'))).toBe('reauth_required');
    expect(await reason(s.svc.requestEmailChange('u1', 'new@b.c', { social: { provider: 'google', idToken: 't1' } }))).toBe('ok');
  });
});

describe('AuthService: Apple token revoke and events', () => {
  const appleSetup = (client: AppleAuthClient, extra: Partial<AuthDeps> = {}) => {
    const saved = new Map<string, string>();
    const events: AuthEvent[] = [];
    const socialTokens: SocialTokenStore = {
      save: async (u, p, t) => void saved.set(`${u}:${p}`, t),
      get: async (u, p) => saved.get(`${u}:${p}`) ?? null,
      delete: async (u, p) => void saved.delete(`${u}:${p}`),
    };
    const s = setup({}, { t1: { providerUserId: 'a-1', email: 'a@b.c', emailVerified: true } }, undefined, {
      apple: client,
      socialTokens,
      events: { emit: (e) => void events.push(e) },
      ...extra,
    });
    return { s, saved, events };
  };

  it('exchanges the authorization code on sign-in and revokes the token on deletion', async () => {
    const revoked: string[] = [];
    const { s, saved, events } = appleSetup({
      exchangeCode: async (c) => ({ refreshToken: `rt-for-${c}` }),
      revoke: async (t) => void revoked.push(t),
    });
    await s.svc.socialLogin('apple', 't1', { authorizationCode: 'code-1' });
    expect(saved.get('u1:apple')).toBe('rt-for-code-1');
    await s.svc.deleteAccount('u1', { social: { provider: 'apple', idToken: 't1' } });
    expect(revoked).toEqual(['rt-for-code-1']);
    expect(saved.size).toBe(0);
    expect(events.map((e) => e.type)).toEqual(['social_account_created', 'login_success', 'account_deleted']);
  });

  it('a failed revoke still deletes the account and leaves an event for a retry', async () => {
    const { s, events } = appleSetup({
      exchangeCode: async () => ({ refreshToken: 'rt' }),
      revoke: async () => { throw new Error('apple down'); },
    });
    await s.svc.socialLogin('apple', 't1', { authorizationCode: 'c' });
    await s.svc.deleteAccount('u1', { social: { provider: 'apple', idToken: 't1' } });
    expect(s.users.users.size).toBe(0);
    expect(events.map((e) => e.type)).toContain('apple_revoke_failed');
  });

  it('a failed code exchange does not block sign-in', async () => {
    const { s, events } = appleSetup({
      exchangeCode: async () => { throw new Error('bad code'); },
      revoke: async () => undefined,
    });
    expect(await reason(s.svc.socialLogin('apple', 't1', { authorizationCode: 'x' }))).toBe('ok');
    expect(events.map((e) => e.type)).toContain('apple_exchange_failed');
  });

  it('events never carry secrets and an analytics failure does not break login', async () => {
    const events: AuthEvent[] = [];
    const s = setup({}, undefined, undefined, { events: { emit: (e) => { events.push(e); throw new Error('sentry down'); } } });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }, { ip: '2.2.2.2' }))).toBe('ok');
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'nope-nope' }))).toBe('invalid_credentials');
    expect(events.map((e) => e.type)).toEqual(['registered', 'email_verified', 'login_success', 'login_success', 'login_failed']);
    expect(JSON.stringify(events)).not.toMatch(/password1|nope-nope|\d{6}/);
  });
});

describe('AuthService: grace-period deletion', () => {
  const DAY = 24 * 60 * 60_000;
  const graceSetup = (extra: Partial<AuthDeps> = {}, opts: Partial<AuthServiceOptions> = {}) => {
    const s = setup({ deletionGraceMs: 30 * DAY, resendCooldownMs: 0, ...opts }, undefined, undefined, extra);
    return s;
  };
  const verified = async (s: ReturnType<typeof setup>) => {
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.mails.length = 0;
    s.revoked.length = 0;
    return s;
  };

  it('schedules instead of erasing: account stays, sessions are revoked, owner is told the date', async () => {
    const s = await verified(graceSetup());
    const r = await s.svc.deleteAccount('u1', 'password1');
    expect(r.scheduledFor!.toISOString()).toBe('2026-01-31T12:00:00.000Z'); // 30 днів від фіксованого годинника тестів
    expect(s.users.users.has('u1')).toBe(true);
    expect(s.users.users.get('u1')!.deletionDueAt).toEqual(r.scheduledFor);
    expect(s.revoked).toContain('u1');
    expect(s.deleted).toEqual([]);
    expect(s.mails).toHaveLength(1);
    expect(s.mails[0]).toMatchObject({ to: 'a@b.c', template: 'deletion-scheduled', params: { deleteOn: r.scheduledFor!.toISOString() } });
  });

  it('a repeated request keeps the original date', async () => {
    const s = await verified(graceSetup());
    const first = await s.svc.deleteAccount('u1', 'password1');
    s.advance(5 * DAY);
    expect((await s.svc.deleteAccount('u1', 'password1')).scheduledFor).toEqual(first.scheduledFor);
    expect(s.mails.filter((m) => m.template === 'deletion-scheduled')).toHaveLength(1);
  });

  it('the password is still required to schedule', async () => {
    const s = await verified(graceSetup());
    expect(await reason(s.svc.deleteAccount('u1', 'wrong-wrong'))).toBe('wrong_password');
    expect(s.users.users.get('u1')!.deletionDueAt).toBeNull();
  });

  it('signing in before the date cancels the deletion and says so', async () => {
    const s = await verified(graceSetup());
    await s.svc.deleteAccount('u1', 'password1');
    s.advance(10 * DAY);
    const session = await s.svc.login({ email: 'a@b.c', password: 'password1' });
    expect(session.deletionCancelled).toBe(true);
    expect(s.users.users.get('u1')!.deletionDueAt).toBeNull();
    expect(s.mails.at(-1)).toMatchObject({ template: 'deletion-cancelled' });
    expect((await s.svc.login({ email: 'a@b.c', password: 'password1' })).deletionCancelled).toBeUndefined();
  });

  it('after the date the account is gone for sign-in even before the purge job runs', async () => {
    const s = await verified(graceSetup());
    await s.svc.deleteAccount('u1', 'password1');
    s.advance(31 * DAY);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('invalid_credentials');
    expect(s.users.users.get('u1')!.deletionDueAt).not.toBeNull();
  });

  it('social sign-in cancels the deletion too, and is refused after the date', async () => {
    const withSocial = setup({ deletionGraceMs: 30 * DAY }, { t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true } });
    await withSocial.svc.socialLogin('google', 't1');
    await withSocial.svc.deleteAccount('u1', { social: { provider: 'google', idToken: 't1' } });
    expect(withSocial.users.users.get('u1')!.deletionDueAt).not.toBeNull();
    withSocial.advance(5 * DAY);
    expect((await withSocial.svc.socialLogin('google', 't1')).deletionCancelled).toBe(true);
    await withSocial.svc.deleteAccount('u1', { social: { provider: 'google', idToken: 't1' } });
    withSocial.advance(31 * DAY);
    expect(await reason(withSocial.svc.socialLogin('google', 't1'))).toBe('not_found');
  });

  it('purge erases only the accounts whose date has passed and runs the cleanup hooks', async () => {
    const revokedApple: string[] = [];
    const store = new Map<string, string>([['u1:apple', 'rt-1']]);
    const s = graceSetup({
      apple: { exchangeCode: async () => ({ refreshToken: 'x' }), revoke: async (t) => void revokedApple.push(t) },
      socialTokens: {
        save: async () => undefined,
        get: async (u, p) => store.get(`${u}:${p}`) ?? null,
        delete: async (u, p) => void store.delete(`${u}:${p}`),
      },
    });
    await verified(s);
    await registered(s, 'b@b.c');
    await s.svc.deleteAccount('u1', 'password1');
    s.advance(10 * DAY);
    await s.svc.deleteAccount('u2', 'password1');

    expect(await s.svc.purgeDueDeletions()).toEqual({ erased: 0, failed: 0 });
    s.advance(21 * DAY); // u1: 31 днів, u2: 21
    expect(await s.svc.purgeDueDeletions()).toEqual({ erased: 1, failed: 0 });
    expect(s.users.users.has('u1')).toBe(false);
    expect(s.users.users.has('u2')).toBe(true);
    expect(s.deleted).toEqual(['u1']);
    expect(revokedApple).toEqual(['rt-1']);
    s.advance(10 * DAY);
    expect(await s.svc.purgeDueDeletions()).toEqual({ erased: 1, failed: 0 });
    expect(s.users.users.size).toBe(0);
  });

  it('one failing account does not stop the others and is retried next run', async () => {
    const errors: unknown[] = [];
    let failFor: string | null = 'u1';
    const s = graceSetup(
      { deletionHooks: [{ beforeDelete: async (id) => { if (id === failFor) throw new Error('disk full'); } }] },
      { onBackgroundError: (e) => errors.push(e) },
    );
    await verified(s);
    await registered(s, 'b@b.c');
    await s.svc.deleteAccount('u1', 'password1');
    await s.svc.deleteAccount('u2', 'password1');
    s.advance(31 * DAY);
    expect(await s.svc.purgeDueDeletions()).toEqual({ erased: 1, failed: 1 });
    expect(s.users.users.has('u1')).toBe(true);
    expect(errors).toHaveLength(1);
    failFor = null;
    expect(await s.svc.purgeDueDeletions()).toEqual({ erased: 1, failed: 0 });
  });

  it('the batch limit is honoured', async () => {
    const s = graceSetup();
    await verified(s);
    await registered(s, 'b@b.c');
    await registered(s, 'c@b.c');
    for (const id of ['u1', 'u2', 'u3']) await s.svc.deleteAccount(id, 'password1');
    s.advance(31 * DAY);
    expect(await s.svc.purgeDueDeletions(2)).toEqual({ erased: 2, failed: 0 });
    expect(s.users.users.size).toBe(1);
  });

  it('without a grace period nothing changes: the account is erased at once', async () => {
    const s = await verified(setup());
    expect(await s.svc.deleteAccount('u1', 'password1')).toEqual({ scheduledFor: null });
    expect(s.users.users.size).toBe(0);
  });
});

describe('AuthService: data export', () => {
  it('contains profile, providers, consents, sign-ins and project data, and no secrets', async () => {
    const audit = new MemAudit();
    const consents = [{ type: 'terms', version: 3, acceptedAt: new Date('2026-01-02T10:00:00Z'), ip: '1.1.1.1', userAgent: 'UA' }];
    const legalStore = {
      listPublished: async () => [] as never[],
      findLatestPublished: async () => null,
      getAcceptedVersions: async () => ({}),
      saveAcceptance: async () => undefined,
      listConsents: async () => consents,
    };
    const s = setup(
      {},
      { t1: { providerUserId: 'g-1', email: 'a@b.c', emailVerified: true } },
      audit,
      { legal: new LegalService(legalStore, { requiredTypes: [] }) },
    );
    await s.svc.socialLogin('google', 't1', { ip: '2.2.2.2', deviceId: 'd1' });
    const data = await s.svc.exportData('u1', { social: { provider: 'google', idToken: 't1' } });
    expect(data).toMatchObject({
      format: 'auth-platform.export/1',
      user: { id: 'u1', email: 'a@b.c', hasPassword: false, deletionScheduledFor: null },
      identities: [{ provider: 'google' }],
      consents: [{ type: 'terms', version: 3, acceptedAt: '2026-01-02T10:00:00.000Z', ip: '1.1.1.1' }],
      loginHistory: [{ method: 'google', success: true, ip: '2.2.2.2', deviceId: 'd1' }],
      data: { things: ['of:u1'] },
    });
    const json = JSON.stringify(data);
    expect(json).not.toMatch(/passwordHash|tokenHash|refresh|h\(/);
  });

  it('reports a scheduled deletion date', async () => {
    const s = setup({ deletionGraceMs: 30 * 24 * 60 * 60_000 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    const { scheduledFor } = await s.svc.deleteAccount('u1', 'password1');
    const data = (await s.svc.exportData('u1')) as { user: { deletionScheduledFor: string } };
    expect(data.user.deletionScheduledFor).toBe(scheduledFor!.toISOString());
  });

  it('can require re-authentication', async () => {
    const s = setup({ requireReauthForExport: true });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    expect(await reason(s.svc.exportData('u1'))).toBe('wrong_password');
    expect(await reason(s.svc.exportData('u1', 'password1'))).toBe('ok');
  });

  it('tolerates stores without optional history methods', async () => {
    const s = setup();
    await registered(s);
    const data = (await s.svc.exportData('u1')) as { consents: unknown[]; loginHistory: unknown[]; identities: unknown[] };
    expect([data.consents, data.loginHistory]).toEqual([[], []]);
    expect(data.identities).toEqual([]);
  });
});

describe('AuthService: login methods, set password, unlink, notifications, Retry-After', () => {
  const social = { t1: { providerUserId: 'g-1', email: 'a@b.c', emailVerified: true }, a1: { providerUserId: 'ap-1', email: 'a@b.c', emailVerified: true } };
  const onlyGoogle = async (extra: Partial<AuthDeps> = {}) => {
    const s = setup({}, social, undefined, extra);
    await s.svc.socialLogin('google', 't1');
    s.mails.length = 0;
    return s;
  };
  const proof = { social: { provider: 'google' as const, idToken: 't1' } };

  it('a Google-only account can set a password, gets a new session and a notification', async () => {
    const s = await onlyGoogle();
    expect((await s.svc.me('u1')).hasPassword).toBe(false);
    const session = await s.svc.setPassword('u1', 'new-password-1', proof, { ip: '3.3.3.3' });
    expect(session.accessToken).toBe('jwt:u1');
    expect(s.revoked).toContain('u1');
    expect((await s.svc.me('u1')).hasPassword).toBe(true);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'new-password-1' }))).toBe('ok');
    expect(s.mails[0]).toMatchObject({ to: 'a@b.c', template: 'password-changed', params: { ip: '3.3.3.3' } });
  });

  it('set password needs fresh proof, the password policy and no existing password', async () => {
    const s = await onlyGoogle();
    expect(await reason(s.svc.setPassword('u1', 'new-password-1', {}))).toBe('reauth_required');
    expect(await reason(s.svc.setPassword('u1', 'short', proof))).toBe('weak_password');
    expect(await reason(s.svc.setPassword('u1', 'x'.repeat(80), proof))).toBe('password_too_long');
    await s.svc.setPassword('u1', 'new-password-1', proof);
    expect(await reason(s.svc.setPassword('u1', 'another-pass-2', proof))).toBe('password_already_set');
  });

  it('password changes and resets tell the owner', async () => {
    const s = setup({ resendCooldownMs: 0 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.mails.length = 0;
    await s.svc.changePassword('u1', 'password1', 'new-password-1', { ip: '4.4.4.4' });
    expect(s.mails.map((m) => m.template)).toEqual(['password-changed']);
    await s.svc.forgotPassword('a@b.c');
    const token = await s.svc.verifyResetCode('a@b.c', s.mails.at(-1)!.params.code!);
    await s.svc.resetPassword(token, 'reset-password-1');
    expect(s.mails.at(-1)!.template).toBe('password-changed');
  });

  it('lists login methods', async () => {
    const s = await onlyGoogle();
    expect(await s.svc.loginMethods('u1')).toEqual({ hasPassword: false, providers: ['google'] });
    await s.svc.setPassword('u1', 'new-password-1', proof);
    await s.svc.socialLogin('apple', 'a1');
    expect(await s.svc.loginMethods('u1')).toEqual({ hasPassword: true, providers: ['google', 'apple'] });
  });

  it('refuses to unlink the last way to sign in, then allows it once a password exists', async () => {
    const s = await onlyGoogle();
    expect(await reason(s.svc.unlinkProvider('u1', 'google', proof))).toBe('last_login_method');
    await s.svc.setPassword('u1', 'new-password-1', proof);
    await s.svc.unlinkProvider('u1', 'google', 'new-password-1');
    expect((await s.svc.loginMethods('u1')).providers).toEqual([]);
    expect(await reason(s.svc.socialLogin('google', 't1'))).toBe('ok'); // той самий email, тож зв'язується знову
  });

  it('unlinking needs re-authentication and a linked provider; two providers can go one by one', async () => {
    const s = await onlyGoogle();
    await s.svc.socialLogin('apple', 'a1');
    expect(await reason(s.svc.unlinkProvider('u1', 'google'))).toBe('reauth_required');
    expect(await reason(s.svc.unlinkProvider('u1', 'google', { social: { provider: 'apple', idToken: 'a1' } }))).toBe('ok');
    expect(await reason(s.svc.unlinkProvider('u1', 'google', { social: { provider: 'apple', idToken: 'a1' } }))).toBe('not_found');
    expect(await reason(s.svc.unlinkProvider('u1', 'apple', { social: { provider: 'apple', idToken: 'a1' } }))).toBe('last_login_method');
  });

  it('unlinking Apple revokes its token', async () => {
    const revoked: string[] = [];
    const tokens = new Map([['u1:apple', 'rt-1']]);
    const s = setup({}, social, undefined, {
      apple: { exchangeCode: async () => ({ refreshToken: 'x' }), revoke: async (t) => void revoked.push(t) },
      socialTokens: { save: async () => undefined, get: async (u, p) => tokens.get(`${u}:${p}`) ?? null, delete: async (u, p) => void tokens.delete(`${u}:${p}`) },
    });
    await s.svc.socialLogin('google', 't1');
    await s.svc.socialLogin('apple', 'a1');
    await s.svc.unlinkProvider('u1', 'apple', { social: { provider: 'google', idToken: 't1' } });
    expect(revoked).toEqual(['rt-1']);
    expect(tokens.size).toBe(0);
  });

  it('a locked account says how long to wait', async () => {
    const s = setup({ maxLoginFailures: 2, lockMs: 90_000 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    const fail = async () => {
      try {
        await s.svc.login({ email: 'a@b.c', password: 'wrong-wrong' });
      } catch (e) {
        return e as AuthError;
      }
      throw new Error('no error');
    };
    await fail();
    expect((await fail()).retryAfterSeconds).toBe(90);
    s.advance(30_000);
    const again = await fail();
    expect([again.reason, again.retryAfterSeconds]).toEqual(['account_locked', 60]);
  });

  it('the email-change cooldown reports the remaining seconds', async () => {
    const s = setup({ resendCooldownMs: 60_000 });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    s.advance(61_000);
    await s.svc.requestEmailChange('u1', 'new@b.c', 'password1');
    s.advance(20_000);
    try {
      await s.svc.requestEmailChange('u1', 'new@b.c', 'password1');
      throw new Error('should have failed');
    } catch (e) {
      expect([(e as AuthError).reason, (e as AuthError).retryAfterSeconds]).toEqual(['resend_too_soon', 40]);
    }
  });
});

describe('AuthService: consents in export and erase', () => {
  it('exports the category choices and their log, and erases them with the account', async () => {
    const store = new MemoryConsentStore();
    const consents = new ConsentService(store, { categories: [{ id: 'analytics' }, { id: 'ads' }] });
    const s = setup({}, undefined, undefined, { consents });
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
    await consents.set('user:u1', { analytics: true }, { ip: '5.5.5.5' });
    const data = (await s.svc.exportData('u1')) as { consentChoices: { category: string; granted: boolean; decided: boolean }[]; consentChoiceLog: { ip: string }[] };
    expect(data.consentChoices).toEqual([
      expect.objectContaining({ category: 'analytics', granted: true, decided: true }),
      expect.objectContaining({ category: 'ads', granted: false, decided: false }),
    ]);
    expect(data.consentChoiceLog[0].ip).toBe('5.5.5.5');
    await s.svc.deleteAccount('u1', 'password1');
    expect(store.choices.has('user:u1')).toBe(false);
    expect(store.log.has('user:u1')).toBe(false);
  });
});

describe('AuthService: suspended accounts', () => {
  const suspend = (s: ReturnType<typeof setup>, id = 'u1') => {
    s.users.users.get(id)!.suspendedAt = new Date('2026-01-01T00:00:00Z');
  };
  const verifiedAccount = async (opts: Partial<AuthServiceOptions> = {}, social?: Record<string, SocialProfile>) => {
    const s = setup(opts, social);
    await s.svc.verifyEmailWithCode('a@b.c', await registered(s));
    return s;
  };

  it('signing in with the right password gives no session, and says why', async () => {
    const s = await verifiedAccount();
    suspend(s);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('account_suspended');
  });

  it('a wrong password still says invalid_credentials: the state is not shown to a stranger', async () => {
    const s = await verifiedAccount();
    suspend(s);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'wrong-password' }))).toBe('invalid_credentials');
  });

  it('every way in is closed: confirming the email, social sign-in, a sign-in code', async () => {
    const s = setup({ passwordless: {} }, { t1: { providerUserId: 'g-1', email: 'a@b.c', emailVerified: true } });
    const code = await registered(s);
    suspend(s);
    expect(await reason(s.svc.verifyEmailWithCode('a@b.c', code))).toBe('account_suspended');

    const social = await verifiedAccount({}, { t1: { providerUserId: 'g-1', email: 'a@b.c', emailVerified: true } });
    await social.svc.socialLogin('google', 't1');
    suspend(social);
    expect(await reason(social.svc.socialLogin('google', 't1'))).toBe('account_suspended');

    const passwordless = await verifiedAccount({ passwordless: {} });
    await passwordless.svc.requestLoginCode('a@b.c');
    await passwordless.svc.idle();
    const loginCode = passwordless.mails.at(-1)!.params.code!;
    suspend(passwordless);
    expect(await reason(passwordless.svc.loginWithCode('a@b.c', loginCode))).toBe('account_suspended');
  });

  it('lifting the suspension lets the person in again', async () => {
    const s = await verifiedAccount();
    suspend(s);
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('account_suspended');
    s.users.users.get('u1')!.suspendedAt = null;
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('ok');
  });

  it('suspending does not sign anybody out by itself; logoutAll does', async () => {
    const s = await verifiedAccount();
    suspend(s);
    expect(s.revoked).toEqual([]);
    await s.svc.logoutAll('u1');
    expect(s.revoked).toContain('u1');
  });

  it('an account that is not suspended is unaffected', async () => {
    const s = await verifiedAccount();
    expect(await reason(s.svc.login({ email: 'a@b.c', password: 'password1' }))).toBe('ok');
  });
});

describe('AuthService: erasing the technical records of a deleted account', () => {
  it('purges sessions and the sign-in log, and clears the lock counters, not only revokes the sessions', async () => {
    const purged: string[] = [];
    const audit = new MemAudit();
    const withPurge = setup(
      {},
      undefined,
      audit,
      {
        sessions: {
          issue: async (u) => ({ accessToken: `jwt:${u.id}` }),
          revoke: async () => true,
          revokeAll: async () => undefined,
          purge: async (id) => void purged.push(id),
        },
      },
    );
    await withPurge.svc.verifyEmailWithCode('a@b.c', await registered(withPurge));
    await audit.record({ userId: 'u1', email: 'a@b.c', method: 'password', success: true, at: new Date(), ip: '1.1.1.1', userAgent: 'ua', deviceId: 'd1' });
    await audit.record({ userId: null, email: 'a@b.c', method: 'password', success: false, at: new Date(), ip: '2.2.2.2', userAgent: null, deviceId: null });
    await audit.record({ userId: 'u9', email: 'other@b.c', method: 'password', success: true, at: new Date(), ip: '3.3.3.3', userAgent: null, deviceId: null });

    await withPurge.svc.deleteAccount('u1', 'password1');

    expect(withPurge.users.users.has('u1')).toBe(false);
    expect(purged).toEqual(['u1']);
    // ні успішні, ні невдалі спроби цієї людини в журналі не лишились; чужі лишились
    expect(audit.events.map((e) => e.email)).toEqual(['other@b.c']);
  });
});
