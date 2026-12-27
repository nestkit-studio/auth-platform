/// Every URL path the Dio adapter calls. The defaults are auth-core's. Change [prefix] when the
/// backend mounts everything under `/api/v1`, or [overrides] when single routes differ.
class AuthEndpoints {
  const AuthEndpoints({this.prefix = '', this.overrides = const {}});

  /// Put in front of every path: `/api/v1`.
  final String prefix;

  /// Replaces single routes by key (see [defaults]); the prefix is not added to them.
  final Map<String, String> overrides;

  static const defaults = <String, String>{
    'verifyEmail': '/auth/verify-email',
    'resendVerification': '/auth/resend-verification',
    'forgotPassword': '/auth/forgot-password',
    'verifyResetCode': '/auth/verify-reset-code',
    'resetPassword': '/auth/reset-password',
    'login': '/auth/login',
    'register': '/auth/register',
    'google': '/auth/google',
    'apple': '/auth/apple',
    'refresh': '/auth/refresh',
    'logout': '/auth/logout',
    'logoutAll': '/auth/logout-all',
    'changePassword': '/auth/change-password',
    'legalList': '/legal',
    'legalDocument': '/legal/{type}',
    'legalStatus': '/me/legal-status',
    'acceptTerms': '/me/accept-terms',
    'me': '/me',
    'changeEmail': '/me/email',
    'confirmEmail': '/me/email/confirm',
    'export': '/me/export',
    'sessions': '/me/sessions',
    'session': '/me/sessions/{id}',
    'revokeOthers': '/me/sessions/revoke-others',
    'logins': '/me/logins',
    'loginMethods': '/me/login-methods',
    'setPassword': '/me/password',
    'identity': '/me/identities/{provider}',
    'consents': '/me/consents',
    'consentsClaim': '/me/consents/claim',
    'consentsHistory': '/me/consents/history',
    'deviceConsents': '/consents',
    'twoFactorLogin': '/auth/2fa',
    'twoFactor': '/me/2fa',
    'twoFactorSetup': '/me/2fa/setup',
    'twoFactorEnable': '/me/2fa/enable',
    'twoFactorRecovery': '/me/2fa/recovery-codes',
    'reauthCode': '/me/reauth-code',
    'loginCode': '/auth/login-code',
    'loginCodeVerify': '/auth/login-code/verify',
    'invitations': '/invitations',
    'invitation': '/invitations/{id}',
    'myInvitations': '/me/invitations',
    'acceptInvitation': '/me/invitations/{id}/accept',
    'declineInvitation': '/me/invitations/{id}/decline',
  };

  /// The path for [key]; `{name}` placeholders are filled from [params].
  String path(String key, [Map<String, String> params = const {}]) {
    final custom = overrides[key];
    var p = custom ?? '$prefix${defaults[key] ?? (throw ArgumentError('unknown endpoint: $key'))}';
    params.forEach((k, v) => p = p.replaceAll('{$k}', Uri.encodeComponent(v)));
    return p;
  }

  /// Paths the refresh interceptor must not retry after a 401.
  List<String> get skipRefresh => [path('login'), path('register'), path('refresh')];
}
