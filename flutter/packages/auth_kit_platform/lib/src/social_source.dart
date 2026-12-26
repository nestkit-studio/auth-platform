import 'dart:convert';

import 'package:auth_kit/auth_kit.dart';
import 'package:crypto/crypto.dart';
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

  /// google_sign_in 7 takes the nonce once at `initialize`, not per sign-in, so Google tokens
  /// carry none; the backend treats the Google nonce as optional.
  @override
  Future<SocialIdToken?> googleIdToken() async {
    if (!_googleReady) {
      await GoogleSignIn.instance.initialize(clientId: googleClientId, serverClientId: googleServerClientId);
      _googleReady = true;
    }
    try {
      final account = await GoogleSignIn.instance.authenticate();
      final token = account.authentication.idToken;
      return token == null ? null : SocialIdToken(idToken: token);
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      throw AuthKitException(AuthErrorCode.unknown, cause: e);
    }
  }

  @override
  Future<AppleCredential?> appleCredential() async {
    try {
      // Apple puts the SHA-256 of the nonce into the token; the backend gets the raw value.
      final raw = AuthNonce.generate();
      final hashed = sha256.convert(utf8.encode(raw)).toString();
      final c = await SignInWithApple.getAppleIDCredential(
        scopes: [AppleIDAuthorizationScopes.email, AppleIDAuthorizationScopes.fullName],
        nonce: hashed,
      );
      final token = c.identityToken;
      if (token == null) throw const AuthKitException(AuthErrorCode.unknown);
      return AppleCredential(
        idToken: token,
        nonce: raw,
        authorizationCode: c.authorizationCode,
        givenName: c.givenName,
        familyName: c.familyName,
      );
    } on SignInWithAppleAuthorizationException catch (e) {
      if (e.code == AuthorizationErrorCode.canceled) return null;
      throw AuthKitException(AuthErrorCode.unknown, cause: e);
    }
  }
}
