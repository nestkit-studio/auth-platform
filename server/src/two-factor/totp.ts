import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160-бітний секрет, як радить RFC 4226. */
export function newSecret(): Buffer {
  return randomBytes(20);
}

export const STEP_SECONDS = 30;
export const stepOf = (at: Date) => Math.floor(at.getTime() / 1000 / STEP_SECONDS);

/** RFC 6238 (HMAC-SHA1, 6 цифр): сумісно з Google Authenticator, Authy, 1Password та іншими. */
export function totpAt(secret: Buffer, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(counter).digest();
  const offset = h[h.length - 1] & 0x0f;
  const bin = ((h[offset] & 0x7f) << 24) | (h[offset + 1] << 16) | (h[offset + 2] << 8) | h[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * Крок, на якому збігся код, у вікні ±`window` кроків від `now`, або `null`. Усі кроки вікна перевіряються порівнянням
 * сталого часу й без раннього виходу, щоб час відповіді не видавав, який саме крок підійшов.
 */
export function matchTotp(secret: Buffer, code: string, now: Date, window = 1, digits = 6): number | null {
  if (!new RegExp(`^\\d{${digits}}$`).test(code)) return null;
  const given = Buffer.from(code);
  const current = stepOf(now);
  let found: number | null = null;
  for (let d = -window; d <= window; d++) {
    const step = current + d;
    if (step >= 0 && timingSafeEqual(given, Buffer.from(totpAt(secret, step, digits))) && found === null) found = step;
  }
  return found;
}

export function otpauthUri(issuer: string, account: string, secretBase32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}
