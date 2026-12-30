import { MailMessage } from '../ports/mail-port';
import { NodemailerTransport, OutgoingMail, ResendTransport, TemplatedMailPort } from './adapters';
import { MAIL_LOCALES } from './copy';
import { renderAuthMail } from './plain';

const templates = ['verify-email', 'reset-password', 'confirm-new-email', 'email-changed', 'new-device', 'account-exists', 'deletion-scheduled', 'deletion-cancelled', 'password-changed'] as const;

describe('mail templates', () => {
  it('every template renders in every locale with a subject and a body', () => {
    for (const locale of MAIL_LOCALES) {
      for (const t of templates) {
        const r = renderAuthMail(t, locale, { code: '123456', newEmail: 'n@x.com', device: 'Pixel', ip: '1.2.3.4', at: '2026-01-01', deleteOn: '2026-02-01T00:00:00.000Z' });
        expect(r.subject.length).toBeGreaterThan(3);
        expect(r.text.length).toBeGreaterThan(10);
        expect(r.text).not.toMatch(/\{(newEmail|device|ip|at|deleteOn)\}/);
      }
    }
  });

  it('puts the code or the link in the message and falls back to English', () => {
    expect(renderAuthMail('verify-email', 'uk', { code: '123456' }).text).toContain('123456');
    expect(renderAuthMail('reset-password', 'de', { link: 'https://app.test/r?token=abc' }).text).toContain('https://app.test/r?token=abc');
    expect(renderAuthMail('verify-email', 'xx', { code: '1' }).subject).toBe('Confirm your email');
    expect(renderAuthMail('verify-email', 'uk', { code: '1' }).subject).not.toBe('Confirm your email');
  });

  it('escapes user-controlled values in HTML', () => {
    const r = renderAuthMail('new-device', 'en', { device: '<script>alert(1)</script>', ip: '"><img src=x>' });
    expect(r.html).not.toContain('<script>');
    expect(r.html).not.toContain('<img');
    expect(r.html).toContain('&lt;script&gt;');
    const e = renderAuthMail('email-changed', 'en', { newEmail: '<b>x</b>@evil.com' });
    expect(e.html).not.toContain('<b>');
  });

  it('drops links that are not http(s)', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'not a url', 'file:///etc/passwd']) {
      const r = renderAuthMail('verify-email', 'en', { link: bad });
      expect(r.text).not.toContain(bad);
      expect(r.html).not.toContain('href');
    }
    expect(renderAuthMail('verify-email', 'en', { link: 'https://a.test/v?token=1&email=a%40b.com' }).html).toContain('href="https://a.test/v?token=1&amp;email=a%40b.com"');
  });
});

describe('mail adapters', () => {
  const msg = (over: Partial<MailMessage> = {}): MailMessage => ({ to: 'a@x.com', template: 'verify-email', locale: 'en', params: { code: '123456' }, ...over });

  it('TemplatedMailPort renders and hands the mail to the transport', async () => {
    const sent: OutgoingMail[] = [];
    await new TemplatedMailPort({ send: async (m) => void sent.push(m) }, 'App <no-reply@x.com>').send(msg());
    expect(sent[0]).toMatchObject({ to: 'a@x.com', from: 'App <no-reply@x.com>', subject: 'Confirm your email' });
    expect(sent[0].text).toContain('123456');
  });

  it('refuses CR/LF in addresses (header injection)', async () => {
    const port = new TemplatedMailPort({ send: async () => undefined }, 'no-reply@x.com');
    await expect(port.send(msg({ to: 'a@x.com\r\nBcc: evil@x.com' }))).rejects.toThrow();
    expect(() => new TemplatedMailPort({ send: async () => undefined }, 'a@x.com\nBcc: b@x.com')).toThrow();
  });

  it('ResendTransport posts JSON with the key and never leaks the response body in errors', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response('{}', { status: 200 }))) as unknown as typeof fetch;
    const mail = { to: 'a@x.com', from: 'f@x.com', subject: 's', text: 't', html: 'h' };
    await new ResendTransport({ apiKey: 're_1', fetch: ok }).send(mail);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer re_1');
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ to: ['a@x.com'], subject: 's' });

    const bad = (async () => new Response('recipient a@x.com rejected', { status: 422 })) as unknown as typeof fetch;
    await expect(new ResendTransport({ apiKey: 're_1', fetch: bad }).send(mail)).rejects.toThrow(/^Resend responded with 422$/);
    expect(() => new ResendTransport({ apiKey: '' })).toThrow();
  });

  it('NodemailerTransport passes the mail to sendMail', async () => {
    const got: unknown[] = [];
    await new NodemailerTransport({ sendMail: async (o) => void got.push(o) }).send({ to: 'a@x.com', from: 'f@x.com', subject: 's', text: 't', html: 'h' });
    expect(got).toEqual([{ to: 'a@x.com', from: 'f@x.com', subject: 's', text: 't', html: 'h' }]);
  });
});
