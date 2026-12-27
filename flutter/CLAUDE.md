# CLAUDE.md

Flutter package `auth_kit`. See `README.md` and `docs/PLAN.md`.

## Rules

- Do not add `provider`, `flutter_riverpod`, `go_router`, `dio`, `intl` and the like to `dependencies`. The package must work in projects with
  different state management. The Dio adapter lives in the separate package `auth_kit_dio`.
- Controllers do not import `package:flutter/material.dart` and show no UI. Only `package:flutter/foundation.dart` is allowed.
- Errors go through `AuthKitException` / `AuthErrorCode` only. The adapter maps transport exceptions, not the controller.
- New backend ports are separate interfaces, not additions to existing ones, so an app implements only what it needs.
- Call `notifyListeners()` through `notify()`: a request may finish after `dispose`.
- Tests: the fake backend in `test/fakes.dart`, no mocking libraries.

## Git

- The default branch is `main`.
- Commit messages in English, with no AI attribution (no co-author trailer, no "Generated with Claude Code" line).
- Do not touch working projects from this repo without a direct command.

## Commands

```bash
flutter pub get
flutter analyze
flutter test
```

## Releases

The sub-packages (`packages/*`) depend on `auth_kit` by git tag, not by `path`: otherwise a consumer with `ref: vX.Y.Z` gets a `pub` version
conflict. Locally `pubspec_overrides.yaml` overrides this. Release from the repo root: `scripts/release.sh X.Y.Z`, commit, tag `vX.Y.Z`, push.
All three packages share one version with the server.
