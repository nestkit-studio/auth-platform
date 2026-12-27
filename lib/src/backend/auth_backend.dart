import '../models/account.dart';
import '../models/consent.dart';
import '../models/invitation.dart';
import '../models/legal.dart';
import '../models/session_info.dart';
import '../models/two_factor.dart';

/// Backend ports. An app implements only the ones it uses; adapters throw
/// `AuthPlatformException` for every failure.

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

/// The adapter owns the session: it stores tokens after a successful call.
abstract interface class CredentialsBackend {
  Future<void> login(String email, String password);

  /// Sends the verification code or link; the user is not signed in yet.
  Future<void> register({
    required String email,
    required String password,
    String? locale,
    Map<String, int>? acceptedVersions,
  });
}

abstract interface class SocialBackend {
  /// [acceptedVersions] is needed only when this creates a new account.
  Future<void> signInWithGoogle(SocialIdToken token, {Map<String, int>? acceptedVersions});

  Future<void> signInWithApple(AppleCredential credential, {Map<String, int>? acceptedVersions});
}

abstract interface class AccountBackend {
  Future<AccountProfile> getProfile();

  /// A password account sends [password], a social one a fresh [social] proof.
  /// Returns the date the account will be erased, or null when it is gone already.
  ///
  /// [emailCode] (see [TwoFactorBackend.requestReauthCode]) stands in for the password on an account that has neither a password nor Google/Apple.
  /// [twoFactorCode] is a code of the second factor or a recovery code: required when the account has two-step sign-in.
  Future<DateTime?> deleteAccount({String? password, SocialProof? social, String? emailCode, String? twoFactorCode});

  /// [password] or [social] only when the backend requires re-authentication for exports.
  Future<Map<String, dynamic>> exportData({String? password, SocialProof? social, String? emailCode, String? twoFactorCode});

  /// Only the language today; it decides the language of emails.
  Future<AccountProfile> updateLocale(String locale);

  /// Asks the backend to email a code to the new address.
  Future<void> requestEmailChange({required String email, String? password, SocialProof? social, String? emailCode, String? twoFactorCode});

  Future<void> confirmEmailChange({required String email, required String code});

  Future<LoginMethods> getLoginMethods();

  /// For an account that signed up with Google/Apple and has no password yet; needs a fresh [social] proof.
  Future<void> setPassword({required String newPassword, SocialProof? social, String? emailCode, String? twoFactorCode});

  /// [provider] is 'google' or 'apple'; send [password] or a fresh [social] proof.
  Future<void> unlinkProvider(String provider, {String? password, SocialProof? social, String? emailCode, String? twoFactorCode});
}

/// Devices and sign-in history. `logout` ends the current device only.
abstract interface class SessionsBackend {
  Future<List<SessionInfo>> listSessions();

  Future<void> revokeSession(String familyId);

  Future<void> revokeOtherSessions();

  Future<void> logout();

  Future<void> logoutAll();

  Future<List<LoginRecord>> recentLogins();

  Future<void> changePassword({required String current, required String next});
}

/// Platform side of social sign-in (google_sign_in, sign_in_with_apple).
/// The app implements it, the package never imports those plugins.
abstract interface class SocialCredentialSource {
  /// Null when the user dismissed the sheet. The source creates the nonce
  /// (see [AuthNonce.generate]) and returns it next to the token.
  Future<SocialIdToken?> googleIdToken();

  Future<AppleCredential?> appleCredential();
}

/// Platform side of the biometric lock (local_auth).
abstract interface class BiometricAuthenticator {
  Future<bool> isAvailable();

  Future<bool> authenticate(String reason);
}

abstract interface class BiometricPreferenceStore {
  Future<bool> isEnabled();

  Future<void> setEnabled(bool value);
}

/// Consent categories. [claimDeviceChoices] moves what the user chose before signing in into the account.
abstract interface class ConsentBackend {
  Future<List<ConsentState>> getConsents();

  Future<List<ConsentState>> setConsents(Map<String, bool> choices);

  Future<List<ConsentState>> withdrawAll();

  Future<List<ConsentLogEntry>> consentHistory();

  Future<List<ConsentState>> claimDeviceChoices();
}

/// Invitations to join a home, family or team, sent and received.
abstract interface class InvitationsBackend {
  Future<Invitation> create({required String scopeType, required String scopeId, required String email, required String role});

  Future<List<Invitation>> listForScope({required String scopeType, required String scopeId});

  Future<void> cancel(String id);

  Future<List<Invitation>> listMine();

  Future<void> accept(String id);

  Future<void> decline(String id);
}

/// Sign-in with a code (or link) sent to the email, without a password.
abstract interface class PasswordlessBackend {
  /// Always succeeds from the user's point of view: the backend does not say whether the address has an account.
  Future<void> requestLoginCode(String email, {String? locale});

  Future<void> loginWithCode(String email, String code, {Map<String, int>? acceptedVersions, String? locale});

  Future<void> loginWithToken(String token, {Map<String, int>? acceptedVersions, String? locale});
}

/// Two-step sign-in (an authenticator app code, or a recovery code) and the reauth code for accounts without a password.
abstract interface class TwoFactorBackend {
  /// Second step of a sign-in that answered `twoFactorRequired`: [challenge] and the code give a session.
  Future<void> completeTwoFactor(String challenge, String code);

  Future<TwoFactorStatus> getTwoFactorStatus();

  /// Starts the setup and returns the secret. Needs proof of identity (password, fresh id token or emailed code).
  Future<TwoFactorSetup> beginTwoFactorSetup({String? password, SocialProof? social, String? emailCode});

  /// Turns it on with the first code and returns the recovery codes. They are shown once.
  Future<List<String>> enableTwoFactor(String code);

  Future<void> disableTwoFactor({String? password, SocialProof? social, String? emailCode, required String twoFactorCode});

  Future<List<String>> regenerateRecoveryCodes({String? password, SocialProof? social, String? emailCode, required String twoFactorCode});

  /// Emails a code that proves identity for an account without a password.
  Future<void> requestReauthCode();
}
