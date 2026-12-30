import '../models/account.dart';
import '../models/auth_platform_exception.dart';

/// Every user-facing string the package's screens show. Use [AuthStrings.forLocale]
/// for the bundled languages, or implement it on top of your own `.arb` files.
abstract class AuthStrings {
  const AuthStrings();

  /// en, uk, pl, de, cs; anything else falls back to English.
  ///
  /// [overrides] replaces single strings by key, for example
  /// `{'error.unauthorized': 'Wrong login or password', 'loginTitle': 'Welcome back'}`; every other
  /// string keeps its translation. Keys are listed in [authStringKeys]: `error.<AuthErrorCode name>`
  /// for errors, `field.<FieldError name>` for form fields, the getter name for everything else.
  factory AuthStrings.forLocale(String languageCode, {Map<String, String> overrides = const {}}) {
    final table = authStringTables[languageCode] ?? authStringTables['en']!;
    return MapAuthStrings(overrides.isEmpty ? table : {...table, ...overrides});
  }

  String get loginTitle;
  String get registerTitle;
  String get verifyEmailTitle;
  String get resetPasswordTitle;
  String get termsReacceptTitle;
  String get securityTitle;
  String get accountTitle;
  String get devicesTitle;
  String get recentLoginsTitle;
  String get changeEmailTitle;
  String get changePasswordTitle;
  String get deleteAccountTitle;
  String get lockedTitle;

  String get emailLabel;
  String get identifierLabel;
  String get newEmailLabel;
  String get passwordLabel;
  String get currentPasswordLabel;
  String get confirmPasswordLabel;
  String get newPasswordLabel;
  String get codeLabel;
  String get languageLabel;
  String get biometricLabel;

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
  String get cancelButton;
  String get googleButton;
  String get appleButton;
  String get unlockButton;
  String get signOutButton;
  String get signOutAllButton;
  String get signOutOthersButton;
  String get revokeButton;
  String get exportButton;
  String get deleteButton;
  String get showPassword;
  String get hidePassword;

  String get acceptTermsLabel;
  String get orDivider;
  String get thisDevice;
  String get passwordChanged;
  String get deleteAccountWarning;
  String get loginSucceeded;
  String get loginFailed;
  String get deletionCancelledNotice;
  String get laterButton;
  String get whatChangedLabel;
  String get consentTitle;
  String get acceptAllButton;
  String get rejectAllButton;
  String get saveChoicesButton;
  String get requiredLabel;
  String get loginMethodsTitle;
  String get setPasswordButton;
  String get unlinkButton;
  String get fallbackNotice;
  String get twoFactorTitle;
  String get twoFactorChallengeIntro;
  String get twoFactorCodeLabel;
  String get twoFactorSetupIntro;
  String get twoFactorSecretLabel;
  String get twoFactorEnableButton;
  String get twoFactorDisableButton;
  String get twoFactorOnLabel;
  String get recoveryCodesTitle;
  String get recoveryCodesWarning;
  String get recoveryCodesSavedButton;
  String get regenerateCodesButton;
  String get sendReauthCodeButton;

  /// "Recovery codes left: {n}"
  String recoveryCodesLeft(int n);
  String get passwordlessTitle;
  String get signInWithCodeButton;
  String get loginCodeSent;
  String get legalFooterAgreement;
  String get verifyBannerMessage;
  String get verifyBannerSent;

  /// "Please accept by {date}."
  String reacceptDeadline(DateTime date);

  /// "Try again in {n}s." for a locked account or a rate limit.
  String retryIn(int seconds);

  /// "Your account will be deleted on {date}. Sign in before then to cancel."
  String deletionScheduledMessage(DateTime date);

  String errorFor(AuthErrorCode code);
  String fieldError(FieldError error);
}

/// Looks every string up in a table. Missing keys fail loudly in tests.
class MapAuthStrings extends AuthStrings {
  const MapAuthStrings(this._m);

  final Map<String, String> _m;

  String _(String key) => _m[key] ?? authStringTables['en']![key] ?? key;

