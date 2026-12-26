import { createRemoteJWKSet, jwtVerify, JWTVerifyGetKey } from 'jose';
import { SocialProfile, SocialVerifier } from '../ports/auth-ports';

export interface JwtVerifierOptions {
  /** Client ID (Google) або bundle/service ID (Apple): усі, чиї токени приймаємо. */
  audiences: string[];
  /** Для тестів: власний набір ключів замість віддаленого. */
  keys?: JWTVerifyGetKey;
}

abstract class OidcVerifier implements SocialVerifier {
  protected abstract readonly issuers: string[];
  protected abstract readonly jwksUrl: string;
  private keys?: JWTVerifyGetKey;

  constructor(private readonly options: JwtVerifierOptions) {
    if (options.audiences.length === 0) throw new Error('At least one audience is required');
    this.keys = options.keys;
  }

  async verify(idToken: string): Promise<SocialProfile> {
    this.keys ??= createRemoteJWKSet(new URL(this.jwksUrl));
    const { payload } = await jwtVerify(idToken, this.keys, {
      issuer: this.issuers,
      audience: this.options.audiences,
    });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
      throw new Error('ID token has no sub or email');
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
}

export class AppleVerifier extends OidcVerifier {
  protected readonly issuers = ['https://appleid.apple.com'];
  protected readonly jwksUrl = 'https://appleid.apple.com/auth/keys';
}
