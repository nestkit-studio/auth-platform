import { MailMessage, MailTemplate } from '../ports/mail-port';
import { escapeHtml, safeLink } from './html';
import { LABELS } from './labels';
import { MailBlock, renderLayout } from './layout';
import { MailTheme, ResolvedMailTheme, resolveMailTheme } from './theme';

export const MAIL_LOCALES = ['en', 'uk', 'pl', 'de', 'cs'] as const;
export type MailLocale = (typeof MAIL_LOCALES)[number];

export interface Strings {
  verify: { subject: string; code: string; link: string };
  verifyReminder: { subject: string; code: string; link: string };
  loginCode: { subject: string; code: string; link: string };
  reauthCode: { subject: string; code: string; link: string };
  twoFactorOn: { subject: string; body: string };
  twoFactorOff: { subject: string; body: string };
  recoveryUsed: { subject: string; body: string };
  reset: { subject: string; code: string; link: string };
  confirmNew: { subject: string; code: string; link: string };
  changed: { subject: string; body: string };
  device: { subject: string; body: string };
  exists: { subject: string; body: string };
  scheduled: { subject: string; body: string };
  cancelled: { subject: string; body: string };
  passwordChanged: { subject: string; body: string };
  invitation: { subject: string; body: string; open: string };
  ignore: string;
}

