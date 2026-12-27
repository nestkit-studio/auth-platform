import 'package:flutter/foundation.dart';

import '../models/auth_platform_exception.dart';

enum FlowStatus { idle, loading, success, failure }

/// Shared state for one async flow: status plus the last error code.
abstract class FlowController extends ChangeNotifier {
  FlowStatus _status = FlowStatus.idle;
  AuthErrorCode? _error;
  Duration? _retryAfter;
  Object? _errorData;
  bool _disposed = false;

  FlowStatus get status => _status;
  AuthErrorCode? get error => _error;

  /// Set with `rateLimited` and similar errors: show a countdown or disable the button.
  Duration? get retryAfter => _retryAfter;

  /// Payload of the last error (see `AuthPlatformException.data`).
  Object? get errorData => _errorData;

  /// Set when a sign-in stopped because the account needs a second factor: pass it, with the code, to
  /// `TwoFactorChallengeController`.
  String? get twoFactorChallenge => _error == AuthErrorCode.twoFactorRequired && _errorData is String ? _errorData as String : null;
  bool get isLoading => _status == FlowStatus.loading;

  /// Runs [action], mapping any failure to [AuthErrorCode]. Returns whether it
  /// succeeded. Ignored while another run is in flight.
  @protected
  Future<bool> run(Future<void> Function() action) async {
    if (isLoading) return false;
    _status = FlowStatus.loading;
    _error = null;
    _retryAfter = null;
    _errorData = null;
    notify();
    try {
      await action();
      _status = FlowStatus.success;
      notify();
      return true;
    } on AuthPlatformException catch (e) {
      _retryAfter = e.retryAfter;
      _errorData = e.data;
      _fail(e.code);
    } catch (_) {
      _fail(AuthErrorCode.unknown);
    }
    return false;
  }

  void _fail(AuthErrorCode code) {
    _status = FlowStatus.failure;
    _error = code;
    notify();
  }

  /// For subclasses that reject input before any request is made.
  @protected
  void reject(AuthErrorCode code) => _fail(code);

  @protected
  void resetToIdle() {
    _status = FlowStatus.idle;
    _error = null;
    notify();
  }

  void clearError() {
    if (_error == null) return;
    _error = null;
    _status = FlowStatus.idle;
    notify();
  }

  /// Safe after dispose: an in-flight request may finish once the screen is gone.
  @protected
  void notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
