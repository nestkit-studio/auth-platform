import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import { AcceptanceMeta, ConsentRecord, LegalAdminStore, LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { ConsentChoice, ConsentLogEntry, ConsentStore } from '../ports/consent-store';
import { LockState, LoginThrottleStore, SocialProvider, SocialTokenStore } from '../ports/auth-ports';
import { TwoFactorRecord, TwoFactorStore } from '../ports/two-factor-store';
import { ReminderClaim, ReminderStore } from '../ports/reminder-store';
import { InvitationRecord, InvitationScope, InvitationStatus, InvitationStore, UpsertInvitation } from '../ports/invitation-store';
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { SessionRecord, SessionStore } from '../ports/session-store';
import { TokenRecord, TokenStore } from '../ports/token-store';
import {
  ConsentChoiceRowShape,
  ConsentLogRowShape,
  ENTITY,
  InvitationRowShape,
  ReminderRowShape,
  RecoveryCodeRowShape,
  TwoFactorRowShape,
  LegalConsentRowShape,
  LegalDocumentRowShape,
  LoginEventRowShape,
  SessionRowShape,
  SocialTokenRowShape,
  ThrottleRowShape,
  TokenRowShape,
} from './entities';
import type { AuthPlatformStores } from '../http/create-auth-platform';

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

  async delete(subject: string, purpose: string): Promise<boolean> {
    const res = await this.ds.getRepository<TokenRowShape>(TokenRow).delete({ subject, purpose });
    return res.affected === undefined || res.affected === null ? true : res.affected > 0;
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

  async deleteAllForUser(userId: string): Promise<void> {
    await this.ds.createQueryBuilder().delete().from(SessionRow).where('userId = :userId', { userId }).execute();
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

  async deleteForUser(userId: string, email: string): Promise<void> {
    await this.ds
      .createQueryBuilder()
      .delete()
      .from(LoginEventRow)
      .where('userId = :userId OR email = :email', { userId, email })
      .execute();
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

const toInvitation = (r: InvitationRowShape): InvitationRecord => ({ ...r, status: r.status as InvitationStatus });

@Injectable()
export class TypeOrmInvitationStore implements InvitationStore {
  constructor(private readonly ds: DataSource) {}

  private get repo() {
    return this.ds.getRepository<InvitationRowShape>(ENTITY.invitation);
  }

  async upsertPending(d: UpsertInvitation): Promise<InvitationRecord> {
    const where = { scopeType: d.scopeType, scopeId: d.scopeId, email: d.email, status: 'pending' };
    const refresh = async () => {
      const pending = await this.repo.findOneBy(where);
      if (!pending) return null;
      await this.repo.update({ id: pending.id, status: 'pending' }, { role: d.role, expiresAt: d.expiresAt, invitedById: d.invitedById });
      return toInvitation({ ...pending, role: d.role, expiresAt: d.expiresAt, invitedById: d.invitedById });
    };
    const existing = await refresh();
    if (existing) return existing;
    try {
      const row: InvitationRowShape = {
        id: randomUUID(),
        ...d,
        status: 'pending',
        acceptedById: null,
        lastEmailedAt: null,
        createdAt: new Date(),
        respondedAt: null,
      };
      await this.repo.insert(row as never);
      return toInvitation(row);
    } catch (e) {
      // Два одночасні запрошення на ту саму адресу: виграв інший, оновлюємо його рядок.
      const again = await refresh();
      if (again) return again;
      throw e;
    }
  }

  async findById(id: string) {
    const r = await this.repo.findOneBy({ id });
    return r ? toInvitation(r) : null;
  }

  async listByScope(scope: InvitationScope) {
    const rows = await this.repo.find({ where: { scopeType: scope.type, scopeId: scope.id }, order: { createdAt: 'DESC' } });
    return rows.map(toInvitation);
  }

  async listPendingForEmail(email: string, now: Date) {
    const rows = await this.repo.find({ where: { email, status: 'pending', expiresAt: MoreThan(now) }, order: { createdAt: 'DESC' } });
    return rows.map(toInvitation);
  }

  async countSentSince(invitedById: string, since: Date) {
    return this.repo.countBy([
      { invitedById, createdAt: MoreThan(since) },
      { invitedById, lastEmailedAt: MoreThan(since) },
    ]);
  }

  async claimEmail(id: string, since: Date, now: Date) {
    const row = await this.repo.findOneBy({ id });
    if (!row) return false;
    // Спершу беремо власний рядок однією умовною зміною: одночасні виклики не пройдуть обидва.
    const claimed = await this.repo
      .createQueryBuilder()
      .update()
      .set({ lastEmailedAt: now })
      .where('id = :id', { id })
      .andWhere('(lastEmailedAt IS NULL OR lastEmailedAt <= :since)', { since })
      .execute();
    if (claimed.affected !== 1) return false;
    // Старі рядки тієї ж адреси в тому ж об'єкті (скасовані й створені заново) теж рахуються.
    const others = await this.repo.count({
      where: { scopeType: row.scopeType, scopeId: row.scopeId, email: row.email, lastEmailedAt: MoreThan(since) },
    });
    if (others > 1) {
      await this.repo.update({ id }, { lastEmailedAt: row.lastEmailedAt });
      return false;
    }
    return true;
  }

  async releaseEmail(id: string) {
    await this.repo.update({ id }, { lastEmailedAt: null });
  }

  async respond(id: string, status: 'accepted' | 'declined' | 'cancelled', userId: string | null, now: Date) {
    const res = await this.repo.update({ id, status: 'pending' }, { status, respondedAt: now, ...(status === 'accepted' ? { acceptedById: userId } : {}) });
    return res.affected === 1;
  }

  async reopen(id: string) {
    await this.repo.update({ id, status: 'accepted' }, { status: 'pending', acceptedById: null, respondedAt: null });
  }

  async eraseUser(userId: string, email: string) {
    await this.repo.delete({ email });
    await this.repo.delete({ invitedById: userId });
  }
}

@Injectable()
export class TypeOrmReminderStore implements ReminderStore {
  constructor(private readonly ds: DataSource) {}

  private get repo() {
    return this.ds.getRepository<ReminderRowShape>(ENTITY.reminder);
  }

  async claim(userId: string, kind: string, now: Date, maxSends: number, minGapMs: number): Promise<ReminderClaim | null> {
    const row = await this.repo.findOneBy({ userId, kind });
    if (!row) {
      try {
        await this.repo.insert({ userId, kind, count: 1, lastSentAt: now } as never);
        return { count: 1, previousSentAt: null };
      } catch {
        return null; // одночасний запуск уже вставив рядок
      }
    }
    if (row.count >= maxSends || now.getTime() - row.lastSentAt.getTime() < minGapMs) return null;
    // Умова в самому UPDATE: з двох одночасних запусків пройде один.
    const res = await this.repo.update({ userId, kind, count: row.count }, { count: row.count + 1, lastSentAt: now });
    return res.affected === 1 ? { count: row.count + 1, previousSentAt: row.lastSentAt } : null;
  }

  async release(userId: string, kind: string, claim: ReminderClaim): Promise<void> {
    if (claim.count <= 1 || !claim.previousSentAt) await this.repo.delete({ userId, kind, count: claim.count });
    else await this.repo.update({ userId, kind, count: claim.count }, { count: claim.count - 1, lastSentAt: claim.previousSentAt });
  }

  async list(userId: string) {
    const rows = await this.repo.findBy({ userId });
    return rows.map(({ kind, count, lastSentAt }) => ({ kind, count, lastSentAt }));
  }

  async eraseUser(userId: string): Promise<void> {
    await this.repo.delete({ userId });
  }
}

@Injectable()
export class TypeOrmTwoFactorStore implements TwoFactorStore {
  constructor(private readonly ds: DataSource) {}

  private get records() {
    return this.ds.getRepository<TwoFactorRowShape>(ENTITY.twoFactor);
  }
  private get codes() {
    return this.ds.getRepository<RecoveryCodeRowShape>(ENTITY.recoveryCode);
  }

  async get(userId: string): Promise<TwoFactorRecord | null> {
    return (await this.records.findOneBy({ userId })) ?? null;
  }

  async save(r: TwoFactorRecord): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m.getRepository<RecoveryCodeRowShape>(ENTITY.recoveryCode).delete({ userId: r.userId });
      await m.getRepository<TwoFactorRowShape>(ENTITY.twoFactor).delete({ userId: r.userId });
      await m.getRepository<TwoFactorRowShape>(ENTITY.twoFactor).insert({ ...r } as never);
    });
  }

  async activate(userId: string, at: Date, step: number): Promise<boolean> {
    const res = await this.records.update({ userId, enabledAt: IsNull() }, { enabledAt: at, lastStep: step });
    return res.affected === 1;
  }

  async claimStep(userId: string, step: number): Promise<boolean> {
    // Умова в самому UPDATE: з двох одночасних запитів із тим самим кодом виграє один.
    const res = await this.records
      .createQueryBuilder()
      .update()
      .set({ lastStep: step })
      .where('userId = :userId', { userId })
      .andWhere('(lastStep IS NULL OR lastStep < :step)', { step })
      .execute();
    return res.affected === 1;
  }

  async saveRecovery(userId: string, hashes: string[]): Promise<void> {
    await this.ds.transaction(async (m) => {
      const repo = m.getRepository<RecoveryCodeRowShape>(ENTITY.recoveryCode);
      await repo.delete({ userId });
      if (hashes.length) await repo.insert(hashes.map((hash) => ({ userId, hash })) as never);
    });
  }

  async consumeRecovery(userId: string, hash: string): Promise<boolean> {
    const res = await this.codes.delete({ userId, hash });
    return (res.affected ?? 0) > 0;
  }

  countRecovery(userId: string): Promise<number> {
    return this.codes.countBy({ userId });
  }

  async delete(userId: string): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m.getRepository<RecoveryCodeRowShape>(ENTITY.recoveryCode).delete({ userId });
      await m.getRepository<TwoFactorRowShape>(ENTITY.twoFactor).delete({ userId });
    });
  }
}

/**
 * Every store over one `DataSource`, ready for `createAuthPlatform({ stores, ... })`. Building a store touches no table: only the features
 * you configure read or write theirs.
 */
export function typeOrmStores(ds: DataSource): AuthPlatformStores {
  return {
    tokens: new TypeOrmTokenStore(ds),
    throttle: new TypeOrmLoginThrottleStore(ds),
    sessions: new TypeOrmSessionStore(ds),
    audit: new TypeOrmLoginAuditStore(ds),
    legal: new TypeOrmLegalStore(ds),
    consents: new TypeOrmConsentStore(ds),
    invitations: new TypeOrmInvitationStore(ds),
    twoFactor: new TypeOrmTwoFactorStore(ds),
    socialTokens: new TypeOrmSocialTokenStore(ds),
  };
}
