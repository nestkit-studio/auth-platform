export interface Tokens {
  accessToken: string;
  refreshToken?: string;
}

/** Where the tokens live between calls. Sync or async. */
export interface TokenStorage {
  read(): Tokens | null | Promise<Tokens | null>;
  save(tokens: Tokens): void | Promise<void>;
  clear(): void | Promise<void>;
}

/** Gone with the page. The safest default for a browser app that can live with signing in again after a reload. */
export class MemoryTokenStorage implements TokenStorage {
  private tokens: Tokens | null = null;
  read() {
    return this.tokens;
  }
  save(tokens: Tokens) {
    this.tokens = tokens;
  }
  clear() {
    this.tokens = null;
  }
}

/**
 * `sessionStorage` (survives a reload, dies with the tab) or `localStorage` (survives everything). Any script on your page can
 * read either, so an XSS bug becomes an account takeover: prefer memory, or keep the refresh token in an httpOnly cookie
 * handled by your own backend-for-frontend.
 */
export class BrowserTokenStorage implements TokenStorage {
  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    private readonly key = 'auth_client_tokens',
  ) {}

  read(): Tokens | null {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const v = JSON.parse(raw) as Partial<Tokens>;
      return typeof v.accessToken === 'string' ? { accessToken: v.accessToken, refreshToken: typeof v.refreshToken === 'string' ? v.refreshToken : undefined } : null;
    } catch {
      return null;
    }
  }

  save(tokens: Tokens) {
    this.storage.setItem(this.key, JSON.stringify(tokens));
  }

  clear() {
    this.storage.removeItem(this.key);
  }
}
