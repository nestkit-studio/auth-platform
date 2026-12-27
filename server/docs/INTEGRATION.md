# Підключення auth-core до NestJS-проєкту

Покроковий посібник. Що пакет вміє, дивись у `FEATURES.md`, контракт ендпоінтів у `CONTRACT.md`.
Приклади написані під TypeORM і Postgres; для Prisma логіка та сама, лише свої реалізації портів.

## 0. Що знадобиться

- NestJS 10+, `class-validator`, `class-transformer`, `@nestjs/core`.
- Доступ до приватного репо `nestkit-studio/auth-platform` у середовищі збірки (Docker, CI): PAT або deploy key.
- Для готових адаптерів: `typeorm` ≥ 0.3, `jose` ≥ 5, `bcrypt` або `bcryptjs` (чи `argon2`).

## 1. Встановлення

```bash
pnpm add "github:nestkit-studio/auth-platform#v0.9.0&path:/server" jose bcryptjs
```

Пакет збирається під час встановлення (`prepare`). У Docker/CI дайте доступ до приватного репо:

```bash
git config --global url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
```

У `pnpm-workspace.yaml` дозвольте збірку: `allowBuilds: { auth-core: true }`.

## 2. Таблиці

Додайте схеми пакета у DataSource разом із власними сутностями:

```ts
import { createAuthCoreEntities } from 'auth-core/typeorm';

TypeOrmModule.forRoot({
  type: 'postgres',
  entities: [...createAuthCoreEntities({ dateType: 'timestamptz' }), User],
  synchronize: false,
  migrationsRun: true,
});
```

Таблиці `auth_core_*` створіть міграцією. Готовий SQL: `node_modules/auth-core/migrations/postgres.sql`
(скопіюйте в свою міграцію або згенеруйте `typeorm migration:generate`). На MySQL оберіть `dateType: 'datetime'`.

## 3. Користувачі: свій `UserStore`

Таблиця користувачів у кожного проєкту своя, тому цей порт пишете ви. Додайте до вашої сутності поля
`passwordHash` (nullable), `emailVerifiedAt` (nullable), `locale`, `deletionDueAt` (nullable, з індексом),
таблицю чи колонки для прив'язаних провайдерів.

```ts
@Injectable()
export class TypeOrmUserStore implements UserStore {
  constructor(@InjectRepository(User) private readonly users: Repository<User>,
              @InjectRepository(UserIdentity) private readonly identities: Repository<UserIdentity>) {}

  findByEmail(email: string) { return this.users.findOneBy({ email }); }          // email завжди lowercase
  findById(id: string) { return this.users.findOneBy({ id }); }
  async findByIdentity(provider: SocialProvider, providerUserId: string) {
    const i = await this.identities.findOne({ where: { provider, providerUserId }, relations: { user: true } });
    return i?.user ?? null;
  }
  create(d: CreateUserData) {
    return this.users.save(this.users.create({
      email: d.email, passwordHash: d.passwordHash, locale: d.locale,
      emailVerifiedAt: d.emailVerified ? new Date() : null, deletionDueAt: null,
    }));
  }
  async markEmailVerified(id: string) { await this.users.update({ id, emailVerifiedAt: IsNull() }, { emailVerifiedAt: new Date() }); }
  async updateEmail(id: string, email: string) { await this.users.update(id, { email }); }
  async setLocale(id: string, locale: string) { await this.users.update(id, { locale }); }
  async setPasswordHash(id: string, passwordHash: string | null) { await this.users.update(id, { passwordHash }); }
  async linkIdentity(userId: string, provider: SocialProvider, providerUserId: string) {
    await this.identities.insert({ userId, provider, providerUserId });
  }
  async scheduleDeletion(id: string, dueAt: Date) { await this.users.update({ id, deletionDueAt: IsNull() }, { deletionDueAt: dueAt }); }
  async cancelDeletion(id: string) { await this.users.update(id, { deletionDueAt: null }); }
  findDueForDeletion(now: Date, limit: number) {
    return this.users.find({ where: { deletionDueAt: LessThanOrEqual(now) }, take: limit });
  }
  async listIdentities(userId: string) { return this.identities.find({ where: { userId }, select: { provider: true } }); }
  async delete(id: string) { await this.users.delete(id); }   // або м'яке видалення: рішення проєкту
}
```

