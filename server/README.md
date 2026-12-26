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
| Порти | `LegalStore`, `TokenStore`, `MailPort` |

## Підключення

```ts
const legal = new LegalService(new TypeOrmLegalStore(dataSource), {
  requiredTypes: ['terms', 'privacy'],
});
```

Контролери, ентіті й міграції лишаються в проєкті: пакет дає логіку, а не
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
