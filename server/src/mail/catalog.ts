import { MailMessage, MailTemplate } from '../ports/mail-port';

export type MailParam = keyof MailMessage['params'];

export interface MailCatalogEntry {
  /** When the library sends it. */
  when: string;
  /** The params it fills in. A secret is `code` (typed by the person) or `link` (opened), never both. */
  params: MailParam[];
  /** Carries a one-time secret: show the code or link prominently, tell the person to ignore it if they did not ask. */
  secret: boolean;
  /** A security notice about the account: worth a visible callout, and the person should be told what to do if it was not them. */
  security: boolean;
}

/**
 * Every email the library asks your `MailPort` to send, with the data each one carries. The design is yours: use this to build your
 * templates, to map them to templates in your email service, and to test that none is missing (`for (const t of MAIL_TEMPLATES)`).
 */
export const MAIL_CATALOG: Record<MailTemplate, MailCatalogEntry> = {
  'verify-email': { when: 'After registration, and when the person asks to resend the confirmation', params: ['code', 'link'], secret: true, security: false },
  'verify-reminder': { when: 'A reminder rule: the email is still unconfirmed after a while', params: ['code', 'link'], secret: true, security: false },
  'login-code': { when: 'Passwordless sign-in: the person asked for a code or link', params: ['code', 'link'], secret: true, security: false },
  'reauth-code': { when: 'A sensitive action by an account without a password: proof by emailed code', params: ['code', 'link'], secret: true, security: false },
  'reset-password': { when: 'The person asked to reset their password', params: ['code', 'link'], secret: true, security: false },
  'confirm-new-email': { when: 'Sent to the NEW address when the email is being changed', params: ['code', 'link', 'newEmail'], secret: true, security: false },
  'email-changed': { when: 'Sent to the OLD address after the email was changed', params: ['newEmail'], secret: false, security: true },
  'new-device': { when: 'A sign-in from a device that has not been seen before', params: ['device', 'ip', 'at'], secret: false, security: true },
  'password-changed': { when: 'After a password change, reset, or the first password of a social account', params: ['ip', 'at'], secret: false, security: true },
  'two-factor-enabled': { when: 'Two-step sign-in was turned on', params: [], secret: false, security: false },
  'two-factor-disabled': { when: 'Two-step sign-in was turned off', params: [], secret: false, security: true },
  'recovery-code-used': { when: 'A two-step recovery code was used to sign in', params: ['ip', 'at'], secret: false, security: true },
  'deletion-scheduled': { when: 'Account deletion was scheduled; signing in before the date cancels it', params: ['deleteOn'], secret: false, security: true },
  'deletion-cancelled': { when: 'Signing in cancelled a scheduled deletion', params: [], secret: false, security: false },
  'account-exists': { when: 'Someone tried to register with an address that already has an account (only with `hideRegisteredEmails`)', params: [], secret: false, security: false },
  invitation: { when: 'Someone invited the address to a home, family or team', params: ['inviter', 'scopeName', 'role', 'expiresAt', 'link'], secret: false, security: false },
};

export const MAIL_TEMPLATES = Object.keys(MAIL_CATALOG) as MailTemplate[];
