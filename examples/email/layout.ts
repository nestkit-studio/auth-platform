import { escapeHtml as e, safeLink } from 'auth-platform/mail';
import { MailLabels } from './labels';
import { MailColors, ResolvedMailTheme } from './theme';

/** What a message is made of. The layout turns the same blocks into the HTML card and into the plain-text version. */
export type MailBlock =
  | { type: 'paragraph'; text: string }
  /** A one-time code in a large monospace box, easy to read and to copy. */
  | { type: 'code'; code: string }
  | { type: 'button'; label: string; url: string }
  /** The raw link under a button, for clients that block buttons. */
  | { type: 'link'; intro: string; url: string }
  /** A security notice set apart with an accent bar. */
  | { type: 'callout'; text: string }
  /** Small print: "if this was not you". */
  | { type: 'note'; text: string };

export interface LayoutInput {
  theme: ResolvedMailTheme;
  locale: string;
  subject: string;
  heading: string;
  /** The grey preview line shown next to the subject in most inboxes. */
  preheader?: string;
  blocks: MailBlock[];
  labels: MailLabels;
}

const MONO = "SFMono-Regular, Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace";

const fill = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

/**
 * The shared design of every email: a centred card on a coloured page, the logo or wordmark on top, a heading, the blocks, a
 * footer. Built from nested tables with inline styles because that is what Outlook, Gmail and Apple Mail all render alike; it
 * adapts to narrow screens and to dark mode, and has a plain-text twin. All text is escaped; all links are re-checked.
 */
