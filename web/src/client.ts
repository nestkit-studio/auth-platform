import { AuthClientError, isAuthReason } from './errors.js';
import { MemoryTokenStorage, type TokenStorage, type Tokens } from './storage.js';
import type {
  BotAction, ConsentLogEntry, ConsentState, Invitation, LegalDocument, LegalStatus, LegalSummary, LoginMethods, LoginRecord, Profile,
  ReauthProof, SessionInfo, SignInResult, SocialProvider, TwoFactorSetup, TwoFactorStatus,
} from './types.js';

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; credentials?: 'include' }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface AuthClientOptions {
  /** Backend root, with the API prefix if there is one: `https://api.example.com/v1`. */
  baseUrl: string;
  /** Default: in memory. See `BrowserTokenStorage` for the trade-off of keeping tokens in the browser. */
  storage?: TokenStorage;
  /** Sent with every request: `{ 'X-Api-Key': key }`. Never put secrets a browser must not see here. */
  headers?: Record<string, string>;
  /** A stable id for this install or browser profile. It decides "new device" emails and consent before sign-in. Persist it. */
  deviceId?: string;
  deviceName?: string;
  /** Route overrides by key (see `DEFAULT_PATHS`). */
  paths?: Partial<Record<keyof typeof DEFAULT_PATHS, string>>;
  /** Your captcha widget: return the token for an action, or undefined. Sent as `X-Captcha-Token` on the protected requests. */
  captchaToken?: (action: BotAction) => Promise<string | undefined> | string | undefined;
  /** The refresh token was refused for good: the session is cleared. Send the person to sign in. */
  onSessionExpired?: () => void;
  /** Milliseconds before a request is given up. Default 20 000. */
  timeoutMs?: number;
  /** For tests and non-browser runtimes. Default: the global `fetch`. */
  fetch?: FetchLike;
  /**
   * The refresh token lives only in an httpOnly cookie that your backend sets and reads (a script on the page can never read it, so an XSS bug cannot steal the long
   * session). Requests are sent with credentials, `/auth/refresh` is called with no token in the body, and only the short access token is kept by the client. After a
   * reload call `refreshSession()` to get a new access token from the cookie. Your backend has to move the refresh token between the body and the cookie.
   */
  refreshFromCookie?: boolean;
  /**
   * Origins that `authorizedFetch` may send the access token to, besides the origin of `baseUrl`. A request to any other origin is refused
   * before it is made, so a mistyped URL cannot leak the token. Example: `['https://api.example.com']` when `baseUrl` is on `auth.example.com`.
   */
  apiOrigins?: string[];
  /** The fetch `authorizedFetch` uses (it returns a real `Response`). Default: the global `fetch`. */
  appFetch?: (input: string, init: RequestInit) => Promise<Response>;
}

/** auth-core's routes. `{id}`, `{type}`, `{provider}` are filled in and URL-encoded. */
export const DEFAULT_PATHS = {
  register: '/auth/register', login: '/auth/login', verifyEmail: '/auth/verify-email', resendVerification: '/auth/resend-verification',
  forgotPassword: '/auth/forgot-password', verifyResetCode: '/auth/verify-reset-code', resetPassword: '/auth/reset-password',
  google: '/auth/google', apple: '/auth/apple', refresh: '/auth/refresh', logout: '/auth/logout', logoutAll: '/auth/logout-all',
  changePassword: '/auth/change-password', loginCode: '/auth/login-code', loginCodeVerify: '/auth/login-code/verify', twoFactorLogin: '/auth/2fa',
  me: '/me', changeEmail: '/me/email', confirmEmail: '/me/email/confirm', export: '/me/export', sessions: '/me/sessions',
  session: '/me/sessions/{id}', revokeOthers: '/me/sessions/revoke-others', logins: '/me/logins', loginMethods: '/me/login-methods',
  setPassword: '/me/password', identity: '/me/identities/{provider}', twoFactor: '/me/2fa', twoFactorSetup: '/me/2fa/setup',
  twoFactorEnable: '/me/2fa/enable', twoFactorRecovery: '/me/2fa/recovery-codes', reauthCode: '/me/reauth-code',
  legalList: '/legal', legalDocument: '/legal/{type}', legalStatus: '/me/legal-status', acceptTerms: '/me/accept-terms',
  consents: '/me/consents', consentsHistory: '/me/consents/history', consentsClaim: '/me/consents/claim', deviceConsents: '/consents',
  invitations: '/invitations', invitation: '/invitations/{id}', myInvitations: '/me/invitations',
  acceptInvitation: '/me/invitations/{id}/accept', declineInvitation: '/me/invitations/{id}/decline',
} as const;

