export interface AuthUser {
  id: string;
  email: string;
  /** null для акаунтів, створених лише через Google/Apple. */
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  locale: string;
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
}

/** Видача JWT/сесій: у кожного проєкту своя схема. */
export interface SessionIssuer {
  issue(user: AuthUser): Promise<AuthSession>;
  /** Вихід з одного пристрою (родини токенів). Повертає, чи така сесія була. */
  revoke(userId: string, familyId: string): Promise<boolean>;
  /** Скидає всі сесії користувача (після зміни пароля, видалення, logout-all). */
  revokeAll(userId: string): Promise<void>;
}

export interface SocialProfile {
  providerUserId: string;
  email: string;
  /** Провайдер підтвердив пошту. Без цього об'єднання акаунтів заборонене. */
  emailVerified: boolean;
  name?: string;
}

/** Перевірка id-токена Google/Apple (google-auth-library, apple-signin-auth тощо). */
export interface SocialVerifier {
  verify(idToken: string): Promise<SocialProfile>;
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
