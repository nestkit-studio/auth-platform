import 'dart:convert';
import 'dart:math';

/// Fields the UI can mark as invalid before any request is made.
enum FieldError {
  emailInvalid,
  identifierInvalid,
  passwordTooShort,
  passwordsMismatch,
  termsNotAccepted,
}

class AccountProfile {
  const AccountProfile({
    required this.id,
    required this.email,
    required this.emailVerified,
    required this.locale,
    required this.hasPassword,
  });

  final String id;
  final String email;
  final bool emailVerified;
  final String locale;

  /// False for accounts created only through Google or Apple.
  final bool hasPassword;
}

/// An id token with the raw nonce it was requested with. The backend checks the
/// nonce against the token, so a captured token cannot be replayed.
class SocialIdToken {
  const SocialIdToken({required this.idToken, this.nonce});

  final String idToken;
  final String? nonce;
}

/// What the platform returns after the Apple sheet. Names arrive only on the
/// first sign-in, so the backend adapter has to keep them.
class AppleCredential {
  const AppleCredential({
    required this.idToken,
    this.nonce,
    this.authorizationCode,
    this.givenName,
    this.familyName,
  });

  final String idToken;

  /// Raw nonce; Apple signs its SHA-256 into the token.
  final String? nonce;

  /// Lets the backend get a refresh token, which it must revoke on account deletion.
  final String? authorizationCode;
  final String? givenName;
  final String? familyName;
}

enum SocialProviderKind { google, apple }

/// A fresh id token proving who the user is. Needed to delete the account or
/// change the email when the account has no password.
class SocialProof {
  const SocialProof({
    required this.provider,
    required this.idToken,
    this.nonce,
  });

  final SocialProviderKind provider;
  final String idToken;
  final String? nonce;
}

abstract final class AuthNonce {
  /// 32 random bytes from the OS generator, base64url without padding.
  static String generate([Random? random]) {
    final r = random ?? Random.secure();
    final bytes = List<int>.generate(32, (_) => r.nextInt(256));
    return base64Url.encode(bytes).replaceAll('=', '');
  }
}

abstract final class AuthValidators {
  static final _email = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

  static bool email(String value) => _email.hasMatch(value.trim());

  static final _phone = RegExp(r'^\+?\d{7,15}$');

  /// A phone number as people type it: digits with an optional leading `+`, spaces, dashes and brackets allowed.
  static bool phone(String value) =>
      _phone.hasMatch(value.trim().replaceAll(RegExp(r'[\s\-()]'), ''));

  /// For backends that sign in by email or phone.
  static bool emailOrPhone(String value) => email(value) || phone(value);

  static bool password(String value, {int minLength = 8}) =>
      value.length >= minLength;
}
