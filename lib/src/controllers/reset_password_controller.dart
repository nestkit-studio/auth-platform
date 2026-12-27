import '../backend/auth_backend.dart';
import 'flow_controller.dart';

enum ResetStep { requestEmail, enterCode, newPassword, done }

/// Forgot-password flow: email → code → new password.
/// In link mode, call [startWithToken] when the deep link opens.
class ResetPasswordController extends FlowController {
  ResetPasswordController({required PasswordResetBackend backend})
      : _backend = backend;

  final PasswordResetBackend _backend;

  ResetStep _step = ResetStep.requestEmail;
  String? _email;
  String? _resetToken;

  ResetStep get step => _step;
  String? get email => _email;

  Future<bool> requestReset(String email) async {
    final ok = await run(() => _backend.forgotPassword(email));
    if (ok) {
      _email = email;
      _step = ResetStep.enterCode;
      notify();
    }
    return ok;
  }

  Future<bool> submitCode(String code) async {
    final email = _email;
    if (email == null) return false;
    final ok = await run(() async {
      _resetToken = await _backend.verifyResetCode(email, code);
    });
    if (ok) {
      _step = ResetStep.newPassword;
      notify();
    }
    return ok;
  }

  void startWithToken(String resetToken) {
    _resetToken = resetToken;
    _step = ResetStep.newPassword;
    notify();
  }

  Future<bool> setNewPassword(String newPassword) async {
    final token = _resetToken;
    if (token == null) return false;
    final ok = await run(
      () => _backend.resetPassword(resetToken: token, newPassword: newPassword),
    );
    if (ok) {
      _resetToken = null;
      _step = ResetStep.done;
      notify();
    }
    return ok;
  }
}
