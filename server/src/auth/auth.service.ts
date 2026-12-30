import { randomBytes } from 'node:crypto';
import { ConsentService, consentSubject } from '../consent/consent.service';
import { LegalService } from '../legal/legal.service';
import {
  AccountDeletionHook,
  AppleAuthClient,
  AuthEvent,
  AuthEventSink,
  AuthSession,
  AuthUser,
  LoginThrottleStore,
  PasswordBreachChecker,
  PasswordHasher,
  SessionIssuer,
  SocialProvider,
  SocialTokenStore,
  SocialVerifier,
  UserDataExporter,
  UserStore,
} from '../ports/auth-ports';
import { LoginAuditStore, LoginMethod, RequestContext } from '../ports/login-audit-store';
import { TwoFactorError, TwoFactorService, TwoFactorSetup } from '../two-factor/two-factor.service';
import { BotAction, BotCheck } from '../ports/bot-check';
import { MailPort } from '../ports/mail-port';
import { OneTimeTokenError, OneTimeTokenService } from '../tokens/one-time-token.service';

export type AuthErrorReason =
  | 'email_taken'
  | 'invalid_credentials'
  | 'email_not_verified'
  | 'account_locked'
  | 'account_suspended'
  | 'weak_password'
  | 'password_too_long'
  | 'password_breached'
  | 'resend_too_soon'
  | 'social_email_unverified'
  | 'social_token_invalid'
  | 'social_unavailable'
  | 'wrong_password'
  | 'reauth_required'
  | 'terms_not_accepted'
  | 'invalid_code'
  | 'expired_code'
  | 'too_many_attempts'
  | 'email_unchanged'
  | 'unsupported_locale'
  | 'password_already_set'
  | 'last_login_method'
  | 'captcha_required'
  | 'captcha_failed'
  | 'two_factor_required'
  | 'two_factor_enabled'
  | 'two_factor_not_started'
  | 'two_factor_not_enabled'
  | 'not_found';

/** Без HTTP: адаптер проєкту мапить причину на статус (див. docs/CONTRACT.md). */
export class AuthError extends Error {
  constructor(
    readonly reason: AuthErrorReason,
    /** Через скільки секунд можна повторити (блокування входу, cooldown). Йде в `Retry-After`. */
    readonly retryAfterSeconds?: number,
    /** Для `two_factor_required` при входе: одноразовий токен, з яким клієнт надішле код (`completeTwoFactor`). */
    readonly challenge?: string,
  ) {
    super(`Auth error: ${reason}`);
  }
}

export interface AuthServiceOptions {
  /** `code`: користувач вводить код; `link`: токен приходить посиланням. */
  verification: 'code' | 'link';
  /** Для режиму `link`: база посилання, токен додається як `?token=`. */
  linkBase?: { verifyEmail: string; resetPassword: string; login?: string };
  passwordMinLength?: number;
  /** bcrypt мовчки обрізає все після 72 байтів, тому за замовчуванням 72. */
  passwordMaxBytes?: number;
  verifyTtlMs?: number;
  resetTtlMs?: number;
  resendCooldownMs?: number;
  maxLoginFailures?: number;
  lockMs?: number;
  /** Дозволені мови профілю (лист іде мовою користувача). Порожньо: без перевірки. */
  supportedLocales?: string[];
  /** Пускати до входу без підтвердженої пошти. За замовчуванням ні. */
  allowUnverifiedLogin?: boolean;
  /**
   * Реєстрація на зайнятий email не видає, що акаунт існує: відповідь успішна, а
   * власнику йде лист «акаунт уже є». Гірший UX, але закриває перебір адрес.
   */
  hideRegisteredEmails?: boolean;
  /**
   * Пільговий період видалення. 0: акаунт стирається одразу. Більше нуля: `deleteAccount` лише планує
   * стирання, сесії скасовуються, а вхід до строку відновлює акаунт. Стирає `purgeDueDeletions`.
   */
  deletionGraceMs?: number;
  /** Експорт даних теж вимагає пароль або свіжий id-токен. За замовчуванням ні. */
  requireReauthForExport?: boolean;
  /** Дії над акаунтом без пароля (соціальний вхід) вимагають свіжого id-токена. За замовчуванням так. */
  requireReauthForPasswordless?: boolean;
  /** Помилка у фоновому завданні (лист про скидання тощо). За замовчуванням мовчки ігнорується. */
  onBackgroundError?: (error: unknown) => void;
  /**
   * Дії, які потребують пройденої captcha (потрібен `bots` у залежностях). За замовчуванням порожньо.
   * Звичайний вибір: `['register', 'forgot', 'resend', 'passwordless']`; `login` додавайте, якщо бачите перебір паролів.
   */
  botProtection?: BotAction[];
  /**
   * Вхід без пароля: код (або посилання) на пошту. Вимкнено за замовчуванням. `signUp: true` дозволяє створити акаунт першим
   * входом (потрібні `acceptedVersions`, якщо підключено legal); без нього код отримують лише наявні акаунти.
   */
  passwordless?: false | { signUp?: boolean; ttlMs?: number };
  /** Скільки секунд клієнт має, щоб ввести код після першого фактора. За замовчуванням 5 хвилин. */
  twoFactorChallengeTtlMs?: number;
  /**
   * Скільки невдалих вгадувань коду з пошти (підтвердження, скидання пароля, вхід кодом, зміна пошти) допускаємо для
   * однієї адреси чи акаунта, ПОПРИ повторні запити нового коду. Без цього перевипуск коду щохвилини скидав би лічильник
   * спроб, а 6 цифр підбираються за кілька діб. За замовчуванням 5.
   */
  codeMaxFailures?: number;
  /** На скільки блокуємо вгадування кодів після цього. За замовчуванням година. */
  codeLockMs?: number;
  now?: () => Date;
}

export interface AuthDeps {
  users: UserStore;
  hasher: PasswordHasher;
  sessions: SessionIssuer;
  tokens: OneTimeTokenService;
  mail: MailPort;
  throttle: LoginThrottleStore;
  social?: Partial<Record<SocialProvider, SocialVerifier>>;
  exporter?: UserDataExporter;
  deletionHooks?: AccountDeletionHook[];
  /** Журнал входів і сповіщення про новий пристрій. */
  audit?: LoginAuditStore;
  /** Згоди за категоріями: потрапляють в експорт і стираються разом з акаунтом. */
  consents?: ConsentService;
  /** Якщо є, реєстрація вимагає прийняти поточні версії обов'язкових документів і пише згоду. */
  legal?: LegalService;
  breach?: PasswordBreachChecker;
  events?: AuthEventSink;
  /** Разом дають змогу відкликати токен Apple при видаленні акаунта (вимога App Store 5.1.1(v)). */
  apple?: AppleAuthClient;
  socialTokens?: SocialTokenStore;
  /** Перевірка captcha для дій з `botProtection`. */
  bots?: BotCheck;
  /** Другий фактор (TOTP і резервні коди). Без нього 2FA недоступний. */
  twoFactor?: TwoFactorService;
}

export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: string;
  hasPassword: boolean;
}

export interface PasswordlessInput {
  /** Новий акаунт (`passwordless.signUp`): прийняті версії документів і мова. */
  acceptedVersions?: Record<string, number>;
  locale?: string;
}

