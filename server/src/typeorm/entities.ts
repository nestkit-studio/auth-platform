import { EntitySchema } from 'typeorm';

/** Усі таблиці з префіксом `auth_core_`: не конфліктують із власними таблицями проєкту. */

export interface TokenRowShape {
  subject: string;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  issuedAt: Date;
  attempts: number;
}
export interface ThrottleRowShape {
  key: string;
  failures: number;
  lockedUntil: Date | null;
}
export interface SessionRowShape {
  id: string;
  familyId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  lastUsedAt: Date;
  deviceId: string | null;
  deviceName: string | null;
  ip: string | null;
  userAgent: string | null;
}
export interface LoginEventRowShape {
  id: number;
  userId: string | null;
  email: string;
  method: string;
  success: boolean;
  at: Date;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}
export interface LegalDocumentRowShape {
  type: string;
  language: string;
  version: number;
  title: string;
  sections: string;
  effectiveDate: string;
  isPublished: boolean;
  material: boolean;
  graceDays: number;
  changeSummary: string | null;
  publishedAt: Date | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}
export interface LegalConsentRowShape {
  id: number;
  userId: string;
  type: string;
  version: number;
  acceptedAt: Date;
  ip: string | null;
  userAgent: string | null;
}
export interface ConsentChoiceRowShape {
  subject: string;
  category: string;
  granted: boolean;
  updatedAt: Date;
}
export interface ConsentLogRowShape {
  id: number;
  subject: string;
  category: string;
  granted: boolean;
  at: Date;
  ip: string | null;
  userAgent: string | null;
}
export interface SocialTokenRowShape {
  userId: string;
  provider: string;
  /** Уже зашифроване значення (див. EncryptingSocialTokenStore). */
  value: string;
}

export interface InvitationRowShape {
  id: string;
  scopeType: string;
  scopeId: string;
  email: string;
  role: string;
  status: string;
  invitedById: string | null;
  acceptedById: string | null;
  expiresAt: Date;
  lastEmailedAt: Date | null;
  createdAt: Date;
  respondedAt: Date | null;
}

export interface ReminderRowShape {
  userId: string;
  kind: string;
  count: number;
  lastSentAt: Date;
}

export interface TwoFactorRowShape {
  userId: string;
  secret: string;
  enabledAt: Date | null;
  lastStep: number | null;
  createdAt: Date;
}
export interface RecoveryCodeRowShape {
  userId: string;
  hash: string;
}

/** Імена, за якими стори беруть репозиторії. */
export const ENTITY = {
  token: 'AuthPlatformToken',
  throttle: 'AuthPlatformThrottle',
  session: 'AuthPlatformSession',
  loginEvent: 'AuthPlatformLoginEvent',
  legalDocument: 'AuthPlatformLegalDocument',
  legalConsent: 'AuthPlatformLegalConsent',
  socialToken: 'AuthPlatformSocialToken',
  consentChoice: 'AuthPlatformConsentChoice',
  consentLog: 'AuthPlatformConsentLog',
  invitation: 'AuthPlatformInvitation',
  reminder: 'AuthPlatformReminder',
  twoFactor: 'AuthPlatformTwoFactor',
  recoveryCode: 'AuthPlatformRecoveryCode',
} as const;

export interface AuthPlatformEntityOptions {
  /**
   * Тип колонок із часом. Postgres: `'timestamptz'` (за замовчуванням `Date` дає
   * `timestamp` без часового поясу, і значення залежать від TZ процесу).
   * MySQL: `'datetime'`. sql.js/SQLite: `Date`.
   */
  dateType?: 'timestamptz' | 'datetime' | DateConstructor;
}

