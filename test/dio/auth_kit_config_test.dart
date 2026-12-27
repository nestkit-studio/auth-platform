import 'package:auth_platform/auth_platform.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'dio_backend_test.dart' show FakeAdapter, errResp, ok;

void main() {
  invitationTests();
  captchaTests();
  passwordlessTests();
  twoFactorTests();

  test('prefix, per-route overrides, headers and the configureDio hook all reach the request', () async {
    final adapter = FakeAdapter()
      ..routes['POST /api/v1/auth/login'] = ((_) => ok({'accessToken': 'a', 'refreshToken': 'r'}))
      ..routes['GET /api/v1/me'] = ((_) => ok({'id': '1', 'email': 'a@example.com', 'emailVerified': false, 'locale': 'en', 'hasPassword': true}))
      ..routes['POST /api/v1/me/accept'] = ((_) => ok());
    var hooked = false;
    final kit = AuthPlatformConfig(
      baseUrl: 'https://api.example.com',
      storage: MemorySessionStorage(),
      endpoints: const AuthEndpoints(prefix: '/api/v1', overrides: {'acceptTerms': '/api/v1/me/accept'}),
      headers: const {'X-Api-Key': 'k'},
      configureDio: (d) {
        hooked = true;
        d.httpClientAdapter = adapter;
      },
    ).build();

    expect(hooked, isTrue);
    expect(await kit.login().submit(email: 'a@example.com', password: 'secret-pass-1'), isTrue);
    expect(await kit.hasSession, isTrue);
    expect((await kit.backend.getProfile()).emailVerified, isFalse);
    await kit.backend.acceptTerms({'terms': 1});
    expect(adapter.requests.every((r) => r.headers['X-Api-Key'] == 'k'), isTrue);
    expect(adapter.requests.map((r) => r.path), containsAll(['/api/v1/auth/login', '/api/v1/me', '/api/v1/me/accept']));
  });

  test('footer links keep the configured order and skip documents without a label', () {
    final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: MemorySessionStorage(), dio: Dio(), legalTypes: const ['terms', 'privacy', 'eula']).build();
    final opened = <String>[];
    final links = kit.legalFooterLinks(labels: {'privacy': 'Privacy', 'terms': 'Terms'}, onOpen: opened.add);
    expect(links.map((l) => l.label), ['Terms', 'Privacy']);
    links.first.onTap();
    expect(opened, ['terms']);
  });

  test('string overrides from the config apply', () {
    final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: MemorySessionStorage(), dio: Dio(), stringOverrides: const {'loginTitle': 'Welcome back'}).build();
    expect(kit.strings('en').loginTitle, 'Welcome back');
    expect(kit.strings('uk').registerTitle, isNot('Create account'));
  });

  test('an unknown endpoint key fails loudly, a path parameter is encoded', () {
    const e = AuthEndpoints();
    expect(() => e.path('nope'), throwsArgumentError);
    expect(e.path('session', {'id': 'a/b'}), '/me/sessions/a%2Fb');
  });
}

void invitationTests() {
  test('invitations: routes, bodies, dates, and reasons mapped to codes', () async {
    final adapter = FakeAdapter();
    final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: MemorySessionStorage(), configureDio: (d) => d.httpClientAdapter = adapter).build();
    final inv = {'id': 'i1', 'scopeType': 'home', 'scopeId': 'h1', 'email': 'a@example.com', 'role': 'member', 'status': 'pending', 'expiresAt': '2026-02-01T00:00:00.000Z', 'createdAt': '2026-01-01T00:00:00.000Z', 'expired': false};
    adapter.routes['POST /invitations'] = (o) {
      expect(o.data, {'scopeType': 'home', 'scopeId': 'h1', 'email': 'a@example.com', 'role': 'member'});
      return ok({...inv, 'emailSent': false});
    };
    adapter.routes['GET /invitations'] = (o) {
      expect(o.queryParameters, {'scopeType': 'home', 'scopeId': 'h1'});
      return ok([inv]);
    };
    adapter.routes['DELETE /invitations/i1'] = (_) => ok();
    adapter.routes['GET /me/invitations'] = (_) => ok([inv]);
    adapter.routes['POST /me/invitations/i1/accept'] = (_) => errResp(409, 'invitation_closed');
    adapter.routes['POST /me/invitations/i1/decline'] = (_) => ok();

    final c = kit.invitations();
    expect(await c.invite(scopeType: 'home', scopeId: 'h1', email: 'a@example.com', role: 'member'), isTrue);
    expect(c.sent.single.emailSent, isFalse);
    expect(c.sent.single.expiresAt.toUtc(), DateTime.utc(2026, 2));
    await c.loadSent(scopeType: 'home', scopeId: 'h1');
    expect(await c.cancel('i1'), isTrue);
    await c.loadMine();
    expect(c.mine.single.isOpen, isTrue);
    expect(await c.accept('i1'), isFalse);
    expect(c.error, AuthErrorCode.invitationClosed);
    expect(await c.decline('i1'), isTrue);
  });

  test('invitation refusals map to distinct codes', () async {
    for (final (reason, status, code) in [
      ('invitation_expired', 410, AuthErrorCode.invitationExpired),
      ('already_member', 409, AuthErrorCode.alreadyMember),
      ('invitation_forbidden', 403, AuthErrorCode.forbidden),
      ('invitation_not_found', 404, AuthErrorCode.notFound),
      ('invitation_limit', 429, AuthErrorCode.rateLimited),
    ]) {
      final adapter = FakeAdapter()..routes['POST /invitations'] = (_) => errResp(status, reason);
      final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: MemorySessionStorage(), configureDio: (d) => d.httpClientAdapter = adapter).build();
      final c = kit.invitations();
      expect(await c.invite(scopeType: 'home', scopeId: 'h1', email: 'a@example.com', role: 'member'), isFalse, reason: reason);
      expect(c.error, code, reason: reason);
    }
  });
}

