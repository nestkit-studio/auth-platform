/// Skin-agnostic auth and legal flows for Flutter in one package: headless controllers, ready screens you can skin,
/// a Dio backend for the `auth-core` contract (with [AuthPlatformConfig] to set it all up), and the platform adapters
/// (biometrics, Google/Apple sign-in, secure token storage).
library;

export 'src/core.dart';
export 'src/dio/auth_platform.dart';
export 'src/dio/dio_auth_backend.dart';
export 'src/dio/endpoints.dart';
export 'src/dio/error_mapper.dart';
export 'src/dio/refresh_interceptor.dart';
export 'src/dio/session_storage.dart';
export 'src/platform/biometric.dart';
export 'src/platform/secure_session_storage.dart';
export 'src/platform/social_source.dart';
