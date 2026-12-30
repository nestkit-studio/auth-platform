# auth-platform: the server part

ORM-agnostic NestJS building blocks for auth and legal, shared by our apps (Prisma / TypeORM 0.3 / TypeORM 1.1). Flutter counterpart: `../flutter`.

The package knows nothing about tables. Storage goes through ports that each project implements for its own ORM.

> Step by step: [`INTEGRATION.md`](INTEGRATION.md). Full reference of what exists: [`FEATURES.md`](FEATURES.md). Plans: [`PLAN.md`](PLAN.md). The contract: [`../CONTRACT.md`](../CONTRACT.md).

## What is in it

| Part | Description |
|---|---|
| `LegalService` + `LegalAdminService` | Documents made of blocks (tables, lists, highlights), in force from a date, material / non-material changes, a deadline to accept, a draft workflow for admins, a public HTML page, Markdown import |
| `ConsentService` | Consent by category (analytics, ads, marketing): opt-in, withdrawal, a change log; a choice made before sign-in moves into the account |
| `InvitationService` | Invitations by email to a home, family or team: expiry, limits, one email a day, only the addressee with a confirmed email can answer. The domain part is the project's `InvitationHandler` |
| `ReminderService` | Reminders for unfinished steps (the `verifyEmailRule` rule is ready): repeats, pauses, one per person per run, rollback on failure |
| `OneTimeTokenService` | One-time codes ("code" mode) and tokens ("link" mode): HMAC hash with a pepper, TTL, attempt limit, deleted after use |
| DTOs | `ForgotPasswordDto`, `VerifyResetCodeDto`, `ResetPasswordDto`, `VerifyEmailDto` (code or token), `ResendVerificationDto`, `AcceptTermsDto` |
| Ports | `LegalStore`, `TokenStore`, `MailPort`, `UserStore`, `PasswordHasher`, `SessionIssuer`, `SocialVerifier`, `LoginThrottleStore`, `UserDataExporter`, `AccountDeletionHook` |
| `AuthService` | Registration, sign-in with lockout, verification (code/link), password reset and change, Google/Apple with safe account linking, profile, data export, account deletion |
| `SessionService` | Refresh tokens with rotation and reuse detection (theft revokes the whole family), a grace window for double submits, a device list, sign out of one/other/all |
| Sign-in journal | `LoginAuditStore`: sign-in history, a "new device" email (not for the first sign-in) |
| Email change | A code/link to the new address, a notice to the old one, the password is required |
| `auth-platform/typeorm` | Ready stores and `EntitySchema` (tokens, throttle, sessions, sign-in journal, legal and its admin, consents, provider tokens, invitations, reminders), `auth_core_*` tables |
| `auth-platform/hashers` | `BcryptHasher` (bcrypt or bcryptjs), `Argon2Hasher`, `LegacyAwareHasher` for moving between algorithms |
| `auth-platform/social` | `GoogleVerifier`, `AppleVerifier` (jose: signature, issuer, audience, exp) |
| Deletion and export | A grace period with restore by signing in, and `purgeDueDeletions`; JSON data export (profile, providers, consents, sign-ins, project data) |
| `auth-platform/http` | Ready controllers `/auth/*`, `/me/*`, `/legal/*` per the contract, `JwtSessionIssuer` (access JWT with `sid` + rotating refresh), `AccessTokenGuard`, `AuthExceptionFilter` (`{ reason, retryAfter?, message? }`, a bare 500; English texts by key via the `errorMessages` option), per-IP rate limits, validation with length limits |
| `auth-platform/mail` | Emails in 5 languages (en/uk/pl/de/cs) with escaping and link-scheme checks, `TemplatedMailPort`, `ResendTransport`, `NodemailerTransport`, header-injection protection |
| `auth-platform/testing` | In-memory ports for projects' tests |
| `AuthService` security | Consent to documents on registration and on creating a social account; passwords: minimum length, a 72-byte limit (bcrypt), not equal to the email, breach check (`HibpBreachChecker`); nonce for Google/Apple; Apple token revocation on deletion; re-authentication for accounts without a password; cooldown kept in storage; responses that do not reveal whether an email exists; events without secrets |
| `AuthPlatformModule` | `forRoot` / `forRootAsync`: builds both services over the project's stores |

## Install

The repo is private; the package installs from git by tag:

```json
"auth-platform": "github:nestkit-studio/auth-platform#v0.17.0"
```

`prepare` builds `dist` on install (pnpm needs `allowBuilds: { auth-platform: true }`). Docker and CI need access to the private repo: a PAT or a
deploy key in secrets (`git config --global url."https://x-access-token:$TOKEN@github.com/".insteadOf "https://github.com/"`).

## Wire-up