type PathKey = keyof typeof DEFAULT_PATHS;

interface CallOptions {
  body?: unknown;
  query?: Record<string, string | undefined>;
  /** Attach the access token and refresh once on a token problem. Default true. */
  auth?: boolean;
  /** For sign-in style routes: a 401 there is the answer, not an expired token. */
  noRefresh?: boolean;
  action?: BotAction;
  params?: Record<string, string>;
}

/**
 * The client of the auth-core contract. It stores tokens, adds them to requests, refreshes them once for all concurrent
 * requests, and throws only `AuthClientError`. It never returns tokens from sign-in calls; read one with `getAccessToken()`.
 */
export class AuthClient {
  private readonly storage: TokenStorage;
  private readonly doFetch: FetchLike;
  private inFlight: Promise<Tokens | null> | null = null;

  readonly legal: LegalApi;
  readonly consents: ConsentApi;
  readonly invitations: InvitationApi;
  readonly twoFactor: TwoFactorApi;
  readonly sessions: SessionsApi;

  constructor(private readonly o: AuthClientOptions) {
    if (!o.baseUrl) throw new Error('AuthClient: baseUrl is required');
    this.storage = o.storage ?? new MemoryTokenStorage();
    const f = o.fetch ?? (globalThis as { fetch?: FetchLike }).fetch;
    if (!f) throw new Error('AuthClient: no fetch available; pass `fetch` or use a runtime that has it');
    this.doFetch = f;
    this.legal = new LegalApi(this);
    this.consents = new ConsentApi(this);
    this.invitations = new InvitationApi(this);
    this.twoFactor = new TwoFactorApi(this);
    this.sessions = new SessionsApi(this);
  }

  // ---- session -----------------------------------------------------------------------------------------------------

  async isSignedIn(): Promise<boolean> {
    return (await this.storage.read()) !== null;
  }

  /**
   * Gets a fresh access token from the refresh cookie (with `refreshFromCookie`) or from the stored refresh token. For the start of the page after a reload:
   * `true` when there is a session, `false` when there is none (the person has to sign in). A lost connection or a server error also gives `false` and keeps the session.
   */
  async refreshSession(): Promise<boolean> {
    return (await this.refresh(undefined)) !== null;
  }

  /** For a websocket or a direct call. Do not log it or put it in a URL. */
  async getAccessToken(): Promise<string | null> {
    return (await this.storage.read())?.accessToken ?? null;
  }

  /**
   * A request to YOUR OWN API with the access token attached. On a 401 caused by an expired token it refreshes once (shared with every
   * other request that failed at the same time) and repeats the request once. Returns the `Response`: you read it as usual.
   *
   * Only origins listed by `apiOrigins` (and the origin of `baseUrl`) get the token; any other URL throws `AuthClientError('forbidden_origin')`
   * without making the request. The body must be replayable (a string, `FormData`, `Blob`), not a stream. Without a session it still makes the
   * request, with no `Authorization` header.
   */
  async authorizedFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
    // A relative address (`/api/recipes`) means this page's origin, as in `fetch`; outside a browser there is none, so it is refused.
    const page = (globalThis as { location?: { href?: string } }).location?.href;
    let url: string;
    let origin: string;
    try {
      const u = new URL(typeof input === 'string' ? input : input.toString(), page);
      url = u.toString();
      origin = u.origin;
    } catch {
      throw new AuthClientError('forbidden_origin');
    }
    let allowed: Set<string>;
    try {
      allowed = new Set([new URL(this.o.baseUrl, page).origin, ...(this.o.apiOrigins ?? []).map((o) => new URL(o, page).origin)]);
    } catch {
      throw new AuthClientError('forbidden_origin');
    }
    if (!allowed.has(origin)) throw new AuthClientError('forbidden_origin');
    const doFetch = this.o.appFetch ?? (globalThis as { fetch?: (i: string, n: RequestInit) => Promise<Response> }).fetch;
    if (!doFetch) throw new Error('AuthClient: no fetch available; pass `appFetch`');

