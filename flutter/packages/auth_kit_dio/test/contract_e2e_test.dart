@TestOn('vm')
library;

import 'dart:io';

import 'package:auth_kit/auth_kit.dart';
import 'package:auth_kit_dio/auth_kit_dio.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// Runs the Dart adapter against a live auth-core server (in-memory stores):
///   cd ../../../server && pnpm build && PORT=4010 ACCESS_TTL=2 node dist/testing/contract-server.js
///   AUTH_KIT_E2E_URL=http://127.0.0.1:4010 flutter test test/contract_e2e_test.dart
/// Skipped without the variable. This is the check that both sides speak one contract.
final _maybeUrl = Platform.environment['AUTH_KIT_E2E_URL'];

void main() {
  final url = _maybeUrl;
  if (url == null) {
    test('contract e2e (set AUTH_KIT_E2E_URL to run)', () {}, skip: 'needs a running contract server');
    return;
  }

  late Dio dio;
  late MemorySessionStorage storage;
  late DioAuthBackend api;
  var expired = 0;
  final email = 'e2e${DateTime.now().microsecondsSinceEpoch}@example.com';
  const password = 'correct-horse-battery';

  Future<List<Map>> mailsTo(String to) async {
    final res = await Dio(BaseOptions(baseUrl: url)).get<List<dynamic>>('/__test/mail');
    return res.data!.cast<Map>().where((m) => m['to'] == to).toList();
  }

  Future<String> lastCode(String to, String template) async {
    final res = await Dio(BaseOptions(baseUrl: url)).get<List<dynamic>>('/__test/mail');
    final m = res.data!.cast<Map>().lastWhere((m) => m['to'] == to && m['template'] == template);
    return (m['params'] as Map)['code'] as String;
  }

  DioAuthBackend client(MemorySessionStorage s, {String device = 'dev-1'}) {
    final d = Dio(BaseOptions(baseUrl: url));
    return DioAuthBackend(dio: d, storage: s, device: DeviceInfo(id: device, name: device), onSessionExpired: () => expired++);
  }

  setUpAll(() {
    storage = MemorySessionStorage();
    api = client(storage);
    dio = api.dio;
  });

  Future<AuthKitException> failure(Future<void> Function() f) async {
    try {
      await f();
    } on AuthKitException catch (e) {
      return e;
    }
    throw StateError('expected a failure');
  }

  test('1. register needs the terms, then verify-by-code signs in', () async {
    expect((await failure(() => api.register(email: email, password: password))).code, AuthErrorCode.termsRequired);
    await api.register(email: email, password: password, locale: 'en', acceptedVersions: {'terms': 1});
    expect((await failure(() => api.register(email: email, password: password, acceptedVersions: {'terms': 1}))).code, AuthErrorCode.conflict);
    expect((await failure(() => api.login(email, password))).code, AuthErrorCode.emailNotVerified);

    await api.verifyEmailWithCode(email, await lastCode(email, 'verify-email'));
    expect(await storage.read(), isNotNull);
    final me = await api.getProfile();
    expect([me.email, me.emailVerified, me.hasPassword], [email, true, true]);
  });

  test('2. an expired access token is refreshed transparently', () async {
    await Future<void>.delayed(const Duration(seconds: 3)); // server access TTL is 2 s
    final before = (await storage.read())!.refreshToken;
    expect((await api.getProfile()).email, email);
    expect((await storage.read())!.refreshToken, isNot(before));
    expect(expired, 0);
  });

  test('3. legal: list, document, status, accept', () async {
    final list = await api.listLegal();
    expect(list.single.type, 'terms');
    final doc = await api.getLegalDocument('terms', 'en');
    expect(doc.sections.single.heading, 'Intro');
    expect((await api.getLegalStatus()).needsReaccept, isFalse);
    await api.acceptTerms({'terms': 1});
    expect((await failure(() => api.acceptTerms({'terms': 9}))).code, AuthErrorCode.validation);
  });

  test('4. a second device shows up in sessions and can be signed out remotely', () async {
    final tablet = MemorySessionStorage();
    final other = client(tablet, device: 'tablet');
    await other.login(email, password);
    final list = await api.listSessions();
    expect(list.length, 2);
    expect(list.where((s) => s.current).length, 1);
    final remote = list.firstWhere((s) => !s.current);
    await api.revokeSession(remote.familyId);
    expect((await failure(() => other.getProfile())).code, AuthErrorCode.unauthorized);
    expect(await tablet.read(), isNull);
    expect((await api.listSessions()).length, 1);
    expect((await api.recentLogins()).any((l) => l.success), isTrue);
  });

  test('5. locale, wrong password and password change', () async {
    expect((await api.updateLocale('uk')).locale, 'uk');
    expect((await failure(() => api.updateLocale('xx'))).code, AuthErrorCode.validation);
    final before = (await storage.read())!.refreshToken;
    expect((await failure(() => api.changePassword(current: 'nope-nope-nope', next: 'brand-new-password'))).code, AuthErrorCode.unauthorized);
    expect((await storage.read())!.refreshToken, before, reason: 'a wrong password must not rotate tokens');
    await api.changePassword(current: password, next: 'brand-new-password');
    expect((await api.getProfile()).email, email);
    await api.login(email, 'brand-new-password');
  });

  test('6. forgot and reset password', () async {
    final fresh = client(MemorySessionStorage(), device: 'phone-2');
    await fresh.forgotPassword(email);
    await fresh.forgotPassword('ghost@example.com'); // same answer for an unknown address
    await Future<void>.delayed(const Duration(milliseconds: 200));
    final token = await fresh.verifyResetCode(email, await lastCode(email, 'reset-password'));
    expect((await failure(() => fresh.resetPassword(resetToken: token, newPassword: 'short'))).code, AuthErrorCode.validation);
    final token2 = await fresh.verifyResetCode(email, await _issueReset(fresh, email, lastCode));
    await fresh.resetPassword(resetToken: token2, newPassword: 'after-reset-password');
    await fresh.login(email, 'after-reset-password');
  });

  test('7. email change goes through the new address, export works', () async {
    await api.login(email, 'after-reset-password');
    final newEmail = 'new$email';
    await api.requestEmailChange(email: newEmail, password: 'after-reset-password');
    await api.confirmEmailChange(email: newEmail, code: await lastCode(newEmail, 'confirm-new-email'));
    expect((await api.getProfile()).email, newEmail);
    final data = await api.exportData();
    expect((data['user'] as Map)['email'], newEmail);
    expect(data['format'], 'auth-core.export/1');
  });

  test('8. delete needs the password and then everything stops working', () async {
    expect((await failure(() => api.deleteAccount(password: 'wrong-wrong-wrong'))).code, AuthErrorCode.unauthorized);
    expect(await api.deleteAccount(password: 'after-reset-password'), isNull);
    expect(await storage.read(), isNull);
    expect((await failure(() => api.login('new$email', 'after-reset-password'))).code, AuthErrorCode.unauthorized);
  });

  test('10. consents: choose before signing in, carry it into the account, withdraw', () async {
    final anon = AnonymousConsentBackend(dio: Dio(BaseOptions(baseUrl: url)), device: DeviceInfo(id: 'e2e-device-${DateTime.now().microsecondsSinceEpoch}'));
    final before = await anon.getConsents();
    expect(before.map((c) => c.category), ['essential', 'analytics', 'ads']);
    expect(before.every((c) => !c.decided), isTrue);
    expect(before.first.granted, isTrue); // required
    await anon.setConsents({'analytics': true, 'ads': true});

    final mail2 = 'consent${DateTime.now().microsecondsSinceEpoch}@example.com';
    final s2 = MemorySessionStorage();
    final me = client(s2, device: 'consent-phone');
    await me.register(email: mail2, password: password, acceptedVersions: {'terms': 1});
    await me.verifyEmailWithCode(mail2, await lastCode(mail2, 'verify-email'));
    expect((await me.getConsents()).every((c) => !c.decided), isTrue);

    // the device id of this client is different from the anonymous one, so claim it explicitly
    final claimer = Dio(BaseOptions(baseUrl: url, headers: {'X-Device-Id': anon.dio.options.headers['X-Device-Id']}));
    final access = (await s2.read())!.accessToken;
    final claimed = await claimer.post<List<dynamic>>('/me/consents/claim', options: Options(headers: {'Authorization': 'Bearer $access'}));
    expect((claimed.data!.cast<Map>().firstWhere((c) => c['category'] == 'analytics'))['granted'], true);

    expect((await me.setConsents({'ads': false})).firstWhere((c) => c.category == 'ads').granted, isFalse);
    expect((await failure(() => me.setConsents({'essential': false}))).code, AuthErrorCode.validation);
    final withdrawn = await me.withdrawAll();
    expect(withdrawn.where((c) => c.granted).map((c) => c.category), ['essential']);
    expect((await me.consentHistory()).length, greaterThanOrEqualTo(3));
  });

  test('11. a Google account: methods, cannot drop the last one, sets a password, then can', () async {
    final gmail = 'g${DateTime.now().microsecondsSinceEpoch}@example.com';
    final st = MemorySessionStorage();
    final g = client(st, device: 'g-phone');
    final token = SocialIdToken(idToken: 'fake:sub-${DateTime.now().microsecondsSinceEpoch}:$gmail');
    expect((await failure(() => g.signInWithGoogle(token))).code, AuthErrorCode.termsRequired);
    await g.signInWithGoogle(token, acceptedVersions: {'terms': 1});

    var m = await g.getLoginMethods();
    expect([m.hasPassword, m.providers], [false, ['google']]);
    final proof = SocialProof(provider: SocialProviderKind.google, idToken: token.idToken);
    expect((await failure(() => g.unlinkProvider('google', social: proof))).code, AuthErrorCode.lastLoginMethod);
    expect((await failure(() => g.setPassword(newPassword: 'short', social: proof))).code, AuthErrorCode.validation);

    await g.setPassword(newPassword: 'google-user-password', social: proof);
    m = await g.getLoginMethods();
    expect(m.hasPassword, isTrue);
    expect((await mailsTo(gmail)).any((x) => x['template'] == 'password-changed'), isTrue);
    expect((await failure(() => g.setPassword(newPassword: 'another-password-1', social: proof))).code, AuthErrorCode.conflict);

    await g.unlinkProvider('google', password: 'google-user-password');
    expect((await g.getLoginMethods()).providers, isEmpty);
    await g.login(gmail, 'google-user-password');
  });

  test('12. repeated wrong passwords lock the account and say how long to wait', () async {
    final lockMail = 'lock${DateTime.now().microsecondsSinceEpoch}@example.com';
    final st = MemorySessionStorage();
    final c = client(st, device: 'lock-phone');
    await c.register(email: lockMail, password: password, acceptedVersions: {'terms': 1});
    await c.verifyEmailWithCode(lockMail, await lastCode(lockMail, 'verify-email'));
    AuthKitException? last;
    for (var i = 0; i < 6; i++) {
      last = await failure(() => c.login(lockMail, 'wrong-password-$i'));
    }
    expect(last!.retryAfter, isNotNull);
    expect(last.retryAfter!.inSeconds, greaterThan(60));
    expect(last.code, AuthErrorCode.rateLimited);
  });

  test('13. passwordless: an existing account signs in with a code, a new one is created, an unknown code fails', () async {
    final known = 'pw${DateTime.now().microsecondsSinceEpoch}@example.com';
    final st = MemorySessionStorage();
    final c = client(st, device: 'pw-phone');
    await c.register(email: known, password: password, acceptedVersions: {'terms': 1});
    await c.verifyEmailWithCode(known, await lastCode(known, 'verify-email'));
    await c.logout();
    expect(await st.read(), isNull);

    await c.requestLoginCode(known);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect((await failure(() => c.loginWithCode(known, '000000'))).code, AuthErrorCode.invalidCode);
    await c.loginWithCode(known, await lastCode(known, 'login-code'));
    expect(await st.read(), isNotNull);
    expect((await c.getProfile()).email, known);

    // A brand-new address: the backend allows sign-up on first sign-in, but wants the documents accepted.
    final fresh = 'new${DateTime.now().microsecondsSinceEpoch}@example.com';
    final st2 = MemorySessionStorage();
    final c2 = client(st2, device: 'pw-phone-2');
    await c2.requestLoginCode(fresh, locale: 'en');
    await Future<void>.delayed(const Duration(milliseconds: 200));
    final code = await lastCode(fresh, 'login-code');
    expect((await failure(() => c2.loginWithCode(fresh, code))).code, AuthErrorCode.termsRequired);
    // The same code still works once the documents are accepted: it is not burned by the refusal.
    await c2.loginWithCode(fresh, code, acceptedVersions: {'terms': 1}, locale: 'en');
    final me = await c2.getProfile();
    expect([me.email, me.emailVerified, me.hasPassword], [fresh, true, false]);

    // Asking for a code for an unknown address looks the same and sends nothing.
    final ghost = 'ghost${DateTime.now().microsecondsSinceEpoch}@example.com';
    final c3 = client(MemorySessionStorage(), device: 'pw-phone-3');
    await c3.requestLoginCode(ghost);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(await mailsTo(ghost), isNotEmpty); // sign-up is on in this server, so a code is sent
  });

  test('14. two-step sign-in: set up, sign in with a challenge, recovery code, sensitive action needs the code', () async {
    final tfMail = 'tf${DateTime.now().microsecondsSinceEpoch}@example.com';
    final st = MemorySessionStorage();
    final c = client(st, device: 'tf-phone');
    await c.register(email: tfMail, password: password, acceptedVersions: {'terms': 1});
    await c.verifyEmailWithCode(tfMail, await lastCode(tfMail, 'verify-email'));

    Future<String> totp(String secret, [int offset = 0]) async {
      final r = await Dio(BaseOptions(baseUrl: url)).get<Map>('/__test/totp', queryParameters: {'secret': secret, 'offset': offset});
      return r.data!['code'] as String;
    }

    // Setup needs proof of identity: a wrong password is refused and nothing is switched on.
    expect((await failure(() => c.beginTwoFactorSetup(password: 'wrong-password-1'))).code, AuthErrorCode.unauthorized);
    final setup = await c.beginTwoFactorSetup(password: password);
    expect(setup.otpauthUri, startsWith('otpauth://totp/'));
    expect((await failure(() => c.enableTwoFactor('000000'))).code, AuthErrorCode.invalidCode);
    final recovery = await c.enableTwoFactor(await totp(setup.secret));
    expect(recovery, hasLength(10));
    expect((await c.getTwoFactorStatus()).enabled, isTrue);

    // A password alone no longer opens a session: the sign-in ends with a challenge.
    await c.logout();
    final stopped = await failure(() => c.login(tfMail, password));
    expect(stopped.code, AuthErrorCode.twoFactorRequired);
    final challenge = stopped.data as String;
    expect(stopped.toString(), isNot(contains(challenge)));
    expect(await st.read(), isNull);
    expect((await failure(() => c.completeTwoFactor(challenge, '000000'))).code, AuthErrorCode.invalidCode);
    await c.completeTwoFactor(challenge, await totp(setup.secret, 1)); // the next step: the one used to enable is spent
    expect(await st.read(), isNotNull);
    final again = await totp(setup.secret, 1);
    expect((await failure(() => c.completeTwoFactor(challenge, again))).code, AuthErrorCode.invalidCode); // challenge is one-time

    // A recovery code works once.
    await c.logout();
    final second = (await failure(() => c.login(tfMail, password))).data as String;
    await c.completeTwoFactor(second, recovery[0]);
    await c.logout();
    final third = (await failure(() => c.login(tfMail, password))).data as String;
    expect((await failure(() => c.completeTwoFactor(third, recovery[0]))).code, AuthErrorCode.invalidCode);
    await c.completeTwoFactor(third, recovery[1]);

    // Sensitive actions need the second factor on top of the password.
    expect((await failure(() => c.deleteAccount(password: password))).code, AuthErrorCode.twoFactorRequired);
    expect((await failure(() => c.deleteAccount(password: password, twoFactorCode: '000000'))).code, AuthErrorCode.invalidCode);
    expect((await failure(() => c.disableTwoFactor(password: password, twoFactorCode: '000000'))).code, AuthErrorCode.invalidCode);
    await c.disableTwoFactor(password: password, twoFactorCode: recovery[2]);
    expect((await c.getTwoFactorStatus()).enabled, isFalse);
    await c.logout();
    await c.login(tfMail, password); // a password signs in again once it is off
    expect(await st.read(), isNotNull);
  });

  test('9. errors never echo what was sent', () async {
    final e = await failure(() => api.login('someone@example.com', 'super-secret-value'));
    expect(e.toString(), isNot(contains('super-secret-value')));
    expect(dio.options.baseUrl, url);
  });
}

/// The first reset code was consumed above; ask again past the cooldown (disabled on the contract server).
Future<String> _issueReset(DioAuthBackend api, String email, Future<String> Function(String, String) lastCode) async {
  await api.forgotPassword(email);
  await Future<void>.delayed(const Duration(milliseconds: 200));
  return lastCode(email, 'reset-password');
}
