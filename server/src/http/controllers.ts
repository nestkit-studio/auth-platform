import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AuthService, ReauthProof } from '../auth/auth.service';
import { renderLegalPage } from '../legal/legal-html';
import { toPlainParagraphs } from '../legal/legal-content';
import { ConsentService, consentSubject } from '../consent/consent.service';
import { LegalService } from '../legal/legal.service';
import { LegalDocumentRecord } from '../ports/legal-store';
import { RequestContext } from '../ports/login-audit-store';
import { AuthExceptionFilter } from './auth-exception.filter';
import { BodyShapeGuard } from './body-shape.guard';
import { AccessTokenGuard, AuthenticatedRequest, CurrentAuth } from './guards';
import {
  AcceptTermsBody,
  ChangeEmailBody,
  ChangePasswordBody,
  ConfirmEmailBody,
  ConsentChoicesBody,
  EmailBody,
  isValidVersions,
  LoginBody,
  LoginCodeRequestBody,
  LoginCodeVerifyBody,
  RefreshBody,
  RegisterBody,
  ReauthBody,
  ResetPasswordBody,
  SetPasswordBody,
  TwoFactorEnableBody,
  TwoFactorLoginBody,
  SocialBody,
  UpdateProfileBody,
  VerifyEmailBody,
  VerifyResetCodeBody,
} from './http-dto';
import { AccessClaims, JwtSessionIssuer } from './jwt-session-issuer';
import { RateLimit, RateLimitGuard } from './rate-limit';

const pipe = () =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: true });

const header = (req: AuthenticatedRequest, name: string, max: number): string | undefined => {
  const v = req.headers[name];
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined;
};

/** IP беремо з `req.ip`: за проксі в Nest має бути увімкнено `trust proxy`, інакше всі запити з однієї адреси. */
export function contextOf(req: AuthenticatedRequest): RequestContext {
  return {
    ip: req.ip,
    userAgent: header(req, 'user-agent', 512),
    deviceId: header(req, 'x-device-id', 191),
    deviceName: header(req, 'x-device-name', 191),
    captchaToken: header(req, 'x-captcha-token', 4096),
  };
}

function versionsOrThrow(v: unknown): Record<string, number> | undefined {
  if (v === undefined) return undefined;
  if (!isValidVersions(v)) throw new BadRequestException({ reason: 'validation' });
  return v;
}

function proofOf(body: ReauthBody): ReauthProof {
  return { password: body.password, social: body.social, emailCode: body.emailCode, twoFactorCode: body.twoFactorCode };
}

