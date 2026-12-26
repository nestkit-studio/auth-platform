# CLAUDE.md

NestJS-пакет `auth-core`. Дивись `README.md`, `docs/PLAN.md`, `docs/CONTRACT.md`.

## Правила

- Жодного ORM в залежностях (`typeorm`, `prisma`). Усе, що торкається БД,
  йде через порти в `src/ports/`. Пакет має працювати з TypeORM 0.3,
  TypeORM 1.1 і Prisma.
- `@nestjs/common`, `class-validator`, `class-transformer` лише як
  `peerDependencies` (діапазони), щоб не тягнути другу копію в проєкт.
- Сервіси без декораторів `@Injectable` і без DI-токенів: проєкт створює
  їх у своєму провайдері. Так пакет не прив'язаний до структури модулів.
- Виняток HTTP лише там, де це очевидно (`NotFoundException`,
  `BadRequestException`). Для одноразових токенів кидається
  `OneTimeTokenError` з `reason`, адаптер проєкту мапить на статус.
- Помилки API англійською (так працюють проєкт C і проєкт A: клієнт перекладає).
- Тести з in-memory реалізаціями портів, без моків-бібліотек.
- Пароль, токени й коди не логувати. У БД лише HMAC-хеш.

## Git

- Гілка за замовчуванням `main`.
- Commit messages англійською, без AI-атрибуції (трейлера співавторства
  і рядка "Generated with Claude Code").
- проєкт A не чіпати: це робочий проєкт, міграція лише за прямою командою.

## Команди

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```
