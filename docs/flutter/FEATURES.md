# auth_platform: what is already there

State on 2026-12-27. One library: the Flutter package `auth_platform` shares one version with the npm package `auth-platform`. A reference of "what the packages can do now". Plan and what is not
done: `PLAN.md`. Backend counterpart: the `server/` part of this library (the contract in `docs/CONTRACT.md`).

One Flutter package, `auth_platform`, with one import (`package:auth_platform/auth_platform.dart`). It shares its version with the server and the web client (`scripts/release.sh` in the repo root).

| Part | Where | What for |
|---|---|---|
| Core | `lib/src` | Controllers, ports, screens, translations. Uses only `flutter` |
| Dio backend | `lib/src/dio` | A ready backend on Dio, refresh, the error mapper, `AuthPlatformConfig` |
| Platform adapters | `lib/src/platform` | Wrappers around `local_auth`, `google_sign_in`, `sign_in_with_apple`, `flutter_secure_storage` |

The package depends on `dio` and those plugins, but the core never imports them (it talks to ports), and it does not depend on `provider`, `riverpod` or `go_router`: it connects to a project
with any state management through a thin adapter.

## Controllers (`auth_platform`)

All are `ChangeNotifier`s with the state `FlowStatus` + `AuthErrorCode`, safe after `dispose`.

| Controller | What it does |
|---|---|
| `LoginController` | Field checks before the request, `FieldError`, sign-in |
| `RegisterController` | Field by field: email, password length, match, consent; passes the language and accepted versions |
| `VerifyEmailController` | The `CodeVerify` and `LinkVerify` modes, a resend cooldown |
| `ResendVerificationController` | Behind the "confirm your email" banner: resend with a cooldown |
| `ResetPasswordController` | Email → code → new password, or straight away with a token from a link |
| `SocialSignInController` | Google/Apple, a closed sheet is not an error, a retry with `acceptedVersions` after `termsRequired` |
| `BiometricLockController` | The lock, turning it on only after a successful scan, a background grace period |
| `AccountController` | Profile, language, email change, export, deletion (a password or `SocialProof`); `scheduledDeletion` shows the erasure date if there is a grace period; sign-in methods: `loginMethods`, `setPassword` for a Google/Apple account, `unlinkProvider` |
| `SessionsController` | Devices, sign-in history, sign out of one/other/all, password change |
| `LegalController` | The list and reading a document (blocks: text, list, subheading, table, highlight) |
| `TermsReacceptController` | What to accept again, accept, decline; during the grace period `canPostpone`/`postpone` ("later"), `blocking`, `requiredBy`, what changed |
| `ConsentController` | Consent by category (analytics, ads, marketing): a draft in the screen, `save`, `acceptAll`, `rejectAll`, `isAllowed`, moving it after sign-in (`claimAfterSignIn`) |
| `PasswordlessController` | Sign-in with an emailed code or link: email → code, a resend cooldown, `signInWithToken`; screen `PasswordlessScreen` |
| `TwoFactorChallengeController`, `TwoFactorSetupController` | Second step of a sign-in (authenticator or recovery code) and turning two-step sign-in on/off, recovery codes, emailed proof for accounts without a password; screens `TwoFactorChallengeScreen`, `TwoFactorSetupScreen` (QR via your own `qrBuilder`) |
| `InvitationsController` | Invitations received (`mine`) and sent (`sent`): accept, decline, cancel, invite |

Helpers: `AuthNonce.generate()`, `AuthValidators`, `SocialIdToken`, `AppleCredential`, `SocialProof`, `AccountProfile`, `SessionInfo`, `LoginRecord`,
`PendingRedirect`, `AuthLinkParser`.

## Ports

Backend: `VerificationBackend`, `PasswordResetBackend`, `LegalBackend`, `CredentialsBackend`, `SocialBackend`, `AccountBackend`, `SessionsBackend`,
`ConsentBackend`, `InvitationsBackend`, `PasswordlessBackend`, `TwoFactorBackend`. Platform: `SocialCredentialSource`, `BiometricAuthenticator`, `BiometricPreferenceStore`. The app implements only
what it needs. Errors travel as `AuthPlatformException(AuthErrorCode)`: `network`, `invalidCode`, `expiredCode`, `rateLimited`, `unauthorized`, `validation`,
`notFound`, `conflict`, `emailNotVerified`, `termsRequired`, `reauthRequired`, `passwordBreached`, `lastLoginMethod`, `invitationClosed`,
`invitationExpired`, `alreadyMember`, `forbidden`, `captchaRequired`, `captchaFailed`, `twoFactorRequired`, `unknown`.

## Screens and looks

Ready Material screens: `LoginScreen`, `RegisterScreen`, `VerifyEmailScreen`, `ResetPasswordScreen`, `LegalScreen` + `LegalDocumentView`,
`TermsReacceptScreen`, `SocialButtons`, `SecurityScreen`, `AccountScreen` (with a "Sign-in methods" section), `ConsentScreen`, `BiometricGate`; widgets
`LegalFooter` and `VerifyEmailBanner`.