  @override
  String get loginTitle => _('loginTitle');
  @override
  String get registerTitle => _('registerTitle');
  @override
  String get verifyEmailTitle => _('verifyEmailTitle');
  @override
  String get resetPasswordTitle => _('resetPasswordTitle');
  @override
  String get termsReacceptTitle => _('termsReacceptTitle');
  @override
  String get securityTitle => _('securityTitle');
  @override
  String get accountTitle => _('accountTitle');
  @override
  String get devicesTitle => _('devicesTitle');
  @override
  String get recentLoginsTitle => _('recentLoginsTitle');
  @override
  String get changeEmailTitle => _('changeEmailTitle');
  @override
  String get changePasswordTitle => _('changePasswordTitle');
  @override
  String get deleteAccountTitle => _('deleteAccountTitle');
  @override
  String get lockedTitle => _('lockedTitle');
  @override
  String get emailLabel => _('emailLabel');
  @override
  String get identifierLabel => _('identifierLabel');
  @override
  String get newEmailLabel => _('newEmailLabel');
  @override
  String get passwordLabel => _('passwordLabel');
  @override
  String get currentPasswordLabel => _('currentPasswordLabel');
  @override
  String get confirmPasswordLabel => _('confirmPasswordLabel');
  @override
  String get newPasswordLabel => _('newPasswordLabel');
  @override
  String get codeLabel => _('codeLabel');
  @override
  String get languageLabel => _('languageLabel');
  @override
  String get biometricLabel => _('biometricLabel');
  @override
  String get loginButton => _('loginButton');
  @override
  String get registerButton => _('registerButton');
  @override
  String get verifyButton => _('verifyButton');
  @override
  String get resendButton => _('resendButton');
  @override
  String resendIn(int seconds) => _('resendIn').replaceAll('{n}', '$seconds');
  @override
  String get sendCodeButton => _('sendCodeButton');
  @override
  String get saveButton => _('saveButton');
  @override
  String get forgotPassword => _('forgotPassword');
  @override
  String get acceptButton => _('acceptButton');
  @override
  String get declineButton => _('declineButton');
  @override
  String get cancelButton => _('cancelButton');
  @override
  String get googleButton => _('googleButton');
  @override
  String get appleButton => _('appleButton');
  @override
  String get unlockButton => _('unlockButton');
  @override
  String get signOutButton => _('signOutButton');
  @override
  String get signOutAllButton => _('signOutAllButton');
  @override
  String get signOutOthersButton => _('signOutOthersButton');
  @override
  String get revokeButton => _('revokeButton');
  @override
  String get exportButton => _('exportButton');
  @override
  String get deleteButton => _('deleteButton');
  @override
  String get showPassword => _('showPassword');
  @override
  String get hidePassword => _('hidePassword');
  @override
  String get acceptTermsLabel => _('acceptTermsLabel');
  @override
  String get orDivider => _('orDivider');
  @override
  String get thisDevice => _('thisDevice');
  @override
  String get passwordChanged => _('passwordChanged');
  @override
  String get deleteAccountWarning => _('deleteAccountWarning');
  @override
  String get loginSucceeded => _('loginSucceeded');
  @override
  String get loginFailed => _('loginFailed');
  @override
  String get deletionCancelledNotice => _('deletionCancelledNotice');
  @override
  String get laterButton => _('laterButton');
  @override
  String get whatChangedLabel => _('whatChangedLabel');
  @override
  String get consentTitle => _('consentTitle');
  @override
  String get acceptAllButton => _('acceptAllButton');
  @override
  String get rejectAllButton => _('rejectAllButton');
  @override
  String get saveChoicesButton => _('saveChoicesButton');
  @override
  String get requiredLabel => _('requiredLabel');
  @override
  String get loginMethodsTitle => _('loginMethodsTitle');
  @override
  String get setPasswordButton => _('setPasswordButton');
  @override
  String get unlinkButton => _('unlinkButton');
  @override
  String get fallbackNotice => _('fallbackNotice');
  @override
  String get twoFactorTitle => _('twoFactorTitle');
  @override
  String get twoFactorChallengeIntro => _('twoFactorChallengeIntro');
  @override
  String get twoFactorCodeLabel => _('twoFactorCodeLabel');
  @override
  String get twoFactorSetupIntro => _('twoFactorSetupIntro');
  @override
  String get twoFactorSecretLabel => _('twoFactorSecretLabel');
  @override
  String get twoFactorEnableButton => _('twoFactorEnableButton');
  @override
  String get twoFactorDisableButton => _('twoFactorDisableButton');
  @override
  String get twoFactorOnLabel => _('twoFactorOnLabel');
  @override
  String get recoveryCodesTitle => _('recoveryCodesTitle');
  @override
  String get recoveryCodesWarning => _('recoveryCodesWarning');
  @override
  String get recoveryCodesSavedButton => _('recoveryCodesSavedButton');
  @override
  String get regenerateCodesButton => _('regenerateCodesButton');
  @override
  String get sendReauthCodeButton => _('sendReauthCodeButton');
  @override
  String recoveryCodesLeft(int n) => _('recoveryCodesLeftLabel').replaceAll('{n}', '$n');
  @override
  String get passwordlessTitle => _('passwordlessTitle');
  @override
  String get signInWithCodeButton => _('signInWithCodeButton');
  @override
  String get loginCodeSent => _('loginCodeSent');
  @override
  String get legalFooterAgreement => _('legalFooterAgreement');
  @override
  String get verifyBannerMessage => _('verifyBannerMessage');
  @override
  String get verifyBannerSent => _('verifyBannerSent');
  @override
  String reacceptDeadline(DateTime date) =>
      _('reacceptDeadline').replaceAll('{date}', date.toLocal().toIso8601String().split('T').first);
  @override
  String retryIn(int seconds) => _('retryIn').replaceAll('{n}', '$seconds');
  @override
  String deletionScheduledMessage(DateTime date) =>
      _('deletionScheduled').replaceAll('{date}', date.toLocal().toIso8601String().split('T').first);

  @override
  String errorFor(AuthErrorCode code) => _('error.${code.name}');

  @override
  String fieldError(FieldError error) => _('field.${error.name}');
}

/// Kept for source compatibility and as the default in screens.
class EnglishAuthStrings extends MapAuthStrings {
  const EnglishAuthStrings() : super(_en);
}