void captchaTests() {
  test('captcha: the token goes in X-Captcha-Token for protected actions, and a refusal maps to a code', () async {
    final adapter = FakeAdapter();
    final asked = <String>[];
    final kit = AuthPlatformConfig(
      baseUrl: 'https://x',
      storage: MemorySessionStorage(),
      configureDio: (d) => d.httpClientAdapter = adapter,
      captchaToken: (action) async {
        asked.add(action);
        return action == 'forgot' ? null : 'tok-$action';
      },
    ).build();
    adapter.routes['POST /auth/register'] = (o) => o.headers['X-Captcha-Token'] == 'tok-register' ? ok() : errResp(400, 'captcha_required');
    adapter.routes['POST /auth/login'] = (o) => o.headers['X-Captcha-Token'] == 'tok-login' ? errResp(400, 'captcha_failed') : ok();
    adapter.routes['POST /auth/forgot-password'] = (o) {
      expect(o.headers.containsKey('X-Captcha-Token'), isFalse);
      return errResp(400, 'captcha_required');
    };
    adapter.routes['POST /auth/resend-verification'] = (o) => o.headers['X-Captcha-Token'] == 'tok-resend' ? ok() : errResp(400, 'captcha_required');

    final register = kit.register();
    expect(await register.submit(email: 'a@example.com', password: 'password-1', confirmPassword: 'password-1', termsAccepted: true), isTrue);

    final login = kit.login();
    expect(await login.submit(email: 'a@example.com', password: 'password-1'), isFalse);
    expect(login.error, AuthErrorCode.captchaFailed);

    final reset = kit.resetPassword();
    expect(await reset.requestReset('a@example.com'), isFalse);
    expect(reset.error, AuthErrorCode.captchaRequired);

    expect(await kit.resendVerification('a@example.com').resend(), isTrue);
    expect(asked, ['register', 'login', 'forgot', 'resend']);
  });

  test('every language has text for the captcha errors', () {
    for (final lang in ['en', 'uk', 'pl', 'de', 'cs']) {
      final s = AuthStrings.forLocale(lang);
      expect(s.errorFor(AuthErrorCode.captchaRequired), isNot(startsWith('error.')), reason: lang);
      expect(s.errorFor(AuthErrorCode.captchaFailed), isNot(startsWith('error.')), reason: lang);
    }
  });
}

void passwordlessTests() {
  test('passwordless: request, then verify with a code stores the session; a token works too', () async {
    final adapter = FakeAdapter();
    final storage = MemorySessionStorage();
    final kit = AuthPlatformConfig(
      baseUrl: 'https://x',
      storage: storage,
      configureDio: (d) => d.httpClientAdapter = adapter,
      captchaToken: (a) async => a == 'passwordless' ? 'tok' : null,
    ).build();
    adapter.routes['POST /auth/login-code'] = (o) {
      expect(o.headers['X-Captcha-Token'], 'tok');
      expect(o.data, {'email': 'a@example.com', 'locale': 'pl'});
      return ok();
    };
    adapter.routes['POST /auth/login-code/verify'] = (o) {
      final d = o.data as Map;
      if (d['code'] == '000000') return errResp(400, 'invalid_code');
      expect(d.containsKey('email') ? d['email'] : d['token'], isNotNull);
      return ok({'accessToken': 'acc', 'refreshToken': 'ref'});
    };

    final c = kit.passwordless();
    expect(await c.requestCode(' a@example.com ', locale: 'pl'), isTrue);
    expect(c.step, PasswordlessStep.code);
    expect(await c.submitCode('000000'), isFalse);
    expect(c.error, AuthErrorCode.invalidCode);
    expect(await storage.read(), isNull);
    expect(await c.submitCode('123456'), isTrue);
    expect((await storage.read())!.accessToken, 'acc');

    final viaLink = kit.passwordless();
    expect(await viaLink.signInWithToken('tkn'), isTrue);
  });
}

