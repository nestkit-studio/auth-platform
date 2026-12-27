# auth_kit

Flutter-пакет зі спільними auth- та legal-потоками для наших додатків
(наших проєктів). Контролери тримають стан і логіку, а UI,
навігацію, тексти й HTTP-клієнт додаток приносить сам.

Бекенд-пара: `../server` (NestJS, пакет `auth-core`).

> Підключення покроково: [`docs/INTEGRATION.md`](docs/INTEGRATION.md). Повний довідник «що вже є»: [`docs/FEATURES.md`](docs/FEATURES.md). Плани: `docs/PLAN.md`.

## Принципи

- Жодної залежності від `provider`, `flutter_riverpod`, `go_router`, `dio`.
  Лише `flutter` (`ChangeNotifier`). Додатки на Provider, Riverpod 2 і
  Riverpod 3 підключають контролер тонким адаптером.
- Контролери нічого не знають про вигляд. Помилки віддають як
  `AuthErrorCode`, текст підбирає додаток.
- Бекенд задається портами (`VerificationBackend`, `PasswordResetBackend`,
  `LegalBackend`). Додаток реалізує лише потрібні.
- Навігація через колбеки, не через роутер.

## Що вже є

| Контролер | Призначення |
|---|---|
| `VerifyEmailController` | Підтвердження пошти: `CodeVerify` (код) або `LinkVerify` (токен з лінка), cooldown на повторну відправку |
| `ResetPasswordController` | Email → код → новий пароль, або одразу з токеном із лінка |
| `LoginController`, `RegisterController` | Валідація полів до запиту (`FieldError`), виклик `CredentialsBackend` |
| `SocialSignInController` | Google/Apple через `SocialCredentialSource`; закритий вікном вхід не помилка |
| `BiometricLockController` | Біометричне блокування, grace-період у фоні, вмикання лише після успішного скану |
| `AccountController` | Профіль, мова, зміна email, експорт даних, видалення акаунта (із пільговим періодом), способи входу (пароль для Google/Apple, відв'язування) |
| `SessionsController` | Пристрої, історія входів, вихід з одного/інших/усіх, зміна пароля |
| `ConsentController` | Згоди за категоріями (аналітика, реклама, маркетинг) з екраном `ConsentScreen` |
| `LegalController` | Список документів і читання одного (блоки: текст, список, підзаголовок, таблиця, виділення) |
| `TermsReacceptController` | Що треба прийняти знову, «що змінилось», строк і «Пізніше», accept / decline |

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

Ще екрани: `SocialButtons`, `SecurityScreen` (пристрої, історія входів, зміна пароля, вихід),
`AccountScreen` (мова, біометрія, зміна email, експорт, видалення). Переклади en/uk/pl/de/cs:
`AuthStrings.forLocale('uk')`.

## Безпека в клієнті

- **Nonce для соціального входу.** `PlatformSocialSource` генерує його через `Random.secure()`, Apple отримує
  SHA-256, бекенд сире значення. Google 7 приймає nonce лише при `initialize`, тож для нього він необов'язковий.
- **Видалення акаунта й зміна email без пароля** (Google/Apple) потребують свіжого id-токена
  (`SocialProof`), бекенд перевіряє, що він належить саме цьому акаунту.
- **Поля пароля:** прихований текст із перемикачем, без підказок, автовиправлення й навчання клавіатури, з autofill-підказками.
- **Помилки не несуть даних запиту:** `mapDioError` лишає лише статус і тип (`TransportCause`), тож
  паролі й токени не потраплять у логи через `toString()`.
- **Токени** лежать у keystore (`SecureSessionStorage`), refresh один на пачку 401, після відхиленого refresh сесія очищається.
- **Реакція на `termsRequired`:** новий акаунт через Google/Apple без згоди отримує цю помилку; покажіть
  документи й повторіть вхід з `acceptedVersions`.

## Пакети поруч

| Пакет | Для чого |
|---|---|
| `packages/auth_kit_dio` | `DioAuthBackend`: усі порти поверх Dio за контрактом `auth-core`, refresh з однією спробою на пачку 401, мапер помилок (`reason` з тіла, статус як запасний) |
| `packages/auth_kit_platform` | `LocalAuthAuthenticator`, `PlatformSocialSource` (Google/Apple), `SecureSessionStorage`, `SecureBiometricPreferenceStore` |

```yaml
auth_kit_dio:
  git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter/packages/auth_kit_dio }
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
      url: https://github.com/nestkit-studio/auth-platform.git
      ref: v0.9.0
      path: flutter
```

Репо приватне: у CI потрібен доступ (PAT або deploy key).

Плагіни платформи (`google_sign_in`, `sign_in_with_apple`, `local_auth`) kit не
імпортує. Додаток реалізує `SocialCredentialSource`, `BiometricAuthenticator`
і `BiometricPreferenceStore` поверх них.

## Наскрізна перевірка контракту

`packages/auth_kit_dio/test/contract_e2e_test.dart` проганяє `DioAuthBackend` проти живого сервера `auth-core`
(реєстрація, верифікація, прозорий refresh, пристрої, зміна пароля й email, скидання, видалення, 9 сценаріїв).
Запуск описаний у `server/README.md`. Без змінної `AUTH_KIT_E2E_URL` тест пропускається.

## Розробка

```bash
flutter pub get
flutter analyze
flutter test
```

План і що далі: `docs/PLAN.md`.
