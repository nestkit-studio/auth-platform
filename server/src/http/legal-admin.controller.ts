import {
  CanActivate,
  Body,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { LegalAdminService } from '../legal/legal-admin.service';
import { AuthExceptionFilter } from './auth-exception.filter';
import { BodyShapeGuard } from './body-shape.guard';
import { AccessTokenGuard, AuthenticatedRequest } from './guards';
import { LegalCreateBody, LegalDraftBody } from './http-dto';
import { AccessClaims } from './jwt-session-issuer';
import { RateLimit, RateLimitGuard } from './rate-limit';

export const LEGAL_ADMIN_AUTHORIZE = Symbol('AUTH_PLATFORM_LEGAL_ADMIN_AUTHORIZE');

/** Хто може вести документи: ваша перевірка ролі за `{ userId }`. Без неї маршрути не підключаються. */
export type LegalAdminAuthorize = (claims: AccessClaims) => boolean | Promise<boolean>;

@Injectable()
export class LegalAdminGuard implements CanActivate {
  constructor(@Inject(LEGAL_ADMIN_AUTHORIZE) private readonly authorize: LegalAdminAuthorize) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const claims = ctx.switchToHttp().getRequest<AuthenticatedRequest>().auth;
    if (!claims || !(await this.authorize(claims))) throw new ForbiddenException({ reason: 'forbidden' });
    return true;
  }
}

const pipe = () => new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true });
const VERSION = new ParseIntPipe();

@Controller('admin/legal')
@UseFilters(AuthExceptionFilter)
@UseGuards(BodyShapeGuard, RateLimitGuard, AccessTokenGuard, LegalAdminGuard)
@UsePipes(pipe())
export class LegalAdminController {
  constructor(private readonly legal: LegalAdminService) {}

  @Get()
  overview() {
    return this.legal.overview();
  }

  @Get('versions')
  versions(@Query('type') type: string, @Query('language') language: string) {
    return this.legal.versions(type, language);
  }

  @Get('documents/:type/:language/:version')
  get(@Param('type') type: string, @Param('language') language: string, @Param('version', VERSION) version: number) {
    return this.legal.get(type, language, version);
  }

  @Post('documents')
  @RateLimit('sensitive')
  create(@Body() b: LegalCreateBody) {
    return this.legal.createDraft(b);
  }

  @Put('documents/:type/:language/:version')
  update(
    @Param('type') type: string,
    @Param('language') language: string,
    @Param('version', VERSION) version: number,
    @Body() b: LegalDraftBody,
  ) {
    return this.legal.updateDraft(type, language, version, b);
  }

  @Post('documents/:type/:language/:version/publish')
  @RateLimit('sensitive')
  @HttpCode(200)
  publish(@Param('type') type: string, @Param('language') language: string, @Param('version', VERSION) version: number) {
    return this.legal.publish(type, language, version);
  }

  @Delete('documents/:type/:language/:version')
  @HttpCode(204)
  async remove(@Param('type') type: string, @Param('language') language: string, @Param('version', VERSION) version: number) {
    await this.legal.removeDraft(type, language, version);
  }
}
