# auth-core

NestJS-блоки для auth і legal, які не залежать від ORM. Спільні для проєкт A,
проєкт B і проєкт C (Prisma / TypeORM 0.3 / TypeORM 1.1). Флаттер-пара:
`../auth-kit`.

Пакет не знає про таблиці. Зберігання йде через порти, які реалізує кожен
проєкт під свій ORM.

## Що є (0.1.0)

| Частина | Опис |
|---|---|
| `LegalService` | Список опублікованих документів, читання з fallback `en`, статус «що прийняти знову», прийняття з перевіркою актуальної версії |
| `OneTimeTokenService` | Одноразові коди (режим «код») і токени (режим «лінк»): HMAC-хеш із pepper, TTL, ліміт спроб, видалення після перевірки |
| DTO | `ForgotPasswordDto`, `VerifyResetCodeDto`, `ResetPasswordDto`, `VerifyEmailDto` (код або токен), `ResendVerificationDto`, `AcceptTermsDto` |
| Порти | `LegalStore`, `TokenStore`, `MailPort`, `UserStore`, `PasswordHasher`, `SessionIssuer`, `SocialVerifier`, `LoginThrottleStore`, `UserDataExporter`, `AccountDeletionHook` |
| `AuthService` | Реєстрація, вхід з lockout, верифікація (код/лінк), скидання й зміна пароля, Google/Apple з безпечним об'єднанням акаунтів, профіль, експорт даних, видалення акаунта |
| `SessionService` | Refresh-токени з ротацією та виявленням повторного використання (крадіжка → вся родина скасована), grace для подвійного запиту, список пристроїв, вихід з одного/інших/усіх |
| Журнал входів | `LoginAuditStore`: історія входів, лист «вхід з нового пристрою» (не для першого входу) |
| Зміна email | Код/лінк на нову адресу, лист-сповіщення на стару, пароль обов'язковий |
| `auth-core/typeorm` | Готові стори й `EntitySchema` (токени, throttle, сесії, журнал входів, legal + журнал згод), таблиці `auth_core_*` |
| `auth-core/hashers` | `BcryptHasher` (bcrypt або bcryptjs), `Argon2Hasher`, `LegacyAwareHasher` для переходу між алгоритмами |
| `auth-core/social` | `GoogleVerifier`, `AppleVerifier` (jose, перевірка підпису, issuer, audience, exp) |
| `AuthCoreModule` | `forRoot` / `forRootAsync`: збирає обидва сервіси над сторами проєкту |

## Встановлення

Репо приватне, пакет ставиться з git за тегом:

```json
"auth-core": "github:nestkit-studio/auth-core#v0.4.0"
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
