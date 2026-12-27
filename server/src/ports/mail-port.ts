export type MailTemplate =
  | 'verify-email'
  | 'reset-password'
  | 'confirm-new-email'
  | 'email-changed'
  | 'new-device'
  | 'account-exists'
  | 'deletion-scheduled'
  | 'deletion-cancelled'
  | 'password-changed'
  | 'invitation'
  | 'verify-reminder'
  | 'login-code'
  | 'two-factor-enabled'
  | 'two-factor-disabled'
  | 'recovery-code-used'
  | 'reauth-code';

export interface MailMessage {
  to: string;
  template: MailTemplate;
  locale: string;
  /** Код або посилання для вставки в шаблон. */
  params: {
    code?: string;
    link?: string;
    /** Для 'confirm-new-email' і 'email-changed'. */
    newEmail?: string;
    /** Для 'new-device'. */
    device?: string;
    ip?: string;
    at?: string;
    /** Для 'deletion-scheduled': ISO-дата остаточного видалення. */
    deleteOn?: string;
    /** Для 'invitation': хто запросив, куди, з якою роллю, до коли чинне. */
    inviter?: string;
    scopeName?: string;
    role?: string;
    expiresAt?: string;
  };
}

/** Відправка листів: Resend, nodemailer чи будь-що інше реалізує адаптер проєкту. */
export interface MailPort {
  send(message: MailMessage): Promise<void>;
}
