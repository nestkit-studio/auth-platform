import { DynamicModule, Module, ModuleMetadata } from '@nestjs/common';
import { AUTH_ERROR_MESSAGES, AuthExceptionFilter } from './auth-exception.filter';
import { AuthController, ConsentController, LegalController, MeController } from './controllers';
import { LEGAL_ADMIN_AUTHORIZE, LegalAdminAuthorize, LegalAdminController, LegalAdminGuard } from './legal-admin.controller';
import { AccessTokenGuard } from './guards';
import { InvitationController } from './invitation.controller';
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
  /**
   * Адмінка документів (`/admin/legal`). Без цього параметра маршрути не існують. Імпортований модуль має
   * експортувати `LegalAdminService`; `authorize` вирішує, хто адміністратор.
   */
  legalAdmin?: { authorize: LegalAdminAuthorize };
  /** Маршрути запрошень (`/invitations`, `/me/invitations`). Імпортований модуль має експортувати `InvitationService`. */
  invitations?: boolean;
  /**
   * Додає `message` до відповідей про помилку. `true`: англійські тексти за ключем `reason`
   * (`DEFAULT_ERROR_MESSAGES`). Об'єкт: ваші тексти за ключем поверх англійських, наприклад
   * `{ invalid_credentials: 'Невірна пошта або пароль.' }`. За замовчуванням вимкнено: клієнт перекладає за `reason`.
   */
  errorMessages?: boolean | Partial<Record<string, string>>;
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
      controllers: [AuthController, MeController, LegalController, ConsentController, ...(o.legalAdmin ? [LegalAdminController] : []), ...(o.invitations ? [InvitationController] : [])],
      providers: [
        { provide: RATE_LIMIT_STORE, useValue: o.rateLimitStore ?? new MemoryRateLimitStore() },
        { provide: RATE_LIMIT_RULES, useValue: { ...DEFAULT_RATE_LIMITS, ...o.rateLimits } },
        RateLimitGuard,
        AccessTokenGuard,
        AuthExceptionFilter,
        { provide: AUTH_ERROR_MESSAGES, useValue: o.errorMessages === true ? {} : o.errorMessages || null },
        ...(o.legalAdmin ? [LegalAdminGuard, { provide: LEGAL_ADMIN_AUTHORIZE, useValue: o.legalAdmin.authorize }] : []),
      ],
    };
  }
}
