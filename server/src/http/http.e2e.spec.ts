import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { LegalService } from '../legal/legal.service';
import { LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { SessionService } from '../sessions/session.service';
import {
  fakeHasher,
  MemoryAuditStore,
  MemoryMail,
  MemorySessionStore,
  MemoryThrottleStore,
  MemoryTokenStore,
  MemoryUserStore,
} from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthHttpModule } from './auth-http.module';
import { JwtSessionIssuer } from './jwt-session-issuer';

const SECRET = 'x'.repeat(40);

const doc = (type: string, version: number): LegalDocumentRecord => ({
  type, language: 'en', version, title: type, sections: [{ heading: 'h', blocks: [{ type: 'text', text: 'p' }] }],
  effectiveDate: '2026-01-01', isPublished: true,
});

function build(authOptions: Partial<import('../auth/auth.service').AuthServiceOptions> = {}) {
  const users = new MemoryUserStore();
  const mail = new MemoryMail();
  const accepted: Record<string, Record<string, number>> = {};
  const legalStore: LegalStore = {
    listPublished: async () => [doc('terms', 2)],
    findLatestPublished: async (t, l) => (t === 'terms' && l === 'en' ? doc('terms', 2) : null),
    getAcceptedVersions: async (u) => accepted[u] ?? {},
    saveAcceptance: async (u, v) => void (accepted[u] = { ...accepted[u], ...v }),
  };
  const legal = new LegalService(legalStore, { requiredTypes: ['terms'] });
  const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789', reuseGraceMs: 0 }), {
    secret: SECRET,
    issuer: 'test',
    checkSessionOnVerify: true,
  });
  const auth = new AuthService(
    {
      users, hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), legal,
      tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
      audit: new MemoryAuditStore(),
    },
    { verification: 'code', supportedLocales: ['en', 'uk'], ...authOptions },
  );

  @Module({
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: JwtSessionIssuer, useValue: jwt },
      { provide: LegalService, useValue: legal },
    ],
    exports: [AuthService, JwtSessionIssuer, LegalService],
  })
  class WiringModule {}

  return { users, mail, accepted, auth, WiringModule };
}