const S: Record<MailLocale, Strings> = {
  en: {
    verify: { subject: 'Confirm your email', code: 'Your confirmation code:', link: 'Open this link to confirm your email:' },
    verifyReminder: { subject: 'Please confirm your email', code: 'You have not confirmed your email yet. Your new code:', link: 'You have not confirmed your email yet. Open this link:' },
    loginCode: { subject: 'Your sign-in code', code: 'Your code to sign in:', link: 'Open this link to sign in:' },
    reauthCode: { subject: 'Confirm it is you', code: 'Your code to confirm this action:', link: 'Open this link to confirm this action:' },
    twoFactorOn: { subject: 'Two-step sign-in is on', body: 'Two-step sign-in was turned on for your account. If this was not you, reset your password and contact support right away.' },
    twoFactorOff: { subject: 'Two-step sign-in is off', body: 'Two-step sign-in was turned off for your account. If this was not you, reset your password and contact support right away.' },
    recoveryUsed: { subject: 'A recovery code was used', body: 'A recovery code was used to sign in to your account. {ip}{at}If this was not you, reset your password and turn two-step sign-in off and on again.' },
    reset: { subject: 'Reset your password', code: 'Your password reset code:', link: 'Open this link to reset your password:' },
    confirmNew: { subject: 'Confirm your new email', code: 'Code to confirm your new email address:', link: 'Open this link to confirm your new email address:' },
    changed: { subject: 'Your email was changed', body: 'The email of your account was changed to {newEmail}. If this was not you, contact support right away.' },
    device: { subject: 'New sign-in to your account', body: 'A new device signed in: {device}. {ip}{at}If this was not you, change your password.' },
    exists: { subject: 'You already have an account', body: 'Someone tried to register with this email, but an account already exists. If it was you, sign in or reset your password.' },
    scheduled: { subject: 'Your account will be deleted', body: 'Your account is scheduled for deletion on {deleteOn}. Sign in before then to cancel it. After that date your data cannot be restored.' },
    cancelled: { subject: 'Deletion cancelled', body: 'You signed in, so the deletion of your account was cancelled. If this was not you, change your password now.' },
    passwordChanged: { subject: 'Your password was changed', body: 'The password of your account was changed. {ip}{at}If this was not you, reset your password right away and contact support.' },
    invitation: { subject: 'You were invited', body: '{inviter} invited you to {scopeName} as {role}. The invitation is valid until {expiresAt}.', open: 'Open it in the app to accept or decline:' },
    ignore: 'If you did not request this, ignore this email.',
  },
  uk: {
    verify: { subject: 'Підтвердіть пошту', code: 'Ваш код підтвердження:', link: 'Відкрийте посилання, щоб підтвердити пошту:' },
    verifyReminder: { subject: 'Підтвердіть пошту, будь ласка', code: 'Ви ще не підтвердили пошту. Ваш новий код:', link: 'Ви ще не підтвердили пошту. Відкрийте посилання:' },
    loginCode: { subject: 'Код для входу', code: 'Ваш код для входу:', link: 'Відкрийте посилання, щоб увійти:' },
    reauthCode: { subject: 'Підтвердіть, що це ви', code: 'Ваш код для підтвердження дії:', link: 'Відкрийте посилання, щоб підтвердити дію:' },
    twoFactorOn: { subject: 'Двоетапний вхід увімкнено', body: 'Двоетапний вхід увімкнено для вашого акаунта. Якщо це були не ви, негайно скиньте пароль і напишіть у підтримку.' },
    twoFactorOff: { subject: 'Двоетапний вхід вимкнено', body: 'Двоетапний вхід вимкнено для вашого акаунта. Якщо це були не ви, негайно скиньте пароль і напишіть у підтримку.' },
    recoveryUsed: { subject: 'Використано резервний код', body: 'Для входу в акаунт використано резервний код. {ip}{at}Якщо це були не ви, скиньте пароль і перевстановіть двоетапний вхід.' },
    reset: { subject: 'Скидання пароля', code: 'Ваш код для скидання пароля:', link: 'Відкрийте посилання, щоб скинути пароль:' },
    confirmNew: { subject: 'Підтвердіть нову пошту', code: 'Код для підтвердження нової адреси:', link: 'Відкрийте посилання, щоб підтвердити нову адресу:' },
    changed: { subject: 'Вашу пошту змінено', body: 'Пошту вашого акаунта змінено на {newEmail}. Якщо це були не ви, негайно напишіть у підтримку.' },
    device: { subject: 'Новий вхід в акаунт', body: 'Увійшов новий пристрій: {device}. {ip}{at}Якщо це були не ви, змініть пароль.' },
    exists: { subject: 'Акаунт уже існує', body: 'Хтось спробував зареєструватися з цією поштою, але акаунт уже є. Якщо це були ви, увійдіть або скиньте пароль.' },
    scheduled: { subject: 'Ваш акаунт буде видалено', body: 'Акаунт заплановано до видалення {deleteOn}. Увійдіть до цієї дати, щоб скасувати видалення. Після неї дані відновити неможливо.' },
    cancelled: { subject: 'Видалення скасовано', body: 'Ви увійшли, тож видалення акаунта скасовано. Якщо це були не ви, негайно змініть пароль.' },
    passwordChanged: { subject: 'Пароль змінено', body: 'Пароль вашого акаунта змінено. {ip}{at}Якщо це були не ви, негайно скиньте пароль і напишіть у підтримку.' },
    invitation: { subject: 'Вас запросили', body: '{inviter} запрошує вас до «{scopeName}» з роллю {role}. Запрошення діє до {expiresAt}.', open: 'Відкрийте його в застосунку, щоб прийняти або відхилити:' },
    ignore: 'Якщо ви цього не робили, проігноруйте лист.',
  },
  pl: {
    verify: { subject: 'Potwierdź adres e-mail', code: 'Twój kod potwierdzający:', link: 'Otwórz link, aby potwierdzić adres e-mail:' },
    verifyReminder: { subject: 'Potwierdź adres e-mail', code: 'Nie potwierdzono jeszcze adresu e-mail. Twój nowy kod:', link: 'Nie potwierdzono jeszcze adresu e-mail. Otwórz link:' },
    loginCode: { subject: 'Kod logowania', code: 'Twój kod do logowania:', link: 'Otwórz link, aby się zalogować:' },
    reauthCode: { subject: 'Potwierdź, że to ty', code: 'Twój kod potwierdzający to działanie:', link: 'Otwórz link, aby potwierdzić to działanie:' },
    twoFactorOn: { subject: 'Logowanie dwuetapowe włączone', body: 'Logowanie dwuetapowe zostało włączone dla twojego konta. Jeśli to nie ty, natychmiast zresetuj hasło i skontaktuj się z pomocą.' },
    twoFactorOff: { subject: 'Logowanie dwuetapowe wyłączone', body: 'Logowanie dwuetapowe zostało wyłączone dla twojego konta. Jeśli to nie ty, natychmiast zresetuj hasło i skontaktuj się z pomocą.' },
    recoveryUsed: { subject: 'Użyto kodu zapasowego', body: 'Do zalogowania na twoje konto użyto kodu zapasowego. {ip}{at}Jeśli to nie ty, zresetuj hasło i skonfiguruj logowanie dwuetapowe od nowa.' },
    reset: { subject: 'Resetowanie hasła', code: 'Twój kod do resetowania hasła:', link: 'Otwórz link, aby zresetować hasło:' },
    confirmNew: { subject: 'Potwierdź nowy adres e-mail', code: 'Kod potwierdzający nowy adres e-mail:', link: 'Otwórz link, aby potwierdzić nowy adres e-mail:' },
    changed: { subject: 'Twój adres e-mail został zmieniony', body: 'Adres e-mail konta zmieniono na {newEmail}. Jeśli to nie ty, natychmiast skontaktuj się z pomocą.' },
    device: { subject: 'Nowe logowanie na twoje konto', body: 'Zalogowało się nowe urządzenie: {device}. {ip}{at}Jeśli to nie ty, zmień hasło.' },
    exists: { subject: 'Masz już konto', body: 'Ktoś próbował zarejestrować się na ten adres, ale konto już istnieje. Jeśli to ty, zaloguj się lub zresetuj hasło.' },
    scheduled: { subject: 'Twoje konto zostanie usunięte', body: 'Konto zaplanowano do usunięcia {deleteOn}. Zaloguj się przed tą datą, aby anulować usunięcie. Później danych nie da się przywrócić.' },
    cancelled: { subject: 'Usunięcie anulowane', body: 'Zalogowano się, więc usunięcie konta zostało anulowane. Jeśli to nie ty, natychmiast zmień hasło.' },
    passwordChanged: { subject: 'Hasło zostało zmienione', body: 'Hasło do twojego konta zostało zmienione. {ip}{at}Jeśli to nie ty, natychmiast zresetuj hasło i skontaktuj się z pomocą.' },
    invitation: { subject: 'Masz zaproszenie', body: '{inviter} zaprasza cię do „{scopeName}” z rolą {role}. Zaproszenie jest ważne do {expiresAt}.', open: 'Otwórz je w aplikacji, aby przyjąć lub odrzucić:' },
    ignore: 'Jeśli to nie ty, zignoruj tę wiadomość.',
  },
  de: {
    verify: { subject: 'E-Mail-Adresse bestätigen', code: 'Dein Bestätigungscode:', link: 'Öffne diesen Link, um deine E-Mail-Adresse zu bestätigen:' },
    verifyReminder: { subject: 'Bitte bestätige deine E-Mail-Adresse', code: 'Du hast deine E-Mail-Adresse noch nicht bestätigt. Dein neuer Code:', link: 'Du hast deine E-Mail-Adresse noch nicht bestätigt. Öffne diesen Link:' },
    loginCode: { subject: 'Dein Anmeldecode', code: 'Dein Code zur Anmeldung:', link: 'Öffne diesen Link, um dich anzumelden:' },
    reauthCode: { subject: 'Bestätige, dass du es bist', code: 'Dein Code zur Bestätigung dieser Aktion:', link: 'Öffne diesen Link, um diese Aktion zu bestätigen:' },
    twoFactorOn: { subject: 'Zwei-Schritte-Anmeldung aktiviert', body: 'Für dein Konto wurde die Zwei-Schritte-Anmeldung aktiviert. Wenn du das nicht warst, setze sofort dein Passwort zurück und wende dich an den Support.' },
    twoFactorOff: { subject: 'Zwei-Schritte-Anmeldung deaktiviert', body: 'Für dein Konto wurde die Zwei-Schritte-Anmeldung deaktiviert. Wenn du das nicht warst, setze sofort dein Passwort zurück und wende dich an den Support.' },
    recoveryUsed: { subject: 'Ein Wiederherstellungscode wurde verwendet', body: 'Zur Anmeldung wurde ein Wiederherstellungscode verwendet. {ip}{at}Wenn du das nicht warst, setze dein Passwort zurück und richte die Zwei-Schritte-Anmeldung neu ein.' },
    reset: { subject: 'Passwort zurücksetzen', code: 'Dein Code zum Zurücksetzen des Passworts:', link: 'Öffne diesen Link, um dein Passwort zurückzusetzen:' },
    confirmNew: { subject: 'Neue E-Mail-Adresse bestätigen', code: 'Code zur Bestätigung deiner neuen E-Mail-Adresse:', link: 'Öffne diesen Link, um deine neue E-Mail-Adresse zu bestätigen:' },
    changed: { subject: 'Deine E-Mail-Adresse wurde geändert', body: 'Die E-Mail-Adresse deines Kontos wurde auf {newEmail} geändert. Wenn du das nicht warst, wende dich sofort an den Support.' },
    device: { subject: 'Neue Anmeldung bei deinem Konto', body: 'Ein neues Gerät hat sich angemeldet: {device}. {ip}{at}Wenn du das nicht warst, ändere dein Passwort.' },
    exists: { subject: 'Du hast bereits ein Konto', body: 'Jemand hat versucht, sich mit dieser Adresse zu registrieren, aber es gibt bereits ein Konto. Wenn du das warst, melde dich an oder setze dein Passwort zurück.' },
    scheduled: { subject: 'Dein Konto wird gelöscht', body: 'Dein Konto ist zur Löschung am {deleteOn} vorgemerkt. Melde dich vorher an, um die Löschung abzubrechen. Danach können die Daten nicht wiederhergestellt werden.' },
    cancelled: { subject: 'Löschung abgebrochen', body: 'Du hast dich angemeldet, daher wurde die Löschung deines Kontos abgebrochen. Wenn du das nicht warst, ändere sofort dein Passwort.' },
    passwordChanged: { subject: 'Dein Passwort wurde geändert', body: 'Das Passwort deines Kontos wurde geändert. {ip}{at}Wenn du das nicht warst, setze es sofort zurück und wende dich an den Support.' },
    invitation: { subject: 'Du wurdest eingeladen', body: '{inviter} hat dich zu „{scopeName}“ eingeladen, Rolle: {role}. Die Einladung gilt bis {expiresAt}.', open: 'Öffne sie in der App, um sie anzunehmen oder abzulehnen:' },
    ignore: 'Wenn du das nicht angefordert hast, ignoriere diese E-Mail.',
  },
  cs: {
    verify: { subject: 'Potvrďte e-mail', code: 'Váš potvrzovací kód:', link: 'Otevřete odkaz a potvrďte e-mail:' },
    verifyReminder: { subject: 'Potvrďte prosím svůj e-mail', code: 'Svůj e-mail jste ještě nepotvrdili. Váš nový kód:', link: 'Svůj e-mail jste ještě nepotvrdili. Otevřete odkaz:' },
    loginCode: { subject: 'Přihlašovací kód', code: 'Váš kód pro přihlášení:', link: 'Otevřete odkaz a přihlaste se:' },
    reauthCode: { subject: 'Potvrďte, že jste to vy', code: 'Váš kód pro potvrzení této akce:', link: 'Otevřete odkaz a potvrďte tuto akci:' },
    twoFactorOn: { subject: 'Dvoufázové přihlášení zapnuto', body: 'Pro váš účet bylo zapnuto dvoufázové přihlášení. Pokud jste to nebyli vy, ihned obnovte heslo a kontaktujte podporu.' },
    twoFactorOff: { subject: 'Dvoufázové přihlášení vypnuto', body: 'Pro váš účet bylo vypnuto dvoufázové přihlášení. Pokud jste to nebyli vy, ihned obnovte heslo a kontaktujte podporu.' },
    recoveryUsed: { subject: 'Byl použit záložní kód', body: 'K přihlášení byl použit záložní kód. {ip}{at}Pokud jste to nebyli vy, obnovte heslo a nastavte dvoufázové přihlášení znovu.' },
    reset: { subject: 'Obnovení hesla', code: 'Váš kód pro obnovení hesla:', link: 'Otevřete odkaz a obnovte heslo:' },
    confirmNew: { subject: 'Potvrďte nový e-mail', code: 'Kód pro potvrzení nové e-mailové adresy:', link: 'Otevřete odkaz a potvrďte novou e-mailovou adresu:' },
    changed: { subject: 'Váš e-mail byl změněn', body: 'E-mail vašeho účtu byl změněn na {newEmail}. Pokud jste to nebyli vy, okamžitě kontaktujte podporu.' },
    device: { subject: 'Nové přihlášení k vašemu účtu', body: 'Přihlásilo se nové zařízení: {device}. {ip}{at}Pokud jste to nebyli vy, změňte heslo.' },
    exists: { subject: 'Účet již máte', body: 'Někdo se pokusil registrovat s tímto e-mailem, ale účet už existuje. Pokud jste to byli vy, přihlaste se nebo obnovte heslo.' },
    scheduled: { subject: 'Váš účet bude smazán', body: 'Účet je naplánován ke smazání dne {deleteOn}. Přihlaste se před tímto datem a smazání zrušíte. Poté už data nelze obnovit.' },
    cancelled: { subject: 'Smazání zrušeno', body: 'Přihlásili jste se, takže smazání účtu bylo zrušeno. Pokud jste to nebyli vy, ihned změňte heslo.' },
    passwordChanged: { subject: 'Vaše heslo bylo změněno', body: 'Heslo k vašemu účtu bylo změněno. {ip}{at}Pokud jste to nebyli vy, ihned heslo obnovte a kontaktujte podporu.' },
    invitation: { subject: 'Máte pozvánku', body: '{inviter} vás zve do „{scopeName}“ s rolí {role}. Pozvánka platí do {expiresAt}.', open: 'Otevřete ji v aplikaci, abyste ji přijali nebo odmítli:' },
    ignore: 'Pokud jste o to nežádali, e-mail ignorujte.',
  },
};

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** Your own wording, per language, over the built-in texts: `{ uk: { verify: { subject: 'Вітаємо в MyApp' } } }`. */
export type MailTexts = { [L in MailLocale]?: DeepPartial<Strings> };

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
export function renderAuthMail(template: MailTemplate, locale: string, params: MailMessage['params'], options: MailRenderOptions = {}): RenderedMail {
  const lang = pick(locale);
  const s = merge(S[lang], options.texts?.[lang]);
  const labels = LABELS[lang];
  const theme = resolveMailTheme(options.theme as MailTheme | undefined);
  const link = safeLink(params.link);
  const blocks: MailBlock[] = [];
  let subject = '';

  const paragraph = (text: string): void => void blocks.push({ type: 'paragraph', text });
  const callout = (text: string): void => void blocks.push({ type: 'callout', text });
  const note = (text: string): void => void blocks.push({ type: 'note', text });
  const fill = (text: string) =>
    text
      .replace('{newEmail}', params.newEmail ?? '')
      .replace('{device}', params.device ?? '')
      .replace('{ip}', params.ip ? `IP ${params.ip}. ` : '')
      .replace('{at}', params.at ? `${params.at}. ` : '')
      .replace('{deleteOn}', params.deleteOn ? params.deleteOn.slice(0, 10) : '')
      .replace('{inviter}', params.inviter ?? '')
      .replace('{scopeName}', params.scopeName ?? '')
      .replace('{role}', params.role ?? '')
      .replace('{expiresAt}', params.expiresAt ? params.expiresAt.slice(0, 10) : '');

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
