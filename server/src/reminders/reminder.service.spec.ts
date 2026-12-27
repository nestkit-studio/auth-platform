import { AuthService } from '../auth/auth.service';
import { fakeHasher, MemoryMail, MemoryReminderStore, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { SessionService } from '../sessions/session.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { ReminderRule, ReminderService } from './reminder.service';
import { UnverifiedUserSource, verifyEmailRule } from './verify-email-rule';

const HOUR = 3600_000;
const stubSessions = { issue: async () => ({ accessToken: 'a' }), revoke: async () => undefined, revokeAll: async () => undefined } as never;

describe('ReminderService', () => {
  let now: Date;
  let store: MemoryReminderStore;
  const clock = () => now;

  const rule = (kind: string, ids: string[], over: Partial<ReminderRule> = {}): ReminderRule & { sent: string[] } => {
    const sent: string[] = [];
    return { kind, candidates: async () => ids.map((userId) => ({ userId })), deliver: async (c) => void sent.push(c.userId), sent, ...over };
  };

  beforeEach(() => {
    now = new Date('2026-01-10T10:00:00Z');
    store = new MemoryReminderStore();
  });

  it('sends once per user, even when the rule keeps returning them', async () => {
    const r = rule('a', ['u1', 'u2']);
    const svc = new ReminderService(store, [r], { now: clock });
    expect(await svc.run()).toEqual({ considered: 2, sent: 2, skipped: 0, failed: 0 });
    expect(await svc.run()).toEqual({ considered: 2, sent: 0, skipped: 2, failed: 0 });
    expect(r.sent).toEqual(['u1', 'u2']);
  });

  it('repeats up to maxSends and only after the gap', async () => {
    const r = rule('a', ['u1'], { maxSends: 2, minGapMs: 24 * HOUR });
    const svc = new ReminderService(store, [r], { now: clock });
    await svc.run();
    now = new Date(now.getTime() + 2 * HOUR);
    expect((await svc.run()).sent).toBe(0);
    now = new Date(now.getTime() + 24 * HOUR);
    expect((await svc.run()).sent).toBe(1);
    now = new Date(now.getTime() + 48 * HOUR);
    expect((await svc.run()).sent).toBe(0);
    expect(r.sent).toHaveLength(2);
  });

  it('sends one reminder per person per run, the first rule wins, the next one comes next run', async () => {
    const first = rule('first', ['u1']);
    const second = rule('second', ['u1']);
    const svc = new ReminderService(store, [first, second], { now: clock });
    expect((await svc.run()).sent).toBe(1);
    expect(first.sent).toEqual(['u1']);
    expect(second.sent).toEqual([]);
    await svc.run();
    expect(second.sent).toEqual(['u1']);
  });

  it('a failed delivery gives the slot back and reports the error', async () => {
    let fail = true;
    const errors: string[] = [];
    const r = rule('a', ['u1'], { deliver: async () => { if (fail) throw new Error('smtp'); } });
    const svc = new ReminderService(store, [r], { now: clock, onError: (k, u) => errors.push(`${k}:${u}`) });
    expect(await svc.run()).toMatchObject({ sent: 0, failed: 1 });
    expect(errors).toEqual(['a:u1']);
    fail = false;
    expect(await svc.run()).toMatchObject({ sent: 1, failed: 0 });
  });

  it('a failed second send restores the earlier send time, not a fresh slot', async () => {
    let fail = false;
    const r = rule('a', ['u1'], { maxSends: 2, minGapMs: HOUR, deliver: async () => { if (fail) throw new Error('x'); } });
    const svc = new ReminderService(store, [r], { now: clock });
    await svc.run();
    const firstAt = now;
    now = new Date(now.getTime() + 2 * HOUR);
    fail = true;
    await svc.run();
    expect(await svc.history('u1')).toEqual([{ kind: 'a', count: 1, lastSentAt: firstAt }]);
  });

  it('allow() holds back kinds the person did not agree to', async () => {
    const r = rule('promo', ['u1', 'u2']);
    const svc = new ReminderService(store, [r], { now: clock, allow: async (u) => u === 'u2' });
    expect(await svc.run()).toMatchObject({ sent: 1, skipped: 1 });
    expect(r.sent).toEqual(['u2']);
  });

  it('two runs at once do not both send', async () => {
    const r = rule('a', ['u1']);
    const svc = new ReminderService(store, [r], { now: clock });
    await Promise.all([svc.run(), svc.run()]);
    expect(r.sent).toEqual(['u1']);
  });

  it('erases a person\'s history and refuses duplicate rule kinds', async () => {
    const svc = new ReminderService(store, [rule('a', ['u1'])], { now: clock });
    await svc.run();
    await svc.eraseUser('u1');
    expect(await svc.history('u1')).toEqual([]);
    expect(() => new ReminderService(store, [rule('a', []), rule('a', [])])).toThrow('duplicate');
  });
});

describe('verifyEmailRule', () => {
  it('reminds unverified accounts of the right age with a fresh code, and nobody else', async () => {
    const users = new MemoryUserStore();
    const mail = new MemoryMail();
    const auth = new AuthService(
      {
        users, hasher: fakeHasher, mail, throttle: new MemoryThrottleStore(),
        sessions: stubSessions,
        tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }),
      },
      { verification: 'code' },
    );
    const created = new Map<string, Date>();
    const make = async (email: string, verified: boolean, ageH: number, locale = 'uk') => {
      const u = await users.create({ email, passwordHash: 'x', emailVerified: verified, locale });
      created.set(u.id, new Date(Date.now() - ageH * HOUR));
      return u;
    };
    const fresh = await make('fresh@example.com', false, 2);
    const due = await make('due@example.com', false, 30);
    const done = await make('done@example.com', true, 30);
    const old = await make('old@example.com', false, 24 * 20);
    const leaving = await make('leaving@example.com', false, 30);
    leaving.deletionDueAt = new Date(Date.now() + 86_400_000);

    const source: UnverifiedUserSource = {
      findUnverified: async ({ createdAfter, createdBefore }, limit) =>
        [...users.users.values()]
          .filter((u) => !u.emailVerifiedAt && created.get(u.id)! >= createdAfter && created.get(u.id)! <= createdBefore)
          .slice(0, limit)
          .map((u) => ({ userId: u.id })),
    };
    const svc = new ReminderService(new MemoryReminderStore(), [verifyEmailRule({ source, auth })]);

    expect(await svc.run()).toMatchObject({ considered: 2, sent: 1, skipped: 1 }); // due + leaving; fresh, done and old are out of the window
    expect(mail.sent.map((m) => m.to)).toEqual(['due@example.com']);
    expect(mail.sent[0]).toMatchObject({ template: 'verify-reminder', locale: 'uk' });
    expect(mail.sent[0].params.code).toMatch(/^\d{6}$/);
    void [fresh, due, done, old];
  });

  it('skips someone who confirmed between the query and the send', async () => {
    const users = new MemoryUserStore();
    const mail = new MemoryMail();
    const auth = new AuthService(
      { users, hasher: fakeHasher, mail, throttle: new MemoryThrottleStore(), sessions: stubSessions, tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code' },
    );
    const u = await users.create({ email: 'a@example.com', passwordHash: 'x', emailVerified: true, locale: 'en' });
    expect(await auth.sendVerificationReminder(u.id)).toBe(false);
    expect(await auth.sendVerificationReminder('missing')).toBe(false);
    expect(mail.sent).toEqual([]);
  });
});
