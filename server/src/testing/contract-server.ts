import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, INestApplication, Module, Post, Query } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthService } from '../auth/auth.service';
import { AuthHttpModule } from '../http/auth-http.module';
import { DEFAULT_RATE_LIMITS } from '../http/rate-limit';
import { JwtSessionIssuer } from '../http/jwt-session-issuer';
import { InvitationService } from '../invitations/invitation.service';
import { ConsentService } from '../consent/consent.service';
import { LegalService } from '../legal/legal.service';
import { LegalDocumentRecord } from '../ports/legal-store';
import { SessionService } from '../sessions/session.service';
import { base32Decode, stepOf, totpAt } from '../two-factor/totp';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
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
} from './memory';

export interface ContractServer {
  app: INestApplication;
  url: string;
  close(): Promise<void>;
}

/**
 * Живий HTTP-сервер на in-memory сторах для перевірки контракту клієнтами (Flutter, Laravel-адаптер).
 * Додає `GET /__test/mail`, якого в бібліотеці немає: так тест дістає код з листа.
 * НЕ для продакшену: хешер і сховища нічого не захищають.
 */
export async function startContractServer(port = 0, opts: { accessTtlSeconds?: number; deletionGraceMs?: number } = {}): Promise<ContractServer> {
  // It serves every code it mails at /__test/mail and keeps everything in memory with a fake hasher: never in production.
  if (process.env.NODE_ENV === 'production') throw new Error('contract-server is a test tool and refuses to run with NODE_ENV=production');
  const mail = new MemoryMail();
  let clockOffsetMs = 0;
  const accepted: Record<string, Record<string, number>> = {};
  const consentLog: { userId: string; type: string; version: number; acceptedAt: Date; ip: string | null; userAgent: string | null }[] = [];
  const doc = (version: number): LegalDocumentRecord => ({
    type: 'terms',
    language: 'en',
    version,
    title: 'Terms',
    sections: [{ heading: 'Intro', blocks: [{ type: 'text', text: 'Hello' }] }],
    effectiveDate: '2026-01-01',
    isPublished: true,
  });
  const legal = new LegalService(
    {
      listPublished: async () => [doc(1)],
      findLatestPublished: async (t, l) => (t === 'terms' && l === 'en' ? doc(1) : null),
      getAcceptedVersions: async (u) => accepted[u] ?? {},
      saveAcceptance: async (u, v, meta) => {
        accepted[u] = { ...accepted[u], ...v };
        for (const [type, version] of Object.entries(v)) {
          consentLog.push({ userId: u, type, version, acceptedAt: new Date(), ip: meta.ip ?? null, userAgent: meta.userAgent ?? null });
        }
      },
      listConsents: async (u) => consentLog.filter((c) => c.userId === u),
    },
    { requiredTypes: ['terms'] },
  );
  const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), {
    secret: 'contract-secret-contract-secret-contract',
    accessTtlSeconds: opts.accessTtlSeconds ?? 900,
    checkSessionOnVerify: true,
    clockToleranceSeconds: 0,
  });
  const consents = new ConsentService(new MemoryConsentStore(), {
    categories: [{ id: 'essential', required: true }, { id: 'analytics' }, { id: 'ads' }],
  });
  const users = new MemoryUserStore();
  const auth = new AuthService(
    {
      consents,
      /** Тестовий провайдер: токен `fake:<sub>:<email>` вважається справжнім id-токеном Google. */
      social: {
        google: {
          verify: async (t: string) => {
            const [kind, sub, email] = t.split(':');
            if (kind !== 'fake' || !sub || !email) throw new Error('bad token');
            return { providerUserId: sub, email, emailVerified: true };
          },
        },
      },
      users,
      hasher: fakeHasher,
      sessions: jwt,
      mail,
      throttle: new MemoryThrottleStore(),
      legal,
      audit: new MemoryAuditStore(),
      twoFactor: new TwoFactorService(new MemoryTwoFactorStore(), {
        issuer: 'Contract',
        encryptionKey: randomBytes(32).toString('base64'),
        recoveryPepper: 'contract-recovery',
        now: () => new Date(Date.now() + clockOffsetMs),
      }),
      tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
    },
    {
      verification: 'code',
      supportedLocales: ['en', 'uk'],
      resendCooldownMs: 0,
      passwordless: { signUp: true },
      deletionGraceMs: opts.deletionGraceMs ?? 0,
      now: () => new Date(Date.now() + clockOffsetMs),
    },
  );

  // Anyone may invite to and manage a "home": the point is to exercise the routes, not a domain.
  const invitations = new InvitationService(new MemoryInvitationStore(), users, {
    mail,
    handlers: {
      home: {
        scopeName: async () => 'Test home',
        canInvite: async () => true,
        canManage: async () => true,
        isMember: async () => false,
        inviterStillAllowed: async () => true,
        join: async () => undefined,
      },
    },
  });

  @Controller('__test')
  class TestController {
    @Get('mail')
    mails() {
      return mail.sent;
    }

    /** Перемотує годинник сервісу вперед: для сценаріїв із пільговим періодом. */
    @Post('advance')
    @HttpCode(204)
    advance(@Body() b: { ms: number }) {
      clockOffsetMs += Number(b.ms) || 0;
    }

    /** Код TOTP для секрета з налаштування: так клієнтський тест проходить другий фактор. */
    @Get('totp')
    totp(@Query('secret') secret: string, @Query('offset') offset?: string) {
      return { code: totpAt(base32Decode(secret), stepOf(new Date(Date.now() + clockOffsetMs)) + Number(offset ?? 0)) };
    }

    @Post('purge')
    @HttpCode(200)
    purge() {
      return auth.purgeDueDeletions();
    }
  }

  @Module({
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: JwtSessionIssuer, useValue: jwt },
      { provide: LegalService, useValue: legal },
      { provide: ConsentService, useValue: consents },
      { provide: InvitationService, useValue: invitations },
    ],
    exports: [AuthService, JwtSessionIssuer, LegalService, ConsentService, InvitationService],
  })
  class Wiring {}

  @Module({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], invitations: true, rateLimits: Object.fromEntries(Object.keys(DEFAULT_RATE_LIMITS).map((k) => [k, { limit: 100_000, windowMs: 60_000 }])) })], controllers: [TestController] })
  class AppModule {}

  const app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(port, '127.0.0.1');
  return { app, url: await app.getUrl(), close: () => app.close() };
}

if (require.main === module) {
  startContractServer(Number(process.env.PORT ?? 4010), { accessTtlSeconds: Number(process.env.ACCESS_TTL ?? 900), deletionGraceMs: Number(process.env.DELETION_GRACE_MS ?? 0) }).then((s) => {
    console.log(`contract server on ${s.url}`);
  });
}
