import { MailPort } from '../ports/mail-port';
import { LoginAuditStore, LoginMethod, RequestContext } from '../ports/login-audit-store';
import {
  AccountDeletionHook,
  AuthSession,
  AuthUser,
  LoginThrottleStore,
  PasswordHasher,
  SessionIssuer,
  SocialProvider,
  SocialVerifier,
  UserDataExporter,
  UserStore,
} from '../ports/auth-ports';
import { OneTimeTokenError, OneTimeTokenService } from '../tokens/one-time-token.service';

export type AuthErrorReason =
  | 'email_taken'
  | 'invalid_credentials'
  | 'email_not_verified'
  | 'account_locked'
  | 'weak_password'
  | 'resend_too_soon'
  | 'social_email_unverified'
  | 'social_unavailable'
  | 'wrong_password'
  | 'invalid_code'
  | 'expired_code'
  | 'too_many_attempts'
  | 'email_unchanged'
  | 'unsupported_locale'
  | 'not_found';

/** Без HTTP: адаптер проєкту мапить причину на статус (див. docs/CONTRACT.md). */
export class AuthError extends Error {
  constructor(readonly reason: AuthErrorReason) {
    super(`Auth error: ${reason}`);
  }
}

export interface AuthServiceOptions {
  /** `code`: користувач вводить код; `link`: токен приходить посиланням. */
  verification: 'code' | 'link';
  /** Для режиму `link`: база посилання, токен додається як `?token=`. */
  linkBase?: { verifyEmail: string; resetPassword: string };
  passwordMinLength?: number;
  verifyTtlMs?: number;
  resetTtlMs?: number;
  resendCooldownMs?: number;
  maxLoginFailures?: number;
  lockMs?: number;
  /** Дозволені мови профілю (лист іде мовою користувача). Порожньо: без перевірки. */
  supportedLocales?: string[];
  /** Пускати до входу без підтвердженої пошти. За замовчуванням ні. */
  allowUnverifiedLogin?: boolean;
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
}

export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: string;
  hasPassword: boolean;
}

const VERIFY = 'verify-email';
const RESET = 'reset-password';
const RESET_EXCHANGED = 'reset-password-exchanged';
const CHANGE_EMAIL = 'change-email';
const DEFAULT_LOCALE = 'en';

/**
 * Реєстрація, вхід, підтвердження пошти, скидання пароля, Google/Apple,
 * дані користувача й видалення акаунта. Усе зовнішнє йде через порти.
 *
 * Cooldown на повторну відправку тримається в пам'яті процесу. Для кількох
 * інстансів додайте throttling на рівні HTTP (@nestjs/throttler).
 */
export class AuthService {
  private readonly o: Required<Omit<AuthServiceOptions, 'linkBase'>> &
    Pick<AuthServiceOptions, 'linkBase'>;
  private readonly lastSent = new Map<string, number>();

  constructor(
    private readonly d: AuthDeps,
    options: AuthServiceOptions,
  ) {
    this.o = {
      passwordMinLength: 8,
      verifyTtlMs: 24 * 60 * 60_000,
      resetTtlMs: 30 * 60_000,
      resendCooldownMs: 60_000,
      maxLoginFailures: 5,
      lockMs: 15 * 60_000,
      allowUnverifiedLogin: false,
      supportedLocales: [],
      now: () => new Date(),
      ...options,
    };
    if (this.o.verification === 'link' && !this.o.linkBase) {
      throw new Error('AuthService: linkBase is required in link mode');
    }
  }

  async register(input: { email: string; password: string; locale?: string }): Promise<void> {
    const email = normalize(input.email);
    this.assertPassword(input.password);
    if (await this.d.users.findByEmail(email)) throw new AuthError('email_taken');
    const user = await this.d.users.create({
      email,
      passwordHash: await this.d.hasher.hash(input.password),
      locale: input.locale ?? DEFAULT_LOCALE,
      emailVerified: false,
    });
    await this.sendVerification(user);
  }