const _en = <String, String>{
  'loginTitle': 'Sign in',
  'registerTitle': 'Create account',
  'verifyEmailTitle': 'Confirm your email',
  'resetPasswordTitle': 'Reset password',
  'termsReacceptTitle': 'We updated our terms',
  'securityTitle': 'Security',
  'accountTitle': 'Account',
  'devicesTitle': 'Signed-in devices',
  'recentLoginsTitle': 'Recent sign-ins',
  'changeEmailTitle': 'Change email',
  'changePasswordTitle': 'Change password',
  'deleteAccountTitle': 'Delete account',
  'lockedTitle': 'Locked',
  'emailLabel': 'Email',
  'identifierLabel': 'Email or phone',
  'newEmailLabel': 'New email',
  'passwordLabel': 'Password',
  'currentPasswordLabel': 'Current password',
  'confirmPasswordLabel': 'Repeat password',
  'newPasswordLabel': 'New password',
  'codeLabel': 'Code from the email',
  'languageLabel': 'Language',
  'biometricLabel': 'Unlock with biometrics',
  'loginButton': 'Sign in',
  'registerButton': 'Create account',
  'verifyButton': 'Confirm',
  'resendButton': 'Send again',
  'resendIn': 'Send again in {n}s',
  'sendCodeButton': 'Send code',
  'saveButton': 'Save',
  'forgotPassword': 'Forgot password?',
  'acceptButton': 'Accept',
  'declineButton': 'Decline',
  'cancelButton': 'Cancel',
  'googleButton': 'Continue with Google',
  'appleButton': 'Continue with Apple',
  'unlockButton': 'Unlock',
  'signOutButton': 'Sign out',
  'signOutAllButton': 'Sign out everywhere',
  'signOutOthersButton': 'Sign out other devices',
  'revokeButton': 'Sign out',
  'exportButton': 'Download my data',
  'deleteButton': 'Delete my account',
  'showPassword': 'Show password',
  'hidePassword': 'Hide password',
  'acceptTermsLabel': 'I accept the terms and privacy policy',
  'orDivider': 'or',
  'thisDevice': 'This device',
  'passwordChanged': 'Password changed',
  'deleteAccountWarning': 'This permanently deletes your account and data. It cannot be undone.',
  'loginSucceeded': 'Signed in',
  'loginFailed': 'Failed attempt',
  'error.network': 'No connection. Try again.',
  'error.invalidCode': 'The code is wrong.',
  'error.expiredCode': 'The code has expired.',
  'error.rateLimited': 'Too many attempts. Try again later.',
  'error.unauthorized': 'Wrong email or password.',
  'error.validation': 'Check the highlighted fields.',
  'error.notFound': 'Not found.',
  'error.conflict': 'This email is already registered.',
  'error.emailNotVerified': 'Confirm your email first.',
  'error.termsRequired': 'Accept the terms to continue.',
  'error.reauthRequired': 'Confirm it is you to continue.',
  'error.passwordBreached': 'This password appeared in a data breach. Choose another.',
  'error.unknown': 'Something went wrong.',
  'field.emailInvalid': 'Enter a valid email.',
  'field.identifierInvalid': 'Enter a valid email or phone number.',
  'field.passwordTooShort': 'The password is too short.',
  'field.passwordsMismatch': 'The passwords do not match.',
  'field.termsNotAccepted': 'Accept the terms to continue.',  'deletionCancelledNotice': 'Your account was restored: the deletion you requested has been cancelled.',
  'deletionScheduled': 'Your account will be deleted on {date}. Sign in before then to cancel.',  'laterButton': 'Later',
  'whatChangedLabel': 'What changed',
  'reacceptDeadline': 'Please accept by {date}.',
  'retryIn': 'Try again in {n}s.',
  'consentTitle': 'Privacy choices',
  'acceptAllButton': 'Accept all',
  'rejectAllButton': 'Reject all',
  'saveChoicesButton': 'Save choices',
  'requiredLabel': 'Always on',
  'loginMethodsTitle': 'Sign-in methods',
  'setPasswordButton': 'Set a password',
  'unlinkButton': 'Disconnect',
  'fallbackNotice': 'This document is not available in your language yet.',
  'twoFactorTitle': 'Two-step sign-in',
  'twoFactorChallengeIntro': 'Enter the code from your authenticator app, or a recovery code.',
  'twoFactorCodeLabel': 'Authenticator or recovery code',
  'twoFactorSetupIntro': 'Scan the QR code or enter the key in your authenticator app, then type the code it shows.',
  'twoFactorSecretLabel': 'Setup key',
  'twoFactorEnableButton': 'Turn on',
  'twoFactorDisableButton': 'Turn off',
  'twoFactorOnLabel': 'Two-step sign-in is on',
  'recoveryCodesTitle': 'Recovery codes',
  'recoveryCodesWarning': 'Save these codes somewhere safe. Each works once, and they are shown only now.',
  'recoveryCodesSavedButton': 'I saved them',
  'regenerateCodesButton': 'New recovery codes',
  'recoveryCodesLeftLabel': 'Recovery codes left: {n}',
  'sendReauthCodeButton': 'Send me a code',
  'error.twoFactorRequired': 'Enter the code from your authenticator app.',
  'passwordlessTitle': 'Sign in with a code',
  'signInWithCodeButton': 'Sign in with an email code',
  'loginCodeSent': 'If this address can sign in, we sent a code to it.',
  'legalFooterAgreement': 'By continuing you agree to:',
  'verifyBannerMessage': 'Please confirm your email address.',
  'verifyBannerSent': 'We sent you a new message.',
  'error.lastLoginMethod': 'This is your only way to sign in. Set a password first.',
  'error.accountSuspended': 'This account is suspended. Contact support.',
  'error.invitationClosed': 'This invitation is no longer valid.',
  'error.invitationExpired': 'This invitation has expired.',
  'error.alreadyMember': 'This person is already a member.',
  'error.forbidden': 'You do not have access to this.',
  'error.captchaRequired': 'Complete the human check first.',
  'error.captchaFailed': 'The human check failed. Try again.',
};

