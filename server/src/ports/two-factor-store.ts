export interface TwoFactorRecord {
  userId: string;
  /** Секрет TOTP у зашифрованому вигляді (шифрує `TwoFactorService`, сховище бачить лише шифротекст). */
  secret: string;
  /** null: секрет видано, але користувач ще не підтвердив його кодом. */
  enabledAt: Date | null;
  /** Номер останнього прийнятого 30-секундного кроку: той самий код не приймається двічі. */
  lastStep: number | null;
  createdAt: Date;
}

/** Сховище другого фактора. Усі зміни стану, що рахуються «один раз», роби однією умовною операцією. */
export interface TwoFactorStore {
  get(userId: string): Promise<TwoFactorRecord | null>;
  /** Створює або замінює запис користувача (нове налаштування стирає старий секрет і резервні коди). */
  save(record: TwoFactorRecord): Promise<void>;
  /** Вмикає запис, що чекав на підтвердження. `false`: запису нема, уже ввімкнений чи змінений. */
  activate(userId: string, at: Date, step: number): Promise<boolean>;
  /** Запам'ятовує крок, лише якщо він більший за попередній. `false`: цей код уже використано. */
  claimStep(userId: string, step: number): Promise<boolean>;
  /** Замінює набір резервних кодів (зберігаються лише хеші). */
  saveRecovery(userId: string, hashes: string[]): Promise<void>;
  /** Видаляє один код. `true` лише для того виклику, що його справді видалив. */
  consumeRecovery(userId: string, hash: string): Promise<boolean>;
  countRecovery(userId: string): Promise<number>;
  /** Вимкнення й стирання акаунта: секрет і резервні коди. */
  delete(userId: string): Promise<void>;
}
