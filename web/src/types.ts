import type { AuthReason } from './errors.js';

export type SocialProvider = 'google' | 'apple';

/** A fresh id token of the account's own provider, for accounts without a password. */
export interface SocialProof {
  provider: SocialProvider;
  idToken: string;
  nonce?: string;
}

/**
 * Proof of identity for sensitive actions (delete, export, email change, setting a password, two-step settings).
 * Send what applies: a `password`, a fresh `social` token, or an `emailCode` from `requestReauthCode()`; add `twoFactorCode`
 * when the account has two-step sign-in.
 */
export interface ReauthProof {
  password?: string;
  social?: SocialProof;
  emailCode?: string;
  twoFactorCode?: string;
}

export interface SignInResult {
  /** Signing in cancelled a scheduled account deletion. Tell the person. */
  deletionCancelled: boolean;
}

export interface Profile {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: string;
  hasPassword: boolean;
}

export interface LoginMethods {
  hasPassword: boolean;
  providers: SocialProvider[];
}

export interface SessionInfo {
  familyId: string;
  deviceName: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface LoginRecord {
  method: string;
  success: boolean;
  at: string;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

export interface TwoFactorSetup {
  /** Base32, for typing into the authenticator by hand. */
  secret: string;
  /** `otpauth://…`: render it as a QR code with your own library. */
  otpauthUri: string;
}

export type LegalBlock =
  | { type: 'text'; text: string }
  | { type: 'subheading'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'highlight'; title: string; text: string; tone?: 'info' | 'warning' | 'danger' | 'success' | 'neutral' };

export interface LegalSummary {
  type: string;
  version: number;
  effectiveDate: string;
}

export interface LegalDocument extends LegalSummary {
  title: string;
  isFallback?: boolean;
  changeSummary?: string | null;
  sections: { heading?: string; blocks?: LegalBlock[]; paragraphs?: string[] }[];
}

export interface PendingLegal extends LegalSummary {
  changeSummary?: string | null;
  requiredBy?: string | null;
  blocking: boolean;
}

export interface LegalStatus {
  needsReaccept: boolean;
  blocking: boolean;
  pending: PendingLegal[];
}

export interface ConsentState {
  category: string;
  granted: boolean;
  decided: boolean;
  updatedAt: string | null;
  required: boolean;
}

export interface ConsentLogEntry {
  category: string;
  granted: boolean;
  at: string;
}

export interface Invitation {
  id: string;
  scopeType: string;
  scopeId: string;
  email: string;
  role: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  expiresAt: string;
  createdAt: string;
  expired: boolean;
  /** Only on a freshly created invitation: whether the email went out. `false` is not an error. */
  emailSent?: boolean;
}

export type BotAction = 'register' | 'login' | 'forgot' | 'resend' | 'passwordless';

export type { AuthReason };
