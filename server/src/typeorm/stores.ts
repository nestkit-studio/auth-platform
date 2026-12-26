import { Injectable } from '@nestjs/common';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import { AcceptanceMeta, LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { LockState, LoginThrottleStore } from '../ports/auth-ports';
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { SessionRecord, SessionStore } from '../ports/session-store';
import { TokenRecord, TokenStore } from '../ports/token-store';
import {
  LegalConsentRow,
  LegalDocumentRow,
  LoginEventRow,
  SessionRow,
  ThrottleRow,
  TokenRow,
} from './entities';

@Injectable()
export class TypeOrmTokenStore implements TokenStore {
  constructor(private readonly ds: DataSource) {}

  async put(r: TokenRecord): Promise<void> {
    await this.ds.transaction(async (m) => {
      await m.delete(TokenRow, { subject: r.subject, purpose: r.purpose });
      await m.insert(TokenRow, r);
    });
  }

  find(subject: string, purpose: string): Promise<TokenRecord | null> {
    return this.ds.getRepository(TokenRow).findOneBy({ subject, purpose });
  }

  findByHash(purpose: string, tokenHash: string): Promise<TokenRecord | null> {
    return this.ds.getRepository(TokenRow).findOneBy({ purpose, tokenHash });
  }

  async incrementAttempts(subject: string, purpose: string): Promise<void> {
    await this.ds.getRepository(TokenRow).increment({ subject, purpose }, 'attempts', 1);
  }

  async delete(subject: string, purpose: string): Promise<void> {
    await this.ds.getRepository(TokenRow).delete({ subject, purpose });
  }
}

@Injectable()
export class TypeOrmLoginThrottleStore implements LoginThrottleStore {
  constructor(private readonly ds: DataSource) {}

  async get(key: string): Promise<LockState> {
    const row = await this.ds.getRepository(ThrottleRow).findOneBy({ key });
    return { failures: row?.failures ?? 0, lockedUntil: row?.lockedUntil ?? null };
  }

  async recordFailure(key: string, max: number, lockMs: number, now: Date): Promise<LockState> {
    const repo = this.ds.getRepository(ThrottleRow);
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
    await this.ds.getRepository(ThrottleRow).delete({ key });
  }
}

@Injectable()
export class TypeOrmSessionStore implements SessionStore {
  constructor(private readonly ds: DataSource) {}

  async insert(record: SessionRecord): Promise<void> {
    await this.ds.getRepository(SessionRow).insert(record);
  }

  findByHash(tokenHash: string): Promise<SessionRecord | null> {
    return this.ds.getRepository(SessionRow).findOneBy({ tokenHash });
  }

  async claim(id: string, at: Date): Promise<boolean> {
    const res = await this.ds.getRepository(SessionRow).update({ id, usedAt: IsNull() }, { usedAt: at });
    return res.affected === 1;
  }

  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.ds.getRepository(SessionRow).update({ familyId, revokedAt: IsNull() }, { revokedAt: at });
  }

  async revokeFamilyForUser(userId: string, familyId: string, at: Date): Promise<boolean> {
    const res = await this.ds
      .getRepository(SessionRow)
      .update({ userId, familyId, revokedAt: IsNull() }, { revokedAt: at });
    return (res.affected ?? 0) > 0;
  }

  async revokeAllForUser(userId: string, at: Date, exceptFamilyId?: string): Promise<void> {
    const qb = this.ds
      .createQueryBuilder()
      .update(SessionRow)
      .set({ revokedAt: at })
      .where('userId = :userId AND revokedAt IS NULL', { userId });
    if (exceptFamilyId) qb.andWhere('familyId != :exceptFamilyId', { exceptFamilyId });
    await qb.execute();
  }

  async isFamilyActive(familyId: string, now: Date): Promise<boolean> {
    return this.ds
      .getRepository(SessionRow)
      .existsBy({ familyId, revokedAt: IsNull(), expiresAt: MoreThan(now) });
  }

  async listActive(userId: string, now: Date): Promise<SessionRecord[]> {
    const rows = await this.ds.getRepository(SessionRow).find({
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
    await this.ds.getRepository(LoginEventRow).insert(event);
  }

  async hasAnySuccess(userId: string): Promise<boolean> {
    return this.ds.getRepository(LoginEventRow).existsBy({ userId, success: true });
  }

  async hasSeenDevice(userId: string, deviceId: string): Promise<boolean> {
    return this.ds.getRepository(LoginEventRow).existsBy({ userId, deviceId, success: true });
  }

  async recent(userId: string, limit: number): Promise<LoginEvent[]> {
    const rows = await this.ds
      .getRepository(LoginEventRow)
      .find({ where: { userId }, order: { at: 'DESC' }, take: limit });
    return rows.map(({ id: _id, method, ...rest }) => ({ ...rest, method: method as LoginEvent['method'] }));
  }
}

@Injectable()
export class TypeOrmLegalStore implements LegalStore {
  constructor(private readonly ds: DataSource) {}

  async listPublished(): Promise<LegalDocumentRecord[]> {
    const rows = await this.ds.getRepository(LegalDocumentRow).findBy({ isPublished: true });
    return rows.map(toRecord);
  }

  async findLatestPublished(type: string, language: string): Promise<LegalDocumentRecord | null> {
    const row = await this.ds
      .getRepository(LegalDocumentRow)
      .findOne({ where: { type, language, isPublished: true }, order: { version: 'DESC' } });
    return row ? toRecord(row) : null;
  }

  async getAcceptedVersions(userId: string): Promise<Record<string, number>> {
    const rows = await this.ds.getRepository(LegalConsentRow).findBy({ userId });
    const out: Record<string, number> = {};
    for (const r of rows) out[r.type] = Math.max(out[r.type] ?? 0, r.version);
    return out;
  }

  async saveAcceptance(
    userId: string,
    versions: Record<string, number>,
    meta: AcceptanceMeta,
  ): Promise<void> {
    const acceptedAt = new Date();
    await this.ds.getRepository(LegalConsentRow).insert(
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

function toRecord(r: {
  type: string;
  language: string;
  version: number;
  title: string;
  sections: string;
  effectiveDate: string;
  isPublished: boolean;
}): LegalDocumentRecord {
  return { ...r, sections: JSON.parse(r.sections) };
}
