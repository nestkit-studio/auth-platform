import { Injectable } from '@nestjs/common';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import { AcceptanceMeta, ConsentRecord, LegalAdminStore, LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { ConsentChoice, ConsentLogEntry, ConsentStore } from '../ports/consent-store';
import { LockState, LoginThrottleStore, SocialProvider, SocialTokenStore } from '../ports/auth-ports';
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { SessionRecord, SessionStore } from '../ports/session-store';
import { TokenRecord, TokenStore } from '../ports/token-store';
import {
  ConsentChoiceRowShape,
  ConsentLogRowShape,
  ENTITY,
  LegalConsentRowShape,
  LegalDocumentRowShape,
  LoginEventRowShape,
  SessionRowShape,
  SocialTokenRowShape,
  ThrottleRowShape,
  TokenRowShape,
} from './entities';

const TokenRow = ENTITY.token;
const ThrottleRow = ENTITY.throttle;
const SessionRow = ENTITY.session;
const LoginEventRow = ENTITY.loginEvent;
const LegalDocumentRow = ENTITY.legalDocument;
const LegalConsentRow = ENTITY.legalConsent;

@Injectable()
export class TypeOrmTokenStore implements TokenStore {
  constructor(private readonly ds: DataSource) {}

  async put(r: TokenRecord): Promise<void> {
    // Один запит замість delete + insert: два паралельні запити не б'ються об первинний ключ.
    await this.ds.getRepository<TokenRowShape>(TokenRow).upsert(r, ['subject', 'purpose']);
  }

  find(subject: string, purpose: string): Promise<TokenRecord | null> {
    return this.ds.getRepository<TokenRowShape>(TokenRow).findOneBy({ subject, purpose });
  }

  findByHash(purpose: string, tokenHash: string): Promise<TokenRecord | null> {
    return this.ds.getRepository<TokenRowShape>(TokenRow).findOneBy({ purpose, tokenHash });
  }

  async incrementAttempts(subject: string, purpose: string): Promise<void> {
    await this.ds.getRepository<TokenRowShape>(TokenRow).increment({ subject, purpose }, 'attempts', 1);
  }

  async delete(subject: string, purpose: string): Promise<void> {
    await this.ds.getRepository<TokenRowShape>(TokenRow).delete({ subject, purpose });
  }
}

@Injectable()
export class TypeOrmLoginThrottleStore implements LoginThrottleStore {
  constructor(private readonly ds: DataSource) {}

  async get(key: string): Promise<LockState> {
    const row = await this.ds.getRepository<ThrottleRowShape>(ThrottleRow).findOneBy({ key });
    return { failures: row?.failures ?? 0, lockedUntil: row?.lockedUntil ?? null };
  }

  async recordFailure(key: string, max: number, lockMs: number, now: Date): Promise<LockState> {
    const repo = this.ds.getRepository<ThrottleRowShape>(ThrottleRow);
    const row = await repo.findOneBy({ key });
    if (!row) {
      await repo.insert({ key, failures: 0, lockedUntil: null }).catch(() => undefined); // гонка двох запитів
    } else if (row.lockedUntil && row.lockedUntil <= now) {
      await repo.update({ key }, { failures: 0, lockedUntil: null }); // блокування минуло
    }
    await repo.increment({ key }, 'failures', 1);
    const next = await repo.findOneByOrFail({ key });
    if (next.failures >= max) {
      const lockedUntil = new Date(now.getTime() + lockMs);
      await repo.update({ key }, { lockedUntil });
      return { failures: next.failures, lockedUntil };
    }
    return { failures: next.failures, lockedUntil: next.lockedUntil };
  }

  async reset(key: string): Promise<void> {
    await this.ds.getRepository<ThrottleRowShape>(ThrottleRow).delete({ key });
  }
}

@Injectable()
export class TypeOrmSessionStore implements SessionStore {
  constructor(private readonly ds: DataSource) {}

  async insert(record: SessionRecord): Promise<void> {
    await this.ds.getRepository<SessionRowShape>(SessionRow).insert(record);
  }

  findByHash(tokenHash: string): Promise<SessionRecord | null> {
    return this.ds.getRepository<SessionRowShape>(SessionRow).findOneBy({ tokenHash });
  }

  async claim(id: string, at: Date): Promise<boolean> {
    const res = await this.ds.getRepository<SessionRowShape>(SessionRow).update({ id, usedAt: IsNull() }, { usedAt: at });
    return res.affected === 1;
  }

  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.ds.getRepository<SessionRowShape>(SessionRow).update({ familyId, revokedAt: IsNull() }, { revokedAt: at });
  }

  async revokeFamilyForUser(userId: string, familyId: string, at: Date): Promise<boolean> {
    const res = await this.ds
      .getRepository<SessionRowShape>(SessionRow)
      .update({ userId, familyId, revokedAt: IsNull() }, { revokedAt: at });
    return (res.affected ?? 0) > 0;
  }

  async revokeAllForUser(userId: string, at: Date, exceptFamilyId?: string): Promise<void> {
    const qb = this.ds
      .createQueryBuilder()
      .update(SessionRow)
      .set({ revokedAt: at } as never)
      .where('userId = :userId AND revokedAt IS NULL', { userId });
    if (exceptFamilyId) qb.andWhere('familyId != :exceptFamilyId', { exceptFamilyId });
    await qb.execute();
  }

  async isFamilyActive(familyId: string, now: Date): Promise<boolean> {
    return this.ds
      .getRepository<SessionRowShape>(SessionRow)
      .existsBy({ familyId, revokedAt: IsNull(), expiresAt: MoreThan(now) });
  }

  async listActive(userId: string, now: Date): Promise<SessionRecord[]> {
    const rows = await this.ds.getRepository<SessionRowShape>(SessionRow).find({
      where: { userId, revokedAt: IsNull(), expiresAt: MoreThan(now) },
      order: { lastUsedAt: 'DESC' },
    });
    const latest = new Map<string, SessionRecord>();
    for (const r of rows) if (!latest.has(r.familyId)) latest.set(r.familyId, r);
    return [...latest.values()];
  }
}

