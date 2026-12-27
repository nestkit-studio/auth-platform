import { assertSecret } from '../secrets';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { TokenStore } from '../ports/token-store';

export type OneTimeTokenFailure = 'invalid' | 'expired' | 'too_many_attempts';

/** Без HTTP: адаптер проєкту сам мапить причину на 400/410/429. */
export class OneTimeTokenError extends Error {
  constructor(readonly reason: OneTimeTokenFailure) {
    super(`One-time token ${reason}`);
  }
}

export interface OneTimeTokenOptions {
  /** Секрет для HMAC-хешу. Короткі коди без нього легко підібрати зі злитої БД. */
  pepper: string;
  maxAttempts?: number;
  now?: () => Date;
}

export interface IssueOptions {
  ttlMs: number;
}

/**
 * Одноразові коди (режим «код») і токени для лінків (режим «лінк»).
 * Зберігає лише хеш, перевірка видаляє запис, спроби обмежені.
 */
export class OneTimeTokenService {
  private readonly maxAttempts: number;
  private readonly now: () => Date;

  constructor(
    private readonly store: TokenStore,
    private readonly options: OneTimeTokenOptions,
  ) {
    assertSecret('OneTimeTokenService: pepper', options.pepper);
    this.maxAttempts = options.maxAttempts ?? 5;
    this.now = options.now ?? (() => new Date());
  }

  /** Цифровий код, наприклад 6 цифр. Повертає відкритий текст для листа. */
  async issueCode(subject: string, purpose: string, opts: IssueOptions, length = 6): Promise<string> {
    const code = String(randomInt(0, 10 ** length)).padStart(length, '0');
    await this.save(subject, purpose, code, opts);
    return code;
  }

  /** Випадковий токен для лінка. Перевіряється за хешем без subject. */
  async issueToken(subject: string, purpose: string, opts: IssueOptions): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await this.save(subject, purpose, token, opts);
    return token;
  }

  /**
   * З `keep: true` успішна перевірка не видаляє запис: так можна спершу перевірити решту умов (згода на документи),
   * а тоді `discard`. Невдала спроба все одно рахується.
   */
  async verifyCode(subject: string, purpose: string, code: string, keep = false): Promise<void> {
    const record = await this.store.find(subject, purpose);
    if (!record) throw new OneTimeTokenError('invalid');
    if (record.attempts >= this.maxAttempts) {
      await this.store.delete(subject, purpose);
      throw new OneTimeTokenError('too_many_attempts');
    }
    if (record.expiresAt <= this.now()) {
      await this.store.delete(subject, purpose);
      throw new OneTimeTokenError('expired');
    }
    if (!this.matches(record.tokenHash, this.hash(code))) {
      await this.store.incrementAttempts(subject, purpose);
      throw new OneTimeTokenError('invalid');
    }
    if (!keep && (await this.store.delete(subject, purpose)) === false) throw new OneTimeTokenError('invalid');
  }

  /** Спалює код чи токен після `verifyCode(..., true)` / `verifyToken(..., true)`. */
  async discard(subject: string, purpose: string): Promise<void> {
    await this.store.delete(subject, purpose);
  }

  /** Повертає subject власника токена. */
  async verifyToken(purpose: string, token: string, keep = false): Promise<string> {
    const record = await this.store.findByHash(purpose, this.hash(token));
    if (!record) throw new OneTimeTokenError('invalid');
    const expired = record.expiresAt <= this.now();
    if ((!keep || expired) && (await this.store.delete(record.subject, purpose)) === false) throw new OneTimeTokenError('invalid');
    if (expired) throw new OneTimeTokenError('expired');
    return record.subject;
  }

  /** Коли для subject + purpose востаннє видавали код/токен, якщо він ще активний. */
  async issuedAt(subject: string, purpose: string): Promise<Date | null> {
    return (await this.store.find(subject, purpose))?.issuedAt ?? null;
  }

  private async save(subject: string, purpose: string, value: string, opts: IssueOptions) {
    await this.store.put({
      subject,
      purpose,
      tokenHash: this.hash(value),
      expiresAt: new Date(this.now().getTime() + opts.ttlMs),
      issuedAt: this.now(),
      attempts: 0,
    });
  }

  private hash(value: string): string {
    return createHmac('sha256', this.options.pepper).update(value).digest('hex');
  }

  private matches(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  }
}
