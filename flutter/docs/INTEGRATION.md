# Підключення auth_kit до Flutter-застосунку

Покроковий посібник. Що пакети вміють, дивись у `FEATURES.md`. Бекенд-пара й контракт: `auth-core`
(`docs/INTEGRATION.md`, `docs/CONTRACT.md`).

## 0. Що потрібно

- Flutter 3.x, Dart ≥ 3.11.
- Працюючий бекенд за контрактом `auth-core` (або `contract-server` для розробки).
- Доступ до приватного репо `nestkit-studio/auth-platform` (PAT або deploy key в CI).

## 1. Встановлення

```yaml
dependencies:
  auth_kit:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter }
  auth_kit_dio:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter/packages/auth_kit_dio }
  auth_kit_platform:        # лише якщо потрібні біометрія, Google/Apple, secure storage
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter/packages/auth_kit_platform }
```

**Усі три `ref` мають бути однаковими**, інакше `pub` не зрозуміє залежностей. Оновлюйте разом.

## 1a. Один конфіг замість обгортки (0.7.0)

Якщо бекенд іде за контрактом `auth-core`, окремий шар до нього писати не треба: усе налаштовується в одному `AuthKitConfig`.

```dart
final kit = AuthKitConfig(
  baseUrl: 'https://api.example.com',            // разом із префіксом API, якщо він є
  storage: SecureSessionStorage(),
  device: DeviceInfo(id: await installId(), name: deviceName),
  endpoints: const AuthEndpoints(prefix: '/api/v1', overrides: {'acceptTerms': '/api/v1/me/terms'}),
  headers: {'X-Api-Key': apiKey},                // іде з кожним запитом
  configureDio: (dio) => dio.interceptors.add(HmacSigner(secret)),   // що проєкт додає до кожного запиту
  stringOverrides: {'loginTitle': 'З поверненням'},
  minPasswordLength: 10,
  oauthScheme: 'myapp',                          // лише якщо є вхід через браузер
  legalTypes: ['terms', 'privacy', 'eula'],      // що показує футер під логіном
  onSessionExpired: () => router.go('/login'),
  onDeletionCancelled: () => showSnack(...),
).build();

kit.login();  kit.register();  kit.verifyEmailByCode(email);  kit.resendVerification(email);
kit.resetPassword();  kit.social(source);  kit.legal();  kit.termsReaccept();  kit.account();
kit.sessions();  kit.consents();  kit.anonymousConsents();  kit.invitations();
kit.strings('uk');  kit.links.parse(uri);  kit.pendingRedirect;
```

Кожен метод повертає новий контролер: покладіть його у свій state (Provider/Riverpod) як у розділі 3. `kit.backend` лишається
доступним, якщо потрібен один із портів напряму. Свій `Dio` передайте в `dio:`, тоді `baseUrl`, `headers` і таймаути ваші.
Назви шляхів у `AuthEndpoints.defaults`. Тіла запитів і відповідей фіксовані контрактом: якщо бекенд відрізняється формою, а не
шляхом, потрібен власний `*Backend`.

## 1b. Футер політик, банер пошти, повернення після входу (0.7.0)

```dart
// Під формою входу й реєстрації:
LegalFooter(
  strings: kit.strings(lang),
  links: kit.legalFooterLinks(labels: {'terms': 'Умови', 'privacy': 'Конфіденційність'}, onOpen: (type) => context.push('/legal/$type')),
  extra: const MedicalDisclaimer(),            // свій блок за потреби
)

// Над контентом, поки пошта не підтверджена:
VerifyEmailBanner(controller: kit.resendVerification(profile.email), verified: profile.emailVerified, strings: kit.strings(lang))

// Куди повернути після входу. Тримайте один екземпляр над роутером (його підміна при логіні не стирає значення):
kit.pendingRedirect.set(state.uri.toString());   // перед переходом на /login; чужі URL (https://, //host) ігноруються
router.go(kit.pendingRedirect.take() ?? '/home'); // після входу, рівно один раз

// Deep links:
switch (kit.links.parse(uri)) {
  EmailTokenLink(kind: EmailTokenKind.verifyEmail, :final token) => open verify screen with LinkVerify(token: token),
  EmailTokenLink(kind: EmailTokenKind.resetPassword, :final token) => ResetPasswordController()..startWithToken(token),
  OAuthCallback(isSuccess: true, :final accessToken, :final refreshToken) => save tokens,
  OAuthCallback(:final error) => show error,
  null => hand over to the router,
}
```

