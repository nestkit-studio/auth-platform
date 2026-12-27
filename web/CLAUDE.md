# CLAUDE.md

The web client, published as `auth-platform/client`. See `docs/web/README.md`; the contract is `docs/CONTRACT.md`.

## Rules

- No runtime dependencies. `fetch` only; everything else is ours.
- One error type, `AuthClientError`. Its message is the reason only: never put a request body, a header, a URL or a token into an error, a log or `toString`.
- Sign-in calls store tokens and return `{ deletionCancelled }`; they never return tokens.
- A 401 refreshes only when the reason is absent or `unauthorized`. Credential routes never refresh. One refresh in flight at a time.
- A refresh ends the session only on a definite refusal (not a 5xx, a 429 or no network).
- Tests: a scripted `fetch` for units; end-to-end against `contract-server` when `AUTH_E2E_URL` is set.
- A contract change goes in one commit with the server and the Flutter client.

## Git

- The default branch is `main`. Commit messages in English with no AI attribution. Author: the project noreply address.
- Documentation in English.

## Commands

```bash
pnpm install
pnpm run test:web
pnpm run build
```
