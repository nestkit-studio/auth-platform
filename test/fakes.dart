import 'package:auth_platform/auth_platform.dart';

/// One fake for all three ports. Set [failWith] to make the next call throw.
class FakeBackend
    implements VerificationBackend, PasswordResetBackend, LegalBackend {
  AuthErrorCode? failWith;
  final calls = <String>[];
  LegalStatus status = const LegalStatus();
  Map<String, int>? accepted;

  void _maybeFail() {
    final code = failWith;
    if (code != null) throw AuthPlatformException(code);
  }

  @override
  Future<void> verifyEmailWithCode(String email, String code) async {
    calls.add('verifyCode:$email:$code');
    _maybeFail();
  }

  @override
  Future<void> verifyEmailWithToken(String token) async {
    calls.add('verifyToken:$token');
    _maybeFail();
  }

  @override
  Future<void> resendVerification(String email) async {
    calls.add('resend:$email');
    _maybeFail();
  }

  @override
  Future<void> forgotPassword(String email) async {
    calls.add('forgot:$email');
    _maybeFail();
  }

  @override
  Future<String> verifyResetCode(String email, String code) async {
    calls.add('resetCode:$email:$code');
    _maybeFail();
    return 'reset-token';
  }

  @override
  Future<void> resetPassword({
    required String resetToken,
    required String newPassword,
  }) async {
    calls.add('reset:$resetToken:$newPassword');
    _maybeFail();
  }

  @override
  Future<List<LegalDocumentSummary>> listLegal() async => status.pending;

  @override
  Future<LegalDocument> getLegalDocument(String type, String locale) async {
    _maybeFail();
    return LegalDocument(
      type: type,
      version: 1,
      title: 'T',
      effectiveDate: DateTime(2026, 1, 1),
      sections: const [],
    );
  }

  @override
  Future<LegalStatus> getLegalStatus() async {
    _maybeFail();
    return status;
  }

  @override
  Future<void> acceptTerms(Map<String, int> versionsByType) async {
    _maybeFail();
    accepted = versionsByType;
  }
}
