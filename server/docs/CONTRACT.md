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

## Формат помилки

Тіло відповіді з помилкою: `{ "reason": "<AuthError.reason | SessionError.reason>", "message"?: string }`.
Flutter-адаптер `auth_kit_dio` мапить `reason` на `AuthErrorCode`, а статус HTTP
лишається запасним варіантом. Успішні відповіді входу, верифікації й соціального
входу повертають `{ accessToken, refreshToken }`.

## Акаунт

| Метод | Шлях | Опис |
|---|---|---|
| POST | `/auth/register` | `{ email, password, locale?, acceptedVersions }`: `acceptedVersions` обов'язковий, якщо підключено legal (інакше `terms_not_accepted`); шле код або лінк. Відповідь 204 |
| POST | `/auth/login` | `{ email, password }` → сесія |
| POST | `/auth/google`, `/auth/apple` | `{ idToken, nonce?, acceptedVersions?, authorizationCode? }` → сесія. Apple: `nonce` обов'язковий (сире значення, у токені SHA-256), `authorizationCode` потрібен для відкликання при видаленні |
| POST | `/auth/change-password` | `{ current, next }`, скидає інші сесії |
| POST | `/auth/logout-all` | скидає всі сесії |
| POST | `/auth/refresh` | `{ refreshToken }` → нова пара; повторне використання старого токена скасовує пристрій |
| POST | `/auth/logout` | вихід із поточного пристрою |
| GET | `/me/sessions` | `[{ familyId, deviceName, ip, createdAt, lastUsedAt, current }]` |
| DELETE | `/me/sessions/:familyId` | вихід з одного пристрою |
| POST | `/me/sessions/revoke-others` | вихід з усіх, крім поточного |
| GET | `/me/logins` | останні входи (успішні й невдалі) |
| PATCH | `/me` | `{ locale? }` |
| POST | `/me/email` | `{ email, password?, social? }` (підтвердження особи як у видаленні), код/лінк іде на нову адресу |
| POST | `/me/email/confirm` | `{ email, code }` або `{ email, token }` |
| GET | `/me` | `{ id, email, emailVerified, locale, hasPassword }` |
| POST | `/me/export` | `{ password?, social? }` → JSON формату `auth-core.export/1`: `user`, `identities`, `consents`, `loginHistory`, `data` (дані проєкту); без хешів і токенів. Тіло потрібне лише з `requireReauthForExport` |
| DELETE | `/me` | `{ password? , social?: { provider, idToken, nonce? } }`: пароль, якщо `hasPassword`, інакше свіжий id-токен свого провайдера. Відповідь `200 { scheduledFor }`: дата остаточного стирання (пільговий період) або `null`, якщо стерто одразу. Усі сесії скасовуються |

### Видалення з пільговим періодом

З `deletionGraceMs > 0` `DELETE /me` лише планує стирання: сесії скасовуються, на пошту йде лист з датою.
`POST /auth/login` (або соціальний вхід) до цієї дати скасовує видалення, у відповіді `deletionCancelled: true`
і лист «видалення скасовано». Після дати вхід неможливий (як для неіснуючого акаунта), а остаточне
стирання робить `AuthService.purgeDueDeletions()`, який проєкт запускає за розкладом.

### `AuthError.reason` → HTTP

| reason | HTTP |
|---|---|
| `email_taken` | 409 |
| `invalid_credentials`, `wrong_password` | 401 |
| `email_not_verified` | 403 |
| `account_locked`, `too_many_attempts`, `resend_too_soon` | 429 |
| `weak_password`, `invalid_code`, `social_email_unverified` | 400 |
| `expired_code` | 410 |
| `social_unavailable` | 501 |
| `email_unchanged` | 400 |
| `unsupported_locale` | 400 |
| `password_too_long`, `password_breached`, `terms_not_accepted` | 400 |
| `reauth_required` | 401 |
| `not_found` | 404 |

`SessionError.reason`: усе → 401. `reuse_detected` варто логувати як подію безпеки,
`rotated_recently` клієнт обробляє повтором із новим токеном.

### Безпека, закладена в `AuthService`

- Однакова відповідь для невідомого email у `forgot-password`, `login`, верифікації.
- Lockout за email після N невдач; успішний вхід і скидання пароля обнуляють лічильник.
- Скидання пароля і зміна пароля скидають усі сесії.
- Об'єднання з Google/Apple лише за підтвердженою провайдером поштою. Якщо в
  акаунта пошта була непідтверджена, пароль знімається (захист від захоплення
  акаунта попередньою реєстрацією на чужу пошту).
- Видалення акаунта з паролем вимагає пароль. Для соціального акаунта
  повторну автентифікацію (свіжий id-токен) має зробити адаптер проєкту.
- Cooldown на повторну відправку тримається в пам'яті процесу: для кількох
  інстансів додати `@nestjs/throttler` на ендпоінти.

## Розбіжності між проєктами (станом на 2026-12-26)

| | Проєкт A | Проєкт B | Проєкт C |
|---|---|---|---|
| verify-email | код | токен | JWT-токен |
| reset | `verify-otp` + `reset-password` | `reset-password` | `reset-password` |
| legal | `GET /legal/:kind` | `GET /legal`, `GET /legal/:type` | немає |
| reaccept | `needsReaccept` у відповіді логіну | немає | немає |

Рішення: проєкт вмикає свій режим верифікації, легасі-шляхи лишаються
до міграції.
