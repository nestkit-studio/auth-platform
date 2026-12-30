# auth-platform server: what is already there

State on 2026-12-27. One library: the npm package `auth-platform` (this server part and the web client) and the Flutter package `auth_platform` share one version. A reference of "what the package can do now". For the plan and
what is not done yet, see `PLAN.md`; for the endpoint contract, [`../CONTRACT.md`](../CONTRACT.md).

A NestJS package with no ORM dependency. Anything that touches the database, mail or sessions goes through ports that the project implements (or
through the ready adapters in the subpaths below).

## Import subpaths

| Import | What is inside |
|---|---|
| `auth-platform` | `AuthService`, `LegalService`, `LegalAdminService`, `ConsentService`, `InvitationService`, `ReminderService`, `OneTimeTokenService`, `SessionService`, `AuthPlatformModule`, DTOs, errors, error texts, the legal renderer, all ports |
| `auth-platform/http` | Controllers (`/auth`, `/me`, `/legal`, `/consents`, optionally `/admin/legal` and `/invitations`), `JwtSessionIssuer`, the guard, the error filter, error texts, rate limits |
| `auth-platform/typeorm` | Table schemas and TypeORM stores (tokens, throttle, sessions, sign-in journal, legal and its admin, consents, provider tokens, invitations, reminders) |
| `auth-platform/hashers` | `BcryptHasher`, `Argon2Hasher`, `LegacyAwareHasher`, `HibpBreachChecker` |
| `auth-platform/social` | `GoogleVerifier`, `AppleVerifier`, `AppleOAuthClient`, `EncryptingSocialTokenStore` |
| `auth-platform/mail` | The mail contract (`MAIL_CATALOG`, `MAIL_TEMPLATES`), default wording in five languages (`MAIL_COPY`), `TemplatedMailPort` (your renderer + a transport), `TemplateIdMailPort` (templates stored in your email service), `ResendTransport`, `NodemailerTransport`, an unstyled `plainMailRenderer` for development, `escapeHtml`, `safeLink`. No design: see `MAIL.md` |
| `auth-platform` (two-factor) | `TwoFactorService`, `TwoFactorStore`, TOTP helpers (`totpAt`, `matchTotp`, `otpauthUri`) |
| `auth-platform/bots` | Captcha checks: `TurnstileBotCheck`, `HcaptchaBotCheck`, `RecaptchaBotCheck` (v2 and v3) |
| `auth-platform/testing` | In-memory ports for tests. The live contract server is a script: `node node_modules/auth-platform/dist/server/testing/contract-server.js` |

Peer dependencies: `@nestjs/common`, `@nestjs/core`, `class-validator`, `class-transformer`. Optional: `typeorm`, `jose`, `bcrypt`/`bcryptjs`, `argon2`.

## AuthService

Registration, sign-in, email confirmation, password, social sign-in, account data.

| Method | What it does |
|---|---|
| `register` | Checks the password and consent to documents, creates the user, sends a code or link. The `hideRegisteredEmails` option does not reveal that an email is taken |
| `login` | Lockout per email, the same timing for a missing user, the journal, a "new device" email, issuing a session |
| `verifyEmailWithCode` / `verifyEmailWithToken` | "Code" mode and "link" mode; returns a session |
| `resendVerification`, `forgotPassword` | Answer at once, sending and cooldown happen in the background, do not reveal whether the email exists |
| `verifyResetCode` → `resetPassword` | Code → a short `resetToken` → a new password; revokes all sessions |
| `changePassword` | Checks the current one, revokes other sessions, returns a new session |
| `socialLogin` | Google/Apple, nonce, linking only on a verified email, consent for a new account, Apple code exchange |
| `requestEmailChange` → `confirmEmailChange` | A code to the new address, a notice to the old one, identity proof required |
| `me`, `updateProfile` | A profile without the hash, a language change checked against the list |
| `exportData` | JSON `auth-platform.export/1`: profile, providers, consent history, sign-in history, project data; no hashes or tokens; optionally with identity proof |
| `deleteAccount` | The password or a fresh id token; with `deletionGraceMs` it only schedules the erasure (sessions revoked, an email with the date), without it erases at once |
| `purgeDueDeletions` | Erases accounts whose time is up: cleanup hooks, Apple token revocation, failure isolation, a batch limit. Run it on a schedule |
| `setPassword`, `loginMethods`, `unlinkProvider` | A password for a Google/Apple account, the sign-in methods, unlinking a provider without losing the last way to sign in |
| `sendVerificationReminder` | A separate "you have not confirmed your email" message with a fresh code or link; used by `ReminderService` |
| `recentLogins`, `logout`, `logoutAll` | Sign-in history, sign out of a device or everywhere |
| `idle` | Waits for background tasks (for tests and graceful shutdown) |

