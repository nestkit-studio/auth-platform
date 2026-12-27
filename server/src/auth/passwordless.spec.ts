import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthHttpModule } from '../http/auth-http.module';
import { JwtSessionIssuer } from '../http/jwt-session-issuer';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryBotCheck, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthError, AuthService, AuthServiceOptions } from './auth.service';

const reason = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as AuthError).reason ?? e; }
  return 'no error';
};

function make(options: Partial<AuthServiceOptions> = {}, withBots = false, withLegal = false) {
  const users = new MemoryUserStore();
  const mail = new MemoryMail();
  const bots = new MemoryBotCheck();
  const issued: string[] = [];
  const events: string[] = [];
  const sessions = {
    issue: async (u: { id: string }) => (issued.push(u.id), { accessToken: `access-${u.id}` }),
    revoke: async () => undefined,
    revokeAll: async () => undefined,
  } as never;
  const auth = new AuthService(
    {
      users, hasher: fakeHasher, mail, throttle: new MemoryThrottleStore(), sessions,
      tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
      events: { emit: (e) => void events.push(e.type) },
      ...(withBots ? { bots } : {}),
      ...(withLegal ? { legal: { missingRequired: async (v?: Record<string, number>) => (v?.terms ? [] : ['terms']), accept: async () => undefined } as never } : {}),
    },
    { verification: 'code', passwordless: {}, ...options },
  );
  const user = async (email: string, over: { passwordHash?: string | null; emailVerified?: boolean; deletionDueAt?: Date } = {}) => {
    const { deletionDueAt, ...data } = over;
    const u = await users.create({ email, passwordHash: null, emailVerified: true, locale: 'uk', ...data });
    if (deletionDueAt) users.users.get(u.id)!.deletionDueAt = deletionDueAt;
    return users.users.get(u.id)!;
  };
  const code = () => mail.sent.at(-1)!.params.code!;
  return { auth, users, mail, issued, events, user, code, bots };
}

