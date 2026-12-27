import { createHmac, randomBytes } from 'node:crypto';
import { assertSecret } from '../secrets';
import { TwoFactorStore } from '../ports/two-factor-store';
import { SecretBox } from './secret-box';
import { base32Decode, base32Encode, matchTotp, newSecret, otpauthUri, stepOf } from './totp';

export interface TwoFactorServiceOptions {
  /** Назва в застосунку-автентифікаторі: `My App`. */
  issuer: string;
  /** 32 байти в base64 (`openssl rand -base64 32`): шифрує секрети TOTP у сховищі. */
  encryptionKey: string;
  /** HMAC-ключ для хешів резервних кодів. Інший за `encryptionKey`. */
  recoveryPepper: string;
  /** Скільки кроків по 30 с приймати з обох боків від поточного. За замовчуванням 1. */
  window?: number;
  /** Скільки резервних кодів видавати. За замовчуванням 10. */
  recoveryCodes?: number;
  now?: () => Date;
}

export type SecondFactorKind = 'totp' | 'recovery';

export interface TwoFactorSetup {
  /** Base32, для введення вручну. */
  secret: string;
  /** `otpauth://…` для QR-коду. */
  otpauthUri: string;
}

export class TwoFactorError extends Error {
  constructor(readonly reason: 'already_enabled' | 'not_started' | 'not_enabled' | 'invalid_code') {
    super(`Two-factor error: ${reason}`);
  }
}

// Без 0/O/1/I/L: код диктують і переписують руками.
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Другий фактор: TOTP (RFC 6238) і резервні коди. Сервіс нічого не знає про вхід: перевіряє код і веде стан, а коли його
 * вимагати, вирішує `AuthService`. Секрет шифрується, резервні коди зберігаються лише хешами, один код TOTP не приймається двічі.
 */
export class TwoFactorService {
  private readonly box: SecretBox;
  private readonly now: () => Date;

  constructor(
    private readonly store: TwoFactorStore,
    private readonly o: TwoFactorServiceOptions,
  ) {
    if (!o.issuer) throw new Error('TwoFactorService: issuer is required');
    assertSecret('TwoFactorService: recoveryPepper', o.recoveryPepper);
    if (o.window !== undefined && (!Number.isInteger(o.window) || o.window < 0 || o.window > 2)) {
      throw new Error('TwoFactorService: window must be 0, 1 or 2 steps; a wider window multiplies the chance of guessing a code');
    }
    this.box = new SecretBox(o.encryptionKey);
    this.now = o.now ?? (() => new Date());
  }

  async isEnabled(userId: string): Promise<boolean> {
    return (await this.store.get(userId))?.enabledAt != null;
  }

  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    const enabled = await this.isEnabled(userId);
    return { enabled, recoveryCodesLeft: enabled ? await this.store.countRecovery(userId) : 0 };
  }

  /** Видає новий секрет. Повторний виклик до підтвердження замінює його. Для вже ввімкненого 2FA: помилка. */
  async beginSetup(userId: string, account: string): Promise<TwoFactorSetup> {
    if (await this.isEnabled(userId)) throw new TwoFactorError('already_enabled');
    const secret = newSecret();
    await this.store.save({ userId, secret: this.box.seal(base32Encode(secret), userId), enabledAt: null, lastStep: null, createdAt: this.now() });
    const b32 = base32Encode(secret);
    return { secret: b32, otpauthUri: otpauthUri(this.o.issuer, account, b32) };
  }

  /** Вмикає 2FA першим правильним кодом і повертає резервні коди (їх більше ніде не побачити). */
  async enable(userId: string, code: string): Promise<string[]> {
    const rec = await this.store.get(userId);
    if (!rec) throw new TwoFactorError('not_started');
    if (rec.enabledAt) throw new TwoFactorError('already_enabled');
    const step = matchTotp(this.secretOf(rec.secret, userId), clean(code), this.now(), this.o.window ?? 1);
    if (step === null) throw new TwoFactorError('invalid_code');
    if (!(await this.store.activate(userId, this.now(), step))) throw new TwoFactorError('not_started');
    return this.issueRecovery(userId);
  }

  /**
   * Перевіряє код входу: TOTP або резервний. Повертає, що саме підійшло, або `null`. TOTP приймається один раз;
   * резервний код спалюється. Підрахунок невдалих спроб і блокування веде викликач.
   */
  async verify(userId: string, code: string): Promise<SecondFactorKind | null> {
    const rec = await this.store.get(userId);
    if (!rec?.enabledAt) return null;
    const given = clean(code);
    if (/^\d{6}$/.test(given)) {
      const step = matchTotp(this.secretOf(rec.secret, userId), given, this.now(), this.o.window ?? 1);
      if (step === null || !(await this.store.claimStep(userId, step))) return null;
      return 'totp';
    }
    if (given.length === 10 && [...given].every((ch) => RECOVERY_ALPHABET.includes(ch))) {
      return (await this.store.consumeRecovery(userId, this.hashRecovery(given))) ? 'recovery' : null;
    }
    return null;
  }

  /** Нові резервні коди замінюють усі старі. */
  async regenerateRecovery(userId: string): Promise<string[]> {
    if (!(await this.isEnabled(userId))) throw new TwoFactorError('not_enabled');
    return this.issueRecovery(userId);
  }

  async disable(userId: string): Promise<void> {
    await this.store.delete(userId);
  }

  async eraseUser(userId: string): Promise<void> {
    await this.store.delete(userId);
  }

  private async issueRecovery(userId: string): Promise<string[]> {
    const codes = Array.from({ length: this.o.recoveryCodes ?? 10 }, () => randomRecovery());
    await this.store.saveRecovery(userId, codes.map((c) => this.hashRecovery(c.replace('-', ''))));
    return codes;
  }

  private hashRecovery(code: string): string {
    return createHmac('sha256', this.o.recoveryPepper).update(code).digest('hex');
  }

  private secretOf(stored: string, userId: string): Buffer {
    return base32Decode(this.box.open(stored, userId));
  }
}

/** Код без пробілів, дефісів і регістру, щоб `abcde-fghjk` і `ABCDEFGHJK` були одним кодом. */
function clean(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

function randomRecovery(): string {
  // Відкидаємо байти, що не вкладаються в кратне 31: інакше перші символи алфавіту траплялися б частіше.
  const limit = 256 - (256 % RECOVERY_ALPHABET.length);
  const chars: string[] = [];
  while (chars.length < 10) {
    for (const b of randomBytes(16)) if (b < limit && chars.length < 10) chars.push(RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
  }
  return `${chars.slice(0, 5).join('')}-${chars.slice(5).join('')}`;
}

export { stepOf };
