# auth_kit: що вже є

Стан на 2026-12-27, версія 0.9.0 (монорепо `auth-platform`, одна версія з `server/`). Це довідник «що пакети вміють зараз». План і незроблене: `PLAN.md`.
Бекенд-пара: `server/` (пакет `auth-core`, контракт у `server/docs/CONTRACT.md`).

Три Flutter-пакети в одному репо. Підпакети залежать від `auth_kit` за git-тегом, версії ведуться разом
(`scripts/release.sh`).

| Пакет | Залежності | Для чого |
|---|---|---|
| `auth_kit` | лише `flutter` | Контролери, порти, екрани, переклади |
| `packages/auth_kit_dio` | `auth_kit`, `dio` | Готовий бекенд на Dio, refresh, мапер помилок |
| `packages/auth_kit_platform` | `auth_kit`, `auth_kit_dio`, `local_auth`, `google_sign_in`, `sign_in_with_apple`, `flutter_secure_storage`, `crypto` | Обгортки над плагінами платформи |

`auth_kit` не залежить від `provider`, `riverpod`, `go_router`, `dio`: його можна підключити в проєкт з
будь-яким state management через тонкий адаптер.

## Контролери (`auth_kit`)

Усі на `ChangeNotifier`, стан `FlowStatus` + `AuthErrorCode`, безпечні після `dispose`.

| Контролер | Що робить |
|---|---|
| `LoginController` | Перевірка полів до запиту, `FieldError`, вхід |
| `RegisterController` | Поле за полем: email, довжина пароля, збіг, згода; передає мову й прийняті версії |
| `VerifyEmailController` | Режими `CodeVerify` і `LinkVerify`, cooldown повторної відправки |
| `ResetPasswordController` | Email → код → новий пароль, або одразу з токеном із лінка |
| `SocialSignInController` | Google/Apple, закрите вікно не помилка, повтор із `acceptedVersions` після `termsRequired` |
| `BiometricLockController` | Блокування, вмикання лише після успішного скану, grace-період у фоні |
| `AccountController` | Профіль, мова, зміна email, експорт, видалення (пароль або `SocialProof`); `scheduledDeletion` показує дату стирання, якщо є пільговий період; способи входу: `loginMethods`, `setPassword` для акаунта Google/Apple, `unlinkProvider` |
| `SessionsController` | Пристрої, історія входів, вихід з одного/інших/усіх, зміна пароля |
| `LegalController` | Список і читання документа (блоки: текст, список, підзаголовок, таблиця, виділення) |
| `TermsReacceptController` | Що прийняти знову, прийняти, відхилити; під час пільгового періоду `canPostpone`/`postpone` («пізніше»), `blocking`, `requiredBy`, що змінилось |
| `ConsentController` | Згоди за категоріями (аналітика, реклама, маркетинг): чернетка в екрані, `save`, `acceptAll`, `rejectAll`, `isAllowed`, перенос після входу (`claimAfterSignIn`) |

Допоміжне: `AuthNonce.generate()`, `AuthValidators`, `SocialIdToken`, `AppleCredential`, `SocialProof`,
`AccountProfile`, `SessionInfo`, `LoginRecord`.

## Порти

`VerificationBackend`, `PasswordResetBackend`, `LegalBackend`, `CredentialsBackend`, `SocialBackend`,
`AccountBackend`, `SessionsBackend` (бекенд); `SocialCredentialSource`, `BiometricAuthenticator`,
`BiometricPreferenceStore` (платформа). Додаток реалізує лише потрібні. Помилки передаються як
`AuthKitException(AuthErrorCode)`: `network`, `invalidCode`, `expiredCode`, `rateLimited`, `unauthorized`,
`validation`, `notFound`, `conflict`, `emailNotVerified`, `termsRequired`, `reauthRequired`,
`passwordBreached`, `unknown`.

## Екрани й вигляд

Готові на Material: `LoginScreen`, `RegisterScreen`, `VerifyEmailScreen`, `ResetPasswordScreen`,
`LegalScreen` + `LegalDocumentView`, `TermsReacceptScreen`, `SocialButtons`, `SecurityScreen`,
`AccountScreen` (з розділом «Способи входу»), `ConsentScreen`, `BiometricGate`.

- **`AuthSlots`** замінює scaffold, поле, кнопки й показ помилки. Логіка не змінюється.
- **Перевизначення за ключем:** `AuthStrings.forLocale('uk', overrides: {'error.unauthorized': '...'})`, ключі в `authStringKeys`.
- **`AuthStrings`**: `AuthStrings.forLocale('uk')` для en/uk/pl/de/cs, запасна English; або власна реалізація
  поверх свого `.arb`. Тест стежить, щоб у кожній мові були всі ключі.
