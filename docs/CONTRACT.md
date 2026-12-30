# Auth + legal contract (draft, 2026-12-26)

The source of truth for the server (`server/`), the Flutter package (`lib/`) and the web client (`web/`). For now it is text; it will become OpenAPI. Differences between projects
that still have to be resolved are at the end.

## Legal

| Method | Path | Description |
|---|---|---|
| GET | `/legal` | The latest version of each published type: `[{ type, version, effectiveDate }]` |
| GET | `/legal/:type?lang=` | The document in `lang`, otherwise `en`. 404 if the type does not exist |
| GET | `/me/legal-status` | `{ needsReaccept, pending: [{ type, version, effectiveDate }] }` |
| POST | `/me/accept-terms` | Body `{ versions: { terms: 3, privacy: 2 } }`. The version must match the current one, otherwise 400 |

A document: `type`, `language`, `version`, `title`, `sections[{heading?, paragraphs[]}]`, `effectiveDate` (YYYY-MM-DD), `isPublished`. A published
version is immutable; an edit is a new version.

Acceptance is written to a log (user, type, version, time, ip, user-agent), not only to a field on the user.

## Email confirmation

`POST /auth/verify-email`: body `{ email, code }` ("code" mode) or `{ token }` ("link" mode). `POST /auth/resend-verification`: `{ email }`, a cooldown
on the client and throttling on the server.

## Password reset

1. `POST /auth/forgot-password` `{ email }`: always the same response, does not reveal whether the email exists.
2. `POST /auth/verify-reset-code` `{ email, code }` → `{ resetToken }` ("code" mode), or the link carries the token straight away.
3. `POST /auth/reset-password` `{ resetToken, newPassword }`: revokes all sessions.

## Error codes (the client maps them to `AuthErrorCode`)

| HTTP | Meaning | `AuthErrorCode` |
|---|---|---|
| 400 | wrong code | `invalidCode` |
| 410 | code expired | `expiredCode` |
| 429 | too many attempts / throttling | `rateLimited` |
| 401 | not authorised | `unauthorized` |
| 400 | validation error | `validation` |
| 404 | not found | `notFound` |

`OneTimeTokenError.reason`: `invalid` → 400, `expired` → 410, `too_many_attempts` → 429.

## Error format

An error body: `{ "reason": "<key>", "retryAfter"?: number, "message"?: string }`. **`reason` is a key**: the client translates by it. `message` appears only when
the project turns on `errorMessages` (an English text under the same key, which can be overridden). The Flutter package `auth_platform` (its Dio backend) maps `reason` to
`AuthErrorCode`, and the HTTP status stays a fallback. Successful sign-in, verification and social sign-in responses return `{ accessToken, refreshToken }`.

## Legal v2

| Method | Path | Description |
|---|---|---|
| GET | `/legal` | The latest **in-force** version of each type. A version applies from its `effectiveDate` |
| GET | `/legal/:type?lang=&format=` | A document. Without `format`: `sections: [{ heading, paragraphs[] }]` (flat text for old clients). `format=rich`: `sections: [{ heading, blocks[] }]`, blocks `text`, `bullets`, `subheading`, `table`, `highlight`. Also `changeSummary`, `isFallback` |
| GET | `/legal/:type/page?lang=` | A ready HTML page (for the policy URL in the stores). CSP `default-src 'none'`, no scripts |
| GET | `/me/legal-status` | `{ needsReaccept, blocking, pending: [{ type, version, effectiveDate, changeSummary, requiredBy, blocking }] }` |

Acceptance rules: a non-material change (`material: false`) needs no acceptance. For a material one, `graceDays` gives a deadline: up to and including
`requiredBy`, `blocking` is `false` and the app allows "later"; after that it blocks the app. A new user accepts immediately.

Admin (`/admin/legal`, only if the project turns on `legalAdmin.authorize`): `GET /` (overview: in force, scheduled, draft), `GET versions`,
`GET|PUT|DELETE documents/:type/:language/:version`, `POST documents`, `POST documents/:type/:language/:version/publish`. A published version is
immutable; there is one draft per "type + language" pair.

