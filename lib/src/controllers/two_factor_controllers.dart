import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import '../models/two_factor.dart';
import 'flow_controller.dart';

/// Second step of a sign-in: the sign-in answered `twoFactorRequired` with a challenge, the user types the code from the
/// authenticator app (or a recovery code) and the backend opens the session.
class TwoFactorChallengeController extends FlowController {
  TwoFactorChallengeController({required TwoFactorBackend backend, required this.challenge}) : _backend = backend;

  final TwoFactorBackend _backend;
  final String challenge;

  /// An authenticator code is 6 digits; a recovery code is 10 letters and digits, often written with a dash.
  Future<bool> submit(String code) {
    final given = code.replaceAll(RegExp(r'[\s-]'), '');
    if (given.length < 6) {
      reject(AuthErrorCode.invalidCode);
      return Future.value(false);
    }
    return run(() => _backend.completeTwoFactor(challenge, given));
  }
}

/// Turning two-step sign-in on and off and the recovery codes. Every change needs proof of identity: a password, a fresh
/// id token ([SocialProof]) or, for an account with neither, an [emailCode] from [requestReauthCode].
class TwoFactorSetupController extends FlowController {
  TwoFactorSetupController({required TwoFactorBackend backend}) : _backend = backend;

  final TwoFactorBackend _backend;

  TwoFactorStatus _tfStatus = const TwoFactorStatus(enabled: false, recoveryCodesLeft: 0);
  TwoFactorSetup? _setup;
  List<String> _recoveryCodes = const [];
  bool _reauthCodeSent = false;

  /// Whether it is on and how many recovery codes are left.
  TwoFactorStatus get twoFactorStatus => _tfStatus;
  bool get enabled => _tfStatus.enabled;

  /// The secret to show while the user adds it to the authenticator app. Null before [begin] and after [enable].
  TwoFactorSetup? get setup => _setup;

  /// Shown once after enabling or regenerating; the app must make the user save them.
  List<String> get recoveryCodes => _recoveryCodes;
  bool get reauthCodeSent => _reauthCodeSent;

  Future<bool> load() => run(() async => _tfStatus = await _backend.getTwoFactorStatus());

  Future<bool> requestReauthCode() => run(() async {
        await _backend.requestReauthCode();
        _reauthCodeSent = true;
      });

  Future<bool> begin({String? password, SocialProof? social, String? emailCode}) => run(() async {
        _setup = await _backend.beginTwoFactorSetup(password: password, social: social, emailCode: emailCode);
      });

  Future<bool> enable(String code) async {
    if (_setup == null) return false;
    final ok = await run(() async {
      _recoveryCodes = await _backend.enableTwoFactor(code.replaceAll(RegExp(r'\s'), ''));
      _tfStatus = await _backend.getTwoFactorStatus();
    });
    if (ok) {
      _setup = null;
      notify();
    }
    return ok;
  }

  Future<bool> disable({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) => run(() async {
        await _backend.disableTwoFactor(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
        _recoveryCodes = const [];
        _tfStatus = const TwoFactorStatus(enabled: false, recoveryCodesLeft: 0);
      });

  Future<bool> regenerateRecoveryCodes({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) => run(() async {
        _recoveryCodes = await _backend.regenerateRecoveryCodes(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode);
        _tfStatus = await _backend.getTwoFactorStatus();
      });

  /// The user confirmed they saved the codes: forget them.
  void recoveryCodesSaved() {
    _recoveryCodes = const [];
    notify();
  }
}