- **`AuthSlots`** replaces the scaffold, field, buttons and the error display. The logic does not change.
- **Overrides by key:** `AuthStrings.forLocale('uk', overrides: {'error.unauthorized': '...'})`; the keys are in `authStringKeys`.
- **`AuthStrings`**: `AuthStrings.forLocale('uk')` for en/uk/pl/de/cs with English as the fallback; or your own implementation on top of your `.arb`. A test
  checks that every language has every key.
- Password fields: a show toggle, no suggestions or autocorrect, `autofillHints`, `AutofillGroup`.

## Dio backend (`lib/src/dio`)

- **`DioAuthBackend`** implements all the backend ports per the auth-platform contract; the `X-Device-Id` and `X-Device-Name` headers; it puts the tokens from
  responses into `SessionStorage`.
- **`AuthRefreshInterceptor`**: the bearer token; on a 401 one refresh per burst of parallel requests, the request is retried once; it does not refresh on a
  401 with another cause (for example a wrong password); it clears the session and calls `onSessionExpired` if the refresh is rejected.
- **`mapDioError`**: `reason` from the response body, the status as a fallback; the error keeps only `TransportCause(status, type)`, with no body, headers or URL.
- **`AuthPlatformConfig` → `AuthPlatform`**: one config for the address, paths (`AuthEndpoints`: a prefix and per-route overrides), headers, a `Dio` hook, texts,
  password length, the OAuth scheme and the footer's document types. `build()` gives a factory for every controller, plus `strings`, `links` and `pendingRedirect`.
- **`captchaToken` callback** (0.10.0): your captcha widget's token goes in `X-Captcha-Token` for register, login, forgot-password and resend.
- `SessionStorage`, `MemorySessionStorage`, `TokenPair`, `AnonymousConsentBackend`.

## Platform adapters (`lib/src/platform`)

`LocalAuthAuthenticator` and `SecureBiometricPreferenceStore` (biometrics), `SecureSessionStorage` (keystore), `PlatformSocialSource` (Google/Apple; Apple
gets the SHA-256 of the nonce, the backend the raw value, and `authorizationCode` is passed for revocation).

## Tests

- 184 tests (controllers, screens, translations, widgets, the Dio backend with a scripted server, secure storage), `flutter analyze` clean.
- 16 more are end-to-end against a live auth-platform server (consents, sign-in methods, lockout with `Retry-After`, grace-period deletion, export, passwordless, two-step sign-in); they are skipped
  without `AUTH_E2E_URL` and `AUTH_E2E_GRACE_URL`. Invitations have no end-to-end scenario yet.

## Deletion and export

`deleteAccount` returns the date of final erasure (or `null` if erased at once); `AccountScreen.onDeleted(date)` hands it to the app, which shows
`strings.deletionScheduledMessage(date)`. `DioAuthBackend.onDeletionCancelled` fires if signing in cancelled a scheduled deletion
(`strings.deletionCancelledNotice`). Export goes by POST because the backend may require identity proof; the JSON is handed to the app through `onExport`.

## Legal v2, consent, sign-in methods (0.6.0)

- `LegalDocumentView` draws every block type and the "not translated yet" mark; an old backend without blocks works (paragraphs become text).
- `TermsReacceptScreen` shows "what changed", the acceptance deadline and a "Later" button until the deadline passes.
- `ConsentScreen` and `ConsentController`: everything is off by default, "Reject all" is as easy as "Accept all". Before sign-in, consent is kept by device
  (`AnonymousConsentBackend`) and moved after sign-in (`claimAfterSignIn`).
- `AuthPlatformException.retryAfter` and `FlowController.retryAfter`: the screens show "Try again in N s" after a lockout or a rate limit.
- New code: `lastLoginMethod`. New strings are translated into five languages.

## Config, footer, banner, links, invitations (0.7.0)

- **`AuthPlatformConfig` → `AuthPlatform`** (Dio backend): the address, paths (`AuthEndpoints`: a prefix and per-route overrides), headers, a `Dio` hook, texts,
  password length, the OAuth scheme, the footer's document types.
- **`LegalFooter`** ("By continuing you agree to: …" and links), **`VerifyEmailBanner`** + `ResendVerificationController` (a pause between emails).
- **`PendingRedirect`** (return after sign-in, in-app paths only) and **`AuthLinkParser`** (`EmailTokenLink` for email confirmation and password reset,
  `OAuthCallback` for a browser callback; tokens only from the fragment).
- **`InvitationsController`** + the `InvitationsBackend` port: received and sent invitations, accept/decline/cancel; errors `invitationClosed`,
  `invitationExpired`, `alreadyMember`, `forbidden`.

## Known limits

- Google, Apple and biometrics have not been tried on real devices: only compilation and fakes.
- There is no example app, golden tests or accessibility check (Semantics).
- Google 7 accepts a nonce only at `initialize`, so for Google it is optional.
- There is no `UserStore`-like part: that is a backend matter.
