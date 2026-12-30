import { AuthService, AuthServiceOptions } from '../auth/auth.service';
import { ConsentService, ConsentServiceOptions } from '../consent/consent.service';
import { InvitationService, InvitationServiceOptions } from '../invitations/invitation.service';
import { LegalAdminOptions, LegalAdminService } from '../legal/legal-admin.service';
import { LegalService, LegalServiceOptions } from '../legal/legal.service';
import {
  AccountDeletionHook,
  AppleAuthClient,
  AuthEventSink,
  LoginThrottleStore,
  PasswordBreachChecker,
  PasswordHasher,
  SocialProvider,
  SocialTokenStore,
  SocialVerifier,
  UserDataExporter,
  UserStore,
} from '../ports/auth-ports';
import { BotCheck } from '../ports/bot-check';
import { ConsentStore } from '../ports/consent-store';
import { InvitationStore } from '../ports/invitation-store';
import { LegalAdminStore, LegalStore } from '../ports/legal-store';
import { LoginAuditStore } from '../ports/login-audit-store';
import { MailPort } from '../ports/mail-port';
import { SessionStore } from '../ports/session-store';
import { TokenStore } from '../ports/token-store';
import { TwoFactorStore } from '../ports/two-factor-store';
import { OneTimeTokenService } from '../tokens/one-time-token.service';
import { TwoFactorService, TwoFactorServiceOptions } from '../two-factor/two-factor.service';
import { SessionService, SessionServiceOptions } from '../sessions/session.service';
import { JwtSessionIssuer, JwtSessionOptions } from './jwt-session-issuer';

/**
 * Where the data lives. `typeOrmStores(dataSource)` from `auth-platform/typeorm` fills it for TypeORM; another ORM provides the same
 * ports. A store is needed only for a feature you switch on.
 */
export interface AuthPlatformStores {
  tokens: TokenStore;
  throttle: LoginThrottleStore;
  sessions: SessionStore;
  audit?: LoginAuditStore;
  legal?: LegalStore & LegalAdminStore;
  consents?: ConsentStore;
  invitations?: InvitationStore;
  twoFactor?: TwoFactorStore;
  socialTokens?: SocialTokenStore;
}

/** Everything a project decides, in one object. Only `stores`, `users`, `hasher`, `mail` and `secrets` are required. */
export interface AuthPlatformConfig {
  stores: AuthPlatformStores;
  /** The one thing that is always yours: your users table behind the `UserStore` port. */
  users: UserStore;
  hasher: PasswordHasher;
  mail: MailPort;
  secrets: {
    /** Signs access tokens (HS256), at least 32 characters. */
    jwt: string;
    /** HMAC key for stored refresh tokens, at least 16 characters. Changing it signs everybody out. */
    sessionPepper: string;
    /** HMAC key for stored one-time codes, at least 16 characters. Changing it voids outstanding codes. */
    tokenPepper: string;
  };

  /** Sign-in, registration, codes, locks, deletion, passwordless, bot protection. `verification` defaults to `'code'`. */
  auth?: Partial<AuthServiceOptions>;
  session?: {
    accessTtlSeconds?: number;
    refreshTtlMs?: number;
    maxSessionAgeMs?: number;
    reuseGraceMs?: number;
    issuer?: string;
    audience?: string;
    /** Refuse an access token the moment its session is revoked. Default **true** here (it costs one lookup per request). */
    checkSessionOnVerify?: boolean;
    onReuseDetected?: SessionServiceOptions['onReuseDetected'];
  };
  /** Swap the token issuer for a subclass of `JwtSessionIssuer` (for instance one that also accepts an older token format). */
  issuer?: (sessions: SessionService, options: JwtSessionOptions) => JwtSessionIssuer;
  tokens?: { maxAttempts?: number };

  // Each feature below takes either its options (built here over `stores`) or an instance you already built (used as it is, no store needed).
  /** Legal documents and re-acceptance. Options need `stores.legal`. */
  legal?: LegalServiceOptions | LegalService;
  /** The editing side (draft, publish). Options need `stores.legal`. */
  legalAdmin?: LegalAdminOptions | LegalAdminService;
  /** Consent by category. Options need `stores.consents`. */
  consents?: ConsentServiceOptions | ConsentService;
  /** Invitations into your homes, families, teams. Options need `stores.invitations`. */
  invitations?: Omit<InvitationServiceOptions, 'mail'> | InvitationService;
  /** Authenticator-app sign-in with recovery codes. Options need `stores.twoFactor`. */
  twoFactor?: TwoFactorServiceOptions | TwoFactorService;

