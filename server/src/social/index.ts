import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, importPKCS8, jwtVerify, JWTVerifyGetKey, SignJWT } from 'jose';
import {
  AppleAuthClient,
  SocialProfile,
  SocialProvider,
  SocialTokenStore,
  SocialVerifier,
  SocialVerifyOptions,
} from '../ports/auth-ports';

export interface JwtVerifierOptions {
  /** Client ID (Google) або bundle/service ID (Apple): усі, чиї токени приймаємо. */
  audiences: string[];
  /** Для тестів: власний набір ключів замість віддаленого. */
  keys?: JWTVerifyGetKey;
  /**
   * Вимагати nonce: токен без нього відхиляється. Захищає від повтору перехопленого
   * id-токена. Apple: так за замовчуванням, Google: ні (плагін не завжди його підтримує).
   */
  requireNonce?: boolean;
}

abstract class OidcVerifier implements SocialVerifier {
  protected abstract readonly issuers: string[];
  protected abstract readonly jwksUrl: string;
  /** `sha256`: токен містить hex від SHA-256 сирого nonce (так працює Apple). */
  protected abstract readonly nonceMode: 'plain' | 'sha256';
  protected abstract readonly defaultRequireNonce: boolean;
  private keys?: JWTVerifyGetKey;

  constructor(private readonly options: JwtVerifierOptions) {
    if (options.audiences.length === 0) throw new Error('At least one audience is required');
    this.keys = options.keys;
  }

  async verify(idToken: string, opts: SocialVerifyOptions = {}): Promise<SocialProfile> {
    this.keys ??= createRemoteJWKSet(new URL(this.jwksUrl));
    const { payload } = await jwtVerify(idToken, this.keys, {
      // Both providers sign with RS256. Pinning it closes algorithm-confusion tricks even if a key set ever held other key types.
      algorithms: ['RS256'],
      issuer: this.issuers,
      audience: this.options.audiences,
    });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
      throw new Error('ID token has no sub or email');
    }

    const require = this.options.requireNonce ?? this.defaultRequireNonce;
    if (opts.nonce !== undefined || require) {
      if (opts.nonce === undefined) throw new Error('Nonce is required');
      const expected = this.nonceMode === 'sha256' ? createHash('sha256').update(opts.nonce).digest('hex') : opts.nonce;
      if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, expected)) {
        throw new Error('Nonce mismatch');
      }
    }
    return {
      providerUserId: payload.sub,
      email: payload.email,
      // Apple віддає булеве значення рядком "true".
      emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      name: typeof payload.name === 'string' ? payload.name : undefined,
    };
  }
}

export class GoogleVerifier extends OidcVerifier {
  protected readonly issuers = ['https://accounts.google.com', 'accounts.google.com'];
  protected readonly jwksUrl = 'https://www.googleapis.com/oauth2/v3/certs';
  protected readonly nonceMode = 'plain' as const;
  protected readonly defaultRequireNonce = false;
}

export class AppleVerifier extends OidcVerifier {
  protected readonly issuers = ['https://appleid.apple.com'];
  protected readonly jwksUrl = 'https://appleid.apple.com/auth/keys';
  protected readonly nonceMode = 'sha256' as const;
  protected readonly defaultRequireNonce = true;
}

export interface AppleOAuthOptions {
  teamId: string;
  keyId: string;
  /** Bundle ID (нативний вхід) або Service ID (веб). Той самий, що й audience у верифікаторі. */
  clientId: string;
  /** Вміст .p8 ключа (PKCS8 PEM) з Apple Developer. */
  privateKeyPem: string;
  fetch?: typeof fetch;
}

/** Обмін authorizationCode і відкликання refresh-токена Apple (вимога App Store 5.1.1(v)). */
export class AppleOAuthClient implements AppleAuthClient {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly o: AppleOAuthOptions) {
    this.fetchFn = o.fetch ?? fetch;
  }

  async exchangeCode(authorizationCode: string): Promise<{ refreshToken: string }> {
    const res = await this.post('https://appleid.apple.com/auth/token', {
      grant_type: 'authorization_code',
      code: authorizationCode,
    });
    const json = (await res.json()) as { refresh_token?: string };
    if (!json.refresh_token) throw new Error('Apple returned no refresh token');
    return { refreshToken: json.refresh_token };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.post('https://appleid.apple.com/auth/revoke', {
      token: refreshToken,
      token_type_hint: 'refresh_token',
    });
  }

  private async post(url: string, params: Record<string, string>): Promise<Response> {
    const body = new URLSearchParams({
      client_id: this.o.clientId,
      client_secret: await this.clientSecret(),
      ...params,
    });
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Apple request failed: ${res.status}`);
    return res;
  }

  private async clientSecret(): Promise<string> {
    const key = await importPKCS8(this.o.privateKeyPem, 'ES256');
    return new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: this.o.keyId })
      .setIssuer(this.o.teamId)
      .setSubject(this.o.clientId)
      .setAudience('https://appleid.apple.com')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key);
  }
}

/**
 * Шифрує refresh-токени провайдерів (AES-256-GCM) перед записом у будь-яке сховище:
 * витік бази не дає доступу до акаунтів Apple. Ключ: 32 байти, у base64.
 */
export class EncryptingSocialTokenStore implements SocialTokenStore {
  private readonly key: Buffer;

  constructor(
    private readonly inner: SocialTokenStore,
    keyBase64: string,
  ) {
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32) throw new Error('Encryption key must be 32 bytes (base64)');
  }

  save(userId: string, provider: SocialProvider, refreshToken: string): Promise<void> {
    return this.inner.save(userId, provider, this.encrypt(refreshToken, `${userId}:${provider}`));
  }

  async get(userId: string, provider: SocialProvider): Promise<string | null> {
    const raw = await this.inner.get(userId, provider);
    return raw === null ? null : this.decrypt(raw, `${userId}:${provider}`);
  }

  delete(userId: string, provider: SocialProvider): Promise<void> {
    return this.inner.delete(userId, provider);
  }

  /** Формат: v1.<iv>.<tag>.<ciphertext>; userId:provider входить у AAD, тож запис не підмінити іншому. */
  private encrypt(plain: string, aad: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(aad));
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join('.');
  }

  private decrypt(stored: string, aad: string): string {
    const [v, iv, tag, data] = stored.split('.');
    if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unknown token format');
    const d = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  }
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