void twoFactorTests() {
  test('two-factor: the challenge travels from the 401 to the second step, which stores the session', () async {
    final adapter = FakeAdapter();
    final storage = MemorySessionStorage();
    final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: storage, configureDio: (d) => d.httpClientAdapter = adapter).build();
    adapter.routes['POST /auth/login'] = (_) => (status: 401, body: {'reason': 'two_factor_required', 'challenge': 'chal-1'});
    adapter.routes['POST /auth/2fa'] = (o) {
      expect(o.data, {'challenge': 'chal-1', 'code': '123456'});
      return ok({'accessToken': 'acc', 'refreshToken': 'ref'});
    };

    final login = kit.login();
    expect(await login.submit(email: 'a@example.com', password: 'password-1'), isFalse);
    expect(login.error, AuthErrorCode.twoFactorRequired);
    expect(login.twoFactorChallenge, 'chal-1');
    expect(await storage.read(), isNull); // no session before the second factor
    // A 401 with this reason must not trigger a token refresh.
    expect(adapter.requests.where((r) => r.path.contains('refresh')), isEmpty);

    final step = kit.twoFactorChallenge(login.twoFactorChallenge!);
    expect(await step.submit('123456'), isTrue);
    expect((await storage.read())!.accessToken, 'acc');
  });

  test('two-factor: sensitive requests carry the code, setup and recovery routes use the documented bodies', () async {
    final adapter = FakeAdapter();
    final kit = AuthPlatformConfig(baseUrl: 'https://x', storage: MemorySessionStorage(), configureDio: (d) => d.httpClientAdapter = adapter).build();
    final seen = <String, Object?>{};
    adapter.routes['GET /me/2fa'] = (_) => ok({'enabled': true, 'recoveryCodesLeft': 7});
    adapter.routes['POST /me/2fa/setup'] = (o) {
      seen['setup'] = o.data;
      return ok({'secret': 'JBSWY3DPEHPK3PXP', 'otpauthUri': 'otpauth://totp/x'});
    };
    adapter.routes['POST /me/2fa/enable'] = (o) {
      seen['enable'] = o.data;
      return ok({'recoveryCodes': ['AAAAA-BBBBB']});
    };
    adapter.routes['DELETE /me/2fa'] = (o) {
      seen['disable'] = o.data;
      return (status: 204, body: null);
    };
    adapter.routes['POST /me/2fa/recovery-codes'] = (o) {
      seen['regen'] = o.data;
      return ok({'recoveryCodes': ['CCCCC-DDDDD']});
    };
    adapter.routes['POST /me/reauth-code'] = (_) => (status: 204, body: null);
    adapter.routes['DELETE /me'] = (o) {
      seen['delete'] = o.data;
      return ok({'scheduledFor': null});
    };
    adapter.routes['GET /me'] = (_) => ok({'id': '1', 'email': 'a@example.com', 'emailVerified': true, 'locale': 'en', 'hasPassword': true});
    adapter.routes['GET /me/login-methods'] = (_) => ok({'hasPassword': true, 'providers': []});

    final setup = kit.twoFactorSetup();
    await setup.load();
    expect((setup.enabled, setup.twoFactorStatus.recoveryCodesLeft), (true, 7));
    await setup.regenerateRecoveryCodes(password: 'pw', twoFactorCode: '111111');
    expect(seen['regen'], {'password': 'pw', 'twoFactorCode': '111111'});
    await setup.disable(emailCode: '654321', twoFactorCode: '222222');
    expect(seen['disable'], {'emailCode': '654321', 'twoFactorCode': '222222'});
    await setup.requestReauthCode();
    expect(setup.reauthCodeSent, isTrue);

    final account = kit.account();
    await account.load();
    expect(account.needsTwoFactorCode, isTrue);
    await account.delete(password: 'pw', twoFactorCode: '333333');
    expect(seen['delete'], {'password': 'pw', 'twoFactorCode': '333333'});

    final fresh = kit.twoFactorSetup();
    await fresh.begin(password: 'pw');
    expect(seen['setup'], {'password': 'pw'});
    await fresh.enable('123 456');
    expect(seen['enable'], {'code': '123456'});
    expect(fresh.recoveryCodes, ['AAAAA-BBBBB']);
  });
}