const _uk = <String, String>{
  'loginTitle': 'Вхід',
  'registerTitle': 'Створити акаунт',
  'verifyEmailTitle': 'Підтвердіть пошту',
  'resetPasswordTitle': 'Скидання пароля',
  'termsReacceptTitle': 'Ми оновили умови',
  'securityTitle': 'Безпека',
  'accountTitle': 'Акаунт',
  'devicesTitle': 'Пристрої з входом',
  'recentLoginsTitle': 'Останні входи',
  'changeEmailTitle': 'Змінити пошту',
  'changePasswordTitle': 'Змінити пароль',
  'deleteAccountTitle': 'Видалити акаунт',
  'lockedTitle': 'Заблоковано',
  'emailLabel': 'Пошта',
  'identifierLabel': 'Пошта або телефон',
  'newEmailLabel': 'Нова пошта',
  'passwordLabel': 'Пароль',
  'currentPasswordLabel': 'Поточний пароль',
  'confirmPasswordLabel': 'Повторіть пароль',
  'newPasswordLabel': 'Новий пароль',
  'codeLabel': 'Код з листа',
  'languageLabel': 'Мова',
  'biometricLabel': 'Розблокування біометрією',
  'loginButton': 'Увійти',
  'registerButton': 'Створити акаунт',
  'verifyButton': 'Підтвердити',
  'resendButton': 'Надіслати ще раз',
  'resendIn': 'Надіслати ще раз через {n} с',
  'sendCodeButton': 'Надіслати код',
  'saveButton': 'Зберегти',
  'forgotPassword': 'Забули пароль?',
  'acceptButton': 'Прийняти',
  'declineButton': 'Відхилити',
  'cancelButton': 'Скасувати',
  'googleButton': 'Продовжити з Google',
  'appleButton': 'Продовжити з Apple',
  'unlockButton': 'Розблокувати',
  'signOutButton': 'Вийти',
  'signOutAllButton': 'Вийти скрізь',
  'signOutOthersButton': 'Вийти на інших пристроях',
  'revokeButton': 'Вийти',
  'exportButton': 'Завантажити мої дані',
  'deleteButton': 'Видалити мій акаунт',
  'showPassword': 'Показати пароль',
  'hidePassword': 'Сховати пароль',
  'acceptTermsLabel': 'Я приймаю умови та політику конфіденційності',
  'orDivider': 'або',
  'thisDevice': 'Цей пристрій',
  'passwordChanged': 'Пароль змінено',
  'deleteAccountWarning': 'Акаунт і дані буде видалено назавжди. Скасувати це неможливо.',
  'loginSucceeded': 'Вхід виконано',
  'loginFailed': 'Невдала спроба',
  'error.network': 'Немає зʼєднання. Спробуйте ще раз.',
  'error.invalidCode': 'Невірний код.',
  'error.expiredCode': 'Код прострочено.',
  'error.rateLimited': 'Забагато спроб. Спробуйте пізніше.',
  'error.unauthorized': 'Невірна пошта або пароль.',
  'error.validation': 'Перевірте виділені поля.',
  'error.notFound': 'Не знайдено.',
  'error.conflict': 'Ця пошта вже зареєстрована.',
  'error.emailNotVerified': 'Спершу підтвердіть пошту.',
  'error.termsRequired': 'Прийміть умови, щоб продовжити.',
  'error.reauthRequired': 'Підтвердьте, що це ви, щоб продовжити.',
  'error.passwordBreached': 'Цей пароль зустрічається у витоках даних. Оберіть інший.',
  'error.unknown': 'Щось пішло не так.',
  'field.emailInvalid': 'Введіть коректну пошту.',
  'field.identifierInvalid': 'Введіть коректну пошту або телефон.',
  'field.passwordTooShort': 'Пароль занадто короткий.',
  'field.passwordsMismatch': 'Паролі не збігаються.',
  'field.termsNotAccepted': 'Прийміть умови, щоб продовжити.',  'deletionCancelledNotice': 'Акаунт відновлено: запит на видалення скасовано.',
  'deletionScheduled': 'Акаунт буде видалено {date}. Увійдіть до цієї дати, щоб скасувати.',  'laterButton': 'Пізніше',
  'whatChangedLabel': 'Що змінилось',
  'reacceptDeadline': 'Прийміть до {date}.',
  'retryIn': 'Спробуйте через {n} с.',
  'consentTitle': 'Налаштування приватності',
  'acceptAllButton': 'Прийняти все',
  'rejectAllButton': 'Відхилити все',
  'saveChoicesButton': 'Зберегти вибір',
  'requiredLabel': 'Завжди ввімкнено',
  'loginMethodsTitle': 'Способи входу',
  'setPasswordButton': 'Задати пароль',
  'unlinkButton': 'Від’єднати',
  'fallbackNotice': 'Цей документ ще не доступний вашою мовою.',
  'twoFactorTitle': 'Двоетапний вхід',
  'twoFactorChallengeIntro': 'Введіть код із застосунку-автентифікатора або резервний код.',
  'twoFactorCodeLabel': 'Код автентифікатора або резервний код',
  'twoFactorSetupIntro': 'Скануйте QR-код або введіть ключ у застосунку-автентифікаторі, потім введіть код, який він покаже.',
  'twoFactorSecretLabel': 'Ключ налаштування',
  'twoFactorEnableButton': 'Увімкнути',
  'twoFactorDisableButton': 'Вимкнути',
  'twoFactorOnLabel': 'Двоетапний вхід увімкнено',
  'recoveryCodesTitle': 'Резервні коди',
  'recoveryCodesWarning': 'Збережіть ці коди в безпечному місці. Кожен діє один раз і показується лише зараз.',
  'recoveryCodesSavedButton': 'Я зберіг(ла) їх',
  'regenerateCodesButton': 'Нові резервні коди',
  'recoveryCodesLeftLabel': 'Лишилось резервних кодів: {n}',
  'sendReauthCodeButton': 'Надіслати мені код',
  'error.twoFactorRequired': 'Введіть код із застосунку-автентифікатора.',
  'passwordlessTitle': 'Вхід за кодом',
  'signInWithCodeButton': 'Увійти за кодом з пошти',
  'loginCodeSent': 'Якщо ця адреса може увійти, ми надіслали на неї код.',
  'legalFooterAgreement': 'Продовжуючи, ви погоджуєтесь з:',
  'verifyBannerMessage': 'Підтвердіть адресу електронної пошти.',
  'verifyBannerSent': 'Ми надіслали вам новий лист.',
  'error.lastLoginMethod': 'Це ваш єдиний спосіб входу. Спершу задайте пароль.',
  'error.accountSuspended': 'Акаунт призупинено. Зверніться до підтримки.',
  'error.invitationClosed': 'Це запрошення вже недійсне.',
  'error.invitationExpired': 'Строк запрошення минув.',
  'error.alreadyMember': 'Ця людина вже є учасником.',
  'error.forbidden': 'У вас немає доступу до цього.',
  'error.captchaRequired': 'Спершу пройдіть перевірку, що ви не робот.',
  'error.captchaFailed': 'Перевірка не пройдена. Спробуйте ще раз.',
};

