export interface RequestContext {
  ip?: string;
  userAgent?: string;
  /** Стабільний ідентифікатор пристрою з клієнта (не серійний номер). */
  deviceId?: string;
  deviceName?: string;
  /** Токен captcha із заголовка `X-Captcha-Token`: лише для дій, які ви захистили `botProtection`. */
  captchaToken?: string;
}

export type LoginMethod = 'password' | 'google' | 'apple' | 'verify' | 'code';

export interface LoginEvent {
  userId: string | null;
  email: string;
  method: LoginMethod;
  success: boolean;
  at: Date;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
}

/** Журнал входів: для сповіщень про новий пристрій і розслідування. */
export interface LoginAuditStore {
  record(event: LoginEvent): Promise<void>;
  hasAnySuccess(userId: string): Promise<boolean>;
  hasSeenDevice(userId: string, deviceId: string): Promise<boolean>;
  recent(userId: string, limit: number): Promise<LoginEvent[]>;
  /** Стирає журнал користувача (і невдалі спроби за його поштою) при видаленні акаунта: там email, IP і пристрій. */
  deleteForUser?(userId: string, email: string): Promise<void>;
}