Токени OAuth-колбека читаються лише з фрагмента (`#access_token=`), з query їх не приймаємо: так вони не потрапляють у логи.

## 2. Бекенд-клієнт

```dart
final storage = SecureSessionStorage();                       // токени в Keychain / Keystore
final dio = Dio(BaseOptions(
  baseUrl: 'https://api.example.com',
  connectTimeout: const Duration(seconds: 10),
  receiveTimeout: const Duration(seconds: 20),
));

final backend = DioAuthBackend(
  dio: dio,
  storage: storage,
  device: DeviceInfo(id: await installId(), name: deviceName),   // стабільний id встановлення, не серійний номер
  onSessionExpired: () => router.go('/login'),                    // refresh відхилено: сесію очищено
  onDeletionCancelled: () => showSnack(strings.deletionCancelledNotice),
);
```

`DioAuthBackend` реалізує всі сім портів, тож той самий об'єкт передається в усі контролери. Не додавайте
власних логерів тіла запитів (там паролі). `LogInterceptor` вмикайте лише без `requestBody`/`requestHeader`.

## 3. Контролери: адаптер під ваш state

Контролери звичайні `ChangeNotifier`, тож підключаються однією обгорткою.

**Provider:**

```dart
ChangeNotifierProvider(create: (_) => LoginController(backend: backend));
```

**Riverpod (2 і 3):**

```dart
final loginProvider = ChangeNotifierProvider.autoDispose((ref) => LoginController(backend: ref.watch(backendProvider)));
final verifyProvider = ChangeNotifierProvider.autoDispose.family<VerifyEmailController, String>(
  (ref, email) => VerifyEmailController(backend: ref.watch(backendProvider), strategy: CodeVerify(email)));
```

Без state management достатньо `late final` у `State` і `dispose()`.

| Потрібно | Контролер | Порт у `DioAuthBackend` |
|---|---|---|
| Вхід, реєстрація | `LoginController`, `RegisterController` | `CredentialsBackend` |
| Підтвердження пошти | `VerifyEmailController` | `VerificationBackend` |
| Скидання пароля | `ResetPasswordController` | `PasswordResetBackend` |
| Google/Apple | `SocialSignInController` (+ `PlatformSocialSource`) | `SocialBackend` |
| Політики, reaccept | `LegalController`, `TermsReacceptController` | `LegalBackend` |
| Профіль, видалення, експорт | `AccountController` | `AccountBackend` |
| Пристрої, історія, пароль, вихід | `SessionsController` | `SessionsBackend` |
| Біометричне блокування | `BiometricLockController` | (платформа) |

## 4. Екрани й вигляд

```dart
LoginScreen(
  controller: login,
  strings: AuthStrings.forLocale(locale.languageCode),      // en/uk/pl/de/cs
  slots: const AuthSlots(),                                  // свої кнопки/поля: див. нижче
  onSuccess: () => context.go('/home'),
  onForgotPassword: () => context.push('/reset'),
  onRegister: () => context.push('/register'),
  extras: [SocialButtons(controller: social, onSuccess: ..., onTermsRequired: showTermsThenRetry)],
)
```

**Свій дизайн:** передайте `AuthSlots(scaffold:, field:, primaryButton:, secondaryButton:, error:)`. Логіка при цьому
не змінюється. Якщо дизайн сильно відрізняється, візьміть лише контролери й намалюйте екрани самі.