const _pl = <String, String>{
  'loginTitle': 'Logowanie',
  'registerTitle': 'Utwórz konto',
  'verifyEmailTitle': 'Potwierdź e-mail',
  'resetPasswordTitle': 'Resetowanie hasła',
  'termsReacceptTitle': 'Zaktualizowaliśmy warunki',
  'securityTitle': 'Bezpieczeństwo',
  'accountTitle': 'Konto',
  'devicesTitle': 'Zalogowane urządzenia',
  'recentLoginsTitle': 'Ostatnie logowania',
  'changeEmailTitle': 'Zmień e-mail',
  'changePasswordTitle': 'Zmień hasło',
  'deleteAccountTitle': 'Usuń konto',
  'lockedTitle': 'Zablokowano',
  'emailLabel': 'E-mail',
  'identifierLabel': 'E-mail lub telefon',
  'newEmailLabel': 'Nowy e-mail',
  'passwordLabel': 'Hasło',
  'currentPasswordLabel': 'Obecne hasło',
  'confirmPasswordLabel': 'Powtórz hasło',
  'newPasswordLabel': 'Nowe hasło',
  'codeLabel': 'Kod z wiadomości',
  'languageLabel': 'Język',
  'biometricLabel': 'Odblokowanie biometrią',
  'loginButton': 'Zaloguj się',
  'registerButton': 'Utwórz konto',
  'verifyButton': 'Potwierdź',
  'resendButton': 'Wyślij ponownie',
  'resendIn': 'Wyślij ponownie za {n} s',
  'sendCodeButton': 'Wyślij kod',
  'saveButton': 'Zapisz',
  'forgotPassword': 'Nie pamiętasz hasła?',
  'acceptButton': 'Akceptuję',
  'declineButton': 'Odrzuć',
  'cancelButton': 'Anuluj',
  'googleButton': 'Kontynuuj z Google',
  'appleButton': 'Kontynuuj z Apple',
  'unlockButton': 'Odblokuj',
  'signOutButton': 'Wyloguj',
  'signOutAllButton': 'Wyloguj wszędzie',
  'signOutOthersButton': 'Wyloguj inne urządzenia',
  'revokeButton': 'Wyloguj',
  'exportButton': 'Pobierz moje dane',
  'deleteButton': 'Usuń moje konto',
  'showPassword': 'Pokaż hasło',
  'hidePassword': 'Ukryj hasło',
  'acceptTermsLabel': 'Akceptuję regulamin i politykę prywatności',
  'orDivider': 'lub',
  'thisDevice': 'To urządzenie',
  'passwordChanged': 'Hasło zostało zmienione',
  'deleteAccountWarning': 'Konto i dane zostaną usunięte na stałe. Nie można tego cofnąć.',
  'loginSucceeded': 'Zalogowano',
  'loginFailed': 'Nieudana próba',
  'error.network': 'Brak połączenia. Spróbuj ponownie.',
  'error.invalidCode': 'Nieprawidłowy kod.',
  'error.expiredCode': 'Kod wygasł.',
  'error.rateLimited': 'Zbyt wiele prób. Spróbuj później.',
  'error.unauthorized': 'Nieprawidłowy e-mail lub hasło.',
  'error.validation': 'Sprawdź zaznaczone pola.',
  'error.notFound': 'Nie znaleziono.',
  'error.conflict': 'Ten adres e-mail jest już zarejestrowany.',
  'error.emailNotVerified': 'Najpierw potwierdź e-mail.',
  'error.termsRequired': 'Zaakceptuj warunki, aby kontynuować.',
  'error.reauthRequired': 'Potwierdź, że to ty, aby kontynuować.',
  'error.passwordBreached': 'To hasło pojawiło się w wycieku danych. Wybierz inne.',
  'error.unknown': 'Coś poszło nie tak.',
  'field.emailInvalid': 'Podaj poprawny adres e-mail.',
  'field.identifierInvalid': 'Podaj poprawny adres e-mail lub numer telefonu.',
  'field.passwordTooShort': 'Hasło jest za krótkie.',
  'field.passwordsMismatch': 'Hasła nie są takie same.',
  'field.termsNotAccepted': 'Zaakceptuj warunki, aby kontynuować.',  'deletionCancelledNotice': 'Konto zostało przywrócone: usunięcie zostało anulowane.',
  'deletionScheduled': 'Konto zostanie usunięte {date}. Zaloguj się przed tą datą, aby anulować.',  'laterButton': 'Później',
  'whatChangedLabel': 'Co się zmieniło',
  'reacceptDeadline': 'Zaakceptuj do {date}.',
  'retryIn': 'Spróbuj ponownie za {n} s.',
  'consentTitle': 'Ustawienia prywatności',
  'acceptAllButton': 'Zaakceptuj wszystko',
  'rejectAllButton': 'Odrzuć wszystko',
  'saveChoicesButton': 'Zapisz wybór',
  'requiredLabel': 'Zawsze włączone',
  'loginMethodsTitle': 'Metody logowania',
  'setPasswordButton': 'Ustaw hasło',
  'unlinkButton': 'Odłącz',
  'fallbackNotice': 'Ten dokument nie jest jeszcze dostępny w twoim języku.',
  'twoFactorTitle': 'Logowanie dwuetapowe',
  'twoFactorChallengeIntro': 'Wpisz kod z aplikacji uwierzytelniającej lub kod zapasowy.',
  'twoFactorCodeLabel': 'Kod z aplikacji lub zapasowy',
  'twoFactorSetupIntro': 'Zeskanuj kod QR lub wpisz klucz w aplikacji uwierzytelniającej, a potem wpisz wyświetlony kod.',
  'twoFactorSecretLabel': 'Klucz konfiguracji',
  'twoFactorEnableButton': 'Włącz',
  'twoFactorDisableButton': 'Wyłącz',
  'twoFactorOnLabel': 'Logowanie dwuetapowe jest włączone',
  'recoveryCodesTitle': 'Kody zapasowe',
  'recoveryCodesWarning': 'Zapisz te kody w bezpiecznym miejscu. Każdy działa raz i są pokazane tylko teraz.',
  'recoveryCodesSavedButton': 'Zapisałem(-am) je',
  'regenerateCodesButton': 'Nowe kody zapasowe',
  'recoveryCodesLeftLabel': 'Pozostało kodów zapasowych: {n}',
  'sendReauthCodeButton': 'Wyślij mi kod',
  'error.twoFactorRequired': 'Wpisz kod z aplikacji uwierzytelniającej.',
  'passwordlessTitle': 'Logowanie kodem',
  'signInWithCodeButton': 'Zaloguj się kodem z e-maila',
  'loginCodeSent': 'Jeśli ten adres może się zalogować, wysłaliśmy na niego kod.',
  'legalFooterAgreement': 'Kontynuując, akceptujesz:',
  'verifyBannerMessage': 'Potwierdź swój adres e-mail.',
  'verifyBannerSent': 'Wysłaliśmy nowy e-mail.',
  'error.lastLoginMethod': 'To twój jedyny sposób logowania. Najpierw ustaw hasło.',
  'error.accountSuspended': 'Konto jest zawieszone. Skontaktuj się z pomocą techniczną.',
  'error.invitationClosed': 'To zaproszenie jest już nieważne.',
  'error.invitationExpired': 'To zaproszenie wygasło.',
  'error.alreadyMember': 'Ta osoba jest już członkiem.',
  'error.forbidden': 'Nie masz do tego dostępu.',
  'error.captchaRequired': 'Najpierw przejdź weryfikację, że nie jesteś robotem.',
  'error.captchaFailed': 'Weryfikacja nie powiodła się. Spróbuj ponownie.',
};

