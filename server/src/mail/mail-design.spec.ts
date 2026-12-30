import { MailTemplate } from '../ports/mail-port';
import { MemoryMail } from '../testing/memory';
import { OutgoingMail, TemplatedMailPort } from './adapters';
import { LABELS } from './labels';
import { renderLayout } from './layout';
import { MAIL_LOCALES, renderAuthMail } from './templates';
import { resolveMailTheme } from './theme';

const ALL: MailTemplate[] = [
  'verify-email', 'verify-reminder', 'login-code', 'reauth-code', 'reset-password', 'confirm-new-email', 'email-changed', 'new-device', 'password-changed',
  'two-factor-enabled', 'two-factor-disabled', 'recovery-code-used', 'deletion-scheduled', 'deletion-cancelled', 'account-exists', 'invitation',
];
const params = {
  code: '482915', link: 'https://app.example.com/go?token=abc', newEmail: 'n@example.com', device: 'Pixel 9', ip: '203.0.113.7', at: '2026-01-15 09:41 UTC',
  deleteOn: '2026-02-14T00:00:00.000Z', inviter: 'anna@example.com', scopeName: 'Our home', role: 'member', expiresAt: '2026-01-22T00:00:00.000Z',
};
const theme = { brandName: 'Acme', logoUrl: 'https://cdn.example.com/logo.png', colors: { primary: '#0f766e' }, supportEmail: 'help@example.com', address: 'Acme Ltd, Kyiv' };

