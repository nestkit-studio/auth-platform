import { MailMessage, MailPort, MailTemplate } from '../ports/mail-port';
import { MailRenderer, plainMailRenderer } from './plain';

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

/**
 * Renders each message with YOUR renderer and hands the result to the transport. The design of the emails is the project's business: this
 * class only connects the two. Without a renderer it uses `plainMailRenderer`, which is unstyled and meant for development.
 *
 * ```ts
 * new TemplatedMailPort(transport, 'My App <no-reply@example.com>', (m) => myTemplates.render(m));   // React Email, MJML, Handlebars, anything
 * ```
 */
export class TemplatedMailPort implements MailPort {
  constructor(
    private readonly transport: MailTransport,
    private readonly from: string,
    private readonly render: MailRenderer = plainMailRenderer,
  ) {
    assertHeaderSafe(from);
  }

  async send(m: MailMessage): Promise<void> {
    assertHeaderSafe(m.to); // CR/LF in an address would let someone add their own headers
    const { subject, text, html } = this.render(m);
    // A renderer is project code: a subject with a line break would be a header injection too.
    assertHeaderSafe(subject);
    await this.transport.send({ to: m.to, from: this.from, subject, text, html });
  }
}

/** What is handed to an email service that stores the templates itself. Plain data: no HTML, so nothing here needs escaping by you. */
export interface TemplateIdMail {
  to: string;
  /** The id of the template in your email service, chosen by the `templateId` function. */
  templateId: string;
  locale: string;
  /** `code`, `link`, `newEmail`, `device`, `ip`, `at`, `deleteOn`, `inviter`, `scopeName`, `role`, `expiresAt`; only the ones this email carries. */
  variables: Record<string, string>;
}

/**
 * For email services where the designer owns the templates (Resend, Postmark, SendGrid, Mailgun, Brevo): this port names the template and passes
 * the data; `send` is one call to the service's SDK. The library never sees the design.
 *
 * ```ts
 * new TemplateIdMailPort(
 *   (t, locale) => `${t}-${locale}`,                        // or a map: { 'verify-email': 'tmpl_123', ... }
 *   (m) => resend.emails.send({ from, to: m.to, template: { id: m.templateId, variables: m.variables } }),
 * );
 * ```
 */
export class TemplateIdMailPort implements MailPort {
  constructor(
    private readonly templateId: ((template: MailTemplate, locale: string) => string) | Partial<Record<MailTemplate, string>>,
    private readonly deliver: (mail: TemplateIdMail) => Promise<void>,
  ) {}

  async send(m: MailMessage): Promise<void> {
    assertHeaderSafe(m.to);
    const id = typeof this.templateId === 'function' ? this.templateId(m.template, m.locale) : this.templateId[m.template];
    if (!id) throw new Error(`TemplateIdMailPort: no template id for "${m.template}"`);
    const variables: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.params)) if (typeof v === 'string' && v !== '') variables[k] = v;
    await this.deliver({ to: m.to, templateId: id, locale: m.locale, variables });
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
