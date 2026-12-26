import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_kit_exception.dart';
import 'flow_controller.dart';

/// Profile, data export and account deletion.
class AccountController extends FlowController {
  AccountController({required AccountBackend backend}) : _backend = backend;

  final AccountBackend _backend;

  AccountProfile? _profile;
  Map<String, dynamic>? _exported;
  bool _deleted = false;

  AccountProfile? get profile => _profile;

  /// The last export. The app decides where to save or share it.
  Map<String, dynamic>? get exported => _exported;

  /// True after the account is gone; the app should sign out and leave.
  bool get deleted => _deleted;

  Future<bool> load() => run(() async {
        _profile = await _backend.getProfile();
      });

  Future<bool> export() => run(() async {
        _exported = await _backend.exportData();
      });

  Future<bool> setLocale(String locale) => run(() async {
        _profile = await _backend.updateLocale(locale);
      });

  Future<bool> requestEmailChange(String email, {String? password, SocialProof? social}) {
    if (!AuthValidators.email(email)) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() => _backend.requestEmailChange(email: email.trim(), password: password, social: social));
  }

  Future<bool> confirmEmailChange(String email, String code) => run(() async {
        await _backend.confirmEmailChange(email: email.trim(), code: code);
        _profile = await _backend.getProfile();
      });

  /// `profile.hasPassword` decides: send [password], or for a Google/Apple-only
  /// account a fresh [social] proof from `SocialCredentialSource`.
  Future<bool> delete({String? password, SocialProof? social}) async {
    final ok = await run(() => _backend.deleteAccount(password: password, social: social));
    if (ok) {
      _deleted = true;
      _profile = null;
      notify();
    }
    return ok;
  }
}
