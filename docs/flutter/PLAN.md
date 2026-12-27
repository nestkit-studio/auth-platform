# auth_platform: what is done and what next

Updated 2026-12-27. The overall plan, the contract and the differences between projects: [`../server/PLAN.md`](../server/PLAN.md). This file covers only the Flutter part.

## Done (0.9.0)

- Ports: `VerificationBackend`, `PasswordResetBackend`, `LegalBackend`.
- `FlowController` (status, error code, a `notify` that is safe after dispose).
- `VerifyEmailController` (code and link, a resend cooldown).
- `ResetPasswordController` (email → code → password, or with a link token).
- `LegalController`, `TermsReacceptController`.
- `LoginController`, `RegisterController`, `SocialSignInController`, `BiometricLockController`, `AccountController` and the ports `CredentialsBackend`,
  `SocialBackend`, `AccountBackend`, `SocialCredentialSource`, `BiometricAuthenticator`, `BiometricPreferenceStore`.
- `SessionsController` (devices, sign-in history, password change, sign out), language and email change in `AccountController`.
- `AuthStrings` + `AuthSlots` + screens: Login, Register, VerifyEmail, ResetPassword, Legal, TermsReaccept, BiometricGate.
- The Dio backend (`lib/src/dio`): `DioAuthBackend`, the refresh interceptor, the error mapper. The platform adapters (`lib/src/platform`): local_auth, Google/Apple, secure storage.
- 0.12.0: **one package**: `auth_kit_dio` and `auth_kit_platform` were merged into `auth_platform` (one dependency, one import, no matching `ref` rules).
- 0.4.0: nonce and `authorizationCode` for Apple, `SocialProof` for deletion and email change, the codes `termsRequired`/`reauthRequired`/`passwordBreached`,
  `SocialButtons`, `SecurityScreen`, `AccountScreen`, `AuthStrings.forLocale` (en/uk/pl/de/cs), password fields with a toggle and autofill, errors without request data.
- 0.5.0: grace-period deletion (`scheduledDeletion`, `onDeletionCancelled`), export by POST with identity proof.
- 0.6.0: legal blocks, "what changed" and "Later", consent by category (`ConsentScreen`), sign-in methods (a password for Google/Apple, unlinking),
  `retryAfter`, translations in five languages.
- 0.6.1: string overrides by key: `AuthStrings.forLocale('uk', overrides: {...})`, keys in `authStringKeys`.
- 0.7.0: `AuthPlatformConfig` (one config instead of glue code), `LegalFooter`, `VerifyEmailBanner`, `PendingRedirect`, `AuthLinkParser`, `InvitationsController`.
- 0.9.0: the monorepo `auth-platform`, one version with the server; the Flutter packages are connected with `path: flutter`.
- 110 tests in the core, 32 in dio (+14 end-to-end), 2 in platform; `flutter analyze` is clean.

## Next, in order

1. **Integration into projects B and C** (Riverpod adapters, routing), B first.
2. **An example app** in the repo.
3. **Polish:** golden tests of the screens, accessibility (Semantics), an end-to-end scenario for invitations.
4. ~~A TS client for the web~~: done, `../../web` (`auth-client`).
5. **Optional:** `request_signing` (HMAC) as a Dio interceptor.

## Connecting to the projects

Order: project B (Riverpod 2) → project C (Riverpod 3) → project A last. **Do not touch project A yet**: it is a working project. It migrates only after
the package has gone through the other two and there is a separate command.

## Open questions

1. ~~How to distribute~~: one private monorepo `nestkit-studio/auth-platform`, a git dependency with `path:`.
2. Is `LinkVerify` needed on mobile if the app has no deep links? (`AuthLinkParser` now reads the links; the app still has to receive them.)
3. ~~`auth_kit_dio` in the same repo~~: solved; later all three packages became one.
4. Which document types are required for re-acceptance in each project?
5. Does re-acceptance block the app entirely, or is a banner enough?