describe('every email is a designed message', () => {
  it('renders every template in every language as a complete HTML document and a plain-text twin', () => {
    for (const locale of MAIL_LOCALES) {
      for (const template of ALL) {
        const withCode = renderAuthMail(template, locale, { ...params, link: undefined }, { theme });
        const withLink = renderAuthMail(template, locale, { ...params, code: undefined }, { theme });
        for (const r of [withCode, withLink]) {
          expect(r.html).toMatch(/^<!doctype html>/);
          expect(r.html).toContain(`<html lang="${locale}"`);
          expect(r.html).toContain('<meta name="viewport"');
          expect(r.html).toContain('<title>');
          expect(r.subject.length).toBeGreaterThan(3);
          expect(r.text.length).toBeGreaterThan(20);
          // no placeholder left behind, in either version
          expect(r.html).not.toMatch(/\{(newEmail|device|ip|at|deleteOn|inviter|scopeName|role|expiresAt|brand|support)\}/);
          expect(r.text).not.toMatch(/\{(newEmail|device|ip|at|deleteOn|inviter|scopeName|role|expiresAt|brand|support)\}/);
          // Gmail clips messages over ~102 KB
          expect(r.html.length).toBeLessThan(40_000);
        }
      }
    }
  });

  it('a code goes in its own large box, and the plain text carries it too', () => {
    const r = renderAuthMail('verify-email', 'en', { code: '482915' }, { theme });
    expect(r.html).toMatch(/font-size:32px[^>]*letter-spacing:8px[^>]*><span[^>]*>482915<\/span>/);
    expect(r.html).toContain('monospace');
    expect(r.html).not.toContain('class="btn"'); // a code message has no button
    expect(r.text).toContain('482915');
  });

  it('a link goes behind a button with a caption in the language, plus the raw link for clients that block buttons', () => {
    const uk = renderAuthMail('reset-password', 'uk', { link: params.link }, { theme });
    expect(uk.html).toContain(`href="${params.link}"`);
    expect(uk.html).toContain(`>${LABELS.uk.buttons.reset}</a>`);
    expect(uk.html).toContain(LABELS.uk.ui.copyLink);
    expect((uk.html.match(/href="https:\/\/app\.example\.com\/go\?token=abc"/g) ?? []).length).toBe(2);
    expect(uk.text).toContain(`${LABELS.uk.buttons.reset}: ${params.link}`);
  });

  it('security notices stand out in a callout, other messages stay plain paragraphs', () => {
    expect(renderAuthMail('new-device', 'en', params, { theme }).html).toContain('border-left:4px solid #0f766e');
    expect(renderAuthMail('password-changed', 'en', params, { theme }).html).toContain('border-left:4px solid');
    expect(renderAuthMail('account-exists', 'en', params, { theme }).html).not.toContain('border-left:4px solid');
  });

  it('has a hidden preheader, a footer with the reason, the brand, the support address and the postal line', () => {
    const r = renderAuthMail('verify-email', 'en', { code: '1' }, { theme });
    expect(r.html).toContain('display:none;max-height:0');
    expect(r.html).toContain(LABELS.en.ui.reason);
    expect(r.html).toContain('Sent by Acme');
    expect(r.html).toContain('href="mailto:help@example.com"');
    expect(r.html).toContain('Acme Ltd, Kyiv');
    expect(r.text).toContain('help@example.com');
    expect(r.text).toContain('Acme Ltd, Kyiv');
  });

  it('adapts to narrow screens and to dark mode, with light-only as an option', () => {
    const r = renderAuthMail('verify-email', 'en', { code: '1' }, { theme });
    expect(r.html).toContain('@media only screen and (max-width:620px)');
    expect(r.html).toContain('@media (prefers-color-scheme:dark)');
    expect(r.html).toContain('<meta name="color-scheme" content="light dark">');
    const light = renderAuthMail('verify-email', 'en', { code: '1' }, { theme: { ...theme, darkColors: false } });
    expect(light.html).not.toContain('prefers-color-scheme');
    expect(light.html).toContain('<meta name="color-scheme" content="light">');
  });

  it('keeps links readable in dark mode by lightening the brand colour, unless you choose one', () => {
    const auto = renderAuthMail('verify-email', 'en', { code: '1' }, { theme });
    expect(auto.html).toMatch(/\.primary\{color:#(?!0f766e)[0-9a-f]{6}!important\}/);
    const own = renderAuthMail('verify-email', 'en', { code: '1' }, { theme: { ...theme, darkColors: { primary: '#5eead4' } } });
    expect(own.html).toContain('.primary{color:#5eead4!important}');
  });

  it('shows the logo with the brand as its alt text, or a wordmark without one', () => {
    const withLogo = renderAuthMail('verify-email', 'en', { code: '1' }, { theme });
    expect(withLogo.html).toContain('<img src="https://cdn.example.com/logo.png" width="140" alt="Acme"');
    const none = renderAuthMail('verify-email', 'en', { code: '1' }, { theme: { brandName: 'Acme' } });
    expect(none.html).not.toContain('<img');
    expect(none.html).toContain('>Acme</span>');
  });

  it('a neutral default design needs no theme', () => {
    const r = renderAuthMail('verify-email', 'en', { code: '1' });
    expect(r.html).toContain('#2563eb');
    expect(r.html).not.toContain('<img');
    expect(r.html).not.toContain('href');
  });
});

describe('the theme is checked, so configuration cannot inject markup', () => {
  it('rejects colours that are not hex', () => {
    for (const bad of ['red', 'expression(alert(1))', '#12', '#gggggg', '#fff;background:url(x)', 'url(javascript:1)', '#ff0000"><script>']) {
      expect(() => resolveMailTheme({ colors: { primary: bad } })).toThrow(/hex colour/);
    }
    expect(resolveMailTheme({ colors: { primary: '#F80' } }).colors.primary).toBe('#ff8800');
  });

  it('rejects a logo or footer link that is not http(s), or carries credentials', () => {
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'ftp://x/logo.png', 'not a url', 'https://user:pw@example.com/logo.png']) {
      expect(() => resolveMailTheme({ logoUrl: bad })).toThrow(/logoUrl/);
      expect(() => resolveMailTheme({ footerLinks: [{ label: 'x', url: bad }] })).toThrow(/footerLinks/);
    }
  });

  it('rejects unsafe fonts, support addresses and multi-line text', () => {
    expect(() => resolveMailTheme({ fontFamily: 'Arial;}</style><script>' })).toThrow(/fontFamily/);
    expect(() => resolveMailTheme({ supportEmail: 'a@b.c"><script>' })).toThrow(/supportEmail/);
    expect(() => resolveMailTheme({ supportEmail: 'two words@example.com' })).toThrow(/supportEmail/);
    expect(() => resolveMailTheme({ brandName: 'Acme\r\nBcc: x@y.z' })).toThrow(/brandName/);
    expect(() => resolveMailTheme({ address: 'line\nbreak' })).toThrow(/address/);
    expect(() => resolveMailTheme({ radius: 99 })).toThrow(/radius/);
    expect(() => resolveMailTheme({ width: 10 })).toThrow(/width/);
    expect(() => resolveMailTheme({ logoWidth: 5000 })).toThrow(/logoWidth/);
  });

  it('escapes text values that are allowed, such as the brand and the postal line', () => {
    const r = renderAuthMail('verify-email', 'en', { code: '1' }, { theme: { brandName: 'A&B <i>Co</i>', address: '"Quote" & <b>x</b>' } });
    expect(r.html).not.toContain('<i>Co</i>');
    expect(r.html).not.toContain('<b>x</b>');
    expect(r.html).toContain('A&amp;B &lt;i&gt;Co&lt;/i&gt;');
  });

  it('still escapes every message value and drops unsafe links', () => {
    const r = renderAuthMail('new-device', 'en', { device: '<img src=x onerror=alert(1)>', ip: '"><script>1</script>' }, { theme });
    expect(r.html).not.toContain('<script>');
    expect(r.html).not.toMatch(/<img src=x/);
    expect(r.html).toContain('&lt;img src=x');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x']) {
      const l = renderAuthMail('reset-password', 'en', { link: bad }, { theme });
      expect(l.html).not.toContain(bad);
      expect(l.html).not.toContain('>Reset password</a>');
      expect(l.text).not.toContain(bad);
    }
    const direct = renderLayout({
      theme: resolveMailTheme(theme), locale: 'en', subject: 's', heading: 'h', labels: LABELS.en,
      blocks: [{ type: 'button', label: 'x', url: 'javascript:alert(1)' }, { type: 'link', intro: 'i', url: 'data:x' }],
    });
    expect(direct.html).not.toContain('javascript:');
    expect(direct.html).not.toContain('data:x');
  });
});