Вимоги: унікальний індекс на `email` (lowercase), `findByEmail` не чутливий до регістру через нормалізацію сервісу.

## 4. Складання модуля

Збираєте сервіси в одному модулі й експортуєте три: `AuthService`, `JwtSessionIssuer`, `LegalService`.

```ts
@Module({
  imports: [TypeOrmModule.forFeature([User, UserIdentity]), ConfigModule],
  providers: [
    TypeOrmUserStore, TypeOrmTokenStore, TypeOrmLoginThrottleStore, TypeOrmSessionStore,
    TypeOrmLoginAuditStore, TypeOrmLegalStore, TypeOrmSocialTokenStore,
    {
      provide: SessionService,
      inject: [TypeOrmSessionStore, ConfigService],
      useFactory: (store, cfg: ConfigService) =>
        new SessionService(store, { pepper: cfg.getOrThrow('AUTH_SESSION_PEPPER'), onReuseDetected: (i) => log.warn(i) }),
    },
    {
      provide: JwtSessionIssuer,
      inject: [SessionService, ConfigService],
      useFactory: (sessions, cfg: ConfigService) =>
        new JwtSessionIssuer(sessions, { secret: cfg.getOrThrow('AUTH_JWT_SECRET'), issuer: 'my-app', checkSessionOnVerify: true }),
    },
    {
      provide: LegalService,
      inject: [TypeOrmLegalStore],
      useFactory: (store) => new LegalService(store, { requiredTypes: ['terms', 'privacy'] }),
    },
    {
      provide: AuthService,
      inject: [/* усі стори й сервіси вище, MailPort, ConfigService */],
      useFactory: (...) => new AuthService(
        {
          users, hasher: new BcryptHasher(12), sessions: jwt,
          tokens: new OneTimeTokenService(tokenStore, { pepper: cfg.getOrThrow('AUTH_TOKEN_PEPPER') }),
          mail, throttle, audit, legal,
          breach: new HibpBreachChecker(),
          social: {
            google: new GoogleVerifier({ audiences: cfg.getOrThrow('GOOGLE_AUDIENCES').split(',') }),
            apple: new AppleVerifier({ audiences: cfg.getOrThrow('APPLE_AUDIENCES').split(',') }),
          },
          exporter, deletionHooks, events,
        },
        { verification: 'code', supportedLocales: ['uk', 'en', 'pl', 'de', 'cs'], deletionGraceMs: 30 * 86_400_000 },
      ),
    },
  ],
  exports: [AuthService, JwtSessionIssuer, LegalService],
})
export class AuthWiringModule {}
```

Далі в `AppModule`: `AuthHttpModule.forRoot({ imports: [AuthWiringModule] })`. Контролери `/auth/*`, `/me/*`,
`/legal/*` з'являються самі.

### Пошта

```ts
const mail = new TemplatedMailPort(new ResendTransport({ apiKey: cfg.getOrThrow('RESEND_API_KEY') }), 'App <no-reply@example.com>');
// або: new TemplatedMailPort(new NodemailerTransport(transporter), 'no-reply@example.com')
```

### Дані користувача й видалення

- `exporter: { export: async (userId) => ({ tasks: await ..., children: await ... }) }` потрапляє в `data` експорту.
- `deletionHooks: [{ beforeDelete: async (userId) => { /* видалити файли, дітей, завдання */ } }]` виконується
  безпосередньо перед стиранням акаунта.
- Із `deletionGraceMs > 0` запустіть чистку за розкладом:

```ts
@Cron(CronExpression.EVERY_HOUR)
purge() { return this.auth.purgeDueDeletions(); }
```

### Події

`events: { emit: (e) => sentry.addBreadcrumb({ category: 'auth', message: e.type }) }`. У подіях немає паролів,
токенів і кодів. Корисні: `login_failed`, `account_locked`, `apple_revoke_failed` (повторити відкликання),
`account_deletion_scheduled`.

### Легал: адмінка, сторінки, згоди (0.7.0)

