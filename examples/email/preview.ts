// Renders every email in every language into .mail-preview/index.html so a designer can look at them in a browser, with the theme you give it.
//   npm run mail:preview -- [theme.json] [locale ...]
// theme.json is the same object you pass as `theme` to the renderer, for example { "logoUrl": "https://...", "colors": { "primary": "#0f766e" } }.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MAIL_LOCALES, MAIL_TEMPLATES } from 'auth-platform/mail';
import type { MailMessage } from 'auth-platform/mail';
import { designedMailRenderer } from './render';

const [, , themeFile, ...locales] = process.argv;
const theme = themeFile && themeFile !== '-' ? JSON.parse(fs.readFileSync(themeFile, 'utf8')) : {};
const shown = locales.length ? locales : ['en', 'uk'];
for (const l of shown) if (!(MAIL_LOCALES as readonly string[]).includes(l)) throw new Error(`unknown locale ${l}; use ${MAIL_LOCALES.join(', ')}`);

const params: MailMessage['params'] = {
  code: '482915', link: 'https://app.example.com/verify?token=3f9c2a7e1b', newEmail: 'new.address@example.com', device: 'iPhone 15 (iOS 19)',
  ip: '203.0.113.7', at: '2026-01-15 09:41 UTC', deleteOn: '2026-02-14T00:00:00.000Z', inviter: 'anna@example.com', scopeName: 'Our home',
  role: 'member', expiresAt: '2026-01-22T00:00:00.000Z',
};
const render = designedMailRenderer({ theme });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const cells: string[] = [];
for (const locale of shown) {
  for (const template of MAIL_TEMPLATES) {
    // a secret goes out as a code or as a link depending on the project: show both
    const variants: [string, MailMessage['params']][] = template === 'invitation' || !['verify-email', 'verify-reminder', 'login-code', 'reauth-code', 'reset-password', 'confirm-new-email'].includes(template)
      ? [['', params]]
      : [['code', { ...params, link: undefined }], ['link', { ...params, code: undefined }]];
    for (const [kind, p] of variants) {
      const m = render({ to: 'person@example.com', template, locale, params: p });
      cells.push(`<section><h2>${locale} · ${template}${kind ? ' · ' + kind : ''}</h2><p class="subject">Subject: ${esc(m.subject)}</p><iframe sandbox title="${template}" srcdoc="${esc(m.html)}"></iframe></section>`);
    }
  }
}
const out = path.join(process.cwd(), '.mail-preview');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Email preview</title>
<style>body{font:14px system-ui;margin:24px;background:#e5e7eb}section{margin:0 0 32px}h2{margin:0 0 4px;font-size:15px}.subject{margin:0 0 8px;color:#374151}iframe{width:680px;max-width:100%;height:560px;border:1px solid #cbd5e1;background:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(700px,1fr));gap:8px 24px}</style>
<h1>Email preview</h1><p>Languages: ${shown.join(', ')}. Theme: ${themeFile && themeFile !== '-' ? themeFile : 'default'}. Each frame shows the email as built; a client may render it slightly differently.</p>
<div class="grid">${cells.join('\n')}</div>`);
console.log(`wrote ${path.join(out, 'index.html')} (${cells.length} emails)`);
