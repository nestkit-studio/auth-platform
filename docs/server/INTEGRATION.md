# Connecting the auth-platform server part to a NestJS project

A step-by-step guide. What the package can do: `FEATURES.md`; the endpoint contract: [`../CONTRACT.md`](../CONTRACT.md).
The examples are for TypeORM and Postgres; for Prisma the logic is the same, only your port implementations differ.

## 0. What you need

- NestJS 10+, `class-validator`, `class-transformer`, `@nestjs/core`.
- Access to the private repo `nestkit-studio/auth-platform` in the build environment (Docker, CI): a PAT or a deploy key.
- For the ready adapters: `typeorm` ≥ 0.3, `jose` ≥ 5, `bcrypt` or `bcryptjs` (or `argon2`).

## 1. Install

```bash
pnpm add "github:nestkit-studio/auth-platform#v0.16.0" jose bcryptjs
```

The package builds on install (`prepare`). In Docker/CI give access to the private repo:

```bash
git config --global url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
```

In `pnpm-workspace.yaml` allow the build: `allowBuilds: { auth-platform: true }`.

## 2. Tables

Add the package's schemas to the DataSource alongside your own entities:

```ts
import { createAuthPlatformEntities } from 'auth-platform/typeorm';

TypeOrmModule.forRoot({
  type: 'postgres',
  entities: [...createAuthPlatformEntities({ dateType: 'timestamptz' }), User],
  synchronize: false,
  migrationsRun: true,
});
```

Create the `auth_core_*` tables with a migration. Ready SQL: `node_modules/auth-platform/migrations/postgres.sql` (copy it into your migration or generate
with `typeorm migration:generate`). On MySQL choose `dateType: 'datetime'`.

## 3. Users: your own `UserStore`

Every project has its own users table, so you write this port. Add to your entity the fields `passwordHash` (nullable), `emailVerifiedAt` (nullable),
`locale`, `deletionDueAt` (nullable, indexed), and a table or columns for linked providers.

```ts
@Injectable()
export class TypeOrmUserStore implements UserStore {
  constructor(@InjectRepository(User) private readonly users: Repository<User>,
              @InjectRepository(UserIdentity) private readonly identities: Repository<UserIdentity>) {}

  findByEmail(email: string) { return this.users.findOneBy({ email }); }          // the email is always lowercase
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
  async delete(id: string) { await this.users.delete(id); }   // or a soft delete: the project's call
}
```

Requirements: a unique index on `email` (lowercase); `findByEmail` is case-insensitive through the service's normalisation.

## 4. Building the module

Assemble the services in one module and export three: `AuthService`, `JwtSessionIssuer`, `LegalService`.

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
      inject: [/* all the stores and services above, MailPort, ConfigService */],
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

Then in `AppModule`: `AuthHttpModule.forRoot({ imports: [AuthWiringModule] })`. The controllers `/auth/*`, `/me/*`, `/legal/*` appear by themselves.

### Mail

```ts
const mail = new TemplatedMailPort(new ResendTransport({ apiKey: cfg.getOrThrow('RESEND_API_KEY') }), 'App <no-reply@example.com>');
// or: new TemplatedMailPort(new NodemailerTransport(transporter), 'no-reply@example.com')
```

#### Emails in your design

Out of the box every email is a designed message, not a text dump: a centred card on a coloured page, your logo or wordmark on top, a heading, a button for links, a large box for
one-time codes, a callout for security notices, and a footer with the reason, your support address, links and postal line. It adapts to phones and to dark mode, and has a plain-text twin.
With no configuration it is neutral; pass a theme to make it yours:

```ts
new TemplatedMailPort(transport, 'My App <no-reply@example.com>', {
  theme: {
    brandName: 'My App',                                   // defaults to the display name in `from`
    logoUrl: 'https://cdn.example.com/mail-logo.png',      // https PNG, about twice the display width (SVG is not shown by Gmail or Outlook)
    logoWidth: 140,
    colors: { primary: '#0f766e', background: '#ecfdf5' }, // card, text, muted, primaryText, codeBackground, border are also yours
    darkColors: { background: '#0b1f1c' },                 // optional; `false` keeps the light look everywhere
    fontFamily: "Inter, Helvetica, Arial, sans-serif",     // clients fall back to the next name
    radius: 12, width: 560,
    supportEmail: 'help@example.com',
    address: 'My App Ltd, 1 Main Street, Kyiv',            // often a legal requirement for bulk mail
    footerLinks: [{ label: 'Privacy', url: 'https://example.com/privacy' }, { label: 'Terms', url: 'https://example.com/terms' }],
  },
  // Your own wording for any string, per language; the rest stays as shipped:
  texts: { uk: { verify: { subject: 'Вітаємо в My App', code: 'Ваш код входу:' } } },
  // Or take over single emails completely (your own MJML or React Email); return nothing to keep the built-in one:
  render: (ctx) => (ctx.template === 'verify-email' ? { html: myMjml(ctx.params, ctx.theme), subject: 'Welcome' } : undefined),
});
```