export interface SocialLoginOptions extends RequestContext {
  /** Сире nonce, яке клієнт згенерував для цього входу. */
  nonce?: string;
  /** Для нового акаунта: прийняті версії документів. */
  acceptedVersions?: Record<string, number>;
  /** Apple: код для обміну на refresh-токен (потрібен для відкликання). */
  authorizationCode?: string;
}

export interface DeletionResult {
  /** Коли акаунт буде стерто. null: стерто вже. */
  scheduledFor: Date | null;
}

/** Підтвердження особи для дій над акаунтом. */
export interface ReauthProof {
  password?: string;
  /** Для акаунта без пароля й без Google/Apple (вхід кодом): код із листа `requestReauthCode`. */
  emailCode?: string;
  /** Код другого фактора або резервний код: обов'язковий, якщо в акаунта ввімкнено 2FA. */
  twoFactorCode?: string;
  social?: { provider: SocialProvider; idToken: string; nonce?: string };
}

const VERIFY = 'verify-email';
const RESET = 'reset-password';
const RESET_EXCHANGED = 'reset-password-exchanged';
const LOGIN_CODE = 'login-code';
const TWO_FACTOR = 'two-factor';
const LOGIN_METHODS: readonly string[] = ['password', 'google', 'apple', 'verify', 'code'];
const REAUTH = 'reauth';
const CHANGE_EMAIL = 'change-email';
const DEFAULT_LOCALE = 'en';

/**
 * Реєстрація, вхід, підтвердження пошти, скидання пароля, Google/Apple,
 * дані користувача й видалення акаунта. Усе зовнішнє йде через порти.
 */
export class AuthService {
  private readonly o: Required<Omit<AuthServiceOptions, 'linkBase' | 'onBackgroundError'>> &
    Pick<AuthServiceOptions, 'linkBase' | 'onBackgroundError'>;
  private readonly background = new Set<Promise<void>>();
  private readonly d: AuthDeps;

  constructor(deps: AuthDeps, options: AuthServiceOptions) {
    // Єдине місце, де сесія видається після входу будь-яким способом: призупинений акаунт її не отримує.
    const inner = deps.sessions;
    this.d = {
      ...deps,
      sessions: {
        issue: async (user, ctx) => {
          if (user.suspendedAt) throw new AuthError('account_suspended');
          return inner.issue(user, ctx);
        },
        revoke: (userId, familyId) => inner.revoke(userId, familyId),
        revokeAll: (userId) => inner.revokeAll(userId),
        purge: inner.purge ? (userId) => inner.purge!(userId) : undefined,
      },
    };
    const d = this.d;
    this.o = {
      passwordMinLength: 8,
      passwordMaxBytes: 72,
      verifyTtlMs: 24 * 60 * 60_000,
      resetTtlMs: 30 * 60_000,
      resendCooldownMs: 60_000,
      maxLoginFailures: 5,
      lockMs: 15 * 60_000,
      supportedLocales: [],
      allowUnverifiedLogin: false,
      hideRegisteredEmails: false,
      requireReauthForPasswordless: true,
      deletionGraceMs: 0,
      requireReauthForExport: false,
      botProtection: [],
      passwordless: false,
      twoFactorChallengeTtlMs: 5 * 60_000,
      codeMaxFailures: 5,
      codeLockMs: 60 * 60_000,
      now: () => new Date(),
      ...options,
    };
    if (this.o.verification === 'link' && !this.o.linkBase) {
      throw new Error('AuthService: linkBase is required in link mode');
    }
    if (this.o.passwordless && this.o.verification === 'link' && !this.o.linkBase?.login) {
      throw new Error('AuthService: linkBase.login is required for passwordless sign-in in link mode');
    }
    if (this.o.botProtection.length && !d.bots) {
      throw new Error('AuthService: botProtection is set but no `bots` check was given');
    }
  }

  /** Чекає фонових завдань (листи скидання/повторної відправки). Для тестів і graceful shutdown. */
  async idle(): Promise<void> {
    while (this.background.size > 0) await Promise.allSettled([...this.background]);
  }

  async register(
    input: {
      email: string;
      password: string;
      locale?: string;
      acceptedVersions?: Record<string, number>;
    },
    ctx: RequestContext = {},
  ): Promise<void> {
    await this.assertHuman('register', ctx);
    const email = normalize(input.email);
    await this.assertPassword(input.password, email);
    await this.assertConsent(input.acceptedVersions);

    const existing = await this.d.users.findByEmail(email);
    if (existing) {
      if (!this.o.hideRegisteredEmails) throw new AuthError('email_taken');
      // Хешуємо для вирівнювання часу, власнику йде лист, нападник нічого не дізнається.
      await this.d.hasher.hash(input.password);
      this.defer(() =>
        this.d.mail.send({ to: existing.email, template: 'account-exists', locale: existing.locale, params: {} }),
      );
      return;
    }
    const user = await this.d.users.create({
      email,
      passwordHash: await this.d.hasher.hash(input.password),
      locale: input.locale ?? DEFAULT_LOCALE,
      emailVerified: false,
    });
    if (this.d.legal && input.acceptedVersions) {
      await this.d.legal.accept(user.id, input.acceptedVersions, { ip: ctx.ip, userAgent: ctx.userAgent });
    }
    await this.emit({ type: 'registered', userId: user.id, email, ip: ctx.ip });
    await this.sendVerification(user);
  }

  async login(
    input: { email: string; password: string },
    ctx: RequestContext = {},
  ): Promise<AuthSession> {
    await this.assertHuman('login', ctx);
    const email = normalize(input.email);
    const now = this.o.now();
    const lock = await this.d.throttle.get(email);
    if (lock.lockedUntil && lock.lockedUntil > now) throw new AuthError('account_locked', secondsUntil(lock.lockedUntil, now));

    const user = await this.d.users.findByEmail(email);
    // Для відсутнього користувача все одно рахуємо хеш: час відповіді не видає, чи є email.
    const ok = user?.passwordHash
      ? await this.d.hasher.verify(input.password, user.passwordHash)
      : (await this.d.hasher.hash(input.password), false);
    if (!user || !ok) {
      await this.audit(user ?? null, email, 'password', false, ctx);
      await this.emit({ type: 'login_failed', userId: user?.id, email, method: 'password', ip: ctx.ip });
      const next = await this.d.throttle.recordFailure(email, this.o.maxLoginFailures, this.o.lockMs, now);
      if (next.lockedUntil && next.lockedUntil > now) {
        await this.emit({ type: 'account_locked', userId: user?.id, email, ip: ctx.ip });
        throw new AuthError('account_locked', secondsUntil(next.lockedUntil, now));
      }
      throw new AuthError('invalid_credentials');
    }
    await this.d.throttle.reset(email);
    return this.startSession(user, 'password', ctx);
  }

  /** Спільний кінець будь-якого першого фактора: перевірки акаунта, відновлення, журнал, видача сесії. */
  private async startSession(user: AuthUser, method: LoginMethod, ctx: RequestContext): Promise<AuthSession> {
    if (this.erased(user)) throw new AuthError('invalid_credentials'); // строк минув, стирання ще не пройшло
    if (!user.emailVerifiedAt && !this.o.allowUnverifiedLogin) throw new AuthError('email_not_verified');
    await this.gate(user, method);
    return this.finishSession(user, method, ctx);
  }

