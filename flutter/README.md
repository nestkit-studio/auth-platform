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

## Що вже є (0.1.0)

| Контролер | Призначення |
|---|---|
| `VerifyEmailController` | Підтвердження пошти: `CodeVerify` (код) або `LinkVerify` (токен з лінка), cooldown на повторну відправку |
| `ResetPasswordController` | Email → код → новий пароль, або одразу з токеном із лінка |
| `LegalController` | Список документів і читання одного |
| `TermsReacceptController` | Що треба прийняти знову, accept / decline |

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

## Розробка

```bash
flutter pub get
flutter analyze
flutter test
```

План і що далі: `docs/PLAN.md`.
