import { AuthService } from '../auth/auth.service';
import { ReminderCandidate, ReminderRule } from './reminder.service';

/** Що проєкт віддає про людей, які зареєструвались і не підтвердили пошту. `AuthUser` не знає дати реєстрації, тож це порт. */
export interface UnverifiedUserSource {
  /** Непідтверджені акаунти, зареєстровані в `[createdAfter, createdBefore]`, найстаріші першими. */
  findUnverified(range: { createdAfter: Date; createdBefore: Date }, limit: number): Promise<ReminderCandidate[]>;
}

export interface VerifyEmailRuleOptions {
  source: UnverifiedUserSource;
  auth: Pick<AuthService, 'sendVerificationReminder'>;
  /** Через скільки після реєстрації нагадувати. За замовчуванням 24 години. */
  afterMs?: number;
  /** Старіші за це акаунти не чіпаємо: людина вже не повернеться. За замовчуванням 14 днів. */
  maxAgeMs?: number;
  /** Скільки нагадувань максимум. За замовчуванням 2. */
  maxSends?: number;
  /** Пауза між ними. За замовчуванням 3 доби. */
  minGapMs?: number;
}

/** «Ви не підтвердили пошту»: свіжий код чи посилання в окремому листі. Службове, згода на маркетинг не потрібна. */
export function verifyEmailRule(o: VerifyEmailRuleOptions): ReminderRule {
  const after = o.afterMs ?? 24 * 3600_000;
  const maxAge = o.maxAgeMs ?? 14 * 86_400_000;
  return {
    kind: 'verify-email',
    maxSends: o.maxSends ?? 2,
    minGapMs: o.minGapMs ?? 3 * 86_400_000,
    candidates: (now, limit) =>
      o.source.findUnverified({ createdAfter: new Date(now.getTime() - maxAge), createdBefore: new Date(now.getTime() - after) }, limit),
    deliver: (c) => o.auth.sendVerificationReminder(c.userId),
  };
}
