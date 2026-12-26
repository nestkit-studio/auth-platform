import { BadRequestException } from '@nestjs/common';
import { ConsentLogEntry, ConsentStore } from '../ports/consent-store';

export interface ConsentCategory {
  id: string;
  /** Обов'язкова категорія (наприклад, технічні куки) завжди дозволена й не відкликається. */
  required?: boolean;
  /** Значення до рішення користувача. За замовчуванням false: згода має бути явною. */
  defaultGranted?: boolean;
}

export interface ConsentServiceOptions {
  categories: ConsentCategory[];
  now?: () => Date;
}

export interface ConsentState {
  category: string;
  granted: boolean;
  /** Користувач уже зробив вибір (інакше це значення за замовчуванням). */
  decided: boolean;
  updatedAt: Date | null;
  required: boolean;
}

export const consentSubject = {
  user: (id: string) => `user:${id}`,
  device: (id: string) => `device:${id}`,
};

/**
 * Згоди на аналітику, рекламу й маркетинг. Вибір можна зробити до входу (за пристроєм) і перенести
 * в акаунт після (`claim`). Кожна зміна пишеться в журнал. Рекламу й аналітику вмикайте в застосунку
 * лише коли `isAllowed` true (для дитячих застосунків це вимога COPPA/GDPR-K).
 */
export class ConsentService {
  private readonly now: () => Date;
  private readonly byId: Map<string, ConsentCategory>;

  constructor(
    private readonly store: ConsentStore,
    private readonly o: ConsentServiceOptions,
  ) {
    this.now = o.now ?? (() => new Date());
    this.byId = new Map(o.categories.map((c) => [c.id, c]));
    if (this.byId.size !== o.categories.length) throw new Error('ConsentService: duplicate category ids');
  }

  async get(subject: string): Promise<ConsentState[]> {
    const saved = new Map((await this.store.get(subject)).map((c) => [c.category, c]));
    return this.o.categories.map((c) => {
      const s = saved.get(c.id);
      return {
        category: c.id,
        granted: c.required ? true : (s?.granted ?? c.defaultGranted ?? false),
        decided: s !== undefined,
        updatedAt: s?.updatedAt ?? null,
        required: c.required === true,
      };
    });
  }

  async isAllowed(subject: string, category: string): Promise<boolean> {
    return (await this.get(subject)).find((c) => c.category === category)?.granted ?? false;
  }

  /** `changes`: `{ analytics: true, marketing: false }`. Невідома категорія й відкликання обов'язкової відхиляються. */
  async set(
    subject: string,
    changes: Record<string, boolean>,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<ConsentState[]> {
    const entries = Object.entries(changes);
    if (entries.length === 0 || entries.length > this.byId.size) throw new BadRequestException('No consent changes');
    const current = new Map((await this.get(subject)).map((c) => [c.category, c]));
    const toSave: { category: string; granted: boolean }[] = [];
    for (const [category, granted] of entries) {
      const def = this.byId.get(category);
      if (!def || typeof granted !== 'boolean') throw new BadRequestException(`Unknown consent category "${category}"`);
      if (def.required && !granted) throw new BadRequestException(`Category "${category}" is required`);
      const now = current.get(category)!;
      if (now.decided && now.granted === granted) continue; // нічого не змінилось
      if (!now.decided && def.required) continue;
      toSave.push({ category, granted });
    }
    if (toSave.length > 0) await this.store.save(subject, toSave, this.now(), meta);
    return this.get(subject);
  }

  /** Відкликає всі необов'язкові згоди одним кроком («відмовитись від усього»). */
  async withdrawAll(subject: string, meta: { ip?: string; userAgent?: string } = {}): Promise<ConsentState[]> {
    const optional = this.o.categories.filter((c) => !c.required).map((c) => [c.id, false] as const);
    return optional.length ? this.set(subject, Object.fromEntries(optional), meta) : this.get(subject);
  }

  /**
   * Переносить вибір, зроблений до входу, в акаунт: лише ті категорії, щодо яких користувач
   * ще не вирішував. Рішення в акаунті мають пріоритет над рішенням на пристрої.
   */
  async claim(deviceSubject: string, userSubject: string, meta: { ip?: string; userAgent?: string } = {}): Promise<ConsentState[]> {
    const [device, user] = await Promise.all([this.store.get(deviceSubject), this.store.get(userSubject)]);
    const decided = new Set(user.map((c) => c.category));
    const carry = device.filter((c) => !decided.has(c.category) && this.byId.has(c.category));
    if (carry.length > 0) {
      await this.store.save(userSubject, carry.map((c) => ({ category: c.category, granted: c.granted })), this.now(), meta);
    }
    return this.get(userSubject);
  }

  history(subject: string, limit = 200): Promise<ConsentLogEntry[]> {
    return this.store.history(subject, limit);
  }

  erase(subject: string): Promise<void> {
    return this.store.erase(subject);
  }
}