## Consent by category

| Method | Path | Description |
|---|---|---|
| GET / PUT / DELETE | `/me/consents` | State `[{ category, granted, decided, updatedAt, required }]`; `PUT { choices: { analytics: true } }`; `DELETE` withdraws everything optional |
| GET | `/me/consents/history` | The change log (newest first) |
| POST | `/me/consents/claim` | Moves the choice made on this device before sign-in (`X-Device-Id`) |
| GET / PUT | `/consents` | The same before sign-in, by `X-Device-Id` (8..191 characters) |

An unknown category and withdrawing a required one give 400. There is no consent by default (opt-in).

## Sign-in methods

| Method | Path | Description |
|---|---|---|
| GET | `/me/login-methods` | `{ hasPassword, providers: ['google', 'apple'] }` |
| POST | `/me/password` | `{ newPassword, social }`: a password for an account without one. 409 `password_already_set` if there is one. Returns a new session and sends a "password changed" email |
| DELETE | `/me/identities/:provider` | `{ password? | social? }`, 204. 409 `last_login_method` if it is the only way to sign in |

The "password changed" email goes after a change, a reset and setting a password.

## Invitations (0.8.0)

The routes exist only when `invitations: true` is passed to `AuthHttpModule`. All need `Authorization: Bearer`.

| Method | Path | Description |
|---|---|---|
| POST | `/invitations` | `{ scopeType, scopeId, email, role }`. 201 with the invitation and `emailSent`. Per-IP limit `invite` |
| GET | `/invitations?scopeType=&scopeId=` | Sent invitations of a scope (for those who manage it); `expired` is computed on the fly |
| DELETE | `/invitations/:id` | Cancel, 204. Someone else's invitation: 404 |
| GET | `/me/invitations` | Open invitations to the signed-in user's email |
| POST | `/me/invitations/:id/accept` | 200 with the invitation. A confirmed email is required |
| POST | `/me/invitations/:id/decline` | 204. A confirmed email is not required |

Dates are ISO strings. Errors:

| `reason` | HTTP | When |
|---|---|---|
| `invitation_not_found` | 404 | It does not exist, is someone else's, or the scope no longer exists |
| `invitation_forbidden` | 403 | No right to invite or manage |
| `invitation_limit` | 429 | Too many invitations today (`Retry-After` 86400) |
| `invitation_closed` | 409 | Already accepted, declined or cancelled, or the inviter lost the right |
| `invitation_expired` | 410 | The deadline passed |
| `already_member` | 409 | This address is already in the scope |
| `email_not_verified` | 403 | The inviting or accepting account has no confirmed email |
| `unknown_scope` | 400 | A `scopeType` with no handler |

The `invitation` email (5 languages) goes at most once a day per address per scope, however many times the invitation is created or cancelled.

## Passwordless sign-in (0.11.0)

Only when the project enables `passwordless`; otherwise both routes answer 404 `not_found`.

| Method | Path | Description |
|---|---|---|
| POST | `/auth/login-code` | `{ email, locale? }` → 204 for any address. A code ("code" mode) or link ("link" mode) goes to the mailbox; per-IP limit `passwordless`; covered by `botProtection: ['passwordless']` |
| POST | `/auth/login-code/verify` | `{ email, code }` or `{ token }`, plus `acceptedVersions?` and `locale?` for a new account → `{ accessToken, refreshToken, deletionCancelled? }` |

Rules: a code opens only the address it was sent to and works once; too many wrong tries burn it (`too_many_attempts`, then `invalid_code`). An unknown address gets
no email (unless `signUp` is on) and any code for it is `invalid_code`, so the answers never tell whether an account exists. Proving the mailbox confirms an
unverified account and wipes the password it may have had (someone else could have set it). With `signUp`, the first sign-in creates a verified account with no
password; if documents are required, `terms_not_accepted` comes back and the code stays valid for a retry with `acceptedVersions`. Signing in during the grace
period of a scheduled deletion cancels it. The sign-in history records the method `code`.

## Two-step sign-in (0.11.0)

