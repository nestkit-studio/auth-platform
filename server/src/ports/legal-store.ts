export interface LegalSection {
  heading?: string;
  paragraphs: string[];
}

export interface LegalDocumentRecord {
  type: string;
  language: string;
  version: number;
  title: string;
  sections: LegalSection[];
  /** Дата редакції YYYY-MM-DD, що показується користувачам. */
  effectiveDate: string;
  isPublished: boolean;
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
