/** Every `reason` the backend can answer with, plus the three the client adds itself. */
export type AuthReason =
  | 'email_taken' | 'invalid_credentials' | 'email_not_verified' | 'account_locked' | 'weak_password' | 'password_too_long'
  | 'password_breached' | 'resend_too_soon' | 'social_email_unverified' | 'social_unavailable' | 'wrong_password' | 'reauth_required'
  | 'terms_not_accepted' | 'invalid_code' | 'expired_code' | 'too_many_attempts' | 'email_unchanged' | 'unsupported_locale'
  | 'password_already_set' | 'last_login_method' | 'account_suspended' | 'captcha_required' | 'captcha_failed' | 'two_factor_required' | 'two_factor_enabled'
  | 'two_factor_not_started' | 'two_factor_not_enabled' | 'not_found' | 'invalid' | 'expired' | 'revoked' | 'reuse_detected'
  | 'rotated_recently' | 'unauthorized' | 'forbidden' | 'validation' | 'rate_limited' | 'internal_error'
  | 'invitation_not_found' | 'invitation_forbidden' | 'invitation_limit' | 'invitation_closed' | 'invitation_expired' | 'already_member'
  | 'unknown_scope'
  /** No answer from the server (offline, timeout, DNS). The session is untouched. */
  | 'network'
  /** An answer the client cannot read. */
  | 'unknown'
  /** `authorizedFetch` refused a URL on an origin that was not allowed to receive the access token. Nothing was sent. */
  | 'forbidden_origin';

/**
 * The one error this client throws. `message` is only the reason: never a request body, a header or a token, so it is safe to
 * log. Translate by `reason`.
 */
export class AuthClientError extends Error {
  constructor(
    readonly reason: AuthReason,
    readonly status?: number,
    /** Seconds to wait (locked account, rate limit). */
    readonly retryAfter?: number,
    /** For `two_factor_required` after a first factor: pass it with the code to `completeTwoFactor`. Keep it out of logs and URLs. */
    readonly challenge?: string,
  ) {
    super(`auth error: ${reason}`);
    this.name = 'AuthClientError';
  }

  /** The account needs a second factor: show the code form. */
  get needsTwoFactor(): boolean {
    return this.reason === 'two_factor_required';
  }
}

const KNOWN = new Set<string>([
  'email_taken', 'invalid_credentials', 'email_not_verified', 'account_locked', 'weak_password', 'password_too_long', 'password_breached',
  'resend_too_soon', 'social_email_unverified', 'social_unavailable', 'wrong_password', 'reauth_required', 'terms_not_accepted',
  'invalid_code', 'expired_code', 'too_many_attempts', 'email_unchanged', 'unsupported_locale', 'password_already_set', 'last_login_method', 'account_suspended',
  'captcha_required', 'captcha_failed', 'two_factor_required', 'two_factor_enabled', 'two_factor_not_started', 'two_factor_not_enabled',
  'not_found', 'invalid', 'expired', 'revoked', 'reuse_detected', 'rotated_recently', 'unauthorized', 'forbidden', 'validation',
  'rate_limited', 'internal_error', 'invitation_not_found', 'invitation_forbidden', 'invitation_limit', 'invitation_closed',
  'invitation_expired', 'already_member', 'unknown_scope',
]);

export function isAuthReason(v: unknown): v is AuthReason {
  return typeof v === 'string' && KNOWN.has(v);
}
