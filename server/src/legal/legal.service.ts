import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AcceptanceMeta, ConsentRecord, LegalDocumentRecord, LegalStore } from '../ports/legal-store';

export interface LegalServiceOptions {
  /** Типи, які користувач зобов'язаний прийняти, наприклад ['terms', 'privacy']. */
  requiredTypes: string[];
  /** Мова-запасний варіант. За замовчуванням en (див. CLAUDE.md проєктів). */
  fallbackLanguage?: string;
}

export interface LegalSummary {
  type: string;
  version: number;
  effectiveDate: string;
}

export interface LegalStatus {
  needsReaccept: boolean;
  pending: LegalSummary[];
}

export class LegalService {
  private readonly fallback: string;

  constructor(
    private readonly store: LegalStore,
    private readonly options: LegalServiceOptions,
  ) {
    this.fallback = options.fallbackLanguage ?? 'en';
  }

  /** Остання версія кожного типу, без прив'язки до мови. */
  async listPublished(): Promise<LegalSummary[]> {
    const latest = new Map<string, LegalSummary>();
    for (const d of await this.store.listPublished()) {
      const cur = latest.get(d.type);
      if (!cur || d.version > cur.version) {
        latest.set(d.type, { type: d.type, version: d.version, effectiveDate: d.effectiveDate });
      }
    }
    return [...latest.values()].sort((a, b) => a.type.localeCompare(b.type));
  }

  async getPublished(type: string, language: string): Promise<LegalDocumentRecord> {
    const doc =
      (await this.store.findLatestPublished(type, language)) ??
      (language === this.fallback ? null : await this.store.findLatestPublished(type, this.fallback));
    if (!doc) throw new NotFoundException(`Legal document "${type}" not found`);
    return doc;
  }

  /** Історія згод для експорту даних. Порожньо, якщо сторі її не веде. */
  async consentHistory(userId: string): Promise<ConsentRecord[]> {
    return (await this.store.listConsents?.(userId)) ?? [];
  }

  async getStatus(userId: string): Promise<LegalStatus> {
    const [published, accepted] = await Promise.all([
      this.listPublished(),
      this.store.getAcceptedVersions(userId),
    ]);
    const pending = published.filter(
      (d) => this.options.requiredTypes.includes(d.type) && (accepted[d.type] ?? 0) < d.version,
    );
    return { needsReaccept: pending.length > 0, pending };
  }

  /** Обов'язкові типи, яких нема серед `versions` на поточній версії (для реєстрації). */
  async missingRequired(versions: Record<string, number> | undefined): Promise<string[]> {
    const current = new Map((await this.listPublished()).map((d) => [d.type, d.version]));
    return this.options.requiredTypes.filter(
      (t) => current.has(t) && versions?.[t] !== current.get(t),
    );
  }

  /**
   * Приймає вказані версії. Версія має збігатися з поточною опублікованою,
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
}
