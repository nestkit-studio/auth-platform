import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import '../models/session_info.dart';
import 'flow_controller.dart';

/// Security screen: devices, sign-in history, password change, sign out.
class SessionsController extends FlowController {
  SessionsController({required SessionsBackend backend, this.minPasswordLength = 8})
      : _backend = backend;

  final SessionsBackend _backend;
  final int minPasswordLength;

  List<SessionInfo> _sessions = const [];
  List<LoginRecord> _logins = const [];
  bool _signedOut = false;
  Set<FieldError> _fieldErrors = const {};

  List<SessionInfo> get sessions => _sessions;
  List<LoginRecord> get logins => _logins;
  Set<FieldError> get fieldErrors => _fieldErrors;

  /// True after the current device signed out; the app clears its state and leaves.
  bool get signedOut => _signedOut;

  Future<bool> load() => run(() async {
        _sessions = await _backend.listSessions();
        _logins = await _backend.recentLogins();
      });

  /// The current device is refused here: use [logout] for it.
  Future<bool> revoke(String familyId) async {
    final target = _sessions.where((s) => s.familyId == familyId).firstOrNull;
    if (target != null && target.current) return false;
    final ok = await run(() => _backend.revokeSession(familyId));
    if (ok) {
      _sessions = [..._sessions.where((s) => s.familyId != familyId)];
      notify();
    }
    return ok;
  }

  Future<bool> revokeOthers() async {
    final ok = await run(_backend.revokeOtherSessions);
    if (ok) {
      _sessions = [..._sessions.where((s) => s.current)];
      notify();
    }
    return ok;
  }

  Future<bool> logout() => _end(_backend.logout);

  Future<bool> logoutAll() => _end(_backend.logoutAll);

  Future<bool> changePassword({required String current, required String next}) {
    _fieldErrors = {
      if (current.isEmpty) FieldError.passwordTooShort,
      if (!AuthValidators.password(next, minLength: minPasswordLength))
        FieldError.passwordTooShort,
    };
    if (_fieldErrors.isNotEmpty) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() => _backend.changePassword(current: current, next: next));
  }

  Future<bool> _end(Future<void> Function() action) async {
    final ok = await run(action);
    if (ok) {
      _signedOut = true;
      _sessions = const [];
      notify();
    }
    return ok;
  }
}
