/** Де перевіряємо, що за запитом стоїть людина. */
export type BotAction = 'register' | 'login' | 'forgot' | 'resend' | 'passwordless';

export interface BotCheckInput {
  /** Токен, який віджет captcha видав у клієнті. Може бути відсутній. */
  token: string | undefined;
  action: BotAction;
  ip?: string;
}

/**
 * Перевірка captcha. `true`: людина. Реалізації для Turnstile, hCaptcha і reCAPTCHA лежать у `auth-core/bots`;
 * власну пишіть, якщо у вас інший сервіс чи правила за ризиком.
 */
export interface BotCheck {
  verify(input: BotCheckInput): Promise<boolean>;
}
