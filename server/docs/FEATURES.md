# auth-core: що вже є

Стан на 2026-12-27, версія 0.9.0 (монорепо `auth-platform`, одна версія з `flutter/`). Це довідник «що пакет вміє зараз». План і те, що ще не зроблено,
дивись у `PLAN.md`, контракт ендпоінтів у `CONTRACT.md`.

NestJS-пакет без залежності від ORM. Усе, що торкається БД, пошти чи сесій, іде через порти, які
реалізує проєкт (або готові адаптери з підшляхів нижче).

## Підшляхи імпорту

| Імпорт | Що всередині |
|---|---|
| `auth-core` | `AuthService`, `LegalService`, `LegalAdminService`, `ConsentService`, `OneTimeTokenService`, `SessionService`, `AuthCoreModule`, DTO, помилки, тексти помилок, рендер легалу, усі порти |
| `auth-core/http` | Контролери (`/auth`, `/me`, `/legal`, `/consents`, за бажанням `/admin/legal`), `JwtSessionIssuer`, guard, фільтр помилок, тексти помилок, rate limit |
| `auth-core/typeorm` | Схеми таблиць і стори під TypeORM (токени, throttle, сесії, журнал входів, legal і його адмінка, згоди, токени провайдерів) |
| `auth-core/hashers` | `BcryptHasher`, `Argon2Hasher`, `LegacyAwareHasher`, `HibpBreachChecker` |
| `auth-core/social` | `GoogleVerifier`, `AppleVerifier`, `AppleOAuthClient`, `EncryptingSocialTokenStore` |
| `auth-core/mail` | Шаблони листів, `TemplatedMailPort`, `ResendTransport`, `NodemailerTransport` |
| `auth-core/testing` | In-memory порти й `startContractServer` для тестів |

Peer-залежності: `@nestjs/common`, `@nestjs/core`, `class-validator`, `class-transformer`. Необов'язкові:
`typeorm`, `jose`, `bcrypt`/`bcryptjs`, `argon2`.

## AuthService

Реєстрація, вхід, підтвердження пошти, пароль, соціальний вхід, дані акаунта.

| Метод | Що робить |
|---|---|
| `register` | Перевіряє пароль, згоду на документи, створює користувача, шле код або лінк. Опція `hideRegisteredEmails` не видає, що пошта зайнята |
| `login` | Lockout за email, однаковий час для відсутнього користувача, журнал, лист «новий пристрій», видача сесії |
| `verifyEmailWithCode` / `verifyEmailWithToken` | Режим «код» і режим «лінк», повертає сесію |
| `resendVerification`, `forgotPassword` | Відповідають одразу, відправка й cooldown у фоні, не видають, чи є email |
| `verifyResetCode` → `resetPassword` | Код → короткий `resetToken` → новий пароль; скидає всі сесії |
| `changePassword` | Перевіряє поточний, скидає інші сесії, повертає нову сесію |
| `socialLogin` | Google/Apple, nonce, об'єднання лише за підтвердженою поштою, згода для нового акаунта, обмін коду Apple |
| `requestEmailChange` → `confirmEmailChange` | Код на нову адресу, лист-сповіщення на стару, потрібне підтвердження особи |
| `me`, `updateProfile` | Профіль без хешу, зміна мови з перевіркою списку |
| `exportData` | JSON `auth-core.export/1`: профіль, провайдери, історія згод, історія входів, дані проєкту; без хешів і токенів; опційно з підтвердженням особи |
| `deleteAccount` | Пароль або свіжий id-токен; з `deletionGraceMs` лише планує стирання (сесії скасовано, лист з датою), без нього стирає одразу |
| `purgeDueDeletions` | Стирає акаунти, у яких вийшов строк: хуки чистки, відкликання токена Apple, ізоляція збоїв, ліміт пачки. Запускати за розкладом |
| `setPassword`, `loginMethods`, `unlinkProvider` | Пароль для акаунта Google/Apple, способи входу, відв'язування провайдера без втрати останнього способу входу |
| `recentLogins`, `logout`, `logoutAll` | Історія входів, вихід з пристрою чи звідусіль |
| `idle` | Чекає фонових завдань (для тестів і graceful shutdown) |

Опції: режим верифікації (`code`/`link`), TTL, cooldown, ліміти спроб і тривалість блокування, мінімум
і максимум пароля, список мов, вхід без підтвердженої пошти, `requireReauthForPasswordless`, `deletionGraceMs`,
`requireReauthForExport`, `hideRegisteredEmails`.

## Інші сервіси

- **`OneTimeTokenService`**: цифрові коди й токени для лінків, у БД лише HMAC-хеш із pepper, TTL, ліміт
  спроб, видалення після перевірки, час видачі для cooldown.
- **`SessionService`**: refresh-токени з ротацією, скасування «родини» при повторному використанні,
  вікно `reuseGraceMs` для подвійного запиту, список пристроїв, вихід з одного/інших/усіх, `isActive`.
