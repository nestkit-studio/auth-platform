import { createHash } from 'node:crypto';
import { PasswordBreachChecker } from '../ports/auth-ports';

export interface HibpOptions {
  fetch?: typeof fetch;
  /** Недоступність сервісу блокує реєстрацію (за замовчуванням ні: не ламаємо вхід через чужий збій). */
  failClosed?: boolean;
  timeoutMs?: number;
  /** Скільки разів пароль має зустрічатися в витоках, щоб відхилити. */
  threshold?: number;
}

/**
 * Have I Been Pwned (k-anonymity): пароль не покидає сервер, назовні йде лише
 * перші 5 символів SHA-1 хешу, відповідь додатково доповнена (Add-Padding).
 */
export class HibpBreachChecker implements PasswordBreachChecker {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly o: HibpOptions = {}) {
    this.fetchFn = o.fetch ?? fetch;
  }

  async isBreached(password: string): Promise<boolean> {
    const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await this.fetchFn(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 2_000),
      });
      if (!res.ok) throw new Error(`HIBP ${res.status}`);
      const threshold = this.o.threshold ?? 1;
      for (const line of (await res.text()).split('\n')) {
        const [hash, count] = line.trim().split(':');
        if (hash === suffix) return Number(count) >= threshold;
      }
      return false;
    } catch (e) {
      if (this.o.failClosed) throw e;
      return false;
    }
  }
}