@Controller('auth')
@UseFilters(AuthExceptionFilter)
@UseGuards(BodyShapeGuard, RateLimitGuard)
@UsePipes(pipe())
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly jwt: JwtSessionIssuer,
  ) {}

  @Post('register')
  @RateLimit('register')
  @HttpCode(204)
  async register(@Body() b: RegisterBody, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.register(
      { email: b.email, password: b.password, locale: b.locale, acceptedVersions: versionsOrThrow(b.acceptedVersions) },
      contextOf(req),
    );
  }

  @Post('login')
  @RateLimit('login')
  @HttpCode(200)
  login(@Body() b: LoginBody, @Req() req: AuthenticatedRequest) {
    return this.auth.login(b, contextOf(req));
  }

  /** Вхід без пароля: крок 1. Повертає 204 для будь-якої пошти. Маршрут є завжди, але без `passwordless` дає 404. */
  @Post('login-code')
  @RateLimit('passwordless')
  @HttpCode(204)
  async loginCode(@Body() b: LoginCodeRequestBody, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.requestLoginCode(b.email, contextOf(req), b.locale);
  }

  @Post('login-code/verify')
  @RateLimit('verify')
  @HttpCode(200)
  loginCodeVerify(@Body() b: LoginCodeVerifyBody, @Req() req: AuthenticatedRequest) {
    const input = { acceptedVersions: versionsOrThrow(b.acceptedVersions), locale: b.locale };
    if (b.token && !b.email && !b.code) return this.auth.loginWithToken(b.token, input, contextOf(req));
    if (b.email && b.code && !b.token) return this.auth.loginWithCode(b.email, b.code, input, contextOf(req));
    throw new BadRequestException({ reason: 'validation' });
  }

  /** Крок 2 входу з 2FA: `challenge` із відповіді `two_factor_required` і код. */
  @Post('2fa')
  @RateLimit('verify')
  @HttpCode(200)
  twoFactor(@Body() b: TwoFactorLoginBody, @Req() req: AuthenticatedRequest) {
    return this.auth.completeTwoFactor(b.challenge, b.code, contextOf(req));
  }

  @Post('verify-email')
  @RateLimit('verify')
  @HttpCode(200)
  verifyEmail(@Body() b: VerifyEmailBody, @Req() req: AuthenticatedRequest) {
    if (b.token && !b.email && !b.code) return this.auth.verifyEmailWithToken(b.token, contextOf(req));
    if (b.email && b.code && !b.token) return this.auth.verifyEmailWithCode(b.email, b.code, contextOf(req));
    throw new BadRequestException({ reason: 'validation' });
  }

  @Post('resend-verification')
  @RateLimit('resend')
  @HttpCode(204)
  async resend(@Body() b: EmailBody, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.resendVerification(b.email, contextOf(req));
  }

  @Post('forgot-password')
  @RateLimit('forgot')
  @HttpCode(204)
  async forgot(@Body() b: EmailBody, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.forgotPassword(b.email, contextOf(req));
  }

  @Post('verify-reset-code')
  @RateLimit('verify')
  @HttpCode(200)
  async verifyResetCode(@Body() b: VerifyResetCodeBody) {
    return { resetToken: await this.auth.verifyResetCode(b.email, b.code) };
  }

  @Post('reset-password')
  @RateLimit('reset')
  @HttpCode(204)
  async reset(@Body() b: ResetPasswordBody): Promise<void> {
    await this.auth.resetPassword(b.resetToken, b.newPassword);
  }

  @Post('google')
  @RateLimit('social')
  @HttpCode(200)
  google(@Body() b: SocialBody, @Req() req: AuthenticatedRequest) {
    return this.social('google', b, req);
  }

  @Post('apple')
  @RateLimit('social')
  @HttpCode(200)
  apple(@Body() b: SocialBody, @Req() req: AuthenticatedRequest) {
    return this.social('apple', b, req);
  }

  @Post('refresh')
  @RateLimit('refresh')
  @HttpCode(200)
  refresh(@Body() b: RefreshBody, @Req() req: AuthenticatedRequest) {
    return this.jwt.refresh(b.refreshToken, contextOf(req));
  }

  @Post('logout')
  @UseGuards(AccessTokenGuard)
  @HttpCode(204)
  async logout(@CurrentAuth() a: AccessClaims): Promise<void> {
    await this.auth.logout(a.userId, a.sid);
  }

  @Post('logout-all')
  @UseGuards(AccessTokenGuard)
  @HttpCode(204)
  async logoutAll(@CurrentAuth() a: AccessClaims): Promise<void> {
    await this.auth.logoutAll(a.userId);
  }

  @Post('change-password')
  @UseGuards(AccessTokenGuard)
  @RateLimit('sensitive')
  @HttpCode(200)
  changePassword(@CurrentAuth() a: AccessClaims, @Body() b: ChangePasswordBody, @Req() req: AuthenticatedRequest) {
    return this.auth.changePassword(a.userId, b.current, b.next, contextOf(req));
  }

  private social(provider: 'google' | 'apple', b: SocialBody, req: AuthenticatedRequest) {
    return this.auth.socialLogin(provider, b.idToken, {
      ...contextOf(req),
      nonce: b.nonce,
      acceptedVersions: versionsOrThrow(b.acceptedVersions),
      authorizationCode: b.authorizationCode,
    });
  }
}