- Поля пароля: перемикач показу, без підказок і автовиправлення, `autofillHints`, `AutofillGroup`.

## `auth_kit_dio`

- **`DioAuthBackend`** реалізує всі сім бекенд-портів за контрактом `auth-core`; заголовки `X-Device-Id`
  і `X-Device-Name`; токени з відповідей кладе в `SessionStorage`.
- **`AuthRefreshInterceptor`**: bearer-токен, на 401 один refresh на пачку паралельних запитів, повтор
  запиту один раз, не оновлює при 401 з іншою причиною (наприклад, невірний пароль), очищає сесію й
  викликає `onSessionExpired`, якщо refresh відхилено.
- **`mapDioError`**: `reason` з тіла відповіді, статус як запасний варіант; у помилці лишається лише
  `TransportCause(status, type)`, без тіла, заголовків і URL.
- `SessionStorage`, `MemorySessionStorage`, `TokenPair`.

## `auth_kit_platform`

`LocalAuthAuthenticator` і `SecureBiometricPreferenceStore` (біометрія), `SecureSessionStorage`
(keystore), `PlatformSocialSource` (Google/Apple; Apple отримує SHA-256 від nonce, бекенд сире значення,
`authorizationCode` передається для відкликання).

## Тести

- `auth_kit`: 95 (контролери, екрани, переклади, віджет-тести).
- `auth_kit_dio`: 26 + 14 наскрізних проти живого сервера `auth-core` (12 + 2: згоди, способи входу, блокування з `Retry-After`, пільгове видалення, експорт; без `AUTH_KIT_E2E_URL` і `AUTH_KIT_E2E_GRACE_URL` пропускаються).
- `auth_kit_platform`: 2.
- `flutter analyze` без зауважень у всіх трьох.

## Видалення й експорт

`deleteAccount` повертає дату остаточного стирання (або `null`, якщо стерто одразу); `AccountScreen.onDeleted(date)`
передає її додатку, який показує `strings.deletionScheduledMessage(date)`. `DioAuthBackend.onDeletionCancelled`
спрацьовує, якщо вхід скасував заплановане видалення (`strings.deletionCancelledNotice`). Експорт іде POST-ом,
бо бекенд може вимагати підтвердження особи; JSON віддається додатку через `onExport`.

## Легал v2, згоди, способи входу (0.6.0)

- `LegalDocumentView` малює всі типи блоків і позначку «ще не перекладено»; старий бекенд без блоків працює (абзаци стають текстом).
- `TermsReacceptScreen` показує «що змінилось», останню дату прийняття й кнопку «Пізніше», доки строк не минув.
- `ConsentScreen` і `ConsentController`: за замовчуванням усе вимкнено, «Відхилити все» так само просте, як «Прийняти все».
  До входу згоди ведуться за пристроєм (`AnonymousConsentBackend`), після входу переносяться (`claimAfterSignIn`).
- `AuthKitException.retryAfter` і `FlowController.retryAfter`: екрани показують «Спробуйте через N с» після блокування чи ліміту.
- Нові коди: `lastLoginMethod`. Нові рядки перекладені на п'ять мов.

## Конфіг, футер, банер, посилання, запрошення (0.7.0)

- **`AuthKitConfig` → `AuthKit`** (`auth_kit_dio`): адреса, шляхи (`AuthEndpoints`: префікс і перевизначення окремих маршрутів), заголовки,
  хук для `Dio`, тексти, довжина пароля, схема OAuth, типи документів футера. `build()` дає фабрики всіх контролерів, `strings`, `links`, `pendingRedirect`.
- **`LegalFooter`** («Продовжуючи, ви погоджуєтесь з: …» і посилання), **`VerifyEmailBanner`** + `ResendVerificationController` (пауза між листами).
- **`PendingRedirect`** (повернення після входу, лише шляхи всередині застосунку) і **`AuthLinkParser`** (`EmailTokenLink` для підтвердження пошти й
  скидання пароля, `OAuthCallback` для колбека з браузера; токени лише з фрагмента).
- **`InvitationsController`** + порт `InvitationsBackend`: отримані й надіслані запрошення, прийняти/відхилити/скасувати; помилки
  `invitationClosed`, `invitationExpired`, `alreadyMember`, `forbidden`.

## Відомі межі

- Google, Apple й біометрія не перевірені на справжніх пристроях: лише компіляція й фейки.
- Немає example-застосунку, голден-тестів, перевірки доступності (Semantics), хелпера для deep link
  у режимі «лінк».
- Google 7 приймає nonce лише при `initialize`, тому для Google він необов'язковий.
- `UserStore`-подібної частини немає: це бекенд-справа.
