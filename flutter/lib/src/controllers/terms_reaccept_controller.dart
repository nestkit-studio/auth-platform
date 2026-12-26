import '../backend/auth_backend.dart';
import '../models/legal.dart';
import 'flow_controller.dart';

/// Shown when published documents moved past the version the user accepted.
/// Declining is the app's call (usually sign out); the kit only reports it.
class TermsReacceptController extends FlowController {
  TermsReacceptController({
    required LegalBackend backend,
    this.onDeclined,
  }) : _backend = backend;

  final LegalBackend _backend;
  final void Function()? onDeclined;

  LegalStatus _legalStatus = const LegalStatus();

  LegalStatus get legalStatus => _legalStatus;
  List<LegalDocumentSummary> get pending => _legalStatus.pending;
  bool get needsReaccept => _legalStatus.needsReaccept;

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
}
