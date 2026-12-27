/** Скільки разів і коли людині вже надсилали нагадування цього виду. */
export interface ReminderClaim {
  /** Скільки відправок стало з цією (включно). */
  count: number;
  /** Час попередньої відправки: потрібен, щоб відкотити невдалу. */
  previousSentAt: Date | null;
}

export interface ReminderStore {
  /**
   * Бере право на відправку: `count < maxSends` і від останньої минуло не менше `minGapMs`. Перевірка й запис
   * в одній операції, тож два одночасні запуски не надішлють лист двічі. `null`: права немає.
   */
  claim(userId: string, kind: string, now: Date, maxSends: number, minGapMs: number): Promise<ReminderClaim | null>;
  /** Відправка не вдалася: повертає право, щоб наступний запуск спробував знову. */
  release(userId: string, kind: string, claim: ReminderClaim): Promise<void>;
  /** Усе, що надсилали людині: для експорту даних. */
  list(userId: string): Promise<{ kind: string; count: number; lastSentAt: Date }[]>;
  /** Стирання акаунта. */
  eraseUser(userId: string): Promise<void>;
}
