/// Fields the UI can mark as invalid before any request is made.
enum FieldError { emailInvalid, passwordTooShort, passwordsMismatch, termsNotAccepted }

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

/// What the platform returns after the Apple sheet. Names arrive only on the
/// first sign-in, so the backend adapter has to keep them.
class AppleCredential {
  const AppleCredential({required this.idToken, this.givenName, this.familyName});

  final String idToken;
  final String? givenName;
  final String? familyName;
}

abstract final class AuthValidators {
  static final _email = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

  static bool email(String value) => _email.hasMatch(value.trim());

  static bool password(String value, {int minLength = 8}) => value.length >= minLength;
}