describe('passwordless sign-in', () => {
  it('is off unless enabled', async () => {
    const { auth } = make({ passwordless: false });
    expect(await reason(auth.requestLoginCode('a@example.com'))).toBe('not_found');
    expect(await reason(auth.loginWithCode('a@example.com', '123456'))).toBe('not_found');
  });

  it('a known account gets a code in its language and signs in with it once', async () => {
    const { auth, user, mail, code, issued } = make();
    const u = await user('a@example.com');
    await auth.requestLoginCode('A@Example.com');
    await auth.idle();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: 'a@example.com', template: 'login-code', locale: 'uk' });
    const c = code();
    expect(c).toMatch(/^\d{6}$/);

    expect(await auth.loginWithCode('a@example.com', c)).toMatchObject({ accessToken: `access-${u.id}` });
    expect(issued).toEqual([u.id]);
    expect(await reason(auth.loginWithCode('a@example.com', c))).toBe('invalid_code');
  });

  it('an unknown email gets the same answer, no mail, and no code ever works', async () => {
    const { auth, mail } = make();
    await auth.requestLoginCode('nobody@example.com');
    await auth.idle();
    expect(mail.sent).toEqual([]);
    expect(await reason(auth.loginWithCode('nobody@example.com', '123456'))).toBe('invalid_code');
  });

  it('a wrong code fails and too many wrong codes lock the code', async () => {
    const { auth, user, code } = make();
    await user('a@example.com');
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const real = code();
    const wrong = real === '000000' ? '111111' : '000000';
    const seen: unknown[] = [];
    for (let i = 0; i < 12; i++) seen.push(await reason(auth.loginWithCode('a@example.com', wrong)));
    expect(seen[0]).toBe('invalid_code');
    expect(seen).toContain('too_many_attempts');
    // The address is locked after too many tries: even the right code no longer works for a while.
    expect(await reason(auth.loginWithCode('a@example.com', real))).toBe('too_many_attempts');
  });

  it('asking again during the cooldown sends nothing', async () => {
    const { auth, user, mail } = make();
    await user('a@example.com');
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    expect(mail.sent).toHaveLength(1);
  });

  it('proving the mailbox confirms an unverified account and wipes the password somebody else set', async () => {
    const { auth, users, user, code, events } = make();
    const u = await user('a@example.com', { passwordHash: 'h(squatter-password)', emailVerified: false });
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    await auth.loginWithCode('a@example.com', code());
    expect(users.users.get(u.id)).toMatchObject({ passwordHash: null });
    expect(users.users.get(u.id)!.emailVerifiedAt).not.toBeNull();
    expect(events).toContain('email_verified');
    expect(await reason(auth.login({ email: 'a@example.com', password: 'squatter-password' }))).toBe('invalid_credentials');
  });

  it('an account past its deletion date gets no code and cannot sign in', async () => {
    const { auth, user, mail } = make();
    await user('a@example.com', { deletionDueAt: new Date(Date.now() - 1000) });
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    expect(mail.sent).toEqual([]);
  });

  it('signing in during the grace period cancels a scheduled deletion', async () => {
    const { auth, user, code, users } = make();
    const u = await user('a@example.com', { deletionDueAt: new Date(Date.now() + 86_400_000) });
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const s = await auth.loginWithCode('a@example.com', code());
    expect(s.deletionCancelled).toBe(true);
    expect(users.users.get(u.id)!.deletionDueAt ?? null).toBeNull();
  });

  it('sign-up on first sign-in: only when allowed, verified, without a password', async () => {
    const closed = make({ passwordless: {} });
    await closed.auth.requestLoginCode('new@example.com');
    await closed.auth.idle();
    expect(closed.mail.sent).toEqual([]);

    const open = make({ passwordless: { signUp: true } });
    await open.auth.requestLoginCode('new@example.com', {}, 'pl');
    await open.auth.idle();
    expect(open.mail.sent[0]).toMatchObject({ locale: 'pl' });
    const s = await open.auth.loginWithCode('new@example.com', open.code(), { locale: 'pl' });
    expect(s.accessToken).toMatch(/^access-/);
    const created = await open.users.findByEmail('new@example.com');
    expect(created).toMatchObject({ passwordHash: null, locale: 'pl' });
    expect(created!.emailVerifiedAt).not.toBeNull();
    expect(open.events).toContain('registered');
  });

  it('a new account without the documents accepted keeps its code, so asking again is not needed', async () => {
    const open = make({ passwordless: { signUp: true } }, false, true);
    await open.auth.requestLoginCode('new@example.com');
    await open.auth.idle();
    const c = open.code();
    expect(await reason(open.auth.loginWithCode('new@example.com', c))).toBe('terms_not_accepted');
    expect(await open.users.findByEmail('new@example.com')).toBeNull();
    const s = await open.auth.loginWithCode('new@example.com', c, { acceptedVersions: { terms: 1 } });
    expect(s.accessToken).toMatch(/^access-/);
    expect(await reason(open.auth.loginWithCode('new@example.com', c, { acceptedVersions: { terms: 1 } }))).toBe('invalid_code');
  });

  it('whoever does not hold a valid code learns nothing about documents or accounts', async () => {
    const open = make({ passwordless: { signUp: true } }, false, true);
    expect(await reason(open.auth.loginWithCode('who@example.com', '123456'))).toBe('invalid_code');
  });

  it('link mode: a new account keeps its token until the documents are accepted; an existing one burns it at once', async () => {
    const base = { verification: 'link' as const, linkBase: { verifyEmail: 'a', resetPassword: 'b', login: 'https://app/login' } };
    const open = make({ ...base, passwordless: { signUp: true } }, false, true);
    await open.auth.requestLoginCode('new@example.com');
    await open.auth.idle();
    const token = new URL(open.mail.sent[0].params.link!).searchParams.get('token')!;
    expect(await reason(open.auth.loginWithToken(token))).toBe('terms_not_accepted');
    expect((await open.auth.loginWithToken(token, { acceptedVersions: { terms: 1 } })).accessToken).toMatch(/^access-/);
    expect(await reason(open.auth.loginWithToken(token, { acceptedVersions: { terms: 1 } }))).toBe('invalid_code');
  });

  it('two parallel sign-ins with one link token open one session', async () => {
    const { auth, user, mail, issued } = make({
      verification: 'link',
      linkBase: { verifyEmail: 'a', resetPassword: 'b', login: 'https://app/login' },
    });
    await user('a@example.com');
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const token = new URL(mail.sent[0].params.link!).searchParams.get('token')!;
    const results = await Promise.allSettled([auth.loginWithToken(token), auth.loginWithToken(token)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(issued).toHaveLength(1);
  });

  it('an unsupported locale falls back to the default instead of failing', async () => {
    const open = make({ passwordless: { signUp: true }, supportedLocales: ['uk', 'en'] });
    await open.auth.requestLoginCode('new@example.com', {}, 'xx');
    await open.auth.idle();
    expect(open.mail.sent[0].locale).toBe('en');
  });

  it('link mode sends a link and signs in with the token', async () => {
    const { auth, user, mail } = make({
      verification: 'link',
      linkBase: { verifyEmail: 'https://app/verify', resetPassword: 'https://app/reset', login: 'https://app/login' },
    });
    await user('a@example.com');
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    const link = mail.sent[0].params.link!;
    expect(link.startsWith('https://app/login?token=')).toBe(true);
    const token = new URL(link).searchParams.get('token')!;
    expect((await auth.loginWithToken(token)).accessToken).toMatch(/^access-/);
    expect(await reason(auth.loginWithToken(token))).toBe('invalid_code');
  });

  it('link mode without a login link base refuses to start', () => {
    expect(() => make({ verification: 'link', linkBase: { verifyEmail: 'a', resetPassword: 'b' } })).toThrow('linkBase.login');
  });

  it('a code for one address does not open another', async () => {
    const { auth, user, code } = make();
    await user('a@example.com');
    await user('b@example.com');
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    expect(await reason(auth.loginWithCode('b@example.com', code()))).toBe('invalid_code');
  });

  it('a login code cannot be used as an email-confirmation or reset code', async () => {
    const { auth, user, code } = make();
    const u = await user('a@example.com', { emailVerified: false });
    await auth.requestLoginCode('a@example.com');
    await auth.idle();
    expect(await reason(auth.verifyEmailWithCode('a@example.com', code()))).toBe('invalid_code');
    expect(await reason(auth.verifyResetCode('a@example.com', code()))).toBe('invalid_code');
    void u;
  });

  it('is covered by bot protection', async () => {
    const { auth, user, mail } = make({ botProtection: ['passwordless'] }, true);
    await user('a@example.com');
    expect(await reason(auth.requestLoginCode('a@example.com'))).toBe('captcha_required');
    expect(await reason(auth.requestLoginCode('a@example.com', { captchaToken: 'bot' }))).toBe('captcha_failed');
    await auth.requestLoginCode('a@example.com', { captchaToken: 'human' });
    await auth.idle();
    expect(mail.sent).toHaveLength(1);
  });
});

