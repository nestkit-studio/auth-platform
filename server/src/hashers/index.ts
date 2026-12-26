import { PasswordHasher } from '../ports/auth-ports';

/* eslint-disable @typescript-eslint/no-require-imports */

/** bcrypt (нативний) або bcryptjs (чистий JS): береться той, що встановлено. */
export class BcryptHasher implements PasswordHasher {
  private readonly lib: { hash(p: string, r: number): Promise<string>; compare(p: string, h: string): Promise<boolean> };

  constructor(private readonly rounds = 12) {
    try {
      this.lib = require('bcrypt');
    } catch {
      this.lib = require('bcryptjs');
    }
  }

  hash(plain: string): Promise<string> {
    return this.lib.hash(plain, this.rounds);
  }

  verify(plain: string, hash: string): Promise<boolean> {
    return this.lib.compare(plain, hash);
  }
}

/** argon2 (потрібен пакет `argon2`). Вхід у проєкті, де старі хеші bcrypt, перевіряє `LegacyAwareHasher`. */
export class Argon2Hasher implements PasswordHasher {
  private readonly lib = require('argon2') as {
    hash(p: string): Promise<string>;
    verify(h: string, p: string): Promise<boolean>;
  };

  hash(plain: string): Promise<string> {
    return this.lib.hash(plain);
  }

  verify(plain: string, hash: string): Promise<boolean> {
    return this.lib.verify(hash, plain).catch(() => false);
  }
}

/**
 * Перехід між алгоритмами без скидання паролів: нові хеші `primary`, старі
 * (інший префікс) перевіряє `legacy`. Хеш міняється на вході (див. `needsRehash`).
 */
export class LegacyAwareHasher implements PasswordHasher {
  constructor(
    private readonly primary: PasswordHasher,
    private readonly legacy: PasswordHasher,
    private readonly isLegacy: (hash: string) => boolean,
  ) {}

  hash(plain: string): Promise<string> {
    return this.primary.hash(plain);
  }

  verify(plain: string, hash: string): Promise<boolean> {
    return (this.isLegacy(hash) ? this.legacy : this.primary).verify(plain, hash);
  }

  needsRehash(hash: string): boolean {
    return this.isLegacy(hash);
  }
}
export * from './breach';
