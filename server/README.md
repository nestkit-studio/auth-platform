# auth-core

NestJS-блоки для auth і legal, які не залежать від ORM. Спільні для наших
додатків (Prisma / TypeORM 0.3 / TypeORM 1.1). Флаттер-пара:
`../flutter`.

Пакет не знає про таблиці. Зберігання йде через порти, які реалізує кожен
проєкт під свій ORM.

> Підключення покроково: [`docs/INTEGRATION.md`](docs/INTEGRATION.md). Повний довідник «що вже є»: [`docs/FEATURES.md`](docs/FEATURES.md). Плани: `docs/PLAN.md`.

## Що є

| Частина | Опис |
|---|---|
| `LegalService` + `LegalAdminService` | Документи з блоками (таблиці, списки, виділення), чинність з дати, суттєва/несуттєва зміна, строк на прийняття, адмінка чернеток, публічна HTML-сторінка, імпорт з Markdown |
| `ConsentService` | Згоди за категоріями (аналітика, реклама, маркетинг): opt-in, відкликання, журнал, вибір до входу переноситься в акаунт |
| `InvitationService` | Запрошення за email в дім/сім'ю/команду: строк, ліміти, один лист на добу, відповідь лише від адресата з підтвердженою поштою. Доменну частину дає `InvitationHandler` проєкту |
| `NudgeService` | Нагадування про незавершені кроки (правило `verifyEmailRule` готове): повтори, паузи, одне на людину за запуск, відкат при збої |
| `OneTimeTokenService` | Одноразові коди (режим «код») і токени (режим «лінк»): HMAC-хеш із pepper, TTL, ліміт спроб, видалення після перевірки |
| DTO | `ForgotPasswordDto`, `VerifyResetCodeDto`, `ResetPasswordDto`, `VerifyEmailDto` (код або токен), `ResendVerificationDto`, `AcceptTermsDto` |
| Порти | `LegalStore`, `TokenStore`, `MailPort`, `UserStore`, `PasswordHasher`, `SessionIssuer`, `SocialVerifier`, `LoginThrottleStore`, `UserDataExporter`, `AccountDeletionHook` |
| `AuthService` | Реєстрація, вхід з lockout, верифікація (код/лінк), скидання й зміна пароля, Google/Apple з безпечним об'єднанням акаунтів, профіль, експорт даних, видалення акаунта |
| `SessionService` | Refresh-токени з ротацією та виявленням повторного використання (крадіжка → вся родина скасована), grace для подвійного запиту, список пристроїв, вихід з одного/інших/усіх |
| Журнал входів | `LoginAuditStore`: історія входів, лист «вхід з нового пристрою» (не для першого входу) |
| Зміна email | Код/лінк на нову адресу, лист-сповіщення на стару, пароль обов'язковий |
| `auth-core/typeorm` | Готові стори й `EntitySchema` (токени, throttle, сесії, журнал входів, legal і його адмінка, згоди, токени провайдерів), таблиці `auth_core_*` |
| `auth-core/hashers` | `BcryptHasher` (bcrypt або bcryptjs), `Argon2Hasher`, `LegacyAwareHasher` для переходу між алгоритмами |
| `auth-core/social` | `GoogleVerifier`, `AppleVerifier` (jose, перевірка підпису, issuer, audience, exp) |
| Видалення й експорт | Пільговий період з відновленням входом і `purgeDueDeletions`; експорт даних JSON (профіль, провайдери, згоди, входи, дані проєкту) |
| `auth-core/http` | Готові контролери `/auth/*`, `/me/*`, `/legal/*` за контрактом, `JwtSessionIssuer` (access JWT із `sid` + refresh з ротацією), `AccessTokenGuard`, `AuthExceptionFilter` (`{ reason, retryAfter?, message? }`, 500 без деталей; тексти англійською за ключем вмикаються опцією `errorMessages`), rate limit за IP, валідація з лімітами довжин |
| `auth-core/mail` | Листи 5 мовами (en/uk/pl/de/cs) з екрануванням і перевіркою схеми посилання, `TemplatedMailPort`, `ResendTransport`, `NodemailerTransport`, захист від header injection |
| `auth-core/testing` | In-memory порти для тестів проєктів |
| Безпека `AuthService` | Згода на документи при реєстрації й створенні соціального акаунта; пароль: мін. довжина, межа 72 байти (bcrypt), не дорівнює email, перевірка на витік (`HibpBreachChecker`); nonce для Google/Apple; відкликання токена Apple при видаленні; повторна автентифікація для акаунтів без пароля; cooldown у сховищі; відповіді без розкриття існування email; події без секретів |
| `AuthCoreModule` | `forRoot` / `forRootAsync`: збирає обидва сервіси над сторами проєкту |

## Встановлення

Репо приватне, пакет ставиться з git за тегом:

