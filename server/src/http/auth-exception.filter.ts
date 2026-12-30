import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Inject, Logger, Optional } from '@nestjs/common';
import { AuthError, AuthErrorReason } from '../auth/auth.service';
import { InvitationError, InvitationErrorReason } from '../invitations/invitation.service';
import { SessionError } from '../sessions/session.service';
import { OneTimeTokenError } from '../tokens/one-time-token.service';
import { errorMessage } from './error-messages';

export const AUTH_ERROR_MESSAGES = Symbol('AUTH_PLATFORM_ERROR_MESSAGES');

export const AUTH_ERROR_STATUS: Record<AuthErrorReason, number> = {
  email_taken: 409,
  invalid_credentials: 401,
  wrong_password: 401,
  reauth_required: 401,
  email_not_verified: 403,
  account_locked: 429,
  too_many_attempts: 429,
  resend_too_soon: 429,
  weak_password: 400,
  password_too_long: 400,
  password_breached: 400,
  invalid_code: 400,
  social_email_unverified: 400,
  social_token_invalid: 401,
  terms_not_accepted: 400,
  email_unchanged: 400,
  unsupported_locale: 400,
  expired_code: 410,
  social_unavailable: 501,
  not_found: 404,
  password_already_set: 409,
  last_login_method: 409,
  account_suspended: 403,
  captcha_required: 400,
  captcha_failed: 400,
  two_factor_required: 401,
  two_factor_enabled: 409,
  two_factor_not_started: 400,
  two_factor_not_enabled: 409,
};

export const INVITATION_ERROR_STATUS: Record<InvitationErrorReason, number> = {
  invitation_not_found: 404,
  invitation_forbidden: 403,
  invitation_limit: 429,
  invitation_closed: 409,
  invitation_expired: 410,
  already_member: 409,
  email_not_verified: 403,
  unknown_scope: 400,
};

interface HttpResponseLike {
  status(code: number): { json(body: unknown): void };
  setHeader?(name: string, value: string | number): void;
}

/**
 * Єдиний формат `{ reason, retryAfter?, message? }`. Невідомі помилки віддаються як 500 без тексту:
 * стек, SQL чи шляхи не покидають сервер. `message` додається лише коли проєкт увімкнув `errorMessages`.
 */
@Catch()
export class AuthExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('AuthExceptionFilter');

  constructor(@Optional() @Inject(AUTH_ERROR_MESSAGES) private readonly messages?: Partial<Record<string, string>> | null) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<HttpResponseLike>();
    const send = (status: number, reason: string | undefined, extra: Record<string, unknown> = {}) => {
      const body: Record<string, unknown> = { ...(reason ? { reason } : {}), ...extra };
      if (reason && this.messages && body.message === undefined) body.message = errorMessage(reason, this.messages);
      res.status(status).json(body);
    };

    if (error instanceof AuthError) {
      if (error.retryAfterSeconds !== undefined) res.setHeader?.('Retry-After', error.retryAfterSeconds);
      return send(AUTH_ERROR_STATUS[error.reason], error.reason, {
        ...(error.retryAfterSeconds !== undefined ? { retryAfter: error.retryAfterSeconds } : {}),
        ...(error.challenge !== undefined ? { challenge: error.challenge } : {}),
      });
    }
    if (error instanceof InvitationError) {
      if (error.retryAfterSeconds !== undefined) res.setHeader?.('Retry-After', error.retryAfterSeconds);
      return send(INVITATION_ERROR_STATUS[error.reason], error.reason, error.retryAfterSeconds !== undefined ? { retryAfter: error.retryAfterSeconds } : {});
    }
    if (error instanceof SessionError) return send(401, error.reason);
    if (error instanceof OneTimeTokenError) {
      return error.reason === 'expired'
        ? send(410, 'expired_code')
        : error.reason === 'too_many_attempts'
          ? send(429, 'too_many_attempts')
          : send(400, 'invalid_code');
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const reason =
        typeof body === 'object' && body !== null && 'reason' in body
          ? (body as { reason: string }).reason
          : error.getStatus() === 400
            ? 'validation'
            : undefined;
      const retryAfter =
        typeof body === 'object' && body !== null && typeof (body as { retryAfter?: unknown }).retryAfter === 'number'
          ? (body as { retryAfter: number }).retryAfter
          : undefined;
      if (retryAfter !== undefined) res.setHeader?.('Retry-After', retryAfter);
      // Текст, який проєкт сам поклав в HttpException (наприклад, з хука видалення акаунта), проходить до клієнта: його писала людина для людей.
      // Серверні помилки (5xx) текст не віддають.
      const text = typeof body === 'string' ? body : typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : undefined;
      const message = error.getStatus() < 500 && typeof text === 'string' && text ? { message: text } : {};
      return send(error.getStatus(), reason, { ...(retryAfter !== undefined ? { retryAfter } : {}), ...message });
    }
    this.log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    send(500, 'internal_error');
  }
}
