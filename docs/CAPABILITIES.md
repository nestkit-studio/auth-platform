# What auth-platform covers

One library, three parts: the **server** (NestJS, `auth-platform`), the **web client** (`auth-platform/client`) and the **Flutter package** (`auth_platform`).
`✔` means the part supports it, `server` means it is a server job that clients only call or display, `—` means not applicable. The reference per part is in
`docs/server/FEATURES.md`, `docs/flutter/FEATURES.md` and `docs/web/README.md`; the wire format is in `docs/CONTRACT.md`.

## Sign-in and accounts

| Capability | What it does | Server | Web | Flutter |
|---|---|---|---|---|
| Email + password | Registration with a password policy (length, not equal to the email, 72-byte bcrypt limit, breach check against Have I Been Pwned by k-anonymity), lockout per account, per-IP limits | ✔ | ✔ | ✔ |
| Login by phone (a client option) | The Flutter sign-in field can take an email or a phone number (`allowPhone`) for a backend that supports it. The auth-platform server itself signs in by email only | — | — | ✔ |
| Email confirmation | A code or a link; resend with a cooldown; confirming opens the session | ✔ | ✔ | ✔ |
| Password reset | Email → code → new password, or a link token; resets all sessions | ✔ | ✔ | ✔ |
| Passwordless sign-in | An emailed code or link; optional sign-up on first use; same answer for known and unknown addresses | ✔ | ✔ | ✔ |
| Google and Apple sign-in | Provider tokens verified (signature, issuer, audience, expiry, nonce); linking only on a provider-verified email; Apple code exchange and token revocation on deletion | ✔ | ✔ (token in) | ✔ (plugins) |
| Two-step sign-in (TOTP) | Authenticator app codes (RFC 6238) plus 10 one-time recovery codes; gates every first factor; each code works once; lockout on guessing | ✔ | ✔ | ✔ |
| Bot protection | Turnstile, hCaptcha and reCAPTCHA v2/v3 on registration, sign-in, reset, resend, passwordless | ✔ | ✔ (token hook) | ✔ (token hook) |
| Change password, set a password for a social/passwordless account, unlink a provider | Always keeps at least one way to sign in | ✔ | ✔ | ✔ |
| Change email | A code or link to the new address, a notice to the old one | ✔ | ✔ | ✔ |
| Proof of identity for sensitive actions | A password, a fresh provider token or an emailed code, plus the second factor when on | ✔ | ✔ | ✔ |
| Biometric app lock | Face ID, Touch ID, Android biometrics with a background grace period | — | — | ✔ |

## Sessions and devices

| Capability | What it does | Server | Web | Flutter |
|---|---|---|---|---|
| Suspended accounts | An admin can block an account: every way in is refused with `account_suspended` (after the person proved it is theirs); existing sessions are ended with `logoutAll` | ✔ | ✔ | ✔ |
| Access and refresh tokens | Short JWT (HS256, typed) plus an opaque refresh token with rotation; reuse of an old token revokes the whole family; absolute lifetime cap (180 days by default) | ✔ | ✔ | ✔ |
| Transparent refresh on the client | One refresh for all parallel requests, one retry; a 5xx, a 429 or no network never ends the session | — | ✔ | ✔ |
| Immediate sign-out | Optional per-request session check so revocation is instant | ✔ | ✔ | ✔ |
| Devices and history | List devices, sign out of one, others or all; recent sign-ins; a "new device" email | ✔ | ✔ | ✔ |
| Calls to your own API | `authorizedFetch`: your endpoints with the session's token, one shared refresh on an expired token and one repeat, the token only to allowed origins | — | ✔ | — |
| Secure token storage | Memory by default in the browser; `refreshFromCookie`: the refresh token only in an httpOnly cookie, the client keeps just the access token; the platform keystore (device-bound, encrypted) in Flutter | — | ✔ | ✔ |

## Legal and consent

| Capability | What it does | Server | Web | Flutter |
|---|---|---|---|---|
| Legal documents | Blocks (text, lists, tables, highlights), versions, effective dates, translations with a fallback | ✔ | ✔ | ✔ |
| Re-acceptance | Material versus non-material changes, a deadline to accept ("later" until then, blocking after), "what changed" notes, an acceptance log with IP and user agent | ✔ | ✔ | ✔ |
| Admin workflow | Draft → publish, immutable published versions, Markdown import, a public HTML page for store listings | ✔ | — | — |
| Consent by category | Analytics, ads, marketing: opt-in, withdrawal, a change log, a choice before sign-in moved into the account | ✔ | ✔ | ✔ |
| Policy footer and links | The "by continuing you agree" footer widget | — | — | ✔ |

## Account data and lifecycle

| Capability | What it does | Server | Web | Flutter |
|---|---|---|---|---|
| Data export | A JSON file with profile, providers, consents, sign-in history and your own data; no hashes or tokens | ✔ | ✔ | ✔ |
| Account deletion | Immediate, or scheduled with a grace period and restored by signing in; cleanup hooks; final erasure by a scheduled job | ✔ | ✔ | ✔ |
| Invitations | By email into a home, family or team: expiry, one email a day per address, a daily limit, answered only by the addressee with a confirmed email | ✔ | ✔ | ✔ |
| Reminders | Repeats, pauses, one per person per run, consent check; a ready "confirm your email" rule | ✔ | — | — |

## Platform pieces

| Capability | What it does |
|---|---|
| One configuration object | `createAuthPlatform` / `AuthPlatformServicesModule` build and wire every service from one object; `typeOrmStores` fills all stores; a bad secret or a feature without its store stops the start-up |
| Email | The library decides when an email goes out and what data it carries (a catalogue of 16 emails with their data); **the design belongs to your project**: your own templates, templates stored in your email service (Resend, Postmark, SendGrid), or a copy of the tested example design in `examples/email`. Default wording in English, Ukrainian, Polish, German and Czech as data; an unstyled renderer for development; escaping helpers; Resend and nodemailer transports |
| Errors | One format `{ reason, retryAfter?, challenge? }`; clients translate by `reason`; optional English default texts with per-key overrides |
| Storage | TypeORM stores and ready SQL for Postgres (`migrations/postgres.sql`); every store is behind a port, so another ORM can implement it |
| Texts and look (Flutter) | Ready screens with slots to replace the scaffold, fields and buttons; strings in five languages with per-key overrides |
| One-object setup (Flutter) | `AuthPlatformConfig` sets the address, paths, headers, hooks and texts; no per-project glue code |
| Test tools | In-memory ports and a live contract server that the Flutter and web clients run end-to-end tests against |

## What it deliberately does not do

- Passkeys (WebAuthn), SMS codes, or enterprise single sign-on.
- Authorisation (roles and permissions): it answers "who is this", your app answers "may they".
- Hosting the user table: every project keeps its own `UserStore`.
- Rendering a captcha widget or a QR code: it takes the token and gives you the link.
