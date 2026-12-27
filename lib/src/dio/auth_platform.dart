import '../core.dart';
import 'package:dio/dio.dart';

import 'dio_auth_backend.dart';
import 'endpoints.dart';
import 'session_storage.dart';

/// Everything an app decides about the package, in one place. Build it once at startup and call [build];
/// no per-project glue code is needed as long as the backend follows auth-core's contract.
class AuthPlatformConfig {
  const AuthPlatformConfig({
    required this.baseUrl,
    required this.storage,
    this.device,
    this.endpoints = const AuthEndpoints(),
    this.headers = const {},
    this.configureDio,
    this.dio,
    this.connectTimeout = const Duration(seconds: 10),
    this.receiveTimeout = const Duration(seconds: 20),
    this.stringOverrides = const {},
    this.minPasswordLength = 8,
    this.requireTermsOnRegister = true,
    this.loginWithPhone = false,
    this.verifyResendCooldown = const Duration(seconds: 60),
    this.oauthScheme,
    this.verifyPaths = const ['/verify-email'],
    this.resetPaths = const ['/reset-password'],
    this.legalTypes = const ['terms', 'privacy'],
    this.onSessionExpired,
    this.onDeletionCancelled,
    this.captchaToken,
  });

  /// Backend root, including the API prefix if routes live under one.
  final String baseUrl;

  /// Where tokens live: `SecureSessionStorage()` in production, `MemorySessionStorage()` in tests.
  final SessionStorage storage;

  /// Stable per-install id. It drives "new device" emails, so persist it.
  final DeviceInfo? device;

  /// Route paths when they differ from auth-core's.
  final AuthEndpoints endpoints;

  /// Sent with every request: `{'X-Api-Key': key}`.
  final Map<String, String> headers;

  /// A hook for what the project adds to every request, such as a signing interceptor.
  final void Function(Dio dio)? configureDio;

  /// Reuse the app's own client instead of creating one. Base URL, headers and timeouts are then yours.
  final Dio? dio;
  final Duration connectTimeout;
  final Duration receiveTimeout;

  /// Replacements for single UI strings by key (see `authStringKeys`).
  final Map<String, String> stringOverrides;

  final int minPasswordLength;
  final bool requireTermsOnRegister;

  /// Let the login field take a phone number as well as an email. The backend must resolve the phone itself,
  /// the contract only knows `email`.
  final bool loginWithPhone;
  final Duration verifyResendCooldown;

  /// The custom URL scheme for browser sign-in callbacks. Null turns them off.
  final String? oauthScheme;
  final List<String> verifyPaths;
  final List<String> resetPaths;

  /// Documents the footer under login and register links to, in order.
  final List<String> legalTypes;

  final void Function()? onSessionExpired;
  final void Function()? onDeletionCancelled;

  /// Shows the app's captcha widget and returns its token for an action, or null. See `DioAuthBackend.captchaToken`.
  final Future<String?> Function(String action)? captchaToken;

  AuthPlatform build() {
    final client = dio ??
        Dio(BaseOptions(
          baseUrl: baseUrl,
          headers: headers,
          connectTimeout: connectTimeout,
          receiveTimeout: receiveTimeout,
        ));
    configureDio?.call(client);
    final backend = DioAuthBackend(
      dio: client,
      storage: storage,
      device: device,
      endpoints: endpoints,
      onSessionExpired: onSessionExpired,
      onDeletionCancelled: onDeletionCancelled,
      captchaToken: captchaToken,
    );
    return AuthPlatform._(this, client, backend);
  }
}

/// The ready platform object: one backend and factories for every controller, wired from the [AuthPlatformConfig].
/// Put the controllers into your state management; each factory returns a new instance.
class AuthPlatform {
  AuthPlatform._(this.config, this.dio, this.backend)
      : links = AuthLinkParser(
          oauthScheme: config.oauthScheme,
          verifyPaths: config.verifyPaths,
          resetPaths: config.resetPaths,
        );

  final AuthPlatformConfig config;
  final Dio dio;
  final DioAuthBackend backend;

  /// Reads incoming deep links.
  final AuthLinkParser links;

  /// Where to go after sign-in. Shared by the whole app.
  final PendingRedirect pendingRedirect = PendingRedirect();

  AuthStrings strings(String languageCode) => AuthStrings.forLocale(languageCode, overrides: config.stringOverrides);

  /// Signed in or not, there is a session in [AuthPlatformConfig.storage].
  Future<bool> get hasSession async => (await config.storage.read()) != null;

  LoginController login() => LoginController(backend: backend, allowPhone: config.loginWithPhone);

  RegisterController register() => RegisterController(
        backend: backend,
        minPasswordLength: config.minPasswordLength,
        requireTerms: config.requireTermsOnRegister,
      );

  VerifyEmailController verifyEmailByCode(String email) => VerifyEmailController(
        backend: backend,
        strategy: CodeVerify(email),
        resendCooldown: config.verifyResendCooldown,
      );

  VerifyEmailController verifyEmailByLink(String? token) =>
      VerifyEmailController(backend: backend, strategy: LinkVerify(token: token));

  ResendVerificationController resendVerification(String email) =>
      ResendVerificationController(backend: backend, email: email, cooldown: config.verifyResendCooldown);

  ResetPasswordController resetPassword() => ResetPasswordController(backend: backend);

  SocialSignInController social(SocialCredentialSource source) => SocialSignInController(backend: backend, source: source);

  LegalController legal() => LegalController(backend: backend);

  TermsReacceptController termsReaccept({void Function()? onDeclined, void Function()? onPostponed}) =>
      TermsReacceptController(backend: backend, onDeclined: onDeclined, onPostponed: onPostponed);

  AccountController account() => AccountController(backend: backend, twoFactor: backend);

  /// Second step of a sign-in that answered `twoFactorRequired`: pass the challenge from the sign-in controller.
  TwoFactorChallengeController twoFactorChallenge(String challenge) => TwoFactorChallengeController(backend: backend, challenge: challenge);

  TwoFactorSetupController twoFactorSetup() => TwoFactorSetupController(backend: backend);

  SessionsController sessions() => SessionsController(backend: backend, minPasswordLength: config.minPasswordLength);

  PasswordlessController passwordless() => PasswordlessController(backend: backend, resendCooldown: config.verifyResendCooldown);

  InvitationsController invitations() => InvitationsController(backend: backend);

  /// Signed-in consent choices.
  ConsentController consents() => ConsentController(backend: backend);

  /// Consent choices before sign-in (the first-launch banner). Carry them over with `claimAfterSignIn`.
  ConsentController anonymousConsents() {
    final device = config.device ?? (throw StateError('AuthPlatformConfig.device is required for anonymous consents'));
    return ConsentController(backend: AnonymousConsentBackend(dio: dio, device: device, endpoints: config.endpoints));
  }

  /// Footer links for a login screen: labels by document type, tap opens that document.
  List<LegalFooterLink> legalFooterLinks({required Map<String, String> labels, required void Function(String type) onOpen}) => [
        for (final type in config.legalTypes)
          if (labels[type] != null) LegalFooterLink(label: labels[type]!, onTap: () => onOpen(type)),
      ];
}
