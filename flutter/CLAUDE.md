# CLAUDE.md

Flutter-пакет `auth_kit`. Дивись `README.md` і `docs/PLAN.md`.

## Правила

- Не додавати залежності від `provider`, `flutter_riverpod`, `go_router`,
  `dio`, `intl` тощо в `dependencies`. Пакет має працювати в проєктах із
  різним state management. Якщо потрібен Dio-адаптер, він іде в окремий
  пакет `auth_kit_dio`.
- Контролери не імпортують `package:flutter/material.dart` і не показують
  UI. Дозволено лише `package:flutter/foundation.dart`.
- Помилки тільки через `AuthKitException` / `AuthErrorCode`. Транспортні
  винятки мапить адаптер, не контролер.
- Нові порти бекенду додаються окремими `interface`-ами, а не в існуючі,
  щоб додаток реалізовував лише потрібне.
- `notifyListeners()` викликається через `notify()`: запит може
  завершитися після `dispose`.
- Тести: фейк-бекенд у `test/fakes.dart`, без моків-бібліотек.

## Git

- Гілка за замовчуванням `main`.
- Commit messages англійською, без AI-атрибуції (трейлера співавторства
  і рядка "Generated with Claude Code").
- проєкт A і інші проєкти не чіпати з цього репо без прямої команди.

## Команди

```bash
flutter pub get
flutter analyze
flutter test
```

## Релізи

Підпакети (`packages/*`) залежать від `auth_kit` за git-тегом, а не за `path`:
інакше споживач із `ref: vX.Y.Z` отримує конфлікт версій `pub`. Локально це
перекриває `pubspec_overrides.yaml`. Реліз: `scripts/release.sh X.Y.Z`, коміт,
тег `vX.Y.Z`, push. Усі три пакети версіонуються разом.
