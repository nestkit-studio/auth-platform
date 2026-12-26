import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_kit_exception.dart';
import 'flow_controller.dart';

class LoginController extends FlowController {
  LoginController({required CredentialsBackend backend}) : _backend = backend;

  final CredentialsBackend _backend;

  Set<FieldError> _fieldErrors = const {};

  Set<FieldError> get fieldErrors => _fieldErrors;

  Future<bool> submit({required String email, required String password}) {
    final errors = <FieldError>{
      if (!AuthValidators.email(email)) FieldError.emailInvalid,
      if (password.isEmpty) FieldError.passwordTooShort,
    };
    _fieldErrors = errors;
    if (errors.isNotEmpty) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(() => _backend.login(email.trim(), password));
  }
}
