import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AcceptanceMeta, ConsentRecord, LegalDocumentRecord, LegalStore } from '../ports/legal-store';

export interface LegalServiceOptions {
  /** Типи, які користувач зобов'язаний прийняти, наприклад ['terms', 'privacy']. */
  requiredTypes: string[];
  /** Мова-запасний варіант. За замовчуванням en (див. CLAUDE.md проєктів). */
  fallbackLanguage?: string;
  /** Для тестів і детермінованого годинника. */
  now?: () => Date;
}

export interface LegalSummary {
  type: string;
  version: number;
  effectiveDate: string;
}

export interface PendingLegal extends LegalSummary {
  /** Що змінилось у цій версії (з адмінки). */
  changeSummary: string | null;
  /** Останній день, коли можна відкласти прийняття (YYYY-MM-DD). null: строку нема. */
  requiredBy: string | null;
  /** Строк минув: застосунок має заблокувати роботу до прийняття. */
  blocking: boolean;
}

export interface LegalStatus {
  needsReaccept: boolean;
  /** Є хоча б один документ, який блокує роботу. */
  blocking: boolean;
  pending: PendingLegal[];
}

const DAY = 24 * 60 * 60_000;
const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (isoDay: string, n: number) => day(new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * DAY));

/**
 * Читання документів, статус «що прийняти знову» і прийняття. Версія діє з `effectiveDate`: раніше її
 * не видно й не просять приймати. Несуттєва зміна (`material: false`) не вимагає прийняття взагалі,
 * а суттєва дає `graceDays` днів на відкладення, після чого `blocking` стає true.
 */
export class LegalService {
  private readonly fallback: string;
  private readonly now: () => Date;

  constructor(
    private readonly store: LegalStore,
    private readonly options: LegalServiceOptions,
  ) {
    this.fallback = options.fallbackLanguage ?? 'en';
    this.now = options.now ?? (() => new Date());
  }

  /** Остання чинна версія кожного типу, без прив'язки до мови. */
  async listPublished(): Promise<LegalSummary[]> {
    const latest = new Map<string, LegalSummary>();
    for (const d of await this.inForce()) {
      const cur = latest.get(d.type);
      if (!cur || d.version > cur.version) {
        latest.set(d.type, { type: d.type, version: d.version, effectiveDate: d.effectiveDate });
      }
    }
    return [...latest.values()].sort((a, b) => a.type.localeCompare(b.type));
  }

  /** Чинна версія мовою користувача, інакше запасною; `isFallback` каже, що перекладу нема. */
  async getPublished(type: string, language: string): Promise<LegalDocumentRecord & { isFallback: boolean }> {
    const docs = (await this.inForce()).filter((d) => d.type === type);
    const best = (lang: string) =>
      docs.filter((d) => d.language === lang).sort((a, b) => b.version - a.version)[0];
    const doc = best(language) ?? (language === this.fallback ? undefined : best(this.fallback));
    if (!doc) throw new NotFoundException(`Legal document "${type}" not found`);
    return { ...doc, isFallback: doc.language !== language };
  }

  /** Історія згод для експорту даних. Порожньо, якщо сторі її не веде. */
  async consentHistory(userId: string): Promise<ConsentRecord[]> {
    return (await this.store.listConsents?.(userId)) ?? [];
  }

  async getStatus(userId: string): Promise<LegalStatus> {
    const [docs, accepted] = await Promise.all([this.inForce(), this.store.getAcceptedVersions(userId)]);
    const today = day(this.now());
    const pending: PendingLegal[] = [];

    for (const type of this.options.requiredTypes) {
      const own = docs.filter((d) => d.type === type);
      if (own.length === 0) continue;
      const latest = Math.max(...own.map((d) => d.version));
      const seen = accepted[type] ?? 0;
      if (seen >= latest) continue;

      // Нове прийняття потрібне, лише якщо серед пропущених версій є суттєва.
      const missed = own.filter((d) => d.version > seen);
      const material = missed.filter((d) => d.material !== false).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
      if (seen > 0 && material.length === 0) continue;

      const oldest = material[0] ?? missed.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))[0];
      const top = own.filter((d) => d.version === latest).sort((a, b) => (a.language === this.fallback ? -1 : 0) - (b.language === this.fallback ? -1 : 0))[0];
      const grace = seen === 0 ? 0 : (oldest.graceDays ?? 0); // новий користувач приймає одразу
      const requiredBy = grace > 0 ? addDays(oldest.effectiveDate, grace) : null;
      pending.push({
        type,
        version: latest,
        effectiveDate: top.effectiveDate,
        changeSummary: top.changeSummary ?? null,
        requiredBy,
        blocking: requiredBy === null || today > requiredBy,
      });
    }
    return {
      needsReaccept: pending.length > 0,
      blocking: pending.some((p) => p.blocking),
      pending: pending.sort((a, b) => a.type.localeCompare(b.type)),
    };
  }

  /** Обов'язкові типи, яких нема серед `versions` на чинній версії (для реєстрації). */
  async missingRequired(versions: Record<string, number> | undefined): Promise<string[]> {
    const current = new Map((await this.listPublished()).map((d) => [d.type, d.version]));
    return this.options.requiredTypes.filter(
      (t) => current.has(t) && versions?.[t] !== current.get(t),
    );
  }

  /**
   * Приймає вказані версії. Версія має збігатися з поточною чинною,
   * інакше користувач прийняв би текст, якого вже нема в силі.
   */
  async accept(
    userId: string,
    versions: Record<string, number>,
    meta: AcceptanceMeta = {},
  ): Promise<void> {
    const entries = Object.entries(versions);
    if (entries.length === 0) throw new BadRequestException('No versions to accept');
    const current = new Map((await this.listPublished()).map((d) => [d.type, d.version]));
    for (const [type, version] of entries) {
      const latest = current.get(type);
      if (latest === undefined) throw new BadRequestException(`Unknown legal type "${type}"`);
      if (version !== latest) {
        throw new BadRequestException(`Version ${version} of "${type}" is not current (${latest})`);
      }
    }
    await this.store.saveAcceptance(userId, versions, meta);
  }

  private async inForce(): Promise<LegalDocumentRecord[]> {
    const today = day(this.now());
    return (await this.store.listPublished()).filter((d) => d.isPublished && d.effectiveDate <= today);
  }
}
