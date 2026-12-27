export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

/** До чого запрошують: дім, сім'я, команда. `type` обирає обробник проєкту, `id` вказує на конкретний об'єкт. */
export interface InvitationScope {
  type: string;
  id: string;
}

export interface InvitationRecord {
  id: string;
  scopeType: string;
  scopeId: string;
  /** lowercase. */
  email: string;
  /** Рядок проєкту: `member`, `admin`. Що він означає, знає лише обробник. */
  role: string;
  status: InvitationStatus;
  /** null, якщо акаунт того, хто запросив, видалено: таке запрошення вже не чинне. */
  invitedById: string | null;
  acceptedById: string | null;
  expiresAt: Date;
  lastEmailedAt: Date | null;
  createdAt: Date;
  respondedAt: Date | null;
}

export interface UpsertInvitation {
  scopeType: string;
  scopeId: string;
  email: string;
  role: string;
  invitedById: string;
  expiresAt: Date;
}

/**
 * Сховище запрошень. Метод, що змінює стан, повертає `boolean`: умова «було pending» стоїть у самому
 * запиті, тож два одночасні запити не зможуть обидва виграти.
 */
export interface InvitationStore {
  /** Повторне запрошення тієї ж адреси в той самий об'єкт оновлює чинне, а не додає нове. */
  upsertPending(data: UpsertInvitation): Promise<InvitationRecord>;
  findById(id: string): Promise<InvitationRecord | null>;
  listByScope(scope: InvitationScope): Promise<InvitationRecord[]>;
  listPendingForEmail(email: string, now: Date): Promise<InvitationRecord[]>;
  /** Скільки запрошень створено й листів надіслано цим користувачем від `since`. */
  countSentSince(invitedById: string, since: Date): Promise<number>;
  /**
   * Бере право надіслати лист: не частіше одного разу від `since` на адресу в об'єкті, хоч скільки разів
   * запрошення створюють заново. `true` лише для одного з одночасних викликів.
   */
  claimEmail(id: string, since: Date, now: Date): Promise<boolean>;
  /** Лист не пішов: повертає право, щоб повтор не чекав добу. */
  releaseEmail(id: string): Promise<void>;
  /** pending → `status`. `false`, якщо запрошення вже не pending. */
  respond(id: string, status: 'accepted' | 'declined' | 'cancelled', userId: string | null, now: Date): Promise<boolean>;
  /** Відкочує `accepted` у `pending`, коли приєднання не вдалося. */
  reopen(id: string): Promise<void>;
  /** Стирання акаунта: видаляє запрошення на його адресу й ті, що він видав. */
  eraseUser(userId: string, email: string): Promise<void>;
}

/** Що залежить від проєкту: хто може запрошувати, що означає роль, як додати людину. По одному на `scope.type`. */
export interface InvitationHandler {
  /** Назва об'єкта для листа. `null`: об'єкта вже немає. */
  scopeName(scope: InvitationScope): Promise<string | null>;
  /** Чи може `actorId` запросити з цією роллю. */
  canInvite(actorId: string, scope: InvitationScope, role: string): Promise<boolean>;
  /** Чи може `actorId` бачити надіслані запрошення й скасовувати їх. */
  canManage(actorId: string, scope: InvitationScope): Promise<boolean>;
  /** Чи вже є учасником людина з цією адресою. */
  isMember(scope: InvitationScope, email: string): Promise<boolean>;
  /** Запрошення чинне, лише поки той, хто його видав, досі може так запрошувати. */
  inviterStillAllowed(invitation: InvitationRecord): Promise<boolean>;
  /** Додає людину. Кидає, якщо не вдалося: запрошення повернеться в pending. */
  join(invitation: InvitationRecord, userId: string): Promise<void>;
}