- **`LegalService`**: чинні документи (з `effectiveDate`), читання з запасною мовою `en`, «що прийняти знову» з урахуванням
  суттєвості, строку й блокування, прийняття лише поточної версії, `missingRequired` для реєстрації.
- **`LegalAdminService`**: огляд, версії, чернетка → публікація, хук `onPublished`.
- **`ConsentService`**: згоди за категоріями, журнал, перенос вибору з пристрою в акаунт.
- **`InvitationService`** (0.8.0): запрошення людини за email в об'єкт проєкту (дім, сім'я, команда). Строк, одноразовість, ліміт на добу,
  один лист на адресу в об'єкті, відповідь лише від адресата з підтвердженою поштою, відкат у `pending`, якщо приєднання не вдалося,
  недійсність запрошення, коли той, хто запросив, втратив право. Усе доменне дає `InvitationHandler` на кожен `scopeType`.
- **`NudgeService`** (0.8.0): нагадування про незавершені кроки. Правила (`NudgeRule`) обирають кандидатів і надсилають, сервіс веде
  ліміт повторів, паузу, одне нагадування на людину за запуск, відкат при збої й відсів тих, хто не погодився (`allow`). Готове правило
  `verifyEmailRule`: свіжий код чи посилання в окремому листі `verify-reminder`. Запуск з cron проєкту: `await nudges.run()`.
- **`AuthCoreModule`**: `forRoot` / `forRootAsync` збирає `LegalService` і `OneTimeTokenService` над стораами проєкту.

## HTTP-шар (`auth-core/http`)

Підключається через `AuthHttpModule.forRoot({ imports: [...] })`, де імпортований модуль експортує
`AuthService`, `JwtSessionIssuer` і (за бажанням) `LegalService`.

| Група | Маршрути |
|---|---|
| `/auth` | `register`, `login`, `verify-email`, `resend-verification`, `forgot-password`, `verify-reset-code`, `reset-password`, `google`, `apple`, `refresh`, `logout`, `logout-all`, `change-password` |
| `/me` | `GET`, `PATCH`, `DELETE`, `POST export`, `sessions`, `sessions/:familyId`, `sessions/revoke-others`, `logins`, `email`, `email/confirm`, `login-methods`, `password`, `identities/:provider`, `legal-status`, `accept-terms` |
| `/me/consents` | `GET`, `PUT`, `DELETE`, `history`, `claim` |
| `/consents` | `GET`, `PUT` до входу за `X-Device-Id` |
| `/legal` | список, документ за типом й мовою (`format=rich` для блоків), `/:type/page` (HTML) |
| `/admin/legal` | лише з `legalAdmin.authorize`: огляд, версії, чернетка, публікація, видалення чернетки |

Також: `JwtSessionIssuer` (access JWT із `sid` + refresh з ротацією, опційна перевірка живої сесії),
`AccessTokenGuard` і `@CurrentAuth()`, `AuthExceptionFilter` (відповідь `{ reason, retryAfter?, message? }`, 500 без деталей),
`RateLimitGuard` з правилами за IP, валідація DTO (`whitelist`, ліміти довжин), `X-Device-Id`/`X-Device-Name`
у контекст запиту.

## Порти

`UserStore`, `PasswordHasher`, `SessionIssuer`, `SocialVerifier`, `LoginThrottleStore`, `UserDataExporter`,
`AccountDeletionHook`, `PasswordBreachChecker`, `SocialTokenStore`, `AppleAuthClient`, `AuthEventSink`,
`LegalStore`, `LegalAdminStore`, `ConsentStore`, `InvitationStore`, `InvitationHandler`, `NudgeStore`, `UnverifiedUserSource`, `TokenStore`, `SessionStore`, `LoginAuditStore`, `MailPort`, `RateLimitStore`.

## Готові адаптери

- **TypeORM** (`auth-core/typeorm`): токени, throttle, сесії, журнал входів, документи legal (читання й адмінка), прийняття
  документів, згоди за категоріями (вибір і журнал), токени провайдерів, запрошення, лічильник нагадувань; схеми з префіксом `auth_core_`, `createAuthCoreEntities({ dateType })`.
  `migrations/postgres.sql` згенерований зі схем. Перевірено на sql.js і на Postgres 16.
- **Хешери:** bcrypt (або bcryptjs), argon2, перехід між алгоритмами без скидання паролів.
- **Google/Apple:** перевірка підпису, issuer, audience, терміну й nonce через `jose`.
- **Apple:** обмін `authorizationCode`, відкликання refresh-токена, ES256 client secret на 10 хвилин.
- **Шифрування:** токени провайдерів шифруються AES-256-GCM, прив'язані до `userId:provider`.
- **Пошта:** шаблони en/uk/pl/de/cs для `verify-email`, `reset-password`, `confirm-new-email`,
  `email-changed`, `new-device`, `account-exists`, `deletion-scheduled`, `deletion-cancelled`, `password-changed`, `invitation`, `verify-reminder`; екранування HTML, лише http(s)-посилання,
  захист від CR/LF в адресах; транспорти Resend і nodemailer.
