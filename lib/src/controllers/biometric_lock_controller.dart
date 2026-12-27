import '../backend/auth_backend.dart';
import '../models/auth_platform_exception.dart';
import 'flow_controller.dart';

/// App lock behind the platform biometrics. The app forwards lifecycle events:
/// [onPaused] when it goes to the background, [onResumed] when it returns.
class BiometricLockController extends FlowController {
  BiometricLockController({
    required BiometricAuthenticator authenticator,
    required BiometricPreferenceStore store,
    this.gracePeriod = const Duration(seconds: 30),
    DateTime Function() now = DateTime.now,
  })  : _auth = authenticator,
        _store = store,
        _now = now;

  final BiometricAuthenticator _auth;
  final BiometricPreferenceStore _store;
  final Duration gracePeriod;
  final DateTime Function() _now;

  bool _available = false;
  bool _enabled = false;
  bool _locked = false;
  DateTime? _pausedAt;

  bool get available => _available;
  bool get enabled => _enabled;
  bool get locked => _locked;

  /// Call once at start. Cold start with the lock on begins locked.
  Future<void> init() async {
    _available = await _auth.isAvailable();
    _enabled = _available && await _store.isEnabled();
    _locked = _enabled;
    notify();
  }

  /// Turning it on requires one successful scan, so a user cannot lock
  /// themselves out with a sensor that does not work.
  Future<bool> enable(String reason) async {
    if (!_available) {
      reject(AuthErrorCode.unknown);
      return false;
    }
    final ok = await run(() async {
      if (!await _auth.authenticate(reason)) {
        throw const AuthPlatformException(AuthErrorCode.unauthorized);
      }
      await _store.setEnabled(true);
    });
    if (ok) {
      _enabled = true;
      notify();
    }
    return ok;
  }

  Future<void> disable() async {
    await _store.setEnabled(false);
    _enabled = false;
    _locked = false;
    notify();
  }

  Future<bool> unlock(String reason) async {
    if (!_locked) return true;
    final ok = await run(() async {
      if (!await _auth.authenticate(reason)) {
        throw const AuthPlatformException(AuthErrorCode.unauthorized);
      }
    });
    if (ok) {
      _locked = false;
      notify();
    }
    return ok;
  }

  void onPaused() => _pausedAt = _now();

  void onResumed() {
    final at = _pausedAt;
    _pausedAt = null;
    if (!_enabled || at == null || _locked) return;
    if (_now().difference(at) >= gracePeriod) {
      _locked = true;
      notify();
    }
  }
}
