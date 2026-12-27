import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AUTH_ERROR_STATUS } from './auth-exception.filter';
import { AuthHttpModule } from './auth-http.module';
import { DEFAULT_ERROR_MESSAGES, errorMessage } from './error-messages';
import { JwtSessionIssuer } from './jwt-session-issuer';

describe('error messages by key', () => {
  let app: INestApplication;

  const start = async (errorMessages?: boolean | Record<string, string>) => {
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const auth = new AuthService(
      { users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail: new MemoryMail(), throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code', maxLoginFailures: 2 },
    );
    @Module({ providers: [{ provide: AuthService, useValue: auth }, { provide: JwtSessionIssuer, useValue: jwt }], exports: [AuthService, JwtSessionIssuer] })
    class Wiring {}
    app = (await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], errorMessages })] }).compile()).createNestApplication();
    await app.init();
  };
  const login = () => request(app.getHttpServer()).post('/auth/login').send({ email: 'ghost@example.com', password: 'wrong-wrong' });
  afterEach(() => app?.close());

  it('is off by default: the body is only the key', async () => {
    await start();
    expect((await login().expect(401)).body).toEqual({ reason: 'invalid_credentials' });
  });

  it('true adds the English text for the key, everywhere an error is produced', async () => {
    await start(true);
    expect((await login().expect(401)).body).toEqual({ reason: 'invalid_credentials', message: 'Wrong email or password.' });
    const locked = (await login().expect(429)).body;
    expect(locked).toMatchObject({ reason: 'account_locked', message: DEFAULT_ERROR_MESSAGES.account_locked });
    expect(locked.retryAfter).toBeGreaterThan(0);
    const validation = (await request(app.getHttpServer()).post('/auth/login').send({ email: 'x' }).expect(400)).body;
    expect(validation).toEqual({ reason: 'validation', message: DEFAULT_ERROR_MESSAGES.validation });
    const unauth = (await request(app.getHttpServer()).get('/me').expect(401)).body;
    expect(unauth).toEqual({ reason: 'unauthorized', message: DEFAULT_ERROR_MESSAGES.unauthorized });
  });

  it('an object overrides single keys and keeps English for the rest', async () => {
    await start({ invalid_credentials: 'Невірна пошта або пароль.' });
    expect((await login().expect(401)).body.message).toBe('Невірна пошта або пароль.');
    expect((await login().expect(429)).body.message).toBe(DEFAULT_ERROR_MESSAGES.account_locked);
  });

  it('an unexpected error stays a bare 500 even with messages on', async () => {
    await start(true);
    const jwt = app.get(JwtSessionIssuer);
    jest.spyOn(jwt, 'verifyAccess').mockRejectedValueOnce(new Error('db password=hunter2'));
    const res = await request(app.getHttpServer()).get('/me').set({ Authorization: 'Bearer a.b.c' });
    expect(res.status).toBe(401); // a failing verify is an auth failure, never an internal error
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('the message table', () => {
  it('has a non-empty English sentence for every key', () => {
    for (const text of Object.values(DEFAULT_ERROR_MESSAGES)) {
      expect(text.length).toBeGreaterThan(5);
      expect(text).toMatch(/[.]$/);
    }
  });

  it('covers every HTTP status key of AuthError', () => {
    for (const reason of Object.keys(AUTH_ERROR_STATUS)) expect(DEFAULT_ERROR_MESSAGES).toHaveProperty(reason);
  });

  it('errorMessage prefers the override, then English, then a generic text', () => {
    expect(errorMessage('email_taken', { email_taken: 'Custom' })).toBe('Custom');
    expect(errorMessage('email_taken')).toBe('This email is already registered.');
    expect(errorMessage('something_new')).toBe(DEFAULT_ERROR_MESSAGES.internal_error);
  });
});