describe('HTTP layer', () => {
  let app: INestApplication;
  let mail: MemoryMail;
  let users: MemoryUserStore;
  let auth: AuthService;

  const start = async (
    rateLimits?: Record<string, { limit: number; windowMs: number }>,
    authOptions: Partial<import('../auth/auth.service').AuthServiceOptions> = {},
  ) => {
    const b = build(authOptions);
    mail = b.mail;
    users = b.users;
    auth = b.auth;
    const mod = await Test.createTestingModule({
      imports: [AuthHttpModule.forRoot({ imports: [b.WiringModule], rateLimits })],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  };
  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function signUp(email = 'a@example.com') {
    await http().post('/auth/register').send({ email, password: 'password1', acceptedVersions: { terms: 2 } }).expect(204);
    const code = mail.sent.at(-1)!.params.code!;
    const res = await http().post('/auth/verify-email').send({ email, code }).expect(200);
    return res.body as { accessToken: string; refreshToken: string };
  }

  afterEach(() => app?.close());

  it('register → verify → me → refresh → logout invalidates the access token at once', async () => {
    await start();
    const s = await signUp();
    const me = await http().get('/me').set(bearer(s.accessToken)).expect(200);
    expect(me.body).toMatchObject({ email: 'a@example.com', emailVerified: true, hasPassword: true });
    expect(JSON.stringify(me.body)).not.toMatch(/password_?hash|h\(/);

    const next = await http().post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(200);
    expect(next.body.refreshToken).not.toBe(s.refreshToken);

    await http().post('/auth/logout').set(bearer(next.body.accessToken)).expect(204);
    await http().get('/me').set(bearer(next.body.accessToken)).expect(401);
  });

  it('accepts a refresh token longer than an opaque one (a project may bridge its own JWTs)', async () => {
    // A token that is not ours is a plain 401, not a 400 from the body validation
    const long = `${'a'.repeat(300)}.${'b'.repeat(300)}.${'c'.repeat(300)}`;
    await http().post('/auth/refresh').send({ refreshToken: long }).expect(401);
    await http().post('/auth/refresh').send({ refreshToken: 'x'.repeat(5000) }).expect(400);
  });

  it('reusing a rotated refresh token kills the whole session', async () => {
    await start();
    const s = await signUp();
    const next = await http().post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(200);
    const reuse = await http().post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
    expect(reuse.body).toEqual({ reason: 'reuse_detected' });
    await http().post('/auth/refresh').send({ refreshToken: next.body.refreshToken }).expect(401);
    await http().get('/me').set(bearer(next.body.accessToken)).expect(401);
  });

  it('errors carry a reason and nothing else', async () => {
    await start();
    await signUp();
    const bad = await http().post('/auth/login').send({ email: 'a@example.com', password: 'wrong-wrong' }).expect(401);
    expect(bad.body).toEqual({ reason: 'invalid_credentials' });
    const unknown = await http().post('/auth/login').send({ email: 'ghost@example.com', password: 'wrong-wrong' }).expect(401);
    expect(unknown.body).toEqual(bad.body);
    const taken = await http().post('/auth/register').send({ email: 'a@example.com', password: 'password1', acceptedVersions: { terms: 2 } }).expect(409);
    expect(taken.body).toEqual({ reason: 'email_taken' });
    const noTerms = await http().post('/auth/register').send({ email: 'n@example.com', password: 'password1' }).expect(400);
    expect(noTerms.body).toEqual({ reason: 'terms_not_accepted' });
  });

  it('validation: unknown fields, oversized strings and bad versions are rejected', async () => {
    await start();
    const t = (body: object) => http().post('/auth/login').send(body);
    expect((await t({ email: 'a@example.com', password: 'x', admin: true }).expect(400)).body).toEqual({ reason: 'validation' });
    await t({ email: 'a@example.com', password: 'x'.repeat(10_000) }).expect(400);
    await t({ email: 'not-an-email', password: 'x' }).expect(400);
    await http().post('/auth/register').send({ email: 'a@example.com', password: 'password1', acceptedVersions: { terms: '2' } }).expect(400);
    await http().post('/auth/register').send({ email: 'a@example.com', password: 'password1', acceptedVersions: [1] }).expect(400);
  });

  it('protected routes need a well-formed, valid bearer token', async () => {
    await start();
    await http().get('/me').expect(401);
    await http().get('/me').set({ Authorization: 'Bearer nope' }).expect(401);
    await http().get('/me').set({ Authorization: 'Basic abc.def.ghi' }).expect(401);
  });

  it('a token signed with another secret is refused', async () => {
    await start();
    const { SignJWT } = await import('jose');
    const forged = await new SignJWT({ sid: 'x' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setIssuer('test')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('y'.repeat(40)));
    await http().get('/me').set(bearer(forged)).expect(401);
  });

  it('rate limit: the 11th login from one IP in a minute gets 429', async () => {
    await start({ login: { limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) await http().post('/auth/login').send({ email: 'a@example.com', password: 'wrong-wrong' }).expect(401);
    const res = await http().post('/auth/login').send({ email: 'a@example.com', password: 'wrong-wrong' }).expect(429);
    expect(res.body.reason).toBe('rate_limited');
    expect(res.body.retryAfter).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBe(res.body.retryAfter);
  });

  it('forgot-password answers 204 for unknown and known emails alike', async () => {
    await start();
    await signUp();
    mail.sent.length = 0;
    await http().post('/auth/forgot-password').send({ email: 'ghost@example.com' }).expect(204);
    await http().post('/auth/forgot-password').send({ email: 'a@example.com' }).expect(204);
    await auth.idle();
    expect(mail.sent.map((m) => m.template)).toEqual(['reset-password']);
  });

  it('sessions: list, revoke one, revoke others', async () => {
    await start();
    const phone = await signUp();
    const tablet = await http().post('/auth/login').set({ 'X-Device-Name': 'Tablet' }).send({ email: 'a@example.com', password: 'password1' }).expect(200);
    const list = await http().get('/me/sessions').set(bearer(phone.accessToken)).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const other = list.body.find((s: { current: boolean }) => !s.current);
    await http().delete(`/me/sessions/${other.familyId}`).set(bearer(phone.accessToken)).expect(204);
    await http().delete(`/me/sessions/${other.familyId}`).set(bearer(phone.accessToken)).expect(404);
    await http().delete('/me/sessions/not-a-uuid').set(bearer(phone.accessToken)).expect(400);
    await http().get('/me').set(bearer(tablet.body.accessToken)).expect(401);
    await http().post('/me/sessions/revoke-others').set(bearer(phone.accessToken)).expect(204);
  });

  it('delete account needs the password, then the token stops working', async () => {
    await start();
    const s = await signUp();
    await http().delete('/me').set(bearer(s.accessToken)).send({}).expect(401);
    const del = await http().delete('/me').set(bearer(s.accessToken)).send({ password: 'password1' }).expect(200);
    expect(del.body).toEqual({ scheduledFor: null });
    expect(users.users.size).toBe(0);
    await http().get('/me').set(bearer(s.accessToken)).expect(401);
  });

  it('grace deletion over HTTP: scheduled, sessions dead, login restores, export is a POST', async () => {
    await start(undefined, { deletionGraceMs: 30 * 24 * 60 * 60_000 });
    const s = await signUp();
    const del = await http().delete('/me').set(bearer(s.accessToken)).send({ password: 'password1' }).expect(200);
    expect(new Date(del.body.scheduledFor).getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60_000);
    expect(users.users.size).toBe(1);
    await http().get('/me').set(bearer(s.accessToken)).expect(401);
    await http().post('/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);

    const back = await http().post('/auth/login').send({ email: 'a@example.com', password: 'password1' }).expect(200);
    expect(back.body.deletionCancelled).toBe(true);
    const exp = await http().post('/me/export').set(bearer(back.body.accessToken)).send({}).expect(200);
    expect(exp.body).toMatchObject({ format: 'auth-platform.export/1', user: { email: 'a@example.com', deletionScheduledFor: null } });
    expect(JSON.stringify(exp.body)).not.toMatch(/h\(password1\)|passwordHash/);
    await http().get('/me/export').set(bearer(back.body.accessToken)).expect(404);
  });

  it('legal: public list and document, status and accept for the signed-in user', async () => {
    await start();
    const list = await http().get('/legal').expect(200);
    expect(list.body).toEqual([{ type: 'terms', version: 2, effectiveDate: '2026-01-01' }]);
    const d = await http().get('/legal/terms?lang=en').expect(200);
    expect(d.body.sections).toEqual([{ heading: 'h', paragraphs: ['p'] }]);
    expect(d.body).not.toHaveProperty('isPublished');
    await http().get('/legal/..%2Fetc?lang=en').expect(400);
    await http().get('/legal/nope').expect(404);

    const s = await signUp();
    const status = await http().get('/me/legal-status').set(bearer(s.accessToken)).expect(200);
    expect(status.body.needsReaccept).toBe(false);
    await http().post('/me/accept-terms').set(bearer(s.accessToken)).send({ versions: { terms: 1 } }).expect(400);
  });

  it('an unexpected error becomes a bare 500 with no details', async () => {
    await start();
    jest.spyOn(auth, 'login').mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432 secret=abc'));
    const res = await http().post('/auth/login').send({ email: 'a@example.com', password: 'x' }).expect(500);
    expect(res.body).toEqual({ reason: 'internal_error' });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
  });
});
