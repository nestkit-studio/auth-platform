# CLAUDE.md

The server part of the npm package `auth-platform`. See `docs/server/README.md`, `docs/server/PLAN.md`, `docs/CONTRACT.md`.

## Rules

- No ORM in dependencies (`typeorm`, `prisma`). Anything that touches the database goes through the ports in `src/ports/`. The package must work
  with TypeORM 0.3, TypeORM 1.1 and Prisma. The TypeORM adapter lives in the `auth-platform/typeorm` subpath only.
- `@nestjs/common`, `class-validator` and `class-transformer` are `peerDependencies` only (ranges), so the project does not pull a second copy.
- Services have no `@Injectable` decorators and no DI tokens: the project creates them in its own providers, so the package does not depend on
  the project's module layout.
- HTTP exceptions only where obvious (`NotFoundException`, `BadRequestException`). One-time tokens throw `OneTimeTokenError` with a `reason`;
  the project's adapter maps it to a status.
- API errors are English `reason` keys; clients translate by key.
- Tests use the in-memory port implementations, no mocking libraries.
- Never log passwords, tokens or codes. The database holds only HMAC hashes.

## Git

- The default branch is `main`.
- Commit messages in English, with no AI attribution (no co-author trailer, no "Generated with Claude Code" line).
- Do not touch working projects: migrate only on a direct command.

## Commands

```bash
pnpm install
pnpm run typecheck
pnpm run test:server
pnpm run build
```
