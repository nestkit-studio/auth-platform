import { MailMessage, MailPort } from '../ports/mail-port';
import { MailRenderOptions, renderAuthMail } from './templates';
import { MailTheme, ResolvedMailTheme, resolveMailTheme } from './theme';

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
 * Renders the template in the person's language, in your design, and hands it to the transport.
 *
 * ```ts
 * new TemplatedMailPort(transport, 'My App <no-reply@example.com>', {
 *   theme: { logoUrl: 'https://cdn.example.com/mail-logo.png', colors: { primary: '#0f766e' }, supportEmail: 'help@example.com' },
 *   texts: { uk: { verify: { subject: 'Вітаємо в My App' } } },        // optional: your own wording
 *   render: (ctx) => ctx.template === 'verify-email' ? { html: myMjml(ctx) } : undefined,   // optional: take over single emails
 * });
 * ```
 *
 * The brand name defaults to the display name in `from`. The theme is checked once, here, so a bad colour or logo URL fails at start-up.
 */
export class TemplatedMailPort implements MailPort {
  private readonly options: MailRenderOptions & { theme: ResolvedMailTheme };

  constructor(
    private readonly transport: MailTransport,
    private readonly from: string,
    options: { theme?: MailTheme; texts?: MailRenderOptions['texts']; render?: MailRenderOptions['render'] } = {},
  ) {
    assertHeaderSafe(from);
    this.options = { ...options, theme: resolveMailTheme(options.theme, displayName(from)) };
  }

  async send(m: MailMessage): Promise<void> {
    assertHeaderSafe(m.to); // CR/LF in an address would let someone add their own headers
    const { subject, text, html } = renderAuthMail(m.template, m.locale, m.params, this.options);
    await this.transport.send({ to: m.to, from: this.from, subject, text, html });
  }
}

/** `My App <no-reply@example.com>` gives `My App`; a bare address gives nothing. */
function displayName(from: string): string {
  const m = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(from);
  return m ? m[1]!.trim() : '';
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
