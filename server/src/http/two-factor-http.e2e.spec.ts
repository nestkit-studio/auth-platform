import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryTwoFactorStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { base32Decode, stepOf, totpAt } from '../two-factor/totp';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { AuthHttpModule } from './auth-http.module';
import { JwtSessionIssuer } from './jwt-session-issuer';

describe('two-factor over HTTP', () => {
  let app: INestApplication;
  let mail: MemoryMail;
  const code = (secret: string, offset = 0) => totpAt(base32Decode(secret), stepOf(new Date()) + offset);
  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    mail = new MemoryMail();
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const auth = new AuthService(
      {
        users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(),
        tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
        twoFactor: new TwoFactorService(new MemoryTwoFactorStore(), { issuer: 'App', encryptionKey: randomBytes(32).toString('base64'), recoveryPepper: 'test-pepper-0123456789' }),
      },
      { verification: 'code' },
    );
    @Module({ providers: [{ provide: AuthService, useValue: auth }, { provide: JwtSessionIssuer, useValue: jwt }], exports: [AuthService, JwtSessionIssuer] })
    class Wiring {}
    app = (await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], errorMessages: true, rateLimits: Object.fromEntries(['sensitive', 'verify', 'login', 'passwordless', 'register'].map((k) => [k, { limit: 1000, windowMs: 60_000 }])) })] }).compile()).createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  async function signUp(email: string) {
    await http().post('/auth/register').send({ email, password: 'password-1' }).expect(204);
    const s = await http().post('/auth/verify-email').send({ email, code: mail.sent.filter((m) => m.to === email).at(-1)!.params.code }).expect(200);
    return s.body.accessToken as string;
  }

  it('the whole path: set up, sign in with a challenge, finish with a code, recovery code, switch off', async () => {
    const token = await signUp('a@example.com');
    await http().get('/me/2fa').expect(401);
    expect((await http().get('/me/2fa').set(bearer(token)).expect(200)).body).toEqual({ enabled: false, recoveryCodesLeft: 0 });

    // Setup needs the password.
    await http().post('/me/2fa/setup').set(bearer(token)).send({}).expect(401);
    const setup = (await http().post('/me/2fa/setup').set(bearer(token)).send({ password: 'password-1' }).expect(200)).body;
    expect(setup.otpauthUri).toContain(`secret=${setup.secret}`);
    await http().post('/me/2fa/enable').set(bearer(token)).send({ code: '000000' }).expect(400);
    const enabled = (await http().post('/me/2fa/enable').set(bearer(token)).send({ code: code(setup.secret) }).expect(200)).body;
    expect(enabled.recoveryCodes).toHaveLength(10);

    // A password alone is now refused with a challenge, and no tokens.
    const first = await http().post('/auth/login').send({ email: 'a@example.com', password: 'password-1' }).expect(401);
    expect(first.body).toMatchObject({ reason: 'two_factor_required', message: 'Enter the code from your authenticator app.' });
    expect(first.body.challenge).toMatch(/^[0-9a-f]{64}$/);
    expect(first.body.accessToken).toBeUndefined();

    await http().post('/auth/2fa').send({ challenge: first.body.challenge, code: '000000' }).expect(400);
    const done = await http().post('/auth/2fa').send({ challenge: first.body.challenge, code: code(setup.secret, 1) }).expect(200);
    expect(typeof done.body.accessToken).toBe('string');
    expect(typeof done.body.refreshToken).toBe('string');
    await http().post('/auth/2fa').send({ challenge: first.body.challenge, code: code(setup.secret, 1) }).expect(400);

    // A recovery code works through the same route, once.
    const second = (await http().post('/auth/login').send({ email: 'a@example.com', password: 'password-1' }).expect(401)).body.challenge;
    await http().post('/auth/2fa').send({ challenge: second, code: enabled.recoveryCodes[0] }).expect(200);
    const third = (await http().post('/auth/login').send({ email: 'a@example.com', password: 'password-1' }).expect(401)).body.challenge;
    await http().post('/auth/2fa').send({ challenge: third, code: enabled.recoveryCodes[0] }).expect(400);

    // Sensitive actions need the code too.
    await http().delete('/me/2fa').set(bearer(done.body.accessToken)).send({ password: 'password-1' }).expect(401);
    await http().delete('/me/2fa').set(bearer(done.body.accessToken)).send({ password: 'password-1', twoFactorCode: code(setup.secret, 1) }).expect(400); // spent step
    await http().delete('/me/2fa').set(bearer(done.body.accessToken)).send({ password: 'password-1', twoFactorCode: code(setup.secret, -1) }).expect(400); // older than the last accepted step
    await http().delete('/me/2fa').set(bearer(done.body.accessToken)).send({ password: 'password-1', twoFactorCode: enabled.recoveryCodes[1] }).expect(204);
    await http().post('/auth/login').send({ email: 'a@example.com', password: 'password-1' }).expect(200);
  });

  it('rejects malformed bodies, and the second step needs no session', async () => {
    await http().post('/auth/2fa').send({}).expect(400);
    await http().post('/auth/2fa').send({ challenge: 'x', code: '12' }).expect(400);
    await http().post('/auth/2fa').send({ challenge: 'x'.repeat(64), code: '123456', extra: 1 }).expect(400);
    await http().post('/auth/2fa').send({ challenge: 'x'.repeat(64), code: '123456' }).expect(400);
  });

  it('every management route needs a session', async () => {
    for (const [m, p] of [['post', '/me/2fa/setup'], ['post', '/me/2fa/enable'], ['delete', '/me/2fa'], ['post', '/me/2fa/recovery-codes'], ['post', '/me/reauth-code']] as const) {
      await (http() as unknown as Record<string, (u: string) => request.Test>)[m](p).send({}).expect(401);
    }
  });
});
