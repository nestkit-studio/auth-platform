import '../core.dart';
import 'package:dio/dio.dart';

/// Maps a transport failure to [AuthPlatformException]. The server body carries
/// `{ "reason": "<AuthError.reason>" }` (see auth-core docs/CONTRACT.md); the
/// HTTP status is the fallback for servers that do not send it.
AuthPlatformException mapDioError(Object error) {
  if (error is AuthPlatformException) return error;
  if (error is! DioException) return AuthPlatformException(AuthErrorCode.unknown, cause: error.runtimeType.toString());
  // The original DioException would carry the request, with passwords and tokens
  // in its body and headers, into any log that prints the error. Keep only the status.
  final safe = TransportCause(error.response?.statusCode, error.type.name);
  final retry = _retryAfter(error);

  switch (error.type) {
    case DioExceptionType.connectionError:
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.receiveTimeout:
    case DioExceptionType.sendTimeout:
      return AuthPlatformException(AuthErrorCode.network, cause: safe);
    default:
  }

  final data = error.response?.data;
  final reason = data is Map ? data['reason'] : null;
  final byReason = switch (reason) {
    'invalid_code' => AuthErrorCode.invalidCode,
    'expired_code' => AuthErrorCode.expiredCode,
    'too_many_attempts' || 'account_locked' || 'resend_too_soon' || 'rate_limited' => AuthErrorCode.rateLimited,
    'invalid_credentials' || 'wrong_password' || 'social_token_invalid' || 'revoked' || 'reuse_detected' || 'rotated_recently' || 'invalid' =>
      AuthErrorCode.unauthorized,
    'terms_not_accepted' => AuthErrorCode.termsRequired,
    'last_login_method' => AuthErrorCode.lastLoginMethod,
    'account_suspended' => AuthErrorCode.accountSuspended,
    'password_already_set' => AuthErrorCode.conflict,
    'reauth_required' => AuthErrorCode.reauthRequired,
    'password_breached' => AuthErrorCode.passwordBreached,
    'password_too_long' => AuthErrorCode.validation,
    'validation' => AuthErrorCode.validation,
    'email_taken' => AuthErrorCode.conflict,
    'email_not_verified' => AuthErrorCode.emailNotVerified,
    'weak_password' || 'email_unchanged' || 'unsupported_locale' || 'social_email_unverified' =>
      AuthErrorCode.validation,
    'not_found' || 'invitation_not_found' => AuthErrorCode.notFound,
    'invitation_closed' => AuthErrorCode.invitationClosed,
    'invitation_expired' => AuthErrorCode.invitationExpired,
    'already_member' => AuthErrorCode.alreadyMember,
    'invitation_forbidden' || 'forbidden' => AuthErrorCode.forbidden,
    'captcha_required' => AuthErrorCode.captchaRequired,
    'captcha_failed' => AuthErrorCode.captchaFailed,
    'two_factor_required' => AuthErrorCode.twoFactorRequired,
    'two_factor_enabled' || 'two_factor_not_enabled' => AuthErrorCode.conflict,
    'two_factor_not_started' => AuthErrorCode.validation,
    'invitation_limit' => AuthErrorCode.rateLimited,
    'unknown_scope' => AuthErrorCode.validation,
    _ => null,
  };
  if (byReason != null) {
    // The challenge belongs to the exception's data, not to its text: `toString` never shows it.
    final challenge = byReason == AuthErrorCode.twoFactorRequired && data is Map ? data['challenge'] : null;
    return AuthPlatformException(byReason, cause: safe, retryAfter: retry, data: challenge is String ? challenge : null);
  }

  return AuthPlatformException(
    switch (error.response?.statusCode) {
      401 => AuthErrorCode.unauthorized,
      403 => AuthErrorCode.emailNotVerified,
      404 => AuthErrorCode.notFound,
      409 => AuthErrorCode.conflict,
      410 => AuthErrorCode.expiredCode,
      429 => AuthErrorCode.rateLimited,
      400 || 422 => AuthErrorCode.validation,
      _ => AuthErrorCode.unknown,
    },
    cause: safe,
    retryAfter: retry,
  );
}

/// `retryAfter` in the body (seconds), else the `Retry-After` header.
Duration? _retryAfter(DioException e) {
  final data = e.response?.data;
  final fromBody = data is Map ? data['retryAfter'] : null;
  final raw = fromBody ?? e.response?.headers.value('retry-after');
  final seconds = raw is num ? raw.toInt() : int.tryParse('${raw ?? ''}');
  return seconds == null || seconds <= 0 ? null : Duration(seconds: seconds > 86400 ? 86400 : seconds);
}

/// What is safe to keep from a failed request: no URL, headers or body.
class TransportCause {
  const TransportCause(this.statusCode, this.type);

  final int? statusCode;
  final String type;

  @override
  String toString() => 'TransportCause(status: $statusCode, type: $type)';
}
