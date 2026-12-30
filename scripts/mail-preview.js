// Renders every email in every language into .mail-preview/index.html so a designer can look at them in a browser, with the theme you
// give it. Usage: pnpm run build && pnpm run mail:preview [theme.json] [locale ...]
//   theme.json: the same object you pass as `theme` to TemplatedMailPort, for example { "logoUrl": "https://...", "colors": { "primary": "#0f766e" } }
const fs = require('node:fs');
const path = require('node:path');
const { renderAuthMail, MAIL_LOCALES } = require('../dist/server/mail');

const [, , themeFile, ...locales] = process.argv;
const theme = themeFile && themeFile !== '-' ? JSON.parse(fs.readFileSync(themeFile, 'utf8')) : {};
const shown = locales.length ? locales : ['en', 'uk'];
for (const l of shown) if (!MAIL_LOCALES.includes(l)) throw new Error(`unknown locale ${l}; use ${MAIL_LOCALES.join(', ')}`);

const sample = {
  code: '482915', link: 'https://app.example.com/verify?token=3f9c2a7e1b', newEmail: 'new.address@example.com', device: 'iPhone 15 (iOS 19)',
  ip: '203.0.113.7', at: '2026-01-15 09:41 UTC', deleteOn: '2026-02-14T00:00:00.000Z', inviter: 'anna@example.com', scopeName: 'Our home',
  role: 'member', expiresAt: '2026-01-22T00:00:00.000Z',
};
const templates = [
  ['verify-email', { code: sample.code }], ['verify-email', { link: sample.link }], ['verify-reminder', { code: sample.code }], ['login-code', { code: sample.code }],
  ['reauth-code', { code: sample.code }], ['reset-password', { link: sample.link }], ['reset-password', { code: sample.code }], ['confirm-new-email', { code: sample.code, newEmail: sample.newEmail }],
  ['email-changed', sample], ['new-device', sample], ['password-changed', sample], ['two-factor-enabled', sample], ['two-factor-disabled', sample],
  ['recovery-code-used', sample], ['deletion-scheduled', sample], ['deletion-cancelled', sample], ['account-exists', sample], ['invitation', sample],
];

const cells = [];
for (const locale of shown) {
  for (const [template, params] of templates) {
    const m = renderAuthMail(template, locale, params, { theme });
    const kind = params.code && !params.link ? 'code' : params.link && !params.code ? 'link' : '';
    cells.push(`<section><h2>${locale} · ${template}${kind ? ' · ' + kind : ''}</h2><p class="subject">Subject: ${m.subject.replace(/</g, '&lt;')}</p>
<iframe sandbox title="${template}" srcdoc="${m.html.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe></section>`);
  }
}
const out = path.join(__dirname, '..', '.mail-preview');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Email preview</title>
<style>body{font:14px system-ui;margin:24px;background:#e5e7eb}section{margin:0 0 32px}h2{margin:0 0 4px;font-size:15px}.subject{margin:0 0 8px;color:#374151}iframe{width:680px;max-width:100%;height:560px;border:1px solid #cbd5e1;background:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(700px,1fr));gap:8px 24px}</style>
<h1>Email preview</h1><p>Languages: ${shown.join(', ')}. Theme: ${themeFile && themeFile !== '-' ? themeFile : 'default'}. The iframes show each email exactly as built; a client may render slightly differently.</p>
<div class="grid">${cells.join('\n')}</div>`);
console.log(`wrote ${path.join(out, 'index.html')} (${cells.length} emails)`);