  social?: Partial<Record<SocialProvider, SocialVerifier>>;
  apple?: AppleAuthClient;
  breach?: PasswordBreachChecker;
  bots?: BotCheck;
  events?: AuthEventSink;
  exporter?: UserDataExporter;
  deletionHooks?: AccountDeletionHook[];
}

export interface AuthPlatformServices {
  auth: AuthService;
  sessions: SessionService;
  issuer: JwtSessionIssuer;
  tokens: OneTimeTokenService;
  legal?: LegalService;
  legalAdmin?: LegalAdminService;
  consents?: ConsentService;
  invitations?: InvitationService;
  twoFactor?: TwoFactorService;
}

function need<T>(store: T | undefined, feature: string, name: string): T {
  if (!store) throw new Error(`createAuthPlatform: "${feature}" is configured but stores.${name} is missing`);
  return store;
}

/** An instance you built yourself is used as it is; options are turned into one. */
function built<S, O>(value: S | O | undefined, cls: new (...args: any[]) => S, make: (options: O) => S): S | undefined {
  if (value === undefined) return undefined;
  return value instanceof cls ? value : make(value as O);
}

/**
 * Builds every service from one object and wires them together: the session service and token issuer, the one-time codes, the auth service
 * and, for each feature you configure, legal, consent, invitations and two-step sign-in. A secret that is too short, a feature without its store
 * or a missing option stops the start-up with a message that names it, instead of failing on the first request.
 */
export function createAuthPlatform(c: AuthPlatformConfig): AuthPlatformServices {
  const s = c.session ?? {};
  const sessions = new SessionService(c.stores.sessions, {
    pepper: c.secrets.sessionPepper,
    refreshTtlMs: s.refreshTtlMs,
    maxSessionAgeMs: s.maxSessionAgeMs,
    reuseGraceMs: s.reuseGraceMs,
    onReuseDetected: s.onReuseDetected,
  });
  const jwtOptions: JwtSessionOptions = {
    secret: c.secrets.jwt,
    accessTtlSeconds: s.accessTtlSeconds,
    issuer: s.issuer,
    audience: s.audience,
    checkSessionOnVerify: s.checkSessionOnVerify ?? true,
  };
  const issuer = c.issuer ? c.issuer(sessions, jwtOptions) : new JwtSessionIssuer(sessions, jwtOptions);
  const tokens = new OneTimeTokenService(c.stores.tokens, { pepper: c.secrets.tokenPepper, maxAttempts: c.tokens?.maxAttempts });

  const legal = built<LegalService, LegalServiceOptions>(c.legal, LegalService, (o) => new LegalService(need(c.stores.legal, 'legal', 'legal'), o));
  const legalAdmin = built<LegalAdminService, LegalAdminOptions>(c.legalAdmin, LegalAdminService, (o) => new LegalAdminService(need(c.stores.legal, 'legalAdmin', 'legal'), o));
  const consents = built<ConsentService, ConsentServiceOptions>(c.consents, ConsentService, (o) => new ConsentService(need(c.stores.consents, 'consents', 'consents'), o));
  const twoFactor = built<TwoFactorService, TwoFactorServiceOptions>(c.twoFactor, TwoFactorService, (o) => new TwoFactorService(need(c.stores.twoFactor, 'twoFactor', 'twoFactor'), o));
  const invitations = built<InvitationService, Omit<InvitationServiceOptions, 'mail'>>(
    c.invitations,
    InvitationService,
    (o) => new InvitationService(need(c.stores.invitations, 'invitations', 'invitations'), c.users, { ...o, mail: c.mail }),
  );

  const auth = new AuthService(
    {
      users: c.users,
      hasher: c.hasher,
      sessions: issuer,
      tokens,
      mail: c.mail,
      throttle: c.stores.throttle,
      audit: c.stores.audit,
      social: c.social,
      socialTokens: c.stores.socialTokens,
      apple: c.apple,
      breach: c.breach,
      bots: c.bots,
      events: c.events,
      exporter: c.exporter,
      deletionHooks: c.deletionHooks,
      consents,
      legal,
      twoFactor,
    },
    { verification: 'code', ...c.auth },
  );

  return { auth, sessions, issuer, tokens, legal, legalAdmin, consents, invitations, twoFactor };
}