**Свої тексти.** Усі рядки, зокрема помилки, лежать за ключами: `error.<AuthErrorCode>` (наприклад `error.unauthorized`),
`field.<FieldError>` (`field.emailInvalid`) і назва властивості для решти (`loginTitle`). Перевизначайте окремі, решта лишається
перекладеною (запасна мова англійська):

```dart
AuthStrings.forLocale('uk', overrides: {
  'error.unauthorized': 'Невірний логін або пароль',
  'loginTitle': 'З поверненням',
});
```

Повний список ключів: `authStringKeys`. Або реалізуйте `AuthStrings` поверх свого `.arb`.

## 5. Маршрутизація

Пакет не знає про роутер. Підключайте колбеками:

- `onSuccess` на вході → на головний екран.
- Після реєстрації → `VerifyEmailScreen`.
- `onSessionExpired` → на логін.
- `TermsReacceptScreen` показуйте, коли `TermsReacceptController.needsReaccept` (перевіряйте після входу й при старті).
- Захищені маршрути: `redirect` за наявністю токена в `SessionStorage`.

## 6. Режим «лінк» і deep links

Для верифікації й скидання за посиланням (`?token=`) налаштуйте deep link (наприклад, пакет `app_links` або
`go_router`), прочитайте `token` і створіть `VerifyEmailController(strategy: LinkVerify(token: token))`; для скидання
пароля `ResetPasswordController()..startWithToken(token)`. Бекенд має бути в режимі `verification: 'link'`.

## 7. Соціальний вхід

```dart
final source = PlatformSocialSource(googleServerClientId: webClientId);        // Web client id, не Android
final social = SocialSignInController(backend: backend, source: source);
```

- **Google:** Web client id ставите в `serverClientId`, його ж бекенд має в `GOOGLE_AUDIENCES`. SHA-1 обох збірок додайте
  у Firebase і Google Cloud (див. CLAUDE.md проєкту).
- **Apple:** Capability «Sign in with Apple» в Xcode, bundle id в `APPLE_AUDIENCES` на бекенді. Nonce генерується
  автоматично. Показуйте кнопку лише на iOS/macOS: `SocialButtons(showApple: Platform.isIOS)`.
- **Новий акаунт:** бекенд відповідає `termsRequired`. `SocialButtons.onTermsRequired` показує документи (`LegalScreen`),
  після згоди повторіть вхід: `social.signInWithGoogle(acceptedVersions: versions)`.

## 8. Біометричне блокування

```dart
final bio = BiometricLockController(
  authenticator: LocalAuthAuthenticator(),
  store: SecureBiometricPreferenceStore(),
  gracePeriod: const Duration(seconds: 30),
);
await bio.init();

// життєвий цикл:
class _Root extends State with WidgetsBindingObserver {
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused) bio.onPaused();
    if (s == AppLifecycleState.resumed) bio.onResumed();
  }
}

MaterialApp(builder: (c, child) => BiometricGate(controller: bio, child: child!));
```

iOS: ключ `NSFaceIDUsageDescription` в `Info.plist`. Android: `USE_BIOMETRIC` і `FlutterFragmentActivity`.
Увімкнути блокування можна лише після успішного скану, тож користувач не зачиниться сам.

## 9. Видалення акаунта й експорт

```dart
AccountScreen(
  controller: account,
  locales: const ['uk', 'en', 'pl', 'de', 'cs'],
  biometric: bio,
  socialSource: source,                       // потрібен для акаунтів без пароля
  reauthProvider: SocialProviderKind.google,
  onExport: (data) => shareJson(data),        // збережіть чи поділіться файлом
  onDeleted: (date) {
    if (date != null) showDialog(... strings.deletionScheduledMessage(date) ...);
    signOutAndLeave();
  },
)
```

З пільговим періодом `date` не `null`: покажіть дату й скажіть, що вхід до неї скасує видалення. Після відновлення
спрацьовує `onDeletionCancelled`.