  /** Те, що відбувається після всіх перевірок, зокрема другого фактора. Відновлення видалення лише тут: його не можна робити до 2FA. */
  private async finishSession(user: AuthUser, method: LoginMethod, ctx: RequestContext): Promise<AuthSession> {
    if (this.erased(user)) throw new AuthError('invalid_credentials');
    if (!user.emailVerifiedAt && !this.o.allowUnverifiedLogin) throw new AuthError('email_not_verified');
    const restored = await this.restoreIfScheduled(user);
    await this.afterLogin(user, method, ctx);
    return this.withRestore(await this.d.sessions.issue(user, ctx), restored);
  }

  /**
   * Вхід без пароля, крок 1: надсилає код (або посилання). Відповідь однакова для відомої й невідомої пошти.
   * Нового акаунта не створює, лише з `passwordless.signUp` код іде й на невідому адресу.
   */
  async requestLoginCode(emailRaw: string, ctx: RequestContext = {}, locale?: string): Promise<void> {
    const pl = this.passwordlessOptions();
    await this.assertHuman('passwordless', ctx);
    const email = normalize(emailRaw);
    this.defer(async () => {
      const user = await this.d.users.findByEmail(email);
      if ((!user && !pl.signUp) || (user && this.erased(user))) return;
      if (await this.coolingDown(email, LOGIN_CODE)) return;
      const opts = { ttlMs: pl.ttlMs ?? 10 * 60_000 };
      const secret =
        this.o.verification === 'code'
          ? await this.d.tokens.issueCode(email, LOGIN_CODE, opts)
          : await this.d.tokens.issueToken(email, LOGIN_CODE, opts);
      const lang = user?.locale ?? (locale && this.localeOk(locale) ? locale : DEFAULT_LOCALE);
      await this.d.mail.send({
        to: email,
        template: 'login-code',
        locale: lang,
        params: this.o.verification === 'code' ? { code: secret } : { link: `${this.o.linkBase!.login}?token=${encodeURIComponent(secret)}` },
      });
    });
  }

  /** Крок 2 (режим «код»). */
  async loginWithCode(emailRaw: string, code: string, input: PasswordlessInput = {}, ctx: RequestContext = {}): Promise<AuthSession> {
    const pl = this.passwordlessOptions();
    const email = normalize(emailRaw);
    const user = await this.d.users.findByEmail(email);
    // Новому акаунту код спершу лише перевіряємо: якщо не прийнято документи, його не треба просити знову.
    const creating = !user && pl.signUp === true;
    await this.guardedCode(email, LOGIN_CODE, () => this.d.tokens.verifyCode(email, LOGIN_CODE, code, creating));
    return this.finishPasswordless(email, user, input, ctx, creating ? () => this.d.tokens.discard(email, LOGIN_CODE) : undefined);
  }

  /** Крок 2 (режим «лінк»). */
  async loginWithToken(token: string, input: PasswordlessInput = {}, ctx: RequestContext = {}): Promise<AuthSession> {
    const pl = this.passwordlessOptions();
    const email = await this.consume(() => this.d.tokens.verifyToken(LOGIN_CODE, token, true));
    const user = await this.d.users.findByEmail(email);
    const creating = !user && pl.signUp === true;
    // Наявному акаунту токен спалюємо одразу й остаточно: другий паралельний запит із тим самим токеном не пройде.
    if (!creating) await this.consume(() => this.d.tokens.verifyToken(LOGIN_CODE, token));
    return this.finishPasswordless(email, user, input, ctx, creating ? () => this.d.tokens.discard(email, LOGIN_CODE) : undefined);
  }

  /** Якщо в акаунта ввімкнено 2FA, видає одноразовий виклик і кидає `two_factor_required` з ним. Сесію без другого фактора не видаємо. */
  private async gate(user: AuthUser, method: LoginMethod): Promise<void> {
    if (!this.d.twoFactor || !(await this.d.twoFactor.isEnabled(user.id))) return;
    // Окремий subject на кожен виклик: два одночасні входи з різних пристроїв не скасовують один одного.
    // Формат `метод|випадкове|userId`: userId останній, тож `|` усередині нього не зсуває решту полів.
    const subject = `${method}|${randomBytes(8).toString('hex')}|${user.id}`;
    const challenge = await this.d.tokens.issueToken(subject, TWO_FACTOR, { ttlMs: this.o.twoFactorChallengeTtlMs });
    throw new AuthError('two_factor_required', undefined, challenge);
  }

  /** Крок 2 входу з 2FA: виклик + код (TOTP або резервний) → сесія. */
  async completeTwoFactor(challenge: string, code: string, ctx: RequestContext = {}): Promise<AuthSession> {
    if (!this.d.twoFactor) throw new AuthError('not_found');
    const subject = await this.consume(() => this.d.tokens.verifyToken(TWO_FACTOR, challenge, true));
    const [method, , ...rest] = subject.split('|');
    const userId = rest.join('|');
    if (!LOGIN_METHODS.includes(method as LoginMethod) || !userId) throw new AuthError('invalid_code');
    const user = await this.d.users.findById(userId);
    if (!user || this.erased(user)) throw new AuthError('invalid_code');
    await this.verifySecondFactor(user, code, ctx);
    // Виклик спалюємо лише після правильного коду, а паралельний запит із тим самим викликом уже не пройде.
    await this.consume(() => this.d.tokens.verifyToken(TWO_FACTOR, challenge));
    return this.finishSession(user, method as LoginMethod, ctx);
  }

  /** Перевіряє другий фактор з лічильником невдач і блокуванням. Повертає, що саме підійшло. */
  private async verifySecondFactor(user: AuthUser, code: string, ctx: RequestContext = {}): Promise<'totp' | 'recovery'> {
    const key = `2fa:${user.id}`;
    const now = this.o.now();
    const lock = await this.d.throttle.get(key);
    if (lock.lockedUntil && lock.lockedUntil > now) throw new AuthError('account_locked', secondsUntil(lock.lockedUntil, now));
    const kind = await this.d.twoFactor!.verify(user.id, code);
    if (!kind) {
      await this.emit({ type: 'two_factor_failed', userId: user.id, email: user.email, ip: ctx.ip });
      const next = await this.d.throttle.recordFailure(key, this.o.maxLoginFailures, this.o.lockMs, now);
      if (next.lockedUntil && next.lockedUntil > now) {
        await this.emit({ type: 'account_locked', userId: user.id, email: user.email, ip: ctx.ip });
        throw new AuthError('account_locked', secondsUntil(next.lockedUntil, now));
      }
      throw new AuthError('invalid_code');
    }
    await this.d.throttle.reset(key);
    if (kind === 'recovery') {
      await this.emit({ type: 'recovery_code_used', userId: user.id, email: user.email, ip: ctx.ip });
      this.defer(() =>
        this.d.mail.send({
          to: user.email,
          template: 'recovery-code-used',
          locale: user.locale,
          params: { ip: ctx.ip, at: this.o.now().toISOString() },
        }),
      );
    }
    return kind;
  }

  async twoFactorStatus(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    if (!this.d.twoFactor) throw new AuthError('not_found');
    return this.d.twoFactor.status(userId);
  }