Options: verification mode (`code`/`link`), TTLs, cooldown, attempt limits and lock duration, minimum and maximum password length, the language list,
sign-in without a confirmed email, `requireReauthForPasswordless`, `deletionGraceMs`, `requireReauthForExport`, `hideRegisteredEmails`.

## Other services

- **`OneTimeTokenService`**: numeric codes and tokens for links; the database holds only an HMAC hash with a pepper; TTL, an attempt limit, deleted after
  checking, the issue time for the cooldown.
- **`SessionService`**: refresh tokens with rotation, revoking the "family" on reuse, a `reuseGraceMs` window for a double request, a device list, sign out of
  one/other/all, `isActive`.
- **`LegalService`**: in-force documents (from `effectiveDate`), reading with a fallback language `en`, "what to accept again" taking materiality, deadline
  and blocking into account, accepting only the current version, `missingRequired` for registration.
- **`LegalAdminService`**: overview, versions, draft → publish, an `onPublished` hook.
- **`ConsentService`**: consent by category, the log, moving a choice from a device into the account.
- **`InvitationService`** (0.8.0): inviting a person by email to a project object (a home, family, team). Expiry, single use, a per-day limit, one email per
  address per scope, an answer only from the addressee with a confirmed email, a rollback to `pending` if joining failed, the invitation becoming void
  when the inviter lost the right. Everything domain-specific comes from an `InvitationHandler` per `scopeType`.
- **`ReminderService`** (0.8.0): reminders for unfinished steps. Rules (`ReminderRule`) pick candidates and send; the service keeps the repeat limit, the pause,
  one reminder per person per run, rollback on failure, and filters out those who did not agree (`allow`). A ready rule, `verifyEmailRule`: a fresh code
  or link in a separate `verify-reminder` email. Run from the project's cron: `await reminders.run()`.
- **Two-step sign-in** (0.11.0): `TwoFactorService` (TOTP and recovery codes) and, in `AuthService`, `beginTwoFactorSetup`, `enableTwoFactor`, `completeTwoFactor`,
  `disableTwoFactor`, `regenerateRecoveryCodes`, `twoFactorStatus`, `requestReauthCode`. It gates every first factor (password, emailed code, Google/Apple), restores a scheduled
  deletion only after the second step, locks repeated wrong codes, accepts each TOTP step once, burns recovery codes, and adds `twoFactorCode` to the proof of every sensitive action.
  Accounts without a password prove themselves with an emailed code (`emailCode`).
- **Passwordless sign-in** (0.11.0): `requestLoginCode`, `loginWithCode`, `loginWithToken`. Off by default; `passwordless: { signUp?, ttlMs? }`. One code per
  address, a cooldown, the same answer for known and unknown emails, mailbox proof confirms the account and wipes a squatter's password, the first sign-in can
  create an account (`signUp`) without burning the code when documents are missing. The `login-code` email exists in 5 languages.
- **Hardening** (0.15.0): start-up checks for weak secrets, an absolute session lifetime (`maxSessionAgeMs`), IPv6-aware rate limits with a bounded store, a nesting limit for request bodies, the `typ` check on access tokens. See `docs/SECURITY.md`.
- **Code-guessing lock** (0.11.0): `codeMaxFailures` (5) and `codeLockMs` (1 hour) count wrong guesses per address or account across re-issued codes, for email
  confirmation, password-reset codes, sign-in codes, email-change codes and emailed reauth codes. A right code resets the count. Without it, asking for a fresh code every minute gave an attacker fresh guesses.
