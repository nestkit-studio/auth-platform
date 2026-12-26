# auth_kit: що зроблено і що далі

Оновлено 2026-12-26. Загальний план, контракт і розбіжності між проєктами:
`../../auth-core/docs/PLAN.md`. Тут лише Flutter-частина.

## Зроблено (0.3.0)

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
- 54 тести в ядрі, 12 у dio, 2 у platform; `flutter analyze` чистий.

## Далі, за порядком

1. **Екрани для решти контролерів:** соціальні кнопки, безпека (сесії), акаунт
   (видалення, експорт, зміна email), біометричні налаштування.
2. **Готовий `AuthStrings` на `intl`** з uk/en/pl/de/cs як окремий пакет.
3. **Інтеграція в проєкт C і проєкт B** (Riverpod-адаптери, роутинг).
4. **Опційно:** `request_signing` (HMAC) як інтерцептор для Dio.

## Підключення до проєктів

Порядок: проєкт C (Riverpod 3) → проєкт B (Riverpod 2) → проєкт A останнім.
**проєкт A поки не чіпати**: це робочий проєкт. Він мігрує лише після того,
як kit пройде в двох інших і буде окрема команда.

## Відкриті питання

1. Як розповсюджувати: git-залежність, приватний pub чи path у моно-репо?
2. Чи потрібен `LinkVerify` на мобільних, якщо в додатку нема deep link?
3. ~~`auth_kit_dio` у цьому ж репо~~: вирішено, лежить у `packages/`.
4. Які типи документів обов'язкові для reaccept у кожного проєкту?
5. Чи блокує reaccept застосунок повністю, чи достатньо банера?