const _de = <String, String>{
  'loginTitle': 'Anmelden',
  'registerTitle': 'Konto erstellen',
  'verifyEmailTitle': 'E-Mail bestätigen',
  'resetPasswordTitle': 'Passwort zurücksetzen',
  'termsReacceptTitle': 'Wir haben die Bedingungen aktualisiert',
  'securityTitle': 'Sicherheit',
  'accountTitle': 'Konto',
  'devicesTitle': 'Angemeldete Geräte',
  'recentLoginsTitle': 'Letzte Anmeldungen',
  'changeEmailTitle': 'E-Mail ändern',
  'changePasswordTitle': 'Passwort ändern',
  'deleteAccountTitle': 'Konto löschen',
  'lockedTitle': 'Gesperrt',
  'emailLabel': 'E-Mail',
  'identifierLabel': 'E-Mail oder Telefon',
  'newEmailLabel': 'Neue E-Mail',
  'passwordLabel': 'Passwort',
  'currentPasswordLabel': 'Aktuelles Passwort',
  'confirmPasswordLabel': 'Passwort wiederholen',
  'newPasswordLabel': 'Neues Passwort',
  'codeLabel': 'Code aus der E-Mail',
  'languageLabel': 'Sprache',
  'biometricLabel': 'Mit Biometrie entsperren',
  'loginButton': 'Anmelden',
  'registerButton': 'Konto erstellen',
  'verifyButton': 'Bestätigen',
  'resendButton': 'Erneut senden',
  'resendIn': 'Erneut senden in {n} s',
  'sendCodeButton': 'Code senden',
  'saveButton': 'Speichern',
  'forgotPassword': 'Passwort vergessen?',
  'acceptButton': 'Akzeptieren',
  'declineButton': 'Ablehnen',
  'cancelButton': 'Abbrechen',
  'googleButton': 'Weiter mit Google',
  'appleButton': 'Weiter mit Apple',
  'unlockButton': 'Entsperren',
  'signOutButton': 'Abmelden',
  'signOutAllButton': 'Überall abmelden',
  'signOutOthersButton': 'Andere Geräte abmelden',
  'revokeButton': 'Abmelden',
  'exportButton': 'Meine Daten herunterladen',
  'deleteButton': 'Mein Konto löschen',
  'showPassword': 'Passwort anzeigen',
  'hidePassword': 'Passwort verbergen',
  'acceptTermsLabel': 'Ich akzeptiere die Bedingungen und die Datenschutzerklärung',
  'orDivider': 'oder',
  'thisDevice': 'Dieses Gerät',
  'passwordChanged': 'Passwort geändert',
  'deleteAccountWarning': 'Konto und Daten werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
  'loginSucceeded': 'Angemeldet',
  'loginFailed': 'Fehlgeschlagener Versuch',
  'error.network': 'Keine Verbindung. Bitte erneut versuchen.',
  'error.invalidCode': 'Der Code ist falsch.',
  'error.expiredCode': 'Der Code ist abgelaufen.',
  'error.rateLimited': 'Zu viele Versuche. Bitte später erneut versuchen.',
  'error.unauthorized': 'E-Mail oder Passwort falsch.',
  'error.validation': 'Bitte die markierten Felder prüfen.',
  'error.notFound': 'Nicht gefunden.',
  'error.conflict': 'Diese E-Mail ist bereits registriert.',
  'error.emailNotVerified': 'Bitte zuerst die E-Mail bestätigen.',
  'error.termsRequired': 'Bitte die Bedingungen akzeptieren, um fortzufahren.',
  'error.reauthRequired': 'Bitte bestätige, dass du es bist, um fortzufahren.',
  'error.passwordBreached': 'Dieses Passwort tauchte in einem Datenleck auf. Bitte ein anderes wählen.',
  'error.unknown': 'Etwas ist schiefgelaufen.',
  'field.emailInvalid': 'Gültige E-Mail eingeben.',
  'field.identifierInvalid': 'Gültige E-Mail oder Telefonnummer eingeben.',
  'field.passwordTooShort': 'Das Passwort ist zu kurz.',
  'field.passwordsMismatch': 'Die Passwörter stimmen nicht überein.',
  'field.termsNotAccepted': 'Bitte die Bedingungen akzeptieren, um fortzufahren.',  'deletionCancelledNotice': 'Dein Konto wurde wiederhergestellt: Die Löschung wurde abgebrochen.',
  'deletionScheduled': 'Dein Konto wird am {date} gelöscht. Melde dich vorher an, um abzubrechen.',  'laterButton': 'Später',
  'whatChangedLabel': 'Was sich geändert hat',
  'reacceptDeadline': 'Bitte bis {date} akzeptieren.',
  'retryIn': 'Versuche es in {n} s erneut.',
  'consentTitle': 'Datenschutz-Einstellungen',
  'acceptAllButton': 'Alle akzeptieren',
  'rejectAllButton': 'Alle ablehnen',
  'saveChoicesButton': 'Auswahl speichern',
  'requiredLabel': 'Immer aktiv',
  'loginMethodsTitle': 'Anmeldemethoden',
  'setPasswordButton': 'Passwort festlegen',
  'unlinkButton': 'Trennen',
  'fallbackNotice': 'Dieses Dokument ist in deiner Sprache noch nicht verfügbar.',
  'twoFactorTitle': 'Anmeldung in zwei Schritten',
  'twoFactorChallengeIntro': 'Gib den Code aus deiner Authenticator-App oder einen Wiederherstellungscode ein.',
  'twoFactorCodeLabel': 'Authenticator- oder Wiederherstellungscode',
  'twoFactorSetupIntro': 'Scanne den QR-Code oder gib den Schlüssel in deiner Authenticator-App ein und tippe dann den angezeigten Code ein.',
  'twoFactorSecretLabel': 'Einrichtungsschlüssel',
  'twoFactorEnableButton': 'Aktivieren',
  'twoFactorDisableButton': 'Deaktivieren',
  'twoFactorOnLabel': 'Anmeldung in zwei Schritten ist aktiv',
  'recoveryCodesTitle': 'Wiederherstellungscodes',
  'recoveryCodesWarning': 'Bewahre diese Codes sicher auf. Jeder gilt nur einmal und wird nur jetzt angezeigt.',
  'recoveryCodesSavedButton': 'Ich habe sie gespeichert',
  'regenerateCodesButton': 'Neue Wiederherstellungscodes',
  'recoveryCodesLeftLabel': 'Verbleibende Wiederherstellungscodes: {n}',
  'sendReauthCodeButton': 'Code senden',
  'error.twoFactorRequired': 'Gib den Code aus deiner Authenticator-App ein.',
  'passwordlessTitle': 'Mit Code anmelden',
  'signInWithCodeButton': 'Mit E-Mail-Code anmelden',
  'loginCodeSent': 'Wenn sich diese Adresse anmelden kann, haben wir ihr einen Code geschickt.',
  'legalFooterAgreement': 'Mit dem Fortfahren stimmst du zu:',
  'verifyBannerMessage': 'Bitte bestätige deine E-Mail-Adresse.',
  'verifyBannerSent': 'Wir haben dir eine neue E-Mail geschickt.',
  'error.lastLoginMethod': 'Das ist deine einzige Anmeldemethode. Lege zuerst ein Passwort fest.',
  'error.accountSuspended': 'Dieses Konto ist gesperrt. Wende dich an den Support.',
  'error.invitationClosed': 'Diese Einladung ist nicht mehr gültig.',
  'error.invitationExpired': 'Diese Einladung ist abgelaufen.',
  'error.alreadyMember': 'Diese Person ist bereits Mitglied.',
  'error.forbidden': 'Du hast darauf keinen Zugriff.',
  'error.captchaRequired': 'Bitte bestätige zuerst, dass du kein Roboter bist.',
  'error.captchaFailed': 'Die Prüfung ist fehlgeschlagen. Versuche es erneut.',
};

