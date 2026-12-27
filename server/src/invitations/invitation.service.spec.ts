import { InvitationHandler, InvitationRecord, InvitationScope } from '../ports/invitation-store';
import { MemoryInvitationStore, MemoryMail, MemoryUserStore } from '../testing/memory';
import { InvitationError, InvitationService } from './invitation.service';

const home: InvitationScope = { type: 'home', id: 'h1' };

class HomeHandler implements InvitationHandler {
  members = new Map<string, string>([['owner', 'owner']]); // userId -> role
  emails = new Set<string>(['member@example.com']);
  exists = true;
  joinFails = false;
  async scopeName() { return this.exists ? 'Our home' : null; }
  async canInvite(actor: string) { return this.members.get(actor) === 'owner'; }
  async canManage(actor: string) { return this.members.get(actor) === 'owner'; }
  async isMember(_: InvitationScope, email: string) { return this.emails.has(email); }
  async inviterStillAllowed(i: InvitationRecord) { return this.members.get(i.invitedById!) === 'owner'; }
  async join(i: InvitationRecord, userId: string) {
    if (this.joinFails) throw new Error('boom');
    this.members.set(userId, i.role);
  }
}

describe('InvitationService', () => {
  let users: MemoryUserStore;
  let store: MemoryInvitationStore;
  let mail: MemoryMail;
  let handler: HomeHandler;
  let now: Date;
  let svc: InvitationService;

  const user = async (email: string, verified = true, id?: string) => {
    const u = await users.create({ email, passwordHash: 'x', emailVerified: verified, locale: 'uk' });
    if (id) { users.users.delete(u.id); u.id = id; users.users.set(id, u); }
    return u;
  };
  const reason = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { return (e as InvitationError).reason ?? e; }
    return 'no error';
  };

  beforeEach(async () => {
    now = new Date('2026-01-01T10:00:00Z');
    users = new MemoryUserStore();
    store = new MemoryInvitationStore(() => now);
    mail = new MemoryMail();
    handler = new HomeHandler();
    svc = new InvitationService(store, users, { handlers: { home: handler }, mail, now: () => now, linkFor: (i) => `https://app.example.com/invite/${i.id}` });
    await user('owner@example.com', true, 'owner');
  });

  const invite = (email = 'new@example.com', role = 'member') => svc.create({ scope: home, email, role }, 'owner');

  it('creates an invitation, normalises the email and mails it in the recipient\'s language', async () => {
    const r = await invite('  New@Example.com ');
    expect(r).toMatchObject({ email: 'new@example.com', status: 'pending', emailSent: true, expired: false });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: 'new@example.com', template: 'invitation', locale: 'uk' });
    expect(mail.sent[0].params).toMatchObject({ inviter: 'owner@example.com', scopeName: 'Our home', role: 'member', link: `https://app.example.com/invite/${r.id}` });
  });

  it('uses the recipient\'s own language when they already have an account', async () => {
    const u = await user('known@example.com');
    u.locale = 'pl';
    await invite('known@example.com');
    expect(mail.sent[0].locale).toBe('pl');
  });

  it('refuses people who may not invite, unverified inviters, unknown scopes and existing members', async () => {
    await user('rando@example.com', true, 'rando');
    expect(await reason(svc.create({ scope: home, email: 'a@example.com', role: 'member' }, 'rando'))).toBe('invitation_forbidden');
    users.users.get('owner')!.emailVerifiedAt = null;
    expect(await reason(invite())).toBe('email_not_verified');
    users.users.get('owner')!.emailVerifiedAt = now;
    expect(await reason(svc.create({ scope: { type: 'team', id: '1' }, email: 'a@example.com', role: 'member' }, 'owner'))).toBe('unknown_scope');
    expect(await reason(invite('member@example.com'))).toBe('already_member');
  });

  it('inviting again updates the same invitation and mails at most once a day', async () => {
    const a = await invite('new@example.com', 'member');
    const b = await invite('new@example.com', 'admin');
    expect(b.id).toBe(a.id);
    expect(b.role).toBe('admin');
    expect(b.emailSent).toBe(false);
    expect(mail.sent).toHaveLength(1);
    now = new Date(now.getTime() + 25 * 3600_000);
    expect((await invite('new@example.com')).emailSent).toBe(true);
  });

  it('limits invitations per day and tells when to retry', async () => {
    svc = new InvitationService(store, users, { handlers: { home: handler }, mail, now: () => now, perDayLimit: 2 });
    await invite('a@example.com');
    await invite('b@example.com');
    try { await invite('c@example.com'); fail('expected'); } catch (e) {
      expect((e as InvitationError).reason).toBe('invitation_limit');
      expect((e as InvitationError).retryAfterSeconds).toBe(86400);
    }
  });

  it('a mail failure keeps the invitation and frees the slot for a retry', async () => {
    mail.send = async () => { throw new Error('smtp down'); };
    const r = await invite();
    expect(r.emailSent).toBe(false);
    expect((await store.findById(r.id))!.lastEmailedAt).toBeNull();
  });

  it('only the addressee sees and answers an invitation; others get "not found"', async () => {
    const inv = await invite('new@example.com');
    const invitee = await user('new@example.com');
    const other = await user('other@example.com');
    expect((await svc.listMine(invitee.id)).map((i) => i.id)).toEqual([inv.id]);
    expect(await svc.listMine(other.id)).toEqual([]);
    expect(await reason(svc.accept(inv.id, other.id))).toBe('invitation_not_found');
    expect(await reason(svc.decline(inv.id, other.id))).toBe('invitation_not_found');
    expect(handler.members.has(other.id)).toBe(false);
  });

  it('accepting joins once; a second try is refused', async () => {
    const inv = await invite();
    const invitee = await user('new@example.com');
    const r = await svc.accept(inv.id, invitee.id);
    expect(r).toMatchObject({ status: 'accepted', acceptedById: invitee.id });
    expect(handler.members.get(invitee.id)).toBe('member');
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('invitation_closed');
  });

  it('two simultaneous accepts join only once', async () => {
    const inv = await invite();
    const invitee = await user('new@example.com');
    let joins = 0;
    handler.join = async () => { joins++; };
    const results = await Promise.allSettled([svc.accept(inv.id, invitee.id), svc.accept(inv.id, invitee.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(joins).toBe(1);
  });

  it('accepting needs a confirmed email, declining does not', async () => {
    const inv = await invite();
    const invitee = await user('new@example.com', false);
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('email_not_verified');
    await svc.decline(inv.id, invitee.id);
    expect((await store.findById(inv.id))!.status).toBe('declined');
  });

  it('an expired invitation cannot be accepted and is not listed as pending', async () => {
    const inv = await invite();
    const invitee = await user('new@example.com');
    now = new Date(now.getTime() + 8 * 86400_000);
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('invitation_expired');
    expect(await svc.listMine(invitee.id)).toEqual([]);
    expect((await svc.listForScope(home, 'owner'))[0].expired).toBe(true);
  });

  it('is void when the inviter lost the right, left, or the scope was deleted', async () => {
    const invitee = await user('new@example.com');
    const inv = await invite();
    handler.members.set('owner', 'member');
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('invitation_closed');
    handler.members.set('owner', 'owner');
    handler.exists = false;
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('invitation_not_found');
    expect(await svc.listMine(invitee.id)).toEqual([]);
  });

  it('a failed join puts the invitation back to pending', async () => {
    const inv = await invite();
    const invitee = await user('new@example.com');
    handler.joinFails = true;
    await expect(svc.accept(inv.id, invitee.id)).rejects.toThrow('boom');
    expect((await store.findById(inv.id))!.status).toBe('pending');
    handler.joinFails = false;
    await svc.accept(inv.id, invitee.id);
    expect(handler.members.get(invitee.id)).toBe('member');
  });

  it('cancel and list are for managers; a stranger cannot even tell the invitation exists', async () => {
    const inv = await invite();
    await user('rando@example.com', true, 'rando');
    expect(await reason(svc.cancel(inv.id, 'rando'))).toBe('invitation_not_found');
    expect(await reason(svc.listForScope(home, 'rando'))).toBe('invitation_forbidden');
    await svc.cancel(inv.id, 'owner');
    expect(await reason(svc.cancel(inv.id, 'owner'))).toBe('invitation_closed');
    const invitee = await user('new@example.com');
    expect(await reason(svc.accept(inv.id, invitee.id))).toBe('invitation_closed');
  });

  it('erasing a user removes invitations to and from them', async () => {
    await invite('new@example.com');
    await svc.eraseUser('owner', 'owner@example.com');
    expect(await store.listByScope(home)).toEqual([]);
  });
});

describe('invitations and an address nobody has proven', () => {
  it('an account that never confirmed its email does not see what was sent to that address', async () => {
    const users = new MemoryUserStore();
    const store = new MemoryInvitationStore();
    const handler = {
      scopeName: async () => 'Our home', canInvite: async () => true, canManage: async () => true, isMember: async () => false,
      inviterStillAllowed: async () => true, join: async () => undefined,
    };
    const svc = new InvitationService(store, users, { handlers: { home: handler } });
    const owner = await users.create({ email: 'owner@example.com', passwordHash: null, emailVerified: true, locale: 'en' });
    await svc.create({ scope: { type: 'home', id: 'h1' }, email: 'victim@example.com', role: 'member' }, owner.id);
    const squatter = await users.create({ email: 'victim@example.com', passwordHash: 'x', emailVerified: false, locale: 'en' });
    expect(await svc.listMine(squatter.id)).toEqual([]);
    await users.markEmailVerified(squatter.id);
    expect((await svc.listMine(squatter.id)).length).toBe(1);
  });
});
