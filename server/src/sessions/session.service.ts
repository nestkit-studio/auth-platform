import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { assertSecret } from '../secrets';
import { SessionRecord, SessionStore, SessionSummary } from '../ports/session-store';
import { RequestContext } from '../ports/login-audit-store';

export type SessionFailure = 'invalid' | 'expired' | 'revoked' | 'reuse_detected' | 'rotated_recently';

/** Без HTTP: усі причини мапляться на 401, `reuse_detected` варто ще й логувати. */
export class SessionError extends Error {
  constructor(readonly reason: SessionFailure) {
    super(`Session error: ${reason}`);
  }
}

export interface SessionServiceOptions {
  /** Секрет для HMAC-хешу refresh-токенів. */
  pepper: string;
  refreshTtlMs?: number;
  /**
   * How long a sign-in may live in total, however often it is refreshed. A refresh token alone would keep a stolen session alive
   * for ever once it is rotated. Default 180 days; the person signs in again after that.
   */
  maxSessionAgeMs?: number;
  /**
   * Якщо старий токен використано щойно (подвійний запит із клієнта), це не крадіжка:
   * віддаємо `rotated_recently` і не скидаємо родину.
   */
  reuseGraceMs?: number;
  now?: () => Date;
  onReuseDetected?: (info: { userId: string; familyId: string }) => void;
}

export interface Rotated {
  userId: string;
  familyId: string;
  refreshToken: string;
}

/**
 * Refresh-токени з ротацією та виявленням повторного використання, плюс
 * список сесій (пристроїв) і вихід з окремої чи з усіх.
 * Сама видача access-токена (JWT) лишається в проєкті.
 */
export class SessionService {
  private readonly ttl: number;
  private readonly maxAge: number;
  private readonly grace: number;
  private readonly now: () => Date;

  constructor(
    private readonly store: SessionStore,
    private readonly options: SessionServiceOptions,
  ) {
    assertSecret('SessionService: pepper', options.pepper);
    this.ttl = options.refreshTtlMs ?? 30 * 24 * 60 * 60_000;
    this.grace = options.reuseGraceMs ?? 5_000;
    this.maxAge = options.maxSessionAgeMs ?? 180 * 24 * 60 * 60_000;
    this.now = options.now ?? (() => new Date());
  }

  async start(userId: string, ctx: RequestContext = {}): Promise<Rotated> {
    return this.create(userId, randomUUID(), ctx);
  }

  async rotate(refreshToken: string, ctx: RequestContext = {}): Promise<Rotated> {
    const now = this.now();
    const rec = await this.store.findByHash(this.hash(refreshToken));
    if (!rec) throw new SessionError('invalid');
    if (rec.revokedAt) throw new SessionError('revoked');
    if (rec.expiresAt <= now) throw new SessionError('expired');
    if (now.getTime() - rec.createdAt.getTime() > this.maxAge) {
      await this.store.revokeFamily(rec.familyId, now);
      throw new SessionError('expired');
    }

    if (rec.usedAt) {
      if (now.getTime() - rec.usedAt.getTime() <= this.grace) throw new SessionError('rotated_recently');
      await this.store.revokeFamily(rec.familyId, now);
      this.options.onReuseDetected?.({ userId: rec.userId, familyId: rec.familyId });
      throw new SessionError('reuse_detected');
    }
    if (!(await this.store.claim(rec.id, now))) throw new SessionError('rotated_recently');

    return this.create(rec.userId, rec.familyId, {
      ip: ctx.ip ?? rec.ip ?? undefined,
      userAgent: ctx.userAgent ?? rec.userAgent ?? undefined,
      deviceId: ctx.deviceId ?? rec.deviceId ?? undefined,
      deviceName: ctx.deviceName ?? rec.deviceName ?? undefined,
    }, rec.createdAt);
  }

  async list(userId: string, currentFamilyId?: string): Promise<SessionSummary[]> {
    const rows = await this.store.listActive(userId, this.now());
    return rows
      .map((r) => ({
        familyId: r.familyId,
        deviceName: r.deviceName,
        ip: r.ip,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt,
        current: r.familyId === currentFamilyId,
      }))
      .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime());
  }

  /** Вихід з одного пристрою. Повертає false, якщо такої сесії в користувача нема. */
  revoke(userId: string, familyId: string): Promise<boolean> {
    return this.store.revokeFamilyForUser(userId, familyId, this.now());
  }

  /** Для перевірки access-токена: сесію могли скасувати, поки токен ще не прострочений. */
  isActive(familyId: string): Promise<boolean> {
    return this.store.isFamilyActive(familyId, this.now());
  }

  revokeOthers(userId: string, keepFamilyId: string): Promise<void> {
    return this.store.revokeAllForUser(userId, this.now(), keepFamilyId);
  }

  /** Стирає записи сесій користувача остаточно (видалення акаунта): одного скасування замало, бо рядки з IP й пристроєм лишаються. */
  async purgeUser(userId: string): Promise<void> {
    await this.store.deleteAllForUser?.(userId);
  }

  revokeAll(userId: string): Promise<void> {
    return this.store.revokeAllForUser(userId, this.now());
  }

  private async create(
    userId: string,
    familyId: string,
    ctx: RequestContext,
    familyCreatedAt?: Date,
  ): Promise<Rotated> {
    const now = this.now();
    const refreshToken = randomBytes(32).toString('hex');
    const record: SessionRecord = {
      id: randomUUID(),
      familyId,
      userId,
      tokenHash: this.hash(refreshToken),
      expiresAt: new Date(now.getTime() + this.ttl),
      usedAt: null,
      revokedAt: null,
      createdAt: familyCreatedAt ?? now,
      lastUsedAt: now,
      deviceId: ctx.deviceId ?? null,
      deviceName: ctx.deviceName ?? null,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
    };
    await this.store.insert(record);
    return { userId, familyId, refreshToken };
  }

  private hash(value: string): string {
    return createHmac('sha256', this.options.pepper).update(value).digest('hex');
  }
}
