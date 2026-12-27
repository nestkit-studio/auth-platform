import { SessionError, SessionService } from './session.service';
import { SessionRecord, SessionStore } from '../ports/session-store';

class MemSessions implements SessionStore {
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
    this.rows.filter((r) => r.familyId === f).forEach((r) => (r.revokedAt = at));
  }
  async revokeFamilyForUser(u: string, f: string, at: Date) {
    const mine = this.rows.filter((r) => r.userId === u && r.familyId === f && !r.revokedAt);
    mine.forEach((r) => (r.revokedAt = at));
    return mine.length > 0;
  }
  async revokeAllForUser(u: string, at: Date, except?: string) {
    this.rows
      .filter((r) => r.userId === u && r.familyId !== except)
      .forEach((r) => (r.revokedAt ??= at));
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
    return [...latest.values()].filter((r) => !r.usedAt);
  }
}

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as SessionError).reason;
  }
  return 'ok';
};

describe('SessionService', () => {
  let now: Date;
  let store: MemSessions;
  let reused: unknown[];
  let svc: SessionService;
  const tick = (ms: number) => (now = new Date(now.getTime() + ms));

  beforeEach(() => {
    now = new Date('2026-01-01T12:00:00Z');
    store = new MemSessions();
    reused = [];
    svc = new SessionService(store, {
      pepper: 'test-pepper-0123456789',
      refreshTtlMs: 60_000 * 60,
      reuseGraceMs: 5_000,
      now: () => now,
      onReuseDetected: (i) => reused.push(i),
    });
  });

  it('needs a pepper and stores only hashes', async () => {
    expect(() => new SessionService(store, { pepper: '' })).toThrow();
    const { refreshToken } = await svc.start('u1');
    expect(JSON.stringify(store.rows)).not.toContain(refreshToken);
  });

  it('rotates inside the same family and the new token works', async () => {
    const a = await svc.start('u1', { deviceId: 'd1', deviceName: 'Pixel' });
    tick(10_000);
    const b = await svc.rotate(a.refreshToken);
    expect(b.familyId).toBe(a.familyId);
    expect(b.refreshToken).not.toBe(a.refreshToken);
    tick(10_000);
    const c = await svc.rotate(b.refreshToken);
    expect(c.familyId).toBe(a.familyId);
    expect(store.rows[2]).toMatchObject({ deviceName: 'Pixel', createdAt: store.rows[0].createdAt });
  });

  it('reusing an old token revokes the whole family and reports it', async () => {
    const a = await svc.start('u1');
    tick(10_000);
    const b = await svc.rotate(a.refreshToken);
    tick(10_000);
    expect(await fail(svc.rotate(a.refreshToken))).toBe('reuse_detected');
    expect(reused).toEqual([{ userId: 'u1', familyId: a.familyId }]);
    expect(await fail(svc.rotate(b.refreshToken))).toBe('revoked');
  });

  it('a double submit inside the grace window is not treated as theft', async () => {
    const a = await svc.start('u1');
    const b = await svc.rotate(a.refreshToken);
    tick(1_000);
    expect(await fail(svc.rotate(a.refreshToken))).toBe('rotated_recently');
    expect(reused).toHaveLength(0);
    expect(await fail(svc.rotate(b.refreshToken))).toBe('ok');
  });

  it('rejects unknown and expired tokens', async () => {
    expect(await fail(svc.rotate('nope'))).toBe('invalid');
    const a = await svc.start('u1');
    tick(61 * 60_000);
    expect(await fail(svc.rotate(a.refreshToken))).toBe('expired');
  });

  it('lists active sessions, newest first, marking the current one', async () => {
    const a = await svc.start('u1', { deviceName: 'Phone' });
    tick(1_000);
    const b = await svc.start('u1', { deviceName: 'Tablet' });
    await svc.start('u2', { deviceName: 'Other user' });
    const list = await svc.list('u1', a.familyId);
    expect(list.map((s) => s.deviceName)).toEqual(['Tablet', 'Phone']);
    expect(list.find((s) => s.familyId === a.familyId)?.current).toBe(true);
    expect(list.find((s) => s.familyId === b.familyId)?.current).toBe(false);
  });

  it('revokes one session, only the owner can', async () => {
    const a = await svc.start('u1');
    const b = await svc.start('u1');
    expect(await svc.revoke('u2', a.familyId)).toBe(false);
    expect(await svc.revoke('u1', a.familyId)).toBe(true);
    expect(await fail(svc.rotate(a.refreshToken))).toBe('revoked');
    expect(await fail(svc.rotate(b.refreshToken))).toBe('ok');
  });

  it('revokeOthers keeps one family, revokeAll kills everything', async () => {
    const a = await svc.start('u1');
    const b = await svc.start('u1');
    await svc.revokeOthers('u1', a.familyId);
    expect(await fail(svc.rotate(b.refreshToken))).toBe('revoked');
    const c = await svc.start('u1');
    await svc.revokeAll('u1');
    expect(await fail(svc.rotate(c.refreshToken))).toBe('revoked');
    expect(await svc.list('u1')).toEqual([]);
  });
});
