# auth-client

A dependency-free TypeScript client for the auth-platform contract, for browsers (Nuxt, Vue, React, plain pages) and Node. It signs in, keeps the tokens,
refreshes them once for all parallel requests, handles two-step sign-in, and throws a single `AuthClientError` whose `reason` you translate.

Server: [`../server/README.md`](../server/README.md). The routes and bodies are in [`../CONTRACT.md`](../CONTRACT.md). Mobile counterpart: [`../flutter/README.md`](../flutter/README.md).

## Install

```bash
# pnpm-workspace.yaml needs: allowBuilds: { auth-platform: true }   (the package builds itself on install)
pnpm add "github:nestkit-studio/auth-platform#v0.21.0"
```

The repo is private: CI and Docker need access (a PAT or a deploy key).

## Quick start

```ts
import { AuthClient, AuthClientError, BrowserTokenStorage } from 'auth-platform/client';

const auth = new AuthClient({
  baseUrl: 'https://api.example.com',
  deviceId: getOrCreateDeviceId(),          // stable per browser profile; drives "new device" emails and consent before sign-in
  onSessionExpired: () => router.push('/login'),
  // storage: new BrowserTokenStorage(sessionStorage),   // default is memory: see "Where the tokens live"
});

try {
  await auth.login(email, password);
} catch (e) {
  if (e instanceof AuthClientError) {
    if (e.needsTwoFactor) return showCodeForm(e.challenge!);   // second step, below
    return showError(e.reason, e.retryAfter);                  // translate by e.reason
  }
  throw e;
}
const me = await auth.me();
```

## What it covers

| Area | Calls |
|---|---|
| Sign-in | `login`, `register`, `verifyEmailWithCode/Token`, `resendVerification`, `forgotPassword`, `verifyResetCode`, `resetPassword`, `requestLoginCode`, `loginWithCode/Token`, `signInWithSocial`, `completeTwoFactor`, `logout`, `logoutAll` |
| Account | `me`, `updateLocale`, `loginMethods`, `changePassword`, `setPassword`, `requestEmailChange`, `confirmEmailChange`, `unlinkProvider`, `exportData`, `deleteAccount`, `requestReauthCode` |
| Two-step | `twoFactor.status/begin/enable/disable/regenerateRecoveryCodes` |
| Devices | `sessions.list/revoke/revokeOthers/recentLogins` |
| Legal | `legal.list/get/status/accept` (documents come as blocks: text, lists, tables, highlights) |
| Consent | `consents.get/set/withdrawAll/history/claim` and `consents.anonymous.get/set` before sign-in |
| Invitations | `invitations.create/listForScope/cancel/mine/accept/decline` |

## Two-step sign-in

```ts
try {
  await auth.login(email, password);
} catch (e) {
  if (e instanceof AuthClientError && e.needsTwoFactor) {
    // Keep the challenge in memory only: never in a URL, a log or localStorage. It is good for a few minutes.
    await auth.completeTwoFactor(e.challenge!, codeFromTheUser);    // an authenticator code or a recovery code
  }
}
```

Turning it on: `const s = await auth.twoFactor.begin({ password })` gives `s.otpauthUri` (render it as a QR code with your own library) and `s.secret`; then
`const recoveryCodes = await auth.twoFactor.enable(code)`. The recovery codes are shown once: make the person save them.
Sensitive calls (`deleteAccount`, `requestEmailChange`, `unlinkProvider`, `twoFactor.disable`...) take a proof: `{ password }`, `{ social }` or `{ emailCode }`, plus `twoFactorCode` when it is on.

## Sessions and refreshing

A 401 caused by an expired access token triggers **one** refresh for all requests that failed at the same time, then each is retried once. A 401 with any other reason (wrong
password, two-step needed) is the answer to that request and refreshes nothing. If the refresh token is refused for good the tokens are cleared and `onSessionExpired` fires; a server
error, a rate limit or a lost connection leaves the session alone so the next request tries again. After `rotated_recently` (another tab refreshed first) it takes the tokens that tab stored.

## Errors

`AuthClientError` has `reason` (a key like `invalid_credentials`, `two_factor_required`, `account_locked`, `network`), `status`, `retryAfter` (seconds) and `challenge`.
Its `message` is only the reason: it never contains a request body, a header or a token, so it is safe to log. Translate by `reason`; the English default texts are in
the server (`DEFAULT_ERROR_MESSAGES`) if you need a starting point.

## Calls to your own API

The same session works for the rest of your backend (recipes, orders, anything behind the access token):

```ts
const res = await auth.authorizedFetch('https://api.example.com/recipes', { method: 'POST', body: JSON.stringify(recipe), headers: { 'Content-Type': 'application/json' } });
```

It attaches the access token, and on a 401 caused by an expired token refreshes once (shared with every other request that failed at the same time) and repeats the request once. You get a real
`Response`. A 401 with another `reason` is the answer to that request and refreshes nothing. The body must be replayable (a string, `FormData`, `Blob`), not a stream.

The token only goes to the origin of `baseUrl` and to the origins in `apiOrigins`; any other URL throws `AuthClientError('forbidden_origin')` before a request is made, so a mistyped or attacker-influenced
URL cannot leak it. A relative address (`/api/recipes`) means the page's origin, as with `fetch`.

```ts
new AuthClient({ baseUrl: 'https://auth.example.com/v2', apiOrigins: ['https://api.example.com'] })
```

## Captcha

If the backend turns on `botProtection`, give the client your widget:

```ts
new AuthClient({ baseUrl, captchaToken: (action) => turnstile.getToken(action) })   // 'register' | 'login' | 'forgot' | 'resend' | 'passwordless'
```

The token goes in `X-Captcha-Token` on those requests only.

## Where the tokens live

The default is memory: the safest choice, at the price of signing in again after a reload. `BrowserTokenStorage(sessionStorage)` or `(localStorage)` survive a reload but any script on your
page can read them, so one XSS bug becomes an account takeover. For the strongest setup keep the refresh token in an httpOnly cookie handled by your own backend-for-frontend and
give this client a `TokenStorage` that talks to it. Write your own `TokenStorage` (three methods) for that or for Electron, Capacitor and the like.

**The strongest setup, built in: `refreshFromCookie: true`.** Your backend puts the refresh token in an httpOnly cookie (path-limited to the refresh route) and reads it back on `/auth/refresh`; the client keeps only the short
access token in memory, sends requests with credentials and calls refresh with no token in the body. After a reload, start the page with `await auth.refreshSession()` (`true`: signed in, `false`: show the sign-in page).
Several tabs are serialised with a Web Lock, because the cookie rotates on every refresh. The backend part (moving the token between body and cookie) is yours: a small interceptor and middleware.

**Server-side rendering:** create one client per browser session, never one shared object on the server, or one visitor's tokens would reach another.

## Options

`baseUrl`, `storage`, `headers` (sent with every request), `deviceId`, `deviceName`, `paths` (override single routes, see `DEFAULT_PATHS`), `captchaToken`, `onSessionExpired`, `timeoutMs` (default 20 s), `fetch`.

## Development

```bash
pnpm install                                  # at the repo root
pnpm run test:web                             # unit tests with a scripted server
pnpm run build && PORT=4010 ACCESS_TTL=2 node dist/server/testing/contract-server.js &
AUTH_E2E_URL=http://127.0.0.1:4010 pnpm run test:web     # also runs 4 end-to-end tests against a live server
```
