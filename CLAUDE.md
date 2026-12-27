# CLAUDE.md

Monorepo `auth-platform`: `server/` (NestJS, package `auth-core`), `flutter/` (packages `auth_kit*`) and `web/` (TypeScript, package `auth-client`). Each part has its own rules in
`server/CLAUDE.md`, `flutter/CLAUDE.md` and `web/CLAUDE.md`. The contract between them: `server/docs/CONTRACT.md`.

## Git

- The default branch is `main`.
- Commit messages in English, with no AI attribution (no co-author trailer, no "Generated with Claude Code" line).
- Do not touch any working project that uses these packages: migrate only on a direct command.
- A contract change goes in one commit: the server, both clients (Flutter and web), `CONTRACT.md` and the end-to-end tests together.

## Language

- Documentation (README, `docs/`, CLAUDE.md) is written in English. A short Ukrainian summary may follow at the bottom.
- Code comments may be Ukrainian or English; match the file you edit.
- API error `reason` keys and default messages are English; clients translate by key.

## Releases

One version for the whole repo: `scripts/release.sh X.Y.Z`, commit, tag `vX.Y.Z`, push. The Flutter sub-packages depend on `auth_kit` by the
same tag (`pubspec_overrides.yaml` gives a local path for development); the server installs from `#vX.Y.Z&path:/server`.

## Before a release

Tests of both parts and the end-to-end tests against `contract-server` (see the README). Tag only after they pass.
