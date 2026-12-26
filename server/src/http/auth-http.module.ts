import { DynamicModule, Module, ModuleMetadata } from '@nestjs/common';
import { AuthExceptionFilter } from './auth-exception.filter';
import { AuthController, LegalController, MeController } from './controllers';
import { AccessTokenGuard } from './guards';
import {
  DEFAULT_RATE_LIMITS,
  MemoryRateLimitStore,
  RATE_LIMIT_RULES,
  RATE_LIMIT_STORE,
  RateLimitGuard,
  RateLimitRule,
  RateLimitStore,
} from './rate-limit';

export interface AuthHttpModuleOptions {
  /**
   * Модулі, що експортують `AuthService`, `JwtSessionIssuer` і (за бажанням) `LegalService`.
   * Збирайте їх у своєму модулі з потрібними стораами й хешером.
   */
  imports: NonNullable<ModuleMetadata['imports']>;
  /** Перекриває ліміти за IP: `{ login: { limit: 5, windowMs: 60_000 } }`. */
  rateLimits?: Partial<Record<string, RateLimitRule>>;
  /** За замовчуванням у пам'яті процесу. Для кількох інстансів дайте спільне сховище (Redis). */
  rateLimitStore?: RateLimitStore;
}

/**
 * Контролери `/auth/*`, `/me/*`, `/legal/*` за docs/CONTRACT.md. Кожен має валідацію
 * (whitelist, ліміти довжин), фільтр помилок `{ reason }` і rate limit за IP.
 * За проксі увімкніть `app.set('trust proxy', ...)`, інакше IP спільний для всіх.
 */
@Module({})
export class AuthHttpModule {
  static forRoot(o: AuthHttpModuleOptions): DynamicModule {
    return {
      module: AuthHttpModule,
      imports: o.imports,
      controllers: [AuthController, MeController, LegalController],
      providers: [
        { provide: RATE_LIMIT_STORE, useValue: o.rateLimitStore ?? new MemoryRateLimitStore() },
        { provide: RATE_LIMIT_RULES, useValue: { ...DEFAULT_RATE_LIMITS, ...o.rateLimits } },
        RateLimitGuard,
        AccessTokenGuard,
        AuthExceptionFilter,
      ],
    };
  }
}
