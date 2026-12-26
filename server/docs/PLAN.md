# План: спільний кор auth + legal

Створено 2026-12-26. Це головний план для обох пакетів (`auth-core`,
`../auth-kit`). Контракт: `CONTRACT.md`.

## Навіщо

Логін, реєстрація, підтвердження пошти, відновлення пароля, політики й
reaccept написані тричі (проєкт A, проєкт B, проєкт C). Виправлення
доводиться переносити вручну, і частина губиться.

## Стан проєктів

| | проєкт A | проєкт B | проєкт C |
|---|---|---|---|
| Mobile state | Provider | Riverpod 2.6 | Riverpod 3.5 |
| go_router | є | 14.8 | 18.2 |
| Backend ORM | Prisma 6 | TypeORM 0.3 | TypeORM 1.1 |
| Хешування | bcrypt | argon2 + bcryptjs | bcrypt |
| Пошта | Resend | nodemailer | Resend + nodemailer |
| Legal | `modules/legal-docs` | `legal/` | немає |

## Рішення

- Пакети окремо від проєктів, у своїх репозиторіях.
- Ядро без залежності від ORM, state management і роутера.
- **проєкт A не чіпати**: робочий проєкт, міграція лише за прямою командою.
- проєкт C і проєкт B підключаємо першими.

## Зроблено

**auth-core 0.3.0:** `LegalService`, `OneTimeTokenService`, `AuthService`
(реєстрація, вхід, lockout, верифікація, скидання/зміна пароля, Google/Apple,
профіль, експорт, видалення), `AuthCoreModule.forRoot/forRootAsync`, DTO,
порти, 41 тест.
**auth-kit 0.2.0:** порти, `FlowController`, контролери: `Login`, `Register`,
`SocialSignIn`, `BiometricLock`, `Account`, `VerifyEmail`, `ResetPassword`,
`Legal`, `TermsReaccept`. 34 тести. Деталі: `../../auth-kit/docs/PLAN.md`.

## Що далі (backend)

0. **Готові адаптери під ORM** (`TypeOrmUserStore`, `TypeOrmTokenStore`,
   `TypeOrmLoginThrottleStore`, `TypeOrmLegalStore`, `BcryptHasher`,
   `ArgonHasher`, `GoogleVerifier`, `AppleVerifier`) в окремих пакетах
   `auth-core-typeorm`, `auth-core-social`, щоб проєкт не писав їх сам.
1. **Адаптери `LegalStore`**: TypeORM 1.1 (проєкт C), TypeORM 0.3
   (проєкт B), Prisma (проєкт A, пізніше).
2. **Журнал згод** `consent_log` і поле прийнятих версій на користувачі.
3. **`MailPort`-адаптери** (Resend, nodemailer) і спільні i18n-шаблони.
4. **Сервіси скидання пароля й верифікації** над `OneTimeTokenService`:
   cooldown, однакова відповідь на forgot-password, скидання сесій.
5. **Ротація refresh-токена** з виявленням повторного використання.
6. **Сесії**: список, `logout-all`, вихід з інших після зміни пароля.
7. **Lockout за невдалими входами** (взяти `login-attempts` зі проєкт B).
8. **Об'єднання акаунтів Google ↔ пароль** за підтвердженою поштою.
9. **Видалення акаунта й експорт даних**.
10. OpenAPI-схема контракту.

## Підключення проєктів

| Порядок | Проєкт | Що |
|---|---|---|
| 1 | проєкт C | Legal з нуля: ентіті, міграція, `TypeOrmLegalStore`, контролери, сідер, журнал згод, admin; мобільний адаптер на Riverpod 3 |
| 2 | проєкт B | Замінити власну логіку `legal/` на `LegalService`, додати reaccept і журнал; мобільний адаптер на Riverpod 2 |
| 3 | проєкт A | Лише за прямою командою, останнім |

### Блокери інтеграції (виявлені 2026-12-26)

- **Розповсюдження пакетів.** проєкт C і проєкт B збираються в Docker і CI.
  Залежність `file:../auth-core` зламає ці збірки, бо пакет лежить поза
  контекстом. Потрібен git remote для двох репо, тоді підключення
  `github:org/auth-core#tag` (з `prepare`-збіркою) або приватний реєстр.
  До цього інтеграція можлива лише локально.
- **проєкт C на гілці `admin-panel` з незакоміченими змінами** (`.env.example`,
  `deploy.yml`, `configuration.ts`, `docker-compose.yml`). Інтеграцію робити
  в окремому `git worktree` від `master`, щоб не змішувати.
- **Конвенції проєкт C**, які треба дотримати: міграції замість synchronize,
  явні імена constraint'ів, `AUDITED_TABLES`, `HOME_EXPORT_TABLES`,
  помилки англійською з ключем у `front/app/locales/uk.json`, документація
  українською (`docs/PROJECT.md`).
- Legal-документи глобальні (не прив'язані до дому), тому ентіті **без**
  `home_id`; журнал згод прив'язаний до користувача.

## Ризики

- Розбіжні версії залежностей (`class-validator` 0.14 проти 0.15,
  `@nestjs/typeorm` 10 проти 11, TypeORM 0.3 проти 1.1): peer-діапазони.
- Prisma проти TypeORM: усе, що торкається БД, лише через порти.
- Версіонування двох пакетів: semver і теги.

## Відкриті питання

1. Де лежать пакети: приватні GitHub-репо в `nestkit-studio` чи
   `a personal account`? Це визначає спосіб підключення.
2. Верифікація за замовчуванням: код чи лінк? Чи потрібен веб усім трьом?
3. Які типи документів обов'язкові для reaccept у кожного проєкту?
4. Reaccept блокує застосунок повністю чи достатньо банера?
5. Google/Apple: опційний модуль у kit чи лишається в проєктах?