@Injectable()
export class TypeOrmLoginAuditStore implements LoginAuditStore {
  constructor(private readonly ds: DataSource) {}

  async record(event: LoginEvent): Promise<void> {
    await this.ds.getRepository<LoginEventRowShape>(LoginEventRow).insert(event);
  }

  async hasAnySuccess(userId: string): Promise<boolean> {
    return this.ds.getRepository<LoginEventRowShape>(LoginEventRow).existsBy({ userId, success: true });
  }

  async hasSeenDevice(userId: string, deviceId: string): Promise<boolean> {
    return this.ds.getRepository<LoginEventRowShape>(LoginEventRow).existsBy({ userId, deviceId, success: true });
  }

  async recent(userId: string, limit: number): Promise<LoginEvent[]> {
    const rows = await this.ds
      .getRepository<LoginEventRowShape>(LoginEventRow)
      .find({ where: { userId }, order: { at: 'DESC' }, take: limit });
    return rows.map(({ id: _id, method, ...rest }) => ({ ...rest, method: method as LoginEvent['method'] }));
  }
}

@Injectable()
export class TypeOrmLegalStore implements LegalStore, LegalAdminStore {
  constructor(private readonly ds: DataSource) {}

  async listPublished(): Promise<LegalDocumentRecord[]> {
    const rows = await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).findBy({ isPublished: true });
    return rows.map(toRecord);
  }

  async findLatestPublished(type: string, language: string): Promise<LegalDocumentRecord | null> {
    const row = await this.ds
      .getRepository<LegalDocumentRowShape>(LegalDocumentRow)
      .findOne({ where: { type, language, isPublished: true }, order: { version: 'DESC' } });
    return row ? toRecord(row) : null;
  }

  async getAcceptedVersions(userId: string): Promise<Record<string, number>> {
    const rows = await this.ds.getRepository<LegalConsentRowShape>(LegalConsentRow).findBy({ userId });
    const out: Record<string, number> = {};
    for (const r of rows) out[r.type] = Math.max(out[r.type] ?? 0, r.version);
    return out;
  }

  // --- LegalAdminStore ---

  async listAll(): Promise<LegalDocumentRecord[]> {
    return (await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).find()).map(toRecord);
  }

  async find(type: string, language: string, version: number): Promise<LegalDocumentRecord | null> {
    const row = await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).findOneBy({ type, language, version });
    return row ? toRecord(row) : null;
  }

  async insert(doc: LegalDocumentRecord): Promise<void> {
    await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).insert(toRow(doc) as never);
  }

  async update(
    type: string,
    language: string,
    version: number,
    patch: Partial<Omit<LegalDocumentRecord, 'type' | 'language' | 'version'>>,
  ): Promise<void> {
    await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).update({ type, language, version }, toRow(patch) as never);
  }

  async delete(type: string, language: string, version: number): Promise<void> {
    await this.ds.getRepository<LegalDocumentRowShape>(LegalDocumentRow).delete({ type, language, version });
  }

  async listConsents(userId: string): Promise<ConsentRecord[]> {
    const rows = await this.ds
      .getRepository<LegalConsentRowShape>(LegalConsentRow)
      .find({ where: { userId }, order: { acceptedAt: 'ASC' } });
    return rows.map(({ type, version, acceptedAt, ip, userAgent }) => ({ type, version, acceptedAt, ip, userAgent }));
  }

  async saveAcceptance(
    userId: string,
    versions: Record<string, number>,
    meta: AcceptanceMeta,
  ): Promise<void> {
    const acceptedAt = new Date();
    await this.ds.getRepository<LegalConsentRowShape>(LegalConsentRow).insert(
      Object.entries(versions).map(([type, version]) => ({
        userId,
        type,
        version,
        acceptedAt,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      })),
    );
  }
}

