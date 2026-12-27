import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import 'flow_controller.dart';

enum PasswordlessStep { email, code }

/// Sign-in without a password: email → code from the mail. In link mode call [signInWithToken] when the link opens.
/// For a backend that creates accounts on first sign-in (`passwordless.signUp`), pass the accepted document versions.
class PasswordlessController extends FlowController {
  PasswordlessController({
    required PasswordlessBackend backend,
    this.resendCooldown = const Duration(seconds: 60),
    DateTime Function() now = DateTime.now,
  })  : _backend = backend,
        _now = now;

  final PasswordlessBackend _backend;
  final Duration resendCooldown;
  final DateTime Function() _now;

  PasswordlessStep _step = PasswordlessStep.email;
  String? _email;
  DateTime? _resendAt;
  Set<FieldError> _fieldErrors = const {};

  PasswordlessStep get step => _step;
  String? get email => _email;
  Set<FieldError> get fieldErrors => _fieldErrors;

  bool get canResend {
    final at = _resendAt;
    return at == null || !_now().isBefore(at);
  }

  Duration get resendRemaining {
    final at = _resendAt;
    if (at == null) return Duration.zero;
    final left = at.difference(_now());
    return left.isNegative ? Duration.zero : left;
  }

  /// Sends the code. Moves on to the code step even for an address without an account: the screen must not reveal it.
  Future<bool> requestCode(String email, {String? locale}) async {
    final address = email.trim();
    _fieldErrors = {if (!AuthValidators.email(address)) FieldError.emailInvalid};
    if (_fieldErrors.isNotEmpty) {
      reject(AuthErrorCode.validation);
      return false;
    }
    final ok = await run(() => _backend.requestLoginCode(address, locale: locale));
    if (ok) {
      _email = address;
      _step = PasswordlessStep.code;
      _resendAt = _now().add(resendCooldown);
      notify();
    }
    return ok;
  }

  Future<bool> resend({String? locale}) {
    final address = _email;
    if (address == null || !canResend) return Future.value(false);
    return requestCode(address, locale: locale);
  }

  Future<bool> submitCode(String code, {Map<String, int>? acceptedVersions, String? locale}) {
    final address = _email;
    if (address == null) return Future.value(false);
    return run(() => _backend.loginWithCode(address, code.trim(), acceptedVersions: acceptedVersions, locale: locale));
  }

  Future<bool> signInWithToken(String token, {Map<String, int>? acceptedVersions, String? locale}) =>
      run(() => _backend.loginWithToken(token, acceptedVersions: acceptedVersions, locale: locale));

  /// Back to the email step to correct the address.
  void back() {
    _step = PasswordlessStep.email;
    resetToIdle();
  }
}
