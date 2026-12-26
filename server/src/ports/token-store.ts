export interface TokenRecord {
  subject: string;
  purpose: string;
  tokenHash: string;
  expiresAt: Date;
  attempts: number;
}

/** Зберігання одноразових кодів і токенів. Один активний запис на subject + purpose. */
export interface TokenStore {
  /** Замінює активний запис для subject + purpose. */
  put(record: TokenRecord): Promise<void>;
  find(subject: string, purpose: string): Promise<TokenRecord | null>;
  findByHash(purpose: string, tokenHash: string): Promise<TokenRecord | null>;
  incrementAttempts(subject: string, purpose: string): Promise<void>;
  delete(subject: string, purpose: string): Promise<void>;
}
