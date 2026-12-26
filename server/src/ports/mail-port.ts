export type MailTemplate = 'verify-email' | 'reset-password';

export interface MailMessage {
  to: string;
  template: MailTemplate;
  locale: string;
  /** Код або посилання для вставки в шаблон. */
  params: { code?: string; link?: string };
}

/** Відправка листів: Resend, nodemailer чи будь-що інше реалізує адаптер проєкту. */
export interface MailPort {
  send(message: MailMessage): Promise<void>;
}