- Look at them before sending anything: `pnpm run build && pnpm run mail:preview theme.json en uk` writes `.mail-preview/index.html` with every email in the languages you list (`theme.json` is the same
  object as `theme` above; use `-` for the default). Open it in a browser.
- The theme is checked when the port is created: a colour that is not hex, a logo that is not an http(s) URL, a font with markup, or a multi-line brand name stops the start-up instead of reaching HTML.
- Everything a person's data fills in (a device name, a new address) is escaped; links that are not http(s) are dropped. A custom `render` is yours to keep safe: use `ctx.params` as data, not as markup.
- Before launch, send a test of each kind to Gmail, Outlook and Apple Mail (a service such as Litmus or Email on Acid shows them all). The layout is built from tables and inline styles for that reason; a few clients still ignore dark mode or round corners and fall back gracefully.
- Keep the logo and links on a domain you control and that is allowed by your SPF, DKIM and DMARC setup: a well-designed email from an unauthenticated domain still lands in spam.

### User data and deletion

- `exporter: { export: async (userId) => ({ tasks: await ..., children: await ... }) }` goes into the export's `data`.
- `deletionHooks: [{ beforeDelete: async (userId) => { /* delete files, children, tasks */ } }]` runs right before the account is erased.
- With `deletionGraceMs > 0`, run the cleanup on a schedule:

```ts
@Cron(CronExpression.EVERY_HOUR)
purge() { return this.auth.purgeDueDeletions(); }
```

### Events

`events: { emit: (e) => sentry.addBreadcrumb({ category: 'auth', message: e.type }) }`. Events carry no passwords, tokens or codes. Useful ones:
`login_failed`, `account_locked`, `apple_revoke_failed` (retry the revocation), `account_deletion_scheduled`.

### Legal: admin, pages, consent (0.7.0)

```ts
// add and export these in the wiring module:
{ provide: LegalAdminService, inject: [TypeOrmLegalStore],
  useFactory: (store) => new LegalAdminService(store, {
    types: ['terms', 'privacy'], languages: ['uk', 'en', 'pl', 'de', 'cs'],
    onPublished: (doc) => notifyUsers(doc),          // an email or push "terms updated"; a failure does not cancel the publication
  }) },
{ provide: ConsentService, inject: [TypeOrmConsentStore],
  useFactory: (store) => new ConsentService(store, { categories: [
    { id: 'essential', required: true }, { id: 'analytics' }, { id: 'ads' }, { id: 'marketing' },
  ] }) },

// and turn the admin on:
AuthHttpModule.forRoot({
  imports: [AuthWiringModule],
  legalAdmin: { authorize: ({ userId }) => admins.has(userId) },   // without this /admin/legal does not exist
})
```

- Pass `ConsentService` to `AuthService` too (`consents`): then consents go into the export and disappear with the account.
- Document bodies can be large: raise the JSON limit, for example `app.useBodyParser('json', { limit: '1mb' })`.
- Public policy pages: `GET /legal/terms/page?lang=uk`; give this URL to Google Play and the App Store.
- Documents in Markdown: `legalSectionsFromMarkdown(md)` gives sections for `createDraft`.
- For sign-in methods add `listIdentities` and `unlinkIdentity` to `UserStore`.

### Invitations (0.8.0)

The core is the same everywhere, and only your handler knows what a "home" or a "family" means. Write one `InvitationHandler` per `scopeType`:

```ts
const homeHandler: InvitationHandler = {
  scopeName: async ({ id }) => (await homes.findName(id)) ?? null,           // null: the home no longer exists
  canInvite: async (actorId, { id }, role) => members.canManage(id, actorId, role),
  canManage: async (actorId, { id }) => members.isAdmin(id, actorId),
  isMember: async ({ id }, email) => members.hasEmail(id, email),
  inviterStillAllowed: async (i) => !!i.invitedById && members.canManage(i.scopeId, i.invitedById, i.role),
  join: async (i, userId) => members.add(i.scopeId, userId, i.role),         // throws on failure: the invitation stays valid
};

{ provide: InvitationService, inject: [TypeOrmInvitationStore, USER_STORE, MailPort],
  useFactory: (store, users, mail) => new InvitationService(store, users, {
    handlers: { home: homeHandler }, mail,
    linkFor: (i) => `https://app.example.com/invite/${i.id}`,   // a deep link into the app
  }) },

