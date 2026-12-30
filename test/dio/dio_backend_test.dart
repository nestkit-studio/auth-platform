import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:auth_platform/auth_platform.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Handler = ({int status, Object? body}) Function(RequestOptions);

/// Routes by "METHOD /path" and records every request.
class FakeAdapter implements HttpClientAdapter {
  final routes = <String, Handler>{};
  final requests = <RequestOptions>[];
  final responseHeaders = <String, Map<String, String>>{};

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options);
    final handler = routes['${options.method} ${options.path}'];
    if (handler == null) throw StateError('no route for ${options.method} ${options.path}');
    final r = handler(options);
    return ResponseBody.fromString(jsonEncode(r.body), r.status, headers: {
      Headers.contentTypeHeader: ['application/json'],
      for (final e in (responseHeaders['${options.method} ${options.path}'] ?? const <String, String>{}).entries) e.key: [e.value],
    });
  }

  @override
  void close({bool force = false}) {}
}

({int status, Object? body}) ok([Object? body]) => (status: 200, body: body);
({int status, Object? body}) errResp(int status, [String? reason]) =>
    (status: status, body: reason == null ? {} : {'reason': reason});

void main() {
  late FakeAdapter adapter;
  late MemorySessionStorage storage;
  late DioAuthBackend backend;
  late Dio dio;
  var expired = 0;

  setUp(() {
    adapter = FakeAdapter();
    storage = MemorySessionStorage();
    expired = 0;
    dio = Dio(BaseOptions(baseUrl: 'https://api.test', validateStatus: (s) => s != null && s < 400))
      ..httpClientAdapter = adapter;
    backend = DioAuthBackend(
      dio: dio,
      storage: storage,
      device: const DeviceInfo(id: 'dev-1', name: 'Pixel'),
      onSessionExpired: () => expired++,
    );
  });

  test('login stores the tokens and sends device headers', () async {
    adapter.routes['POST /auth/login'] = (_) => ok({'accessToken': 'a1', 'refreshToken': 'r1'});
    await backend.login('a@b.c', 'pw');
    final t = await storage.read();
    expect([t?.accessToken, t?.refreshToken], ['a1', 'r1']);
    expect(adapter.requests.single.headers['X-Device-Id'], 'dev-1');
    expect(adapter.requests.single.data, {'email': 'a@b.c', 'password': 'pw'});
  });

  test('error bodies map to codes, statuses are the fallback', () async {
    Future<AuthErrorCode> codeOf(Handler h) async {
      adapter.routes['POST /auth/login'] = h;
      try {
        await backend.login('a@b.c', 'pw');
      } on AuthPlatformException catch (e) {
        return e.code;
      }
      throw StateError('no error');
    }

    expect(await codeOf((_) => errResp(401, 'invalid_credentials')), AuthErrorCode.unauthorized);
    expect(await codeOf((_) => errResp(401, 'social_token_invalid')), AuthErrorCode.unauthorized);
    expect(await codeOf((_) => errResp(403, 'email_not_verified')), AuthErrorCode.emailNotVerified);
    expect(await codeOf((_) => errResp(429, 'account_locked')), AuthErrorCode.rateLimited);
    expect(await codeOf((_) => errResp(409)), AuthErrorCode.conflict);
    expect(await codeOf((_) => errResp(410)), AuthErrorCode.expiredCode);
    expect(await codeOf((_) => errResp(500)), AuthErrorCode.unknown);
  });

  test('register sends optional fields only when given', () async {
    adapter.routes['POST /auth/register'] = (_) => ok();
    await backend.register(email: 'a@b.c', password: 'pw', locale: 'uk', acceptedVersions: {'terms': 3});
    expect(adapter.requests.last.data, {
      'email': 'a@b.c', 'password': 'pw', 'locale': 'uk', 'acceptedVersions': {'terms': 3},
    });
    await backend.register(email: 'a@b.c', password: 'pw');
    expect(adapter.requests.last.data, {'email': 'a@b.c', 'password': 'pw'});
  });

  test('social sign-in sends the nonce and the accepted versions, never the names', () async {
    adapter.routes['POST /auth/apple'] = (_) => ok({'accessToken': 'a', 'refreshToken': 'r'});
    await backend.signInWithApple(
      const AppleCredential(idToken: 'tok', nonce: 'raw', authorizationCode: 'code', givenName: 'Ann'),
      acceptedVersions: {'terms': 3},
    );
    expect(adapter.requests.last.data, {
      'idToken': 'tok', 'nonce': 'raw', 'authorizationCode': 'code', 'acceptedVersions': {'terms': 3},
    });
    adapter.routes['POST /auth/google'] = (_) => ok({'accessToken': 'a'});
    await backend.signInWithGoogle(const SocialIdToken(idToken: 'g'));
    expect(adapter.requests.last.data, {'idToken': 'g'});
  });

  test('delete and email change carry a social proof for passwordless accounts', () async {
    adapter.routes['DELETE /me'] = (_) => ok();
    adapter.routes['POST /me/email'] = (_) => ok();
    const proof = SocialProof(provider: SocialProviderKind.apple, idToken: 'fresh', nonce: 'n');
    await backend.deleteAccount(social: proof);
    expect(adapter.requests.last.data, {'social': {'provider': 'apple', 'idToken': 'fresh', 'nonce': 'n'}});
    await backend.requestEmailChange(email: 'n@b.c', social: proof);
    expect((adapter.requests.last.data as Map)['social'], isNotNull);
  });

  test('new reasons map to dedicated codes', () async {
    Future<AuthErrorCode> codeOf(int status, String reason) async {
      adapter.routes['POST /auth/register'] = (_) => errResp(status, reason);
      try {
        await backend.register(email: 'a@b.c', password: 'pw');
      } on AuthPlatformException catch (e) {
        return e.code;
      }
      throw StateError('no error');
    }

    expect(await codeOf(400, 'terms_not_accepted'), AuthErrorCode.termsRequired);
    expect(await codeOf(401, 'reauth_required'), AuthErrorCode.reauthRequired);
    expect(await codeOf(400, 'password_breached'), AuthErrorCode.passwordBreached);
    expect(await codeOf(429, 'rate_limited'), AuthErrorCode.rateLimited);
    expect(await codeOf(401, 'reuse_detected'), AuthErrorCode.unauthorized);
  });

  test('an error never carries the request body, headers or URL', () async {
    adapter.routes['POST /auth/login'] = (_) => errResp(401, 'invalid_credentials');
    try {
      await backend.login('a@b.c', 'super-secret-password');
    } on AuthPlatformException catch (e) {
      expect(e.toString(), isNot(contains('super-secret-password')));
      expect(e.toString(), isNot(contains('api.test')));
      expect(e.cause, isA<TransportCause>());
    }
  });

  test('verify by code stores the session the server returns', () async {
    adapter.routes['POST /auth/verify-email'] = (_) => ok({'accessToken': 'a', 'refreshToken': 'r'});
    await backend.verifyEmailWithCode('a@b.c', '123456');
    expect((await storage.read())?.accessToken, 'a');
  });

  test('reset flow returns the reset token', () async {
    adapter.routes['POST /auth/verify-reset-code'] = (_) => ok({'resetToken': 'rt'});
    expect(await backend.verifyResetCode('a@b.c', '123456'), 'rt');
  });

  test('legal documents are parsed', () async {
    adapter.routes['GET /legal/terms'] = (o) {
      expect(o.queryParameters, {'lang': 'uk', 'format': 'rich'});
      return ok({
        'type': 'terms', 'version': 2, 'title': 'T', 'effectiveDate': '2026-01-01',
        'sections': [{'heading': 'h', 'paragraphs': ['p']}, {'paragraphs': []}],
      });
    };
    final d = await backend.getLegalDocument('terms', 'uk');
    expect(d.version, 2);
    expect(d.sections.first.paragraphs, ['p']);
    expect(d.sections.last.heading, isNull);
  });

  test('rich blocks, the change note and the fallback flag are parsed; unknown blocks keep their text', () async {
    adapter.routes['GET /legal/privacy'] = (_) => ok({
          'type': 'privacy', 'version': 3, 'title': 'P', 'effectiveDate': '2026-01-01', 'changeSummary': 'New', 'isFallback': true,
          'sections': [
            {'heading': 'H', 'blocks': [
              {'type': 'text', 'text': 'a'},
              {'type': 'subheading', 'text': 's'},
              {'type': 'bullets', 'items': ['x', 'y']},
              {'type': 'table', 'headers': ['k', 'v'], 'rows': [['1', '2']]},
              {'type': 'highlight', 'title': 'T', 'text': 'B', 'tone': 'danger'},
              {'type': 'video', 'text': 'fallback text'},
            ]},
          ],
        });
    final d = await backend.getLegalDocument('privacy', 'uk');
    expect([d.changeSummary, d.isFallback], ['New', true]);
    final blocks = d.sections.single.blocks;
    expect(blocks.map((b) => b.runtimeType.toString()), ['LegalText', 'LegalSubheading', 'LegalBullets', 'LegalTable', 'LegalHighlight', 'LegalText']);
    expect((blocks[4] as LegalHighlight).tone, LegalTone.danger);
    expect((blocks[5] as LegalText).text, 'fallback text');
  });

  test('legal status carries the deadline and whether it blocks', () async {
    adapter.routes['GET /me/legal-status'] = (_) => ok({
          'needsReaccept': true, 'blocking': false,
          'pending': [{'type': 'terms', 'version': 3, 'effectiveDate': '2026-03-01', 'changeSummary': 'x', 'requiredBy': '2026-03-15', 'blocking': false}],
        });
    final st = await backend.getLegalStatus();
    expect(st.blocking, isFalse);
    expect(st.pending.single.requiredBy, DateTime.parse('2026-03-15'));
    expect(st.pending.single.changeSummary, 'x');
  });

  test('retry-after comes from the body, or from the header', () async {
    adapter.routes['POST /auth/login'] = (_) => (status: 429, body: {'reason': 'account_locked', 'retryAfter': 120});
    var e = await _fail(() => backend.login('a@b.c', 'pw'));
    expect([e.code, e.retryAfter], [AuthErrorCode.rateLimited, const Duration(seconds: 120)]);

    adapter.routes['POST /auth/login'] = (_) => (status: 429, body: <String, Object?>{});
    adapter.responseHeaders['POST /auth/login'] = {'retry-after': '45'};
    e = await _fail(() => backend.login('a@b.c', 'pw'));
    expect(e.retryAfter, const Duration(seconds: 45));

    adapter.responseHeaders.clear();
    adapter.routes['POST /auth/login'] = (_) => errResp(401, 'invalid_credentials');
    e = await _fail(() => backend.login('a@b.c', 'pw'));
    expect(e.retryAfter, isNull);
  });

  test('login methods, set password and unlink', () async {
    adapter.routes['GET /me/login-methods'] = (_) => ok({'hasPassword': false, 'providers': ['google']});
    final m = await backend.getLoginMethods();
    expect([m.hasPassword, m.providers], [false, ['google']]);

    adapter.routes['POST /me/password'] = (o) {
      expect(o.data, {'newPassword': 'good-password', 'social': {'provider': 'google', 'idToken': 'fresh'}});
      return ok({'accessToken': 'new-a', 'refreshToken': 'new-r'});
    };
    await backend.setPassword(newPassword: 'good-password', social: const SocialProof(provider: SocialProviderKind.google, idToken: 'fresh'));
    expect((await storage.read())!.accessToken, 'new-a');

    adapter.routes['DELETE /me/identities/google'] = (o) {
      expect(o.data, {'password': 'pw'});
      return ok();
    };
    await backend.unlinkProvider('google', password: 'pw');

    adapter.routes['DELETE /me/identities/apple'] = (_) => errResp(409, 'last_login_method');
    expect((await _fail(() => backend.unlinkProvider('apple', password: 'pw'))).code, AuthErrorCode.lastLoginMethod);
  });

  test('a suspended account is its own error, not a generic failure', () async {
    adapter.routes['POST /auth/login'] = (_) => errResp(403, 'account_suspended');
    expect((await _fail(() => backend.login('a@b.c', 'pw'))).code, AuthErrorCode.accountSuspended);
  });

  test('consents: read, save, withdraw, history, claim', () async {
    final state = [
      {'category': 'essential', 'granted': true, 'decided': false, 'required': true, 'updatedAt': null},
      {'category': 'analytics', 'granted': false, 'decided': false, 'required': false, 'updatedAt': null},
    ];
    adapter.routes['GET /me/consents'] = (_) => ok(state);
    final got = await backend.getConsents();
    expect(got.map((c) => [c.category, c.granted, c.required]), [['essential', true, true], ['analytics', false, false]]);

    adapter.routes['PUT /me/consents'] = (o) {
      expect(o.data, {'choices': {'analytics': true}});
      return ok([state[0], {'category': 'analytics', 'granted': true, 'decided': true, 'required': false, 'updatedAt': '2026-01-01T00:00:00.000Z'}]);
    };
    final set = await backend.setConsents({'analytics': true});
    expect(set[1].decided, isTrue);
    expect(set[1].updatedAt, DateTime.utc(2026));

    adapter.routes['DELETE /me/consents'] = (_) => ok(state);
    expect((await backend.withdrawAll()).length, 2);
    adapter.routes['POST /me/consents/claim'] = (_) => ok(state);
    expect((await backend.claimDeviceChoices()).length, 2);
    adapter.routes['GET /me/consents/history'] = (_) => ok([{'category': 'analytics', 'granted': true, 'at': '2026-01-01T00:00:00.000Z'}]);
    expect((await backend.consentHistory()).single.category, 'analytics');
  });

  test('anonymous consents use the device header and the /consents routes', () async {
    final d = Dio(BaseOptions(baseUrl: 'https://api.test'))..httpClientAdapter = adapter;
    final anon = AnonymousConsentBackend(dio: d, device: const DeviceInfo(id: 'device-abcdef-01'));
    final state = [
      {'category': 'essential', 'granted': true, 'decided': false, 'required': true},
      {'category': 'ads', 'granted': false, 'decided': false, 'required': false},
    ];
    adapter.routes['GET /consents'] = (o) {
      expect(o.headers['X-Device-Id'], 'device-abcdef-01');
      return ok(state);
    };
    adapter.routes['PUT /consents'] = (o) => ok(state);
    await anon.getConsents();
    await anon.withdrawAll();
    expect((adapter.requests.last.data as Map)['choices'], {'ads': false}); // required ones are never sent
  });

  test('sessions and logins are parsed', () async {
    adapter.routes['GET /me/sessions'] = (_) => ok([
          {'familyId': 'f1', 'deviceName': 'Pixel', 'ip': null, 'createdAt': '2026-01-01T00:00:00Z',
           'lastUsedAt': '2026-01-02T00:00:00Z', 'current': true},
        ]);
    final s = await backend.listSessions();
    expect(s.single.current, isTrue);
    expect(s.single.deviceName, 'Pixel');
  });

  test('401 refreshes once, stores the new pair and retries', () async {
    await storage.save(const TokenPair(accessToken: 'old', refreshToken: 'r1'));
    var calls = 0;
    adapter.routes['GET /me'] = (o) {
      calls++;
      return o.headers['Authorization'] == 'Bearer new'
          ? ok({'id': 'u1', 'email': 'a@b.c', 'emailVerified': true, 'locale': 'en', 'hasPassword': true})
          : errResp(401);
    };
    adapter.routes['POST /auth/refresh'] = (o) {
      expect(o.data, {'refreshToken': 'r1'});
      return ok({'accessToken': 'new', 'refreshToken': 'r2'});
    };
    final p = await backend.getProfile();
    expect(p.email, 'a@b.c');
    expect(calls, 2);
    expect((await storage.read())?.refreshToken, 'r2');
  });

  group('a failing refresh keeps the session unless the token was refused', () {
    Future<void> run(({int status, Object? body}) Function(RequestOptions) refresh) async {
      await storage.save(const TokenPair(accessToken: 'old', refreshToken: 'r1'));
      adapter.routes['GET /me/sessions'] = (_) => errResp(401);
      adapter.routes['POST /auth/refresh'] = refresh;
      await expectLater(backend.listSessions(), throwsA(isA<AuthPlatformException>()));
    }

    for (final status in [429, 500, 502, 503]) {
      test('$status on refresh', () async {
        await run((_) => errResp(status));
        expect((await storage.read())?.refreshToken, 'r1');
        expect(expired, 0);
      });
    }

    test('a failed refresh reports its own cause, not the original 401', () async {
      await storage.save(const TokenPair(accessToken: 'old', refreshToken: 'r1'));
      adapter.routes['GET /me/sessions'] = (_) => errResp(401);
      adapter.routes['POST /auth/refresh'] = (_) => errResp(503);
      await expectLater(
        backend.listSessions(),
        throwsA(isA<AuthPlatformException>().having((e) => e.code, 'code', isNot(AuthErrorCode.unauthorized))),
      );
    });

    test('rotated_recently with nothing newer in storage keeps the session', () async {
      await run((_) => errResp(401, 'rotated_recently'));
      expect((await storage.read())?.refreshToken, 'r1');
      expect(expired, 0);
    });

    for (final status in [400, 401, 403]) {
      test('$status on refresh ends the session', () async {
        await run((_) => errResp(status));
        expect(await storage.read(), isNull);
        expect(expired, 1);
      });
    }
  });

  test('parallel 401s trigger a single refresh', () async {
    await storage.save(const TokenPair(accessToken: 'old', refreshToken: 'r1'));
    adapter.routes['GET /me/sessions'] = (o) =>
        o.headers['Authorization'] == 'Bearer new' ? ok([]) : errResp(401);
    var refreshes = 0;
    adapter.routes['POST /auth/refresh'] = (_) {
      refreshes++;
      return ok({'accessToken': 'new', 'refreshToken': 'r2'});
    };
    await Future.wait([backend.listSessions(), backend.listSessions(), backend.listSessions()]);
    expect(refreshes, 1);
  });

  test('a 401 for a wrong password does not trigger a refresh', () async {
    await storage.save(const TokenPair(accessToken: 'a', refreshToken: 'r1'));
    adapter.routes['DELETE /me'] = (_) => errResp(401, 'wrong_password');
    var refreshes = 0;
    adapter.routes['POST /auth/refresh'] = (_) {
      refreshes++;
      return ok({'accessToken': 'n'});
    };
    await expectLater(
      backend.deleteAccount(password: 'bad'),
      throwsA(isA<AuthPlatformException>().having((e) => e.code, 'code', AuthErrorCode.unauthorized)),
    );
    expect(refreshes, 0);
    expect((await storage.read())?.refreshToken, 'r1');
  });

  test('a rejected refresh clears the session and reports expiry', () async {
    await storage.save(const TokenPair(accessToken: 'old', refreshToken: 'r1'));
    adapter.routes['GET /me'] = (_) => errResp(401);
    adapter.routes['POST /auth/refresh'] = (_) => errResp(401, 'reuse_detected');
    await expectLater(backend.getProfile(), throwsA(isA<AuthPlatformException>()));
    expect(await storage.read(), isNull);
    expect(expired, 1);
  });

  test('logout sends no body and clears local tokens even when the server fails', () async {
    await storage.save(const TokenPair(accessToken: 'a', refreshToken: 'r'));
    adapter.routes['POST /auth/logout'] = (_) => errResp(500);
    await expectLater(backend.logout(), throwsA(isA<AuthPlatformException>()));
    expect(await storage.read(), isNull);
  });

  test('delete account clears tokens', () async {
    await storage.save(const TokenPair(accessToken: 'a', refreshToken: 'r'));
    adapter.routes['DELETE /me'] = (o) {
      expect(o.data, {'password': 'pw'});
      return ok({'scheduledFor': null});
    };
    expect(await backend.deleteAccount(password: 'pw'), isNull);
    expect(await storage.read(), isNull);
  });

  test('a scheduled deletion returns its date and still clears the tokens', () async {
    await storage.save(const TokenPair(accessToken: 'a', refreshToken: 'r'));
    adapter.routes['DELETE /me'] = (_) => ok({'scheduledFor': '2026-02-01T00:00:00.000Z'});
    expect(await backend.deleteAccount(password: 'pw'), DateTime.utc(2026, 2, 1));
    expect(await storage.read(), isNull);
  });

  test('signing in during the grace period reports the cancelled deletion', () async {
    var told = 0;
    final b = DioAuthBackend(dio: Dio(BaseOptions(baseUrl: 'https://api.test'))..httpClientAdapter = adapter, storage: storage, onDeletionCancelled: () => told++);
    adapter.routes['POST /auth/login'] = (_) => ok({'accessToken': 'a', 'refreshToken': 'r', 'deletionCancelled': true});
    await b.login('a@b.c', 'pw');
    expect(told, 1);
  });

  test('export is a POST and can carry a password', () async {
    adapter.routes['POST /me/export'] = (o) {
      expect(o.data, {'password': 'pw'});
      return ok({'format': 'auth-platform.export/1'});
    };
    expect((await backend.exportData(password: 'pw'))['format'], 'auth-platform.export/1');
  });
}

Future<AuthPlatformException> _fail(Future<void> Function() f) async {
  try {
    await f();
  } on AuthPlatformException catch (e) {
    return e;
  }
  throw StateError('expected a failure');
}