- **Bot protection** (0.10.0): the `BotCheck` port and `botProtection` option make `register`, `login`, `forgot`, `resend` (and later `passwordless`) demand a captcha
  token from the `X-Captcha-Token` header. The check runs before anything else, so responses stay identical for known and unknown emails. Adapters for
  Turnstile, hCaptcha and reCAPTCHA fail closed by default (`failOpen: true` to let people through while the service is down), have a timeout, and can check
  the `action` and the v3 score. A `captcha_failed` event goes to `AuthEventSink`.
- **`createAuthPlatform` / `AuthPlatformServicesModule`** (`auth-platform/http`) and **`typeOrmStores`** (`auth-platform/typeorm`): the whole stack from one configuration object, with start-up checks (see `INTEGRATION.md`, section 4).
- **`AuthPlatformModule`**: `forRoot` / `forRootAsync` builds `LegalService` and `OneTimeTokenService` over the project's stores.

## HTTP layer (`auth-platform/http`)

Connected through `AuthHttpModule.forRoot({ imports: [...] })`, where the imported module exports `AuthService`, `JwtSessionIssuer` and (optionally) `LegalService`.

| Group | Routes |
|---|---|
| `/auth` | `register`, `login`, `verify-email`, `resend-verification`, `forgot-password`, `verify-reset-code`, `reset-password`, `google`, `apple`, `refresh`, `logout`, `logout-all`, `change-password` |
| `/me` | `GET`, `PATCH`, `DELETE`, `POST export`, `sessions`, `sessions/:familyId`, `sessions/revoke-others`, `logins`, `email`, `email/confirm`, `login-methods`, `password`, `identities/:provider`, `legal-status`, `accept-terms` |
| `/me/consents` | `GET`, `PUT`, `DELETE`, `history`, `claim` |
| `/consents` | `GET`, `PUT` before sign-in by `X-Device-Id` |
| `/legal` | the list, a document by type and language (`format=rich` for blocks), `/:type/page` (HTML) |
| `/admin/legal` | only with `legalAdmin.authorize`: overview, versions, draft, publish, delete a draft |
| `/invitations`, `/me/invitations` | only with `invitations: true`: send, list, cancel, accept, decline |

Also: `JwtSessionIssuer` (an access JWT with `sid` + a rotating refresh, an optional live-session check), `AccessTokenGuard` and `@CurrentAuth()`,
`AuthExceptionFilter` (the response `{ reason, retryAfter?, message? }`, a bare 500), `RateLimitGuard` with per-IP rules, DTO validation (`whitelist`,
length limits), `X-Device-Id`/`X-Device-Name` passed into the request context.

## Ports

`UserStore`, `PasswordHasher`, `SessionIssuer`, `SocialVerifier`, `LoginThrottleStore`, `UserDataExporter`, `AccountDeletionHook`, `PasswordBreachChecker`,
`SocialTokenStore`, `AppleAuthClient`, `AuthEventSink`, `LegalStore`, `LegalAdminStore`, `ConsentStore`, `BotCheck`, `TwoFactorStore`, `InvitationStore`, `InvitationHandler`, `ReminderStore`,
`UnverifiedUserSource`, `TokenStore`, `SessionStore`, `LoginAuditStore`, `MailPort`, `RateLimitStore`.

## Ready adapters

- **TypeORM** (`auth-platform/typeorm`): tokens, throttle, sessions, the sign-in journal, legal documents (reading and admin), document acceptance, consent by
  category (choice and log), provider tokens, invitations, the reminder counter; schemas with the `auth_core_` prefix, `createAuthPlatformEntities({ dateType })`.
  `migrations/postgres.sql` is generated from the schemas. Verified on sql.js and on Postgres 16.
- **Hashers:** bcrypt (or bcryptjs), argon2, moving between algorithms without resetting passwords.
- **Google/Apple:** signature, issuer, audience, expiry and nonce checks through `jose`.
- **Apple:** `authorizationCode` exchange, refresh-token revocation, an ES256 client secret valid for 10 minutes.
- **Encryption:** provider tokens are encrypted with AES-256-GCM, bound to `userId:provider`.
- **Mail:** en/uk/pl/de/cs templates for `verify-email`, `reset-password`, `confirm-new-email`, `email-changed`, `new-device`, `account-exists`,
  `deletion-scheduled`, `deletion-cancelled`, `password-changed`, `invitation`, `verify-reminder`; HTML escaping, http(s) links only, CR/LF protection in
  addresses; Resend and nodemailer transports.
