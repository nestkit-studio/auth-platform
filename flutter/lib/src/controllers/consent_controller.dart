import '../backend/auth_backend.dart';
import '../models/consent.dart';
import 'flow_controller.dart';

/// Analytics, ads and marketing consent, separate from accepting the legal documents.
/// Edit choices locally with [toggle], then [save]; or use [acceptAll] / [rejectAll].
class ConsentController extends FlowController {
  ConsentController({required ConsentBackend backend}) : _backend = backend;

  final ConsentBackend _backend;

  List<ConsentState> _states = const [];
  final Map<String, bool> _draft = {};

  List<ConsentState> get states => _states;

  /// Whether the first consent banner still has to be shown.
  bool get needsDecision => _states.any((s) => !s.required && !s.decided);

  bool get hasUnsavedChanges => _draft.isNotEmpty;

  bool isGranted(String category) =>
      _draft[category] ?? _states.where((s) => s.category == category).firstOrNull?.granted ?? false;

  /// Use before starting analytics or ads: only a saved choice counts, not a draft.
  bool isAllowed(String category) => _states.where((s) => s.category == category).firstOrNull?.granted ?? false;

  Future<bool> load() => run(() async {
        _states = await _backend.getConsents();
        _draft.clear();
      });

  void toggle(String category, bool value) {
    final s = _states.where((x) => x.category == category).firstOrNull;
    if (s == null || s.required) return;
    if (s.granted == value && s.decided) {
      _draft.remove(category);
    } else {
      _draft[category] = value;
    }
    notify();
  }

  Future<bool> save() async {
    if (_draft.isEmpty) return true;
    final changes = Map<String, bool>.of(_draft);
    return run(() async {
      _states = await _backend.setConsents(changes);
      _draft.clear();
    });
  }

  Future<bool> acceptAll() => run(() async {
        _states = await _backend.setConsents({for (final s in _states) if (!s.required) s.category: true});
        _draft.clear();
      });

  Future<bool> rejectAll() => run(() async {
        _states = await _backend.withdrawAll();
        _draft.clear();
      });

  /// After signing in: carries the pre-login choice into the account.
  Future<bool> claimAfterSignIn() => run(() async {
        _states = await _backend.claimDeviceChoices();
      });
}