```ts
@Module({
  imports: [
    AuthPlatformModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      legalStore: TypeOrmLegalStore, // an implementation of LegalStore for your ORM
      tokenStore: TypeOrmTokenStore, // an implementation of TokenStore
      useFactory: (config: ConfigService) => ({
        legal: { requiredTypes: ['terms', 'privacy'] },
        tokens: { pepper: config.getOrThrow('AUTH_TOKEN_PEPPER') },
      }),
    }),
  ],
})
export class AuthModule {}
```

Then `LegalService` and `OneTimeTokenService` are injected into the project's controllers.

`UserStore` stays yours: every project has its own users table. The other stores come ready-made from `auth-platform/typeorm` (add
`authPlatformEntities` to the DataSource and generate a migration).

Controllers, the user entity and migrations stay in the project: the package gives logic, not tables.

## Development

```bash
pnpm install          # at the repo root
pnpm run typecheck
pnpm run test:server
pnpm run build        # dist/server and dist/client
```

Plan, contract and the order of connecting projects: `docs/PLAN.md`, `docs/CONTRACT.md`.

## Security: what is on and where

| Threat | Defence | Where |
|---|---|---|
| Password guessing | lockout per email + per-IP rate limit | `AuthService`, `RateLimitGuard` |
| Email enumeration | identical responses and timing, background sending | `forgotPassword`, `resendVerification`, `login`; `hideRegisteredEmails` for registration |
| Guessing a 6-digit code (email confirmation, reset, sign-in code, email change) | 5 tries per code **and** a lock per address/account that a new code does not reset (`codeMaxFailures`, `codeLockMs`) | `AuthService.guardedCode` |
| Password alone is enough after a leak | Two-step sign-in on every first factor, second factor on sensitive actions, no session or deletion restore before it | `AuthService.gate`, `TwoFactorService` |
| Takeover by enabling 2FA from a stolen session | Setup, disable and new recovery codes need proof of identity | `beginTwoFactorSetup`, `assertReauth` |
| Scripted sign-ups and code requests | `BotCheck` (Turnstile, hCaptcha, reCAPTCHA) before any other work, fail closed | `botProtection`, `auth-platform/bots` |
| Two parallel requests spend one code twice | One-time records are deleted with a conditional operation that reports who won | `TokenStore.delete`, `TwoFactorStore.claimStep` |
| Stolen refresh token | rotation; on reuse the whole family is revoked | `SessionService` |
| Stolen access token after sign-out | `checkSessionOnVerify: true` | `JwtSessionIssuer` |
| Replay of an intercepted id token | nonce (mandatory for Apple) | `AppleVerifier` |
| Account takeover through social sign-in | linking only on a provider-verified email; the attacker's password is wiped | `socialLogin` |
| Session hijack | password or a fresh id token to change email or delete | `ReauthProof` |
| Weak and breached passwords | policy + HIBP by k-anonymity | `assertPassword` |
| Database leak | HMAC hashes of codes and tokens, Apple tokens encrypted (AES-GCM) | `OneTimeTokenService`, `EncryptingSocialTokenStore` |
| Header/HTML injection in emails | CR/LF check, escaping, http(s) links only | `auth-platform/mail` |
| Error detail leaks | a 500 with no text | `AuthExceptionFilter` |

The project sets up (the package does not do it for you): HTTPS and HSTS, `trust proxy` behind a load balancer, CORS, secrets (a JWT secret of
at least 32 bytes, the token pepper), a shared rate-limit store across several instances, and monitoring of `AuthEventSink` events.

## Migrations

`migrations/postgres.sql` is generated from the schemas (`createAuthPlatformEntities({ dateType: 'timestamptz' })`). Add the same tables to your own
migration tool. Tests on a real Postgres: `AUTH_PG_URL=postgres://... pnpm run test:server stores.pg`.

## Grace-period deletion: what to configure

```ts
new AuthService(deps, { verification: 'code', deletionGraceMs: 30 * 24 * 60 * 60_000 });

// hourly, for example with @nestjs/schedule:
@Cron(CronExpression.EVERY_HOUR)
purge() { return this.auth.purgeDueDeletions(); }
```

Implement `scheduleDeletion`, `cancelDeletion` and `findDueForDeletion` in `UserStore` (index on `deletionDueAt`).

## Contract tests for clients

`dist/server/testing/contract-server.js` starts a real HTTP server on in-memory stores (with `GET /__test/mail` to fetch a code from an email). Clients run an
end-to-end scenario against it; the Flutter package (`test/dio/contract_e2e_test.dart` at the repo root) does: registration, verification,
transparent refresh, sessions, password and email change, reset, deletion.

```bash
pnpm run build && PORT=4010 ACCESS_TTL=2 node dist/server/testing/contract-server.js
# in another terminal, at the repo root:
AUTH_E2E_URL=http://127.0.0.1:4010 flutter test test/dio/contract_e2e_test.dart
```

The same server and scenario can check a future Laravel implementation: the client does not change, only the address does.
