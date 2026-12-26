# Контракт auth + legal (чернетка, 2026-12-26)

Джерело правди для `auth-core` і `auth-kit`. Поки це текст, потім стане
OpenAPI. Розбіжності між проєктами, які ще треба вирішити, винесені
наприкінці.

## Legal

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/legal` | Остання версія кожного опублікованого типу: `[{ type, version, effectiveDate }]` |
| GET | `/legal/:type?lang=` | Документ мовою `lang`, інакше `en`. 404, якщо типу нема |
| GET | `/me/legal-status` | `{ needsReaccept, pending: [{ type, version, effectiveDate }] }` |
| POST | `/me/accept-terms` | Тіло `{ versions: { terms: 3, privacy: 2 } }`. Версія має збігатися з поточною, інакше 400 |

Документ: `type`, `language`, `version`, `title`, `sections[{heading?, paragraphs[]}]`,
`effectiveDate` (YYYY-MM-DD), `isPublished`. Опублікована версія
незмінна, правка йде новою версією.

Прийняття пишеться в журнал (користувач, тип, версія, час, ip, user-agent),
а не лише в поле на користувачі.

## Підтвердження пошти

`POST /auth/verify-email`: тіло `{ email, code }` (режим «код») або `{ token }`
(режим «лінк»). `POST /auth/resend-verification`: `{ email }`, cooldown на клієнті
і throttling на сервері.

## Відновлення пароля

1. `POST /auth/forgot-password` `{ email }`: завжди однакова відповідь, не
   розкриває, чи існує email.
2. `POST /auth/verify-reset-code` `{ email, code }` → `{ resetToken }`
   (режим «код»), або лінк веде з токеном одразу.
3. `POST /auth/reset-password` `{ resetToken, newPassword }`: скидає всі сесії.

## Коди помилок (клієнт мапить на `AuthErrorCode`)

| HTTP | Значення | `AuthErrorCode` |
|---|---|---|
| 400 | невірний код | `invalidCode` |
| 410 | код прострочений | `expiredCode` |
| 429 | забагато спроб / throttling | `rateLimited` |
| 401 | не авторизований | `unauthorized` |
| 400 | помилка валідації | `validation` |
| 404 | не знайдено | `notFound` |

`OneTimeTokenError.reason`: `invalid` → 400, `expired` → 410,
`too_many_attempts` → 429.

## Розбіжності між проєктами (станом на 2026-12-26)

| | проєкт A | проєкт B | проєкт C |
|---|---|---|---|
| verify-email | код | токен | JWT-токен |
| reset | `verify-otp` + `reset-password` | `reset-password` | `reset-password` |
| legal | `GET /legal/:kind` | `GET /legal`, `GET /legal/:type` | немає |
| reaccept | `needsReaccept` у відповіді логіну | немає | немає |

Рішення: проєкт вмикає свій режим верифікації, легасі-шляхи лишаються
до міграції.