  /**
   * Починає налаштування: секрет і `otpauth://`-посилання для QR. Потрібне підтвердження особи, інакше вкрадена сесія
   * ввімкнула б 2FA і замкнула власника поза акаунтом.
   */
  async beginTwoFactorSetup(userId: string, proof: ReauthProof | string = {}): Promise<TwoFactorSetup> {
    const tf = this.d.twoFactor ?? this.noTwoFactor();
    const user = await this.mustFindById(userId);
    await this.assertPrimaryProof(user, typeof proof === 'string' ? { password: proof } : proof);
    return this.twoFactorCall(() => tf.beginSetup(userId, user.email));
  }

  /** Вмикає 2FA першим правильним кодом і повертає резервні коди (показати один раз). */
  async enableTwoFactor(userId: string, code: string, ctx: RequestContext = {}): Promise<string[]> {
    const tf = this.d.twoFactor ?? this.noTwoFactor();
    const user = await this.mustFindById(userId);
    const key = `2fa:${userId}`;
    const now = this.o.now();
    const lock = await this.d.throttle.get(key);
    if (lock.lockedUntil && lock.lockedUntil > now) throw new AuthError('account_locked', secondsUntil(lock.lockedUntil, now));
    let codes: string[];
    try {
      codes = await tf.enable(userId, code);
    } catch (e) {
      if (e instanceof TwoFactorError && e.reason === 'invalid_code') {
        const next = await this.d.throttle.recordFailure(key, this.o.maxLoginFailures, this.o.lockMs, now);
        if (next.lockedUntil && next.lockedUntil > now) throw new AuthError('account_locked', secondsUntil(next.lockedUntil, now));
      }
      return this.twoFactorCall(() => Promise.reject(e));
    }
    await this.d.throttle.reset(key);
    await this.emit({ type: 'two_factor_enabled', userId, email: user.email, ip: ctx.ip });
    this.defer(() => this.d.mail.send({ to: user.email, template: 'two-factor-enabled', locale: user.locale, params: {} }));
    return codes;
  }

