import '../backend/auth_backend.dart';
import 'flow_controller.dart';

/// Behind the "confirm your email" banner: resends the message with a cooldown.
/// The banner itself decides when to show, from the profile's `emailVerified`.
class ResendVerificationController extends FlowController {
  ResendVerificationController({
    required VerificationBackend backend,
    required this.email,
    this.cooldown = const Duration(seconds: 60),
    DateTime Function() now = DateTime.now,
  })  : _backend = backend,
        _now = now;

  final VerificationBackend _backend;
  final String email;
  final Duration cooldown;
  final DateTime Function() _now;

  DateTime? _availableAt;
  bool _sent = false;

  /// A message went out in this session.
  bool get sent => _sent;

  bool get canResend {
    final at = _availableAt;
    return at == null || !_now().isBefore(at);
  }

  Future<bool> resend() async {
    if (!canResend) return false;
    final ok = await run(() => _backend.resendVerification(email));
    if (ok) {
      _sent = true;
      _availableAt = _now().add(cooldown);
      notify();
    }
    return ok;
  }
}
