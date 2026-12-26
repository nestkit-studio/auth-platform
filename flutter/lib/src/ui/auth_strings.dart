import '../models/account.dart';
import '../models/auth_kit_exception.dart';

/// Every user-facing string the kit's screens show. The app implements it on
/// top of its own `.arb` files; the kit ships no translations.
abstract class AuthStrings {
  const AuthStrings();

  String get loginTitle;
  String get registerTitle;
  String get verifyEmailTitle;
  String get resetPasswordTitle;
  String get termsReacceptTitle;

  String get emailLabel;
  String get passwordLabel;
  String get confirmPasswordLabel;
  String get newPasswordLabel;
  String get codeLabel;

  String get loginButton;
  String get registerButton;
  String get verifyButton;
  String get resendButton;
  String resendIn(int seconds);
  String get sendCodeButton;
  String get saveButton;
  String get forgotPassword;
  String get acceptButton;
  String get declineButton;
  String get googleButton;
  String get appleButton;
  String get acceptTermsLabel;
  String get unlockButton;
  String get lockedTitle;
  String get passwordChanged;

  String errorFor(AuthErrorCode code);
  String fieldError(FieldError error);
}

/// Fallback so a screen works before the app wires its own strings.
class EnglishAuthStrings extends AuthStrings {
  const EnglishAuthStrings();

  @override
  String get loginTitle => 'Sign in';
  @override
  String get registerTitle => 'Create account';
  @override
  String get verifyEmailTitle => 'Confirm your email';
  @override
  String get resetPasswordTitle => 'Reset password';
  @override
  String get termsReacceptTitle => 'We updated our terms';
  @override
  String get emailLabel => 'Email';
  @override
  String get passwordLabel => 'Password';
  @override
  String get confirmPasswordLabel => 'Repeat password';
  @override
  String get newPasswordLabel => 'New password';
  @override
  String get codeLabel => 'Code from the email';
  @override
  String get loginButton => 'Sign in';
  @override
  String get registerButton => 'Create account';
  @override
  String get verifyButton => 'Confirm';
  @override
  String get resendButton => 'Send again';
  @override
  String resendIn(int seconds) => 'Send again in ${seconds}s';
  @override
  String get sendCodeButton => 'Send code';
  @override
  String get saveButton => 'Save';
  @override
  String get forgotPassword => 'Forgot password?';
  @override
  String get acceptButton => 'Accept';
  @override
  String get declineButton => 'Decline';
  @override
  String get googleButton => 'Continue with Google';
  @override
  String get appleButton => 'Continue with Apple';
  @override
  String get acceptTermsLabel => 'I accept the terms and privacy policy';
  @override
  String get unlockButton => 'Unlock';
  @override
  String get lockedTitle => 'Locked';
  @override
  String get passwordChanged => 'Password changed';

  @override
  String errorFor(AuthErrorCode code) => switch (code) {
        AuthErrorCode.network => 'No connection. Try again.',
        AuthErrorCode.invalidCode => 'The code is wrong.',
        AuthErrorCode.expiredCode => 'The code has expired.',
        AuthErrorCode.rateLimited => 'Too many attempts. Try again later.',
        AuthErrorCode.unauthorized => 'Wrong email or password.',
        AuthErrorCode.validation => 'Check the highlighted fields.',
        AuthErrorCode.notFound => 'Not found.',
        AuthErrorCode.conflict => 'This email is already registered.',
        AuthErrorCode.emailNotVerified => 'Confirm your email first.',
        AuthErrorCode.unknown => 'Something went wrong.',
      };

  @override
  String fieldError(FieldError error) => switch (error) {
        FieldError.emailInvalid => 'Enter a valid email.',
        FieldError.passwordTooShort => 'The password is too short.',
        FieldError.passwordsMismatch => 'The passwords do not match.',
        FieldError.termsNotAccepted => 'Accept the terms to continue.',
      };
}
