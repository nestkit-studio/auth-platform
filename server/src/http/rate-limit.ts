import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/** Лічильник запитів у вікні. Для кількох інстансів реалізуйте на Redis/БД. */
export interface RateLimitStore {
  /**
   * Рахує запит і повертає, скільки їх у поточному вікні разом із цим. Можна повернути й
   * `{ count, resetInMs }`: тоді клієнт отримає точний `Retry-After`.
   */
  hit(key: string, windowMs: number, now: number): Promise<number | { count: number; resetInMs: number }>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly windows = new Map<string, { start: number; count: number }>();

  /** `maxKeys` bounds memory: a flood of distinct addresses cannot grow the map without limit. */
  constructor(private readonly maxKeys = 50_000) {}

  async hit(key: string, windowMs: number, now: number): Promise<{ count: number; resetInMs: number }> {
    if (this.windows.size > this.maxKeys / 2) {
      for (const [k, w] of this.windows) if (now - w.start >= windowMs) this.windows.delete(k);
    }
    // Still full of live windows: drop the oldest ones (a Map keeps insertion order) rather than refuse service or grow.
    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next().value;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
    const w = this.windows.get(key);
    if (!w || now - w.start >= windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      return { count: 1, resetInMs: windowMs };
    }
    return { count: ++w.count, resetInMs: windowMs - (now - w.start) };
  }
}

/**
 * The bucket an address is counted in. An IPv6 user owns a whole /64 (billions of addresses), so counting each /128 would let one
 * machine dodge every limit by rotating addresses: IPv6 is bucketed by its /64. IPv4-mapped IPv6 counts as the IPv4 address.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('%')[0]!.split('::', 2);
  const hasGap = ip.includes('::');
  const left = head ? head.split(':') : [];
  const right = hasGap && tail ? tail.split(':') : [];
  const groups = hasGap ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  if (groups.length !== 8) return ip;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

/** Ліміти за IP. Підібрані під ручне введення людиною, не під ботів. */
export const DEFAULT_RATE_LIMITS: Record<string, RateLimitRule> = {
  login: { limit: 10, windowMs: 60_000 },
  register: { limit: 5, windowMs: 60_000 },
  social: { limit: 20, windowMs: 60_000 },
  verify: { limit: 10, windowMs: 60_000 },
  resend: { limit: 5, windowMs: 10 * 60_000 },
  forgot: { limit: 5, windowMs: 10 * 60_000 },
  passwordless: { limit: 5, windowMs: 10 * 60_000 },
  reset: { limit: 10, windowMs: 60_000 },
  refresh: { limit: 30, windowMs: 60_000 },
  sensitive: { limit: 10, windowMs: 60_000 },
  consent: { limit: 30, windowMs: 60_000 },
  invite: { limit: 30, windowMs: 60_000 },
};

export const RATE_LIMIT_STORE = Symbol('AUTH_PLATFORM_RATE_LIMIT_STORE');
export const RATE_LIMIT_RULES = Symbol('AUTH_PLATFORM_RATE_LIMIT_RULES');
const META = 'auth-platform:rate-limit';

/** `@RateLimit('login')`: правило береться з `DEFAULT_RATE_LIMITS` або з налаштувань модуля. */
export const RateLimit = (rule: keyof typeof DEFAULT_RATE_LIMITS | string) => SetMetadata(META, rule);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(RATE_LIMIT_RULES) private readonly rules: Record<string, RateLimitRule>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const name = this.reflector.get<string | undefined>(META, ctx.getHandler());
    const rule = name ? this.rules[name] : undefined;
    if (!rule) return true;
    const req = ctx.switchToHttp().getRequest<{ ip?: string }>();
    const hit = await this.store.hit(`${name}:${clientKey(req.ip)}`, rule.windowMs, Date.now());
    const { count, resetInMs } = typeof hit === 'number' ? { count: hit, resetInMs: rule.windowMs } : hit;
    if (count > rule.limit) {
      throw new HttpException({ reason: 'rate_limited', retryAfter: Math.max(1, Math.ceil(resetInMs / 1000)) }, 429, { cause: 'rate limit' });
    }
    return true;
  }
}
