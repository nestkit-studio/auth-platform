export interface ConsentChoice {
  category: string;
  granted: boolean;
  updatedAt: Date;
}

export interface ConsentLogEntry {
  category: string;
  granted: boolean;
  at: Date;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Згоди за категоріями (аналітика, реклама, маркетинг) окремо від прийняття документів.
 * `subject`: `user:<id>` після входу або `device:<id>` до нього.
 */
export interface ConsentStore {
  get(subject: string): Promise<ConsentChoice[]>;
  /** Зберігає вибір і дописує журнал. Журнал не редагується, це доказ згоди. */
  save(
    subject: string,
    changes: { category: string; granted: boolean }[],
    at: Date,
    meta: { ip?: string; userAgent?: string },
  ): Promise<void>;
  history(subject: string, limit: number): Promise<ConsentLogEntry[]>;
  /** Видаляє вибір і журнал суб'єкта (видалення акаунта). */
  erase(subject: string): Promise<void>;
}
