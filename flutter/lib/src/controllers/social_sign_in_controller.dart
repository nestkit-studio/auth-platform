import '../backend/auth_backend.dart';
import 'flow_controller.dart';

/// Google and Apple sign-in. A dismissed sheet is not an error: the status
/// goes back to idle and the methods return false.
class SocialSignInController extends FlowController {
  SocialSignInController({
    required SocialBackend backend,
    required SocialCredentialSource source,
  })  : _backend = backend,
        _source = source;

  final SocialBackend _backend;
  final SocialCredentialSource _source;

  /// Pass [acceptedVersions] on the retry after `termsRequired`: a new account needs them.
  Future<bool> signInWithGoogle({Map<String, int>? acceptedVersions}) async {
    var cancelled = false;
    final ok = await run(() async {
      final token = await _source.googleIdToken();
      if (token == null) {
        cancelled = true;
        return;
      }
      await _backend.signInWithGoogle(token, acceptedVersions: acceptedVersions);
    });
    return _settle(ok, cancelled);
  }

  Future<bool> signInWithApple({Map<String, int>? acceptedVersions}) async {
    var cancelled = false;
    final ok = await run(() async {
      final credential = await _source.appleCredential();
      if (credential == null) {
        cancelled = true;
        return;
      }
      await _backend.signInWithApple(credential, acceptedVersions: acceptedVersions);
    });
    return _settle(ok, cancelled);
  }

  bool _settle(bool ok, bool cancelled) {
    if (cancelled) {
      resetToIdle();
      return false;
    }
    return ok;
  }
}
