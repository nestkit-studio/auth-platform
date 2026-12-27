import '../backend/auth_backend.dart';
import '../models/legal.dart';
import 'flow_controller.dart';

/// Lists published documents and loads one for reading.
class LegalController extends FlowController {
  LegalController({required LegalBackend backend}) : _backend = backend;

  final LegalBackend _backend;

  List<LegalDocumentSummary> _documents = const [];
  LegalDocument? _current;

  List<LegalDocumentSummary> get documents => _documents;
  LegalDocument? get current => _current;

  Future<bool> loadList() => run(() async {
        _documents = await _backend.listLegal();
      });

  Future<bool> open(String type, String locale) => run(() async {
        _current = await _backend.getLegalDocument(type, locale);
      });
}