const _cs = <String, String>{
  'loginTitle': 'Přihlášení',
  'registerTitle': 'Vytvořit účet',
  'verifyEmailTitle': 'Potvrďte e-mail',
  'resetPasswordTitle': 'Obnovení hesla',
  'termsReacceptTitle': 'Aktualizovali jsme podmínky',
  'securityTitle': 'Zabezpečení',
  'accountTitle': 'Účet',
  'devicesTitle': 'Přihlášená zařízení',
  'recentLoginsTitle': 'Poslední přihlášení',
  'changeEmailTitle': 'Změnit e-mail',
  'changePasswordTitle': 'Změnit heslo',
  'deleteAccountTitle': 'Smazat účet',
  'lockedTitle': 'Zamčeno',
  'emailLabel': 'E-mail',
  'identifierLabel': 'E-mail nebo telefon',
  'newEmailLabel': 'Nový e-mail',
  'passwordLabel': 'Heslo',
  'currentPasswordLabel': 'Současné heslo',
  'confirmPasswordLabel': 'Zopakujte heslo',
  'newPasswordLabel': 'Nové heslo',
  'codeLabel': 'Kód z e-mailu',
  'languageLabel': 'Jazyk',
  'biometricLabel': 'Odemknutí biometrií',
  'loginButton': 'Přihlásit se',
  'registerButton': 'Vytvořit účet',
  'verifyButton': 'Potvrdit',
  'resendButton': 'Poslat znovu',
  'resendIn': 'Poslat znovu za {n} s',
  'sendCodeButton': 'Poslat kód',
  'saveButton': 'Uložit',
  'forgotPassword': 'Zapomněli jste heslo?',
  'acceptButton': 'Přijmout',
  'declineButton': 'Odmítnout',
  'cancelButton': 'Zrušit',
  'googleButton': 'Pokračovat přes Google',
  'appleButton': 'Pokračovat přes Apple',
  'unlockButton': 'Odemknout',
  'signOutButton': 'Odhlásit se',
  'signOutAllButton': 'Odhlásit všude',
  'signOutOthersButton': 'Odhlásit ostatní zařízení',
  'revokeButton': 'Odhlásit',
  'exportButton': 'Stáhnout moje data',
  'deleteButton': 'Smazat můj účet',
  'showPassword': 'Zobrazit heslo',
  'hidePassword': 'Skrýt heslo',
  'acceptTermsLabel': 'Souhlasím s podmínkami a zásadami ochrany osobních údajů',
  'orDivider': 'nebo',
  'thisDevice': 'Toto zařízení',
  'passwordChanged': 'Heslo bylo změněno',
  'deleteAccountWarning': 'Účet a data budou trvale smazány. Nelze to vrátit zpět.',
  'loginSucceeded': 'Přihlášeno',
  'loginFailed': 'Neúspěšný pokus',
  'error.network': 'Bez připojení. Zkuste to znovu.',
  'error.invalidCode': 'Kód není správný.',
  'error.expiredCode': 'Platnost kódu vypršela.',
  'error.rateLimited': 'Příliš mnoho pokusů. Zkuste to později.',
  'error.unauthorized': 'Nesprávný e-mail nebo heslo.',
  'error.validation': 'Zkontrolujte zvýrazněná pole.',
  'error.notFound': 'Nenalezeno.',
  'error.conflict': 'Tento e-mail je již registrován.',
  'error.emailNotVerified': 'Nejprve potvrďte e-mail.',
  'error.termsRequired': 'Pro pokračování přijměte podmínky.',
  'error.reauthRequired': 'Pro pokračování potvrďte, že jste to vy.',
  'error.passwordBreached': 'Toto heslo uniklo při úniku dat. Zvolte jiné.',
  'error.unknown': 'Něco se pokazilo.',
  'field.emailInvalid': 'Zadejte platný e-mail.',
  'field.identifierInvalid': 'Zadejte platný e-mail nebo telefonní číslo.',
  'field.passwordTooShort': 'Heslo je příliš krátké.',
  'field.passwordsMismatch': 'Hesla se neshodují.',
  'field.termsNotAccepted': 'Pro pokračování přijměte podmínky.',  'deletionCancelledNotice': 'Účet byl obnoven: smazání bylo zrušeno.',
  'deletionScheduled': 'Účet bude smazán {date}. Přihlaste se před tímto datem a smazání zrušíte.',  'laterButton': 'Později',
  'whatChangedLabel': 'Co se změnilo',
  'reacceptDeadline': 'Přijměte do {date}.',
  'retryIn': 'Zkuste to znovu za {n} s.',
  'consentTitle': 'Nastavení soukromí',
  'acceptAllButton': 'Přijmout vše',
  'rejectAllButton': 'Odmítnout vše',
  'saveChoicesButton': 'Uložit volbu',
  'requiredLabel': 'Vždy zapnuto',
  'loginMethodsTitle': 'Způsoby přihlášení',
  'setPasswordButton': 'Nastavit heslo',
  'unlinkButton': 'Odpojit',
  'fallbackNotice': 'Tento dokument zatím není ve vašem jazyce.',
  'twoFactorTitle': 'Dvoufázové přihlášení',
  'twoFactorChallengeIntro': 'Zadejte kód z ověřovací aplikace nebo záložní kód.',
  'twoFactorCodeLabel': 'Kód z aplikace nebo záložní kód',
  'twoFactorSetupIntro': 'Naskenujte QR kód nebo zadejte klíč v ověřovací aplikaci a pak opište zobrazený kód.',
  'twoFactorSecretLabel': 'Klíč k nastavení',
  'twoFactorEnableButton': 'Zapnout',
  'twoFactorDisableButton': 'Vypnout',
  'twoFactorOnLabel': 'Dvoufázové přihlášení je zapnuto',
  'recoveryCodesTitle': 'Záložní kódy',
  'recoveryCodesWarning': 'Uložte tyto kódy na bezpečné místo. Každý platí jednou a zobrazují se jen nyní.',
  'recoveryCodesSavedButton': 'Uložil(a) jsem je',
  'regenerateCodesButton': 'Nové záložní kódy',
  'recoveryCodesLeftLabel': 'Zbývá záložních kódů: {n}',
  'sendReauthCodeButton': 'Poslat kód',
  'error.twoFactorRequired': 'Zadejte kód z ověřovací aplikace.',
  'passwordlessTitle': 'Přihlášení kódem',
  'signInWithCodeButton': 'Přihlásit se kódem z e-mailu',
  'loginCodeSent': 'Pokud se tato adresa může přihlásit, poslali jsme na ni kód.',
  'legalFooterAgreement': 'Pokračováním souhlasíte s:',
  'verifyBannerMessage': 'Potvrďte prosím svou e-mailovou adresu.',
  'verifyBannerSent': 'Poslali jsme vám nový e-mail.',
  'error.lastLoginMethod': 'Toto je váš jediný způsob přihlášení. Nejprve nastavte heslo.',
  'error.accountSuspended': 'Tento účet je pozastaven. Kontaktujte podporu.',
  'error.invitationClosed': 'Tato pozvánka už neplatí.',
  'error.invitationExpired': 'Platnost pozvánky vypršela.',
  'error.alreadyMember': 'Tato osoba už je členem.',
  'error.forbidden': 'K tomu nemáte přístup.',
  'error.captchaRequired': 'Nejprve prosím potvrďte, že nejste robot.',
  'error.captchaFailed': 'Ověření se nezdařilo. Zkuste to znovu.',
};

/// Every string key the screens use (the English table is complete by definition, a test keeps the others in step).
final authStringKeys = Set<String>.unmodifiable(_en.keys);

/// Bundled translations by language code.
const authStringTables = <String, Map<String, String>>{
  'en': _en,
  'uk': _uk,
  'pl': _pl,
  'de': _de,
  'cs': _cs,
};
