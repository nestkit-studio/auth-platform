# auth-platform

One library for the auth and legal flows of our apps: sign-in, registration, email confirmation, password reset, Google/Apple, biometrics, sessions,
two-step sign-in, legal documents and consents, account deletion and data export, invitations, reminders. One repository, one version, one contract,
one name in every ecosystem:

| Where you use it | Install | Import |
|---|---|---|
| NestJS server | `pnpm add "github:nestkit-studio/auth-platform#v0.19.1"` | `auth-platform`, `auth-platform/http`, `auth-platform/typeorm`, `auth-platform/mail`, ... |
| Web (Nuxt, Vue, React, Node) | the same command | `auth-platform/client` |
| Flutter | `auth_platform: { git: { url: https://github.com/nestkit-studio/auth-platform.git, ref: v0.19.1 } }` | `package:auth_platform/auth_platform.dart` |

The repo is private: CI and Docker need access (a PAT or a deploy key). pnpm needs `allowBuilds: { auth-platform: true }` in `pnpm-workspace.yaml`
(the package builds itself on install). The npm package marks every peer dependency optional, so a web app that imports only `auth-platform/client`
does not pull in NestJS or TypeORM.

## What is where

| Folder | What |
|---|---|
| `server/` | The NestJS part: services, HTTP controllers, ports, TypeORM stores, mail templates, the in-memory contract server |
| `web/` | The dependency-free TypeScript client (published as `auth-platform/client`) |
| `lib/`, `test/` | The Flutter package: headless controllers, skinnable screens, a Dio backend with one-object setup, platform adapters |
| `migrations/` | Ready SQL for the `auth_core_*` tables |
| `examples/email/` | A complete, tested email design to copy into your project (not part of the package): the library sends events, your project owns how emails look |
| `docs/` | The contract (`CONTRACT.md`) and, per part, `docs/server`, `docs/flutter`, `docs/web`: README, FEATURES, INTEGRATION, PLAN |

What it covers: [`docs/CAPABILITIES.md`](docs/CAPABILITIES.md). Security review, residual risks and the deployment checklist: [`docs/SECURITY.md`](docs/SECURITY.md). Coming from an older version or the old package names: [`docs/MIGRATING.md`](docs/MIGRATING.md). Start here: [`docs/CONTRACT.md`](docs/CONTRACT.md), then the integration guide of your part:
[server](docs/server/INTEGRATION.md), [Flutter](docs/flutter/INTEGRATION.md), [web](docs/web/README.md).
What is already there: [server](docs/server/FEATURES.md), [Flutter](docs/flutter/FEATURES.md). Plans: [server](docs/server/PLAN.md), [Flutter](docs/flutter/PLAN.md).

## Testing everything together

```bash
pnpm install && pnpm test                        # server (jest) and web client (node:test)
pnpm build                                       # dist/server and dist/client
PORT=4010 ACCESS_TTL=2 node dist/server/testing/contract-server.js &                 # a real server on in-memory stores
PORT=4011 DELETION_GRACE_MS=2592000000 node dist/server/testing/contract-server.js &
AUTH_E2E_URL=http://127.0.0.1:4010 AUTH_E2E_GRACE_URL=http://127.0.0.1:4011 pnpm run test:web
AUTH_E2E_URL=http://127.0.0.1:4010 AUTH_E2E_GRACE_URL=http://127.0.0.1:4011 flutter test     # unit tests plus the end-to-end ones
```

A contract change is one commit: `docs/CONTRACT.md`, the server, both clients and the end-to-end tests together.

## Documentation language

The docs are in English. The Ukrainian summary below is the only Ukrainian text.

---

## Коротко українською

Одна бібліотека для спільних потоків auth і legal наших застосунків: вхід, реєстрація, підтвердження пошти, скидання пароля, Google/Apple,
біометрія, сесії, двоетапний вхід, політики й згоди, видалення й експорт даних, запрошення, нагадування. Один репозиторій, одна версія,
одна назва скрізь:

- **npm** `auth-platform`: сервер на NestJS (`auth-platform`, `auth-platform/http`, …) і веб-клієнт (`auth-platform/client`) в одному пакеті.
- **Flutter** `auth_platform`: один пакет, один імпорт.
- Папки: `server/`, `web/`, `lib/` і `test/` (Flutter), `docs/`, `migrations/`.
- Зміна контракту робиться одним комітом разом із сервером, клієнтами й наскрізними тестами.
- Робочі проєкти не чіпати без прямої команди.
