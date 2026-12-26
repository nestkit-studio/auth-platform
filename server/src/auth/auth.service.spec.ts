import { AuthError, AuthService, AuthServiceOptions } from './auth.service';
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
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { TokenRecord, TokenStore } from '../ports/token-store';
import { OneTimeTokenService } from '../tokens/one-time-token.service';

class MemUsers implements UserStore {
  users = new Map<string, AuthUser>();
  identities = new Map<string, string>();
  private n = 0;
  async findByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async findByIdentity(p: SocialProvider, id: string) {
    const uid = this.identities.get(`${p}:${id}`);
    return uid ? (this.users.get(uid) ?? null) : null;
  }
  async create(d: CreateUserData) {
    const u: AuthUser = {
      id: `u${++this.n}`,
      email: d.email,
      passwordHash: d.passwordHash,
      emailVerifiedAt: d.emailVerified ? new Date() : null,
      locale: d.locale,
    };
    this.users.set(u.id, u);
    return u;
  }
  async markEmailVerified(id: string) {
    const u = this.users.get(id)!;
    u.emailVerifiedAt ??= new Date();
  }
  async setLocale(id: string, locale: string) {
    this.users.get(id)!.locale = locale;
  }
  async updateEmail(id: string, email: string) {
    const u = this.users.get(id)!;
    u.email = email;
    u.emailVerifiedAt ??= new Date();
  }
  async setPasswordHash(id: string, h: string | null) {
    this.users.get(id)!.passwordHash = h;
  }
  async linkIdentity(id: string, p: SocialProvider, pid: string) {
    this.identities.set(`${p}:${pid}`, id);
  }
  async delete(id: string) {
    this.users.delete(id);
  }
}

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
}

function setup(
  opts: Partial<AuthServiceOptions> = {},
  social?: Record<string, SocialProfile>,
  audit?: MemAudit,
) {
  let now = new Date('2026-01-01T12:00:00Z');
  const users = new MemUsers();
  const mails: MailMessage[] = [];
  const revoked: string[] = [];
  const deleted: string[] = [];
  const mail: MailPort = { send: async (m) => void mails.push(m) };
  const sessions: SessionIssuer = {
    issue: async (u): Promise<AuthSession> => ({ accessToken: `jwt:${u.id}` }),
    revoke: async (id, family) => (revoked.push(`${id}:${family}`), true),
    revokeAll: async (id) => void revoked.push(id),
  };
  const tokens = new OneTimeTokenService(new MemTokens(), { pepper: 'p', now: () => now });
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
              verify: async (t) => {
                if (!social[t]) throw new Error('bad token');
                return social[t];
              },
            },
          }
        : undefined,
      exporter: { export: async (id) => ({ things: [`of:${id}`] }) },
      deletionHooks: [{ beforeDelete: async (id) => void deleted.push(id) }],
      audit,
    },
    { verification: 'code', now: () => now, ...opts },
  );
  return { svc, users, mails, revoked, deleted, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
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
    expect(await reason(s.svc.resendVerification('a@b.c'))).toBe('resend_too_soon');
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
    expect(await reason(s.svc.socialLogin('apple', 't1'))).toBe('social_unavailable');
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
    expect(await s.svc.exportData('u1')).toMatchObject({ user: { id: 'u1' }, things: ['of:u1'] });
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

  it('a passwordless social account can be deleted without a password', async () => {
    const s = setup({}, { t1: { providerUserId: 'g', email: 'a@b.c', emailVerified: true } });
    await s.svc.socialLogin('google', 't1');
    await s.svc.deleteAccount('u1');
    expect(s.users.users.size).toBe(0);
  });
});

describe('AuthService: login audit and new device', () => {
  const verifiedUser = async (audit: MemAudit) => {
    const s = setup({}, undefined, audit);
    const code = await registered(s);
    await s.svc.verifyEmailWithCode('a@b.c', code);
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
    expect(recent.map((e) => e.success)).toEqual([true, false]);
    expect(recent[1]).toMatchObject({ ip: '9.9.9.9', method: 'password' });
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