- **Breached passwords:** `HibpBreachChecker` by k-anonymity.

## Tests and tools

- 218 unit and integration tests (HTTP end to end through supertest) and 9 on a real Postgres (`AUTH_PG_URL`; skipped without the variable).
- `contract-server`: a live HTTP server on in-memory stores for checking clients. The Flutter adapter runs 14 end-to-end scenarios against it (consents,
  sign-in methods, lockout, sessions, grace-period deletion, export). Invitations and reminders have no end-to-end client scenario yet.
- `scripts/gen-sql.js` generates the Postgres migration from the schemas.

## Security properties

A detailed table of threats and defences: the "Security" section of `README.md`.

## Legal v2 (0.7.0)

- A document is made of sections and blocks: text, a list, a subheading, a table, a highlight. Old clients get flat text (`toPlainParagraphs`), new ones
  `format=rich`.
- A version applies from `effectiveDate`: before it, it is not visible and nobody is asked to accept it (you can publish in advance).
- **Material / non-material change** (`material`), **a deadline to accept** (`graceDays` + `requiredBy` + `blocking`), **what changed** (`changeSummary`).
- **Admin:** `LegalAdminService` (overview, versions, draft, publish, delete a draft, an `onPublished` hook for notifications) and `/admin/legal`, which is
  turned on only explicitly (`legalAdmin.authorize`).
- **A public page** `/legal/:type/page` and `renderLegalPage`/`renderLegalFragment` for embedding.
- **Markdown import** (`legalSectionsFromMarkdown`), block validation (`validateSections`).

## Consent by category (0.7.0)

`ConsentService`: categories (required and optional), opt-in by default, withdrawal, a change log, a choice before sign-in by device and moving it into the
account (`claim`). It is part of the data export and is erased with the account. `isAllowed(subject, category)` for conditionally turning analytics and ads
on. A TypeORM store and a migration.

## Sign-in methods (0.7.0)

`setPassword` for Google/Apple accounts, `loginMethods`, `unlinkProvider` (does not let an account be left without a way in, revokes the Apple token), a
"password changed" email in five languages, `Retry-After` for sign-in lockout, a cooldown and rate limit.

## Error texts by key

An error response carries the `reason` key. `DEFAULT_ERROR_MESSAGES` (the type `Record<ErrorReason, string>`: a new reason without a text will not compile)
holds English texts under those keys. `AuthHttpModule.forRoot({ errorMessages: true })` adds `message`;
`errorMessages: { invalid_credentials: 'Wrong email or password.' }` overrides single keys, the rest stay English. Without the option no `message` is added:
the client, like the Flutter package, translates by itself. `errorMessage(reason, overrides)` is also available on its own.

## Grace-period deletion and export

- `deletionGraceMs` (0 = erase at once). Scheduling is not extended by a repeated request. Signing in by password or through Google/Apple before the date
  cancels the deletion, returns `deletionCancelled: true` and sends an email. After the date sign-in is closed even if the erasure has not happened yet.
- `deletion-scheduled` and `deletion-cancelled` emails in five languages.
- `UserStore` gained `scheduleDeletion`, `cancelDeletion`, `findDueForDeletion` and an optional `listIdentities`; `AuthUser.deletionDueAt`.
  `LegalStore.listConsents` (implemented in TypeORM) gives the consent history for the export.
- Identity proof for scheduling is the same as for deleting at once (a password or a fresh id token).
- Email verification now appears in the sign-in history (method `verify`); passwordless sign-in is recorded as `code`.
- One-time codes and tokens are now truly one-time under parallel requests: `TokenStore.delete` reports who deleted the record and the service accepts only that caller.

## Known limits

- The rate limit and cooldown are in process memory by default (several instances need a shared rate-limit store).
- The project writes `UserStore`: each has its own users table. There are no Prisma stores.
- There are no passkeys yet; 2FA is TOTP and recovery codes only (no SMS). The project sets up the schedule for `purgeDueDeletions` (for example, `@nestjs/schedule`).
- The CI file is only local, not pushed (the `gh` token lacks the `workflow` scope).
- There has been no external security audit.
