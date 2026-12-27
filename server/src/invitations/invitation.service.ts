import { UserStore } from '../ports/auth-ports';
import { InvitationHandler, InvitationRecord, InvitationScope, InvitationStore } from '../ports/invitation-store';
import { MailPort } from '../ports/mail-port';

export type InvitationErrorReason =
  | 'invitation_not_found'
  | 'invitation_forbidden'
  | 'invitation_limit'
  | 'invitation_closed'
  | 'invitation_expired'
  | 'already_member'
  | 'email_not_verified'
  | 'unknown_scope';

export class InvitationError extends Error {
  constructor(
    readonly reason: InvitationErrorReason,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Invitation error: ${reason}`);
  }
}

export interface InvitationServiceOptions {
  /** Обробники за `scope.type`. */
  handlers: Record<string, InvitationHandler>;
  /** Скільки діє запрошення. За замовчуванням 7 днів. */
  ttlMs?: number;
  /** Запрошень (і листів) на добу від одного користувача. За замовчуванням 20: захист від розсилки спаму з вашого домену. */
  perDayLimit?: number;
  /** Не частіше одного листа на адресу в об'єкт за цей час. За замовчуванням доба. */
  emailCooldownMs?: number;
  /** Лист «від вашого імені» невідомій адресі пише лише підтверджений акаунт. За замовчуванням true. */
  requireVerifiedInviter?: boolean;
  /** Прийняти може лише підтверджена адреса, інакше хтось зареєструється з чужою поштою. За замовчуванням true. */
  requireVerifiedInvitee?: boolean;
  /** Посилання в листі на це запрошення (deep link у застосунок чи сторінку). */
  linkFor?: (invitation: InvitationRecord) => string;
  /** Мова листа, якщо в адресата ще немає акаунта й у того, хто запросив, мови немає. */
  defaultLocale?: string;
  /** Для листа. Без нього запрошення створюється, лист не надсилається. */
  mail?: MailPort;
  now?: () => Date;
}

export interface CreateInvitation {
  scope: InvitationScope;
  email: string;
  role: string;
}

export interface InvitationView extends InvitationRecord {
  expired: boolean;
}

const DAY_MS = 86_400_000;

/**
 * Запрошення людини за email в об'єкт проєкту (дім, сім'я, команда). Ядро однакове скрізь:
 * строк, одноразовість, ліміти, захист від спаму, відповідь лише від адресата з підтвердженою поштою.
 * Усе, що залежить від домену, дає `InvitationHandler`.
 */
export class InvitationService {
  private readonly now: () => Date;

  constructor(
    private readonly store: InvitationStore,
    private readonly users: UserStore,
    private readonly o: InvitationServiceOptions,
  ) {
    this.now = o.now ?? (() => new Date());
  }

  private handler(scope: InvitationScope): InvitationHandler {
    return this.handlerFor(scope.type) ?? this.fail('unknown_scope');
  }

  /** Лише власні ключі: `scopeType` іде від клієнта, і `constructor` чи `toString` не мають повертати вбудовану функцію. */
  private handlerFor(type: string): InvitationHandler | undefined {
    return Object.prototype.hasOwnProperty.call(this.o.handlers, type) ? this.o.handlers[type] : undefined;
  }

  private fail(reason: InvitationErrorReason, retryAfterSeconds?: number): never {
    throw new InvitationError(reason, retryAfterSeconds);
  }

  private view(i: InvitationRecord): InvitationView {
    return { ...i, expired: i.status === 'pending' && i.expiresAt <= this.now() };
  }

  async create(input: CreateInvitation, actorId: string): Promise<InvitationView & { emailSent: boolean }> {
    const handler = this.handler(input.scope);
    const email = input.email.trim().toLowerCase();
    const now = this.now();

    if (!(await handler.canInvite(actorId, input.scope, input.role))) this.fail('invitation_forbidden');
    const inviter = await this.users.findById(actorId);
    if (!inviter) this.fail('invitation_forbidden');
    if ((this.o.requireVerifiedInviter ?? true) && !inviter.emailVerifiedAt) this.fail('email_not_verified');

    const limit = this.o.perDayLimit ?? 20;
    if ((await this.store.countSentSince(actorId, new Date(now.getTime() - DAY_MS))) >= limit) {
      this.fail('invitation_limit', Math.ceil(DAY_MS / 1000));
    }
    // Учасників інвайтер і так бачить у списку, тож відповідь нічого не розкриває.
    if (await handler.isMember(input.scope, email)) this.fail('already_member');

    const invitation = await this.store.upsertPending({
      scopeType: input.scope.type,
      scopeId: input.scope.id,
      email,
      role: input.role,
      invitedById: actorId,
      expiresAt: new Date(now.getTime() + (this.o.ttlMs ?? 7 * DAY_MS)),
    });
    const emailSent = await this.sendMail(invitation, handler, inviter.email, inviter.locale);
    return { ...this.view(invitation), emailSent };
  }

  /** Лист додатковий: запрошення вже збережене й видне в застосунку, тому збій пошти не зриває запит. */
  private async sendMail(invitation: InvitationRecord, handler: InvitationHandler, inviterEmail: string, inviterLocale: string) {
    const mail = this.o.mail;
    if (!mail) return false;
    const now = this.now();
    const since = new Date(now.getTime() - (this.o.emailCooldownMs ?? DAY_MS));
    if (!(await this.store.claimEmail(invitation.id, since, now))) return false;
    try {
      const scope = { type: invitation.scopeType, id: invitation.scopeId };
      const recipient = await this.users.findByEmail(invitation.email);
      await mail.send({
        to: invitation.email,
        template: 'invitation',
        locale: recipient?.locale ?? inviterLocale ?? this.o.defaultLocale ?? 'en',
        params: {
          inviter: inviterEmail,
          scopeName: (await handler.scopeName(scope)) ?? undefined,
          role: invitation.role,
          expiresAt: invitation.expiresAt.toISOString(),
          link: this.o.linkFor?.(invitation),
        },
      });
      return true;
    } catch {
      await this.store.releaseEmail(invitation.id);
      return false;
    }
  }

  /** Надіслані запрошення об'єкта: для тих, хто ним керує. */
  async listForScope(scope: InvitationScope, actorId: string): Promise<InvitationView[]> {
    if (!(await this.handler(scope).canManage(actorId, scope))) this.fail('invitation_forbidden');
    return (await this.store.listByScope(scope)).map((i) => this.view(i));
  }

  async cancel(id: string, actorId: string): Promise<void> {
    const invitation = await this.store.findById(id);
    // Чуже запрошення виглядає як неіснуюче.
    if (!invitation) this.fail('invitation_not_found');
    if (!(await this.handler({ type: invitation.scopeType, id: invitation.scopeId }).canManage(actorId, { type: invitation.scopeType, id: invitation.scopeId }))) {
      this.fail('invitation_not_found');
    }
    if (!(await this.store.respond(id, 'cancelled', null, this.now()))) this.fail('invitation_closed');
  }

  /** Запрошення на адресу цього користувача, лише чинні й такі, що ще можна прийняти. */
  async listMine(userId: string): Promise<InvitationView[]> {
    const user = await this.users.findById(userId);
    if (!user) return [];
    // Someone who registered with another person's address but never confirmed it must not see what was sent to that address.
    if ((this.o.requireVerifiedInvitee ?? true) && !user.emailVerifiedAt) return [];
    const result: InvitationView[] = [];
    for (const i of await this.store.listPendingForEmail(user.email, this.now())) {
      if (!i.invitedById) continue;
      const handler = this.handlerFor(i.scopeType);
      if (!handler || (await handler.scopeName({ type: i.scopeType, id: i.scopeId })) === null) continue;
      result.push(this.view(i));
    }
    return result;
  }

  async accept(id: string, userId: string): Promise<InvitationRecord> {
    const { invitation, verified } = await this.own(id, userId);
    // Відхилити можна й без підтвердження пошти, прийняти ні.
    if ((this.o.requireVerifiedInvitee ?? true) && !verified) this.fail('email_not_verified');
    const scope = { type: invitation.scopeType, id: invitation.scopeId };
    const handler = this.handler(scope);
    if ((await handler.scopeName(scope)) === null) this.fail('invitation_not_found');
    // Запрошення діє, поки той, хто його видав, досі може так запрошувати.
    if (!invitation.invitedById || !(await handler.inviterStillAllowed(invitation))) this.fail('invitation_closed');

    if (!(await this.store.respond(id, 'accepted', userId, this.now()))) this.fail('invitation_closed');
    try {
      await handler.join(invitation, userId);
    } catch (e) {
      await this.store.reopen(id);
      throw e;
    }
    return { ...invitation, status: 'accepted', acceptedById: userId };
  }

  async decline(id: string, userId: string): Promise<void> {
    const { invitation } = await this.own(id, userId);
    if (!(await this.store.respond(invitation.id, 'declined', userId, this.now()))) this.fail('invitation_closed');
  }

  /** Запрошення, адресоване саме цьому користувачу. Чуже: 404, а не 403, щоб не розкривати його існування. */
  private async own(id: string, userId: string) {
    const [invitation, user] = await Promise.all([this.store.findById(id), this.users.findById(userId)]);
    if (!invitation || !user || invitation.email !== user.email) this.fail('invitation_not_found');
    if (invitation.status !== 'pending') this.fail('invitation_closed');
    if (invitation.expiresAt <= this.now()) this.fail('invitation_expired');
    return { invitation, verified: user.emailVerifiedAt !== null };
  }

  /** Для `AccountDeletionHook`: прибирає запрошення, що стосуються видаленого акаунта. */
  async eraseUser(userId: string, email: string): Promise<void> {
    await this.store.eraseUser(userId, email.toLowerCase());
  }
}
