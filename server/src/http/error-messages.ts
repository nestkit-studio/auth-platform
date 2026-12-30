import { AuthErrorReason } from '../auth/auth.service';
import { InvitationErrorReason } from '../invitations/invitation.service';
import { SessionFailure } from '../sessions/session.service';

/** Усі `reason`, які бекенд може віддати. Ключ відповіді, а не текст: клієнт перекладає за ключем. */
export type ErrorReason =
  | AuthErrorReason
  | SessionFailure
  | InvitationErrorReason
  | 'unauthorized'
  | 'forbidden'
  | 'validation'
  | 'rate_limited'
  | 'internal_error';

/**
 * Англійські тексти за ключем `reason`. Тип `Record` вимагає текст для кожного ключа, тож нова причина
 * без тексту не збереться. Вимкнені за замовчуванням: увімкніть `errorMessages` в `AuthHttpModule`,
 * якщо клієнт (веб, Laravel-адаптер, швидкий прототип) не має власних перекладів.
 */
export const DEFAULT_ERROR_MESSAGES: Record<ErrorReason, string> = {
  email_taken: 'This email is already registered.',
  invalid_credentials: 'Wrong email or password.',
  email_not_verified: 'Confirm your email first.',
  account_locked: 'Too many failed attempts. Try again later.',
  weak_password: 'The password is too short or too easy to guess.',
  password_too_long: 'The password is too long.',
  password_breached: 'This password appeared in a data breach. Choose another.',
  resend_too_soon: 'Please wait before asking for another code.',
  social_email_unverified: 'The email of this account is not verified by the provider.',
  social_token_invalid: 'The sign-in token is not valid. Try again.',
  social_unavailable: 'This sign-in method is not available.',
  wrong_password: 'The password is wrong.',
  reauth_required: 'Confirm it is you to continue.',
  terms_not_accepted: 'Accept the current terms to continue.',
  invalid_code: 'The code is wrong.',
  expired_code: 'The code has expired.',
  too_many_attempts: 'Too many attempts. Request a new code.',
  email_unchanged: 'This is already your email.',
  unsupported_locale: 'This language is not supported.',
  password_already_set: 'A password is already set.',
  last_login_method: 'This is your only way to sign in. Set a password first.',
  account_suspended: 'This account is suspended. Contact support.',
  captcha_required: 'Complete the human check first.',
  captcha_failed: 'The human check failed. Try again.',
  two_factor_required: 'Enter the code from your authenticator app.',
  two_factor_enabled: 'Two-step sign-in is already on.',
  two_factor_not_started: 'Start the two-step setup first.',
  two_factor_not_enabled: 'Two-step sign-in is not on.',
  not_found: 'Not found.',
  invalid: 'The session is not valid. Sign in again.',
  expired: 'The session has expired. Sign in again.',
  revoked: 'You were signed out. Sign in again.',
  reuse_detected: 'The session was closed for safety. Sign in again.',
  rotated_recently: 'Please try again.',
  invitation_not_found: 'The invitation was not found.',
  invitation_forbidden: 'You cannot invite people here.',
  invitation_limit: 'You have sent too many invitations today.',
  invitation_closed: 'The invitation is no longer valid.',
  invitation_expired: 'The invitation has expired.',
  already_member: 'This person is already a member.',
  unknown_scope: 'You cannot invite to this.',
  unauthorized: 'Sign in to continue.',
  forbidden: 'You do not have access.',
  validation: 'Check the entered data.',
  rate_limited: 'Too many requests. Try again later.',
  internal_error: 'Something went wrong. Try again later.',
};

/** Текст за ключем: свій із `overrides`, інакше англійський. Невідомий ключ дає загальний текст. */
export function errorMessage(reason: string, overrides: Partial<Record<string, string>> = {}): string {
  return overrides[reason] ?? (DEFAULT_ERROR_MESSAGES as Record<string, string>)[reason] ?? DEFAULT_ERROR_MESSAGES.internal_error;
}