  async login(
    input: { email: string; password: string },
    ctx: RequestContext = {},
  ): Promise<AuthSession> {
    const email = normalize(input.email);
    const now = this.o.now();
    const lock = await this.d.throttle.get(email);
    if (lock.lockedUntil && lock.lockedUntil > now) throw new AuthError('account_locked');

    const user = await this.d.users.findByEmail(email);
    // Для відсутнього користувача все одно рахуємо хеш: час відповіді не видає, чи є email.
    const ok = user?.passwordHash
      ? await this.d.hasher.verify(input.password, user.passwordHash)
      : (await this.d.hasher.hash(input.password), false);
    if (!user || !ok) {
      await this.audit(user ?? null, email, 'password', false, ctx);
      const next = await this.d.throttle.recordFailure(email, this.o.maxLoginFailures, this.o.lockMs, now);
      if (next.lockedUntil && next.lockedUntil > now) throw new AuthError('account_locked');
      throw new AuthError('invalid_credentials');
    }
    await this.d.throttle.reset(email);
    if (!user.emailVerifiedAt && !this.o.allowUnverifiedLogin) throw new AuthError('email_not_verified');
    await this.afterLogin(user, 'password', ctx);
    return this.d.sessions.issue(user);
  }

  /** Режим «код»: email + код. Повертає сесію, щоб клієнт увійшов одразу. */
  async verifyEmailWithCode(emailRaw: string, code: string): Promise<AuthSession> {
    const user = await this.mustFindByEmail(normalize(emailRaw));
    await this.consume(() => this.d.tokens.verifyCode(user.id, VERIFY, code));
    return this.finishVerification(user);
  }

  /** Режим «лінк»: токен з листа. */
  async verifyEmailWithToken(token: string): Promise<AuthSession> {
    const userId = await this.consume(() => this.d.tokens.verifyToken(VERIFY, token));
    const user = await this.d.users.findById(userId);
    if (!user) throw new AuthError('invalid_code');
    return this.finishVerification(user);
  }

  async resendVerification(emailRaw: string): Promise<void> {
    const user = await this.d.users.findByEmail(normalize(emailRaw));
    // Мовчимо, якщо акаунта нема або вже підтверджений.
    if (!user || user.emailVerifiedAt) return;
    this.assertCooldown(`verify:${user.id}`);
    await this.sendVerification(user);
  }

  /** Відповідь однакова, чи є email у базі чи нема. */
  async forgotPassword(emailRaw: string): Promise<void> {
    const user = await this.d.users.findByEmail(normalize(emailRaw));
    if (!user) return;
    try {
      this.assertCooldown(`reset:${user.id}`);
    } catch {
      return;
    }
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
  }

  /** Режим «код»: обмінює код на короткоживучий resetToken. */
  async verifyResetCode(emailRaw: string, code: string): Promise<string> {
    const user = await this.mustFindByEmail(normalize(emailRaw));
    await this.consume(() => this.d.tokens.verifyCode(user.id, RESET, code));
    return this.d.tokens.issueToken(user.id, RESET_EXCHANGED, { ttlMs: this.o.resetTtlMs });
  }

  /** `resetToken`: з `verifyResetCode` (режим «код») або токен з листа (режим «лінк»). */
  async resetPassword(resetToken: string, newPassword: string): Promise<void> {
    this.assertPassword(newPassword);
    const purpose = this.o.verification === 'code' ? RESET_EXCHANGED : RESET;
    const userId = await this.consume(() => this.d.tokens.verifyToken(purpose, resetToken));
    await this.d.users.setPasswordHash(userId, await this.d.hasher.hash(newPassword));
    await this.d.users.markEmailVerified(userId); // лист дійшов на цю пошту
    await this.d.sessions.revokeAll(userId);
    const user = await this.d.users.findById(userId);
    if (user) await this.d.throttle.reset(user.email);
  }

  async changePassword(userId: string, current: string, next: string): Promise<AuthSession> {
    this.assertPassword(next);
    const user = await this.mustFindById(userId);
    if (!user.passwordHash || !(await this.d.hasher.verify(current, user.passwordHash))) {
      throw new AuthError('wrong_password');
    }
    await this.d.users.setPasswordHash(userId, await this.d.hasher.hash(next));
    await this.d.sessions.revokeAll(userId);
    return this.d.sessions.issue(user); // поточний пристрій лишається в системі
  }

