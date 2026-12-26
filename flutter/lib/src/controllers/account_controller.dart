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

  Future<bool> requestEmailChange(String email, {String? password}) {
    if (!AuthValidators.email(email)) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() => _backend.requestEmailChange(email: email.trim(), password: password));
  }

  Future<bool> confirmEmailChange(String email, String code) => run(() async {
        await _backend.confirmEmailChange(email: email.trim(), code: code);
        _profile = await _backend.getProfile();
      });

  /// [password] is required when `profile.hasPassword` is true.
  Future<bool> delete({String? password}) async {
    final ok = await run(() => _backend.deleteAccount(password: password));
    if (ok) {
      _deleted = true;
      _profile = null;
      notify();
    }
    return ok;
  }
}