describe('your own wording and your own templates', () => {
  it('texts override single strings for one language and leave the rest alone', () => {
    const texts = { uk: { verify: { subject: 'Вітаємо в Acme!', code: 'Ваш код входу в Acme:' } } };
    const uk = renderAuthMail('verify-email', 'uk', { code: '1' }, { theme, texts });
    expect(uk.subject).toBe('Вітаємо в Acme!');
    expect(uk.html).toContain('Ваш код входу в Acme:');
    expect(renderAuthMail('verify-email', 'en', { code: '1' }, { theme, texts }).subject).toBe('Confirm your email');
    expect(renderAuthMail('reset-password', 'uk', { code: '1' }, { theme, texts }).subject).not.toBe('Вітаємо в Acme!');
  });

  it('a custom renderer can replace one email and leave the others', () => {
    const render = jest.fn((ctx) => (ctx.template === 'verify-email' ? { html: '<p>my own mjml</p>', subject: 'Custom' } : undefined));
    const mine = renderAuthMail('verify-email', 'en', { code: '482915' }, { theme, render });
    expect(mine.html).toBe('<p>my own mjml</p>');
    expect(mine.subject).toBe('Custom');
    expect(mine.text).toContain('482915'); // the text twin is kept when you do not give one
    const other = renderAuthMail('reset-password', 'en', { code: '1' }, { theme, render });
    expect(other.html).toContain('<!doctype html>');
    const ctx = render.mock.calls[0]![0];
    expect(ctx.defaults.html).toContain('<!doctype html>');
    expect(ctx.theme.brandName).toBe('Acme');
    expect(Array.isArray(ctx.blocks)).toBe(true);
  });
});

describe('TemplatedMailPort', () => {
  it('uses the sender display name as the brand when the theme has none', async () => {
    const sent: OutgoingMail[] = [];
    const port = new TemplatedMailPort({ send: async (m) => void sent.push(m) }, 'Acme App <no-reply@example.com>');
    await port.send({ to: 'a@example.com', template: 'verify-email', locale: 'en', params: { code: '482915' } });
    expect(sent[0]!.html).toContain('Sent by Acme App');
    expect(sent[0]!.html).toContain('>Acme App</span>');
  });

  it('checks the theme once, at start-up', () => {
    expect(() => new TemplatedMailPort({ send: async () => undefined }, 'a@example.com', { theme: { colors: { primary: 'nope' } } })).toThrow(/hex colour/);
  });

  it('delivers the themed message with both versions', async () => {
    const sent: OutgoingMail[] = [];
    const port = new TemplatedMailPort({ send: async (m) => void sent.push(m) }, 'a@example.com', { theme });
    await port.send({ to: 'b@example.com', template: 'invitation', locale: 'de', params });
    expect(sent[0]!.html).toContain('Einladung ansehen');
    expect(sent[0]!.text).toContain('Einladung ansehen');
    expect(sent[0]!.html).toContain('https://cdn.example.com/logo.png');
  });

  it('is still usable with a memory port in tests (the MailPort contract did not change)', async () => {
    const mail = new MemoryMail();
    await mail.send({ to: 'a@example.com', template: 'verify-email', locale: 'en', params: { code: '1' } });
    expect(mail.sent).toHaveLength(1);
  });
});