## 9a. Згоди, «що змінилось», способи входу (0.6.0)

**Згоди за категоріями.** До входу (банер при першому запуску) використовуйте `AnonymousConsentBackend`:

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
// після входу: signedIn = ConsentController(backend: backend); await signedIn.claimAfterSignIn();
// умовно вмикайте SDK: if (consent.isAllowed('analytics')) analytics.enable();
```

`isAllowed` бачить лише збережений вибір, не чернетку. Список категорій і обов'язкових задає бекенд (`ConsentService`).

**Повторне прийняття.** `TermsReacceptScreen` сам показує «що змінилось» і кнопку «Пізніше», доки строк не минув.
Запам'ятайте «пізніше» на сесію (`onPostponed`) і не показуйте екран знову до наступного запуску. Коли `controller.blocking`
true, не пускайте далі, поки користувач не прийме.

**Способи входу.** `AccountScreen` показує «Способи входу», дозволяє задати пароль акаунту Google/Apple й відключити
провайдера (бекенд не дасть лишити акаунт без жодного способу входу: помилка `lastLoginMethod`).

**Блокування входу.** `FlowController.retryAfter` дає тривалість для зворотного відліку; екрани показують її самі.

## 9b. Запрошення (0.7.0)

```dart
final inv = kit.invitations();
await inv.loadMine();                                   // що мені надіслали: inv.mine
await inv.accept(id);  await inv.decline(id);
await inv.invite(scopeType: 'home', scopeId: homeId, email: email, role: 'member');
await inv.loadSent(scopeType: 'home', scopeId: homeId); // надіслані: inv.sent (є expired)
await inv.cancel(id);
```

Екрана в пакеті немає: список запрошень у кожного застосунку свій. Помилки: `invitationClosed`, `invitationExpired`,
`alreadyMember`, `forbidden`, `rateLimited` (ліміт на добу) мають тексти п'ятьма мовами. `Invitation.emailSent == false`
не помилка: запрошення чинне й видне адресату в застосунку.

## 10. Тести

Контролери тестуються без мережі через фейки портів (`test/fakes.dart` у репо як зразок). Для інтеграційної
перевірки з справжнім бекендом: запустіть `contract-server` з `server/` і запустіть тести `auth_kit_dio`
з `AUTH_KIT_E2E_URL` (див. README обох репо).

## 11. Контрольний список

- [ ] Усі три пакети з однаковим `ref`.
- [ ] `device.id` стабільний між запусками (зберігається, а не генерується щоразу): від нього залежать листи про новий пристрій.
- [ ] Жодного логування тіла запитів і заголовків авторизації.
- [ ] `onSessionExpired` веде на логін і чистить стан застосунку.
- [ ] Переклади: `AuthStrings.forLocale` або свої, усі ключі присутні (тест у пакеті перевіряє вбудовані).
- [ ] Google/Apple налаштовані (client id, SHA-1, capability), перевірено на справжньому пристрої.
- [ ] iOS/Android дозволи для біометрії.
- [ ] Показано `TermsReacceptScreen`, якщо `needsReaccept`.

## 12. Часті питання

**`version solving failed ... auth_kit_dio from git is forbidden`.** Різні `ref` у `auth_kit`, `auth_kit_dio`,
`auth_kit_platform`. Зробіть однаковими.

**Після входу одразу 401.** `baseUrl` без схеми чи годинник пристрою сильно відстає (JWT має допуск 5 секунд);
перевірте також, що `DioAuthBackend` отримав той самий `Dio`, який ви використовуєте далі.

**Google повертає `null`.** Користувач закрив вікно (це не помилка), або `serverClientId` не Web client id.

**Лист «новий пристрій» на кожен вхід.** `device.id` генерується заново при кожному запуску. Збережіть його.

**Нові поля `AuthSlots.field` не збираються.** Підпис поля розширено (`autofillHints`, `textInputAction`, `showLabel`,
`hideLabel`); оновіть свій builder.
