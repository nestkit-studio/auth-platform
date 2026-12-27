/// Skin-agnostic auth and legal flows. Controllers hold state and logic, the
/// app supplies the UI, the backend adapter and the navigation.
library;

export 'backend/auth_backend.dart';
export 'controllers/account_controller.dart';
export 'controllers/biometric_lock_controller.dart';
export 'controllers/consent_controller.dart';
export 'controllers/flow_controller.dart';
export 'controllers/invitations_controller.dart';
export 'controllers/legal_controller.dart';
export 'controllers/login_controller.dart';
export 'controllers/passwordless_controller.dart';
export 'controllers/register_controller.dart';
export 'controllers/reset_password_controller.dart';
export 'controllers/resend_verification_controller.dart';
export 'controllers/sessions_controller.dart';
export 'controllers/social_sign_in_controller.dart';
export 'controllers/terms_reaccept_controller.dart';
export 'controllers/two_factor_controllers.dart';
export 'controllers/verify_email_controller.dart';
export 'models/account.dart';
export 'navigation/auth_links.dart';
export 'navigation/pending_redirect.dart';
export 'models/auth_platform_exception.dart';
export 'models/consent.dart';
export 'models/invitation.dart';
export 'models/legal.dart';
export 'models/session_info.dart';
export 'models/two_factor.dart';
export 'ui/account_screens.dart';
export 'ui/auth_slots.dart';
export 'ui/auth_strings.dart';
export 'ui/screens.dart';
export 'ui/shell_widgets.dart';
