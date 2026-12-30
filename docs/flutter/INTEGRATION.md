# Connecting auth_platform to a Flutter app

A step-by-step guide. What the package can do: [`FEATURES.md`](FEATURES.md). The backend counterpart and the contract: [`../server/INTEGRATION.md`](../server/INTEGRATION.md), [`../CONTRACT.md`](../CONTRACT.md).

## 0. What you need

- Flutter 3.x, Dart ≥ 3.11.
- A working backend that follows the auth-platform contract (or `contract-server` for development).
- Access to the private repo `nestkit-studio/auth-platform` (a PAT or a deploy key in CI).

## 1. Install

```yaml
dependencies:
  auth_platform:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.20.0 }
```

One package, one import: `import 'package:auth_platform/auth_platform.dart';`. It brings `dio`, `local_auth`, `google_sign_in`, `sign_in_with_apple`, `flutter_secure_storage`
and `crypto` with it; an app that does not use biometrics or social sign-in still links those plugins but they do nothing until called. Platform setup (Face ID key, the
Sign in with Apple capability, Google client ids) is needed only for the features you use.

**Coming from `auth_kit` (0.12 and older) or from `auth_kit_dio` / `auth_kit_platform` (0.10 and older):** in `pubspec.yaml` replace those dependencies by one `auth_platform` (no
`path:` any more), and replace the imports `package:auth_kit/auth_kit.dart`, `package:auth_kit_dio/auth_kit_dio.dart` and `package:auth_kit_platform/auth_kit_platform.dart` by
`package:auth_platform/auth_platform.dart`. The classes `AuthKitConfig`, `AuthKit` and `AuthKitException` are now `AuthPlatformConfig`, `AuthPlatform` and `AuthPlatformException`; behaviour is unchanged. The full list is in [`../MIGRATING.md`](../MIGRATING.md).

## 1a. One config instead of glue code (0.7.0)

If the backend follows the auth-platform contract, you do not need to write a separate layer for it: everything is set in one `AuthPlatformConfig`.

```dart
final auth = AuthPlatformConfig(
  baseUrl: 'https://api.example.com',            // including the API prefix, if there is one
  storage: SecureSessionStorage(),
  device: DeviceInfo(id: await installId(), name: deviceName),
  endpoints: const AuthEndpoints(prefix: '/api/v1', overrides: {'acceptTerms': '/api/v1/me/terms'}),
  headers: {'X-Api-Key': apiKey},                // sent with every request
  configureDio: (dio) => dio.interceptors.add(HmacSigner(secret)),   // whatever the project adds to every request
  stringOverrides: {'loginTitle': 'Welcome back'},
  minPasswordLength: 10,
  loginWithPhone: true,                          // поле входу приймає email або телефон; бекенд сам знаходить акаунт
  oauthScheme: 'myapp',                          // only if there is a browser sign-in
  legalTypes: ['terms', 'privacy', 'eula'],      // what the footer under the login shows
  onSessionExpired: () => router.go('/login'),
  onDeletionCancelled: () => showSnack(...),
).build();

auth.login();  auth.register();  auth.verifyEmailByCode(email);  auth.resendVerification(email);
auth.resetPassword();  auth.social(source);  auth.legal();  auth.termsReaccept();  auth.account();
auth.sessions();  auth.consents();  auth.anonymousConsents();  auth.invitations();
auth.strings('uk');  auth.links.parse(uri);  auth.pendingRedirect;
```

Every method returns a new controller: put it into your state (Provider/Riverpod) as in section 3. `auth.backend` stays available if you need one of the
ports directly. Pass your own `Dio` as `dio:`; then `baseUrl`, `headers` and timeouts are yours. The route names are in `AuthEndpoints.defaults`. The request
and response bodies are fixed by the contract: if a backend differs in shape and not only in path, you need your own `*Backend`.

## 1b. Policy footer, email banner, return after sign-in (0.7.0)

```dart
// Under the sign-in and register forms:
LegalFooter(
  strings: auth.strings(lang),
  links: auth.legalFooterLinks(labels: {'terms': 'Terms', 'privacy': 'Privacy'}, onOpen: (type) => context.push('/legal/$type')),
  extra: const MedicalDisclaimer(),            // your own block if needed
)

// Above the content while the email is not confirmed:
VerifyEmailBanner(controller: auth.resendVerification(profile.email), verified: profile.emailVerified, strings: auth.strings(lang))

// Where to return after sign-in. Keep one instance above the router (replacing the router on sign-in does not erase the value):
auth.pendingRedirect.set(state.uri.toString());   // before going to /login; outside URLs (https://, //host) are ignored
router.go(auth.pendingRedirect.take() ?? '/home'); // after sign-in, exactly once

// Deep links:
switch (auth.links.parse(uri)) {
  EmailTokenLink(kind: EmailTokenKind.verifyEmail, :final token) => open verify screen with LinkVerify(token: token),
  EmailTokenLink(kind: EmailTokenKind.resetPassword, :final token) => ResetPasswordController()..startWithToken(token),
  OAuthCallback(isSuccess: true, :final accessToken, :final refreshToken) => save tokens,
  OAuthCallback(:final error) => show error,
  null => hand over to the router,
}
```

