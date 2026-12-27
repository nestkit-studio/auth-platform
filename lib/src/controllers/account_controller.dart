import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/consent.dart';
import '../models/two_factor.dart';
import '../models/auth_platform_exception.dart';
import 'flow_controller.dart';

/// Profile, data export and account deletion.
class AccountController extends FlowController {
  /// Pass [twoFactor] (the same `DioAuthBackend` implements it) so the screen knows whether a second-factor code is needed
  /// for deleting, exporting and changing the email.
  AccountController({required AccountBackend backend, TwoFactorBackend? twoFactor})
      : _backend = backend,
        _twoFactor = twoFactor;

  final AccountBackend _backend;
  final TwoFactorBackend? _twoFactor;
  TwoFactorStatus? _twoFactorStatus;

  AccountProfile? _profile;
  LoginMethods? _methods;
  Map<String, dynamic>? _exported;
  bool _deleted = false;
  DateTime? _scheduledDeletion;

  AccountProfile? get profile => _profile;

  /// An account with no password and no Google/Apple proves itself with a code emailed by [requestReauthCode].
  bool get canEmailReauth => _twoFactor != null;

  Future<bool> requestReauthCode() => run(() async => _twoFactor!.requestReauthCode());

  /// Whether sensitive actions must carry a `twoFactorCode`. Known after [load].
  bool get needsTwoFactorCode => _twoFactorStatus?.enabled ?? false;
  LoginMethods? get loginMethods => _methods;

  /// The last export. The app decides where to save or share it.
  Map<String, dynamic>? get exported => _exported;

  /// True after the account is gone or scheduled for deletion; the app should sign out and leave.
  bool get deleted => _deleted;

  /// When the account will be erased if the user does not sign in again. Null: erased at once.
  DateTime? get scheduledDeletion => _scheduledDeletion;

  /// Profile and sign-in methods together: one request at a time keeps `run` from dropping the second.
  Future<bool> load() => run(() async {
        _profile = await _backend.getProfile();
        _methods = await _backend.getLoginMethods();
        _twoFactorStatus = await _twoFactor?.getTwoFactorStatus();
      });

  Future<bool> export({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => run(() async {
        _exported = await _backend.exportData(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
      });

  Future<bool> loadLoginMethods() => run(() async {
        _methods = await _backend.getLoginMethods();
      });

  /// Set a password on a Google/Apple-only account. [minLength] guards the field before the request.
  Future<bool> setPassword(String newPassword, SocialProof? social, {int minLength = 8, String? emailCode, String? twoFactorCode}) async {
    if (!AuthValidators.password(newPassword, minLength: minLength)) {
      reject(AuthErrorCode.validation);
      return false;
    }
    final ok = await run(() async {
      await _backend.setPassword(newPassword: newPassword, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
      _profile = await _backend.getProfile();
      _methods = await _backend.getLoginMethods();
    });
    return ok;
  }

  Future<bool> unlinkProvider(String provider, {String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => run(() async {
        await _backend.unlinkProvider(provider, password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
        _methods = await _backend.getLoginMethods();
      });

  Future<bool> setLocale(String locale) => run(() async {
        _profile = await _backend.updateLocale(locale);
      });

  Future<bool> requestEmailChange(String email, {String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) {
    if (!AuthValidators.email(email)) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() => _backend.requestEmailChange(email: email.trim(), password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode));
  }

  Future<bool> confirmEmailChange(String email, String code) => run(() async {
        await _backend.confirmEmailChange(email: email.trim(), code: code);
        _profile = await _backend.getProfile();
      });

  /// `profile.hasPassword` decides: send [password], or for a Google/Apple-only
  /// account a fresh [social] proof from `SocialCredentialSource`.
  Future<bool> delete({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    final ok = await run(() async {
      _scheduledDeletion = await _backend.deleteAccount(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
    });
    if (ok) {
      _deleted = true;
      _profile = null;
      notify();
    }
    return ok;
  }
}