  /** Вимикає 2FA. Потрібні підтвердження особи й сам другий фактор. */
  async disableTwoFactor(userId: string, proof: ReauthProof | string = {}, ctx: RequestContext = {}): Promise<void> {
    const tf = this.d.twoFactor ?? this.noTwoFactor();
    const user = await this.mustFindById(userId);
    if (!(await tf.isEnabled(userId))) throw new AuthError('two_factor_not_enabled');
    await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);
    await tf.disable(userId);
    await this.emit({ type: 'two_factor_disabled', userId, email: user.email, ip: ctx.ip });
    this.defer(() => this.d.mail.send({ to: user.email, template: 'two-factor-disabled', locale: user.locale, params: {} }));
  }

  /** Нові резервні коди (старі перестають діяти). Потрібні підтвердження особи й код другого фактора. */
  async regenerateRecoveryCodes(userId: string, proof: ReauthProof | string = {}): Promise<string[]> {
    const tf = this.d.twoFactor ?? this.noTwoFactor();
    const user = await this.mustFindById(userId);
    if (!(await tf.isEnabled(userId))) throw new AuthError('two_factor_not_enabled');
    await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);
    return this.twoFactorCall(() => tf.regenerateRecovery(userId));
  }

  /**
   * Для акаунта без пароля: надсилає код, яким підтверджується небезпечна дія (видалення, зміна пошти, пароль, вимкнення 2FA).
   * Акаунту з паролем код не потрібен: він підтверджує дію паролем.
   */
  async requestReauthCode(userId: string, ctx: RequestContext = {}): Promise<void> {
    await this.assertHuman('passwordless', ctx);
    const user = await this.mustFindById(userId);
    if (user.passwordHash) throw new AuthError('not_found');
    if (await this.coolingDown(user.id, REAUTH)) return;
    const code = await this.d.tokens.issueCode(user.id, REAUTH, { ttlMs: 10 * 60_000 });
    await this.d.mail.send({ to: user.email, template: 'reauth-code', locale: user.locale, params: { code } });
  }

  private noTwoFactor(): never {
    throw new AuthError('not_found');
  }

  private async twoFactorCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof TwoFactorError) {
        throw new AuthError(
          e.reason === 'already_enabled'
            ? 'two_factor_enabled'
            : e.reason === 'not_started'
              ? 'two_factor_not_started'
              : e.reason === 'not_enabled'
                ? 'two_factor_not_enabled'
                : 'invalid_code',
        );
      }
      throw e;
    }
  }

  private passwordlessOptions(): { signUp?: boolean; ttlMs?: number } {
    if (!this.o.passwordless) throw new AuthError('not_found');
    return this.o.passwordless;
  }

  private localeOk(locale: string): boolean {
    return this.o.supportedLocales.length === 0 || this.o.supportedLocales.includes(locale);
  }

  /**
   * Код з пошти доводить, що людина володіє адресою. Якщо акаунт був непідтверджений, підтверджуємо його і знімаємо
   * пароль: його міг поставити той, хто зареєстрував чужу адресу (так само, як при соціальному вході).
   */
  private async finishPasswordless(
    email: string,
    found: AuthUser | null,
    input: PasswordlessInput,
    ctx: RequestContext,
    discard?: () => Promise<void>,
  ): Promise<AuthSession> {
    let user = found;
    if (!user) {
      if (!this.passwordlessOptions().signUp) throw new AuthError('invalid_code');
      await this.assertConsent(input.acceptedVersions);
      await discard?.();
      user = await this.d.users.create({
        email,
        passwordHash: null,
        locale: input.locale && this.localeOk(input.locale) ? input.locale : DEFAULT_LOCALE,
        emailVerified: true,
      });
      if (this.d.legal && input.acceptedVersions) {
        await this.d.legal.accept(user.id, input.acceptedVersions, { ip: ctx.ip, userAgent: ctx.userAgent });
      }
      await this.emit({ type: 'registered', userId: user.id, email, ip: ctx.ip });
    } else if (this.erased(user)) {
      throw new AuthError('invalid_code');
    } else if (!user.emailVerifiedAt) {
      if (user.passwordHash) await this.d.users.setPasswordHash(user.id, null);
      await this.d.users.markEmailVerified(user.id);
      await this.emit({ type: 'email_verified', userId: user.id, email });
      user = { ...user, passwordHash: null, emailVerifiedAt: this.o.now() };
    }
    return this.startSession(user, 'code', ctx);
  }

  /** Режим «код»: email + код. Повертає сесію, щоб клієнт увійшов одразу. */
  async verifyEmailWithCode(emailRaw: string, code: string, ctx: RequestContext = {}): Promise<AuthSession> {
    const user = await this.userOrDecoy(normalize(emailRaw), VERIFY, code);
    await this.guardedCode(user.id, VERIFY, () => this.d.tokens.verifyCode(user.id, VERIFY, code));
    return this.finishVerification(user, ctx);
  }

  /** Режим «лінк»: токен з листа. */
  async verifyEmailWithToken(token: string, ctx: RequestContext = {}): Promise<AuthSession> {
    const userId = await this.consume(() => this.d.tokens.verifyToken(VERIFY, token));
    const user = await this.d.users.findById(userId);
    if (!user) throw new AuthError('invalid_code');
    return this.finishVerification(user, ctx);
  }

  /**
   * Відповідь завжди однакова й миттєва: пошук, cooldown і лист ідуть у фоні,
   * тож за часом чи помилкою не видно, чи існує акаунт.
   */
  async resendVerification(emailRaw: string, ctx: RequestContext = {}): Promise<void> {
    await this.assertHuman('resend', ctx);
    this.defer(async () => {
      const user = await this.d.users.findByEmail(normalize(emailRaw));
      if (!user || user.emailVerifiedAt || (await this.coolingDown(user.id, VERIFY))) return;
      await this.sendVerification(user);
    });
  }

  /** Те саме правило, що й у `resendVerification`. */
  async forgotPassword(emailRaw: string, ctx: RequestContext = {}): Promise<void> {
    await this.assertHuman('forgot', ctx);
    this.defer(async () => {
      const user = await this.d.users.findByEmail(normalize(emailRaw));
      if (!user || (await this.coolingDown(user.id, RESET))) return;
      const opts = { ttlMs: this.o.resetTtlMs };
      const secret =
        this.o.verification === 'code'
          ? await this.d.tokens.issueCode(user.id, RESET, opts)
          : await this.d.tokens.issueToken(user.id, RESET, opts);
      await this.d.mail.send({
        to: user.email,
        template: 'reset-password',
        locale: user.locale,
        params:
          this.o.verification === 'code' ? { code: secret } : { link: this.link('resetPassword', secret) },
      });
    });
  }

  /** Режим «код»: обмінює код на короткоживучий resetToken. */
  async verifyResetCode(emailRaw: string, code: string): Promise<string> {
    const user = await this.userOrDecoy(normalize(emailRaw), RESET, code);
    await this.guardedCode(user.id, RESET, () => this.d.tokens.verifyCode(user.id, RESET, code));
    return this.d.tokens.issueToken(user.id, RESET_EXCHANGED, { ttlMs: this.o.resetTtlMs });
  }

  /** `resetToken`: з `verifyResetCode` (режим «код») або токен з листа (режим «лінк»). */
  async resetPassword(resetToken: string, newPassword: string): Promise<void> {
    const purpose = this.o.verification === 'code' ? RESET_EXCHANGED : RESET;
    const userId = await this.consume(() => this.d.tokens.verifyToken(purpose, resetToken));
    const user = await this.mustFindById(userId);
    await this.assertPassword(newPassword, user.email);
    await this.d.users.setPasswordHash(userId, await this.d.hasher.hash(newPassword));
    await this.d.users.markEmailVerified(userId); // лист дійшов на цю пошту
    await this.d.sessions.revokeAll(userId);
    await this.d.throttle.reset(user.email);
    await this.emit({ type: 'password_reset', userId, email: user.email });
    await this.notifyPasswordChanged(user);
  }

  async changePassword(
    userId: string,
    current: string,
    next: string,
    ctx: RequestContext = {},
  ): Promise<AuthSession> {
    const user = await this.mustFindById(userId);
    if (!user.passwordHash || !(await this.d.hasher.verify(current, user.passwordHash))) {
      throw new AuthError('wrong_password');
    }
    await this.assertPassword(next, user.email);
    await this.d.users.setPasswordHash(userId, await this.d.hasher.hash(next));
    await this.d.sessions.revokeAll(userId);
    await this.emit({ type: 'password_changed', userId, email: user.email, ip: ctx.ip });
    await this.notifyPasswordChanged(user, ctx);
    return this.d.sessions.issue(user, ctx); // поточний пристрій лишається в системі
  }

  async socialLogin(
    provider: SocialProvider,
    idToken: string,
    opts: SocialLoginOptions = {},
  ): Promise<AuthSession> {
    const verifier = this.d.social?.[provider];
    if (!verifier) throw new AuthError('social_unavailable');
    let profile;
    try {
      profile = await verifier.verify(idToken, { nonce: opts.nonce });
    } catch {
      // A malformed, expired or foreign token is the caller's problem, not a server fault
      throw new AuthError('social_token_invalid');
    }
    if (!profile.emailVerified) throw new AuthError('social_email_unverified');

    const linked = await this.d.users.findByIdentity(provider, profile.providerUserId);
    if (linked) {
      if (this.erased(linked)) throw new AuthError('not_found');
      // Код Apple одноразовий і приходить лише в цьому запиті: зберігаємо його до перевірки другого фактора.
      await this.storeAppleToken(linked.id, provider, opts.authorizationCode);
      await this.gate(linked, provider);
      const restored = await this.restoreIfScheduled(linked);
      await this.afterLogin(linked, provider, opts);
      return this.withRestore(await this.d.sessions.issue(linked, opts), restored);
    }

    const email = normalize(profile.email);
    const existing = await this.d.users.findByEmail(email);
    if (existing) {
      if (this.erased(existing)) throw new AuthError('not_found');
      // Об'єднуємо лише за підтвердженою провайдером поштою. Якщо в акаунта
      // пошта була непідтверджена, пароль міг поставити зловмисник: прибираємо його.
      if (!existing.emailVerifiedAt) {
        await this.d.users.setPasswordHash(existing.id, null);
        await this.d.users.markEmailVerified(existing.id);
        await this.d.sessions.revokeAll(existing.id);
      }
      await this.d.users.linkIdentity(existing.id, provider, profile.providerUserId);
      await this.emit({ type: 'social_linked', userId: existing.id, email, method: provider, ip: opts.ip });
      await this.storeAppleToken(existing.id, provider, opts.authorizationCode);
      await this.gate(existing, provider);
      const restored = await this.restoreIfScheduled(existing);
      await this.afterLogin(existing, provider, opts);
      return this.withRestore(await this.d.sessions.issue(existing, opts), restored);
    }

    await this.assertConsent(opts.acceptedVersions);
    const created = await this.d.users.create({
      email,
      passwordHash: null,
      locale: DEFAULT_LOCALE,
      emailVerified: true,
    });
    await this.d.users.linkIdentity(created.id, provider, profile.providerUserId);
    if (this.d.legal && opts.acceptedVersions) {
      await this.d.legal.accept(created.id, opts.acceptedVersions, { ip: opts.ip, userAgent: opts.userAgent });
    }
    await this.emit({ type: 'social_account_created', userId: created.id, email, method: provider, ip: opts.ip });
    await this.afterLogin(created, provider, opts);
    await this.storeAppleToken(created.id, provider, opts.authorizationCode);
    return this.d.sessions.issue(created, opts);
  }

  /**
   * Задає пароль акаунту, створеному через Google/Apple (у нього пароля нема). Потрібен свіжий id-токен
   * (`proof.social`). Усі сесії скасовуються, повертається нова. Акаунту з паролем є `changePassword`.
   */
  async setPassword(userId: string, newPassword: string, proof: ReauthProof, ctx: RequestContext = {}): Promise<AuthSession> {
    const user = await this.mustFindById(userId);
    if (user.passwordHash) throw new AuthError('password_already_set');
    await this.assertReauth(user, proof);
    await this.assertPassword(newPassword, user.email);
    await this.d.users.setPasswordHash(userId, await this.d.hasher.hash(newPassword));
    await this.d.sessions.revokeAll(userId);
    await this.emit({ type: 'password_changed', userId, email: user.email, ip: ctx.ip });
    await this.notifyPasswordChanged(user, ctx);
    return this.d.sessions.issue({ ...user, passwordHash: 'set' }, ctx);
  }

  /** Способи входу для екрана акаунта: пароль і прив'язані провайдери. */
  async loginMethods(userId: string): Promise<{ hasPassword: boolean; providers: SocialProvider[] }> {
    const user = await this.mustFindById(userId);
    const identities = (await this.d.users.listIdentities?.(userId)) ?? [];
    return { hasPassword: user.passwordHash != null, providers: identities.map((i) => i.provider) };
  }

  /**
   * Відв'язує Google або Apple. Не дозволяє лишити акаунт без жодного способу входу (спершу задайте
   * пароль). Потрібне підтвердження особи; токен Apple відкликається.
   */
  async unlinkProvider(userId: string, provider: SocialProvider, proof: ReauthProof | string = {}): Promise<void> {
    const user = await this.mustFindById(userId);
    if (!this.d.users.unlinkIdentity || !this.d.users.listIdentities) throw new AuthError('social_unavailable');
    await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);
    const linked = (await this.d.users.listIdentities(userId)).map((i) => i.provider);
    if (!linked.includes(provider)) throw new AuthError('not_found');
    if (!user.passwordHash && linked.length <= 1) throw new AuthError('last_login_method');
    if (provider === 'apple') await this.revokeAppleToken(userId);
    await this.d.users.unlinkIdentity(userId, provider);
    await this.emit({ type: 'social_unlinked', userId, email: user.email, method: provider });
  }

  async me(userId: string): Promise<PublicUser> {
    const u = await this.mustFindById(userId);
    return {
      id: u.id,
      email: u.email,
      emailVerified: u.emailVerifiedAt != null,
      locale: u.locale,
      hasPassword: u.passwordHash != null,
    };
  }

  /**
   * Дані користувача одним JSON (GDPR, право на перенесення): профіль, прив'язані провайдери,
   * історія згод, останні входи й дані проєкту (`exporter`). Без хешу пароля й будь-яких токенів.
   * Із `requireReauthForExport` потрібне підтвердження особи.
   */
  async exportData(userId: string, proof: ReauthProof | string = {}): Promise<Record<string, unknown>> {
    const user = await this.mustFindById(userId);
    if (this.o.requireReauthForExport) {
      await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);
    }
    const subject = consentSubject.user(userId);
    const [identities, consents, logins, data, choices, choiceLog] = await Promise.all([
      this.d.users.listIdentities?.(userId) ?? [],
      this.d.legal?.consentHistory(userId) ?? [],
      this.d.audit?.recent(userId, 500) ?? [],
      this.d.exporter?.export(userId) ?? {},
      this.d.consents?.get(subject) ?? [],
      this.d.consents?.history(subject, 1000) ?? [],
    ]);
    return {
      format: 'auth-platform.export/1',
      exportedAt: this.o.now().toISOString(),
      user: { ...(await this.me(userId)), deletionScheduledFor: user.deletionDueAt?.toISOString() ?? null },
      identities: identities.map((i) => ({ provider: i.provider, linkedAt: i.linkedAt?.toISOString() ?? null })),
      consents: consents.map((c) => ({
        type: c.type,
        version: c.version,
        acceptedAt: c.acceptedAt.toISOString(),
        ip: c.ip,
        userAgent: c.userAgent,
      })),
      consentChoices: choices.map((c) => ({
        category: c.category,
        granted: c.granted,
        decided: c.decided,
        updatedAt: c.updatedAt?.toISOString() ?? null,
      })),
      consentChoiceLog: choiceLog.map((l) => ({
        category: l.category,
        granted: l.granted,
        at: l.at.toISOString(),
        ip: l.ip,
        userAgent: l.userAgent,
      })),
      loginHistory: logins.map((l) => ({
        at: l.at.toISOString(),
        method: l.method,
        success: l.success,
        ip: l.ip,
        userAgent: l.userAgent,
        deviceId: l.deviceId,
      })),
      data,
    };
  }

  /**
   * Видалення акаунта. Для акаунта з паролем потрібен пароль, для безпарольного (Google/Apple)
   * свіжий id-токен свого ж провайдера (`proof.social`).
   *
   * Із `deletionGraceMs > 0` акаунт лише планується до стирання: сесії скасовуються, лист повідомляє
   * дату, вхід до строку відновлює акаунт. Остаточно стирає `purgeDueDeletions`. Повторний виклик
   * не продовжує строк. Токен Apple відкликається в момент остаточного стирання.
   */
  async deleteAccount(userId: string, proof: ReauthProof | string = {}): Promise<DeletionResult> {
    const user = await this.mustFindById(userId);
    await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);

    if (this.o.deletionGraceMs <= 0) {
      await this.erase(user);
      return { scheduledFor: null };
    }
    if (user.deletionDueAt) return { scheduledFor: user.deletionDueAt };
    const due = new Date(this.o.now().getTime() + this.o.deletionGraceMs);
    await this.d.users.scheduleDeletion(userId, due);
    await this.d.sessions.revokeAll(userId);
    await this.d.mail.send({
      to: user.email,
      template: 'deletion-scheduled',
      locale: user.locale,
      params: { deleteOn: due.toISOString() },
    });
    await this.emit({ type: 'account_deletion_scheduled', userId, email: user.email });
    return { scheduledFor: due };
  }

  /**
   * Стирає акаунти, у яких вийшов строк. Запускайте за розкладом (наприклад, раз на годину).
   * Кожен акаунт ізольований: збій одного не зупиняє решту і буде повторений наступного разу.
   */
  async purgeDueDeletions(limit = 100): Promise<{ erased: number; failed: number }> {
    const due = await this.d.users.findDueForDeletion(this.o.now(), limit);
    let erased = 0;
    let failed = 0;
    for (const user of due) {
      try {
        await this.erase(user);
        erased++;
      } catch (e) {
        failed++;
        this.o.onBackgroundError?.(e);
      }
    }
    return { erased, failed };
  }

  /**
   * Крок 1 зміни email: код (або лінк) іде на НОВУ адресу. Потрібне підтвердження
   * особи (пароль або свіжий id-токен), інакше вкрадена сесія захопила б акаунт.
   */
  async requestEmailChange(userId: string, newEmailRaw: string, proof: ReauthProof | string = {}): Promise<void> {
    const user = await this.mustFindById(userId);
    await this.assertReauth(user, typeof proof === 'string' ? { password: proof } : proof);
    const newEmail = normalize(newEmailRaw);
    if (newEmail === user.email) throw new AuthError('email_unchanged');
    if (await this.d.users.findByEmail(newEmail)) throw new AuthError('email_taken');
    const purpose = `${CHANGE_EMAIL}:${newEmail}`;
    const wait = await this.cooldownLeft(userId, purpose);
    if (wait > 0) throw new AuthError('resend_too_soon', wait);

    const opts = { ttlMs: this.o.verifyTtlMs };
    const secret =
      this.o.verification === 'code'
        ? await this.d.tokens.issueCode(userId, purpose, opts)
        : await this.d.tokens.issueToken(userId, purpose, opts);
    await this.d.mail.send({
      to: newEmail,
      template: 'confirm-new-email',
      locale: user.locale,
      params: {
        newEmail,
        ...(this.o.verification === 'code'
          ? { code: secret }
          : { link: `${this.link('verifyEmail', secret)}&email=${encodeURIComponent(newEmail)}` }),
      },
    });
  }

  /** Крок 2: підтвердження новою поштою. Стару адресу сповіщаємо про зміну. */
  async confirmEmailChange(userId: string, newEmailRaw: string, secret: string): Promise<void> {
    const user = await this.mustFindById(userId);
    const newEmail = normalize(newEmailRaw);
    const purpose = `${CHANGE_EMAIL}:${newEmail}`;
    if (this.o.verification === 'code') {
      await this.guardedCode(userId, purpose, () => this.d.tokens.verifyCode(userId, purpose, secret));
    } else {
      const owner = await this.consume(() => this.d.tokens.verifyToken(purpose, secret));
      if (owner !== userId) throw new AuthError('invalid_code');
    }
    if (await this.d.users.findByEmail(newEmail)) throw new AuthError('email_taken');
    const oldEmail = user.email;
    await this.d.users.updateEmail(userId, newEmail);
    await this.d.mail.send({
      to: oldEmail,
      template: 'email-changed',
      locale: user.locale,
      params: { newEmail },
    });
    await this.emit({ type: 'email_changed', userId, email: newEmail });
  }

  /** Останні входи для екрана безпеки. Порожньо, якщо журнал не підключено. */
  async recentLogins(userId: string, limit = 20) {
    return (await this.d.audit?.recent(userId, limit)) ?? [];
  }

  /** Вихід з поточного пристрою: `familyId` береться з refresh-токена або JWT. */
  async logout(userId: string, familyId: string): Promise<void> {
    await this.d.sessions.revoke(userId, familyId);
  }

  /** Зараз змінюється лише мова: від неї залежить мова листів. Решту полів профілю веде проєкт. */
  async updateProfile(userId: string, patch: { locale?: string }): Promise<PublicUser> {
    await this.mustFindById(userId);
    if (patch.locale !== undefined) {
      const allowed = this.o.supportedLocales;
      if (allowed.length > 0 && !allowed.includes(patch.locale)) throw new AuthError('unsupported_locale');
      await this.d.users.setLocale(userId, patch.locale);
    }
    return this.me(userId);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.d.sessions.revokeAll(userId);
  }

  // --- внутрішнє ---

  /** Остаточне стирання: хуки проєкту, токен Apple, сесії, користувач. */
  private async erase(user: AuthUser): Promise<void> {
    for (const hook of this.d.deletionHooks ?? []) await hook.beforeDelete(user.id);
    await this.revokeAppleToken(user.id);
    await this.d.twoFactor?.eraseUser(user.id);
    await this.d.consents?.erase(consentSubject.user(user.id));
    await this.d.sessions.revokeAll(user.id);
    // Службові записи з IP, пристроєм і поштою: після стирання акаунта їх не лишаємо
    await this.d.sessions.purge?.(user.id);
    await this.d.audit?.deleteForUser?.(user.id, user.email);
    await this.d.throttle.reset(user.email);
    await this.d.throttle.reset(`2fa:${user.id}`);
    await this.d.users.delete(user.id);
    await this.emit({ type: 'account_deleted', userId: user.id, email: user.email });
  }

  /** Строк минув, але стирання ще не відбулося: для входу акаунта вже нема. */
  private erased(user: AuthUser): boolean {
    return user.deletionDueAt != null && user.deletionDueAt <= this.o.now();
  }

  /** Вхід до строку скасовує заплановане видалення й повідомляє власника. */
  private async restoreIfScheduled(user: AuthUser): Promise<boolean> {
    if (!user.deletionDueAt) return false;
    await this.d.users.cancelDeletion(user.id);
    await this.d.mail.send({ to: user.email, template: 'deletion-cancelled', locale: user.locale, params: {} });
    await this.emit({ type: 'account_deletion_cancelled', userId: user.id, email: user.email });
    return true;
  }

  private withRestore(session: AuthSession, restored: boolean): AuthSession {
    return restored ? { ...session, deletionCancelled: true } : session;
  }

  /** Підтвердження особи: перший фактор (пароль, id-токен чи код із листа) і, якщо ввімкнено, другий. */
  private async assertReauth(user: AuthUser, proof: ReauthProof): Promise<void> {
    await this.assertPrimaryProof(user, proof);
    if (!this.d.twoFactor || !(await this.d.twoFactor.isEnabled(user.id))) return;
    if (!proof.twoFactorCode) throw new AuthError('two_factor_required');
    await this.verifySecondFactor(user, proof.twoFactorCode);
  }

  private async assertPrimaryProof(user: AuthUser, proof: ReauthProof): Promise<void> {
    if (user.passwordHash) {
      if (!proof.password || !(await this.d.hasher.verify(proof.password, user.passwordHash))) {
        throw new AuthError('wrong_password');
      }
      return;
    }
    // Акаунт без пароля: свіжий код із пошти доводить, що людина досі має доступ до адреси.
    if (proof.emailCode) {
      await this.guardedCode(user.id, REAUTH, () => this.d.tokens.verifyCode(user.id, REAUTH, proof.emailCode!));
      return;
    }
    if (!this.o.requireReauthForPasswordless) return;
    const s = proof.social;
    const verifier = s && this.d.social?.[s.provider];
    if (!s || !verifier) throw new AuthError('reauth_required');
    let profile;
    try {
      profile = await verifier.verify(s.idToken, { nonce: s.nonce });
    } catch {
      throw new AuthError('reauth_required');
    }
    const owner = await this.d.users.findByIdentity(s.provider, profile.providerUserId);
    if (owner?.id !== user.id) throw new AuthError('reauth_required');
  }

  private async assertPassword(password: string, email?: string): Promise<void> {
    if (password.length < this.o.passwordMinLength) throw new AuthError('weak_password');
    if (Buffer.byteLength(password, 'utf8') > this.o.passwordMaxBytes) throw new AuthError('password_too_long');
    if (email && password.toLowerCase() === email.toLowerCase()) throw new AuthError('weak_password');
    if (this.d.breach && (await this.d.breach.isBreached(password))) throw new AuthError('password_breached');
  }

  private async assertConsent(versions: Record<string, number> | undefined): Promise<void> {
    if (!this.d.legal) return;
    if ((await this.d.legal.missingRequired(versions)).length > 0) throw new AuthError('terms_not_accepted');
  }

  private async coolingDown(subject: string, purpose: string): Promise<boolean> {
    return (await this.cooldownLeft(subject, purpose)) > 0;
  }

  /** Скільки секунд лишилось до можливості повторної відправки (0: можна). */
  private async cooldownLeft(subject: string, purpose: string): Promise<number> {
    const at = await this.d.tokens.issuedAt(subject, purpose);
    if (!at) return 0;
    const left = this.o.resendCooldownMs - (this.o.now().getTime() - at.getTime());
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  /**
   * Перевіряє captcha до будь-якої роботи з даними. Відповідь не залежить від того, чи існує email, тож нічого не видає.
   * Дію в `botProtection` без `bots` у залежностях конструктор відхиляє одразу.
   */
  private async assertHuman(action: BotAction, ctx: RequestContext): Promise<void> {
    if (!this.o.botProtection.includes(action)) return;
    if (!ctx.captchaToken) throw new AuthError('captcha_required');
    const ok = await this.d.bots!.verify({ token: ctx.captchaToken, action, ip: ctx.ip });
    if (!ok) {
      await this.emit({ type: 'captcha_failed', action, ip: ctx.ip });
      throw new AuthError('captcha_failed');
    }
  }

  private defer(task: () => Promise<unknown>): void {
    const p: Promise<void> = Promise.resolve()
      .then(task)
      .then(
        () => undefined,
        (e) => this.o.onBackgroundError?.(e),
      )
      .finally(() => this.background.delete(p));
    this.background.add(p);
  }

  private async emit(event: AuthEvent): Promise<void> {
    try {
      await this.d.events?.emit(event);
    } catch (e) {
      this.o.onBackgroundError?.(e); // збій аналітики не ламає вхід
    }
  }

  private async storeAppleToken(userId: string, provider: SocialProvider, code?: string): Promise<void> {
    if (provider !== 'apple' || !code || !this.d.apple || !this.d.socialTokens) return;
    try {
      const { refreshToken } = await this.d.apple.exchangeCode(code);
      await this.d.socialTokens.save(userId, 'apple', refreshToken);
    } catch {
      await this.emit({ type: 'apple_exchange_failed', userId, method: 'apple' });
    }
  }

  private async revokeAppleToken(userId: string): Promise<void> {
    if (!this.d.apple || !this.d.socialTokens) return;
    try {
      const token = await this.d.socialTokens.get(userId, 'apple');
      if (!token) return;
      await this.d.apple.revoke(token);
      await this.d.socialTokens.delete(userId, 'apple');
    } catch {
      await this.emit({ type: 'apple_revoke_failed', userId, method: 'apple' });
    }
  }

  private async notifyPasswordChanged(user: AuthUser, ctx: RequestContext = {}): Promise<void> {
    await this.d.mail.send({
      to: user.email,
      template: 'password-changed',
      locale: user.locale,
      params: { at: this.o.now().toISOString(), ip: ctx.ip },
    });
  }

  private async finishVerification(user: AuthUser, ctx: RequestContext): Promise<AuthSession> {
    await this.d.users.markEmailVerified(user.id);
    await this.emit({ type: 'email_verified', userId: user.id, email: user.email });
    const verified = { ...user, emailVerifiedAt: this.o.now() };
    // Підтвердження пошти відкриває сесію, тож це теж «перший фактор»: з увімкненим 2FA він не обходить другий.
    await this.gate(verified, 'verify');
    await this.afterLogin(verified, 'verify', ctx); // verification opens a session, so it belongs in the history
    return this.d.sessions.issue(verified, ctx);
  }

  /**
   * Окремий лист «ви не підтвердили пошту» з новим кодом чи посиланням. Для `ReminderService`: частоту й ліміт повторів
   * веде він. Повертає `false`, нічого не надіславши, якщо людина вже підтвердила, видалена чи йде на видалення.
   */
  async sendVerificationReminder(userId: string): Promise<boolean> {
    const user = await this.d.users.findById(userId);
    if (!user || user.emailVerifiedAt || user.deletionDueAt) return false;
    await this.sendVerification(user, 'verify-reminder');
    return true;
  }

  private async sendVerification(user: AuthUser, template: 'verify-email' | 'verify-reminder' = 'verify-email'): Promise<void> {
    const opts = { ttlMs: this.o.verifyTtlMs };
    const secret =
      this.o.verification === 'code'
        ? await this.d.tokens.issueCode(user.id, VERIFY, opts)
        : await this.d.tokens.issueToken(user.id, VERIFY, opts);
    await this.d.mail.send({
      to: user.email,
      template,
      locale: user.locale,
      params:
        this.o.verification === 'code' ? { code: secret } : { link: this.link('verifyEmail', secret) },
    });
  }

  private link(kind: 'verifyEmail' | 'resetPassword', token: string): string {
    return `${this.o.linkBase![kind]}?token=${encodeURIComponent(token)}`;
  }

  private async audit(
    user: AuthUser | null,
    email: string,
    method: LoginMethod,
    success: boolean,
    ctx: RequestContext,
  ): Promise<void> {
    await this.d.audit?.record({
      userId: user?.id ?? null,
      email,
      method,
      success,
      at: this.o.now(),
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
      deviceId: ctx.deviceId ?? null,
    });
  }

  /** Журнал + лист «вхід з нового пристрою» (не для першого входу взагалі). */
  private async afterLogin(user: AuthUser, method: LoginMethod, ctx: RequestContext): Promise<void> {
    await this.emit({ type: 'login_success', userId: user.id, email: user.email, method, ip: ctx.ip });
    const audit = this.d.audit;
    if (!audit) return;
    const notify =
      ctx.deviceId !== undefined &&
      (await audit.hasAnySuccess(user.id)) &&
      !(await audit.hasSeenDevice(user.id, ctx.deviceId));
    await this.audit(user, user.email, method, true, ctx);
    if (notify) {
      await this.d.mail.send({
        to: user.email,
        template: 'new-device',
        locale: user.locale,
        params: {
          device: ctx.deviceName ?? ctx.userAgent ?? 'unknown device',
          ip: ctx.ip,
          at: this.o.now().toISOString(),
        },
      });
    }
  }

  /**
   * Перевірка короткого коду з лічильником невдач на адресу/акаунт, який переживає перевипуск коду: після `codeMaxFailures`
   * невдач усі спроби відхиляються на `codeLockMs`, навіть із правильним кодом. Успіх лічильник скидає.
   */
  private async guardedCode<T>(subject: string, purpose: string, verify: () => Promise<T>): Promise<T> {
    const key = `otp:${purpose}:${subject}`;
    const now = this.o.now();
    const lock = await this.d.throttle.get(key);
    if (lock.lockedUntil && lock.lockedUntil > now) throw new AuthError('too_many_attempts', secondsUntil(lock.lockedUntil, now));
    try {
      const result = await this.consume(verify);
      await this.d.throttle.reset(key);
      return result;
    } catch (e) {
      if (e instanceof AuthError && (e.reason === 'invalid_code' || e.reason === 'too_many_attempts')) {
        const next = await this.d.throttle.recordFailure(key, this.o.codeMaxFailures, this.o.codeLockMs, now);
        if (next.lockedUntil && next.lockedUntil > now) throw new AuthError('too_many_attempts', secondsUntil(next.lockedUntil, now));
      }
      throw e;
    }
  }

  private async consume<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OneTimeTokenError) {
        throw new AuthError(
          e.reason === 'expired'
            ? 'expired_code'
            : e.reason === 'too_many_attempts'
              ? 'too_many_attempts'
              : 'invalid_code',
        );
      }
      throw e;
    }
  }

  private async mustFindByEmail(email: string): Promise<AuthUser> {
    const user = await this.d.users.findByEmail(email);
    if (!user) throw new AuthError('invalid_code'); // не розкриваємо існування email
    return user;
  }

  /**
   * The user for a code check, or the same work done for nobody. An unknown address fails with the same `invalid_code`, but it must also
   * cost the same lookups (lock check, code lookup, failure count) as a known one, otherwise the response time says who is registered.
   */
  private async userOrDecoy(email: string, purpose: string, code: string): Promise<AuthUser> {
    const user = await this.d.users.findByEmail(email);
    if (user) return user;
    const decoy = `~${email}`; // not a possible user id, and not an email
    await this.guardedCode(decoy, purpose, () => this.d.tokens.verifyCode(decoy, purpose, code));
    throw new AuthError('invalid_code');
  }

  private async mustFindById(id: string): Promise<AuthUser> {
    const user = await this.d.users.findById(id);
    if (!user) throw new AuthError('not_found');
    return user;
  }
}

function secondsUntil(at: Date, now: Date): number {
  return Math.max(1, Math.ceil((at.getTime() - now.getTime()) / 1000));
}

function normalize(email: string): string {
  return email.trim().toLowerCase();
}
