/// Backend-agnostic failure reasons. Adapters map their transport errors
/// (e.g. DioException) to one of these, controllers never see HTTP details.
enum AuthErrorCode {
  network,
  invalidCode,
  expiredCode,
  rateLimited,
  unauthorized,
  validation,
  notFound,
  conflict,
  emailNotVerified,
  unknown,
}

class AuthKitException implements Exception {
  const AuthKitException(this.code, {this.cause});

  final AuthErrorCode code;
  final Object? cause;

  @override
  String toString() => 'AuthKitException($code${cause == null ? '' : ', $cause'})';
}
