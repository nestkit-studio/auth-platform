export interface SessionRecord {
  id: string;
  /** Один пристрій/вхід = одна «родина» токенів, що змінюють один одного. */
  familyId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  lastUsedAt: Date;
  deviceId: string | null;
  deviceName: string | null;
  ip: string | null;
  userAgent: string | null;
}

export interface SessionSummary {
  familyId: string;
  deviceName: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  current: boolean;
}

export interface SessionStore {
  insert(record: SessionRecord): Promise<void>;
  findByHash(tokenHash: string): Promise<SessionRecord | null>;
  /** Атомарно: ставить usedAt, лише якщо токен ще не використаний. Повертає, чи вдалося. */
  claim(id: string, at: Date): Promise<boolean>;
  revokeFamily(familyId: string, at: Date): Promise<void>;
  /** Повертає, чи родина належить користувачу й була активною. */
  revokeFamilyForUser(userId: string, familyId: string, at: Date): Promise<boolean>;
  revokeAllForUser(userId: string, at: Date, exceptFamilyId?: string): Promise<void>;
  /** Чи жива родина: не скасована й має неприсутній прострочений запис. */
  isFamilyActive(familyId: string, now: Date): Promise<boolean>;
  /** Найновіший запис кожної активної родини користувача. */
  listActive(userId: string, now: Date): Promise<SessionRecord[]>;
  /** Стирає всі записи користувача (IP, пристрій, хеші токенів) при видаленні акаунта. Без цього лишаються лише скасовані рядки. */
  deleteAllForUser?(userId: string): Promise<void>;
}
