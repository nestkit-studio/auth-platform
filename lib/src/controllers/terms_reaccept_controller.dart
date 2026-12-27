import '../backend/auth_backend.dart';
import '../models/legal.dart';
import 'flow_controller.dart';

/// Shown when published documents moved past the version the user accepted.
/// Declining is the app's call (usually sign out); the package only reports it.
class TermsReacceptController extends FlowController {
  TermsReacceptController({
    required LegalBackend backend,
    this.onDeclined,
    this.onPostponed,
  }) : _backend = backend;

  final LegalBackend _backend;
  final void Function()? onDeclined;

  /// The user chose "later" during the grace period. Remember it for this session only.
  final void Function()? onPostponed;

  LegalStatus _legalStatus = const LegalStatus();

  LegalStatus get legalStatus => _legalStatus;
  List<LegalDocumentSummary> get pending => _legalStatus.pending;
  bool get needsReaccept => _legalStatus.needsReaccept;

  /// A document is past its deadline: no "later" button, the app waits for the answer.
  bool get blocking => _legalStatus.blocking;
  bool get canPostpone => needsReaccept && !blocking;

  /// The nearest deadline among the pending documents.
  DateTime? get requiredBy {
    final dates = [for (final p in pending) ?p.requiredBy]..sort();
    return dates.isEmpty ? null : dates.first;
  }

  Future<bool> load() => run(() async {
        _legalStatus = await _backend.getLegalStatus();
      });

  Future<bool> accept() {
    final versions = {for (final d in pending) d.type: d.version};
    return run(() async {
      await _backend.acceptTerms(versions);
      _legalStatus = const LegalStatus();
    });
  }

  void decline() => onDeclined?.call();

  /// Only allowed while [canPostpone]; returns whether it was.
  bool postpone() {
    if (!canPostpone) return false;
    onPostponed?.call();
    return true;
  }
}
