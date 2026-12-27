# CLAUDE.md

One library, `auth-platform`: the NestJS server (`server/`) and the TypeScript web client (`web/`) are one npm package; the Flutter package `auth_platform` is
`lib/` and `test/` at the repo root. The contract between them is `docs/CONTRACT.md`. Area rules: `server/CLAUDE.md`, `web/CLAUDE.md`, `lib/CLAUDE.md`.

## Layout

- `package.json`, `tsconfig*.json`, `pnpm-*`: the npm package (builds `dist/server` and `dist/client`; `exports` maps `auth-platform`, `auth-platform/http`, ..., `auth-platform/client`).
- `pubspec.yaml`, `lib/`, `test/`: the Flutter package.
- `docs/`: the contract and per-part docs. `migrations/`: SQL. `scripts/`: release and helpers.
- Every peer dependency of the npm package is optional: a web app must not be forced to install NestJS or TypeORM.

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
