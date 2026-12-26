import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { AuthError, AuthErrorReason } from '../auth/auth.service';
import { SessionError } from '../sessions/session.service';
import { OneTimeTokenError } from '../tokens/one-time-token.service';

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
  terms_not_accepted: 400,
  email_unchanged: 400,
  unsupported_locale: 400,
  expired_code: 410,
  social_unavailable: 501,
  not_found: 404,
};

interface HttpResponseLike {
  status(code: number): { json(body: unknown): void };
}

/**
 * Єдиний формат `{ reason }`. Невідомі помилки віддаються як 500 без тексту:
 * стек, SQL чи шляхи не покидають сервер.
 */
@Catch()
export class AuthExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('AuthExceptionFilter');

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<HttpResponseLike>();
    if (error instanceof AuthError) {
      return void res.status(AUTH_ERROR_STATUS[error.reason]).json({ reason: error.reason });
    }
    if (error instanceof SessionError) {
      return void res.status(401).json({ reason: error.reason });
    }
    if (error instanceof OneTimeTokenError) {
      const [status, reason] =
        error.reason === 'expired'
          ? [410, 'expired_code']
          : error.reason === 'too_many_attempts'
            ? [429, 'too_many_attempts']
            : [400, 'invalid_code'];
      return void res.status(status).json({ reason });
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const reason =
        typeof body === 'object' && body !== null && 'reason' in body
          ? (body as { reason: string }).reason
          : error.getStatus() === 400
            ? 'validation'
            : undefined;
      return void res.status(error.getStatus()).json(reason ? { reason } : {});
    }
    this.log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    res.status(500).json({ reason: 'internal_error' });
  }
}
