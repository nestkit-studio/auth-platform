import { MailMessage, MailTemplate } from '../ports/mail-port';
import { fillMailCopy, MAIL_COPY, MAIL_LOCALES, MailLocale } from './copy';
import { escapeHtml, safeLink } from './html';

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

/** Turns a message into what gets sent. Write your own to give the emails your design; `plainMailRenderer` is a simple stand-in. */
export type MailRenderer = (message: MailMessage) => RenderedMail;

const pick = (locale: string): MailLocale => ((MAIL_LOCALES as readonly string[]).includes(locale) ? (locale as MailLocale) : 'en');

/**
 * A deliberately plain email: the words in the person's language as paragraphs, the code in bold, the link as a link. It works the moment you
 * connect a transport, so you can see the whole flow before you have a design, and it is a safe fallback in tests. It has no brand, no logo and no
 * styling: for production give `TemplatedMailPort` your own renderer (see `docs/server/MAIL.md` and `examples/email`).
 */
export function renderAuthMail(template: MailTemplate, locale: string, params: MailMessage['params']): RenderedMail {
  const s = MAIL_COPY[pick(locale)];
  const link = safeLink(params.link);
  const lines: string[] = [];
  let subject: string;

  const withSecret = (b: { subject: string; code: string; link: string }) => {
    subject = b.subject;
    if (params.code) lines.push(b.code, params.code);
    else if (link) lines.push(b.link, link);
    lines.push(s.ignore);
  };
  const fill = (text: string) => fillMailCopy(text, params);

  switch (template) {
    case 'verify-email':
      withSecret(s.verify);
      break;
    case 'verify-reminder':
      withSecret(s.verifyReminder);
      break;
    case 'login-code':
      withSecret(s.loginCode);
      break;
    case 'reauth-code':
      withSecret(s.reauthCode);
      break;
    case 'two-factor-enabled':
      subject = s.twoFactorOn.subject;
      lines.push(s.twoFactorOn.body);
      break;
    case 'two-factor-disabled':
      subject = s.twoFactorOff.subject;
      lines.push(s.twoFactorOff.body);
      break;
    case 'recovery-code-used':
      subject = s.recoveryUsed.subject;
      lines.push(fill(s.recoveryUsed.body));
      break;
    case 'reset-password':
      withSecret(s.reset);
      break;
    case 'confirm-new-email':
      withSecret(s.confirmNew);
      break;
    case 'email-changed':
      subject = s.changed.subject;
      lines.push(fill(s.changed.body));
      break;
    case 'new-device':
      subject = s.device.subject;
      lines.push(fill(s.device.body));
      break;
    case 'account-exists':
      subject = s.exists.subject;
      lines.push(s.exists.body);
      break;
    case 'deletion-scheduled':
      subject = s.scheduled.subject;
      lines.push(fill(s.scheduled.body));
      break;
    case 'deletion-cancelled':
      subject = s.cancelled.subject;
      lines.push(s.cancelled.body);
      break;
    case 'invitation':
      subject = s.invitation.subject;
      lines.push(fill(s.invitation.body));
      if (link) lines.push(s.invitation.open, link);
      lines.push(s.ignore);
      break;
    case 'password-changed':
      subject = s.passwordChanged.subject;
      lines.push(fill(s.passwordChanged.body));
      break;
  }

  const html = lines
    .map((l) => {
      if (l === params.code) return `<p style="font-size:24px;letter-spacing:4px"><b>${escapeHtml(l)}</b></p>`;
      if (l === link) return `<p><a href="${escapeHtml(l)}">${escapeHtml(l)}</a></p>`;
      return `<p>${escapeHtml(l)}</p>`;
    })
    .join('\n');
  return { subject: subject!, text: lines.join('\n\n'), html };
}

export const plainMailRenderer: MailRenderer = (m) => renderAuthMail(m.template, m.locale, m.params);
