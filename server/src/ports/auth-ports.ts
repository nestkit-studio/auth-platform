import { RequestContext } from './login-audit-store';

export interface AuthUser {
  id: string;
  email: string;
  /** null для акаунтів, створених лише через Google/Apple. */
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  locale: string;
  /** Коли акаунт буде стерто, якщо його не відновити входом. null: видалення не заплановане. */
  deletionDueAt: Date | null;
  /**
   * Акаунт призупинено (блокування адміністратором). Непорожнє значення забороняє видачу сесії при будь-якому вході: паролем, кодом,
   * Google/Apple, підтвердженням пошти. Відповідь `account_suspended` йде лише після того, як людина довела, що це її акаунт, тож
   * вона не розкриває стан чужим. Чинні сесії призупинення саме не скидає: викличте `AuthService.logoutAll(userId)`.
   */
  suspendedAt?: Date | null;
}

export interface CreateUserData {
  email: string;
  passwordHash: string | null;
  locale: string;
  emailVerified: boolean;
}

export type SocialProvider = 'google' | 'apple';

/** Зберігання користувачів: проєкт реалізує під свій ORM. Email завжди lowercase. */
export interface UserStore {
  findByEmail(email: string): Promise<AuthUser | null>;
  findById(id: string): Promise<AuthUser | null>;
  findByIdentity(provider: SocialProvider, providerUserId: string): Promise<AuthUser | null>;
  create(data: CreateUserData): Promise<AuthUser>;
  markEmailVerified(userId: string): Promise<void>;
  setLocale(userId: string, locale: string): Promise<void>;
  /** Змінює email (вже lowercase) і лишає його підтвердженим. */
  updateEmail(userId: string, email: string): Promise<void>;
  setPasswordHash(userId: string, passwordHash: string | null): Promise<void>;
  linkIdentity(userId: string, provider: SocialProvider, providerUserId: string): Promise<void>;
  /** Планує остаточне стирання на `dueAt`. Повторний виклик не змінює вже призначену дату. */
  scheduleDeletion(userId: string, dueAt: Date): Promise<void>;
  /** Скасовує заплановане видалення (користувач увійшов до строку). */
  cancelDeletion(userId: string): Promise<void>;
  /** Користувачі, чий строк минув: їх стирає `purgeDueDeletions`. */
  findDueForDeletion(now: Date, limit: number): Promise<AuthUser[]>;
  /** Прив'язані Google/Apple для експорту даних. Необов'язково. */
  listIdentities?(userId: string): Promise<{ provider: SocialProvider; linkedAt?: Date }[]>;
  /** Відв'язує провайдера. Потрібне для `unlinkProvider`. */
  unlinkIdentity?(userId: string, provider: SocialProvider): Promise<void>;
  /** М'яке чи жорстке видалення вирішує проєкт; пов'язані дані чистить `AccountDeletionHook`. */
  delete(userId: string): Promise<void>;
}

/** bcrypt, argon2 тощо: у проєктів різні. */
export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(plain: string, hash: string): Promise<boolean>;
}

export interface AuthSession {
  accessToken: string;
  refreshToken?: string;
  /** Вхід під час пільгового періоду скасував заплановане видалення акаунта. */
  deletionCancelled?: boolean;
}

/** Видача JWT/сесій: у кожного проєкту своя схема. */
export interface SessionIssuer {
  issue(user: AuthUser, ctx?: RequestContext): Promise<AuthSession>;
  /** Вихід з одного пристрою (родини токенів). Повертає, чи така сесія була. */
  revoke(userId: string, familyId: string): Promise<boolean>;
  /** Скидає всі сесії користувача (після зміни пароля, видалення, logout-all). */
  revokeAll(userId: string): Promise<void>;
  /** Стирає службові записи сесій користувача при видаленні акаунта (одного `revokeAll` замало: рядки з IP й пристроєм лишаються). */
  purge?(userId: string): Promise<void>;
}

export interface SocialProfile {
  providerUserId: string;
  email: string;
  /** Провайдер підтвердив пошту. Без цього об'єднання акаунтів заборонене. */
  emailVerified: boolean;
  name?: string;
}

export interface SocialVerifyOptions {
  /** Сире значення nonce, яке клієнт згенерував перед входом (захист від повтору токена). */
  nonce?: string;
}

/** Перевірка id-токена Google/Apple. */
export interface SocialVerifier {
  verify(idToken: string, options?: SocialVerifyOptions): Promise<SocialProfile>;
}

/** Перевірка пароля на витік (Have I Been Pwned тощо). */
export interface PasswordBreachChecker {
  isBreached(password: string): Promise<boolean>;
}

/** Refresh-токени провайдерів, потрібні для відкликання (Apple вимагає при видаленні акаунта). */
export interface SocialTokenStore {
  save(userId: string, provider: SocialProvider, refreshToken: string): Promise<void>;
  get(userId: string, provider: SocialProvider): Promise<string | null>;
  delete(userId: string, provider: SocialProvider): Promise<void>;
}

export interface AppleAuthClient {
  /** Обмінює authorizationCode із входу на refresh-токен Apple. */
  exchangeCode(authorizationCode: string): Promise<{ refreshToken: string }>;
  revoke(refreshToken: string): Promise<void>;
}

export type AuthEventType =
  | 'registered'
  | 'email_verified'
  | 'login_success'
  | 'login_failed'
  | 'account_locked'
  | 'password_reset'
  | 'password_changed'
  | 'email_changed'
  | 'social_linked'
  | 'social_unlinked'
  | 'social_account_created'
  | 'account_deletion_scheduled'
  | 'account_deletion_cancelled'
  | 'account_deleted'
  | 'apple_exchange_failed'
  | 'apple_revoke_failed'
  | 'captcha_failed'
  | 'two_factor_enabled'
  | 'two_factor_disabled'
  | 'two_factor_failed'
  | 'recovery_code_used';

/** Без паролів, токенів і кодів: події йдуть у Sentry, аналітику, аудит. */
export interface AuthEvent {
  type: AuthEventType;
  userId?: string;
  email?: string;
  method?: string;
  /** Для `captcha_failed`: яку дію намагалися пройти. */
  action?: string;
  ip?: string;
}

export interface AuthEventSink {
  emit(event: AuthEvent): void | Promise<void>;
}

export interface LockState {
  failures: number;
  lockedUntil: Date | null;
}

/** Лічильник невдалих входів за ключем (email). */
export interface LoginThrottleStore {
  get(key: string): Promise<LockState>;
  recordFailure(key: string, maxFailures: number, lockMs: number, now: Date): Promise<LockState>;
  reset(key: string): Promise<void>;
}

/** Експорт усіх даних користувача (GDPR). Склад даних знає лише проєкт. */
export interface UserDataExporter {
  export(userId: string): Promise<Record<string, unknown>>;
}

/** Чистка доменних даних перед видаленням акаунта (діти, завдання, файли тощо). */
export interface AccountDeletionHook {
  beforeDelete(userId: string): Promise<void>;
}