export function renderLayout(i: LayoutInput): { html: string; text: string } {
  const { theme: t, labels } = i;
  const c = t.colors;
  const d = t.darkColors;
  const brand = t.brandName;

  const header = t.logoUrl
    ? `<img src="${e(t.logoUrl)}" width="${t.logoWidth}" alt="${e(brand)}" style="display:block;border:0;outline:none;text-decoration:none;max-width:100%;height:auto;margin:0 auto">`
    : brand
      ? `<span class="primary" style="font-family:${t.fontFamily};font-size:22px;font-weight:700;letter-spacing:.2px;color:${c.primary}">${e(brand)}</span>`
      : '';

  const block = (b: MailBlock): string => {
    switch (b.type) {
      case 'paragraph':
        return `<p class="tx" style="margin:0 0 16px;font-size:16px;line-height:24px;color:${c.text}">${e(b.text)}</p>`;
      case 'code':
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td class="cb tx" align="center" bgcolor="${c.codeBackground}" style="background:${c.codeBackground};border-radius:${Math.min(t.radius, 12)}px;padding:20px 12px;font-family:${MONO};font-size:32px;line-height:36px;font-weight:700;letter-spacing:8px;color:${c.text}"><span style="white-space:nowrap">${e(b.code)}</span></td></tr></table>`;
      case 'button': {
        const url = safeLink(b.url);
        if (!url) return '';
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 24px"><tr><td class="btn" align="center" bgcolor="${c.primary}" style="border-radius:${t.radius}px;background:${c.primary}"><a href="${e(url)}" target="_blank" class="btn" style="display:inline-block;padding:14px 32px;font-size:16px;line-height:20px;font-weight:600;color:${c.primaryText};text-decoration:none;border-radius:${t.radius}px">${e(b.label)}</a></td></tr></table>`;
      }
      case 'link': {
        const url = safeLink(b.url);
        if (!url) return '';
        return `<p class="mu" style="margin:0 0 20px;font-size:13px;line-height:20px;color:${c.muted}">${e(b.intro)}<br><a href="${e(url)}" target="_blank" class="primary" style="color:${c.primary};word-break:break-all">${e(url)}</a></p>`;
      }
      case 'callout':
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td class="cb tx" bgcolor="${c.codeBackground}" style="background:${c.codeBackground};border-left:4px solid ${c.primary};border-radius:${Math.min(t.radius, 8)}px;padding:14px 16px;font-size:15px;line-height:22px;color:${c.text}">${e(b.text)}</td></tr></table>`;
      case 'note':
        return `<p class="mu" style="margin:8px 0 0;font-size:13px;line-height:20px;color:${c.muted}">${e(b.text)}</p>`;
    }
  };

  const [helpBefore = '', helpAfter = ''] = labels.ui.help.split('{support}');
  const help = t.supportEmail
    ? `${e(helpBefore)}<a href="mailto:${e(t.supportEmail)}" class="primary" style="color:${c.primary}">${e(t.supportEmail)}</a>${e(helpAfter)}`
    : '';
  const links = t.footerLinks.map((l) => `<a href="${e(l.url)}" target="_blank" class="mu" style="color:${c.muted};text-decoration:underline">${e(l.label)}</a>`).join(' &nbsp;·&nbsp; ');

  const footer = [
    `<p class="mu" style="margin:0 0 8px;font-size:12px;line-height:18px;color:${c.muted}">${e(labels.ui.reason)}</p>`,
    help ? `<p class="mu" style="margin:0 0 8px;font-size:12px;line-height:18px;color:${c.muted}">${help}</p>` : '',
    links ? `<p class="mu" style="margin:0 0 8px;font-size:12px;line-height:18px;color:${c.muted}">${links}</p>` : '',
    brand || t.address
      ? `<p class="mu" style="margin:0;font-size:12px;line-height:18px;color:${c.muted}">${[brand ? e(fill(labels.ui.sentBy, { brand })) : '', t.address ? e(t.address) : ''].filter(Boolean).join('<br>')}</p>`
      : '',
  ].join('');

  const pre = (i.preheader ?? '').slice(0, 140);
  const preheader = pre
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${c.background}">${e(pre)}${'&nbsp;&zwnj;'.repeat(40)}</div>`
    : '';

  const dark = d ? darkCss(d, t.darkAccent ?? d.primary) : '';
  const html = `<!doctype html>
<html lang="${e(i.locale)}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="${d ? 'light dark' : 'light'}">
<meta name="supported-color-schemes" content="${d ? 'light dark' : 'light'}">
<title>${e(i.subject)}</title>
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:collapse}
@media only screen and (max-width:620px){.container{width:100%!important}.px{padding-left:20px!important;padding-right:20px!important}}
${dark}
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${c.background}">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" bgcolor="${c.background}" style="background:${c.background}">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="${t.width}" cellpadding="0" cellspacing="0" border="0" class="container" style="width:${t.width}px;max-width:100%">
${header ? `<tr><td align="center" style="padding:0 0 24px">${header}</td></tr>` : ''}
<tr><td class="card bd px" bgcolor="${c.card}" style="background:${c.card};border:1px solid ${c.border};border-radius:${t.radius}px;padding:36px 40px;font-family:${t.fontFamily}">
<h1 class="tx" style="margin:0 0 20px;font-size:22px;line-height:28px;font-weight:700;color:${c.text};font-family:${t.fontFamily}">${e(i.heading)}</h1>
${i.blocks.map(block).join('\n')}
</td></tr>
<tr><td class="px" align="center" style="padding:24px 40px 0;font-family:${t.fontFamily}">${footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return { html, text: plainText(i) };
}

function darkCss(d: MailColors, accent: string): string {
  return `@media (prefers-color-scheme:dark){
.bg{background:${d.background}!important}
.card{background:${d.card}!important}
.bd{border-color:${d.border}!important}
.tx{color:${d.text}!important}
.mu{color:${d.muted}!important}
.cb{background:${d.codeBackground}!important}
.primary{color:${accent}!important}
a.btn,.btn{background:${d.primary}!important;color:${d.primaryText}!important}
}`;
}

function plainText(i: LayoutInput): string {
  const { theme: t, labels } = i;
  const out: string[] = [i.heading];
  for (const b of i.blocks) {
    switch (b.type) {
      case 'paragraph':
      case 'callout':
      case 'note':
        out.push(b.text);
        break;
      case 'code':
        out.push(b.code);
        break;
      case 'button': {
        const url = safeLink(b.url);
        if (url) out.push(`${b.label}: ${url}`);
        break;
      }
      case 'link':
        break; // the button line above already carries the link in plain text
    }
  }
  const foot = [labels.ui.reason];
  if (t.supportEmail) foot.push(fill(labels.ui.help, { support: t.supportEmail }));
  if (t.brandName) foot.push(fill(labels.ui.sentBy, { brand: t.brandName }));
  if (t.address) foot.push(t.address);
  out.push('--', foot.join('\n'));
  return out.join('\n\n');
}
