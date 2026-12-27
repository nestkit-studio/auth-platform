/// What a deep link means for the auth flows.
sealed class AuthLink {
  const AuthLink();
}

/// A backend redirected back to the app after a browser sign-in (Google web flow).
/// Tokens ride in the URL fragment, not the query, so they stay out of server logs and `Referer`.
class OAuthCallback extends AuthLink {
  const OAuthCallback({this.accessToken, this.refreshToken, this.error});

  final String? accessToken;
  final String? refreshToken;

  /// A short code from the backend (`google_failed`), or `missing_token` when the link carried none.
  final String? error;

  bool get isSuccess => accessToken != null && accessToken!.isNotEmpty;
}

/// An emailed link with a one-time token: confirm the address or reset the password.
class EmailTokenLink extends AuthLink {
  const EmailTokenLink(this.kind, this.token);

  final EmailTokenKind kind;
  final String token;
}

enum EmailTokenKind { verifyEmail, resetPassword }

/// Turns an incoming [Uri] into an [AuthLink]. Anything else is `null`, so the router can handle it.
///
/// The defaults match `auth-core`'s links: `https://app.example.com/verify-email?token=…` and
/// `/reset-password?token=…`. A custom scheme callback (`myapp://auth/callback#access_token=…`) is
/// recognised when [oauthScheme] is set.
class AuthLinkParser {
  const AuthLinkParser({
    this.oauthScheme,
    this.oauthHost = 'auth',
    this.oauthPath = '/callback',
    this.verifyPaths = const ['/verify-email'],
    this.resetPaths = const ['/reset-password'],
    this.tokenParam = 'token',
  });

  /// The scheme registered in Info.plist / AndroidManifest. Null turns the OAuth callback off.
  final String? oauthScheme;
  final String oauthHost;
  final String oauthPath;
  final List<String> verifyPaths;
  final List<String> resetPaths;
  final String tokenParam;

  AuthLink? parse(Uri uri) => _oauth(uri) ?? _emailToken(uri);

  OAuthCallback? _oauth(Uri uri) {
    final scheme = oauthScheme;
    if (scheme == null || uri.scheme != scheme) return null;
    if (uri.host != oauthHost || _trim(uri.path) != _trim(oauthPath)) return null;

    final Map<String, String> params;
    try {
      params = Uri.splitQueryString(uri.fragment);
    } on FormatException {
      return const OAuthCallback(error: 'missing_token');
    }
    final error = params['error'];
    if (error != null && error.isNotEmpty) return OAuthCallback(error: error);
    final access = params['access_token'];
    if (access == null || access.isEmpty) return const OAuthCallback(error: 'missing_token');
    return OAuthCallback(accessToken: access, refreshToken: params['refresh_token']);
  }

  EmailTokenLink? _emailToken(Uri uri) {
    final token = uri.queryParameters[tokenParam];
    if (token == null || token.isEmpty) return null;
    final path = _trim(uri.path);
    if (verifyPaths.any((p) => _trim(p) == path)) return EmailTokenLink(EmailTokenKind.verifyEmail, token);
    if (resetPaths.any((p) => _trim(p) == path)) return EmailTokenLink(EmailTokenKind.resetPassword, token);
    return null;
  }

  static String _trim(String path) => path.length > 1 && path.endsWith('/') ? path.substring(0, path.length - 1) : path;
}