AuthHttpModule.forRoot({ imports: [AuthWiringModule], invitations: true })   // without this there are no routes
```

- Add `TypeOrmInvitationStore` to `providers` and the table `auth_core_invitations` (it is in `migrations/postgres.sql`). The unique partial index
  (`WHERE status = 'pending'`) is needed: MySQL has none, so there a race on a repeated invitation gives an error instead of an update.
- In your `AccountDeletionHook` call `invitations.eraseUser(userId, email)`.
- The invitee sees invitations by the account's email, so only a confirmed address can accept (`requireVerifiedInvitee`).
- `perDayLimit` (20) and the one-email-a-day rule protect your domain from being used to send spam through the invitation form.
- The package does not know an `owner` role: forbid it in invitations in `canInvite`.

### Reminders (0.8.0)

```ts
const reminders = new ReminderService(new TypeOrmReminderStore(ds), [
  verifyEmailRule({ auth, source: unverifiedUsers, afterMs: 24 * 3600_000, maxSends: 2 }),
  // your own rule: { kind: 'no-first-task', candidates: (now, limit) => ..., deliver: (c) => push.send(c.userId, ...) }
], {
  perUserPerRun: 1,
  allow: async (userId, kind) => kind === 'verify-email' || consents.isAllowed(userId, 'marketing'),
  onError: (kind, userId, e) => logger.warn({ kind, userId }, String(e)),
});

@Cron(CronExpression.EVERY_HOUR)
runReminders() { return reminders.run(); }
```

- You write `UnverifiedUserSource.findUnverified({ createdAfter, createdBefore }, limit)`: `AuthUser` does not know the registration date.
- Service emails (confirm your email) go without consent; route anything marketing-like through `allow`.
- `run()` can be called often and in parallel: the store takes the right to send with one conditional operation.
- Pass `reminders.eraseUser` to your `AccountDeletionHook` and `reminders.history` to `exporter`.
- A rule's `deliver` may return `false` to say nothing needed sending; the slot is given back.

### Passwordless sign-in (0.11.0)

```ts
new AuthService(deps, {
  verification: 'code',                        // or 'link' with linkBase.login: 'https://app.example.com/auth/login'
  passwordless: { signUp: true, ttlMs: 10 * 60_000 },   // signUp: false (or omit it) lets only existing accounts in
  botProtection: ['passwordless', 'register'],
});
```

- Add `login-code` to your mail checks: the template exists in all five languages. In link mode the app must open `login?token=…` and call `loginWithToken`.
- `TokenStore.delete` must tell whether it deleted a row (`affected > 0`); the TypeORM store does. A store that returns `void` leaves a race where two parallel
  requests with one code both succeed.
- Passwordless accounts have `passwordHash: null`: they can later add a password (`setPassword`) like social ones.

### Two-step sign-in (0.11.0)

```ts
const twoFactor = new TwoFactorService(new TypeOrmTwoFactorStore(ds), {
  issuer: 'My App',                                         // shown in the authenticator app
  encryptionKey: cfg.getOrThrow('TWO_FACTOR_KEY'),          // 32 bytes, base64: openssl rand -base64 32
  recoveryPepper: cfg.getOrThrow('TWO_FACTOR_RECOVERY_PEPPER'),
});
new AuthService({ ...deps, twoFactor }, { verification: 'code', twoFactorChallengeTtlMs: 5 * 60_000 });
```

- Add `TypeOrmTwoFactorStore` and the tables `auth_core_two_factor` and `auth_core_recovery_codes` (in `migrations/postgres.sql`).
- Losing `TWO_FACTOR_KEY` locks every enrolled user out, and changing it does too: keep it in a secret manager and rotate with a migration, not by replacing the value.
- Your clients must understand `401 { reason: 'two_factor_required', challenge }` on every first-factor route and call `POST /auth/2fa`. The Flutter package does.
- A secret stored with `userId` as context cannot be moved to another user's row; decryption fails loudly.
- Map `AccountDeletionHook`: nothing to add, `AuthService` erases the second factor with the account.
- Support: a user who lost the phone and the recovery codes needs a manual reset: call `twoFactor.disable(userId)` after you verified them by other means, and log it.
- Do not log `challenge` values or codes; the package keeps the challenge out of exception text.

### Bot protection (0.10.0)

```ts
import { TurnstileBotCheck } from 'auth-platform/bots';

