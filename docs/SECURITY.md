# Security review

Reviewed at version 0.15 (2026-12-27). This is a self-review by the authors with automated checks. It is not an independent penetration test, and the last
section lists what it did not cover. Read it together with the deployment checklist at the end: several protections depend on how the host app is set up.

## Method

- Read the security-relevant code end to end: `AuthService`, sessions, one-time tokens, two-step sign-in, invitations, reminders, JWT issuing, rate limiting, the
  provider verifiers, mail rendering, the HTTP layer, the TypeORM stores, the web client and the Flutter storage and link handling.
- Ran a dependency audit (`pnpm audit`, `flutter pub outdated`).
- Fuzzed every route the HTTP layer registers (more than 50, discovered from the router) signed in and signed out with malformed bodies, hostile headers, query strings
  and path segments, and checked for 5xx, leaked internals, and forged-token acceptance (`server/src/http/fuzz.e2e.spec.ts`).
- Wrote a regression test for every finding below; they run in CI.
- Ran the store tests on a real Postgres 16 for the concurrency properties (one winner among parallel requests).

## Findings and what was done

Severity is the practical impact if left alone in a typical deployment.

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| 1 | High | A one-time code or link token could be spent twice by two parallel requests (check-then-delete) | `TokenStore.delete` reports who deleted the row; only that caller succeeds. Also for TOTP steps and recovery codes | unit, Postgres, parallel tests |
| 2 | High | A 6-digit code could be guessed across re-issued codes: the attempt limit reset with every new code, so a patient attacker got fresh guesses each minute (email confirmation, password reset, sign-in code, email change) | Failures are counted per address or account across re-issued codes and lock for an hour (`codeMaxFailures`, `codeLockMs`) | `security.spec.ts` |
| 3 | High | Confirming an email opened a session without the second factor | The confirmation is gated like every first factor | `security.spec.ts` |
| 4 | Medium | A "weak" pepper such as `p` was accepted, which makes leaked code hashes brute-forceable | Peppers must be at least 16 characters, refused at start-up with advice | `audit-hardening.spec.ts` |
| 5 | Medium | The access JWT's `typ` was set but not checked, so any other HS256 token signed with the same secret would pass | `typ: at+jwt` is required; `none` and other algorithms are refused | `audit-hardening.spec.ts` |
| 6 | Medium | Per-IP limits could be dodged by an IPv6 user rotating addresses inside their own /64 | IPv6 is counted per /64; IPv4-mapped addresses count as IPv4 | `audit-hardening.spec.ts` |
| 7 | Medium | A session lived for ever as long as it was refreshed, so a stolen refresh token kept working indefinitely | An absolute lifetime (`maxSessionAgeMs`, 180 days by default) ends the whole family | `audit-hardening.spec.ts` |
| 8 | Medium | A deeply nested JSON body (a few thousand `[`) overflowed the validation pipe and answered 500 on every public route | `BodyShapeGuard` refuses bodies nested deeper than 12 levels before validation | fuzz test |
| 9 | Medium | The Flutter token storage used the plugin's defaults, which on iOS can sync through iCloud Keychain and restore onto other devices | Tokens are stored encrypted (Android Keystore) and device-bound (iOS first-unlock, this device only) | compile + platform tests |
| 10 | Low | Timing: a code check for an unknown address returned faster than for a known one (no store lookups), which revealed who is registered | An unknown address does the same lock, lookup and failure-count work | `security.spec.ts` (identical store calls) |
| 11 | Low | An account that never confirmed an address could list invitations sent to it | `listMine` returns nothing until the address is confirmed | `invitation.service.spec.ts` |
| 12 | Low | A client-controlled scope type such as `constructor` resolved to a built-in property | Own-property lookup only | `security.spec.ts` |
| 13 | Low | Provider token verification did not pin the algorithm | RS256 pinned for Google and Apple | existing social tests |
| 14 | Low | The in-memory rate-limit store could grow without bound under an address flood | A key cap with oldest-first eviction | `audit-hardening.spec.ts` |
| 15 | Low | The two-factor challenge carried the user id and sign-in method joined by `|`, ambiguous for ids containing the separator | The id is the last field; the method is validated | `security.spec.ts` |
| 16 | Low | The fake password hasher and the contract server could be started in production by mistake | Both refuse to run with `NODE_ENV=production` | `audit-hardening.spec.ts` |
| 17 | Low | The two-factor code window was unbounded | At most two steps either side | `audit-hardening.spec.ts` |

