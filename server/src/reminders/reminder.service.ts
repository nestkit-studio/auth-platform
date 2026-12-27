import { ReminderClaim, ReminderStore } from '../ports/reminder-store';

/** Кого нагадування стосується. `locale` і `email` потрібні лише правилу, що надсилає лист. */
export interface ReminderCandidate {
  userId: string;
}

/**
 * Одне нагадування: кого обрати й що надіслати. Розклад, повтори й дедуплікацію веде `ReminderService`,
 * тож правило описує лише умову й відправку.
 */
export interface ReminderRule<C extends ReminderCandidate = ReminderCandidate> {
  /** Вид, під яким рахуються відправки: `verify-email`, `no-first-task`. */
  kind: string;
  /** Скільки разів максимум. За замовчуванням 1. */
  maxSends?: number;
  /** Мінімальна пауза між відправками одного виду. За замовчуванням доба. */
  minGapMs?: number;
  /** Кого нагадувати зараз. Дедуплікація поза цим методом: можна повертати тих самих людей щоразу. */
  candidates(now: Date, limit: number): Promise<C[]>;
  /** Надсилає. Кидає, якщо не вдалося, або повертає `false`, якщо надсилати вже не треба: право на відправку повернеться. */
  deliver(candidate: C): Promise<void | boolean>;
}

export interface ReminderServiceOptions {
  /** Скільки кандидатів брати від одного правила за запуск. За замовчуванням 200. */
  batchSize?: number;
  /**
   * Максимум нагадувань одній людині за запуск (правила йдуть за порядком). За замовчуванням 1:
   * два-три повідомлення в одну хвилину читаються як спам.
   */
  perUserPerRun?: number;
  /**
   * Чи можна писати цій людині цього виду. Для нагадувань маркетингового змісту перевіряйте тут згоду
   * (`ConsentService.isAllowed`); службові (підтвердити пошту) можуть іти без неї.
   */
  allow?: (userId: string, kind: string) => Promise<boolean>;
  now?: () => Date;
  onError?: (kind: string, userId: string, error: unknown) => void;
}

export interface ReminderRunResult {
  considered: number;
  sent: number;
  skipped: number;
  failed: number;
}

const DAY_MS = 86_400_000;

/**
 * Нагадування про незавершені кроки (непідтверджена пошта, не зроблено перший крок). Запускайте
 * `run()` з cron проєкту раз на годину чи на добу: сервіс сам не планує нічого.
 */
export class ReminderService {
  private readonly now: () => Date;

  constructor(
    private readonly store: ReminderStore,
    private readonly rules: ReminderRule<any>[],
    private readonly o: ReminderServiceOptions = {},
  ) {
    this.now = o.now ?? (() => new Date());
    const kinds = new Set(rules.map((r) => r.kind));
    if (kinds.size !== rules.length) throw new Error('ReminderService: duplicate rule kinds');
  }

  async run(): Promise<ReminderRunResult> {
    const result: ReminderRunResult = { considered: 0, sent: 0, skipped: 0, failed: 0 };
    const sentThisRun = new Map<string, number>();
    const cap = this.o.perUserPerRun ?? 1;
    const now = this.now();

    for (const rule of this.rules) {
      for (const candidate of await rule.candidates(now, this.o.batchSize ?? 200)) {
        result.considered++;
        const id = candidate.userId;
        if ((sentThisRun.get(id) ?? 0) >= cap || (this.o.allow && !(await this.o.allow(id, rule.kind)))) {
          result.skipped++;
          continue;
        }
        const claim = await this.store.claim(id, rule.kind, now, rule.maxSends ?? 1, rule.minGapMs ?? DAY_MS);
        if (!claim) {
          result.skipped++;
          continue;
        }
        const outcome = await this.deliver(rule, candidate, claim);
        if (outcome !== 'sent') {
          result[outcome]++;
          continue;
        }
        sentThisRun.set(id, (sentThisRun.get(id) ?? 0) + 1);
        result.sent++;
      }
    }
    return result;
  }

  private async deliver(rule: ReminderRule<any>, candidate: ReminderCandidate, claim: ReminderClaim): Promise<'sent' | 'skipped' | 'failed'> {
    try {
      if ((await rule.deliver(candidate)) !== false) return 'sent';
      await this.store.release(candidate.userId, rule.kind, claim);
      return 'skipped';
    } catch (e) {
      await this.store.release(candidate.userId, rule.kind, claim);
      this.o.onError?.(rule.kind, candidate.userId, e);
      return 'failed';
    }
  }

  /** Для експорту даних користувача. */
  history(userId: string) {
    return this.store.list(userId);
  }

  /** Для `AccountDeletionHook`. */
  eraseUser(userId: string) {
    return this.store.eraseUser(userId);
  }
}
