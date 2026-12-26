export const LEGAL_TONES = ['info', 'warning', 'danger', 'success', 'neutral'] as const;

/** Блоки тексту. Клієнт без підтримки якогось типу бачить його спрощеним (див. `toPlainParagraphs`). */
export type LegalBlock =
  | { type: 'text'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'subheading'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'highlight'; title: string; text: string; tone: (typeof LEGAL_TONES)[number] };

export interface LegalSection {
  heading?: string;
  blocks: LegalBlock[];
}

export interface LegalDocumentRecord {
  type: string;
  language: string;
  version: number;
  title: string;
  sections: LegalSection[];
  /** Дата набуття чинності YYYY-MM-DD: до неї версію користувачі не бачать і не мусять приймати. */
  effectiveDate: string;
  isPublished: boolean;
  /** Суттєва зміна вимагає нового прийняття, несуттєва лише публікується. За замовчуванням суттєва. */
  material?: boolean;
  /** Скільки днів після набуття чинності користувач може відкласти прийняття. 0: одразу. */
  graceDays?: number;
  /** Що змінилось, для екрана повторного прийняття. */
  changeSummary?: string | null;
  publishedAt?: Date | null;
  createdAt?: Date | null;
  updatedAt?: Date | null;
}

/** Керування документами для адмінки. Версії незмінні після публікації. */
export interface LegalAdminStore {
  listAll(): Promise<LegalDocumentRecord[]>;
  find(type: string, language: string, version: number): Promise<LegalDocumentRecord | null>;
  insert(doc: LegalDocumentRecord): Promise<void>;
  update(
    type: string,
    language: string,
    version: number,
    patch: Partial<Omit<LegalDocumentRecord, 'type' | 'language' | 'version'>>,
  ): Promise<void>;
  delete(type: string, language: string, version: number): Promise<void>;
}

export interface AcceptanceMeta {
  ip?: string;
  userAgent?: string;
}

export interface ConsentRecord {
  type: string;
  version: number;
  acceptedAt: Date;
  ip: string | null;
  userAgent: string | null;
}

/** Зберігання legal: кожен проєкт реалізує під свій ORM. */
export interface LegalStore {
  /** Усі опубліковані документи, усі мови й версії. */
  listPublished(): Promise<LegalDocumentRecord[]>;
  /** Остання опублікована версія для типу й мови або null. */
  findLatestPublished(type: string, language: string): Promise<LegalDocumentRecord | null>;
  /** Прийняті користувачем версії за типом, наприклад { terms: 3 }. */
  getAcceptedVersions(userId: string): Promise<Record<string, number>>;
  /** Уся історія згод користувача (для експорту даних). Необов'язково. */
  listConsents?(userId: string): Promise<ConsentRecord[]>;
  /** Дописує журнал згод і оновлює прийняті версії. */
  saveAcceptance(
    userId: string,
    versions: Record<string, number>,
    meta: AcceptanceMeta,
  ): Promise<void>;
}