@Controller('me')
@UseFilters(AuthExceptionFilter)
@UseGuards(BodyShapeGuard, RateLimitGuard, AccessTokenGuard)
@UsePipes(pipe())
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly jwt: JwtSessionIssuer,
    @Optional() private readonly legal?: LegalService,
  ) {}

  @Get()
  me(@CurrentAuth() a: AccessClaims) {
    return this.auth.me(a.userId);
  }

  @Patch()
  update(@CurrentAuth() a: AccessClaims, @Body() b: UpdateProfileBody) {
    return this.auth.updateProfile(a.userId, { locale: b.locale });
  }

  /** `{ scheduledFor }`: дата остаточного видалення або null, якщо стерто одразу. */
  @Delete()
  @RateLimit('sensitive')
  @HttpCode(200)
  async remove(@CurrentAuth() a: AccessClaims, @Body() b: ReauthBody) {
    const r = await this.auth.deleteAccount(a.userId, proofOf(b));
    return { scheduledFor: r.scheduledFor?.toISOString() ?? null };
  }

  /** Тіло (пароль чи id-токен) потрібне лише з `requireReauthForExport`, тож це POST, а не GET. */
  @Post('export')
  @RateLimit('sensitive')
  @HttpCode(200)
  exportData(@CurrentAuth() a: AccessClaims, @Body() b: ReauthBody) {
    return this.auth.exportData(a.userId, proofOf(b));
  }

  @Get('2fa')
  twoFactorStatus(@CurrentAuth() a: AccessClaims) {
    return this.auth.twoFactorStatus(a.userId);
  }

  /** Секрет і `otpauth://` для QR. Потрібне підтвердження особи (пароль, id-токен чи код із листа). */
  @Post('2fa/setup')
  @RateLimit('sensitive')
  @HttpCode(200)
  twoFactorSetup(@CurrentAuth() a: AccessClaims, @Body() b: ReauthBody) {
    return this.auth.beginTwoFactorSetup(a.userId, proofOf(b));
  }

  /** Вмикає 2FA першим кодом і віддає резервні коди (лише тут і лише раз). */
  @Post('2fa/enable')
  @RateLimit('sensitive')
  @HttpCode(200)
  async twoFactorEnable(@CurrentAuth() a: AccessClaims, @Body() b: TwoFactorEnableBody, @Req() req: AuthenticatedRequest) {
    return { recoveryCodes: await this.auth.enableTwoFactor(a.userId, b.code, contextOf(req)) };
  }

  @Delete('2fa')
  @RateLimit('sensitive')
  @HttpCode(204)
  async twoFactorDisable(@CurrentAuth() a: AccessClaims, @Body() b: ReauthBody, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.disableTwoFactor(a.userId, proofOf(b), contextOf(req));
  }

  @Post('2fa/recovery-codes')
  @RateLimit('sensitive')
  @HttpCode(200)
  async twoFactorRecovery(@CurrentAuth() a: AccessClaims, @Body() b: ReauthBody) {
    return { recoveryCodes: await this.auth.regenerateRecoveryCodes(a.userId, proofOf(b)) };
  }

  /** Для акаунта без пароля: код на пошту, яким підтверджують небезпечні дії. */
  @Post('reauth-code')
  @RateLimit('passwordless')
  @HttpCode(204)
  async reauthCode(@CurrentAuth() a: AccessClaims, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.auth.requestReauthCode(a.userId, contextOf(req));
  }

  @Get('sessions')
  async sessions(@CurrentAuth() a: AccessClaims) {
    return (await this.jwt.sessions.list(a.userId, a.sid)).map((s) => ({
      familyId: s.familyId,
      deviceName: s.deviceName,
      ip: s.ip,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      current: s.current,
    }));
  }

  @Delete('sessions/:familyId')
  @HttpCode(204)
  async revokeSession(@CurrentAuth() a: AccessClaims, @Param('familyId', ParseUUIDPipe) familyId: string): Promise<void> {
    if (!(await this.jwt.revoke(a.userId, familyId))) throw new NotFoundException({ reason: 'not_found' });
  }

  @Post('sessions/revoke-others')
  @HttpCode(204)
  async revokeOthers(@CurrentAuth() a: AccessClaims): Promise<void> {
    await this.jwt.sessions.revokeOthers(a.userId, a.sid);
  }

  @Get('logins')
  async logins(@CurrentAuth() a: AccessClaims) {
    return (await this.auth.recentLogins(a.userId)).map((e) => ({
      at: e.at,
      success: e.success,
      method: e.method,
      ip: e.ip,
    }));
  }

  @Post('email')
  @RateLimit('sensitive')
  @HttpCode(204)
  async changeEmail(@CurrentAuth() a: AccessClaims, @Body() b: ChangeEmailBody): Promise<void> {
    await this.auth.requestEmailChange(a.userId, b.email, proofOf(b));
  }

  @Post('email/confirm')
  @RateLimit('verify')
  @HttpCode(204)
  async confirmEmail(@CurrentAuth() a: AccessClaims, @Body() b: ConfirmEmailBody): Promise<void> {
    await this.auth.confirmEmailChange(a.userId, b.email, b.code);
  }

  @Get('login-methods')
  loginMethods(@CurrentAuth() a: AccessClaims) {
    return this.auth.loginMethods(a.userId);
  }

  /** Лише для акаунта без пароля (Google/Apple); з паролем є `POST /auth/change-password`. */
  @Post('password')
  @RateLimit('sensitive')
  @HttpCode(200)
  setPassword(@CurrentAuth() a: AccessClaims, @Body() b: SetPasswordBody, @Req() req: AuthenticatedRequest) {
    return this.auth.setPassword(a.userId, b.newPassword, { social: b.social, emailCode: b.emailCode, twoFactorCode: b.twoFactorCode }, contextOf(req));
  }

  @Delete('identities/:provider')
  @RateLimit('sensitive')
  @HttpCode(204)
  async unlink(@CurrentAuth() a: AccessClaims, @Param('provider') provider: string, @Body() b: ReauthBody): Promise<void> {
    if (provider !== 'google' && provider !== 'apple') throw new BadRequestException({ reason: 'validation' });
    await this.auth.unlinkProvider(a.userId, provider, proofOf(b));
  }

  @Get('legal-status')
  legalStatus(@CurrentAuth() a: AccessClaims) {
    return this.mustLegal().getStatus(a.userId);
  }

  @Post('accept-terms')
  @HttpCode(204)
  async acceptTerms(@CurrentAuth() a: AccessClaims, @Body() b: AcceptTermsBody, @Req() req: AuthenticatedRequest): Promise<void> {
    const versions = versionsOrThrow(b.versions)!;
    const ctx = contextOf(req);
    await this.mustLegal().accept(a.userId, versions, { ip: ctx.ip, userAgent: ctx.userAgent });
  }

  private mustLegal(): LegalService {
    if (!this.legal) throw new NotFoundException({ reason: 'not_found' });
    return this.legal;
  }
}

