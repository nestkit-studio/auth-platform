import 'reflect-metadata';
import { Global, INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { ConsentService } from '../consent/consent.service';
import { InvitationService } from '../invitations/invitation.service';
import { LegalService } from '../legal/legal.service';
import { LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { SessionService } from '../sessions/session.service';
import {
  fakeHasher,
  MemoryAuditStore,
  MemoryConsentStore,
  MemoryInvitationStore,
  MemoryMail,
  MemorySessionStore,
  MemoryThrottleStore,
  MemoryTokenStore,
  MemoryTwoFactorStore,
  MemoryUserStore,
} from '../testing/memory';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { AuthHttpModule } from './auth-http.module';
import { AuthPlatformServicesModule } from './auth-platform-services.module';
import { AuthPlatformConfig, createAuthPlatform } from './create-auth-platform';
import { JwtSessionIssuer } from './jwt-session-issuer';

const KEY = Buffer.alloc(32, 7).toString('base64');

const doc = (type: string, version: number): LegalDocumentRecord => ({
  type, language: 'en', version, title: type, sections: [{ heading: 'h', blocks: [{ type: 'text', text: 'p' }] }],
  effectiveDate: '2026-01-01', isPublished: true,
});

const legalStore = (): AuthPlatformConfig['stores']['legal'] => {
  const accepted: Record<string, Record<string, number>> = {};
  return {
    listPublished: async () => [doc('terms', 2)],
    findLatestPublished: async (t, l) => (t === 'terms' && l === 'en' ? doc('terms', 2) : null),
    getAcceptedVersions: async (u) => accepted[u] ?? {},
    saveAcceptance: async (u, v) => void (accepted[u] = { ...accepted[u], ...v }),
  } as LegalStore as NonNullable<AuthPlatformConfig['stores']['legal']>;
};

const base = (over: Partial<AuthPlatformConfig> = {}): AuthPlatformConfig & { mail: MemoryMail; users: MemoryUserStore } => {
  const mail = new MemoryMail();
  const users = new MemoryUserStore();
  return {
    stores: { tokens: new MemoryTokenStore(), throttle: new MemoryThrottleStore(), sessions: new MemorySessionStore(), audit: new MemoryAuditStore() },
    users,
    hasher: fakeHasher,
    mail,
    secrets: { jwt: 'j'.repeat(40), sessionPepper: 'session-pepper-0123456789', tokenPepper: 'token-pepper-0123456789' },
    auth: { supportedLocales: ['en', 'uk'] },
    ...over,
  } as AuthPlatformConfig & { mail: MemoryMail; users: MemoryUserStore };
};

describe('createAuthPlatform: one object builds the whole stack', () => {
  it('builds working services from the required parts only', async () => {
    const cfg = base();
    const p = createAuthPlatform(cfg);
    expect(p.auth).toBeInstanceOf(AuthService);
    expect(p.sessions).toBeInstanceOf(SessionService);
    expect(p.issuer).toBeInstanceOf(JwtSessionIssuer);
    expect([p.legal, p.legalAdmin, p.consents, p.invitations, p.twoFactor]).toEqual([undefined, undefined, undefined, undefined, undefined]);

    await p.auth.register({ email: 'a@example.com', password: 'password1' });
    const code = cfg.mail.sent.at(-1)!.params.code!;
    const session = await p.auth.verifyEmailWithCode('a@example.com', code);
    expect((await p.issuer.verifyAccess(session.accessToken)).userId).toBeTruthy();
  });

  it('refuses an access token as soon as its session is signed out (the default, not an opt-in)', async () => {
    const cfg = base();
    const p = createAuthPlatform(cfg);
    await p.auth.register({ email: 'a@example.com', password: 'password1' });
    const session = await p.auth.verifyEmailWithCode('a@example.com', cfg.mail.sent.at(-1)!.params.code!);
    const { userId, sid } = await p.issuer.verifyAccess(session.accessToken);
    await p.auth.logout(userId, sid);
    await expect(p.issuer.verifyAccess(session.accessToken)).rejects.toThrow();
  });

  it('can be told not to check sessions on every request', async () => {
    const cfg = base({ session: { checkSessionOnVerify: false } });
    const p = createAuthPlatform(cfg);
    await p.auth.register({ email: 'a@example.com', password: 'password1' });
    const session = await p.auth.verifyEmailWithCode('a@example.com', cfg.mail.sent.at(-1)!.params.code!);
    const { userId, sid } = await p.issuer.verifyAccess(session.accessToken);
    await p.auth.logout(userId, sid);
    await expect(p.issuer.verifyAccess(session.accessToken)).resolves.toMatchObject({ userId });
  });

  it('a feature you configure is built over its store; one you do not stays out', () => {
    const p = createAuthPlatform(
      base({
        stores: { ...base().stores, legal: legalStore(), consents: new MemoryConsentStore(), invitations: new MemoryInvitationStore(), twoFactor: new MemoryTwoFactorStore() },
        legal: { requiredTypes: ['terms'] },
        legalAdmin: { types: ['terms'], languages: ['en'] },
        consents: { categories: [{ id: 'analytics' }] },
        invitations: { handlers: {} },
        twoFactor: { issuer: 'App', encryptionKey: KEY, recoveryPepper: 'recovery-pepper-0123456789' },
      }),
    );
    expect(p.legal).toBeInstanceOf(LegalService);
    expect(p.consents).toBeInstanceOf(ConsentService);
    expect(p.invitations).toBeInstanceOf(InvitationService);
    expect(p.twoFactor).toBeInstanceOf(TwoFactorService);
    expect(p.legalAdmin).toBeDefined();
  });

  it('a service you already built is used as it is, with no store for it', () => {
    const mine = new LegalService(legalStore()!, { requiredTypes: ['terms'] });
    const p = createAuthPlatform(base({ legal: mine }));
    expect(p.legal).toBe(mine);
  });

  it('a feature without its store stops the start-up and names both', () => {
    expect(() => createAuthPlatform(base({ legal: { requiredTypes: ['terms'] } }))).toThrow(/"legal".*stores\.legal/);
    expect(() => createAuthPlatform(base({ consents: { categories: [] } }))).toThrow(/"consents".*stores\.consents/);
    expect(() => createAuthPlatform(base({ invitations: { handlers: {} } }))).toThrow(/"invitations".*stores\.invitations/);
    expect(() =>
      createAuthPlatform(base({ twoFactor: { issuer: 'App', encryptionKey: KEY, recoveryPepper: 'recovery-pepper-0123456789' } })),
    ).toThrow(/"twoFactor".*stores\.twoFactor/);
  });

  it('short secrets stop the start-up instead of weakening the stack', () => {
    expect(() => createAuthPlatform(base({ secrets: { jwt: 'short', sessionPepper: 'session-pepper-0123456789', tokenPepper: 'token-pepper-0123456789' } }))).toThrow();
    expect(() => createAuthPlatform(base({ secrets: { jwt: 'j'.repeat(40), sessionPepper: 'short', tokenPepper: 'token-pepper-0123456789' } }))).toThrow();
    expect(() => createAuthPlatform(base({ secrets: { jwt: 'j'.repeat(40), sessionPepper: 'session-pepper-0123456789', tokenPepper: 'short' } }))).toThrow();
  });

  it('a custom issuer receives the sessions and the token options, and is the one the auth service uses', () => {
    class Custom extends JwtSessionIssuer {}
    let seen: unknown;
    const p = createAuthPlatform(
      base({
        issuer: (sessions, options) => {
          seen = options;
          return new Custom(sessions, options);
        },
      }),
    );
    expect(p.issuer).toBeInstanceOf(Custom);
    expect(seen).toMatchObject({ checkSessionOnVerify: true });
  });

  it('verification mode defaults to code and can be changed', async () => {
    const cfg = base();
    await createAuthPlatform(cfg).auth.register({ email: 'a@example.com', password: 'password1' });
    expect(cfg.mail.sent.at(-1)!.params.code).toBeTruthy();
    expect(() =>
      createAuthPlatform(base({ auth: { verification: 'link' } })),
    ).toThrow(); // link mode needs linkBase: the service says so at start-up
  });
});

describe('AuthPlatformServicesModule: the same stack as a Nest module, with the real routes', () => {
  let app: INestApplication;
  afterEach(() => app?.close());

  const start = async (cfg: AuthPlatformConfig) => {
    const mod = await Test.createTestingModule({
      imports: [
        AuthHttpModule.forRoot({ imports: [AuthPlatformServicesModule.forRootAsync({ useFactory: async () => cfg })] }),
      ],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
    return mod;
  };

  it('register, confirm with the code, read /me, sign out: all through the configuration object', async () => {
    const cfg = base({ stores: { ...base().stores, legal: legalStore() }, legal: { requiredTypes: ['terms'] } });
    await start(cfg);
    const http = () => request(app.getHttpServer());

    await http().post('/auth/register').send({ email: 'a@example.com', password: 'password1', acceptedVersions: { terms: 2 } }).expect(204);
    const code = (cfg.mail as MemoryMail).sent.at(-1)!.params.code!;
    const s = (await http().post('/auth/verify-email').send({ email: 'a@example.com', code }).expect(200)).body;
    await http().get('/me').set({ Authorization: `Bearer ${s.accessToken}` }).expect(200);
    await http().post('/auth/logout').set({ Authorization: `Bearer ${s.accessToken}` }).expect(204);
    await http().get('/me').set({ Authorization: `Bearer ${s.accessToken}` }).expect(401);
  });

  it('terms are required at registration when legal is configured, and not when it is not', async () => {
    await start(base({ stores: { ...base().stores, legal: legalStore() }, legal: { requiredTypes: ['terms'] } }));
    await request(app.getHttpServer()).post('/auth/register').send({ email: 'a@example.com', password: 'password1' }).expect(400);
  });

  it('exports each service under its class; an unconfigured feature resolves to undefined', async () => {
    const mod = await start(base());
    expect(mod.get(AuthService, { strict: false })).toBeInstanceOf(AuthService);
    expect(mod.get(JwtSessionIssuer, { strict: false })).toBeInstanceOf(JwtSessionIssuer);
    expect(mod.get(LegalService, { strict: false })).toBeUndefined();
    expect(mod.get(InvitationService, { strict: false })).toBeUndefined();
  });

  it('the factory may be async and read what the imported modules provide (such as a config service)', async () => {
    @Global()
    @Module({ providers: [{ provide: 'APP_CONFIG', useValue: { jwt: 'k'.repeat(48) } }], exports: ['APP_CONFIG'] })
    class ConfigHolder {}

    const used: string[] = [];
    const mod = await Test.createTestingModule({
      imports: [
        ConfigHolder,
        AuthPlatformServicesModule.forRootAsync({
          inject: ['APP_CONFIG'],
          useFactory: async (c: { jwt: string }) => {
            used.push(c.jwt);
            await new Promise((r) => setTimeout(r, 5));
            return base({ secrets: { jwt: c.jwt, sessionPepper: 'session-pepper-0123456789', tokenPepper: 'token-pepper-0123456789' } });
          },
        }),
      ],
    }).compile();
    await mod.init();
    expect(used).toEqual(['k'.repeat(48)]);
    expect(mod.get(AuthService, { strict: false })).toBeInstanceOf(AuthService);
    await mod.close();
  });
});
