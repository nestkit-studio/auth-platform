import 'package:auth_kit/auth_kit.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

/// Google and Apple id tokens. A dismissed sheet returns null, not an error.
class PlatformSocialSource implements SocialCredentialSource {
  PlatformSocialSource({required this.googleServerClientId, this.googleClientId});

  /// The Web client id; the backend checks the token audience against it.
  final String googleServerClientId;

  /// iOS client id, when it is not in the plist.
  final String? googleClientId;

  bool _googleReady = false;

  @override
  Future<String?> googleIdToken() async {
    if (!_googleReady) {
      await GoogleSignIn.instance.initialize(clientId: googleClientId, serverClientId: googleServerClientId);
      _googleReady = true;
    }
    try {
      final account = await GoogleSignIn.instance.authenticate();
      return account.authentication.idToken;
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      throw AuthKitException(AuthErrorCode.unknown, cause: e);
    }
  }

  @override
  Future<AppleCredential?> appleCredential() async {
    try {
      final c = await SignInWithApple.getAppleIDCredential(
        scopes: [AppleIDAuthorizationScopes.email, AppleIDAuthorizationScopes.fullName],
      );
      final token = c.identityToken;
      if (token == null) throw const AuthKitException(AuthErrorCode.unknown);
      return AppleCredential(idToken: token, givenName: c.givenName, familyName: c.familyName);
    } on SignInWithAppleAuthorizationException catch (e) {
      if (e.code == AuthorizationErrorCode.canceled) return null;
      throw AuthKitException(AuthErrorCode.unknown, cause: e);
    }
  }
}