/** Версії цього набору полів не змінюються без нового значення `format`. */
function publicDoc(d: LegalDocumentRecord & { isFallback: boolean }, rich: boolean) {
  return {
    type: d.type,
    language: d.language,
    version: d.version,
    title: d.title,
    effectiveDate: d.effectiveDate,
    changeSummary: d.changeSummary ?? null,
    isFallback: d.isFallback,
    sections: rich ? d.sections : toPlainParagraphs(d.sections),
  };
}

const LEGAL_PARAMS = (type: string, lang?: string) =>
  /^[a-zA-Z0-9_-]{1,32}$/.test(type) && (lang === undefined || /^[a-zA-Z-]{2,10}$/.test(lang));

@Controller('legal')
@UseFilters(AuthExceptionFilter)
export class LegalController {
  constructor(@Optional() private readonly legal?: LegalService) {}

  @Get()
  list() {
    return this.must().listPublished();
  }

  /** `format=rich` віддає блоки (таблиці, підзаголовки, виділення), без нього плоскі абзаци для старих клієнтів. */
  @Get(':type')
  async get(@Param('type') type: string, @Query('lang') lang?: string, @Query('format') format?: string) {
    if (!LEGAL_PARAMS(type, lang)) throw new BadRequestException({ reason: 'validation' });
    return publicDoc(await this.must().getPublished(type, lang ?? 'en'), format === 'rich');
  }

