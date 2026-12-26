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

  /// The backend needs the user to accept the current documents (new account via Google/Apple).
  termsRequired,

  /// A password account must send the password, a social one a fresh id token.
  reauthRequired,
  passwordBreached,
  unknown,
}

class AuthKitException implements Exception {
  const AuthKitException(this.code, {this.cause});

  final AuthErrorCode code;
  final Object? cause;

  @override
  String toString() => 'AuthKitException($code${cause == null ? '' : ', $cause'})';
}
