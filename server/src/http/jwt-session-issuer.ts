import { jwtVerify, SignJWT } from 'jose';
import { AuthSession, AuthUser, SessionIssuer } from '../ports/auth-ports';
import { RequestContext } from '../ports/login-audit-store';
import { Rotated, SessionService } from '../sessions/session.service';

export interface JwtSessionOptions {
  /** HS256-секрет, щонайменше 32 символи (256 біт). */
  secret: string;
  issuer?: string;
  audience?: string;
  /** Життя access-токена. За замовчуванням 15 хвилин. */
  accessTtlSeconds?: number;
  /**
   * Перевіряти в сховищі, що сесія ще жива, при кожному запиті: вихід і скасування діють
   * одразу, а не за TTL токена. Ціна: один запит до БД на виклик.
   */
  checkSessionOnVerify?: boolean;
  /** Допуск на розбіжність годинників серверів. За замовчуванням 5 секунд. */
  clockToleranceSeconds?: number;
  now?: () => Date;
}

export interface AccessClaims {
  userId: string;
  /** Ідентифікатор сесії (родини refresh-токенів). */
  sid: string;
}

/** Access = короткий JWT із `sid`, refresh = непрозорий токен з ротацією (SessionService). */
export class JwtSessionIssuer implements SessionIssuer {
  private readonly key: Uint8Array;
  private readonly ttl: number;
  private readonly now: () => Date;

  constructor(
    readonly sessions: SessionService,
    private readonly o: JwtSessionOptions,
  ) {
    if (Buffer.byteLength(o.secret, 'utf8') < 32) throw new Error('JWT secret must be at least 32 bytes');
    this.key = new TextEncoder().encode(o.secret);
    this.ttl = o.accessTtlSeconds ?? 15 * 60;
    this.now = o.now ?? (() => new Date());
  }

  async issue(user: AuthUser, ctx: RequestContext = {}): Promise<AuthSession> {
    return this.tokens(await this.sessions.start(user.id, ctx));
  }

  async refresh(refreshToken: string, ctx: RequestContext = {}): Promise<AuthSession> {
    return this.tokens(await this.sessions.rotate(refreshToken, ctx));
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const { payload } = await jwtVerify(token, this.key, {
      algorithms: ['HS256'],
      // Only tokens this class issued: another HS256 token signed with the same secret (a different `typ`) is refused.
      typ: 'at+jwt',
      issuer: this.o.issuer,
      audience: this.o.audience,
      currentDate: this.now(),
      clockTolerance: this.o.clockToleranceSeconds ?? 5,
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') throw new Error('Malformed token');
    if (this.o.checkSessionOnVerify && !(await this.sessions.isActive(payload.sid))) {
      throw new Error('Session is no longer active');
    }
    return { userId: payload.sub, sid: payload.sid };
  }

  revoke(userId: string, familyId: string): Promise<boolean> {
    return this.sessions.revoke(userId, familyId);
  }

  revokeAll(userId: string): Promise<void> {
    return this.sessions.revokeAll(userId);
  }

  purge(userId: string): Promise<void> {
    return this.sessions.purgeUser(userId);
  }

  private async tokens(r: Rotated): Promise<AuthSession> {
    const iat = Math.floor(this.now().getTime() / 1000);
    let jwt = new SignJWT({ sid: r.familyId })
      .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' })
      .setSubject(r.userId)
      .setIssuedAt(iat)
      .setExpirationTime(iat + this.ttl);
    if (this.o.issuer) jwt = jwt.setIssuer(this.o.issuer);
    if (this.o.audience) jwt = jwt.setAudience(this.o.audience);
    return { accessToken: await jwt.sign(this.key), refreshToken: r.refreshToken };
  }
}
