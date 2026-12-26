export type MailTemplate =
  | 'verify-email'
  | 'reset-password'
  | 'confirm-new-email'
  | 'email-changed'
  | 'new-device'
  | 'account-exists';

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
  };
}

/** Відправка листів: Resend, nodemailer чи будь-що інше реалізує адаптер проєкту. */
export interface MailPort {
  send(message: MailMessage): Promise<void>;
}