Only when the project gives `AuthService` a `TwoFactorService`; otherwise these routes answer 404 `not_found`. TOTP (RFC 6238: SHA-1, 6 digits, 30 s) with 10 recovery codes.

| Method | Path | Description |
|---|---|---|
| GET | `/me/2fa` | `{ enabled, recoveryCodesLeft }` |
| POST | `/me/2fa/setup` | Proof of identity (see below) → `{ secret, otpauthUri }`. Calling it again before enabling replaces the secret. 409 `two_factor_enabled` if already on |
| POST | `/me/2fa/enable` | `{ code }` → `{ recoveryCodes: [...] }`, shown once. Wrong codes count towards the lockout |
| DELETE | `/me/2fa` | Proof of identity **and** `twoFactorCode` → 204. Sends a "turned off" email |
| POST | `/me/2fa/recovery-codes` | Proof and `twoFactorCode` → `{ recoveryCodes }`; every old code stops working |
| POST | `/auth/2fa` | `{ challenge, code }` → `{ accessToken, refreshToken, deletionCancelled? }` |

**Signing in.** With 2FA on, the first factor (password, emailed code, Google/Apple) does not open a session: the response is `401 { reason: 'two_factor_required', challenge }`.
The challenge is a one-time token valid for 5 minutes; `/auth/2fa` takes it with a TOTP code or a recovery code. A scheduled deletion is cancelled only after this second step.
`/auth/2fa` is limited per IP, and wrong codes lock the second step of that account like wrong passwords lock the first (`account_locked`, `Retry-After`).

**Proof of identity** is a body with any of `password`, `social`, `emailCode`, plus `twoFactorCode` when 2FA is on. It is required by: `DELETE /me`, `POST /me/export` (with
`requireReauthForExport`), `POST /me/email`, `POST /me/password`, `DELETE /me/identities/:provider`, `/me/2fa/setup`, `DELETE /me/2fa`, `/me/2fa/recovery-codes`.
For an account that has neither a password nor Google/Apple, `POST /me/reauth-code` (204) emails a one-time code to use as `emailCode`.

| `reason` | HTTP | When |
|---|---|---|
| `two_factor_required` | 401 | A first factor passed (body has `challenge`), or a sensitive action came without `twoFactorCode` |
| `two_factor_enabled` | 409 | Setup or enable while already on |
| `two_factor_not_started` | 400 | `enable` without `setup` |
| `two_factor_not_enabled` | 409 | Disable or regenerate while off |

Rules worth knowing: a TOTP code works once (a used step and anything older is refused); a recovery code works once and warns the owner by email; the secret is stored encrypted
(AES-256-GCM, bound to the user id) and recovery codes only as HMAC hashes; turning it on, off or regenerating needs proof of identity so a stolen session cannot lock the owner out.

## Human check (captcha)

Off by default. When the project lists actions in `botProtection` (`register`, `login`, `forgot`, `resend`, `passwordless`), the client sends the token its
captcha widget produced in the `X-Captcha-Token` header (up to 4096 characters). The check runs before any other work, so the answer does not depend on
whether an email exists.

| `reason` | HTTP | When |
|---|---|---|
| `captcha_required` | 400 | A protected action came without a token |
| `captcha_failed` | 400 | The captcha service refused the token (or was unreachable, unless `failOpen`) |

## `Retry-After`

429 responses (`account_locked`, `resend_too_soon`, `rate_limited`) carry a `Retry-After` header (seconds) and a `retryAfter` field in the body.

