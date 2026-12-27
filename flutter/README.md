# auth_kit

A Flutter package with shared auth and legal flows for our apps. Controllers hold the state and logic; the app brings the UI, navigation, texts and HTTP client.

Backend counterpart: `../server` (NestJS, package `auth-core`).

> Step by step: [`docs/INTEGRATION.md`](docs/INTEGRATION.md). Full reference of what exists: [`docs/FEATURES.md`](docs/FEATURES.md). Plans: `docs/PLAN.md`.

## Principles

- No dependency on `provider`, `flutter_riverpod`, `go_router` or `dio`. Only `flutter` (`ChangeNotifier`). Apps on Provider, Riverpod 2 and Riverpod 3
  connect a controller with a thin adapter.
- Controllers know nothing about looks. Errors come out as `AuthErrorCode`, and the app picks the text.
- The backend is defined by ports (`VerificationBackend`, `PasswordResetBackend`, `LegalBackend`, ...). The app implements only the ones it needs.
- Navigation goes through callbacks, not through a router.

## What is there

| Controller | Purpose |
|---|---|
| `VerifyEmailController` | Email confirmation: `CodeVerify` (a code) or `LinkVerify` (a token from a link), a resend cooldown |
| `ResetPasswordController` | Email → code → new password, or straight away with a token from a link |
| `LoginController`, `RegisterController` | Field validation before the request (`FieldError`), calling `CredentialsBackend` |
| `SocialSignInController` | Google/Apple through `SocialCredentialSource`; closing the sheet is not an error |
| `BiometricLockController` | Biometric lock, a background grace period, turning it on only after a successful scan |
| `AccountController` | Profile, language, email change, data export, account deletion (with a grace period), sign-in methods (a password for Google/Apple, unlinking) |
| `SessionsController` | Devices, sign-in history, sign out of one/other/all, password change |
| `ConsentController` | Consent by category (analytics, ads, marketing) with the `ConsentScreen` screen |
| `LegalController` | The document list and reading one (blocks: text, list, subheading, table, highlight) |
| `TermsReacceptController` | What has to be accepted again, "what changed", the deadline and "Later", accept / decline |
| `InvitationsController` | Invitations received and sent: accept, decline, cancel |
| `ResendVerificationController` | Behind the "confirm your email" banner |

## Screens (the "skeleton")

Ready Material screens: `LoginScreen`, `RegisterScreen`, `VerifyEmailScreen`, `ResetPasswordScreen`, `LegalScreen`, `LegalDocumentView`,
`TermsReacceptScreen`, `BiometricGate`. They take a controller and know nothing about the router.

- **Texts:** implement `AuthStrings` on top of your own `.arb` (the fallback is `EnglishAuthStrings`).
- **Looks:** `AuthSlots` replaces the scaffold, field, buttons and the error display; the logic does not change. You can also take only the controllers and
  draw the screens yourself.

```dart
LoginScreen(
  controller: loginController,
  strings: MyStrings(),
  slots: AuthSlots(primaryButton: (c, {required label, required onPressed, loading = false}) =>
      MyBrandButton(label: label, onTap: onPressed, busy: loading)),
  onSuccess: () => context.go('/home'),
)
```

More screens and widgets: `SocialButtons`, `SecurityScreen` (devices, sign-in history, password change, sign out), `AccountScreen` (language, biometrics,
email change, export, deletion), `LegalFooter`, `VerifyEmailBanner`. Translations en/uk/pl/de/cs: `AuthStrings.forLocale('uk')`.

## Security on the client

- **A nonce for social sign-in.** `PlatformSocialSource` generates it with `Random.secure()`; Apple gets the SHA-256, the backend the raw value. Google 7
  accepts a nonce only at `initialize`, so for it the nonce is optional.
- **Deleting an account or changing an email without a password** (Google/Apple) needs a fresh id token (`SocialProof`); the backend checks that it belongs
  to this very account.
- **Password fields:** hidden text with a toggle, no suggestions, autocorrect or keyboard learning, with autofill hints.
- **Errors carry no request data:** `mapDioError` keeps only the status and type (`TransportCause`), so passwords and tokens do not reach the logs through
  `toString()`.
- **Tokens** live in the keystore (`SecureSessionStorage`); one refresh per burst of 401s; after a rejected refresh the session is cleared.
- **Handling `termsRequired`:** a new account through Google/Apple without consent gets this error; show the documents and repeat the sign-in with
  `acceptedVersions`.
- **Return path after sign-in:** `PendingRedirect` accepts only in-app paths, so a crafted link cannot open an outside URL.

## Packages alongside

| Package | What for |
|---|---|
| `packages/auth_kit_dio` | `DioAuthBackend`: all the ports on top of Dio per the `auth-core` contract, one refresh attempt per burst of 401s, an error mapper (`reason` from the body, the status as a fallback), and `AuthKitConfig` (one config instead of glue code) |
| `packages/auth_kit_platform` | `LocalAuthAuthenticator`, `PlatformSocialSource` (Google/Apple), `SecureSessionStorage`, `SecureBiometricPreferenceStore` |

```yaml
auth_kit_dio:
  git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.11.0, path: flutter/packages/auth_kit_dio }
```

## Wiring (a Riverpod example)

```dart
final verifyProvider = ChangeNotifierProvider.autoDispose
    .family<VerifyEmailController, String>((ref, email) {
  return VerifyEmailController(
    backend: ref.watch(verificationBackendProvider),
    strategy: CodeVerify(email),
  );
});
```

For Provider it is `ChangeNotifierProvider(create: (_) => VerifyEmailController(...))`.

## Install

```yaml
dependencies:
  auth_kit:
    git:
      url: https://github.com/nestkit-studio/auth-platform.git
      ref: v0.11.0
      path: flutter
```

The repo is private: CI needs access (a PAT or a deploy key).

The kit does not import the platform plugins (`google_sign_in`, `sign_in_with_apple`, `local_auth`). The app implements `SocialCredentialSource`,
`BiometricAuthenticator` and `BiometricPreferenceStore` on top of them, or takes `auth_kit_platform`.

## End-to-end contract check

`packages/auth_kit_dio/test/contract_e2e_test.dart` runs `DioAuthBackend` against a live `auth-core` server (registration, verification, transparent refresh,
devices, password and email change, reset, deletion, and more: 14 scenarios in total). How to start the server: `server/README.md`. Without the
`AUTH_KIT_E2E_URL` variable the test is skipped.

## Development

```bash
flutter pub get
flutter analyze
flutter test
```

Plan and what next: `docs/PLAN.md`.
