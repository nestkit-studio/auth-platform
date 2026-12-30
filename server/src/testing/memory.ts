import {
  AuthUser,
  CreateUserData,
  LockState,
  LoginThrottleStore,
  PasswordHasher,
  SocialProvider,
  UserStore,
} from '../ports/auth-ports';
import { ConsentChoice, ConsentLogEntry, ConsentStore } from '../ports/consent-store';
import { TwoFactorRecord, TwoFactorStore } from '../ports/two-factor-store';
import { BotCheck } from '../ports/bot-check';
import { InvitationRecord, InvitationScope, InvitationStore, UpsertInvitation } from '../ports/invitation-store';
import { ReminderClaim, ReminderStore } from '../ports/reminder-store';
import { LoginAuditStore, LoginEvent } from '../ports/login-audit-store';
import { MailMessage, MailPort } from '../ports/mail-port';
import { SessionRecord, SessionStore } from '../ports/session-store';
import { TokenRecord, TokenStore } from '../ports/token-store';

/** In-memory реалізації портів для тестів проєктів. Не для продакшену: нічого не зберігається між запусками. */

export class MemoryUserStore implements UserStore {
  users = new Map<string, AuthUser>();
  identities = new Map<string, string>();
  private n = 0;

  async findByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email) ?? null;
  }
  async findById(id: string) {
    return this.users.get(id) ?? null;
  }
  async findByIdentity(provider: SocialProvider, id: string) {
    const uid = this.identities.get(`${provider}:${id}`);
    return uid ? (this.users.get(uid) ?? null) : null;
  }
  async create(d: CreateUserData) {
    const u: AuthUser = {
      id: `u${++this.n}`,
      email: d.email,
      passwordHash: d.passwordHash,
      emailVerifiedAt: d.emailVerified ? new Date() : null,
      locale: d.locale,
      deletionDueAt: null,
    };
    this.users.set(u.id, u);
    return u;
  }
  async markEmailVerified(id: string) {
    const u = this.users.get(id)!;
    u.emailVerifiedAt ??= new Date();
  }
  async setLocale(id: string, locale: string) {
    this.users.get(id)!.locale = locale;
  }
  async updateEmail(id: string, email: string) {
    const u = this.users.get(id)!;
    u.email = email;
    u.emailVerifiedAt ??= new Date();
  }
  async setPasswordHash(id: string, h: string | null) {
    this.users.get(id)!.passwordHash = h;
  }
  async linkIdentity(id: string, p: SocialProvider, pid: string) {
    this.identities.set(`${p}:${pid}`, id);
  }
  async scheduleDeletion(id: string, dueAt: Date) {
    const u = this.users.get(id)!;
    u.deletionDueAt ??= dueAt;
  }
  async cancelDeletion(id: string) {
    this.users.get(id)!.deletionDueAt = null;
  }
  async findDueForDeletion(now: Date, limit: number) {
    return [...this.users.values()].filter((u) => u.deletionDueAt && u.deletionDueAt <= now).slice(0, limit);
  }
  async unlinkIdentity(id: string, provider: SocialProvider) {
    for (const [k, uid] of this.identities) if (uid === id && k.startsWith(`${provider}:`)) this.identities.delete(k);
  }
  async listIdentities(id: string) {
    return [...this.identities.entries()]
      .filter(([, uid]) => uid === id)
      .map(([k]) => ({ provider: k.split(':')[0] as SocialProvider }));
  }
  async delete(id: string) {
    this.users.delete(id);
    for (const [k, uid] of this.identities) if (uid === id) this.identities.delete(k);
  }
}

export class MemoryTokenStore implements TokenStore {
  rows = new Map<string, TokenRecord>();
  private k = (s: string, p: string) => `${p}:${s}`;
  async put(r: TokenRecord) {
    this.rows.set(this.k(r.subject, r.purpose), { ...r });
  }
  async find(s: string, p: string) {
    return this.rows.get(this.k(s, p)) ?? null;
  }
  async findByHash(p: string, h: string) {
    return [...this.rows.values()].find((r) => r.purpose === p && r.tokenHash === h) ?? null;
  }
  async incrementAttempts(s: string, p: string) {
    const r = this.rows.get(this.k(s, p));
    if (r) r.attempts++;
  }
  async delete(s: string, p: string) {
    return this.rows.delete(this.k(s, p));
  }
}

export class MemoryThrottleStore implements LoginThrottleStore {
  m = new Map<string, LockState>();
  async get(k: string) {
    return this.m.get(k) ?? { failures: 0, lockedUntil: null };
  }
  async recordFailure(k: string, max: number, lockMs: number, now: Date) {
    const cur = await this.get(k);
    const failures = cur.failures + 1;
    const next = { failures, lockedUntil: failures >= max ? new Date(now.getTime() + lockMs) : null };
    this.m.set(k, next);
    return next;
  }
  async reset(k: string) {
    this.m.delete(k);
  }
}

