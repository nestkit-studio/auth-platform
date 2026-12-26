import 'package:auth_kit/auth_kit.dart';
import 'package:dio/dio.dart';

/// Maps a transport failure to [AuthKitException]. The server body carries
/// `{ "reason": "<AuthError.reason>" }` (see auth-core docs/CONTRACT.md); the
/// HTTP status is the fallback for servers that do not send it.
AuthKitException mapDioError(Object error) {
  if (error is AuthKitException) return error;
  if (error is! DioException) return AuthKitException(AuthErrorCode.unknown, cause: error);

  switch (error.type) {
    case DioExceptionType.connectionError:
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.receiveTimeout:
    case DioExceptionType.sendTimeout:
      return AuthKitException(AuthErrorCode.network, cause: error);
    default:
  }

  final data = error.response?.data;
  final reason = data is Map ? data['reason'] : null;
  final byReason = switch (reason) {
    'invalid_code' => AuthErrorCode.invalidCode,
    'expired_code' => AuthErrorCode.expiredCode,
    'too_many_attempts' || 'account_locked' || 'resend_too_soon' => AuthErrorCode.rateLimited,
    'invalid_credentials' || 'wrong_password' => AuthErrorCode.unauthorized,
    'email_taken' => AuthErrorCode.conflict,
    'email_not_verified' => AuthErrorCode.emailNotVerified,
    'weak_password' || 'email_unchanged' || 'unsupported_locale' || 'social_email_unverified' =>
      AuthErrorCode.validation,
    'not_found' => AuthErrorCode.notFound,
    _ => null,
  };
  if (byReason != null) return AuthKitException(byReason, cause: error);

  return AuthKitException(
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
    cause: error,
  );
}
