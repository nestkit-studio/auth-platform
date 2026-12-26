# auth_kit

Flutter-пакет зі спільними auth- та legal-потоками для наших додатків
(проєкт A, проєкт B, проєкт C). Контролери тримають стан і логіку, а UI,
навігацію, тексти й HTTP-клієнт додаток приносить сам.

Бекенд-пара: `../auth-core` (NestJS).

## Принципи

- Жодної залежності від `provider`, `flutter_riverpod`, `go_router`, `dio`.
  Лише `flutter` (`ChangeNotifier`). Додатки на Provider, Riverpod 2 і
  Riverpod 3 підключають контролер тонким адаптером.
- Контролери нічого не знають про вигляд. Помилки віддають як
  `AuthErrorCode`, текст підбирає додаток.
- Бекенд задається портами (`VerificationBackend`, `PasswordResetBackend`,
  `LegalBackend`). Додаток реалізує лише потрібні.
- Навігація через колбеки, не через роутер.

## Що вже є (0.3.0)

| Контролер | Призначення |
|---|---|
| `VerifyEmailController` | Підтвердження пошти: `CodeVerify` (код) або `LinkVerify` (токен з лінка), cooldown на повторну відправку |
| `ResetPasswordController` | Email → код → новий пароль, або одразу з токеном із лінка |
| `LoginController`, `RegisterController` | Валідація полів до запиту (`FieldError`), виклик `CredentialsBackend` |
| `SocialSignInController` | Google/Apple через `SocialCredentialSource`; закритий вікном вхід не помилка |
| `BiometricLockController` | Біометричне блокування, grace-період у фоні, вмикання лише після успішного скану |
| `AccountController` | Профіль, мова, зміна email, експорт даних, видалення акаунта |
| `SessionsController` | Пристрої, історія входів, вихід з одного/інших/усіх, зміна пароля |
| `LegalController` | Список документів і читання одного |
| `TermsReacceptController` | Що треба прийняти знову, accept / decline |

## Екрани («скелет»)

Готові екрани на Material: `LoginScreen`, `RegisterScreen`, `VerifyEmailScreen`,
`ResetPasswordScreen`, `LegalScreen`, `LegalDocumentView`, `TermsReacceptScreen`,
`BiometricGate`. Вони беруть контролер і не знають про роутер.

- **Тексти:** реалізуйте `AuthStrings` поверх свого `.arb` (запасний
  `EnglishAuthStrings`).
- **Вигляд:** `AuthSlots` замінює scaffold, поле, кнопки й показ помилки, логіка не
  змінюється. Можна взяти лише контролери й намалювати екрани самому.

```dart
LoginScreen(
  controller: loginController,
  strings: MyStrings(),
  slots: AuthSlots(primaryButton: (c, {required label, required onPressed, loading = false}) =>
      MyBrandButton(label: label, onTap: onPressed, busy: loading)),
  onSuccess: () => context.go('/home'),
)
```

## Пакети поруч

| Пакет | Для чого |
|---|---|
| `packages/auth_kit_dio` | `DioAuthBackend`: усі порти поверх Dio за контрактом `auth-core`, refresh з однією спробою на пачку 401, мапер помилок (`reason` з тіла, статус як запасний) |
| `packages/auth_kit_platform` | `LocalAuthAuthenticator`, `PlatformSocialSource` (Google/Apple), `SecureSessionStorage`, `SecureBiometricPreferenceStore` |

```yaml
auth_kit_dio:
  git: { url: https://github.com/nestkit-studio/auth-kit.git, ref: v0.3.1, path: packages/auth_kit_dio }
```

## Підключення (приклад для Riverpod)

```dart
final verifyProvider = ChangeNotifierProvider.autoDispose
    .family<VerifyEmailController, String>((ref, email) {
  return VerifyEmailController(
    backend: ref.watch(verificationBackendProvider),
    strategy: CodeVerify(email),
  );
});
```

Для Provider це `ChangeNotifierProvider(create: (_) => VerifyEmailController(...))`.

## Встановлення

```yaml
dependencies:
  auth_kit:
    git:
      url: https://github.com/nestkit-studio/auth-kit.git
      ref: v0.3.1
```

Репо приватне: у CI потрібен доступ (PAT або deploy key).

Плагіни платформи (`google_sign_in`, `sign_in_with_apple`, `local_auth`) kit не
імпортує. Додаток реалізує `SocialCredentialSource`, `BiometricAuthenticator`
і `BiometricPreferenceStore` поверх них.

## Розробка

```bash
flutter pub get
flutter analyze
flutter test
```

План і що далі: `docs/PLAN.md`.