export class MemorySessionStore implements SessionStore {
  rows: SessionRecord[] = [];
  async insert(r: SessionRecord) {
    this.rows.push({ ...r });
  }
  async findByHash(h: string) {
    return this.rows.find((r) => r.tokenHash === h) ?? null;
  }
  async claim(id: string, at: Date) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.usedAt) return false;
    r.usedAt = at;
    return true;
  }
  async revokeFamily(f: string, at: Date) {
    this.rows.filter((r) => r.familyId === f).forEach((r) => (r.revokedAt ??= at));
  }
  async revokeFamilyForUser(u: string, f: string, at: Date) {
    const mine = this.rows.filter((r) => r.userId === u && r.familyId === f && !r.revokedAt);
    mine.forEach((r) => (r.revokedAt = at));
    return mine.length > 0;
  }
  async deleteAllForUser(u: string) {
    this.rows = this.rows.filter((r) => r.userId !== u);
  }
  async revokeAllForUser(u: string, at: Date, except?: string) {
    this.rows.filter((r) => r.userId === u && r.familyId !== except).forEach((r) => (r.revokedAt ??= at));
  }
  async isFamilyActive(f: string, now: Date) {
    return this.rows.some((r) => r.familyId === f && !r.revokedAt && r.expiresAt > now);
  }
  async listActive(u: string, now: Date) {
    const latest = new Map<string, SessionRecord>();
    for (const r of this.rows) {
      if (r.userId !== u || r.revokedAt || r.expiresAt <= now) continue;
      const cur = latest.get(r.familyId);
      if (!cur || r.lastUsedAt >= cur.lastUsedAt) latest.set(r.familyId, r);
    }
    return [...latest.values()];
  }
}

export class MemoryAuditStore implements LoginAuditStore {
  events: LoginEvent[] = [];
  async record(e: LoginEvent) {
    this.events.push(e);
  }
  async hasAnySuccess(u: string) {
    return this.events.some((e) => e.userId === u && e.success);
  }
  async hasSeenDevice(u: string, d: string) {
    return this.events.some((e) => e.userId === u && e.success && e.deviceId === d);
  }
  async recent(u: string, limit: number) {
    return this.events.filter((e) => e.userId === u).slice(-limit).reverse();
  }
  async deleteForUser(u: string, email: string) {
    this.events = this.events.filter((e) => e.userId !== u && e.email !== email);
  }
}

export class MemoryMail implements MailPort {
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
}

/** Швидкий і НЕбезпечний хешер для тестів. У продакшені: BcryptHasher / Argon2Hasher. */
export const fakeHasher: PasswordHasher = {
  hash: async (p) => {
    refuseInProduction();
    return `h(${p})`;
  },
  verify: async (p, h) => {
    refuseInProduction();
    return h === `h(${p})`;
  },
};

/** The fake hasher stores passwords in the clear, in effect. A deployment that picked it up by mistake must not start taking sign-ups. */
function refuseInProduction(): void {
  if (process.env.NODE_ENV === 'production') throw new Error('fakeHasher is for tests only and refuses to run with NODE_ENV=production');
}

export class MemoryConsentStore implements ConsentStore {
  choices = new Map<string, Map<string, ConsentChoice>>();
  log = new Map<string, ConsentLogEntry[]>();
  async get(subject: string) {
    return [...(this.choices.get(subject)?.values() ?? [])];
  }
  async save(subject: string, changes: { category: string; granted: boolean }[], at: Date, meta: { ip?: string; userAgent?: string }) {
    const m = this.choices.get(subject) ?? new Map<string, ConsentChoice>();
    this.choices.set(subject, m);
    const log = this.log.get(subject) ?? [];
    this.log.set(subject, log);
    for (const c of changes) {
      m.set(c.category, { category: c.category, granted: c.granted, updatedAt: at });
      log.push({ category: c.category, granted: c.granted, at, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null });
    }
  }
  async history(subject: string, limit: number) {
    return (this.log.get(subject) ?? []).slice(-limit).reverse();
  }
  async erase(subject: string) {
    this.choices.delete(subject);
    this.log.delete(subject);
  }
}

export class MemoryInvitationStore implements InvitationStore {
  rows = new Map<string, InvitationRecord>();
  private n = 0;
  private readonly now: () => Date;
  constructor(now: () => Date = () => new Date()) {
    this.now = now;
  }

