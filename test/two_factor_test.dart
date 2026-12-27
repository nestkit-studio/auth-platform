import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_flows_test.dart' show FakeAccountBackend;

class FakeTwoFactor implements TwoFactorBackend {
  final calls = <String>[];
  AuthErrorCode? failWith;
  var enabled = false;
  var left = 0;

  void _maybeFail() {
    if (failWith != null) throw AuthPlatformException(failWith!);
  }

  @override
  Future<void> completeTwoFactor(String challenge, String code) async {
    calls.add('complete:$challenge:$code');
    _maybeFail();
  }

  @override
  Future<TwoFactorStatus> getTwoFactorStatus() async {
    _maybeFail();
    return TwoFactorStatus(enabled: enabled, recoveryCodesLeft: left);
  }

  @override
  Future<TwoFactorSetup> beginTwoFactorSetup({String? password, SocialProof? social, String? emailCode}) async {
    calls.add('begin:$password:${social?.idToken}:$emailCode');
    _maybeFail();
    return const TwoFactorSetup(secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/App:a?secret=JBSWY3DPEHPK3PXP');
  }

  @override
  Future<List<String>> enableTwoFactor(String code) async {
    calls.add('enable:$code');
    _maybeFail();
    enabled = true;
    left = 2;
    return const ['AAAAA-BBBBB', 'CCCCC-DDDDD'];
  }

  @override
  Future<void> disableTwoFactor({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) async {
    calls.add('disable:$password:$emailCode:$twoFactorCode');
    _maybeFail();
    enabled = false;
  }

  @override
  Future<List<String>> regenerateRecoveryCodes({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) async {
    calls.add('regen:$password:$twoFactorCode');
    _maybeFail();
    return const ['EEEEE-FFFFF'];
  }

  @override
  Future<void> requestReauthCode() async {
    calls.add('reauthCode');
    _maybeFail();
  }
}

class ChallengingCredentials implements CredentialsBackend {
  @override
  Future<void> login(String email, String password) async =>
      throw const AuthPlatformException(AuthErrorCode.twoFactorRequired, data: 'challenge-xyz');

  @override
  Future<void> register({required String email, required String password, String? locale, Map<String, int>? acceptedVersions}) async {}
}

Widget wrap(Widget child) => MaterialApp(home: child);

void main() {
  group('sign-in with a second factor', () {
    test('the login controller keeps the challenge but not in its error text', () async {
      final c = LoginController(backend: ChallengingCredentials());
      expect(await c.submit(email: 'a@example.com', password: 'password-1'), isFalse);
      expect(c.error, AuthErrorCode.twoFactorRequired);
      expect(c.twoFactorChallenge, 'challenge-xyz');
      expect(const AuthPlatformException(AuthErrorCode.twoFactorRequired, data: 'challenge-xyz').toString(), isNot(contains('challenge-xyz')));
      c.clearError();
      expect(c.twoFactorChallenge, isNull);
    });

    test('no challenge for other errors', () async {
      final f = FakeAccountBackend()..failWith = AuthErrorCode.unauthorized;
      final c = LoginController(backend: f);
      await c.submit(email: 'a@example.com', password: 'password-1');
      expect(c.twoFactorChallenge, isNull);
    });

    testWidgets('login screen hands the challenge to the app instead of showing an error', (tester) async {
      String? got;
      final c = LoginController(backend: ChallengingCredentials());
      await tester.pumpWidget(wrap(LoginScreen(controller: c, onTwoFactorRequired: (ch) => got = ch)));
      await tester.enterText(find.byType(TextField).first, 'a@example.com');
      await tester.enterText(find.byType(TextField).last, 'password-1');
      await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
      await tester.pumpAndSettle();
      expect(got, 'challenge-xyz');
      expect(find.text('Enter the code from your authenticator app.'), findsNothing);
    });

    testWidgets('without a handler the login screen shows the message', (tester) async {
      final c = LoginController(backend: ChallengingCredentials());
      await tester.pumpWidget(wrap(LoginScreen(controller: c)));
      await tester.enterText(find.byType(TextField).first, 'a@example.com');
      await tester.enterText(find.byType(TextField).last, 'password-1');
      await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
      await tester.pumpAndSettle();
      expect(find.text('Enter the code from your authenticator app.'), findsOneWidget);
    });

    test('the challenge controller refuses a short code locally, trims dashes and spaces, and reports a wrong code', () async {
      final b = FakeTwoFactor();
      final c = TwoFactorChallengeController(backend: b, challenge: 'ch');
      expect(await c.submit('123'), isFalse);
      expect(b.calls, isEmpty);
      expect(await c.submit(' abcde-fghjk '), isTrue);
      expect(b.calls, ['complete:ch:abcdefghjk']);
      b.failWith = AuthErrorCode.invalidCode;
      expect(await c.submit('123456'), isFalse);
      expect(c.error, AuthErrorCode.invalidCode);
    });

    testWidgets('challenge screen: type the code, success callback', (tester) async {
      final b = FakeTwoFactor();
      var done = 0;
      await tester.pumpWidget(wrap(TwoFactorChallengeScreen(controller: TwoFactorChallengeController(backend: b, challenge: 'ch'), onSuccess: () => done++)));
      expect(find.text('Enter the code from your authenticator app, or a recovery code.'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '123456');
      await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
      await tester.pumpAndSettle();
      expect(done, 1);
    });
  });

  group('setup', () {
    test('turning it on: proof, then the secret, then the first code gives the recovery codes once', () async {
      final b = FakeTwoFactor();
      final c = TwoFactorSetupController(backend: b);
      expect(await c.enable('123456'), isFalse); // nothing started
      expect(await c.begin(password: 'pw'), isTrue);
      expect(c.setup!.secret, 'JBSWY3DPEHPK3PXP');
      b.failWith = AuthErrorCode.invalidCode;
      expect(await c.enable('000000'), isFalse);
      expect(c.setup, isNotNull);
      b.failWith = null;
      expect(await c.enable('123 456'), isTrue);
      expect(c.setup, isNull);
      expect(c.enabled, isTrue);
      expect(c.recoveryCodes, ['AAAAA-BBBBB', 'CCCCC-DDDDD']);
      expect(b.calls.last, 'enable:123456');
      c.recoveryCodesSaved();
      expect(c.recoveryCodes, isEmpty);
    });

    test('turning it off and regenerating carry the proof and the code', () async {
      final b = FakeTwoFactor()..enabled = true;
      final c = TwoFactorSetupController(backend: b);
      await c.load();
      expect(c.enabled, isTrue);
      expect(await c.regenerateRecoveryCodes(password: 'pw', twoFactorCode: '111111'), isTrue);
      expect(c.recoveryCodes, ['EEEEE-FFFFF']);
      expect(await c.disable(password: 'pw', twoFactorCode: '222222'), isTrue);
      expect(c.enabled, isFalse);
      expect(b.calls, ['regen:pw:111111', 'disable:pw:null:222222']);
    });

    testWidgets('setup screen: password, secret with a QR slot, code, recovery codes', (tester) async {
      final b = FakeTwoFactor();
      var done = 0;
      await tester.pumpWidget(wrap(TwoFactorSetupScreen(
        controller: TwoFactorSetupController(backend: b),
        qrBuilder: (c, uri) => Text('QR:$uri'),
        onDone: () => done++,
      )));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'pw');
      await tester.tap(find.widgetWithText(FilledButton, 'Turn on'));
      await tester.pumpAndSettle();
      expect(find.text('JBSWY3DPEHPK3PXP'), findsOneWidget);
      expect(find.textContaining('QR:otpauth://totp/App:a'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '123456');
      await tester.tap(find.widgetWithText(FilledButton, 'Turn on'));
      await tester.pumpAndSettle();
      expect(find.textContaining('AAAAA-BBBBB'), findsOneWidget);
      expect(find.text('Save these codes somewhere safe. Each works once, and they are shown only now.'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'I saved them'));
      await tester.pumpAndSettle();
      expect(done, 1);
    });

    testWidgets('an account without a password asks for an emailed code', (tester) async {
      final b = FakeTwoFactor();
      await tester.pumpWidget(wrap(TwoFactorSetupScreen(controller: TwoFactorSetupController(backend: b), hasPassword: false)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send me a code'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '654321');
      await tester.tap(find.widgetWithText(FilledButton, 'Turn on'));
      await tester.pumpAndSettle();
      expect(b.calls, ['reauthCode', 'begin:null:null:654321']);
    });
  });

  group('sensitive account actions with a second factor', () {
    testWidgets('delete adds the code field, and sends the code with the password', (tester) async {
      final acc = FakeAccountBackend();
      final tf = FakeTwoFactor()..enabled = true;
      final c = AccountController(backend: acc, twoFactor: tf);
      await tester.pumpWidget(wrap(AccountScreen(controller: c)));
      await tester.pumpAndSettle();
      expect(c.needsTwoFactorCode, isTrue);
      expect(find.text('Authenticator or recovery code'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextField, 'Current password'), 'secret-pw');
      await tester.enterText(find.widgetWithText(TextField, 'Authenticator or recovery code'), '123456');
      await tester.scrollUntilVisible(find.widgetWithText(TextButton, 'Delete my account'), 200, scrollable: find.byType(Scrollable).first);
      await tester.tap(find.widgetWithText(TextButton, 'Delete my account'));
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(TextButton, 'Delete my account')));
      await tester.pumpAndSettle();
      expect(acc.calls.last, 'delete:secret-pw:null:2fa=123456');
    });

    testWidgets('no code field when the account has no second factor', (tester) async {
      final c = AccountController(backend: FakeAccountBackend(), twoFactor: FakeTwoFactor());
      await tester.pumpWidget(wrap(AccountScreen(controller: c)));
      await tester.pumpAndSettle();
      expect(c.needsTwoFactorCode, isFalse);
      expect(find.text('Authenticator or recovery code'), findsNothing);
    });

    testWidgets('a passwordless account with no Google/Apple proves itself with an emailed code', (tester) async {
      final acc = FakeAccountBackend()..passwordless = true;
      final tf = FakeTwoFactor();
      final c = AccountController(backend: acc, twoFactor: tf);
      await tester.pumpWidget(wrap(AccountScreen(controller: c)));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Send me a code').first, 200, scrollable: find.byType(Scrollable).first);
      await tester.tap(find.text('Send me a code').first);
      await tester.pumpAndSettle();
      expect(tf.calls, contains('reauthCode'));
      await tester.enterText(find.widgetWithText(TextField, 'Code from the email').last, '654321');
      await tester.scrollUntilVisible(find.widgetWithText(TextButton, 'Delete my account'), 200, scrollable: find.byType(Scrollable).first);
      await tester.tap(find.widgetWithText(TextButton, 'Delete my account'));
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(TextButton, 'Delete my account')));
      await tester.pumpAndSettle();
      expect(acc.calls.last, 'delete:null:null:email=654321');
    });
  });

  test('every language has the two-factor texts', () {
    for (final lang in ['en', 'uk', 'pl', 'de', 'cs']) {
      final s = AuthStrings.forLocale(lang);
      final texts = [
        s.twoFactorTitle, s.twoFactorChallengeIntro, s.twoFactorCodeLabel, s.twoFactorSetupIntro, s.twoFactorSecretLabel, s.twoFactorEnableButton,
        s.twoFactorDisableButton, s.twoFactorOnLabel, s.recoveryCodesTitle, s.recoveryCodesWarning, s.recoveryCodesSavedButton, s.regenerateCodesButton,
        s.sendReauthCodeButton, s.errorFor(AuthErrorCode.twoFactorRequired), s.recoveryCodesLeft(3),
      ];
      for (final t in texts) {
        expect(t, isNotEmpty, reason: lang);
        expect(t, isNot(contains('{n}')), reason: lang);
        expect(t.startsWith('error.'), isFalse, reason: lang);
      }
    }
  });
}
