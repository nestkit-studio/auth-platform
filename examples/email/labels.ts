import type { MailLocale } from 'auth-platform/mail';

/** Words the design adds around the message: button captions and footer lines. */
export interface MailLabels {
  buttons: { verify: string; reset: string; confirmNew: string; login: string; reauth: string; invitation: string };
  ui: {
    /** Under a button: where to copy the link from. */
    copyLink: string;
    /** "Sent by {brand}". */
    sentBy: string;
    /** "Need help? Write to {support}." */
    help: string;
    /** Before the footer links. */
    reason: string;
  };
}

export const LABELS: Record<MailLocale, MailLabels> = {
  en: {
    buttons: { verify: 'Confirm email', reset: 'Reset password', confirmNew: 'Confirm new email', login: 'Sign in', reauth: 'Confirm', invitation: 'View invitation' },
    ui: { copyLink: 'Button not working? Copy this link into your browser:', sentBy: 'Sent by {brand}', help: 'Need help? Write to {support}.', reason: 'You received this email because of activity on your account.' },
  },
  uk: {
    buttons: { verify: 'Підтвердити пошту', reset: 'Скинути пароль', confirmNew: 'Підтвердити нову пошту', login: 'Увійти', reauth: 'Підтвердити', invitation: 'Переглянути запрошення' },
    ui: { copyLink: 'Кнопка не працює? Скопіюйте це посилання в браузер:', sentBy: 'Надіслано від {brand}', help: 'Потрібна допомога? Напишіть на {support}.', reason: 'Ви отримали цей лист через дію у вашому акаунті.' },
  },
  pl: {
    buttons: { verify: 'Potwierdź e-mail', reset: 'Zresetuj hasło', confirmNew: 'Potwierdź nowy e-mail', login: 'Zaloguj się', reauth: 'Potwierdź', invitation: 'Zobacz zaproszenie' },
    ui: { copyLink: 'Przycisk nie działa? Skopiuj ten link do przeglądarki:', sentBy: 'Wysłane przez {brand}', help: 'Potrzebujesz pomocy? Napisz na {support}.', reason: 'Otrzymujesz tę wiadomość z powodu działania na twoim koncie.' },
  },
  de: {
    buttons: { verify: 'E-Mail bestätigen', reset: 'Passwort zurücksetzen', confirmNew: 'Neue E-Mail bestätigen', login: 'Anmelden', reauth: 'Bestätigen', invitation: 'Einladung ansehen' },
    ui: { copyLink: 'Der Button funktioniert nicht? Kopiere diesen Link in deinen Browser:', sentBy: 'Gesendet von {brand}', help: 'Brauchst du Hilfe? Schreib an {support}.', reason: 'Du erhältst diese E-Mail wegen einer Aktivität in deinem Konto.' },
  },
  cs: {
    buttons: { verify: 'Potvrdit e-mail', reset: 'Obnovit heslo', confirmNew: 'Potvrdit nový e-mail', login: 'Přihlásit se', reauth: 'Potvrdit', invitation: 'Zobrazit pozvánku' },
    ui: { copyLink: 'Tlačítko nefunguje? Zkopírujte tento odkaz do prohlížeče:', sentBy: 'Odesláno od {brand}', help: 'Potřebujete pomoc? Napište na {support}.', reason: 'Tento e-mail jste dostali kvůli činnosti ve vašem účtu.' },
  },
};