```ts
// у модулі-обгортці додайте й експортуйте:
{ provide: LegalAdminService, inject: [TypeOrmLegalStore],
  useFactory: (store) => new LegalAdminService(store, {
    types: ['terms', 'privacy'], languages: ['uk', 'en', 'pl', 'de', 'cs'],
    onPublished: (doc) => notifyUsers(doc),          // лист чи пуш «умови оновлено»; збій не скасовує публікацію
  }) },
{ provide: ConsentService, inject: [TypeOrmConsentStore],
  useFactory: (store) => new ConsentService(store, { categories: [
    { id: 'essential', required: true }, { id: 'analytics' }, { id: 'ads' }, { id: 'marketing' },
  ] }) },

// і підключіть адмінку:
AuthHttpModule.forRoot({
  imports: [AuthWiringModule],
  legalAdmin: { authorize: ({ userId }) => admins.has(userId) },   // без цього /admin/legal не існує
})
```

- `ConsentService` передайте і в `AuthService` (`consents`), тоді згоди потраплять в експорт і зникнуть при видаленні.
- Тіла документів бувають великі: збільште ліміт JSON, наприклад `app.useBodyParser('json', { limit: '1mb' })`.
- Публічні сторінки політик: `GET /legal/terms/page?lang=uk`; цей URL вказуйте в Google Play і App Store.
- Документи в Markdown: `legalSectionsFromMarkdown(md)` дає розділи для `createDraft`.
- Для способів входу в `UserStore` додайте `listIdentities` і `unlinkIdentity`.

### Запрошення (0.8.0)

Ядро однакове скрізь, а що означає «дім» чи «сім'я», знає лише ваш обробник. На кожен `scopeType` пишете один `InvitationHandler`:

```ts
const homeHandler: InvitationHandler = {
  scopeName: async ({ id }) => (await homes.findName(id)) ?? null,           // null: дому вже немає
  canInvite: async (actorId, { id }, role) => members.canManage(id, actorId, role),
  canManage: async (actorId, { id }) => members.isAdmin(id, actorId),
  isMember: async ({ id }, email) => members.hasEmail(id, email),
  inviterStillAllowed: async (i) => !!i.invitedById && members.canManage(i.scopeId, i.invitedById, i.role),
  join: async (i, userId) => members.add(i.scopeId, userId, i.role),         // кидає, якщо не вдалося: запрошення лишиться чинним
};

{ provide: InvitationService, inject: [TypeOrmInvitationStore, USER_STORE, MailPort],
  useFactory: (store, users, mail) => new InvitationService(store, users, {
    handlers: { home: homeHandler }, mail,
    linkFor: (i) => `https://app.example.com/invite/${i.id}`,   // deep link у застосунок
  }) },

AuthHttpModule.forRoot({ imports: [AuthWiringModule], invitations: true })   // без цього маршрутів немає
```

- Додайте `TypeOrmInvitationStore` у `providers` і таблицю `auth_core_invitations` (є в `migrations/postgres.sql`). Унікальний частковий індекс
  (`WHERE status = 'pending'`) потрібен: на MySQL його немає, там повторне запрошення при гонці дасть помилку замість оновлення.
- У `AccountDeletionHook` викличте `invitations.eraseUser(userId, email)`.
- Запрошений бачить запрошення за поштою акаунта, тож прийняти може лише підтверджена адреса (`requireVerifiedInvitee`).
- `perDayLimit` (20) і одноразовий лист на добу захищають ваш домен від розсилки спаму через форму запрошення.
- Ролей `owner` пакет не знає: заборонити їх у запрошеннях має `canInvite`.

### Нагадування (0.8.0)

```ts
const nudges = new NudgeService(new TypeOrmNudgeStore(ds), [
  verifyEmailRule({ auth, source: unverifiedUsers, afterMs: 24 * 3600_000, maxSends: 2 }),
  // власне правило: { kind: 'no-first-task', candidates: (now, limit) => ..., deliver: (c) => push.send(c.userId, ...) }
], {
  perUserPerRun: 1,
  allow: async (userId, kind) => kind === 'verify-email' || consents.isAllowed(userId, 'marketing'),
  onError: (kind, userId, e) => logger.warn({ kind, userId }, String(e)),
});

