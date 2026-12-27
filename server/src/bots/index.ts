import { BotCheck, BotCheckInput } from '../ports/bot-check';

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

export interface SiteverifyOptions {
  secret: string;
  /** Скільки чекати відповіді сервісу. За замовчуванням 5 с. */
  timeoutMs?: number;
  /**
   * Що робити, коли сервіс captcha недоступний. За замовчуванням `false`: запит відхиляється (бот не проходить,
   * коли сервіс лежить). `true` пропускає всіх на час збою: обирайте, лише якщо доступність важливіша за захист.
   */
  failOpen?: boolean;
  /** Для тестів. За замовчуванням глобальний `fetch`. */
  fetch?: Fetch;
  /** Окремі `action` приймаємо лише з очікуваним ім'ям (reCAPTCHA v3, Turnstile). */
  checkAction?: boolean;
}

interface SiteverifyResponse {
  success?: boolean;
  score?: number;
  action?: string;
}

/** Спільна частина: POST `secret`, `response`, `remoteip` на `siteverify`. */
abstract class SiteverifyBotCheck implements BotCheck {
  protected abstract readonly endpoint: string;

  constructor(protected readonly o: SiteverifyOptions) {
    if (!o.secret) throw new Error('BotCheck: secret is required');
  }

  /** Додаткові умови над відповіддю сервісу (поріг оцінки тощо). */
  protected accepts(_r: SiteverifyResponse, _input: BotCheckInput): boolean {
    return true;
  }

  async verify(input: BotCheckInput): Promise<boolean> {
    if (!input.token || input.token.length > 4096) return false;
    const body = new URLSearchParams({ secret: this.o.secret, response: input.token });
    if (input.ip) body.set('remoteip', input.ip);
    const doFetch = this.o.fetch ?? (globalThis as { fetch?: Fetch }).fetch;
    if (!doFetch) throw new Error('BotCheck: no fetch available (Node 18+ is required)');

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs ?? 5000);
    try {
      const res = await doFetch(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: ctl.signal,
      });
      if (!res.ok) return this.o.failOpen === true;
      const data = (await res.json()) as SiteverifyResponse;
      return data.success === true && this.accepts(data, input);
    } catch {
      return this.o.failOpen === true;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Cloudflare Turnstile. З `checkAction: true` віджет має віддати `action` з назвою дії (`register`, `login`...). */
export class TurnstileBotCheck extends SiteverifyBotCheck {
  protected readonly endpoint = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
  protected accepts(r: SiteverifyResponse, input: BotCheckInput) {
    return !this.o.checkAction || r.action === input.action;
  }
}

/** hCaptcha. */
export class HcaptchaBotCheck extends SiteverifyBotCheck {
  protected readonly endpoint = 'https://api.hcaptcha.com/siteverify';
}

export interface RecaptchaOptions extends SiteverifyOptions {
  /** reCAPTCHA v3: мінімальна оцінка 0..1. За замовчуванням 0.5. Для v2 лишіть без змін: оцінки там немає. */
  minScore?: number;
}

/** Google reCAPTCHA v2 і v3. */
export class RecaptchaBotCheck extends SiteverifyBotCheck {
  protected readonly endpoint = 'https://www.google.com/recaptcha/api/siteverify';

  constructor(protected readonly ro: RecaptchaOptions) {
    super(ro);
  }

  protected accepts(r: SiteverifyResponse, input: BotCheckInput) {
    if (r.score !== undefined && r.score < (this.ro.minScore ?? 0.5)) return false;
    return !this.o.checkAction || r.action === input.action;
  }
}
