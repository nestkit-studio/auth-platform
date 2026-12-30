import { MailMessage } from '../ports/mail-port';
import { OutgoingMail, TemplateIdMail, TemplateIdMailPort, TemplatedMailPort } from './adapters';
import { MAIL_CATALOG, MAIL_TEMPLATES } from './catalog';
import { MAIL_COPY, MAIL_LOCALES } from './copy';
import { plainMailRenderer, renderAuthMail } from './plain';

const sample: Required<MailMessage['params']> = {
  code: '482915', link: 'https://app.example.com/go?token=abc', newEmail: 'n@example.com', device: 'Pixel 9', ip: '203.0.113.7', at: '2026-01-15 09:41 UTC',
  deleteOn: '2026-02-14T00:00:00.000Z', inviter: 'anna@example.com', scopeName: 'Our home', role: 'member', expiresAt: '2026-01-22T00:00:00.000Z',
};

describe('the mail contract: what the library asks your email code to send', () => {
  it('lists every template once, with its data', () => {
    expect(MAIL_TEMPLATES.length).toBeGreaterThanOrEqual(16);
    expect(new Set(MAIL_TEMPLATES).size).toBe(MAIL_TEMPLATES.length);
    for (const t of MAIL_TEMPLATES) {
      expect(MAIL_CATALOG[t].when.length).toBeGreaterThan(10);
      for (const p of MAIL_CATALOG[t].params) expect(Object.keys(sample)).toContain(p);
    }
  });

  it('a secret email has a code or a link, and only the secret ones do', () => {
    for (const t of MAIL_TEMPLATES) {
      const { params, secret } = MAIL_CATALOG[t];
      expect(params.includes('code') || params.includes('link')).toBe(secret || t === 'invitation');
    }
  });

  it('every email is worded in every language, and the plain renderer needs only the data the catalog promises', () => {
    for (const locale of MAIL_LOCALES) {
      expect(Object.keys(MAIL_COPY[locale]).sort()).toEqual(Object.keys(MAIL_COPY.en).sort());
      for (const t of MAIL_TEMPLATES) {
        const only: MailMessage['params'] = Object.fromEntries(MAIL_CATALOG[t].params.map((p) => [p, sample[p]]));
        // a secret goes out as a code or as a link: try each
        const variants = MAIL_CATALOG[t].secret ? [{ ...only, link: undefined }, { ...only, code: undefined }] : [only];
        for (const params of variants) {
          const r = renderAuthMail(t, locale, params);
          expect(r.subject.length).toBeGreaterThan(3);
          expect(r.text.length).toBeGreaterThan(10);
          expect(r.text).not.toMatch(/\{\w+\}/);
          expect(r.html).not.toMatch(/\{\w+\}/);
        }
      }
    }
  });
});

describe('the plain renderer', () => {
  it('is unstyled: no brand, no images, no stylesheet', () => {
    const r = plainMailRenderer({ to: 'a@example.com', template: 'verify-email', locale: 'en', params: { code: '482915' } });
    expect(r.html).not.toMatch(/<img|<style|<table|<html/i);
    expect(r.text).toContain('482915');
  });
});

describe('TemplatedMailPort', () => {
  const message: MailMessage = { to: 'b@example.com', template: 'verify-email', locale: 'en', params: { code: '482915' } };

  it('uses the renderer you give it, and only that', async () => {
    const sent: OutgoingMail[] = [];
    const render = jest.fn(() => ({ subject: 'Welcome', text: 'text', html: '<b>mine</b>' }));
    await new TemplatedMailPort({ send: async (m) => void sent.push(m) }, 'My App <no-reply@example.com>', render).send(message);
    expect(render).toHaveBeenCalledWith(message);
    expect(sent[0]).toEqual({ to: 'b@example.com', from: 'My App <no-reply@example.com>', subject: 'Welcome', text: 'text', html: '<b>mine</b>' });
  });

  it('falls back to the plain renderer when you give none', async () => {
    const sent: OutgoingMail[] = [];
    await new TemplatedMailPort({ send: async (m) => void sent.push(m) }, 'a@example.com').send(message);
    expect(sent[0]!.text).toContain('482915');
  });

  it('refuses a subject with a line break from a renderer: that would add headers', async () => {
    const port = new TemplatedMailPort({ send: async () => undefined }, 'a@example.com', () => ({ subject: 'Hi\r\nBcc: evil@example.com', text: 't', html: 'h' }));
    await expect(port.send(message)).rejects.toThrow();
  });

  it('still refuses a recipient with a line break', async () => {
    await expect(new TemplatedMailPort({ send: async () => undefined }, 'a@example.com').send({ ...message, to: 'a@example.com\r\nBcc: x@y.z' })).rejects.toThrow();
  });
});

describe('TemplateIdMailPort: the template lives in your email service', () => {
  const run = async (port: TemplateIdMailPort, m: MailMessage) => port.send(m);

  it('names the template and hands over plain data only', async () => {
    const got: TemplateIdMail[] = [];
    const port = new TemplateIdMailPort((t, l) => `${t}:${l}`, async (m) => void got.push(m));
    await run(port, { to: 'b@example.com', template: 'new-device', locale: 'uk', params: { device: '<b>Pixel</b>', ip: '203.0.113.7', at: '' } });
    expect(got[0]).toEqual({ to: 'b@example.com', templateId: 'new-device:uk', locale: 'uk', variables: { device: '<b>Pixel</b>', ip: '203.0.113.7' } });
  });

  it('accepts a map of ids and fails loudly for a template it does not know', async () => {
    const got: TemplateIdMail[] = [];
    const port = new TemplateIdMailPort({ 'verify-email': 'tmpl_1' }, async (m) => void got.push(m));
    await run(port, { to: 'b@example.com', template: 'verify-email', locale: 'en', params: { code: '1' } });
    expect(got[0]!.templateId).toBe('tmpl_1');
    await expect(run(port, { to: 'b@example.com', template: 'reset-password', locale: 'en', params: { code: '1' } })).rejects.toThrow(/reset-password/);
  });

  it('refuses a recipient with a line break and passes service errors through', async () => {
    const port = new TemplateIdMailPort(() => 'x', async () => {
      throw new Error('service down');
    });
    await expect(run(port, { to: 'a@example.com\nBcc: x', template: 'verify-email', locale: 'en', params: {} })).rejects.toThrow();
    await expect(run(port, { to: 'a@example.com', template: 'verify-email', locale: 'en', params: {} })).rejects.toThrow('service down');
  });
});
