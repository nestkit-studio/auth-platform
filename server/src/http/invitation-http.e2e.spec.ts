import 'reflect-metadata';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { InvitationService } from '../invitations/invitation.service';
import { InvitationHandler } from '../ports/invitation-store';
import { SessionService } from '../sessions/session.service';
import { fakeHasher, MemoryInvitationStore, MemoryMail, MemorySessionStore, MemoryThrottleStore, MemoryTokenStore, MemoryUserStore } from '../testing/memory';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { AuthHttpModule } from './auth-http.module';
import { JwtSessionIssuer } from './jwt-session-issuer';

describe('invitations over HTTP', () => {
  let app: INestApplication;
  let mail: MemoryMail;
  let auth: AuthService;
  const members = new Map<string, string>();

  beforeEach(async () => {
    members.clear();
    mail = new MemoryMail();
    const users = new MemoryUserStore();
    const jwt = new JwtSessionIssuer(new SessionService(new MemorySessionStore(), { pepper: 'test-pepper-0123456789' }), { secret: 'z'.repeat(40) });
    auth = new AuthService(
      { users, hasher: fakeHasher, sessions: jwt, mail, throttle: new MemoryThrottleStore(), tokens: new OneTimeTokenService(new MemoryTokenStore(), { pepper: 'test-pepper-0123456789' }) },
      { verification: 'code' },
    );
    const handler: InvitationHandler = {
      scopeName: async () => 'Home',
      canInvite: async (u) => members.get(u) === 'owner',
      canManage: async (u) => members.get(u) === 'owner',
      isMember: async () => false,
      inviterStillAllowed: async (i) => members.get(i.invitedById!) === 'owner',
      join: async (i, u) => void members.set(u, i.role),
    };
    const invitations = new InvitationService(new MemoryInvitationStore(), users, { handlers: { home: handler }, mail });
    @Module({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: JwtSessionIssuer, useValue: jwt },
        { provide: InvitationService, useValue: invitations },
      ],
      exports: [AuthService, JwtSessionIssuer, InvitationService],
    })
    class Wiring {}
    const mod = await Test.createTestingModule({ imports: [AuthHttpModule.forRoot({ imports: [Wiring], invitations: true, errorMessages: true })] }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterEach(() => app.close());

  const http = () => request(app.getHttpServer());
  const signUp = async (email: string) => {
    await auth.register({ email, password: 'password1' });
    const s = await auth.verifyEmailWithCode(email, mail.sent.filter((m) => m.to === email).at(-1)!.params.code!);
    const me = await http().get('/me').set('Authorization', `Bearer ${s.accessToken}`);
    return { token: s.accessToken, id: me.body.id as string };
  };
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('needs a sign-in on every route', async () => {
    await http().get('/me/invitations').expect(401);
    await http().post('/invitations').send({}).expect(401);
  });

  it('invite, list, accept: the whole path', async () => {
    const owner = await signUp('owner@example.com');
    members.set(owner.id, 'owner');
    const guest = await signUp('guest@example.com');

    const created = await http().post('/invitations').set(bearer(owner.token))
      .send({ scopeType: 'home', scopeId: 'h1', email: 'Guest@Example.com', role: 'member' }).expect(201);
    expect(created.body).toMatchObject({ email: 'guest@example.com', status: 'pending', emailSent: true });
    expect(typeof created.body.expiresAt).toBe('string');

    const listed = await http().get('/invitations').query({ scopeType: 'home', scopeId: 'h1' }).set(bearer(owner.token)).expect(200);
    expect(listed.body).toHaveLength(1);

    const mine = await http().get('/me/invitations').set(bearer(guest.token)).expect(200);
    expect(mine.body.map((i: { id: string }) => i.id)).toEqual([created.body.id]);

    await http().post(`/me/invitations/${created.body.id}/accept`).set(bearer(guest.token)).expect(200);
    expect(members.get(guest.id)).toBe('member');
    const again = await http().post(`/me/invitations/${created.body.id}/accept`).set(bearer(guest.token)).expect(409);
    expect(again.body).toMatchObject({ reason: 'invitation_closed', message: 'The invitation is no longer valid.' });
  });

  it('maps refusals to the documented statuses and hides other people\'s invitations', async () => {
    const owner = await signUp('owner@example.com');
    members.set(owner.id, 'owner');
    const stranger = await signUp('stranger@example.com');
    const body = { scopeType: 'home', scopeId: 'h1', email: 'x@example.com', role: 'member' };

    expect((await http().post('/invitations').set(bearer(stranger.token)).send(body).expect(403)).body.reason).toBe('invitation_forbidden');
    expect((await http().post('/invitations').set(bearer(owner.token)).send({ ...body, scopeType: 'team' }).expect(400)).body.reason).toBe('unknown_scope');
    expect((await http().post('/invitations').set(bearer(owner.token)).send({ ...body, email: 'nope' }).expect(400)).body.reason).toBe('validation');
    expect((await http().post('/invitations').set(bearer(owner.token)).send({ ...body, extra: 1 }).expect(400)).body.reason).toBe('validation');

    const inv = await http().post('/invitations').set(bearer(owner.token)).send(body).expect(201);
    await http().delete(`/invitations/${inv.body.id}`).set(bearer(stranger.token)).expect(404);
    await http().post(`/me/invitations/${inv.body.id}/decline`).set(bearer(stranger.token)).expect(404);
    await http().delete('/invitations/..%2Fx').set(bearer(owner.token)).expect(404);
    await http().delete(`/invitations/${inv.body.id}`).set(bearer(owner.token)).expect(204);
  });
});
