import { EntitySchema } from 'typeorm';

/** Усі таблиці з префіксом `auth_core_`: не конфліктують із власними таблицями проєкту. */

export const TokenRow = new EntitySchema<{
  subject: string;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  issuedAt: Date;
  attempts: number;
}>({
  name: 'AuthCoreToken',
  tableName: 'auth_core_tokens',
  columns: {
    subject: { type: String, primary: true, length: 191 },
    purpose: { type: String, primary: true, length: 191 },
    tokenHash: { type: String, length: 64 },
    expiresAt: { type: Date },
    issuedAt: { type: Date },
    attempts: { type: Number, default: 0 },
  },
  indices: [{ name: 'IDX_auth_core_tokens_hash', columns: ['purpose', 'tokenHash'] }],
});

export const ThrottleRow = new EntitySchema<{ key: string; failures: number; lockedUntil: Date | null }>({
  name: 'AuthCoreThrottle',
  tableName: 'auth_core_login_throttle',
  columns: {
    key: { type: String, primary: true, length: 191 },
    failures: { type: Number, default: 0 },
    lockedUntil: { type: Date, nullable: true },
  },
});

export const SessionRow = new EntitySchema<{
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
}>({
  name: 'AuthCoreSession',
  tableName: 'auth_core_sessions',
  columns: {
    id: { type: String, primary: true, length: 36 },
    familyId: { type: String, length: 36 },
    userId: { type: String, length: 64 },
    tokenHash: { type: String, length: 64, unique: true },
    expiresAt: { type: Date },
    usedAt: { type: Date, nullable: true },
    revokedAt: { type: Date, nullable: true },
    createdAt: { type: Date },
    lastUsedAt: { type: Date },
    deviceId: { type: String, length: 191, nullable: true },
    deviceName: { type: String, length: 191, nullable: true },
    ip: { type: String, length: 64, nullable: true },
    userAgent: { type: String, length: 512, nullable: true },
  },
  indices: [
    { name: 'IDX_auth_core_sessions_user', columns: ['userId', 'familyId'] },
    { name: 'IDX_auth_core_sessions_family', columns: ['familyId'] },
  ],
});

export const LoginEventRow = new EntitySchema<{
  id: number;
  userId: string | null;
  email: string;
  method: string;
  success: boolean;
  at: Date;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}>({
  name: 'AuthCoreLoginEvent',
  tableName: 'auth_core_login_events',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    userId: { type: String, length: 64, nullable: true },
    email: { type: String, length: 320 },
    method: { type: String, length: 16 },
    success: { type: Boolean },
    at: { type: Date },
    ip: { type: String, length: 64, nullable: true },
    userAgent: { type: String, length: 512, nullable: true },
    deviceId: { type: String, length: 191, nullable: true },
  },
  indices: [{ name: 'IDX_auth_core_login_events_user', columns: ['userId', 'at'] }],
});

export const LegalDocumentRow = new EntitySchema<{
  type: string;
  language: string;
  version: number;
  title: string;
  sections: string;
  effectiveDate: string;
  isPublished: boolean;
}>({
  name: 'AuthCoreLegalDocument',
  tableName: 'auth_core_legal_documents',
  columns: {
    type: { type: String, primary: true, length: 32 },
    language: { type: String, primary: true, length: 10 },
    version: { type: Number, primary: true },
    title: { type: String, length: 200 },
    sections: { type: 'text' },
    effectiveDate: { type: String, length: 10 },
    isPublished: { type: Boolean, default: false },
  },
});

/** Журнал згод: з нього рахується, яку версію прийняв користувач, і видно історію. */
export const LegalConsentRow = new EntitySchema<{
  id: number;
  userId: string;
  type: string;
  version: number;
  acceptedAt: Date;
  ip: string | null;
  userAgent: string | null;
}>({
  name: 'AuthCoreLegalConsent',
  tableName: 'auth_core_legal_consents',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    userId: { type: String, length: 64 },
    type: { type: String, length: 32 },
    version: { type: Number },
    acceptedAt: { type: Date },
    ip: { type: String, length: 64, nullable: true },
    userAgent: { type: String, length: 512, nullable: true },
  },
  indices: [{ name: 'IDX_auth_core_consents_user', columns: ['userId', 'type'] }],
});

/** Додайте в `entities` DataSource і згенеруйте міграцію вашим інструментом. */
export const authCoreEntities = [
  TokenRow,
  ThrottleRow,
  SessionRow,
  LoginEventRow,
  LegalDocumentRow,
  LegalConsentRow,
];
