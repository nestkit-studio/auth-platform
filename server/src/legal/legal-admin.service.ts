import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { LegalAdminStore, LegalDocumentRecord, LegalSection } from '../ports/legal-store';
import { LegalContentError, validateSections } from './legal-content';

export interface LegalAdminOptions {
  /** Дозволені типи документів, наприклад ['terms', 'privacy']. */
  types: string[];
  /** Мови, у яких ведуться документи. */
  languages: string[];
  /** Після публікації: розішліть листи чи пуші («умови оновлено»). Збій не скасовує публікацію. */
  onPublished?: (doc: LegalDocumentRecord) => void | Promise<void>;
  onHookError?: (error: unknown) => void;
  now?: () => Date;
}

export interface LegalDraftInput {
  type: string;
  language: string;
  title: string;
  sections: unknown;
  /** YYYY-MM-DD. Майбутню дату можна задати наперед: версія набуде чинності сама. */
  effectiveDate: string;
  material?: boolean;
  graceDays?: number;
  changeSummary?: string | null;
}

export type LegalMeta = Omit<LegalDocumentRecord, 'sections'>;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Адмінка документів: чернетка → публікація. Опублікована версія незмінна, зміни йдуть новою.
 * Одна чернетка на пару «тип + мова». Права доступу перевіряє HTTP-шар (`legalAdmin.authorize`).
 */
export class LegalAdminService {
  private readonly now: () => Date;

  constructor(
    private readonly store: LegalAdminStore,
    private readonly o: LegalAdminOptions,
  ) {
    this.now = o.now ?? (() => new Date());
  }

  /** Для кожної пари «тип + мова»: чинна, запланована й чернеткова версії. */
  async overview() {
    const docs = await this.store.listAll();
    const today = this.now().toISOString().slice(0, 10);
    return this.o.types.map((type) => ({
      type,
      languages: this.o.languages.map((language) => {
        const own = docs.filter((d) => d.type === type && d.language === language).sort((a, b) => b.version - a.version);
        const published = own.filter((d) => d.isPublished);
        const current = published.find((d) => d.effectiveDate <= today) ?? null;
        const upcoming = published.find((d) => d.effectiveDate > today) ?? null;
        const draft = own.find((d) => !d.isPublished) ?? null;
        return {
          language,
          current: current && this.meta(current),
          upcoming: upcoming && this.meta(upcoming),
          draft: draft && this.meta(draft),
        };
      }),
    }));
  }

  async versions(type: string, language: string): Promise<LegalMeta[]> {
    this.assertScope(type, language);
    return (await this.store.listAll())
      .filter((d) => d.type === type && d.language === language)
      .sort((a, b) => b.version - a.version)
      .map((d) => this.meta(d));
  }

  async get(type: string, language: string, version: number): Promise<LegalDocumentRecord> {
    return this.mustFind(type, language, version);
  }

  async createDraft(input: LegalDraftInput): Promise<LegalDocumentRecord> {
    this.assertScope(input.type, input.language);
    const clean = this.validate(input);
    const own = (await this.store.listAll()).filter((d) => d.type === input.type && d.language === input.language);
    if (own.some((d) => !d.isPublished)) {
      throw new ConflictException('A draft already exists: edit or delete it first');
    }
    const doc: LegalDocumentRecord = {
      type: input.type,
      language: input.language,
      version: Math.max(0, ...own.map((d) => d.version)) + 1,
      isPublished: false,
      publishedAt: null,
      createdAt: this.now(),
      updatedAt: this.now(),
      ...clean,
    };
    await this.store.insert(doc);
    return doc;
  }

  async updateDraft(type: string, language: string, version: number, input: Omit<LegalDraftInput, 'type' | 'language'>) {
    const doc = await this.mustFind(type, language, version);
    if (doc.isPublished) throw new ConflictException('A published version is immutable: create a new draft');
    const clean = this.validate({ ...input, type, language });
    await this.store.update(type, language, version, { ...clean, updatedAt: this.now() });
    return { ...doc, ...clean };
  }

  async publish(type: string, language: string, version: number): Promise<LegalMeta> {
    const doc = await this.mustFind(type, language, version);
    if (doc.isPublished) throw new ConflictException('This version is already published');
    const at = this.now();
    await this.store.update(type, language, version, { isPublished: true, publishedAt: at, updatedAt: at });
    const published = { ...doc, isPublished: true, publishedAt: at, updatedAt: at };
    try {
      await this.o.onPublished?.(published);
    } catch (e) {
      this.o.onHookError?.(e);
    }
    return this.meta(published);
  }

  async removeDraft(type: string, language: string, version: number): Promise<void> {
    const doc = await this.mustFind(type, language, version);
    if (doc.isPublished) throw new ConflictException('A published version cannot be deleted');
    await this.store.delete(type, language, version);
  }

  private async mustFind(type: string, language: string, version: number) {
    this.assertScope(type, language);
    const doc = Number.isInteger(version) ? await this.store.find(type, language, version) : null;
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  private assertScope(type: string, language: string) {
    if (!this.o.types.includes(type)) throw new NotFoundException('Unknown document type');
    if (!this.o.languages.includes(language)) throw new BadRequestException('Unsupported language');
  }

  private meta(d: LegalDocumentRecord): LegalMeta {
    const { sections: _s, ...rest } = d;
    return rest;
  }

  private validate(input: LegalDraftInput) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) throw new BadRequestException('Title must be 1..200 characters');
    if (typeof input.effectiveDate !== 'string' || !DAY_RE.test(input.effectiveDate) || Number.isNaN(Date.parse(input.effectiveDate))) {
      throw new BadRequestException('effectiveDate must be YYYY-MM-DD');
    }
    const graceDays = input.graceDays ?? 0;
    if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 365) {
      throw new BadRequestException('graceDays must be an integer from 0 to 365');
    }
    const summary = input.changeSummary ?? null;
    if (summary !== null && (typeof summary !== 'string' || summary.length > 2000)) {
      throw new BadRequestException('changeSummary must be at most 2000 characters');
    }
    let sections: LegalSection[];
    try {
      sections = validateSections(input.sections);
    } catch (e) {
      if (e instanceof LegalContentError) throw new BadRequestException(e.message);
      throw e;
    }
    return {
      title,
      sections,
      effectiveDate: input.effectiveDate,
      material: input.material !== false,
      graceDays,
      changeSummary: summary && summary.trim() ? summary.trim() : null,
    };
  }
}
