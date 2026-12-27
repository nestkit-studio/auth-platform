import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { ConsentService } from '../consent/consent.service';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryConsentStore, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthHttpModule } from './auth-http.module';
import { JwtSessionIssuer } from './jwt-session-issuer';

describe('consents and login methods over HTTP', () => {
  let app: INestApplication;
  let mail: MemoryMail;
  let auth: AuthService;
  let store: MemoryConsentStore;

  const start = async (opts: { maxLoginFailures?: number } = {}) => {
    mail = new MemoryMail();
    store = new MemoryConsentStore();
    const consents = new ConsentService(store, { categories: [{ id: 'essential', required: true }, { id: 'analytics' }, { id: 'ads' }] });
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40), checkSessionOnVerify: true });
    const profiles: Record<string, { providerUserId: string; email: string; emailVerified: boolean }> = {
      'g-token': { providerUserId: 'g-1', email: 'social@example.com', emailVerified: true },
    };
    auth = new AuthService(
      {
        users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), consents,
        tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
        social: { google: { verify: async (t) => profiles[t] ?? Promise.reject(new Error('bad')) } },
      },
      { verification: 'code', ...opts },
    );
    @Module({
      providers: [{ provide: AuthService, useValue: auth }, { provide: JwtSessionIssuer, useValue: jwt }, { provide: ConsentService, useValue: consents }],
      exports: [AuthService, JwtSessionIssuer, ConsentService],
    })
    class Wiring {}
    const mod = await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring] })] }).compile();
    app = mod.createNestApplication();
    await app.init();
  };
  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const emailUser = async (email = 'a@example.com') => {
    await auth.register({ email, password: 'password1' });
    return (await auth.verifyEmailWithCode(email, mail.sent.at(-1)!.params.code!)).accessToken;
  };
  afterEach(() => app?.close());

  it('signed-in consents: read defaults, set, withdraw, history', async () => {
    await start();
    const t = await emailUser();
    const first = await http().get('/me/consents').set(bearer(t)).expect(200);
    expect(first.body.map((c: { category: string; granted: boolean }) => [c.category, c.granted])).toEqual([['essential', true], ['analytics', false], ['ads', false]]);
    const set = await http().put('/me/consents').set(bearer(t)).send({ choices: { analytics: true } }).expect(200);
    expect(set.body.find((c: { category: string }) => c.category === 'analytics')).toMatchObject({ granted: true, decided: true });
    await http().put('/me/consents').set(bearer(t)).send({ choices: { essential: false } }).expect(400);
    await http().put('/me/consents').set(bearer(t)).send({ choices: { nope: true } }).expect(400);
    await http().put('/me/consents').set(bearer(t)).send({ choices: {}, extra: 1 }).expect(400);
    const w = await http().delete('/me/consents').set(bearer(t)).expect(200);
    expect(w.body.filter((c: { granted: boolean }) => c.granted).map((c: { category: string }) => c.category)).toEqual(['essential']);
    const hist = await http().get('/me/consents/history').set(bearer(t)).expect(200);
    expect(hist.body.map((h: { category: string; granted: boolean }) => `${h.category}:${h.granted}`)).toEqual(['ads:false', 'analytics:false', 'analytics:true']);
    await http().get('/me/consents').expect(401);
  });

  it('anonymous consents by device, then claimed into the account after sign-in', async () => {
    await start();
    const device = { 'X-Device-Id': 'device-abcdef-01' };
    await http().get('/consents').expect(400);
    await http().get('/consents').set({ 'X-Device-Id': 'short' }).expect(400);
    await http().put('/consents').set(device).send({ choices: { analytics: true, ads: true } }).expect(200);
    expect((await http().get('/consents').set(device).expect(200)).body.find((c: { category: string }) => c.category === 'ads').granted).toBe(true);

    const t = await emailUser();
    await http().put('/me/consents').set(bearer(t)).send({ choices: { ads: false } }).expect(200);
    const claimed = await http().post('/me/consents/claim').set(bearer(t)).set(device).expect(200);
    const byCat = Object.fromEntries(claimed.body.map((c: { category: string; granted: boolean }) => [c.category, c.granted]));
    expect(byCat).toMatchObject({ analytics: true, ads: false });
  });

  it('a token the provider rejects is a 401 with a reason, not a server error', async () => {
    await start();
    const res = await http().post('/auth/google').send({ idToken: 'not-a-known-token' }).expect(401);
    expect(res.body.reason).toBe('social_token_invalid');
  });

  it('login methods, set password for a social account, unlink', async () => {
    await start();
    const session = await auth.socialLogin('google', 'g-token');
    const proof = { social: { provider: 'google', idToken: 'g-token' } };
    const h = bearer(session.accessToken);
    expect((await http().get('/me/login-methods').set(h).expect(200)).body).toEqual({ hasPassword: false, providers: ['google'] });
    await http().delete('/me/identities/google').set(h).send(proof).expect(409);
    await http().delete('/me/identities/facebook').set(h).send(proof).expect(400);
    await http().post('/me/password').set(h).send({ newPassword: 'short', social: proof.social }).expect(400);
    await http().post('/me/password').set(h).send({ newPassword: 'good-password-1' }).expect(401);
    const set = await http().post('/me/password').set(h).send({ newPassword: 'good-password-1', social: proof.social }).expect(200);
    expect(set.body.accessToken).toBeTruthy();
    expect(mail.sent.at(-1)!.template).toBe('password-changed');
    await http().get('/me').set(h).expect(401); // старі сесії скасовано
    const h2 = bearer(set.body.accessToken);
    await http().post('/me/password').set(h2).send({ newPassword: 'good-password-2', social: proof.social }).expect(409);
    await http().delete('/me/identities/google').set(h2).send({ password: 'good-password-1' }).expect(204);
    expect((await http().get('/me/login-methods').set(h2).expect(200)).body.providers).toEqual([]);
  });

  it('a locked account answers 429 with Retry-After', async () => {
    await start({ maxLoginFailures: 2 });
    await emailUser();
    const bad = () => http().post('/auth/login').send({ email: 'a@example.com', password: 'wrong-wrong' });
    await bad().expect(401);
    const locked = await bad().expect(429);
    expect(locked.body.reason).toBe('account_locked');
    expect(locked.body.retryAfter).toBeGreaterThan(800);
    expect(Number(locked.headers['retry-after'])).toBe(locked.body.retryAfter);
    const again = await bad().expect(429);
    expect(again.body.retryAfter).toBeLessThanOrEqual(locked.body.retryAfter);
  });

  it('consent routes answer 404 when the project has no ConsentService', async () => {
    mail = new MemoryMail();
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const a = new AuthService({ users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) }, { verification: 'code' });
    @Module({ providers: [{ provide: AuthService, useValue: a }, { provide: JwtSessionIssuer, useValue: jwt }], exports: [AuthService, JwtSessionIssuer] })
    class Wiring {}
    app = (await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring] })] }).compile()).createNestApplication();
    await app.init();
    await http().get('/consents').set({ 'X-Device-Id': 'device-abcdef-01' }).expect(404);
  });
});
