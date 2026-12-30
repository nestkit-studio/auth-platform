# Migrating

## To 0.21: refresh from an httpOnly cookie (additive)

Nothing to change. The web client gains `refreshFromCookie: true` and `refreshSession()` (see `docs/web/README.md`).

## To 0.20.2: erasing an account also erases its technical records (behaviour fix)

`deleteAccount` now also deletes the user's session rows (IP, device), the sign-in log (also failed attempts under their email) and the lock counters. Before, only the sessions were revoked and these rows stayed. Custom stores can implement the new optional `SessionStore.deleteAllForUser`, `LoginAuditStore.deleteForUser` and `SessionIssuer.purge`; the TypeORM and memory stores already do.

## To 0.20.1: project messages pass through (behaviour fix)

An `HttpException` that your own code throws inside a package call (for instance from an `AccountDeletionHook`) now keeps its text in the answer (`message`) for statuses below 500. Before, only the `reason` was sent and the text was lost. Server errors still never show their text.

## To 0.20: suspended accounts (additive)

Nothing to change. `AuthUser.suspendedAt` is optional; when your `UserStore` returns it, every way in answers 403 `account_suspended`. New reason `account_suspended` in the web client and `AuthErrorCode.accountSuspended` in Flutter (texts in the five languages).

## To 0.19: one configuration object (additive; 0.19.1: a built service may be passed instead of options)

Nothing to change. `createAuthPlatform(config)` and `AuthPlatformServicesModule.forRootAsync` (in `auth-platform/http`) build and wire every service from one object, and `typeOrmStores(dataSource)`
(in `auth-platform/typeorm`) provides all the stores. Your own hand-written module keeps working; moving to the object removes the wiring code. Differences to know when you move: `checkSessionOnVerify` is **on** by default
in the object (a signed-out access token stops working at once), and a misconfigured feature stops the start-up with a message instead of failing on the first request.

## To 0.18: `authorizedFetch` (additive)

Nothing to change. The web client gains `authorizedFetch(url, init)` for calls to your own API with the session attached (see `docs/web/README.md`), the options `apiOrigins` and `appFetch`, and the client-side reason `forbidden_origin`.

## To 0.17: the email design is the project's, not the library's

0.16 briefly put themes and a designed layout inside the library. That was the wrong place: emails look different in every app. 0.17 takes it out again and gives you the pieces instead.

- `TemplatedMailPort(transport, from, renderer)`: the third argument is now **your renderer** `(message) => { subject, text, html }`, not an options object. Without one it uses the unstyled `plainMailRenderer`.
  The options `theme`, `texts` and `render` are gone.
- `renderAuthMail(template, locale, params)` is back to its plain three-argument form and returns an unstyled email.
- The designed layout, the theme and the preview script moved to `examples/email/` in the repository: copy the folder into your project and change it. It is tested there. `designedMailRenderer({ theme })` there plays
  the role the old `theme` option did.
- New in the library: `MAIL_CATALOG` / `MAIL_TEMPLATES` (every email and its data), `MAIL_COPY` (the default wording as data), `TemplateIdMailPort` (for templates stored in your email service).

See [`server/MAIL.md`](server/MAIL.md).

## To 0.15: security hardening (behaviour changes)

Nothing in the wire contract changed. These can affect a deployment:

- **Peppers must be at least 16 characters** (`SessionService`, `OneTimeTokenService`, `TwoFactorService.recoveryPepper`). A shorter one now fails at start-up with advice. Changing a pepper invalidates outstanding codes and, for the session pepper, signs everyone out: pick the new value at a quiet moment.
- **Sign-ins now have an absolute lifetime of 180 days** (`maxSessionAgeMs`), however often they are refreshed. Raise or lower it to taste.
- **Wrong code guesses lock the address or account for an hour after five failures** (`codeMaxFailures`, `codeLockMs`), also across re-issued codes. The `too_many_attempts` answer now also appears while locked.
- **The access token must carry `typ: at+jwt`.** Tokens issued by earlier versions of this library already do.
- **IPv6 clients are rate-limited per /64** and IPv4-mapped addresses as IPv4.
- **Request bodies nested deeper than 12 levels are refused with `validation`.**
- **The fake password hasher and the contract server refuse to run with `NODE_ENV=production`.**
- **Flutter:** tokens are stored device-bound and Android-encrypted by default (`secureTokenStorage`). A device that restored an app from a backup will ask the person to sign in again.

## To 0.14: names

Everything is now called what it is, with one product name. Nothing changed in behaviour or in the wire contract.

## Install and imports (0.13 and earlier)

| Before | Now |
|---|---|
| npm `auth-core` (`github:…#vX&path:/server`) | npm `auth-platform` (`github:nestkit-studio/auth-platform#vX`), imports `auth-platform`, `auth-platform/http`, `/typeorm`, `/mail`, ... |
| npm `auth-client` (`&path:/web`) | the same npm package: `import … from 'auth-platform/client'` |
| pub `auth_kit`, `auth_kit_dio`, `auth_kit_platform` (`path: flutter`, `path: flutter/packages/...`) | one pub package `auth_platform`, no `path:`; `import 'package:auth_platform/auth_platform.dart';` |
| `allowBuilds: { auth-core: true }` / `{ auth-client: true }` | `allowBuilds: { auth-platform: true }` |
| `dist/testing/contract-server.js` | `dist/server/testing/contract-server.js` |
| `AUTH_KIT_E2E_URL`, `AUTH_CLIENT_E2E_URL`, `AUTH_CORE_PG_URL` | `AUTH_E2E_URL` (also `AUTH_E2E_GRACE_URL`), `AUTH_PG_URL` |

## Names in code (0.14)

| Before | Now |
|---|---|
| Dart `AuthKitConfig`, `AuthKit`, `AuthKitException` | `AuthPlatformConfig`, `AuthPlatform`, `AuthPlatformException` |
| Server `AuthCoreModule`, `AuthCoreModuleOptions`, `AuthCoreSettings` | `AuthPlatformModule`, `AuthPlatformModuleOptions`, `AuthPlatformSettings` |
| `createAuthCoreEntities`, `authCoreEntities` | `createAuthPlatformEntities`, `authPlatformEntities` |
| `NudgeService`, `NudgeRule`, `NudgeStore`, `TypeOrmNudgeStore`, `MemoryNudgeStore` | `ReminderService`, `ReminderRule`, `ReminderStore`, `TypeOrmReminderStore`, `MemoryReminderStore` |
| Table `auth_core_nudges` | `auth_core_reminders` (new in 0.8, so most databases do not have it yet; rename it by hand if yours does) |
| Web `WebStorageTokens`, type `Reauth` | `BrowserTokenStorage`, `ReauthProof` (the same name the server uses) |
| Export format `auth-core.export/1` | `auth-platform.export/1` |

## What did not change, on purpose

- The tables `auth_core_*` (except the reminders table above) and their indexes: they live in your databases, and renaming them would force a migration for no gain.
- Every route, request body, `reason` key and header.
- Class names of controllers, ports, screens and services other than those listed.