  async socialLogin(
    provider: SocialProvider,
    idToken: string,
    ctx: RequestContext = {},
  ): Promise<AuthSession> {
    const verifier = this.d.social?.[provider];
    if (!verifier) throw new AuthError('social_unavailable');
    const profile = await verifier.verify(idToken);
    if (!profile.emailVerified) throw new AuthError('social_email_unverified');

    const linked = await this.d.users.findByIdentity(provider, profile.providerUserId);
    if (linked) {
      await this.afterLogin(linked, provider, ctx);
      return this.d.sessions.issue(linked);
    }

    const email = normalize(profile.email);
    const existing = await this.d.users.findByEmail(email);
    if (existing) {
      // Об'єднуємо лише за підтвердженою провайдером поштою. Якщо в акаунта
      // пошта була непідтверджена, пароль міг поставити зловмисник: прибираємо його.
      if (!existing.emailVerifiedAt) {
        await this.d.users.setPasswordHash(existing.id, null);
        await this.d.users.markEmailVerified(existing.id);
        await this.d.sessions.revokeAll(existing.id);
      }
      await this.d.users.linkIdentity(existing.id, provider, profile.providerUserId);
      await this.afterLogin(existing, provider, ctx);
      return this.d.sessions.issue(existing);
    }
    const created = await this.d.users.create({
      email,
      passwordHash: null,
      locale: DEFAULT_LOCALE,
      emailVerified: true,
    });
    await this.d.users.linkIdentity(created.id, provider, profile.providerUserId);
    await this.afterLogin(created, provider, ctx);
    return this.d.sessions.issue(created);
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

  async exportData(userId: string): Promise<Record<string, unknown>> {
    const user = await this.me(userId);
    const extra = (await this.d.exporter?.export(userId)) ?? {};
    return { user, ...extra };
  }

  /**
   * Видалення акаунта. Для акаунта з паролем потрібен пароль. Для соціального
   * (без пароля) повторну автентифікацію має зробити адаптер проєкту.
   */
  async deleteAccount(userId: string, password?: string): Promise<void> {
    const user = await this.mustFindById(userId);
    if (user.passwordHash) {
      if (!password || !(await this.d.hasher.verify(password, user.passwordHash))) {
        throw new AuthError('wrong_password');
      }
    }
    for (const hook of this.d.deletionHooks ?? []) await hook.beforeDelete(userId);
    await this.d.sessions.revokeAll(userId);
    await this.d.users.delete(userId);
  }

  /**
   * Крок 1 зміни email: код (або лінк) іде на НОВУ адресу. Для акаунта з паролем
   * потрібен пароль, інакше вкрадена сесія захопила б акаунт.
   */
  async requestEmailChange(userId: string, newEmailRaw: string, password?: string): Promise<void> {
    const user = await this.mustFindById(userId);
    const newEmail = normalize(newEmailRaw);
    if (user.passwordHash) {
      if (!password || !(await this.d.hasher.verify(password, user.passwordHash))) {
        throw new AuthError('wrong_password');
      }
    }
    if (newEmail === user.email) throw new AuthError('email_unchanged');
    if (await this.d.users.findByEmail(newEmail)) throw new AuthError('email_taken');
    this.assertCooldown(`email:${userId}`);

    const purpose = `${CHANGE_EMAIL}:${newEmail}`;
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
      await this.consume(() => this.d.tokens.verifyCode(userId, purpose, secret));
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

  private async finishVerification(user: AuthUser): Promise<AuthSession> {
    await this.d.users.markEmailVerified(user.id);
    return this.d.sessions.issue({ ...user, emailVerifiedAt: this.o.now() });
  }

  private async sendVerification(user: AuthUser): Promise<void> {
    const opts = { ttlMs: this.o.verifyTtlMs };
    this.lastSent.set(`verify:${user.id}`, this.o.now().getTime());
    const secret =
      this.o.verification === 'code'
        ? await this.d.tokens.issueCode(user.id, VERIFY, opts)
        : await this.d.tokens.issueToken(user.id, VERIFY, opts);
    await this.d.mail.send({
      to: user.email,
      template: 'verify-email',
      locale: user.locale,
      params:
        this.o.verification === 'code' ? { code: secret } : { link: this.link('verifyEmail', secret) },
    });
  }

  private link(kind: 'verifyEmail' | 'resetPassword', token: string): string {
    return `${this.o.linkBase![kind]}?token=${encodeURIComponent(token)}`;
  }

  private assertCooldown(key: string): void {
    const now = this.o.now().getTime();
    const last = this.lastSent.get(key);
    if (last !== undefined && now - last < this.o.resendCooldownMs) {
      throw new AuthError('resend_too_soon');
    }
    this.lastSent.set(key, now);
  }

  private assertPassword(password: string): void {
    if (password.length < this.o.passwordMinLength) throw new AuthError('weak_password');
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

  private async mustFindById(id: string): Promise<AuthUser> {
    const user = await this.d.users.findById(id);
    if (!user) throw new AuthError('not_found');
    return user;
  }
}

function normalize(email: string): string {
  return email.trim().toLowerCase();
}
