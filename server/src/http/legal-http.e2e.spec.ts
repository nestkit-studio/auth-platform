import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { LegalAdminService } from '../legal/legal-admin.service';
import { LegalService } from '../legal/legal.service';
import { LegalAdminStore, LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthHttpModule } from './auth-http.module';
import { JwtSessionIssuer } from './jwt-session-issuer';

class MemLegal implements LegalStore, LegalAdminStore {
  docs: LegalDocumentRecord[] = [];
  accepted: Record<string, Record<string, number>> = {};
  async listPublished() { return this.docs.filter((d) => d.isPublished); }
  async findLatestPublished() { return null; }
  async getAcceptedVersions(u: string) { return this.accepted[u] ?? {}; }
  async saveAcceptance(u: string, v: Record<string, number>) { this.accepted[u] = { ...this.accepted[u], ...v }; }
  async listAll() { return this.docs.map((d) => ({ ...d })); }
  async find(t: string, l: string, v: number) { return this.docs.find((d) => d.type === t && d.language === l && d.version === v) ?? null; }
  async insert(d: LegalDocumentRecord) { this.docs.push({ ...d }); }
  async update(t: string, l: string, v: number, p: object) { Object.assign(this.docs.find((d) => d.type === t && d.language === l && d.version === v)!, p); }
  async delete(t: string, l: string, v: number) { this.docs = this.docs.filter((d) => !(d.type === t && d.language === l && d.version === v)); }
}

const text = (t: string) => ({ type: 'text' as const, text: t });
const body = (over: object = {}) => ({
  type: 'terms', language: 'en', title: 'Terms', effectiveDate: '2026-01-01', graceDays: 7, changeSummary: 'new',
  sections: [{ heading: 'Intro', blocks: [text('Hello'), { type: 'table', headers: ['a'], rows: [['b']] }] }], ...over,
});

