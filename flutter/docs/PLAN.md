# auth_kit: що зроблено і що далі

Оновлено 2026-12-26. Загальний план, контракт і розбіжності між проєктами:
`../../auth-core/docs/PLAN.md`. Тут лише Flutter-частина.

## Зроблено (0.2.0)

- Порти: `VerificationBackend`, `PasswordResetBackend`, `LegalBackend`.
- `FlowController` (статус, код помилки, безпечний `notify` після dispose).
- `VerifyEmailController` (код і лінк, cooldown на resend).
- `ResetPasswordController` (email → код → пароль, або з токеном лінка).
- `LegalController`, `TermsReacceptController`.
- `LoginController`, `RegisterController`, `SocialSignInController`,
  `BiometricLockController`, `AccountController` і порти `CredentialsBackend`,
  `SocialBackend`, `AccountBackend`, `SocialCredentialSource`,
  `BiometricAuthenticator`, `BiometricPreferenceStore`.
- 34 тести, `flutter analyze` чистий.

## Далі, за порядком

1. **Слот-екрани за замовчуванням** (простий Material): verify, reset,
   legal, terms re-accept. Builder-и для полів, кнопок, помилок, scaffold,
   посилань на політики. Додаток може замінити будь-який.
2. **`AuthStrings`**: інтерфейс текстів. Додаток передає свої рядки зі
   свого `.arb`. Пакет не тягне власні переклади.
3. **Рендер політик**: віджет `LegalDocumentView` над `LegalSection`,
   замінюваний.
4. **Екрани входу, реєстрації, соціального входу, біометричного замка й
   акаунта** (контролери вже є, потрібен лише UI за замовчуванням).
5. **Пакет `auth_kit_dio`**: готовий `AuthBackend` на Dio для контракту з
   `auth-core`, мапер `DioException` → `AuthKitException`. Окремий пакет,
   щоб `auth_kit` лишався без Dio.
6. **Refresh-інтерцептор** з completer-ом проти гонки 401 (взяти з проєкт A
   `ApiService` як еталон) у `auth_kit_dio`.
7. **Сесії**: список пристроїв, вихід з усіх.
8. **Опційні модулі**: `request_signing` (HMAC), готові
   `SocialCredentialSource` на `google_sign_in`/`sign_in_with_apple` і
   `BiometricAuthenticator` на `local_auth` в окремому пакеті
   `auth_kit_platform`.

## Підключення до проєктів

Порядок: проєкт C (Riverpod 3) → проєкт B (Riverpod 2) → проєкт A останнім.
**проєкт A поки не чіпати**: це робочий проєкт. Він мігрує лише після того,
як kit пройде в двох інших і буде окрема команда.

## Відкриті питання

1. Як розповсюджувати: git-залежність, приватний pub чи path у моно-репо?
2. Чи потрібен `LinkVerify` на мобільних, якщо в додатку нема deep link?
3. Чи робити `auth_kit_dio` у цьому ж репо (`packages/`) чи окремо?
4. Які типи документів обов'язкові для reaccept у кожного проєкту?
5. Чи блокує reaccept застосунок повністю, чи достатньо банера?
