# CLAUDE.md

One library, `auth-platform`: the NestJS server (`server/`) and the TypeScript web client (`web/`) are one npm package; the Flutter package `auth_platform` is
`lib/` and `test/` at the repo root. The contract between them is `docs/CONTRACT.md`. Area rules: `server/CLAUDE.md`, `web/CLAUDE.md`, `lib/CLAUDE.md`.

## Layout

- `package.json`, `tsconfig*.json`, `pnpm-*`: the npm package (builds `dist/server` and `dist/client`; `exports` maps `auth-platform`, `auth-platform/http`, ..., `auth-platform/client`).
- `pubspec.yaml`, `lib/`, `test/`: the Flutter package.
- `docs/`: the contract and per-part docs. `migrations/`: SQL. `scripts/`: release and helpers. `examples/`: copy-in code, not published (the email design).
- The library never owns presentation: it says which email to send and with what data (`MailPort`); how it looks is the project's. Keep design, themes and brand out of the package.
- Every peer dependency of the npm package is optional: a web app must not be forced to install NestJS or TypeORM.

## Naming

- One product name: `auth-platform` (npm, folders, docs) and `AuthPlatform` (Dart). No `Kit`, no `Core`, no old repo names in new code.
- The same thing has the same name in the server, the web client and the Flutter package (`ReauthProof`, `TwoFactor...`, `Invitation`, `ConsentState`).
- Say what it is: `*Store` persists, `*Service` holds logic, `*Backend` is the Flutter port to the server, `*Controller` is Flutter state. Prefer words the user of the product uses
  (reminders, not nudges).
- Persistent names (tables `auth_core_*`, indexes, the export format) are a promise to existing databases: change them only with a migration plan, and note it in `docs/MIGRATING.md`.
- Renaming anything public goes in `docs/MIGRATING.md` in the same commit.

## Git

- The default branch is `main`.
- Commit messages in English, with no AI attribution (no co-author trailer, no "Generated with Claude Code" line).
- Author: the project's GitHub noreply address, never a personal email: set `git config user.email` to the noreply address that earlier commits use (see `git log`) before committing.
- Do not touch working projects that use this library: migrate only on a direct command.
- A contract change goes in one commit: the server, both clients (Flutter and web), `CONTRACT.md` and the end-to-end tests together.

## Language

- Documentation (README, `docs/`, CLAUDE.md) is written in English. A short Ukrainian summary may follow at the bottom of the root README.
- Code comments may be Ukrainian or English; match the file you edit.
- API error `reason` keys and default messages are English; clients translate by key.

## Releases

One version for everything: `scripts/release.sh X.Y.Z` (sets `package.json`, `pubspec.yaml` and every install example), commit, tag `vX.Y.Z`, push.

## Before a release

`pnpm test`, `flutter analyze && flutter test`, and the end-to-end tests against `contract-server` (see the README). Tag only after they pass.
