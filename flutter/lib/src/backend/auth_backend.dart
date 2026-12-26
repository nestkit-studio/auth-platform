import '../models/legal.dart';

/// Backend ports. An app implements only the ones it uses; adapters throw
/// `AuthKitException` for every failure.

abstract interface class VerificationBackend {
  /// Code mode: the user types the code from the email.
  Future<void> verifyEmailWithCode(String email, String code);

  /// Link mode: the token comes from the deep link in the email.
  Future<void> verifyEmailWithToken(String token);

  Future<void> resendVerification(String email);
}

abstract interface class PasswordResetBackend {
  Future<void> forgotPassword(String email);

  /// Exchanges the emailed code for a short-lived reset token.
  Future<String> verifyResetCode(String email, String code);

  Future<void> resetPassword({
    required String resetToken,
    required String newPassword,
  });
}

abstract interface class LegalBackend {
  Future<List<LegalDocumentSummary>> listLegal();

  Future<LegalDocument> getLegalDocument(String type, String locale);

  /// Documents the signed-in user has not accepted at their current version.
  Future<LegalStatus> getLegalStatus();

  Future<void> acceptTerms(Map<String, int> versionsByType);
}
