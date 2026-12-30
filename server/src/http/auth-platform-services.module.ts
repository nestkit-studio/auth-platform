import { DynamicModule, FactoryProvider, Module, ModuleMetadata } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { ConsentService } from '../consent/consent.service';
import { InvitationService } from '../invitations/invitation.service';
import { LegalAdminService } from '../legal/legal-admin.service';
import { LegalService } from '../legal/legal.service';
import { SessionService } from '../sessions/session.service';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { TwoFactorService } from '../two-factor/two-factor.service';
import { AuthPlatformConfig, AuthPlatformServices, createAuthPlatform } from './create-auth-platform';
import { JwtSessionIssuer } from './jwt-session-issuer';

export interface AuthPlatformServicesModuleOptions {
  /** Modules your factory needs (`ConfigModule`, `TypeOrmModule`). */
  imports?: ModuleMetadata['imports'];
  inject?: FactoryProvider['inject'];
  /** Return the whole configuration; it may read `ConfigService`, a `DataSource` and so on. */
  useFactory: (...args: any[]) => AuthPlatformConfig | Promise<AuthPlatformConfig>;
}

const SERVICES = Symbol('AUTH_PLATFORM_SERVICES');

/**
 * Provides and exports every service `createAuthPlatform` builds, each under its own class, so `AuthHttpModule.forRoot({ imports: [AuthPlatformServicesModule.forRootAsync(...)] })`
 * and your own providers can inject `AuthService`, `JwtSessionIssuer`, `LegalService` and the rest. A feature you did not configure resolves to `undefined`
 * (the controllers treat it as absent).
 */
@Module({})
export class AuthPlatformServicesModule {
  static forRootAsync(o: AuthPlatformServicesModuleOptions): DynamicModule {
    const pick = <K extends keyof AuthPlatformServices>(token: new (...a: any[]) => unknown, key: K): FactoryProvider => ({
      provide: token,
      useFactory: (s: AuthPlatformServices) => s[key],
      inject: [SERVICES],
    });
    const providers: FactoryProvider[] = [
      { provide: SERVICES, useFactory: async (...args: unknown[]) => createAuthPlatform(await o.useFactory(...args)), inject: o.inject ?? [] },
      pick(AuthService, 'auth'),
      pick(SessionService, 'sessions'),
      pick(JwtSessionIssuer, 'issuer'),
      pick(OneTimeTokenService, 'tokens'),
      pick(LegalService, 'legal'),
      pick(LegalAdminService, 'legalAdmin'),
      pick(ConsentService, 'consents'),
      pick(InvitationService, 'invitations'),
      pick(TwoFactorService, 'twoFactor'),
    ];
    return {
      module: AuthPlatformServicesModule,
      imports: o.imports ?? [],
      providers,
      exports: providers.filter((p) => p.provide !== SERVICES).map((p) => p.provide as new (...a: any[]) => unknown),
    };
  }
}