describe('legal over HTTP', () => {
  let app: INestApplication;
  let store: MemLegal;
  let mail: MemoryMail;

  const start = async (adminAllowed: ((userId: string) => boolean) | null) => {
    store = new MemLegal();
    mail = new MemoryMail();
    const legal = new LegalService(store, { requiredTypes: ['terms'] });
    const adminSvc = new LegalAdminService(store, { types: ['terms'], languages: ['en', 'uk'] });
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    const auth = new AuthService(
      { users: new MemoryUserStore(), hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code' },
    );
    @Module({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: JwtSessionIssuer, useValue: jwt },
        { provide: LegalService, useValue: legal },
        { provide: LegalAdminService, useValue: adminSvc },
      ],
      exports: [AuthService, JwtSessionIssuer, LegalService, LegalAdminService],
    })
    class Wiring {}
    const mod = await Test.createTestingModule({
      imports: [AuthHttpModule.forRoot({ imports: [Wiring], ...(adminAllowed ? { legalAdmin: { authorize: (c) => adminAllowed(c.userId) } } : {}) })],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
    return auth;
  };
  const http = () => request(app.getHttpServer());
  const signUp = async (auth: AuthService, email: string) => {
    await auth.register({ email, password: 'password1' });
    const code = mail.sent.at(-1)!.params.code!;
    return (await auth.verifyEmailWithCode(email, code)).accessToken;
  };
  afterEach(() => app?.close());

  it('serves rich blocks on request and flat paragraphs by default', async () => {
    await start(null);
    store.docs.push({ type: 'terms', language: 'en', version: 1, title: 'Terms', effectiveDate: '2026-01-01', isPublished: true, changeSummary: 'first',
      sections: [{ heading: 'Intro', blocks: [text('Hello'), { type: 'table', headers: ['k', 'v'], rows: [['1', '2']] }] }] });
    const rich = await http().get('/legal/terms?lang=en&format=rich').expect(200);
    expect(rich.body.sections[0].blocks[1].type).toBe('table');
    expect(rich.body).toMatchObject({ isFallback: false, changeSummary: 'first', version: 1 });
    const plain = await http().get('/legal/terms?lang=en').expect(200);
    expect(plain.body.sections).toEqual([{ heading: 'Intro', paragraphs: ['Hello', 'k / v:', '1 — 2'] }]);
    expect(plain.body.sections[0]).not.toHaveProperty('blocks');
    const fb = await http().get('/legal/terms?lang=uk').expect(200);
    expect(fb.body).toMatchObject({ language: 'en', isFallback: true });
  });

  it('the public page is escaped HTML with a strict CSP', async () => {
    await start(null);
    store.docs.push({ type: 'terms', language: 'en', version: 1, title: 'T<script>', effectiveDate: '2026-01-01', isPublished: true,
      sections: [{ blocks: [text('<img src=x onerror=alert(1)>')] }] });
    const res = await http().get('/legal/terms/page?lang=en').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).not.toMatch(/<script|<img/);
    await http().get('/legal/terms/page?lang=%3Cx').expect(400);
    await http().get('/legal/missing/page').expect(404);
  });

  it('the admin routes do not exist unless the project enables them', async () => {
    await start(null);
    await http().get('/admin/legal').expect(404);
  });

  it('admin: anonymous 401, non-admin 403, admin runs the whole workflow', async () => {
    const auth = await start((id) => id === 'u1');
    await http().get('/admin/legal').expect(401);
    const admin = await signUp(auth, 'admin@example.com'); // u1
    const user = await signUp(auth, 'user@example.com'); // u2
    const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
    await http().get('/admin/legal').set(bearer(user)).expect(403);

    const created = await http().post('/admin/legal/documents').set(bearer(admin)).send(body()).expect(201);
    expect(created.body).toMatchObject({ version: 1, isPublished: false, graceDays: 7 });
    await http().post('/admin/legal/documents').set(bearer(admin)).send(body()).expect(409);
    await http().put('/admin/legal/documents/terms/en/1').set(bearer(admin)).send({ title: 'Terms v1', effectiveDate: '2026-01-01', sections: body().sections }).expect(200);
    expect((await http().get('/legal/terms')).status).toBe(404); // чернетку публіка не бачить

    const pub = await http().post('/admin/legal/documents/terms/en/1/publish').set(bearer(admin)).expect(200);
    expect(pub.body).toMatchObject({ isPublished: true });
    expect((await http().get('/legal/terms?lang=en')).body.title).toBe('Terms v1');
    const { type: _t, language: _l, ...edit } = body();
    await http().put('/admin/legal/documents/terms/en/1').set(bearer(admin)).send(edit).expect(409);
    await http().delete('/admin/legal/documents/terms/en/1').set(bearer(admin)).expect(409);

    const ov = await http().get('/admin/legal').set(bearer(admin)).expect(200);
    expect(ov.body[0].languages[0].current.version).toBe(1);
    const versions = await http().get('/admin/legal/versions?type=terms&language=en').set(bearer(admin)).expect(200);
    expect(versions.body).toHaveLength(1);
    expect(JSON.stringify(versions.body)).not.toContain('sections');
  });

  it('admin input is validated: unknown fields, bad blocks, oversized grace, wrong ids', async () => {
    const auth = await start(() => true);
    const t = await signUp(auth, 'a@example.com');
    const h = { Authorization: `Bearer ${t}` };
    const post = (b: object) => http().post('/admin/legal/documents').set(h).send(b);
    await post({ ...body(), isPublished: true }).expect(400);
    await post(body({ graceDays: 999 })).expect(400);
    await post(body({ sections: [{ blocks: [{ type: 'iframe', text: 'x' }] }] })).expect(400);
    await post(body({ effectiveDate: '01.01.2026' })).expect(400);
    await post(body({ type: 'cookies' })).expect(404);
    await http().get('/admin/legal/documents/terms/en/abc').set(h).expect(400);
    await http().get('/admin/legal/documents/terms/en/9').set(h).expect(404);
    expect(store.docs).toHaveLength(0);
  });
});