  /** Готова сторінка для URL політики в магазинах і листах. Суворий CSP: ні скриптів, ні зовнішніх ресурсів. */
  @Get(':type/page')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'public, max-age=300')
  async page(@Param('type') type: string, @Query('lang') lang?: string) {
    if (!LEGAL_PARAMS(type, lang)) throw new BadRequestException({ reason: 'validation' });
    const doc = await this.must().getPublished(type, lang ?? 'en');
    return renderLegalPage(doc, { lang: doc.language });
  }

  private must(): LegalService {
    if (!this.legal) throw new NotFoundException({ reason: 'not_found' });
    return this.legal;
  }
}

const DEVICE_ID = /^[\w.-]{8,191}$/;

/**
 * Згоди на аналітику, рекламу й маркетинг. Для залогіненого: `/me/consents`. До входу (банер при першому
 * запуску): `/consents` за `X-Device-Id`, а після входу `POST /me/consents/claim` переносить вибір в акаунт.
 */
@Controller()
@UseFilters(AuthExceptionFilter)
@UseGuards(BodyShapeGuard, RateLimitGuard)
@UsePipes(pipe())
export class ConsentController {
  constructor(@Optional() private readonly consent?: ConsentService) {}

  @Get('me/consents')
  @UseGuards(AccessTokenGuard)
  mine(@CurrentAuth() a: AccessClaims) {
    return this.must().get(consentSubject.user(a.userId));
  }

  @Put('me/consents')
  @UseGuards(AccessTokenGuard)
  @RateLimit('consent')
  setMine(@CurrentAuth() a: AccessClaims, @Body() b: ConsentChoicesBody, @Req() req: AuthenticatedRequest) {
    return this.must().set(consentSubject.user(a.userId), b.choices, this.meta(req));
  }

  @Delete('me/consents')
  @UseGuards(AccessTokenGuard)
  @RateLimit('consent')
  withdrawMine(@CurrentAuth() a: AccessClaims, @Req() req: AuthenticatedRequest) {
    return this.must().withdrawAll(consentSubject.user(a.userId), this.meta(req));
  }

  @Get('me/consents/history')
  @UseGuards(AccessTokenGuard)
  async history(@CurrentAuth() a: AccessClaims) {
    return (await this.must().history(consentSubject.user(a.userId))).map((h) => ({ ...h, at: h.at.toISOString() }));
  }

  /** Після входу: переносить вибір, зроблений на цьому пристрої до входу. Рішення в акаунті мають пріоритет. */
  @Post('me/consents/claim')
  @UseGuards(AccessTokenGuard)
  @RateLimit('consent')
  @HttpCode(200)
  claim(@CurrentAuth() a: AccessClaims, @Req() req: AuthenticatedRequest) {
    return this.must().claim(this.device(req), consentSubject.user(a.userId), this.meta(req));
  }

  @Get('consents')
  anonymous(@Req() req: AuthenticatedRequest) {
    return this.must().get(this.device(req));
  }

  @Put('consents')
  @RateLimit('consent')
  setAnonymous(@Body() b: ConsentChoicesBody, @Req() req: AuthenticatedRequest) {
    return this.must().set(this.device(req), b.choices, this.meta(req));
  }

  private device(req: AuthenticatedRequest): string {
    const id = header(req, 'x-device-id', 191);
    if (!id || !DEVICE_ID.test(id)) throw new BadRequestException({ reason: 'validation' });
    return consentSubject.device(id);
  }

  private meta(req: AuthenticatedRequest) {
    const c = contextOf(req);
    return { ip: c.ip, userAgent: c.userAgent };
  }

  private must(): ConsentService {
    if (!this.consent) throw new NotFoundException({ reason: 'not_found' });
    return this.consent;
  }
}