    const once = async (accessToken: string | undefined): Promise<Response> => {
      const headers = new Headers(init.headers);
      if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
      else headers.delete('Authorization'); // never forward one the caller put there for another session
      if (this.o.deviceId && !headers.has('X-Device-Id')) headers.set('X-Device-Id', this.o.deviceId);
      try {
        return await doFetch(url, { ...init, headers });
      } catch {
        throw new AuthClientError('network');
      }
    };

    const tokens = await this.storage.read();
    const first = await once(tokens?.accessToken);
    if (first.status !== 401 || !tokens) return first;
    // The same rule as for the auth routes: no reason, or "unauthorized", is a token problem; any other reason answers the request.
    let reason: unknown;
    try {
      reason = ((await first.clone().json()) as { reason?: unknown } | null)?.reason;
    } catch {
      reason = undefined;
    }
    if (!(reason === undefined || reason === 'unauthorized')) return first;
    const next = await this.refresh(tokens.accessToken);
    return next ? once(next.accessToken) : first;
  }

  // ---- first factors -----------------------------------------------------------------------------------------------

  /** A password sign-in. With two-step sign-in on, throws an `AuthClientError` where `needsTwoFactor` is true and `challenge` is set. */
  login(email: string, password: string): Promise<SignInResult> {
    return this.signIn('login', { email, password }, 'login');
  }

  async register(input: { email: string; password: string; locale?: string; acceptedVersions?: Record<string, number> }): Promise<void> {
    await this.call('POST', 'register', { body: input, auth: false, noRefresh: true, action: 'register' });
  }

  verifyEmailWithCode(email: string, code: string): Promise<SignInResult> {
    return this.signIn('verifyEmail', { email, code });
  }

  verifyEmailWithToken(token: string): Promise<SignInResult> {
    return this.signIn('verifyEmail', { token });
  }

  async resendVerification(email: string): Promise<void> {
    await this.call('POST', 'resendVerification', { body: { email }, auth: false, noRefresh: true, action: 'resend' });
  }

  async forgotPassword(email: string): Promise<void> {
    await this.call('POST', 'forgotPassword', { body: { email }, auth: false, noRefresh: true, action: 'forgot' });
  }

  async verifyResetCode(email: string, code: string): Promise<string> {
    const r = await this.call<{ resetToken: string }>('POST', 'verifyResetCode', { body: { email, code }, auth: false, noRefresh: true });
    return r.resetToken;
  }

  async resetPassword(resetToken: string, newPassword: string): Promise<void> {
    await this.call('POST', 'resetPassword', { body: { resetToken, newPassword }, auth: false, noRefresh: true });
  }

  /** Passwordless, step 1. Answers the same for any address. */
  async requestLoginCode(email: string, locale?: string): Promise<void> {
    await this.call('POST', 'loginCode', { body: { email, locale }, auth: false, noRefresh: true, action: 'passwordless' });
  }

  loginWithCode(email: string, code: string, extra: { acceptedVersions?: Record<string, number>; locale?: string } = {}): Promise<SignInResult> {
    return this.signIn('loginCodeVerify', { email, code, ...extra });
  }

  loginWithToken(token: string, extra: { acceptedVersions?: Record<string, number>; locale?: string } = {}): Promise<SignInResult> {
    return this.signIn('loginCodeVerify', { token, ...extra });
  }

  signInWithSocial(
    provider: SocialProvider,
    idToken: string,
    extra: { nonce?: string; acceptedVersions?: Record<string, number>; authorizationCode?: string } = {},
  ): Promise<SignInResult> {
    return this.signIn(provider, { idToken, ...extra });
  }

  /** Second step after a first factor threw `two_factor_required`: the challenge from that error and a code. */
  completeTwoFactor(challenge: string, code: string): Promise<SignInResult> {
    return this.signIn('twoFactorLogin', { challenge, code });
  }

  async logout(): Promise<void> {
    try {
      await this.call('POST', 'logout', { noRefresh: true });
    } finally {
      await this.storage.clear(); // signed out here even if the server could not be reached
    }
  }

  async logoutAll(): Promise<void> {
    await this.call('POST', 'logoutAll');
    await this.storage.clear();
  }

  // ---- account -----------------------------------------------------------------------------------------------------

  me(): Promise<Profile> {
    return this.call('GET', 'me');
  }

  updateLocale(locale: string): Promise<Profile> {
    return this.call('PATCH', 'me', { body: { locale } });
  }

  loginMethods(): Promise<LoginMethods> {
    return this.call('GET', 'loginMethods');
  }

  async changePassword(current: string, next: string): Promise<void> {
    await this.signInLike('changePassword', { current, next });
  }

  /** For an account created by Google/Apple or by emailed code. Opens a new session. */
  async setPassword(newPassword: string, proof: ReauthProof): Promise<void> {
    await this.signInLike('setPassword', { newPassword, ...proof });
  }

  async requestEmailChange(email: string, proof: ReauthProof): Promise<void> {
    await this.call('POST', 'changeEmail', { body: { email, ...proof } });
  }

  async confirmEmailChange(email: string, code: string): Promise<void> {
    await this.call('POST', 'confirmEmail', { body: { email, code } });
  }

  async unlinkProvider(provider: SocialProvider, proof: ReauthProof): Promise<void> {
    await this.call('DELETE', 'identity', { params: { provider }, body: proof });
  }

  /** The JSON data export. With `requireReauthForExport` the backend wants a proof. */
  exportData(proof: ReauthProof = {}): Promise<Record<string, unknown>> {
    return this.call('POST', 'export', { body: proof });
  }

  /** `scheduledFor` is when the account will be erased, or null if it is gone already. Tokens are cleared either way. */
  async deleteAccount(proof: ReauthProof): Promise<{ scheduledFor: string | null }> {
    const r = await this.call<{ scheduledFor: string | null }>('DELETE', 'me', { body: proof });
    await this.storage.clear();
    return r;
  }

  /** For an account with no password and no Google/Apple: emails a one-time code to use as `emailCode`. */
  async requestReauthCode(): Promise<void> {
    await this.call('POST', 'reauthCode', { action: 'passwordless' });
  }

  // ---- plumbing, used by the groups ------------------------------------------------------------------------------

  /** @internal */
  async call<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', key: PathKey, opts: CallOptions = {}): Promise<T> {
    const res = await this.send(method, key, opts);
    return res as T;
  }

  /** A sign-in style call: stores the tokens from the answer and reports whether a deletion was cancelled. */
  private async signIn(key: PathKey, body: Record<string, unknown>, action?: BotAction): Promise<SignInResult> {
    const r = await this.call<{ accessToken?: string; refreshToken?: string; deletionCancelled?: boolean }>('POST', key, {
      body, auth: false, noRefresh: true, action,
    });
    if (typeof r?.accessToken !== 'string') throw new AuthClientError('unknown');
    await this.storage.save({ accessToken: r.accessToken, refreshToken: r.refreshToken });
    return { deletionCancelled: r.deletionCancelled === true };
  }

  /** Authenticated calls that answer with a fresh session (password change). */
  private async signInLike(key: PathKey, body: Record<string, unknown>): Promise<void> {
    const r = await this.call<{ accessToken?: string; refreshToken?: string } | undefined>('POST', key, { body });
    if (r && typeof r.accessToken === 'string') await this.storage.save({ accessToken: r.accessToken, refreshToken: r.refreshToken });
  }

  private url(key: PathKey, opts: CallOptions): string {
    let path = this.o.paths?.[key] ?? DEFAULT_PATHS[key];
    for (const [k, v] of Object.entries(opts.params ?? {})) path = path.replaceAll(`{${k}}`, encodeURIComponent(v));
    const base = this.o.baseUrl.replace(/\/+$/, '');
    const q = Object.entries(opts.query ?? {}).filter((e): e is [string, string] => e[1] !== undefined);
    return `${base}${path}${q.length ? `?${new URLSearchParams(q).toString()}` : ''}`;
  }

  private async headersFor(opts: CallOptions, accessToken?: string): Promise<Record<string, string>> {
    const h: Record<string, string> = { Accept: 'application/json', ...this.o.headers };
    if (opts.body !== undefined) h['Content-Type'] = 'application/json';
    if (this.o.deviceId) h['X-Device-Id'] = this.o.deviceId;
    if (this.o.deviceName) h['X-Device-Name'] = this.o.deviceName;
    if (accessToken) h.Authorization = `Bearer ${accessToken}`;
    if (opts.action && this.o.captchaToken) {
      const t = await this.o.captchaToken(opts.action);
      if (t) h['X-Captcha-Token'] = t;
    }
    return h;
  }

  private async send(method: string, key: PathKey, opts: CallOptions, retried = false): Promise<unknown> {
    const tokens = opts.auth === false ? null : await this.storage.read();
    const sentWith = tokens?.accessToken;
    let status: number;
    let text: string;
    let retryHeader: string | null;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs ?? 20_000);
      try {
        const res = await this.doFetch(this.url(key, opts), {
          method,
          headers: await this.headersFor(opts, sentWith),
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal: ctl.signal,
          ...(this.o.refreshFromCookie ? { credentials: 'include' as const } : {}),
        });
        status = res.status;
        retryHeader = res.headers.get('retry-after');
        text = await res.text();
      } finally {
        clearTimeout(timer);
      }
    } catch {
      throw new AuthClientError('network'); // no detail: the cause can carry the URL or a body
    }

    const data = parse(text);
    if (status >= 200 && status < 300) return data;

    const reason = data && typeof data === 'object' ? (data as { reason?: unknown }).reason : undefined;
    // A 401 with a reason other than "unauthorized" (wrong password, two-step needed) answers this request: refreshing would
    // only burn a rotation. A 401 with no reason or "unauthorized" is an expired or missing access token.
    const tokenProblem = status === 401 && (reason === undefined || reason === 'unauthorized');
    if (tokenProblem && opts.auth !== false && !opts.noRefresh && !retried && tokens) {
      const next = await this.refresh(sentWith);
      if (next) return this.send(method, key, opts, true);
    }
    throw toError(status, data, retryHeader);
  }

  /** One refresh for all requests that hit a 401 together. */
  private refresh(sentWith: string | undefined): Promise<Tokens | null> {
    this.inFlight ??= this.doRefresh(sentWith).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async doRefresh(sentWith: string | undefined): Promise<Tokens | null> {
    const current = await this.storage.read();
    // Another request refreshed while this one was waiting: use that.
    if (current && sentWith && current.accessToken !== sentWith) return current;
    const cookie = this.o.refreshFromCookie === true;
    const refreshToken = current?.refreshToken;
    if (!refreshToken && !cookie) {
      await this.expire();
      return null;
    }
    try {
      const doIt = async () =>
        (await this.send('POST', 'refresh', { body: cookie ? {} : { refreshToken }, auth: false, noRefresh: true })) as { accessToken?: string; refreshToken?: string };
      // Cookie mode: the cookie is rotated on every refresh, so two tabs must not refresh at once (the second would look like a stolen token).
      const locks = (globalThis as { navigator?: { locks?: { request<T>(name: string, run: () => Promise<T>): Promise<T> } } }).navigator?.locks;
      const r = cookie && locks ? await locks.request('auth-platform-refresh', doIt) : await doIt();
      if (typeof r?.accessToken !== 'string') throw new AuthClientError('unknown');
      const next: Tokens = { accessToken: r.accessToken, refreshToken: r.refreshToken };
      await this.storage.save(next);
      return next;
    } catch (e) {
      if (e instanceof AuthClientError) {
        if (e.reason === 'rotated_recently' && !cookie) {
          // A parallel refresh (another tab) won: take what it stored. If nothing newer yet, keep the session.
          const latest = await this.storage.read();
          return latest && latest.refreshToken !== refreshToken ? latest : null;
        }
        // Only a definite refusal ends the session. No answer, a 5xx or a 429 says nothing about the token.
        if (e.status !== undefined && e.status < 500 && e.status !== 429) await this.expire();
      }
      return null;
    }
  }

  private async expire(): Promise<void> {
    await this.storage.clear();
    this.o.onSessionExpired?.();
  }
}

