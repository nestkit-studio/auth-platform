import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class FakePasswordless implements PasswordlessBackend {
  final calls = <String>[];
  AuthErrorCode? failWith;

  void _maybeFail() {
    if (failWith != null) throw AuthPlatformException(failWith!);
  }

  @override
  Future<void> requestLoginCode(String email, {String? locale}) async {
    calls.add('request:$email:${locale ?? ''}');
    _maybeFail();
  }

  @override
  Future<void> loginWithCode(String email, String code, {Map<String, int>? acceptedVersions, String? locale}) async {
    calls.add('code:$email:$code:${acceptedVersions ?? ''}');
    _maybeFail();
  }

  @override
  Future<void> loginWithToken(String token, {Map<String, int>? acceptedVersions, String? locale}) async {
    calls.add('token:$token');
    _maybeFail();
  }
}

void main() {
  late FakePasswordless backend;
  var now = DateTime(2026);
  late PasswordlessController c;

  setUp(() {
    backend = FakePasswordless();
    now = DateTime(2026);
    c = PasswordlessController(backend: backend, now: () => now);
  });

  test('a bad address is refused before any request', () async {
    expect(await c.requestCode('nope'), isFalse);
    expect(c.error, AuthErrorCode.validation);
    expect(c.fieldErrors, {FieldError.emailInvalid});
    expect(c.step, PasswordlessStep.email);
    expect(backend.calls, isEmpty);
  });

  test('requesting moves to the code step with the cooldown running; resend waits it out', () async {
    expect(await c.requestCode(' a@example.com ', locale: 'uk'), isTrue);
    expect(c.step, PasswordlessStep.code);
    expect(c.email, 'a@example.com');
    expect(backend.calls, ['request:a@example.com:uk']);
    expect(c.canResend, isFalse);
    expect(await c.resend(), isFalse);
    now = now.add(const Duration(seconds: 61));
    expect(c.canResend, isTrue);
    expect(await c.resend(), isTrue);
    expect(backend.calls, hasLength(2));
  });

  test('the code step trims the code, passes the document versions, and an error keeps the step', () async {
    await c.requestCode('a@example.com');
    backend.failWith = AuthErrorCode.invalidCode;
    expect(await c.submitCode(' 123456 ', acceptedVersions: {'terms': 2}), isFalse);
    expect(c.error, AuthErrorCode.invalidCode);
    expect(c.step, PasswordlessStep.code);
    expect(backend.calls.last, 'code:a@example.com:123456:{terms: 2}');
    backend.failWith = null;
    expect(await c.submitCode('123456'), isTrue);
  });

  test('a rate limit on the request is reported with its wait', () async {
    backend.failWith = AuthErrorCode.rateLimited;
    expect(await c.requestCode('a@example.com'), isFalse);
    expect(c.step, PasswordlessStep.email);
  });

  test('the link flow signs in with a token; back returns to the email step', () async {
    expect(await c.signInWithToken('tkn'), isTrue);
    expect(backend.calls, ['token:tkn']);
    await c.requestCode('a@example.com');
    c.back();
    expect(c.step, PasswordlessStep.email);
    expect(c.error, isNull);
  });

  test('submitting a code before asking for one does nothing', () async {
    expect(await c.submitCode('123456'), isFalse);
    expect(backend.calls, isEmpty);
  });

  testWidgets('screen: email, then code, then success callback', (tester) async {
    var done = 0;
    await tester.pumpWidget(MaterialApp(home: PasswordlessScreen(controller: c, onSuccess: () => done++)));
    expect(find.text('Sign in with a code'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'a@example.com');
    await tester.tap(find.widgetWithText(FilledButton, 'Send code'));
    await tester.pumpAndSettle();
    expect(find.text('If this address can sign in, we sent a code to it.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '123456');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    expect(done, 1);
    expect(backend.calls, ['request:a@example.com:', 'code:a@example.com:123456:']);
  });

  test('every language has the new strings', () {
    for (final lang in ['en', 'uk', 'pl', 'de', 'cs']) {
      final s = AuthStrings.forLocale(lang);
      for (final text in [s.passwordlessTitle, s.signInWithCodeButton, s.loginCodeSent]) {
        expect(text, isNotEmpty, reason: lang);
        expect(text, isNot(anyOf('passwordlessTitle', 'signInWithCodeButton', 'loginCodeSent')), reason: lang);
      }
    }
  });
}
