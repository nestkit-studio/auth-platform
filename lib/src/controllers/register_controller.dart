import '../backend/auth_backend.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import 'flow_controller.dart';

class RegisterController extends FlowController {
  RegisterController({
    required CredentialsBackend backend,
    this.minPasswordLength = 8,
    this.requireTerms = true,
  }) : _backend = backend;

  final CredentialsBackend _backend;
  final int minPasswordLength;
  final bool requireTerms;

  Set<FieldError> _fieldErrors = const {};

  Set<FieldError> get fieldErrors => _fieldErrors;

  /// [confirmPassword] is checked only when given. [acceptedVersions] is sent
  /// with the request so the backend can log the consent.
  Future<bool> submit({
    required String email,
    required String password,
    String? confirmPassword,
    bool termsAccepted = false,
    String? locale,
    Map<String, int>? acceptedVersions,
  }) {
    final errors = <FieldError>{
      if (!AuthValidators.email(email)) FieldError.emailInvalid,
      if (!AuthValidators.password(password, minLength: minPasswordLength))
        FieldError.passwordTooShort,
      if (confirmPassword != null && confirmPassword != password)
        FieldError.passwordsMismatch,
      if (requireTerms && !termsAccepted) FieldError.termsNotAccepted,
    };
    _fieldErrors = errors;
    if (errors.isNotEmpty) {
      reject(AuthErrorCode.validation);
      return Future.value(false);
    }
    return run(
      () => _backend.register(
        email: email.trim(),
        password: password,
        locale: locale,
        acceptedVersions: acceptedVersions,
      ),
    );
  }
}