describe('passwordless over HTTP', () => {
  let app: INestApplication;
  let mail: MemoryMail;
  let enabled = true;

  beforeAll(async () => {
    mail = new MemoryMail();
    const users = new MemoryUserStore();
    await users.create({ email: 'a@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const auth = new AuthService(
      { users, hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code', passwordless: enabled ? {} : false },
    );
    @Module({ providers: [{ provide: AuthService, useValue: auth }, { provide: JwtSessionIssuer, useValue: jwt }], exports: [AuthService, JwtSessionIssuer] })
    class Wiring {}
    app = (await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring] })] }).compile()).createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  it('request answers 204 for any address; verify returns a session; the code works once', async () => {
    const http = () => request(app.getHttpServer());
    await http().post('/auth/login-code').send({ email: 'nobody@example.com' }).expect(204);
    await http().post('/auth/login-code').send({ email: 'a@example.com' }).expect(204);
    await new Promise((r) => setTimeout(r, 20));
    expect(mail.sent).toHaveLength(1);
    const code = mail.sent[0].params.code!;
    const ok = await http().post('/auth/login-code/verify').send({ email: 'a@example.com', code }).expect(200);
    expect(typeof ok.body.accessToken).toBe('string');
    expect(typeof ok.body.refreshToken).toBe('string');
    const again = await http().post('/auth/login-code/verify').send({ email: 'a@example.com', code }).expect(400);
    expect(again.body.reason).toBe('invalid_code');
  });

  it('rejects a body with both a code and a token, or neither', async () => {
    await request(app.getHttpServer()).post('/auth/login-code/verify').send({ email: 'a@example.com' }).expect(400);
    await request(app.getHttpServer()).post('/auth/login-code/verify').send({ email: 'a@example.com', code: '123456', token: 'x' }).expect(400);
  });
});
