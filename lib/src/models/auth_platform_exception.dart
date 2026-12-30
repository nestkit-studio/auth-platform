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

  /// Unlinking would leave the account with no way to sign in: set a password first.
  lastLoginMethod,
  accountSuspended,

  /// The invitation is not open any more: answered, cancelled, or the inviter lost the right.
  invitationClosed,
  invitationExpired,
  alreadyMember,

  /// The signed-in user may not do this (invite here, manage this).
  forbidden,

  /// The backend wants a human check (captcha) and got no token, or the token was refused.
  captchaRequired,
  captchaFailed,

  /// The account has two-step sign-in: the first factor was right and a code is needed. The sign-in controllers keep
  /// the one-time challenge in `twoFactorChallenge`; send it with the code to `TwoFactorChallengeController`.
  /// On a sensitive action (delete, email change) it means "add `twoFactorCode`".
  twoFactorRequired,
  unknown,
}

class AuthPlatformException implements Exception {
  const AuthPlatformException(this.code, {this.cause, this.retryAfter, this.data});

  final AuthErrorCode code;
  final Object? cause;

  /// How long to wait before trying again (locked account, rate limit, resend cooldown).
  final Duration? retryAfter;

  /// Extra payload that belongs to the code: the two-factor challenge for `twoFactorRequired`.
  final Object? data;

  @override
  String toString() => 'AuthPlatformException($code${cause == null ? '' : ', $cause'})';
}
