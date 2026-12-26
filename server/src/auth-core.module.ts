import { DynamicModule, FactoryProvider, Module, ModuleMetadata, Provider, Type } from '@nestjs/common';
import { LegalService, LegalServiceOptions } from './legal/legal.service';
import { LegalStore } from './ports/legal-store';
import { TokenStore } from './ports/token-store';
import { OneTimeTokenOptions, OneTimeTokenService } from './tokens/one-time-token.service';

export const LEGAL_STORE = Symbol('AUTH_CORE_LEGAL_STORE');
export const TOKEN_STORE = Symbol('AUTH_CORE_TOKEN_STORE');

export interface AuthCoreSettings {
  legal: LegalServiceOptions;
  tokens: OneTimeTokenOptions;
}

export interface AuthCoreModuleOptions extends AuthCoreSettings {
  /** Модулі, з яких стори беруть залежності (наприклад, TypeOrmModule). */
  imports?: ModuleMetadata['imports'];
  /** Реалізація порту під ORM проєкту. */
  legalStore: Type<LegalStore>;
  tokenStore: Type<TokenStore>;
}

export interface AuthCoreModuleAsyncOptions
  extends Pick<AuthCoreModuleOptions, 'imports' | 'legalStore' | 'tokenStore'> {
  inject?: FactoryProvider['inject'];
  /** Налаштування з конфігу, наприклад pepper із ConfigService. */
  useFactory: (...args: any[]) => AuthCoreSettings | Promise<AuthCoreSettings>;
}

const SETTINGS = Symbol('AUTH_CORE_SETTINGS');

/**
 * Збирає LegalService і OneTimeTokenService над сторами проєкту.
 * Контролери, ентіті й міграції лишаються в проєкті.
 */
@Module({})
export class AuthCoreModule {
  static forRoot(options: AuthCoreModuleOptions): DynamicModule {
    return AuthCoreModule.build(options, {
      provide: SETTINGS,
      useValue: { legal: options.legal, tokens: options.tokens } satisfies AuthCoreSettings,
    });
  }

  static forRootAsync(options: AuthCoreModuleAsyncOptions): DynamicModule {
    return AuthCoreModule.build(options, {
      provide: SETTINGS,
      useFactory: options.useFactory,
      inject: options.inject ?? [],
    });
  }

  private static build(
    options: Pick<AuthCoreModuleOptions, 'imports' | 'legalStore' | 'tokenStore'>,
    settings: Provider,
  ): DynamicModule {
    return {
      module: AuthCoreModule,
      imports: options.imports ?? [],
      providers: [
        settings,
        { provide: LEGAL_STORE, useClass: options.legalStore },
        { provide: TOKEN_STORE, useClass: options.tokenStore },
        {
          provide: LegalService,
          useFactory: (store: LegalStore, s: AuthCoreSettings) => new LegalService(store, s.legal),
          inject: [LEGAL_STORE, SETTINGS],
        },
        {
          provide: OneTimeTokenService,
          useFactory: (store: TokenStore, s: AuthCoreSettings) =>
            new OneTimeTokenService(store, s.tokens),
          inject: [TOKEN_STORE, SETTINGS],
        },
      ],
      exports: [LegalService, OneTimeTokenService],
    };
  }
}
