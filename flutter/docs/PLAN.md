# auth_kit: що зроблено і що далі

Оновлено 2026-12-27. Загальний план, контракт і розбіжності між проєктами:
`../../server/docs/PLAN.md`. Тут лише Flutter-частина.

## Зроблено (0.9.0)

- Порти: `VerificationBackend`, `PasswordResetBackend`, `LegalBackend`.
- `FlowController` (статус, код помилки, безпечний `notify` після dispose).
- `VerifyEmailController` (код і лінк, cooldown на resend).
- `ResetPasswordController` (email → код → пароль, або з токеном лінка).
- `LegalController`, `TermsReacceptController`.
- `LoginController`, `RegisterController`, `SocialSignInController`,
  `BiometricLockController`, `AccountController` і порти `CredentialsBackend`,
  `SocialBackend`, `AccountBackend`, `SocialCredentialSource`,
  `BiometricAuthenticator`, `BiometricPreferenceStore`.
- `SessionsController` (пристрої, історія входів, зміна пароля, вихід),
  зміна мови й email в `AccountController`.
- `AuthStrings` + `AuthSlots` + екрани: Login, Register, VerifyEmail,
  ResetPassword, Legal, TermsReaccept, BiometricGate.
- `packages/auth_kit_dio`: `DioAuthBackend`, refresh-інтерцептор, мапер помилок.
- `packages/auth_kit_platform`: local_auth, Google/Apple, secure storage.
- 0.4.0: nonce і `authorizationCode` для Apple, `SocialProof` для видалення й зміни email,
  коди `termsRequired`/`reauthRequired`/`passwordBreached`, `SocialButtons`, `SecurityScreen`,
  `AccountScreen`, `AuthStrings.forLocale` (en/uk/pl/de/cs), поля пароля з перемикачем і autofill,
  помилки без даних запиту.
- 0.9.0: монорепо `auth-platform`, версія спільна із сервером; Flutter-пакети підключаються з `path: flutter`.
- 0.7.0: `AuthKitConfig` (один конфіг замість обгортки), `LegalFooter`, `VerifyEmailBanner`, `PendingRedirect`, `AuthLinkParser`, `InvitationsController`.
- 0.6.1: перевизначення рядків за ключем: `AuthStrings.forLocale('uk', overrides: {...})`, ключі в `authStringKeys`.
- 0.6.0: блоки легалу, «що змінилось» і «Пізніше», згоди за категоріями (`ConsentScreen`), способи входу (пароль для Google/Apple, відв'язування), `retryAfter`, переклади п'ятьма мовами.
- 0.5.0: пільгове видалення (`scheduledDeletion`, `onDeletionCancelled`), експорт POST-ом із підтвердженням особи.
- 95 тестів у ядрі, 26 у dio (+14 наскрізних), 2 у platform; `flutter analyze` чистий.

## Далі, за порядком

1. **Example-застосунок** у репо.
2. **Допрацювати:** deep link хелпер для режиму «лінк», голден-тести екранів, доступність (Semantics).
3. **Інтеграція в проєкти B і C** (Riverpod-адаптери, роутинг), B першим.
4. **TS-клієнт для веба** (Nuxt) поруч із Dart-клієнтом, той самий контракт.
5. **Опційно:** `request_signing` (HMAC) як інтерцептор для Dio.

## Підключення до проєктів

Порядок: проєкт B (Riverpod 2) → проєкт C (Riverpod 3) → проєкт A останнім.
**Проєкт A поки не чіпати**: це робочий проєкт. Він мігрує лише після того,
як kit пройде в двох інших і буде окрема команда.

## Відкриті питання

1. Як розповсюджувати: git-залежність, приватний pub чи path у моно-репо?
2. Чи потрібен `LinkVerify` на мобільних, якщо в додатку нема deep link?
3. ~~`auth_kit_dio` у цьому ж репо~~: вирішено, лежить у `packages/`.
4. Які типи документів обов'язкові для reaccept у кожного проєкту?
5. Чи блокує reaccept застосунок повністю, чи достатньо банера?
