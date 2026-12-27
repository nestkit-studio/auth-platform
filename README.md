# auth-platform

Спільні auth- і legal-потоки для наших застосунків: вхід, реєстрація, підтвердження пошти, скидання пароля, Google/Apple,
біометрія, сесії, політики й згоди, видалення й експорт даних, запрошення, нагадування. Один контракт, дві частини:

| Папка | Що | Пакет |
|---|---|---|
| [`server/`](server/README.md) | NestJS, не залежить від ORM (порти й адаптери). Контракт: [`server/docs/CONTRACT.md`](server/docs/CONTRACT.md) | `auth-core` |
| [`flutter/`](flutter/README.md) | Контролери без UI, готові екрани з підміною вигляду й текстів, Dio-адаптер, платформні плагіни | `auth_kit`, `auth_kit_dio`, `auth_kit_platform` |

Версія одна на весь репо (`scripts/release.sh X.Y.Z`, тег `vX.Y.Z`).

## Підключення

Репо приватне: у CI й Docker потрібен доступ (PAT або deploy key).

```bash
# NestJS (у pnpm-workspace.yaml: allowBuilds: { auth-core: true })
pnpm add "github:nestkit-studio/auth-platform#v0.9.0&path:/server"
```

```yaml
# Flutter: усі три `ref` однакові
dependencies:
  auth_kit:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter }
  auth_kit_dio:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.9.0, path: flutter/packages/auth_kit_dio }
```

Покроково: [`server/docs/INTEGRATION.md`](server/docs/INTEGRATION.md) і [`flutter/docs/INTEGRATION.md`](flutter/docs/INTEGRATION.md).
Що вже є: `server/docs/FEATURES.md`, `flutter/docs/FEATURES.md`. Плани: `server/docs/PLAN.md`, `flutter/docs/PLAN.md`.

## Перевірка обох частин разом

```bash
cd server && pnpm install && pnpm test && pnpm build
PORT=4010 ACCESS_TTL=2 node dist/testing/contract-server.js &                 # справжній сервер на in-memory сторах
PORT=4011 DELETION_GRACE_MS=2592000000 node dist/testing/contract-server.js &
cd ../flutter && flutter test && cd packages/auth_kit_dio \
  && AUTH_KIT_E2E_URL=http://127.0.0.1:4010 AUTH_KIT_E2E_GRACE_URL=http://127.0.0.1:4011 flutter test
```

Зміна контракту робиться одним комітом: `server/docs/CONTRACT.md`, сервер, клієнт і наскрізні тести разом.
