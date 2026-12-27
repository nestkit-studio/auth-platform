# Plan: the shared auth + legal core

Created 2026-12-26. This is the main plan for all parts (`server/`, `web/`, and the Flutter package at the repo root). Contract: [`../CONTRACT.md`](../CONTRACT.md).

## Why

Sign-in, registration, email confirmation, password recovery, legal documents and re-acceptance were written three times (once in each of three projects).
Fixes have to be carried over by hand, and some get lost.

## State of the projects

| | Project A | Project B | Project C |
|---|---|---|---|
| Mobile state | Provider | Riverpod 2.6 | Riverpod 3.5 |
| go_router | yes | 14.8 | 18.2 |
| Backend ORM | Prisma 6 | TypeORM 0.3 | TypeORM 1.1 |
| Hashing | bcrypt | argon2 + bcryptjs | bcrypt |
| Mail | Resend | nodemailer | Resend + nodemailer |
| Legal | `modules/legal-docs` | `legal/` | none |

## Decisions

- The packages live apart from the projects, in their own repository.
- The core has no dependency on an ORM, state management or a router.
- **Do not touch project A**: it is a working project, migrate only on a direct command.
- Projects B and C are connected first (B first: C's own legal is still in progress).

## Done (as of 2026-12-27: 0.9.0)

- **One library:** the old `auth-core` and `auth-kit` repos were merged into `nestkit-studio/auth-platform`: one npm package `auth-platform` (server and web client) and one pub package `auth_platform` with history; one version, one release, a
  contract change in one commit. The old repos are archived.

The full list: `FEATURES.md`. In short:

- **Account:** registration, sign-in with lockout, verification (code/link), password reset and change, email change, Google/Apple (nonce, safe linking,
  Apple token revocation), a password for social accounts, unlinking a provider.
- **Sessions:** refresh with rotation and theft detection, devices, immediate sign-out, the sign-in journal, a "new device" email.
- **Legal:** blocks, in force from a date, material/non-material changes, a deadline to accept, admin, a public HTML page, the consent log, re-acceptance.
- **Consent by category** with moving it after sign-in.
- **Passwordless sign-in, two-step sign-in (TOTP + recovery codes), bot protection (captcha), a lock on guessing short codes.**
- **A TypeScript client for the web** (`web/`, `auth-client`): sign-in, refresh, two-step, legal, consents, invitations.
- **Invitations by email** (`InvitationService`, a handler per object type) and **reminders** (`ReminderService`, an email-confirmation rule).
- **Data:** grace-period deletion with restore by signing in, data export, `purgeDueDeletions`.
- **Security:** a password policy with a breach check, rate limits, identical responses, re-authentication, events without secrets.
- **Infrastructure:** the Nest HTTP layer, emails in 5 languages, TypeORM stores and a Postgres migration, error texts by key, `contract-server` for
  checking clients.
- **Flutter:** controllers, screens and translations (`AuthSlots`, `AuthStrings`), the Dio backend with `AuthPlatformConfig`, and the platform adapters, all in the single package `auth_platform`. Details: `../../docs/flutter/PLAN.md`.

## What next

1. **Integration into the projects** (see below).
2. **Prisma adapters** for project A (tokens, sessions, consents, legal).
3. **An OpenAPI schema of the contract** and a conformance suite for any backend (Laravel).
4. **Passkeys** (WebAuthn) as a first or second factor. An **OpenAPI** description would let the TS and Dart clients be generated and checked against it.
5. **An Nuxt module or composables** on top of `auth-client` (reactive session state, route guards).
6. **Age check and parental consent** (for children's apps).
7. **Rate limit on a shared store** (Redis) for several instances.
8. An example app; an external security review.

## Connecting the projects

| Order | Project | What |
|---|---|---|
| 1 | Project B | Replace its own `legal/` logic with `LegalService` and `LegalAdminService`, add re-acceptance and the consent log; a mobile adapter on Riverpod 2. The tree is clean, so start here |
| 2 | Project C | Reconcile with its own `legal`, which is being built in parallel, then connect; a mobile adapter on Riverpod 3 |
| 3 | Project A | Only on a direct command, last |

### Integration blockers (found 2026-12-26)

- **Distribution of the packages (solved).** Projects B and C build in Docker and CI, so a `file:` dependency does not work. The repo is private at
  `nestkit-studio/auth-platform`; the server installs with `github:nestkit-studio/auth-platform#vX.Y.Z` (`prepare` builds `dist`), Flutter from the same repo root (no `path:`). What is left is to give the build a token (a PAT or a deploy key) and allow `allowBuilds: { auth-platform: true }`.
- **Project C's conventions** to follow: migrations instead of synchronize, explicit constraint names, `AUDITED_TABLES`, `HOME_EXPORT_TABLES`, errors in
  English with a key in `front/app/locales/uk.json`, documentation in Ukrainian (`docs/PROJECT.md`).
- Legal documents are global (not tied to a home), so the entity has **no** `home_id`; the consent log is tied to the user.

## Risks

- Diverging dependency versions (`class-validator` 0.14 vs 0.15, `@nestjs/typeorm` 10 vs 11, TypeORM 0.3 vs 1.1): peer ranges.
- Prisma vs TypeORM: anything that touches the database goes through ports only.
- Versioning: one version for the whole monorepo, tags `vX.Y.Z`.

## Open questions

1. ~~Where do the packages live~~: `nestkit-studio/auth-platform` (private).
2. Default verification: code or link? Does every project need the web?
3. Which document types are required for re-acceptance in each project?
4. Does re-acceptance block the app entirely, or is a banner enough?
5. Google/Apple: an optional module in the package, or do they stay in the projects?
