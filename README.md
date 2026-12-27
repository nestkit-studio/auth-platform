# auth-platform

Shared auth and legal flows for our apps: sign-in, registration, email confirmation, password reset, Google/Apple, biometrics,
sessions, legal documents and consents, account deletion and data export, invitations, reminders. One contract, two parts:

| Folder | What | Package |
|---|---|---|
| [`server/`](server/README.md) | NestJS, ORM-agnostic (ports and adapters). Contract: [`server/docs/CONTRACT.md`](server/docs/CONTRACT.md) | `auth-core` |
| [`web/`](web/README.md) | Dependency-free TypeScript client for browsers and Node: sign-in, refresh, two-step sign-in, legal, consents, invitations | `auth-client` |
| [`flutter/`](flutter/README.md) | Headless controllers, ready-made skinnable screens, a Dio adapter, platform plugins | `auth_kit`, `auth_kit_dio`, `auth_kit_platform` |

One version for the whole repo (`scripts/release.sh X.Y.Z`, tag `vX.Y.Z`).

## Install

The repo is private: CI and Docker need access (a PAT or a deploy key).

```bash
# NestJS (pnpm-workspace.yaml needs: allowBuilds: { auth-core: true })
pnpm add "github:nestkit-studio/auth-platform#v0.10.2&path:/server"
```

```bash
# Web (pnpm-workspace.yaml needs: allowBuilds: { auth-client: true })
pnpm add "github:nestkit-studio/auth-platform#v0.10.2&path:/web"
```

```yaml
# Flutter: all three `ref` values must be the same
dependencies:
  auth_kit:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.10.2, path: flutter }
  auth_kit_dio:
    git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.10.2, path: flutter/packages/auth_kit_dio }
```

Step by step: [`server/docs/INTEGRATION.md`](server/docs/INTEGRATION.md) and [`flutter/docs/INTEGRATION.md`](flutter/docs/INTEGRATION.md).
What is already there: `server/docs/FEATURES.md`, `flutter/docs/FEATURES.md`. Plans: `server/docs/PLAN.md`, `flutter/docs/PLAN.md`.

## Testing both parts together

```bash
cd server && pnpm install && pnpm test && pnpm build
PORT=4010 ACCESS_TTL=2 node dist/testing/contract-server.js &                 # a real server on in-memory stores
PORT=4011 DELETION_GRACE_MS=2592000000 node dist/testing/contract-server.js &
cd ../web && AUTH_CLIENT_E2E_URL=http://127.0.0.1:4010 pnpm test   # includes end-to-end tests
cd ../flutter && flutter test && cd packages/auth_kit_dio \
  && AUTH_KIT_E2E_URL=http://127.0.0.1:4010 AUTH_KIT_E2E_GRACE_URL=http://127.0.0.1:4011 flutter test
```

A contract change is one commit: `server/docs/CONTRACT.md`, the server, the client and the end-to-end tests together.

## Documentation language

The docs are in English. The Ukrainian summary below is the only Ukrainian text.

---

## Коротко українською

Спільні потоки auth і legal для наших застосунків: вхід, реєстрація, підтвердження пошти, скидання пароля, Google/Apple,
біометрія, сесії, політики й згоди, видалення й експорт даних, запрошення, нагадування. Репо містить дві частини з одним
контрактом: `server/` (NestJS, пакет `auth-core`) і `flutter/` (пакети `auth_kit*`). Версія одна на весь репо.

- Підключення: команди вгорі. Репо приватне, збірці потрібен токен (PAT або deploy key).
- Покроково: `server/docs/INTEGRATION.md` і `flutter/docs/INTEGRATION.md`.
- Зміна контракту робиться одним комітом разом із сервером, клієнтом і наскрізними тестами.
- Робочі проєкти не чіпати без прямої команди.