OAuth callback tokens are read only from the fragment (`#access_token=`); we do not accept them from the query, so they stay out of logs.

## 2. The backend client

```dart
final storage = SecureSessionStorage();                       // tokens in Keychain / Keystore
final dio = Dio(BaseOptions(
  baseUrl: 'https://api.example.com',
  connectTimeout: const Duration(seconds: 10),
  receiveTimeout: const Duration(seconds: 20),
));

final backend = DioAuthBackend(
  dio: dio,
  storage: storage,
  device: DeviceInfo(id: await installId(), name: deviceName),   // a stable install id, not a serial number
  onSessionExpired: () => router.go('/login'),                    // the refresh was rejected: the session is cleared
  onDeletionCancelled: () => showSnack(strings.deletionCancelledNotice),
);
```

`DioAuthBackend` implements all the backend ports, so the same object goes into every controller. Do not add your own loggers of request bodies (they hold
passwords). Turn `LogInterceptor` on only without `requestBody`/`requestHeader`.

## 3. Controllers: an adapter for your state

Controllers are plain `ChangeNotifier`s, so one wrapper connects them.

**Provider:**

```dart
ChangeNotifierProvider(create: (_) => LoginController(backend: backend));
```

**Riverpod (2 and 3):**

```dart
final loginProvider = ChangeNotifierProvider.autoDispose((ref) => LoginController(backend: ref.watch(backendProvider)));
final verifyProvider = ChangeNotifierProvider.autoDispose.family<VerifyEmailController, String>(
  (ref, email) => VerifyEmailController(backend: ref.watch(backendProvider), strategy: CodeVerify(email)));
```

Without state management, a `late final` in a `State` and a `dispose()` are enough.

| You need | Controller | Port in `DioAuthBackend` |
|---|---|---|
| Sign-in, registration | `LoginController`, `RegisterController` | `CredentialsBackend` |
| Email confirmation | `VerifyEmailController` | `VerificationBackend` |
| Password reset | `ResetPasswordController` | `PasswordResetBackend` |
| Google/Apple | `SocialSignInController` (+ `PlatformSocialSource`) | `SocialBackend` |
| Policies, re-acceptance | `LegalController`, `TermsReacceptController` | `LegalBackend` |
| Profile, deletion, export | `AccountController` | `AccountBackend` |
| Devices, history, password, sign-out | `SessionsController` | `SessionsBackend` |
| Consent | `ConsentController` | `ConsentBackend` |
| Invitations | `InvitationsController` | `InvitationsBackend` |
| Biometric lock | `BiometricLockController` | (platform) |

## 4. Screens and looks

```dart
LoginScreen(
  controller: login,
  strings: AuthStrings.forLocale(locale.languageCode),      // en/uk/pl/de/cs
  slots: const AuthSlots(),                                  // your own buttons/fields: see below
  onSuccess: () => context.go('/home'),
  onForgotPassword: () => context.push('/reset'),
  onRegister: () => context.push('/register'),
  extras: [SocialButtons(controller: social, onSuccess: ..., onTermsRequired: showTermsThenRetry)],
)
```

**Your own design:** pass `AuthSlots(scaffold:, field:, primaryButton:, secondaryButton:, error:)`. The logic does not change. If your design is very
different, take only the controllers and draw the screens yourself.

**Your own texts.** All strings, including errors, are kept under keys: `error.<AuthErrorCode>` (for example `error.unauthorized`),
`field.<FieldError>` (`field.emailInvalid`) and the property name for the rest (`loginTitle`). Override single ones; the rest stay translated (the fallback
language is English):

```dart
AuthStrings.forLocale('uk', overrides: {
  'error.unauthorized': 'Wrong login or password',
  'loginTitle': 'Welcome back',
});
```

The full list of keys: `authStringKeys`. Or implement `AuthStrings` on top of your own `.arb`.

## 5. Routing

The package knows nothing about the router. Connect it with callbacks:

- `onSuccess` on sign-in → the home screen.
- After registration → `VerifyEmailScreen`.
- `onSessionExpired` → the sign-in screen.
- Show `TermsReacceptScreen` when `TermsReacceptController.needsReaccept` (check after sign-in and at start).
- Protected routes: a `redirect` based on whether `SessionStorage` holds a token.

## 6. "Link" mode and deep links

