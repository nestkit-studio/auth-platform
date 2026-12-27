# CLAUDE.md

Монорепо `auth-platform`: `server/` (NestJS, пакет `auth-core`) і `flutter/` (пакети `auth_kit*`). Правила кожної частини в
`server/CLAUDE.md` і `flutter/CLAUDE.md`. Контракт між ними: `server/docs/CONTRACT.md`.

## Git

- Гілка за замовчуванням `main`.
- Commit messages англійською, без AI-атрибуції (трейлера співавторства і рядка "Generated with Claude Code").
- Робочі проєкти не чіпати: міграція лише за прямою командою.
- Зміна контракту: сервер, клієнт, `CONTRACT.md` і наскрізні тести в одному коміті.

## Релізи

Одна версія на весь репо: `scripts/release.sh X.Y.Z`, коміт, тег `vX.Y.Z`, push. Підпакети Flutter залежать від `auth_kit` за тим самим
тегом (`pubspec_overrides.yaml` дає локальний шлях для розробки), сервер ставиться з `#vX.Y.Z&path:/server`.

## Перевірка перед релізом

Тести обох частин і наскрізні тести проти `contract-server` (див. README). Лише після цього тег.
