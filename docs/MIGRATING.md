# Migrating

## To 0.16: designed emails

No code changes are required. `TemplatedMailPort` takes an optional third argument (`theme`, `texts`, `render`), and `renderAuthMail` an optional fourth. Emails you already send now come out
as designed messages (a card with a button, a code box, a footer) instead of plain paragraphs, in a neutral blue look until you pass a `theme`. See "Emails in your design" in
`docs/server/INTEGRATION.md`. If you compared email HTML in your own tests, update them; the plain-text version still contains the same code, link and wording.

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