## Account

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register` | `{ email, password, locale?, acceptedVersions }`: `acceptedVersions` is required when legal is connected (otherwise `terms_not_accepted`); sends a code or link. Response 204 |
| POST | `/auth/login` | `{ email, password }` → a session |
| POST | `/auth/google`, `/auth/apple` | `{ idToken, nonce?, acceptedVersions?, authorizationCode? }` → a session. Apple: `nonce` is required (the raw value, SHA-256 in the token); `authorizationCode` is needed for revocation on deletion |
| POST | `/auth/change-password` | `{ current, next }`, revokes the other sessions |
| POST | `/auth/logout-all` | revokes all sessions |
| POST | `/auth/refresh` | `{ refreshToken }` → a new pair; reusing an old token revokes the device |
| POST | `/auth/logout` | sign out of the current device |
| GET | `/me/sessions` | `[{ familyId, deviceName, ip, createdAt, lastUsedAt, current }]` |
| DELETE | `/me/sessions/:familyId` | sign out of one device |
| POST | `/me/sessions/revoke-others` | sign out of all but the current one |
| GET | `/me/logins` | recent sign-ins (successful and failed) |
| PATCH | `/me` | `{ locale? }` |
| POST | `/me/email` | `{ email, password?, social? }` (identity proof as for deletion); a code/link goes to the new address |
| POST | `/me/email/confirm` | `{ email, code }` or `{ email, token }` |
| GET | `/me` | `{ id, email, emailVerified, locale, hasPassword }` |
| POST | `/me/export` | `{ password?, social? }` → JSON in the `auth-platform.export/1` format: `user`, `identities`, `consents`, `loginHistory`, `data` (project data); no hashes or tokens. The body is needed only with `requireReauthForExport` |
| DELETE | `/me` | `{ password? , social?: { provider, idToken, nonce? } }`: the password if `hasPassword`, otherwise a fresh id token of their own provider. Response `200 { scheduledFor }`: the date of final erasure (grace period) or `null` if erased at once. All sessions are revoked |

### Deletion with a grace period

With `deletionGraceMs > 0`, `DELETE /me` only schedules the erasure: sessions are revoked and an email with the date goes out. `POST /auth/login` (or a social
sign-in) before that date cancels the deletion; the response has `deletionCancelled: true` and a "deletion cancelled" email goes out. After the date,
sign-in is impossible (as for a non-existent account), and the final erasure is done by `AuthService.purgeDueDeletions()`, which the project runs on a schedule.

### `AuthError.reason` → HTTP

| reason | HTTP |
|---|---|
| `email_taken` | 409 |
| `invalid_credentials`, `wrong_password`, `social_token_invalid` | 401 |
| `email_not_verified` | 403 |
| `account_locked`, `too_many_attempts`, `resend_too_soon` | 429 |
| `weak_password`, `invalid_code`, `social_email_unverified` | 400 |
| `expired_code` | 410 |
| `social_unavailable` | 501 |
| `email_unchanged` | 400 |
| `unsupported_locale` | 400 |
| `password_too_long`, `password_breached`, `terms_not_accepted` | 400 |
| `reauth_required` | 401 |
| `account_suspended` | 403 (the right password, code or token was given, but the account is suspended; a wrong password still answers `invalid_credentials`) |
| `password_already_set`, `last_login_method` | 409 |
| `captcha_required`, `captcha_failed` | 400 |
| `not_found` | 404 |

`SessionError.reason`: all → 401. `reuse_detected` should be logged as a security event; the client handles `rotated_recently` by retrying with the new token.

### Security built into `AuthService`

- The same response for an unknown email in `forgot-password`, `login` and verification.
- Lockout per email after N failures; a successful sign-in and a password reset zero the counter.
- A password reset and a password change revoke all sessions.
- Linking with Google/Apple only on an email the provider verified. If the account's email was unconfirmed, the password is wiped (protection against
  takeover through an earlier registration on someone else's email).
- Deleting an account with a password requires the password. For a social account the project's adapter has to do the re-authentication (a fresh id token).
- The resend cooldown is kept in process memory: with several instances, add `@nestjs/throttler` to the endpoints.

## Differences between projects (as of 2026-12-26)

| | Project A | Project B | Project C |
|---|---|---|---|
| verify-email | code | token | JWT token |
| reset | `verify-otp` + `reset-password` | `reset-password` | `reset-password` |
| legal | `GET /legal/:kind` | `GET /legal`, `GET /legal/:type` | none |
| reaccept | `needsReaccept` in the sign-in response | none | none |

Decision: a project turns on its own verification mode, and legacy paths stay until migration.
