# Emails: the library sends events, your project owns the look

The library decides **when** an email goes out and **what data it carries** (a code, a link, a device name). It does not decide how the email looks: logo, colours,
layout, tone and wording belong to your project, per app. The library talks to your email code through one small interface:

```ts
interface MailPort { send(message: { to: string; template: MailTemplate; locale: string; params: {...} }): Promise<void> }
```

`template` is one of the ids below, `locale` is the person's language (`en`, `uk`, `pl`, `de`, `cs` for the built-in wording), `params` is the data. Implement `MailPort`
however you like; here are the three usual ways.

## 1. Your own templates in your project (React Email, MJML, Handlebars, anything)

```ts
import { TemplatedMailPort, ResendTransport } from 'auth-platform/mail';

const mail = new TemplatedMailPort(
  new ResendTransport({ apiKey }),            // or NodemailerTransport
  'My App <no-reply@example.com>',
  (m) => myTemplates.render(m),               // returns { subject, text, html }
);
```

`TemplatedMailPort` only connects your renderer to a transport (and refuses line breaks in addresses and subjects). Write the renderer in whatever your project already uses for emails.
`MAIL_CATALOG` tells you each template's data, so you can check that none is missing:

```ts
import { MAIL_TEMPLATES } from 'auth-platform/mail';
it('has a template for every email the library sends', () => { for (const t of MAIL_TEMPLATES) expect(render({ to: 'a@b.c', template: t, locale: 'en', params })).toBeDefined(); });
```

The default wording in five languages is available as data (`MAIL_COPY`, `fillMailCopy`) if you want to start from it; you do not have to.

## 2. Templates in your email service (Resend, Postmark, SendGrid, Mailgun, Brevo)

When designers edit templates in the service's own editor, let it hold them:

```ts
import { TemplateIdMailPort } from 'auth-platform/mail';

const mail = new TemplateIdMailPort(
  (template, locale) => `${template}-${locale}`,                 // or a map { 'verify-email': 'tmpl_123', ... }
  (m) => resend.emails.send({ from, to: m.to, template: { id: m.templateId, variables: m.variables } }),
);
```

`variables` are only the values the email carries (`code`, `link`, `newEmail`, `device`, `ip`, `at`, `deleteOn`, `inviter`, `scopeName`, `role`, `expiresAt`), as plain strings. Most services escape variables
in their templates; check yours does, because `device` and `inviter` come from other people.

## 3. Start from the example design

`examples/email/` in the repository is a complete, tested email design written as ordinary code: a card with a logo or wordmark, a button for links, a large box for codes, a callout for
security notices, a footer with your support address and postal line, phone and dark-mode friendly, with a plain-text version. It is **not** part of the package: copy the folder into your project and
change it (colours, fonts, wording, layout), then pass it as the renderer:

```ts
import { designedMailRenderer } from './email/render';          // your copy

new TemplatedMailPort(transport, 'My App <no-reply@example.com>',
  designedMailRenderer({ theme: { brandName: 'My App', logoUrl: 'https://cdn.example.com/mail-logo.png', colors: { primary: '#0f766e' }, supportEmail: 'help@example.com' } }));
```

Preview every email in a browser while you adjust it: `npm run mail:preview -- theme.json en uk` writes `.mail-preview/index.html`. Change the import `auth-platform/mail` in the copied files if your project
resolves the package differently.

## Without any of this

`TemplatedMailPort(transport, from)` with no renderer uses `plainMailRenderer`: unstyled paragraphs, no brand. It is meant for development and tests so the whole flow works before you have a design;
do not ship it as your emails.

## The emails

| Template | When | Data | Notes |
|---|---|---|---|
| `verify-email` | After registration, and when the person asks to resend the confirmation | code, link | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `verify-reminder` | A reminder rule: the email is still unconfirmed after a while | code, link | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `login-code` | Passwordless sign-in: the person asked for a code or link | code, link | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `reauth-code` | A sensitive action by an account without a password: proof by emailed code | code, link | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `reset-password` | The person asked to reset their password | code, link | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `confirm-new-email` | Sent to the NEW address when the email is being changed | code, link, newEmail | a one-time secret: show the code in a large box or the link behind a button; say "ignore this if you did not ask" |
| `email-changed` | Sent to the OLD address after the email was changed | newEmail | a security notice: make it stand out and say what to do if it was not them |
| `new-device` | A sign-in from a device that has not been seen before | device, ip, at | a security notice: make it stand out and say what to do if it was not them |
| `password-changed` | After a password change, reset, or the first password of a social account | ip, at | a security notice: make it stand out and say what to do if it was not them |
| `two-factor-enabled` | Two-step sign-in was turned on | — | — |
| `two-factor-disabled` | Two-step sign-in was turned off | — | a security notice: make it stand out and say what to do if it was not them |
| `recovery-code-used` | A two-step recovery code was used to sign in | ip, at | a security notice: make it stand out and say what to do if it was not them |
| `deletion-scheduled` | Account deletion was scheduled; signing in before the date cancels it | deleteOn | a security notice: make it stand out and say what to do if it was not them |
| `deletion-cancelled` | Signing in cancelled a scheduled deletion | — | — |
| `account-exists` | Someone tried to register with an address that already has an account (only with `hideRegisteredEmails`) | — | — |
| `invitation` | Someone invited the address to a home, family or team | inviter, scopeName, role, expiresAt, link | — |

A secret email carries `code` **or** `link`, never both, depending on whether your `AuthService` runs in "code" or "link" mode.

## Rules for your templates

- Treat every `params` value as untrusted text: escape it for HTML (`escapeHtml` is exported), never put it in an attribute or a URL without encoding. `device` and `inviter` are chosen by other people.
- Show only `http` and `https` links (`safeLink` is exported). The links come from your own configuration, but check anyway.
- Never put a code or link in a subject line, a preview text that a notification screen may show on a locked phone, or an analytics event.
- Tell the person what to do if they did not ask (every secret email should say it), and in security notices say how to secure the account.
- Send from a domain with SPF, DKIM and DMARC set up, and keep the logo and links on your own domain: a well-designed email from an unauthenticated domain lands in spam.
- Test in Gmail, Outlook and Apple Mail (a service such as Litmus shows them all); Outlook is the one that breaks layouts.