  async upsertPending(d: UpsertInvitation) {
    const existing = [...this.rows.values()].find(
      (r) => r.status === 'pending' && r.scopeType === d.scopeType && r.scopeId === d.scopeId && r.email === d.email,
    );
    if (existing) {
      Object.assign(existing, { role: d.role, expiresAt: d.expiresAt, invitedById: d.invitedById });
      return { ...existing };
    }
    const row: InvitationRecord = {
      id: `i${++this.n}`,
      ...d,
      status: 'pending',
      acceptedById: null,
      lastEmailedAt: null,
      createdAt: this.now(),
      respondedAt: null,
    };
    this.rows.set(row.id, row);
    return { ...row };
  }
  async findById(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async listByScope(s: InvitationScope) {
    return [...this.rows.values()].filter((r) => r.scopeType === s.type && r.scopeId === s.id).map((r) => ({ ...r }));
  }
  async listPendingForEmail(email: string, now: Date) {
    return [...this.rows.values()].filter((r) => r.email === email && r.status === 'pending' && r.expiresAt > now).map((r) => ({ ...r }));
  }
  async countSentSince(invitedById: string, since: Date) {
    return [...this.rows.values()].filter(
      (r) => r.invitedById === invitedById && (r.createdAt > since || (r.lastEmailedAt !== null && r.lastEmailedAt > since)),
    ).length;
  }
  async claimEmail(id: string, since: Date, now: Date) {
    const row = this.rows.get(id)!;
    const recent = [...this.rows.values()].some(
      (r) => r.scopeType === row.scopeType && r.scopeId === row.scopeId && r.email === row.email && r.lastEmailedAt !== null && r.lastEmailedAt > since,
    );
    if (recent) return false;
    row.lastEmailedAt = now;
    return true;
  }
  async releaseEmail(id: string) {
    const row = this.rows.get(id);
    if (row) row.lastEmailedAt = null;
  }
  async respond(id: string, status: 'accepted' | 'declined' | 'cancelled', userId: string | null, now: Date) {
    const row = this.rows.get(id);
    if (!row || row.status !== 'pending') return false;
    row.status = status;
    row.respondedAt = now;
    if (status === 'accepted') row.acceptedById = userId;
    return true;
  }
  async reopen(id: string) {
    const row = this.rows.get(id);
    if (row?.status === 'accepted') Object.assign(row, { status: 'pending', acceptedById: null, respondedAt: null });
  }
  async eraseUser(userId: string, email: string) {
    for (const [id, r] of this.rows) if (r.email === email || r.invitedById === userId) this.rows.delete(id);
  }
}

export class MemoryReminderStore implements ReminderStore {
  rows = new Map<string, { count: number; lastSentAt: Date }>();
  private key = (u: string, k: string) => `${u}|${k}`;
  async claim(userId: string, kind: string, now: Date, maxSends: number, minGapMs: number) {
    const row = this.rows.get(this.key(userId, kind));
    if (row && (row.count >= maxSends || now.getTime() - row.lastSentAt.getTime() < minGapMs)) return null;
    const previous = row?.lastSentAt ?? null;
    this.rows.set(this.key(userId, kind), { count: (row?.count ?? 0) + 1, lastSentAt: now });
    return { count: (row?.count ?? 0) + 1, previousSentAt: previous };
  }
  async release(userId: string, kind: string, claim: ReminderClaim) {
    const k = this.key(userId, kind);
    if (claim.count <= 1) this.rows.delete(k);
    else this.rows.set(k, { count: claim.count - 1, lastSentAt: claim.previousSentAt! });
  }
  async list(userId: string) {
    return [...this.rows].filter(([k]) => k.startsWith(`${userId}|`)).map(([k, v]) => ({ kind: k.split('|')[1], count: v.count, lastSentAt: v.lastSentAt }));
  }
  async eraseUser(userId: string) {
    for (const k of [...this.rows.keys()]) if (k.startsWith(`${userId}|`)) this.rows.delete(k);
  }
}

/** Пропускає токен `human` і відхиляє решту. Для тестів. */
export class MemoryBotCheck implements BotCheck {
  calls: { action: string; token: string | undefined }[] = [];
  async verify(i: { token: string | undefined; action: string }) {
    this.calls.push({ action: i.action, token: i.token });
    return i.token === 'human';
  }
}

export class MemoryTwoFactorStore implements TwoFactorStore {
  records = new Map<string, TwoFactorRecord>();
  recovery = new Map<string, Set<string>>();
  async get(userId: string) {
    const r = this.records.get(userId);
    return r ? { ...r } : null;
  }
  async save(r: TwoFactorRecord) {
    this.records.set(r.userId, { ...r });
    this.recovery.delete(r.userId);
  }
  async activate(userId: string, at: Date, step: number) {
    const r = this.records.get(userId);
    if (!r || r.enabledAt) return false;
    r.enabledAt = at;
    r.lastStep = step;
    return true;
  }
  async claimStep(userId: string, step: number) {
    const r = this.records.get(userId);
    if (!r || (r.lastStep !== null && r.lastStep >= step)) return false;
    r.lastStep = step;
    return true;
  }
  async saveRecovery(userId: string, hashes: string[]) {
    this.recovery.set(userId, new Set(hashes));
  }
  async consumeRecovery(userId: string, hash: string) {
    return this.recovery.get(userId)?.delete(hash) ?? false;
  }
  async countRecovery(userId: string) {
    return this.recovery.get(userId)?.size ?? 0;
  }
  async delete(userId: string) {
    this.records.delete(userId);
    this.recovery.delete(userId);
  }
}