@Cron(CronExpression.EVERY_HOUR)
runNudges() { return nudges.run(); }
```

- `UnverifiedUserSource.findUnverified({ createdAfter, createdBefore }, limit)` пишете ви: `AuthUser` не знає дати реєстрації.
- Службові листи (підтвердити пошту) ідуть без згоди, усе маркетингового змісту проведіть через `allow`.
- `run()` можна запускати часто й паралельно: право на відправку бере сховище однією умовною операцією.
- Передайте `nudges.eraseUser` у `AccountDeletionHook` і `nudges.history` в `exporter`.

### Тексти помилок

```ts
AuthHttpModule.forRoot({
  imports: [AuthWiringModule],
  errorMessages: { invalid_credentials: 'Невірна пошта або пароль.' },   // true: лише англійські; не задавати: лише ключі
})
```

Ключі й англійські тексти: `DEFAULT_ERROR_MESSAGES`. Для веб-клієнта чи Laravel, який не має власних перекладів, цього
достатньо; Flutter-кіт перекладає сам за ключем.

## 5. Змінні середовища

| Змінна | Призначення | Вимога |
|---|---|---|
| `AUTH_JWT_SECRET` | Підпис access-токенів (HS256) | ≥ 32 байти, випадковий, свій для кожного середовища |
| `AUTH_TOKEN_PEPPER` | HMAC для кодів і токенів лістів | Випадковий рядок, не міняти без потреби: старі коди стануть недійсними |
| `AUTH_SESSION_PEPPER` | HMAC для refresh-токенів | Окремий від попереднього; зміна виходить усіх з акаунтів |
| `GOOGLE_AUDIENCES` | Web client id і інші, чиї токени приймаємо | Через кому |
| `APPLE_AUDIENCES` | Bundle ID і Service ID | Через кому |
| `SOCIAL_TOKEN_KEY` | AES-ключ для токенів Apple | 32 байти в base64 (`openssl rand -base64 32`) |
| `RESEND_API_KEY` | Пошта | |

Генерація: `openssl rand -base64 48`. Не коммітьте, не логуйте.

## 6. Налаштування `main.ts`

```ts
const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.set('trust proxy', 1);          // за балансувальником; інакше rate limit бачить одну адресу
app.use(helmet());
app.enableCors({ origin: [...], credentials: false });
```

HTTPS і HSTS на рівні балансувальника.

## 7. Контрольний список перед продакшеном

- [ ] Секрети унікальні для середовища й не в репо.
- [ ] `trust proxy` налаштований правильно (перевірте, що `req.ip` реальний).
- [ ] Міграція `auth_core_*` застосована, індекс на `users.email` і `users.deletionDueAt`.
- [ ] `checkSessionOnVerify: true`, якщо вихід має діяти негайно.
- [ ] `rateLimitStore` на спільному сховищі, якщо кілька інстансів (інтерфейс `RateLimitStore`).
- [ ] Розклад `purgeDueDeletions`, якщо ввімкнено пільговий період.
- [ ] Експорт і хуки видалення охоплюють усі ваші таблиці з даними користувача.
- [ ] Листи на всі п'ять мов дійшли (тестова відправка кожного шаблону).
- [ ] Google/Apple: audience збігаються з тим, що в клієнтів; ключ Apple `.p8` у секретах, якщо є відкликання.
- [ ] Контракт-тест клієнта проти вашого справжнього сервера пройшов.

## 8. Перевірка клієнтом

Запустіть свій застосунок на тестовому середовищі й проженіть сценарій із `README.md` розділу «Перевірка
контракту клієнтами». Локально без БД: `node node_modules/auth-core/dist/testing/contract-server.js`.

## 9. Часті питання

**Усі запити з однієї адреси в rate limit.** Не вказано `trust proxy`.

**`Cannot find module 'class-validator'`.** Peer-залежності пакет не ставить сам: додайте `class-validator`,
`class-transformer`, `@nestjs/core`.

**Після зміни `AUTH_TOKEN_PEPPER` не працюють усі коди з листів.** Так і має бути: це хеш-ключ. Міняйте між релізами,
коли активних кодів нема.

**Лист не доходить, а API відповідає 204.** `forgot-password` і `resend-verification` шлють у фоні й не видають
помилок. Передайте `onBackgroundError` в `AuthServiceOptions` і дивіться логи пошти.

**Користувач із Google не може видалити акаунт.** Для безпарольних акаунтів потрібен свіжий id-токен
(`social` у тілі `DELETE /me`); клієнт `auth_kit` робить це через `SocialCredentialSource`.

**Як перейти з bcryptjs/bcrypt на argon2.** `LegacyAwareHasher(primary: new Argon2Hasher(), legacy: new BcryptHasher(),
isLegacy: (h) => h.startsWith('$2'))`; після входу перехешуйте пароль, коли `needsRehash(hash)`.
