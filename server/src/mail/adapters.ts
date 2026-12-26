import { MailMessage, MailPort } from '../ports/mail-port';
import { renderAuthMail } from './templates';

export interface OutgoingMail {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
}

/** Куди йде готовий лист: Resend, SMTP, черга. */
export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>;
}

/** Рендерить шаблон мовою користувача й передає транспорту. */
export class TemplatedMailPort implements MailPort {
  constructor(
    private readonly transport: MailTransport,
    private readonly from: string,
  ) {
    assertHeaderSafe(from);
  }

  async send(m: MailMessage): Promise<void> {
    assertHeaderSafe(m.to); // CR/LF в адресі дали б змогу додати власні заголовки
    const { subject, text, html } = renderAuthMail(m.template, m.locale, m.params);
    await this.transport.send({ to: m.to, from: this.from, subject, text, html });
  }
}

export interface ResendOptions {
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class ResendTransport implements MailTransport {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly o: ResendOptions) {
    if (!o.apiKey) throw new Error('Resend apiKey is required');
    this.fetchFn = o.fetch ?? fetch;
  }

  async send(mail: OutgoingMail): Promise<void> {
    const res = await this.fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: mail.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
    });
    // Тіло відповіді не потрапляє в помилку: воно може містити адресу отримувача.
    if (!res.ok) throw new Error(`Resend responded with ${res.status}`);
  }
}

/** Будь-який об'єкт з `sendMail` (nodemailer `Transporter`). */
export interface SendMailLike {
  sendMail(options: { from: string; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}

export class NodemailerTransport implements MailTransport {
  constructor(private readonly transporter: SendMailLike) {}

  async send(mail: OutgoingMail): Promise<void> {
    await this.transporter.sendMail(mail);
  }
}

function assertHeaderSafe(value: string): void {
  if (/[\r\n]/.test(value)) throw new Error('Invalid mail header value');
}