/** Створює схеми для `entities` DataSource. Згенеруйте міграцію вашим інструментом або візьміть готовий SQL з `migrations/`. */
export function createAuthPlatformEntities(options: AuthPlatformEntityOptions = {}): EntitySchema[] {
  const D = (options.dateType ?? Date) as never;
  const date = (nullable = false) => ({ type: D, nullable });

  return [
    new EntitySchema<TokenRowShape>({
      name: ENTITY.token,
      tableName: 'auth_core_tokens',
      columns: {
        subject: { type: String, primary: true, length: 191 },
        purpose: { type: String, primary: true, length: 191 },
        tokenHash: { type: String, length: 64 },
        expiresAt: date(),
        issuedAt: date(),
        attempts: { type: Number, default: 0 },
      },
      indices: [{ name: 'IDX_auth_core_tokens_hash', columns: ['purpose', 'tokenHash'] }],
    }),
    new EntitySchema<ThrottleRowShape>({
      name: ENTITY.throttle,
      tableName: 'auth_core_login_throttle',
      columns: {
        key: { type: String, primary: true, length: 191 },
        failures: { type: Number, default: 0 },
        lockedUntil: date(true),
      },
    }),
    new EntitySchema<SessionRowShape>({
      name: ENTITY.session,
      tableName: 'auth_core_sessions',
      columns: {
        id: { type: String, primary: true, length: 36 },
        familyId: { type: String, length: 36 },
        userId: { type: String, length: 64 },
        tokenHash: { type: String, length: 64, unique: true },
        expiresAt: date(),
        usedAt: date(true),
        revokedAt: date(true),
        createdAt: date(),
        lastUsedAt: date(),
        deviceId: { type: String, length: 191, nullable: true },
        deviceName: { type: String, length: 191, nullable: true },
        ip: { type: String, length: 64, nullable: true },
        userAgent: { type: String, length: 512, nullable: true },
      },
      indices: [
        { name: 'IDX_auth_core_sessions_user', columns: ['userId', 'familyId'] },
        { name: 'IDX_auth_core_sessions_family', columns: ['familyId'] },
      ],
    }),
    new EntitySchema<LoginEventRowShape>({
      name: ENTITY.loginEvent,
      tableName: 'auth_core_login_events',
      columns: {
        id: { type: Number, primary: true, generated: 'increment' },
        userId: { type: String, length: 64, nullable: true },
        email: { type: String, length: 320 },
        method: { type: String, length: 16 },
        success: { type: Boolean },
        at: date(),
        ip: { type: String, length: 64, nullable: true },
        userAgent: { type: String, length: 512, nullable: true },
        deviceId: { type: String, length: 191, nullable: true },
      },
      indices: [{ name: 'IDX_auth_core_login_events_user', columns: ['userId', 'at'] }],
    }),
    new EntitySchema<LegalDocumentRowShape>({
      name: ENTITY.legalDocument,
      tableName: 'auth_core_legal_documents',
      columns: {
        type: { type: String, primary: true, length: 32 },
        language: { type: String, primary: true, length: 10 },
        version: { type: Number, primary: true },
        title: { type: String, length: 200 },
        sections: { type: 'text' },
        effectiveDate: { type: String, length: 10 },
        isPublished: { type: Boolean, default: false },
        material: { type: Boolean, default: true },
        graceDays: { type: Number, default: 0 },
        changeSummary: { type: 'text', nullable: true },
        publishedAt: date(true),
        createdAt: date(true),
        updatedAt: date(true),
      },
    }),
    new EntitySchema<LegalConsentRowShape>({
      name: ENTITY.legalConsent,
      tableName: 'auth_core_legal_consents',
      columns: {
        id: { type: Number, primary: true, generated: 'increment' },
        userId: { type: String, length: 64 },
        type: { type: String, length: 32 },
        version: { type: Number },
        acceptedAt: date(),
        ip: { type: String, length: 64, nullable: true },
        userAgent: { type: String, length: 512, nullable: true },
      },
      indices: [{ name: 'IDX_auth_core_consents_user', columns: ['userId', 'type'] }],
    }),
    new EntitySchema<ConsentChoiceRowShape>({
      name: ENTITY.consentChoice,
      tableName: 'auth_core_consent_choices',
      columns: {
        subject: { type: String, primary: true, length: 80 },
        category: { type: String, primary: true, length: 64 },
        granted: { type: Boolean },
        updatedAt: date(),
      },
    }),
    new EntitySchema<ConsentLogRowShape>({
      name: ENTITY.consentLog,
      tableName: 'auth_core_consent_log',
      columns: {
        id: { type: Number, primary: true, generated: 'increment' },
        subject: { type: String, length: 80 },
        category: { type: String, length: 64 },
        granted: { type: Boolean },
        at: date(),
        ip: { type: String, length: 64, nullable: true },
        userAgent: { type: String, length: 512, nullable: true },
      },
      indices: [{ name: 'IDX_auth_core_consent_log_subject', columns: ['subject', 'at'] }],
    }),
    new EntitySchema<SocialTokenRowShape>({
      name: ENTITY.socialToken,
      tableName: 'auth_core_social_tokens',
      columns: {
        userId: { type: String, primary: true, length: 64 },
        provider: { type: String, primary: true, length: 16 },
        value: { type: 'text' },
      },
    }),
    new EntitySchema<InvitationRowShape>({
      name: ENTITY.invitation,
      tableName: 'auth_core_invitations',
      columns: {
        id: { type: String, primary: true, length: 36 },
        scopeType: { type: String, length: 40 },
        scopeId: { type: String, length: 64 },
        email: { type: String, length: 320 },
        role: { type: String, length: 40 },
        status: { type: String, length: 16, default: 'pending' },
        invitedById: { type: String, length: 64, nullable: true },
        acceptedById: { type: String, length: 64, nullable: true },
        expiresAt: date(),
        lastEmailedAt: date(true),
        createdAt: date(),
        respondedAt: date(true),
      },
      indices: [
        // Одне чинне запрошення на адресу в об'єкті: повторне оновлює його.
        { name: 'UQ_auth_core_invitations_pending', columns: ['scopeType', 'scopeId', 'email'], unique: true, where: "\"status\" = 'pending'" },
        { name: 'IDX_auth_core_invitations_email', columns: ['email', 'status'] },
        { name: 'IDX_auth_core_invitations_inviter', columns: ['invitedById', 'createdAt'] },
      ],
    }),
    new EntitySchema<ReminderRowShape>({
      name: ENTITY.reminder,
      tableName: 'auth_core_reminders',
      columns: {
        userId: { type: String, primary: true, length: 64 },
        kind: { type: String, primary: true, length: 64 },
        count: { type: Number, default: 0 },
        lastSentAt: date(),
      },
    }),
    new EntitySchema<TwoFactorRowShape>({
      name: ENTITY.twoFactor,
      tableName: 'auth_core_two_factor',
      columns: {
        userId: { type: String, primary: true, length: 64 },
        secret: { type: 'text' },
        enabledAt: date(true),
        lastStep: { type: Number, nullable: true },
        createdAt: date(),
      },
    }),
    new EntitySchema<RecoveryCodeRowShape>({
      name: ENTITY.recoveryCode,
      tableName: 'auth_core_recovery_codes',
      columns: {
        userId: { type: String, primary: true, length: 64 },
        hash: { type: String, primary: true, length: 64 },
      },
    }),
  ];
}

/** Для sql.js/SQLite і швидкого старту; на Postgres беріть `createAuthPlatformEntities({ dateType: 'timestamptz' })`. */
export const authPlatformEntities = createAuthPlatformEntities();
