export interface TokenRecord {
  subject: string;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  /** Коли видано: з нього рахується cooldown на повторну відправку (працює на кількох інстансах). */
  issuedAt: Date;
  attempts: number;
}

/** Зберігання одноразових кодів і токенів. Один активний запис на subject + purpose. */
export interface TokenStore {
  /** Замінює активний запис для subject + purpose. */
  put(record: TokenRecord): Promise<void>;
  find(subject: string, purpose: string): Promise<TokenRecord | null>;
  findByHash(purpose: string, tokenHash: string): Promise<TokenRecord | null>;
  incrementAttempts(subject: string, purpose: string): Promise<void>;
  /**
   * Видаляє запис. `false`: його вже видалив хтось інший. Це робить «один раз» чесним: з двох одночасних запитів із тим
   * самим кодом чи токеном успішним буде лише той, чиє видалення спрацювало. Реалізація без цього повертає `void`
   * (тоді гонка можлива): беріть `affected` з вашого ORM.
   */
  delete(subject: string, purpose: string): Promise<boolean | void>;
}