function toRecord(r: LegalDocumentRowShape): LegalDocumentRecord {
  return { ...r, sections: JSON.parse(r.sections) };
}

function toRow(d: Partial<LegalDocumentRecord>): Partial<LegalDocumentRowShape> {
  const { sections, ...rest } = d;
  return { ...rest, ...(sections ? { sections: JSON.stringify(sections) } : {}) } as Partial<LegalDocumentRowShape>;
}

/** Сховище refresh-токенів провайдерів. Загортайте в `EncryptingSocialTokenStore`: сюди має потрапляти лише шифротекст. */
@Injectable()
export class TypeOrmSocialTokenStore implements SocialTokenStore {
  constructor(private readonly ds: DataSource) {}

  async save(userId: string, provider: SocialProvider, value: string): Promise<void> {
    await this.ds
      .getRepository<SocialTokenRowShape>(ENTITY.socialToken)
      .upsert({ userId, provider, value }, ['userId', 'provider']);
  }

  async get(userId: string, provider: SocialProvider): Promise<string | null> {
    const row = await this.ds
      .getRepository<SocialTokenRowShape>(ENTITY.socialToken)
      .findOneBy({ userId, provider });
    return row?.value ?? null;
  }

  async delete(userId: string, provider: SocialProvider): Promise<void> {
    await this.ds.getRepository<SocialTokenRowShape>(ENTITY.socialToken).delete({ userId, provider });
  }
}

@Injectable()
export class TypeOrmConsentStore implements ConsentStore {
  constructor(private readonly ds: DataSource) {}

  async get(subject: string): Promise<ConsentChoice[]> {
    const rows = await this.ds.getRepository<ConsentChoiceRowShape>(ENTITY.consentChoice).findBy({ subject });
    return rows.map(({ category, granted, updatedAt }) => ({ category, granted, updatedAt }));
  }

  async save(
    subject: string,
    changes: { category: string; granted: boolean }[],
    at: Date,
    meta: { ip?: string; userAgent?: string },
  ): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m
        .getRepository<ConsentChoiceRowShape>(ENTITY.consentChoice)
        .upsert(changes.map((c) => ({ subject, category: c.category, granted: c.granted, updatedAt: at })) as never, ['subject', 'category']);
      await m.getRepository<ConsentLogRowShape>(ENTITY.consentLog).insert(
        changes.map((c) => ({ subject, category: c.category, granted: c.granted, at, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null })) as never,
      );
    });
  }

  async history(subject: string, limit: number): Promise<ConsentLogEntry[]> {
    const rows = await this.ds
      .getRepository<ConsentLogRowShape>(ENTITY.consentLog)
      .find({ where: { subject }, order: { id: 'DESC' }, take: limit });
    return rows.map(({ category, granted, at, ip, userAgent }) => ({ category, granted, at, ip, userAgent }));
  }

  async erase(subject: string): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m.getRepository<ConsentChoiceRowShape>(ENTITY.consentChoice).delete({ subject });
      await m.getRepository<ConsentLogRowShape>(ENTITY.consentLog).delete({ subject });
    });
  }
}
