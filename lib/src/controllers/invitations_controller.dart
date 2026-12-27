import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import '../models/invitation.dart';
import 'flow_controller.dart';

/// Both sides of invitations: the ones you received ([mine]) and the ones sent for a scope ([sent]).
class InvitationsController extends FlowController {
  InvitationsController({required InvitationsBackend backend}) : _backend = backend;

  final InvitationsBackend _backend;

  List<Invitation> _mine = const [];
  List<Invitation> _sent = const [];
  Set<FieldError> _fieldErrors = const {};

  /// Open invitations addressed to the signed-in user.
  List<Invitation> get mine => _mine;

  /// Invitations sent for the scope given to [loadSent].
  List<Invitation> get sent => _sent;
  Set<FieldError> get fieldErrors => _fieldErrors;

  Future<bool> loadMine() => run(() async => _mine = await _backend.listMine());

  Future<bool> loadSent({required String scopeType, required String scopeId}) =>
      run(() async => _sent = await _backend.listForScope(scopeType: scopeType, scopeId: scopeId));

  /// Sends an invitation. Inviting the same address again updates the open one.
  Future<bool> invite({required String scopeType, required String scopeId, required String email, required String role}) {
    _fieldErrors = {if (!AuthValidators.email(email)) FieldError.emailInvalid};
    if (_fieldErrors.isNotEmpty) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() async {
      final created = await _backend.create(scopeType: scopeType, scopeId: scopeId, email: email.trim(), role: role);
      _sent = [created, ..._sent.where((i) => i.id != created.id)];
    });
  }

  Future<bool> cancel(String id) async {
    final ok = await run(() => _backend.cancel(id));
    if (ok) {
      _sent = [..._sent.where((i) => i.id != id)];
      notify();
    }
    return ok;
  }

  Future<bool> accept(String id) async {
    final ok = await run(() => _backend.accept(id));
    if (ok) {
      _mine = [..._mine.where((i) => i.id != id)];
      notify();
    }
    return ok;
  }

  Future<bool> decline(String id) async {
    final ok = await run(() => _backend.decline(id));
    if (ok) {
      _mine = [..._mine.where((i) => i.id != id)];
      notify();
    }
    return ok;
  }
}