```json
"auth-core": "github:nestkit-studio/auth-platform#v0.9.0&path:/server"
```

`prepare` збирає `dist` під час встановлення. У Docker і CI потрібен доступ
до приватного репо: PAT або deploy key у secrets (`git config --global
url."https://x-access-token:$TOKEN@github.com/".insteadOf "https://github.com/"`).

## Підключення

```ts
@Module({
  imports: [
    AuthCoreModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      legalStore: TypeOrmLegalStore, // реалізація LegalStore під ваш ORM
      tokenStore: TypeOrmTokenStore, // реалізація TokenStore
      useFactory: (config: ConfigService) => ({
        legal: { requiredTypes: ['terms', 'privacy'] },
        tokens: { pepper: config.getOrThrow('AUTH_TOKEN_PEPPER') },
      }),
    }),
  ],
})
export class AuthModule {}
```

Далі `LegalService` і `OneTimeTokenService` інжектяться в контролери проєкту.

`UserStore` лишається вашим: у кожного проєкту своя таблиця користувачів. Решта
стораів береться готовою з `auth-core/typeorm` (додайте `authCoreEntities` у
DataSource і згенеруйте міграцію).

Контролери, ентіті користувача й міграції лишаються в проєкті: пакет дає логіку, а не
таблиці.

## Розробка

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

План, контракт і порядок підключення проєктів: `docs/PLAN.md`,
`docs/CONTRACT.md`.

## Безпека: що вмикається і де

| Загроза | Захист | Де |
|---|---|---|
| Перебір пароля | lockout за email + rate limit за IP | `AuthService`, `RateLimitGuard` |
| Перебір email | однакові відповіді й час, фонова відправка | `forgotPassword`, `resendVerification`, `login`; `hideRegisteredEmails` для реєстрації |
| Викрадений refresh-токен | ротація, при повторі скасовується вся «родина» | `SessionService` |
| Вкрадений access-токен після виходу | `checkSessionOnVerify: true` | `JwtSessionIssuer` |
| Повтор перехопленого id-токена | nonce (Apple обов'язковий) | `AppleVerifier` |
| Захоплення акаунта через соціальний вхід | об'єднання лише за підтвердженою поштою, пароль нападника знімається | `socialLogin` |
| Захоплення сесією | пароль або свіжий id-токен для зміни email і видалення | `ReauthProof` |
| Слабкі й витоківі паролі | політика + HIBP за k-anonymity | `assertPassword` |
| Витік бази | HMAC-хеші кодів і токенів, шифрування токенів Apple (AES-GCM) | `OneTimeTokenService`, `EncryptingSocialTokenStore` |
| Header/HTML injection у листах | перевірка CR/LF, екранування, лише http(s) | `auth-core/mail` |
| Витік деталей помилок | 500 без тексту | `AuthExceptionFilter` |

Налаштовує проєкт (пакет цього не робить сам): HTTPS і HSTS, `trust proxy` за балансувальником,
CORS, секрети (`JWT secret` ≥ 32 байти, pepper для токенів), спільне сховище для rate limit на
кількох інстансах, моніторинг подій `AuthEventSink`.

## Міграції

`migrations/postgres.sql` створено зі схем (`createAuthCoreEntities({ dateType: 'timestamptz' })`).
Додайте ті самі таблиці у свій інструмент міграцій. Тести на справжньому Postgres:
`AUTH_CORE_PG_URL=postgres://... pnpm test stores.pg`.

## Пільгове видалення: що налаштувати

```ts
new AuthService(deps, { verification: 'code', deletionGraceMs: 30 * 24 * 60 * 60_000 });

// раз на годину, наприклад через @nestjs/schedule:
@Cron(CronExpression.EVERY_HOUR)
purge() { return this.auth.purgeDueDeletions(); }
```

Реалізуйте в `UserStore` `scheduleDeletion`, `cancelDeletion`, `findDueForDeletion` (індекс за `deletionDueAt`).

## Перевірка контракту клієнтами

`dist/testing/contract-server.js` піднімає справжній HTTP-сервер на in-memory сторах (з `GET /__test/mail`,
щоб дістати код з листа). Клієнти проганяють проти нього наскрізний сценарій; Flutter-адаптер
(`flutter/packages/auth_kit_dio/test/contract_e2e_test.dart`) так і робить: реєстрація, верифікація,
прозорий refresh, сесії, зміна пароля й email, скидання, видалення.

```bash
pnpm build && PORT=4010 ACCESS_TTL=2 node dist/testing/contract-server.js
# в flutter/packages/auth_kit_dio:
AUTH_KIT_E2E_URL=http://127.0.0.1:4010 flutter test test/contract_e2e_test.dart
```

Той самий сервер і сценарій підійдуть для перевірки майбутньої Laravel-реалізації: клієнт не змінюється,
змінюється лише адреса.
