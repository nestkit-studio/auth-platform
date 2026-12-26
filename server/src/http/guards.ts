import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AccessClaims, JwtSessionIssuer } from './jwt-session-issuer';

export interface AuthenticatedRequest {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  auth?: AccessClaims;
}

/** Перевіряє `Authorization: Bearer <access JWT>` і кладе `{ userId, sid }` у `req.auth`. */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(private readonly jwt: JwtSessionIssuer) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header) : null;
    if (!match) throw new UnauthorizedException({ reason: 'unauthorized' });
    try {
      req.auth = await this.jwt.verifyAccess(match[1]);
    } catch {
      throw new UnauthorizedException({ reason: 'unauthorized' });
    }
    return true;
  }
}

/** `@CurrentAuth()` дає `{ userId, sid }` у захищеному хендлері. */
export const CurrentAuth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AccessClaims => ctx.switchToHttp().getRequest<AuthenticatedRequest>().auth!,
);
