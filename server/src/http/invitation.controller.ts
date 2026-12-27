import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, UseFilters, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { InvitationError, InvitationService } from '../invitations/invitation.service';
import { AuthExceptionFilter } from './auth-exception.filter';
import { BodyShapeGuard } from './body-shape.guard';
import { AccessTokenGuard, CurrentAuth } from './guards';
import { AccessClaims } from './jwt-session-issuer';
import { RateLimit, RateLimitGuard } from './rate-limit';

const pipe = () => new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true });
const ID = /^[\w-]{1,64}$/;

export class CreateInvitationBody {
  @IsString() @Matches(/^[\w.-]{1,40}$/) scopeType!: string;
  @IsString() @Matches(ID) scopeId!: string;
  @IsEmail() @MaxLength(255) email!: string;
  @IsString() @IsNotEmpty() @Matches(/^[\w.-]{1,40}$/) role!: string;
}

export class ScopeQuery {
  @IsString() @Matches(/^[\w.-]{1,40}$/) scopeType!: string;
  @IsString() @Matches(ID) scopeId!: string;
}

const serialize = <T extends { expiresAt: Date; createdAt: Date; lastEmailedAt: Date | null; respondedAt: Date | null }>(i: T) => ({
  ...i,
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
  lastEmailedAt: i.lastEmailedAt?.toISOString() ?? null,
  respondedAt: i.respondedAt?.toISOString() ?? null,
});

const checkId = (id: string) => {
  if (!ID.test(id)) throw new InvitationError('invitation_not_found');
  return id;
};

/**
 * `/invitations` (для тих, хто керує об'єктом) і `/me/invitations` (для адресата).
 * Підключається в `AuthHttpModule`, коли передано `invitations: true`.
 */
@Controller()
@UseFilters(AuthExceptionFilter)
@UseGuards(BodyShapeGuard, RateLimitGuard, AccessTokenGuard)
@UsePipes(pipe())
export class InvitationController {
  constructor(@Inject(InvitationService) private readonly invitations: InvitationService) {}

  @Post('invitations')
  @RateLimit('invite')
  async create(@CurrentAuth() a: AccessClaims, @Body() b: CreateInvitationBody) {
    return serialize(await this.invitations.create({ scope: { type: b.scopeType, id: b.scopeId }, email: b.email, role: b.role }, a.userId));
  }

  @Get('invitations')
  async list(@CurrentAuth() a: AccessClaims, @Query() q: ScopeQuery) {
    return (await this.invitations.listForScope({ type: q.scopeType, id: q.scopeId }, a.userId)).map(serialize);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  async cancel(@CurrentAuth() a: AccessClaims, @Param('id') id: string) {
    await this.invitations.cancel(checkId(id), a.userId);
  }

  @Get('me/invitations')
  async mine(@CurrentAuth() a: AccessClaims) {
    return (await this.invitations.listMine(a.userId)).map(serialize);
  }

  @Post('me/invitations/:id/accept')
  @RateLimit('invite')
  @HttpCode(200)
  async accept(@CurrentAuth() a: AccessClaims, @Param('id') id: string) {
    return serialize(await this.invitations.accept(checkId(id), a.userId));
  }

  @Post('me/invitations/:id/decline')
  @RateLimit('invite')
  @HttpCode(204)
  async decline(@CurrentAuth() a: AccessClaims, @Param('id') id: string) {
    await this.invitations.decline(checkId(id), a.userId);
  }
}
