import { fillMailCopy, MAIL_COPY, MAIL_LOCALES, safeLink } from 'auth-platform/mail';
import type { MailCopy, MailLocale, MailMessage, MailRenderer, MailTemplate, RenderedMail } from 'auth-platform/mail';
import { LABELS } from './labels';
import { MailBlock, renderLayout } from './layout';
import { MailTheme, ResolvedMailTheme, resolveMailTheme } from './theme';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** Your own wording, per language, over the built-in texts: `{ uk: { verify: { subject: 'Вітаємо в MyApp' } } }`. */
export type MailTexts = { [L in MailLocale]?: DeepPartial<MailCopy> };

/** What a custom renderer is given. */
export interface MailRenderContext {
  template: MailTemplate;
  locale: string;
  params: MailMessage['params'];
  theme: ResolvedMailTheme;
  /** What the built-in design produced; return it changed, or parts of it. */
  defaults: RenderedMail;
  /** The message as blocks, to lay out with `renderLayout` in your own shell. */
  heading: string;
  blocks: MailBlock[];
}

export interface MailRenderOptions {
  theme?: MailTheme | ResolvedMailTheme;
  texts?: MailTexts;
  /**
   * Take over any email. Return `undefined` to keep the built-in one, or any of `subject`, `html`, `text` to replace it: for example render your
   * own MJML for `verify-email` and leave the rest.
   */
  render?: (ctx: MailRenderContext) => Partial<RenderedMail> | undefined;
}

const pick = (locale: string): MailLocale => ((MAIL_LOCALES as readonly string[]).includes(locale) ? (locale as MailLocale) : 'en');

function merge<T extends object>(base: T, over: DeepPartial<T> | undefined): T {
  if (!over) return base;
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(over)) {
    const b = (base as Record<string, unknown>)[k];
    if (typeof v === 'string') out[k] = v;
    else if (v && typeof v === 'object' && b && typeof b === 'object') out[k] = merge(b as object, v as DeepPartial<object>);
  }
  return out as T;
}

/**
 * The email for a template in the person's language (English as the fallback), laid out in the project's design. Every inserted value is
 * escaped, every link is checked to be http(s), and the same message comes out as HTML and as plain text.
 */
export function renderDesignedMail(template: MailTemplate, locale: string, params: MailMessage['params'], options: MailRenderOptions = {}): RenderedMail {
  const lang = pick(locale);
  const s = merge(MAIL_COPY[lang], options.texts?.[lang]);
  const labels = LABELS[lang];
  const theme = resolveMailTheme(options.theme as MailTheme | undefined);
  const link = safeLink(params.link);
  const blocks: MailBlock[] = [];
  let subject = '';

  const paragraph = (text: string): void => void blocks.push({ type: 'paragraph', text });
  const callout = (text: string): void => void blocks.push({ type: 'callout', text });
  const note = (text: string): void => void blocks.push({ type: 'note', text });
  const fill = (text: string) => fillMailCopy(text, params);

  /** A message with a secret: a code in its own box, or a link behind a button. */
  const withSecret = (b: { subject: string; code: string; link: string }, button: string) => {
    subject = b.subject;
    if (params.code) {
      paragraph(b.code);
      blocks.push({ type: 'code', code: params.code });
    } else if (link) {
      paragraph(b.link);
      blocks.push({ type: 'button', label: button, url: link }, { type: 'link', intro: labels.ui.copyLink, url: link });
    }
    note(s.ignore);
  };

  switch (template) {
    case 'verify-email':
      withSecret(s.verify, labels.buttons.verify);
      break;
    case 'verify-reminder':
      withSecret(s.verifyReminder, labels.buttons.verify);
      break;
    case 'login-code':
      withSecret(s.loginCode, labels.buttons.login);
      break;
    case 'reauth-code':
      withSecret(s.reauthCode, labels.buttons.reauth);
      break;
    case 'reset-password':
      withSecret(s.reset, labels.buttons.reset);
      break;
    case 'confirm-new-email':
      withSecret(s.confirmNew, labels.buttons.confirmNew);
      break;
    case 'two-factor-enabled':
      subject = s.twoFactorOn.subject;
      paragraph(s.twoFactorOn.body);
      break;
    case 'two-factor-disabled':
      subject = s.twoFactorOff.subject;
      callout(s.twoFactorOff.body);
      break;
    case 'recovery-code-used':
      subject = s.recoveryUsed.subject;
      callout(fill(s.recoveryUsed.body));
      break;
    case 'email-changed':
      subject = s.changed.subject;
      callout(fill(s.changed.body));
      break;
    case 'new-device':
      subject = s.device.subject;
      callout(fill(s.device.body));
      break;
    case 'password-changed':
      subject = s.passwordChanged.subject;
      callout(fill(s.passwordChanged.body));
      break;
    case 'deletion-scheduled':
      subject = s.scheduled.subject;
      callout(fill(s.scheduled.body));
      break;
    case 'deletion-cancelled':
      subject = s.cancelled.subject;
      paragraph(s.cancelled.body);
      break;
    case 'account-exists':
      subject = s.exists.subject;
      paragraph(s.exists.body);
      break;
    case 'invitation':
      subject = s.invitation.subject;
      paragraph(fill(s.invitation.body));
      if (link) blocks.push({ type: 'button', label: labels.buttons.invitation, url: link }, { type: 'link', intro: s.invitation.open, url: link });
      note(s.ignore);
      break;
  }

  const firstText = blocks.find((b) => b.type === 'paragraph' || b.type === 'callout');
  const { html, text } = renderLayout({
    theme,
    locale: lang,
    subject,
    heading: subject,
    preheader: firstText && 'text' in firstText ? firstText.text : subject,
    blocks,
    labels,
  });
  const defaults: RenderedMail = { subject, text, html };
  const custom = options.render?.({ template, locale: lang, params, theme, defaults, heading: subject, blocks });
  return custom ? { subject: custom.subject ?? subject, html: custom.html ?? html, text: custom.text ?? text } : defaults;
}

/**
 * A `MailRenderer` for `TemplatedMailPort` that lays every email out in this design.
 *
 * ```ts
 * new TemplatedMailPort(transport, 'My App <no-reply@example.com>', designedMailRenderer({ theme: { brandName: 'My App', colors: { primary: '#0f766e' } } }));
 * ```
 */
export function designedMailRenderer(options: MailRenderOptions = {}): MailRenderer {
  const theme = resolveMailTheme(options.theme as MailTheme | undefined); // checked once, at start-up
  return (m) => renderDesignedMail(m.template, m.locale, m.params, { ...options, theme });
}