Properties checked and found sound: refresh-token rotation with reuse detection; account-takeover resistance of social linking (only on a provider-verified email,
the squatter's password is wiped); the answers of forgot-password, resend and passwordless do not depend on whether the address exists; the legal page escapes every
value and sends a strict CSP; mail rendering escapes values and drops non-http(s) links; no SQL is built from user input (all query-builder values are bound); error
responses carry only a `reason`; no route answers 5xx or shows internals to malformed input; a forged, tampered or unsigned token opens nothing; every protected route
answers 401 without a session.

## Residual risks and accepted trade-offs

| Risk | Why it remains | What to do |
|---|---|---|
| Account lockout can be used to annoy a person (an attacker who knows an email can trigger the lock) | The alternative is no brute-force protection | Keep the lock short; the real owner can still use a reset or a recovery code. The two-step lock is separate from the password lock |
| `hideRegisteredEmails` is off by default, so registration answers `email_taken` | Hiding it costs usability and breaks clients that rely on the error | Turn it on for public apps. Forgot-password, resend, passwordless and code checks already do not reveal it |
| Rate limits and cooldowns are per process by default | A shared store needs infrastructure the library does not assume | With more than one instance, pass a shared `rateLimitStore` (Redis or the database). The lockouts and code locks already live in the database |
| Google tokens are accepted without a nonce by default | The Google sign-in plugin cannot always send one | Send a nonce where you can and set `requireNonce`; a stolen token is usable until it expires (about an hour) |
| In a browser, tokens in `localStorage` or `sessionStorage` are readable by any script on the page | That is how browsers work | Keep tokens in memory (the default), or hold the refresh token in an httpOnly cookie in your own backend-for-frontend. Ship a strict CSP |
| The Flutter biometric lock is a screen gate, not cryptography: the tokens are not sealed by the biometric | A keystore-bound key would break background refresh | Treat it as app lock. A rooted device defeats it |
| No certificate pinning in the Flutter client | It breaks on certificate rotation and is a policy choice | Add a pinning interceptor to the `Dio` you pass in if your threat model needs it |
| Links in emails carry a one-time token in the query string, which lands in the browser history and, if the page loads third-party resources, in `Referer` | The link is the delivery mechanism | On the landing page read the token, then `history.replaceState` it away; send `Referrer-Policy: no-referrer`. The tokens are single-use and short-lived |
| `X-Device-Id` is chosen by the client, so someone who knows another device's id can set consent for it before sign-in | The id is a random value the legitimate client keeps private | Low impact (consent can be changed after sign-in). Do not use the device id as a secret |
| Unexpected-error logs contain the underlying error text, which can include a database host or connection fragment | The library cannot know what your drivers print | Treat error logs as sensitive and keep them out of client-visible channels |
| A malformed JSON body gets the framework's own `{ message }` answer instead of `{ reason }` | The body parser runs before our filter | Cosmetic. If you want the uniform shape, install `AuthExceptionFilter` globally |
| Dev-only advisories: `minimatch` (moderate, regular-expression DoS) through Jest | Not part of the published package or any runtime path | Update Jest when it ships a patched dependency |
| Maintenance: `flutter_secure_storage` 9.x and `sign_in_with_apple` 7.x are behind the latest majors | Newer majors change storage defaults and APIs | Plan an upgrade and re-test the sign-in flows on devices |

## Deployment checklist

- Secrets: JWT secret at least 32 bytes, peppers at least 16 characters, all random and different per environment (`openssl rand -base64 48`); the two-factor key (32 bytes, base64)
  in a secret manager, never in the repo. Losing or changing it locks every enrolled person out.
- `trust proxy` set correctly behind a load balancer, otherwise every client shares one address in the rate limit and the audit log.
- HTTPS with HSTS; CORS limited to your origins; a strict Content-Security-Policy on any web app that handles tokens.
- A shared rate-limit store with more than one instance.
- `checkSessionOnVerify: true` if signing out must take effect at once.
- `hideRegisteredEmails: true` for public registration; `botProtection` on registration, reset and passwordless; `requireReauthForExport` if exports are sensitive.
- A scheduled job for `purgeDueDeletions` and for `reminders.run()`, and your own cleanup in the deletion hook.
- Monitor `AuthEventSink` events: `login_failed`, `account_locked`, `two_factor_failed`, `recovery_code_used`, `captcha_failed`, `apple_revoke_failed`.
- Android: set `allowBackup="false"` (or exclude the keystore preferences) so tokens are not restored from a cloud backup onto another device.
- Run `pnpm audit --prod` and `flutter pub outdated` as part of your release.

## What this review did not cover

- An independent penetration test, a formal cryptographic review, or a source-code audit by a third party.
- Google, Apple and biometric sign-in on real devices and stores (only compiled and tested with fakes).
- Load and denial-of-service testing; behaviour of your infrastructure, database and network.
- The host application's own code (its `UserStore`, its roles, its domain handlers for invitations).
- Supply-chain controls beyond the dependency audit (reproducible builds, signing, provenance).

Report a vulnerability privately to the repository owners rather than opening a public issue.
