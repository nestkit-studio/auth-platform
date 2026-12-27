import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthError, AuthService } from '../auth/auth.service';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryBotCheck, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthHttpModule } from '../http/auth-http.module';
import { JwtSessionIssuer } from '../http/jwt-session-issuer';
import { HcaptchaBotCheck, RecaptchaBotCheck, TurnstileBotCheck } from './index';

type Call = { url: string; body: URLSearchParams };

function fakeFetch(reply: unknown, opts: { ok?: boolean; throws?: boolean } = {}) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: { body: string }) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    if (opts.throws) throw new Error('network');
    return { ok: opts.ok ?? true, json: async () => reply };
  };
  return { fetch, calls };
}

describe('captcha adapters', () => {
  it('Turnstile: sends secret, token and ip to the right endpoint and accepts success', async () => {
    const f = fakeFetch({ success: true });
    const bot = new TurnstileBotCheck({ secret: 's3', fetch: f.fetch });
    expect(await bot.verify({ token: 'tok', action: 'login', ip: '1.2.3.4' })).toBe(true);
    expect(f.calls[0].url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(Object.fromEntries(f.calls[0].body)).toEqual({ secret: 's3', response: 'tok', remoteip: '1.2.3.4' });
  });

  it('rejects a missing, empty or oversized token without calling the service', async () => {
    const f = fakeFetch({ success: true });
    const bot = new HcaptchaBotCheck({ secret: 's', fetch: f.fetch });
    for (const token of [undefined, '', 'x'.repeat(4097)]) expect(await bot.verify({ token, action: 'register' })).toBe(false);
    expect(f.calls).toHaveLength(0);
  });

  it('rejects when the service says no, answers 5xx, or is unreachable (fail closed by default)', async () => {
    expect(await new HcaptchaBotCheck({ secret: 's', fetch: fakeFetch({ success: false }).fetch }).verify({ token: 't', action: 'login' })).toBe(false);
    expect(await new HcaptchaBotCheck({ secret: 's', fetch: fakeFetch({}, { ok: false }).fetch }).verify({ token: 't', action: 'login' })).toBe(false);
    expect(await new HcaptchaBotCheck({ secret: 's', fetch: fakeFetch({}, { throws: true }).fetch }).verify({ token: 't', action: 'login' })).toBe(false);
  });

  it('failOpen lets people through only when the service is down, never when it says no', async () => {
    const down = new HcaptchaBotCheck({ secret: 's', failOpen: true, fetch: fakeFetch({}, { throws: true }).fetch });
    expect(await down.verify({ token: 't', action: 'login' })).toBe(true);
    const no = new HcaptchaBotCheck({ secret: 's', failOpen: true, fetch: fakeFetch({ success: false }).fetch });
    expect(await no.verify({ token: 't', action: 'login' })).toBe(false);
  });

  it('reCAPTCHA v3: a low score is refused, the threshold is configurable, the action must match when asked', async () => {
    const low = new RecaptchaBotCheck({ secret: 's', fetch: fakeFetch({ success: true, score: 0.3, action: 'login' }).fetch });
    expect(await low.verify({ token: 't', action: 'login' })).toBe(false);
    const lenient = new RecaptchaBotCheck({ secret: 's', minScore: 0.2, fetch: fakeFetch({ success: true, score: 0.3 }).fetch });
    expect(await lenient.verify({ token: 't', action: 'login' })).toBe(true);
    const strict = new RecaptchaBotCheck({ secret: 's', checkAction: true, fetch: fakeFetch({ success: true, score: 0.9, action: 'register' }).fetch });
    expect(await strict.verify({ token: 't', action: 'login' })).toBe(false);
    expect(await strict.verify({ token: 't', action: 'register' })).toBe(true);
  });

  it('Turnstile with checkAction refuses a token issued for another action', async () => {
    const bot = new TurnstileBotCheck({ secret: 's', checkAction: true, fetch: fakeFetch({ success: true, action: 'register' }).fetch });
    expect(await bot.verify({ token: 't', action: 'forgot' })).toBe(false);
  });

  it('does not wait forever for the service', async () => {
    const hang = (async (_: string, init: { signal?: AbortSignal }) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as never;
    const bot = new HcaptchaBotCheck({ secret: 's', timeoutMs: 20, fetch: hang });
    expect(await bot.verify({ token: 't', action: 'login' })).toBe(false);
  });
});

describe('bot protection in AuthService', () => {
  const stubSessions = { issue: async () => ({ accessToken: 'a' }), revoke: async () => undefined, revokeAll: async () => undefined } as never;
  const make = (protectedActions: ('register' | 'login' | 'forgot' | 'resend' | 'passwordless')[]) => {
    const users = new MemoryUserStore();
    const mail = new MemoryMail();
    const bots = new MemoryBotCheck();
    const events: { type: string; action?: string }[] = [];
    const svc = new AuthService(
      {
        users, hasher: fakeHasher, mail, throttle: new MemoryThrottleStore(), sessions: stubSessions, bots,
        tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
        events: { emit: (e) => void events.push(e) },
      },
      { verification: 'code', botProtection: protectedActions },
    );
    return { svc, users, mail, bots, events };
  };
  const reason = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { return (e as AuthError).reason ?? e; }
    return 'no error';
  };

  it('protected actions need a token and a pass; nothing is created or mailed on refusal', async () => {
    const { svc, users, mail, events } = make(['register', 'forgot', 'resend', 'login']);
    const input = { email: 'a@example.com', password: 'password1' };
    expect(await reason(svc.register(input))).toBe('captcha_required');
    expect(await reason(svc.register(input, { captchaToken: 'bot' }))).toBe('captcha_failed');
    expect(users.users.size).toBe(0);
    expect(events.filter((e) => e.type === 'captcha_failed').map((e) => e.action)).toEqual(['register']);

    await svc.register(input, { captchaToken: 'human' });
    expect(users.users.size).toBe(1);
    expect(mail.sent).toHaveLength(1);

    expect(await reason(svc.login(input))).toBe('captcha_required');
    expect(await reason(svc.forgotPassword('a@example.com'))).toBe('captcha_required');
    expect(await reason(svc.resendVerification('a@example.com', { captchaToken: 'bot' }))).toBe('captcha_failed');
    await svc.forgotPassword('a@example.com', { captchaToken: 'human' });
    await svc.idle();
  });

  it('the answer for forgot-password does not depend on the email existing', async () => {
    const { svc } = make(['forgot']);
    const known = await reason(svc.forgotPassword('nobody@example.com'));
    const withToken = await reason(svc.forgotPassword('nobody@example.com', { captchaToken: 'human' }));
    expect(known).toBe('captcha_required');
    expect(withToken).toBe('no error');
  });

  it('actions that were not listed are not checked at all', async () => {
    const { svc, bots } = make(['register']);
    await svc.forgotPassword('a@example.com');
    expect(await reason(svc.login({ email: 'a@example.com', password: 'password1' }))).toBe('invalid_credentials');
    expect(bots.calls).toHaveLength(0);
  });

  it('refuses to start when protection is on but no checker was given', () => {
    expect(() => new AuthService(
      { users: new MemoryUserStore(), hasher: fakeHasher, mail: new MemoryMail(), throttle: new MemoryThrottleStore(), sessions: stubSessions, tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code', botProtection: ['login'] },
    )).toThrow('botProtection');
  });
});

describe('bot protection over HTTP', () => {
  let app: INestApplication;
  const mail = new MemoryMail();

  beforeAll(async () => {
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const auth = new AuthService(
      {
        users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), bots: new MemoryBotCheck(),
        tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
      },
      { verification: 'code', botProtection: ['register', 'forgot'] },
    );
    @Module({
      providers: [{ provide: AuthService, useValue: auth }, { provide: JwtSessionIssuer, useValue: jwt }],
      exports: [AuthService, JwtSessionIssuer],
    })
    class Wiring {}
    app = (await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], errorMessages: true })] }).compile()).createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  const body = { email: 'x@example.com', password: 'password1' };

  it('reads the token from X-Captcha-Token and answers with a reason key', async () => {
    const missing = await request(app.getHttpServer()).post('/auth/register').send(body).expect(400);
    expect(missing.body).toMatchObject({ reason: 'captcha_required', message: 'Complete the human check first.' });
    const bad = await request(app.getHttpServer()).post('/auth/register').set('X-Captcha-Token', 'bot').send(body).expect(400);
    expect(bad.body.reason).toBe('captcha_failed');
    await request(app.getHttpServer()).post('/auth/register').set('X-Captcha-Token', 'human').send(body).expect(204);
  });

  it('forgot-password is protected and gives the same answer for any email', async () => {
    await request(app.getHttpServer()).post('/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(400);
    await request(app.getHttpServer()).post('/auth/forgot-password').set('X-Captcha-Token', 'human').send({ email: 'nobody@example.com' }).expect(204);
    await request(app.getHttpServer()).post('/auth/forgot-password').set('X-Captcha-Token', 'human').send({ email: 'x@example.com' }).expect(204);
  });

  it('an unprotected route ignores the header', async () => {
    await request(app.getHttpServer()).post('/auth/login').set('X-Captcha-Token', 'bot').send({ ...body, password: 'wrong-password' }).expect(401);
  });
});