- **Паролі на витік:** `HibpBreachChecker` за k-anonymity.

## Тести й інструменти

- 188 юніт- та інтеграційних тестів (HTTP наскрізно через supertest) і 7 на справжньому Postgres (`AUTH_CORE_PG_URL`, без змінної пропускаються).
- `contract-server`: живий HTTP-сервер на in-memory сторах для перевірки клієнтів. Flutter-адаптер
  проганяє проти нього 14 наскрізних сценаріїв (згоди, способи входу, блокування, сесії, пільгове видалення, експорт).
- `scripts/gen-sql.js` генерує міграцію Postgres зі схем.

## Безпекові властивості

Детальна таблиця загроз і захистів: розділ «Безпека» в `README.md`.

## Легал v2 (0.7.0)

- Документ складається з розділів і блоків: текст, список, підзаголовок, таблиця, виділення. Старим клієнтам
  віддається плоский текст (`toPlainParagraphs`), новим `format=rich`.
- Версія діє з `effectiveDate`: до неї її не видно й не просять приймати (можна публікувати наперед).
- **Суттєва / несуттєва зміна** (`material`), **строк на прийняття** (`graceDays` + `requiredBy` + `blocking`),
  **що змінилось** (`changeSummary`).
- **Адмінка:** `LegalAdminService` (огляд, версії, чернетка, публікація, видалення чернетки, хук `onPublished` для
  розсилки) і `/admin/legal`, який вмикається лише явно (`legalAdmin.authorize`).
- **Публічна сторінка** `/legal/:type/page` і `renderLegalPage`/`renderLegalFragment` для вбудовування.
- **Імпорт з Markdown** (`legalSectionsFromMarkdown`), валідація блоків (`validateSections`).

## Згоди за категоріями (0.7.0)

`ConsentService`: категорії (обов'язкові й за вибором), opt-in за замовчуванням, відкликання, журнал змін,
вибір до входу за пристроєм і перенос в акаунт (`claim`). Входить в експорт даних і стирається з акаунтом.
`isAllowed(subject, category)` для умовного ввімкнення аналітики й реклами. TypeORM-сховище й міграція.

## Способи входу (0.7.0)

`setPassword` для акаунтів Google/Apple, `loginMethods`, `unlinkProvider` (не дозволяє лишити акаунт без входу,
відкликає токен Apple), лист «пароль змінено» на п'яти мовах, `Retry-After` для блокування входу, cooldown і rate limit.

## Тексти помилок за ключем

Відповідь про помилку несе ключ `reason`. `DEFAULT_ERROR_MESSAGES` (тип `Record<ErrorReason, string>`: нова причина без тексту
не збереться) містить англійські тексти за цими ключами. `AuthHttpModule.forRoot({ errorMessages: true })` додає `message`;
`errorMessages: { invalid_credentials: 'Невірна пошта або пароль.' }` перевизначає окремі ключі, решта лишається англійською.
Без опції `message` не додається: клієнт, як Flutter-кіт, перекладає сам. `errorMessage(reason, overrides)` доступна й окремо.

## Пільгове видалення й експорт

- `deletionGraceMs` (0 = стирати одразу). Планування не продовжується повторним запитом. Вхід паролем або через Google/Apple
  до дати скасовує видалення, повертає `deletionCancelled: true` і шле лист. Після дати вхід закритий, навіть якщо стирання ще не відбулося.
- Листи `deletion-scheduled` і `deletion-cancelled` на п'яти мовах.
- `UserStore` отримав `scheduleDeletion`, `cancelDeletion`, `findDueForDeletion`, необов'язковий `listIdentities`;
  `AuthUser.deletionDueAt`. `LegalStore.listConsents` (реалізований у TypeORM) дає історію згод для експорту.
- Підтвердження особи для планування те саме, що для видалення одразу (пароль або свіжий id-токен).
- Верифікація пошти тепер потрапляє в історію входів (метод `verify`).

## Відомі межі

- Rate limit і cooldown за замовчуванням у пам'яті процесу (для кількох інстансів потрібне спільне сховище для rate limit).
- `UserStore` пише проєкт: у кожного своя таблиця користувачів. Prisma-стораів немає.
- Немає 2FA, passkeys, входу без пароля, захисту від ботів. Розклад для `purgeDueDeletions` проєкт налаштовує сам (наприклад, `@nestjs/schedule`).
- CI-файл лежить локально, не запушений (токен `gh` без scope `workflow`).
- Зовнішнього аудиту безпеки не було.