new AuthService(
  { ...deps, bots: new TurnstileBotCheck({ secret: cfg.getOrThrow('TURNSTILE_SECRET'), checkAction: true }) },
  { verification: 'code', botProtection: ['register', 'forgot', 'resend'] },   // add 'login' if you see password guessing
);
```

- Without `bots`, a non-empty `botProtection` makes the constructor throw: a protection you think is on but is not is worse than none.
- `HcaptchaBotCheck` and `RecaptchaBotCheck` (`minScore` for v3) have the same shape. Write your own `BotCheck` for another service or for risk-based rules.
- The client sends the widget's token in `X-Captcha-Token`. Behind a CDN, make sure the header is not stripped.
- Per-IP rate limits and the login lockout stay on: a captcha complements them and does not replace them.
- `failOpen: true` lets requests through while the captcha service is unreachable; the default refuses them.

### Error texts

```ts
AuthHttpModule.forRoot({
  imports: [AuthWiringModule],
  errorMessages: { invalid_credentials: 'Wrong email or password.' },   // true: English only; omit: keys only
})
```

Keys and English texts: `DEFAULT_ERROR_MESSAGES`. For a web client or Laravel without its own translations this is enough; the Flutter package translates
by key itself.

## 5. Environment variables

Every secret below must be random and at least 16 characters (the JWT secret at least 32): shorter ones are refused at start-up. Why: the peppers are all that keep leaked code and token hashes from being brute-forced.

| Variable | Purpose | Requirement |
|---|---|---|
| `AUTH_JWT_SECRET` | Signs access tokens (HS256) | ≥ 32 bytes, random, its own per environment |
| `AUTH_TOKEN_PEPPER` | HMAC for email codes and tokens | A random string; do not change without need: old codes become invalid |
| `AUTH_SESSION_PEPPER` | HMAC for refresh tokens | Separate from the previous one; changing it signs everyone out |
| `GOOGLE_AUDIENCES` | The web client id and others whose tokens we accept | Comma-separated |
| `APPLE_AUDIENCES` | Bundle ID and Service ID | Comma-separated |
| `SOCIAL_TOKEN_KEY` | The AES key for Apple tokens | 32 bytes in base64 (`openssl rand -base64 32`) |
| `RESEND_API_KEY` | Mail | |

Generate with `openssl rand -base64 48`. Do not commit or log them.

## 6. `main.ts` setup

```ts
const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.set('trust proxy', 1);          // behind a load balancer; otherwise the rate limit sees one address
app.use(helmet());
app.enableCors({ origin: [...], credentials: false });
```

HTTPS and HSTS at the load balancer.

## 7. Pre-production checklist

- [ ] Secrets are unique per environment and not in the repo.
- [ ] `trust proxy` is set correctly (check that `req.ip` is real).
- [ ] The `auth_core_*` migration is applied, with an index on `users.email` and `users.deletionDueAt`.
- [ ] `checkSessionOnVerify: true` if sign-out must take effect at once.
- [ ] `rateLimitStore` on a shared store if there are several instances (the `RateLimitStore` interface).
- [ ] A schedule for `purgeDueDeletions` if the grace period is on.
- [ ] The export and deletion hooks cover all your tables with user data.
- [ ] Emails in all five languages arrive (send a test of each template).
- [ ] Google/Apple: the audiences match what the clients use; the Apple `.p8` key is in secrets if revocation is used.
- [ ] A client contract test against your real server passed.

## 8. Checking with a client

Run your app on a test environment and go through the scenario in `README.md`, section "Contract tests for clients". Locally without a database:
`node node_modules/auth-platform/dist/server/testing/contract-server.js`.

## 9. FAQ

**All requests come from one address in the rate limit.** `trust proxy` is not set.

**`Cannot find module 'class-validator'`.** The package does not install peer dependencies itself: add `class-validator`, `class-transformer`,
`@nestjs/core`.

**After changing `AUTH_TOKEN_PEPPER` all email codes stop working.** That is expected: it is the hash key. Change it between releases, when there are no
active codes.

**The email does not arrive, but the API answers 204.** `forgot-password` and `resend-verification` send in the background and report no errors. Pass
`onBackgroundError` in `AuthServiceOptions` and watch the mail logs.

**A Google user cannot delete the account.** Passwordless accounts need a fresh id token (`social` in the body of `DELETE /me`); the `auth_platform` client does
this through `SocialCredentialSource`.

**How to move from bcryptjs/bcrypt to argon2.** `LegacyAwareHasher(primary: new Argon2Hasher(), legacy: new BcryptHasher(), isLegacy: (h) => h.startsWith('$2'))`;
after sign-in rehash the password when `needsRehash(hash)`.