For verification and reset by link (`?token=`), set up a deep link (for example the `app_links` package or `go_router`), read `token` and create
`VerifyEmailController(strategy: LinkVerify(token: token))`; for password reset `ResetPasswordController()..startWithToken(token)`. `auth.links.parse(uri)`
does the reading (section 1b). The backend must be in `verification: 'link'` mode.

## 7. Social sign-in

```dart
final source = PlatformSocialSource(googleServerClientId: webClientId);        // the Web client id, not the Android one
final social = SocialSignInController(backend: backend, source: source);
```

- **Google:** put the Web client id into `serverClientId`; the backend has the same one in `GOOGLE_AUDIENCES`. Add the SHA-1 of both builds in Firebase
  and Google Cloud.
- **Apple:** the "Sign in with Apple" capability in Xcode, the bundle id in `APPLE_AUDIENCES` on the backend. The nonce is generated automatically. Show the
  button only on iOS/macOS: `SocialButtons(showApple: Platform.isIOS)`.
- **A new account:** the backend answers `termsRequired`. `SocialButtons.onTermsRequired` shows the documents (`LegalScreen`); after consent repeat the
  sign-in: `social.signInWithGoogle(acceptedVersions: versions)`.

## 8. Biometric lock

```dart
final bio = BiometricLockController(
  authenticator: LocalAuthAuthenticator(),
  store: SecureBiometricPreferenceStore(),
  gracePeriod: const Duration(seconds: 30),
);
await bio.init();

// lifecycle:
class _Root extends State with WidgetsBindingObserver {
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) bio.onPaused();
    if (s == AppLifecycleState.resumed) bio.onResumed();
  }
}

MaterialApp(builder: (c, child) => BiometricGate(controller: bio, child: child!));
```

iOS: the `NSFaceIDUsageDescription` key in `Info.plist`. Android: `USE_BIOMETRIC` and `FlutterFragmentActivity`. The lock can be turned on only after a
successful scan, so a user cannot lock themselves out.

## 9. Account deletion and export

```dart
AccountScreen(
  controller: account,
  locales: const ['uk', 'en', 'pl', 'de', 'cs'],
  biometric: bio,
  socialSource: source,                       // needed for accounts without a password
  reauthProvider: SocialProviderKind.google,
  onExport: (data) => shareJson(data),        // save or share it as a file
  onDeleted: (date) {
    if (date != null) showDialog(... strings.deletionScheduledMessage(date) ...);
    signOutAndLeave();
  },
)
```

With a grace period `date` is not `null`: show the date and say that signing in before it cancels the deletion. After a restore, `onDeletionCancelled` fires.

## 9a. Consent, "what changed", sign-in methods (0.6.0)

**Consent by category.** Before sign-in (a banner on first launch) use `AnonymousConsentBackend`:

```dart
final anon = ConsentController(backend: AnonymousConsentBackend(dio: dio, device: device));
ConsentScreen(
  controller: anon,
  categories: const [
    ConsentCategoryInfo(id: 'essential', title: 'Necessary', description: 'Needed to run the app'),
    ConsentCategoryInfo(id: 'analytics', title: 'Analytics'),
    ConsentCategoryInfo(id: 'ads', title: 'Ads'),
  ],
  onDone: () => context.go('/login'),
)
// after sign-in: signedIn = ConsentController(backend: backend); await signedIn.claimAfterSignIn();
// turn SDKs on conditionally: if (consent.isAllowed('analytics')) analytics.enable();
```

`isAllowed` sees only the saved choice, not the draft. The list of categories and which are required is set by the backend (`ConsentService`).

**Re-acceptance.** `TermsReacceptScreen` shows "what changed" and a "Later" button until the deadline passes. Remember "later" for the session
(`onPostponed`) and do not show the screen again until the next launch. When `controller.blocking` is true, do not let the user go on until they accept.

**Sign-in methods.** `AccountScreen` shows "Sign-in methods", lets a Google/Apple account set a password and unlink a provider (the backend will not let an
account be left with no way to sign in: the error `lastLoginMethod`).

**Sign-in lockout.** `FlowController.retryAfter` gives a duration for a countdown; the screens show it themselves.

## 9b. Invitations (0.7.0)

```dart
final inv = auth.invitations();
await inv.loadMine();                                   // what was sent to me: inv.mine
await inv.accept(id);  await inv.decline(id);
await inv.invite(scopeType: 'home', scopeId: homeId, email: email, role: 'member');
await inv.loadSent(scopeType: 'home', scopeId: homeId); // sent ones: inv.sent (has expired)
await inv.cancel(id);
```

There is no screen in the package: every app's invitation list is its own. The errors `invitationClosed`, `invitationExpired`, `alreadyMember`, `forbidden`
and `rateLimited` (the daily limit) have texts in five languages. `Invitation.emailSent == false` is not an error: the invitation is valid and the addressee
sees it in the app.

## 9c. Sign-in with an emailed code (0.11.0)

