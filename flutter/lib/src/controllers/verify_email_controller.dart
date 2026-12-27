import '../backend/auth_backend.dart';
import 'flow_controller.dart';

/// How the email is confirmed. Projects differ: a typed code or an emailed link.
sealed class VerifyStrategy {
  const VerifyStrategy();
}

class CodeVerify extends VerifyStrategy {
  const CodeVerify(this.email);
  final String email;
}

class LinkVerify extends VerifyStrategy {
  const LinkVerify({this.token});

  /// Token from the deep link; null until the link is opened.
  final String? token;
}

class VerifyEmailController extends FlowController {
  VerifyEmailController({
    required VerificationBackend backend,
    required this.strategy,
    this.resendCooldown = const Duration(seconds: 60),
    DateTime Function() now = DateTime.now,
  })  : _backend = backend,
        _now = now;

  final VerificationBackend _backend;
  final VerifyStrategy strategy;
  final Duration resendCooldown;
  final DateTime Function() _now;

  DateTime? _resendAvailableAt;

  /// The UI ticks and calls this; the controller owns no timers.
  bool get canResend {
    final at = _resendAvailableAt;
    return at == null || !_now().isBefore(at);
  }

  Duration get resendRemaining {
    final at = _resendAvailableAt;
    if (at == null) return Duration.zero;
    final left = at.difference(_now());
    return left.isNegative ? Duration.zero : left;
  }

  /// Code mode takes [code]; link mode uses the token it was created with.
  Future<bool> submit([String? code]) {
    return run(() {
      return switch (strategy) {
        CodeVerify(:final email) => _backend.verifyEmailWithCode(
            email,
            code ?? (throw ArgumentError('code is required in code mode')),
          ),
        LinkVerify(:final token) => _backend.verifyEmailWithToken(
            token ?? (throw ArgumentError('token is required in link mode')),
          ),
      };
    });
  }

  Future<bool> resend() async {
    final s = strategy;
    if (s is! CodeVerify || !canResend) return false;
    final ok = await run(() => _backend.resendVerification(s.email));
    if (ok) _resendAvailableAt = _now().add(resendCooldown);
    return ok;
  }
}
