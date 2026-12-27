import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import 'flow_controller.dart';

class LoginController extends FlowController {
  /// With [allowPhone] the first field takes an email or a phone number; the backend decides which account it is.
  LoginController({
    required CredentialsBackend backend,
    this.allowPhone = false,
  }) : _backend = backend;

  final CredentialsBackend _backend;
  final bool allowPhone;

  Set<FieldError> _fieldErrors = const {};

  Set<FieldError> get fieldErrors => _fieldErrors;

  Future<bool> submit({required String email, required String password}) {
    final errors = <FieldError>{
      if (allowPhone) ...[
        if (!AuthValidators.emailOrPhone(email)) FieldError.identifierInvalid,
      ] else if (!AuthValidators.email(email))
        FieldError.emailInvalid,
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