```dart
PasswordlessScreen(
  controller: auth.passwordless(),
  strings: auth.strings(lang),
  locale: lang,                          // so a new account gets the right language
  acceptedVersions: versions,            // only if the backend creates accounts on first sign-in
  onSuccess: () => context.go('/home'),
)
```

`PasswordlessController` has two steps (email, then code), a resend cooldown, and `signInWithToken` for link mode. The screen answers the same for any address, so
it never reveals whether an account exists. If the backend answers `termsRequired` for a new account, show the documents and call `submitCode` again with the
same code and `acceptedVersions`: the code is not burned by that refusal. Put a "sign in with a code" button (`strings.signInWithCodeButton`) on the sign-in screen.

## 9d. Two-step sign-in (0.11.0)

```dart
// 1. Any sign-in can stop with a challenge. Show the second step with it:
LoginScreen(controller: auth.login(), onTwoFactorRequired: (challenge) => context.push('/2fa', extra: challenge), ...)
SocialButtons(controller: social, onTwoFactorRequired: (challenge) => context.push('/2fa', extra: challenge), ...)
PasswordlessScreen(controller: auth.passwordless(), onTwoFactorRequired: ..., ...)

TwoFactorChallengeScreen(controller: auth.twoFactorChallenge(challenge), strings: s, onSuccess: () => context.go('/home'))

// 2. Turning it on or off (settings):
TwoFactorSetupScreen(
  controller: auth.twoFactorSetup(),
  hasPassword: profile.hasPassword,          // without a password: a Google/Apple proof or an emailed code
  socialSource: source,
  qrBuilder: (context, uri) => QrImageView(data: uri),   // your QR package; the package adds no dependency
)
```

The challenge is a secret for a few minutes: pass it in memory (route extra), never in a URL or a log. After the second step the session is stored exactly as for a normal sign-in.
`AccountScreen` shows an "Authenticator or recovery code" field by itself when the account has 2FA (`AccountController` needs `twoFactor:`: `auth.account()` does that) and sends the code with delete,
export, email change, set password and unlink. An account without a password and without Google/Apple gets a "Send me a code" button and an emailed-code field.
**Breaking for custom backends:** `AccountBackend.deleteAccount`, `exportData`, `requestEmailChange`, `setPassword` and `unlinkProvider` gained optional `emailCode` and `twoFactorCode`
(and `setPassword`'s `social` became optional); implementers must accept them. `DioAuthBackend` already does.

## 9e. Human check (captcha) (0.10.0)

If the backend turns on `botProtection`, give the config a function that shows your captcha widget and returns its token (or `null`):

```dart
AuthPlatformConfig(
  ...,
  captchaToken: (action) => showCaptchaSheet(context, action),   // 'register', 'login', 'forgot', 'resend', 'passwordless'
)
```

The token goes in `X-Captcha-Token` on the protected requests only. If it is missing the controller ends with `AuthErrorCode.captchaRequired`, if it is
refused with `captchaFailed`; both have texts in five languages. The package ships no captcha widget: use the one of your service (Turnstile, hCaptcha,
reCAPTCHA).

## 10. Tests

Controllers are tested without a network through port fakes (`test/fakes.dart` in the repo is an example). For an integration check against a real backend:
start `contract-server` from `server/` and run `flutter test` with `AUTH_E2E_URL` (see the root README): the end-to-end tests in `test/dio` then run too.

## 11. Checklist

- [ ] The `auth_platform` dependency points at the `ref` you tested.
- [ ] `device.id` is stable between launches (stored, not generated each time): the "new device" emails depend on it.
- [ ] No logging of request bodies or authorisation headers.
- [ ] `onSessionExpired` leads to sign-in and clears the app's state.
- [ ] Translations: `AuthStrings.forLocale` or your own, all keys present (a test in the package checks the built-in ones).
- [ ] Google/Apple are set up (client id, SHA-1, capability) and tried on a real device.
- [ ] iOS/Android permissions for biometrics.
- [ ] `TermsReacceptScreen` is shown when `needsReaccept`.

## 12. FAQ

**`version solving failed ... auth_kit_dio` or `auth_kit_platform` after updating.** Those packages no longer exist: remove them from `pubspec.yaml` and import everything from
`package:auth_platform/auth_platform.dart`.

**Right after sign-in everything is a 401.** `baseUrl` has no scheme, or the device clock is far off (the JWT has a 5-second tolerance); also check that
`DioAuthBackend` got the same `Dio` you use afterwards.

**Google returns `null`.** The user closed the sheet (this is not an error), or `serverClientId` is not the Web client id.

**A "new device" email on every sign-in.** `device.id` is generated again on every launch. Store it.

**The new `AuthSlots.field` parameters do not compile.** The field signature was extended (`autofillHints`, `textInputAction`, `showLabel`, `hideLabel`);
update your builder.
