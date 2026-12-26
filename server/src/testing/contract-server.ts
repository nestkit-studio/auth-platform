import 'reflect-metadata';
import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthService } from '../auth/auth.service';
import { AuthHttpModule } from '../http/auth-http.module';
import { JwtSessionIssuer } from '../http/jwt-session-issuer';
import { LegalService } from '../legal/legal.service';
import { SessionService } from '../sessions/session.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import {
  fakeHasher,
  MemoryAuditStore,
  MemoryMail,
  MemorySessionStore,
  MemoryThrottleStore,
  MemoryTokenStore,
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
export async function startContractServer(port = 0, opts: { accessTtlSeconds?: number } = {}): Promise<ContractServer> {
  const mail = new MemoryMail();
  const accepted: Record<string, Record<string, number>> = {};
  const doc = (version: number) => ({
    type: 'terms',
    language: 'en',
    version,
    title: 'Terms',
    sections: [{ heading: 'Intro', paragraphs: ['Hello'] }],
    effectiveDate: '2026-01-01',
    isPublished: true,
  });
  const legal = new LegalService(
    {
      listPublished: async () => [doc(1)],
      findLatestPublished: async (t, l) => (t === 'terms' && l === 'en' ? doc(1) : null),
      getAcceptedVersions: async (u) => accepted[u] ?? {},
      saveAcceptance: async (u, v) => void (accepted[u] = { ...accepted[u], ...v }),
    },
    { requiredTypes: ['terms'] },
  );
  const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'contract-pepper' }), {
    secret: 'contract-secret-contract-secret-contract',
    accessTtlSeconds: opts.accessTtlSeconds ?? 900,
    checkSessionOnVerify: true,
    clockToleranceSeconds: 0,
  });
  const auth = new AuthService(
    {
      users: new MemoryUserStore(),
      hasher: fakeHasher,
      sessions: jwt,
      mail,
      throttle: new MemoryThrottleStore(),
      legal,
      audit: new MemoryAuditStore(),
      tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'contract-pepper' }),
    },
    { verification: 'code', supportedLocales: ['en', 'uk'], resendCooldownMs: 0 },
  );

  @Controller('__test')
  class TestController {
    @Get('mail')
    mails() {
      return mail.sent;
    }
  }

  @Module({
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: JwtSessionIssuer, useValue: jwt },
      { provide: LegalService, useValue: legal },
    ],
    exports: [AuthService, JwtSessionIssuer, LegalService],
  })
  class Wiring {}

  @Module({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], rateLimits: { login: { limit: 1000, windowMs: 60_000 } } })], controllers: [TestController] })
  class AppModule {}

  const app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(port, '127.0.0.1');
  return { app, url: await app.getUrl(), close: () => app.close() };
}

if (require.main === module) {
  startContractServer(Number(process.env.PORT ?? 4010), { accessTtlSeconds: Number(process.env.ACCESS_TTL ?? 900) }).then((s) => {
    console.log(`contract server on ${s.url}`);
  });
}