function parse(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toError(status: number, data: unknown, retryHeader: string | null): AuthClientError {
  const body = data && typeof data === 'object' ? (data as { reason?: unknown; retryAfter?: unknown; challenge?: unknown }) : {};
  const reason = isAuthReason(body.reason) ? body.reason : status === 401 ? 'unauthorized' : status === 429 ? 'rate_limited' : 'unknown';
  const fromBody = typeof body.retryAfter === 'number' ? body.retryAfter : Number(retryHeader);
  const retryAfter = Number.isFinite(fromBody) && fromBody > 0 ? Math.min(fromBody, 86_400) : undefined;
  return new AuthClientError(reason, status, retryAfter, typeof body.challenge === 'string' ? body.challenge : undefined);
}

// ---- groups ------------------------------------------------------------------------------------------------------------

class LegalApi {
  constructor(private readonly c: AuthClient) {}

  /** The latest in-force version of each document. Public. */
  list(): Promise<LegalSummary[]> {
    return this.c.call('GET', 'legalList', { auth: false });
  }

  /** `format: 'rich'` returns blocks (tables, lists, highlights). Without a version in `lang` it falls back to English (`isFallback`). */
  get(type: string, lang: string, format: 'rich' | 'plain' = 'rich'): Promise<LegalDocument> {
    return this.c.call('GET', 'legalDocument', { auth: false, params: { type }, query: { lang, format: format === 'rich' ? 'rich' : undefined } });
  }

  /** What the signed-in person still has to accept, with deadlines. */
  status(): Promise<LegalStatus> {
    return this.c.call('GET', 'legalStatus');
  }

  async accept(versions: Record<string, number>): Promise<void> {
    await this.c.call('POST', 'acceptTerms', { body: { versions } });
  }
}

class ConsentApi {
  constructor(private readonly c: AuthClient) {}

  get(): Promise<ConsentState[]> {
    return this.c.call('GET', 'consents');
  }

  set(choices: Record<string, boolean>): Promise<ConsentState[]> {
    return this.c.call('PUT', 'consents', { body: { choices } });
  }

  withdrawAll(): Promise<ConsentState[]> {
    return this.c.call('DELETE', 'consents');
  }

  history(): Promise<ConsentLogEntry[]> {
    return this.c.call('GET', 'consentsHistory');
  }

  /** After signing in: moves the choice made on this device before sign-in into the account (needs `deviceId`). */
  claim(): Promise<ConsentState[]> {
    return this.c.call('POST', 'consentsClaim');
  }

  /** Before sign-in, by `deviceId`: the first-visit banner. */
  anonymous = {
    get: (): Promise<ConsentState[]> => this.c.call('GET', 'deviceConsents', { auth: false }),
    set: (choices: Record<string, boolean>): Promise<ConsentState[]> => this.c.call('PUT', 'deviceConsents', { auth: false, body: { choices } }),
  };
}

class InvitationApi {
  constructor(private readonly c: AuthClient) {}

  create(input: { scopeType: string; scopeId: string; email: string; role: string }): Promise<Invitation> {
    return this.c.call('POST', 'invitations', { body: input });
  }

  listForScope(scopeType: string, scopeId: string): Promise<Invitation[]> {
    return this.c.call('GET', 'invitations', { query: { scopeType, scopeId } });
  }

  async cancel(id: string): Promise<void> {
    await this.c.call('DELETE', 'invitation', { params: { id } });
  }

  mine(): Promise<Invitation[]> {
    return this.c.call('GET', 'myInvitations');
  }

  accept(id: string): Promise<Invitation> {
    return this.c.call('POST', 'acceptInvitation', { params: { id } });
  }

  async decline(id: string): Promise<void> {
    await this.c.call('POST', 'declineInvitation', { params: { id } });
  }
}

class TwoFactorApi {
  constructor(private readonly c: AuthClient) {}

  status(): Promise<TwoFactorStatus> {
    return this.c.call('GET', 'twoFactor');
  }

  /** Needs proof of identity. Returns the secret and the `otpauth://` link to show as a QR code. */
  begin(proof: ReauthProof): Promise<TwoFactorSetup> {
    return this.c.call('POST', 'twoFactorSetup', { body: proof });
  }

  /** Turns it on with the first code. The recovery codes come back once: make the person save them. */
  async enable(code: string): Promise<string[]> {
    return (await this.c.call<{ recoveryCodes: string[] }>('POST', 'twoFactorEnable', { body: { code } })).recoveryCodes;
  }

  /** Needs proof of identity and a `twoFactorCode`. */
  async disable(proof: ReauthProof): Promise<void> {
    await this.c.call('DELETE', 'twoFactor', { body: proof });
  }

  async regenerateRecoveryCodes(proof: ReauthProof): Promise<string[]> {
    return (await this.c.call<{ recoveryCodes: string[] }>('POST', 'twoFactorRecovery', { body: proof })).recoveryCodes;
  }
}

class SessionsApi {
  constructor(private readonly c: AuthClient) {}

  list(): Promise<SessionInfo[]> {
    return this.c.call('GET', 'sessions');
  }

  async revoke(familyId: string): Promise<void> {
    await this.c.call('DELETE', 'session', { params: { id: familyId } });
  }

  async revokeOthers(): Promise<void> {
    await this.c.call('POST', 'revokeOthers');
  }

  recentLogins(): Promise<LoginRecord[]> {
    return this.c.call('GET', 'logins');
  }
}

export type { LegalApi, ConsentApi, InvitationApi, TwoFactorApi, SessionsApi };
