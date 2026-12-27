import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_flows_test.dart' show FakeAccountBackend, FakeBio, FakeSessions, FakeSource;

Widget wrap(Widget child) => MaterialApp(home: child);

void main() {
  group('bundled translations', () {
    test('every locale has every key of the English table', () {
      final en = authStringTables['en']!.keys.toSet();
      for (final entry in authStringTables.entries) {
        expect(entry.value.keys.toSet(), en, reason: 'locale ${entry.key}');
        expect(entry.value.values.every((v) => v.trim().isNotEmpty), isTrue, reason: entry.key);
      }
    });

    test('every error code and field error resolves in every locale', () {
      for (final code in authStringTables.keys) {
        final s = AuthStrings.forLocale(code);
        for (final e in AuthErrorCode.values) {
          expect(s.errorFor(e), isNot(startsWith('error.')), reason: '$code $e');
        }
        for (final f in FieldError.values) {
          expect(s.fieldError(f), isNot(startsWith('field.')), reason: '$code $f');
        }
      }
    });

    test('the deletion notice carries the date in every locale', () {
      for (final code in authStringTables.keys) {
        final msg = AuthStrings.forLocale(code).deletionScheduledMessage(DateTime.utc(2026, 2, 1, 12));
        expect(msg, contains('2026-02-01'), reason: code);
        expect(msg, isNot(contains('{date}')), reason: code);
      }
    });

    test('single strings can be overridden by key; the rest keep their translation', () {
      final s = AuthStrings.forLocale('uk', overrides: {'error.unauthorized': 'Невірний логін або пароль', 'loginTitle': 'З поверненням'});
      expect(s.errorFor(AuthErrorCode.unauthorized), 'Невірний логін або пароль');
      expect(s.loginTitle, 'З поверненням');
      expect(s.registerTitle, authStringTables['uk']!['registerTitle']);
      expect(s.errorFor(AuthErrorCode.network), authStringTables['uk']!['error.network']);
    });

    test('a partial table falls back to English for what it lacks, and unknown keys show themselves', () {
      const partial = MapAuthStrings({'loginTitle': 'Hola'});
      expect(partial.loginTitle, 'Hola');
      expect(partial.registerTitle, 'Create account');
      expect(partial.errorFor(AuthErrorCode.invalidCode), 'The code is wrong.');
    });

    test('every key an error code or field can ask for is listed', () {
      for (final e in AuthErrorCode.values) {
        expect(authStringKeys, contains('error.${e.name}'));
      }
      for (final f in FieldError.values) {
        expect(authStringKeys, contains('field.${f.name}'));
      }
    });

    test('placeholders are filled and unknown locales fall back to English', () {
      expect(AuthStrings.forLocale('uk').resendIn(30), contains('30'));
      expect(AuthStrings.forLocale('uk').resendIn(30), isNot(contains('{n}')));
      expect(AuthStrings.forLocale('xx').loginTitle, 'Sign in');
      expect(AuthStrings.forLocale('de').loginTitle, 'Anmelden');
    });
  });

  testWidgets('social buttons: a new account without terms triggers onTermsRequired', (tester) async {
    final backend = FakeAccountBackend()..failWith = AuthErrorCode.termsRequired;
    var terms = 0;
    await tester.pumpWidget(wrap(Scaffold(
      body: SocialButtons(
        controller: SocialSignInController(backend: backend, source: FakeSource()),
        onTermsRequired: () => terms++,
      ),
    )));
    await tester.tap(find.text('Continue with Google'));
    await tester.pumpAndSettle();
    expect(terms, 1);
    expect(find.text('Accept the terms to continue.'), findsNothing); // the app handles it
  });

  testWidgets('social buttons: success fires onSuccess, Apple can be hidden', (tester) async {
    var ok = 0;
    await tester.pumpWidget(wrap(Scaffold(
      body: SocialButtons(
        controller: SocialSignInController(backend: FakeAccountBackend(), source: FakeSource()),
        showApple: false,
        onSuccess: () => ok++,
      ),
    )));
    expect(find.text('Continue with Apple'), findsNothing);
    await tester.tap(find.text('Continue with Google'));
    await tester.pumpAndSettle();
    expect(ok, 1);
  });

  testWidgets('security screen: lists devices, revokes another one, signs out', (tester) async {
    final b = FakeSessions();
    var out = false;
    await tester.pumpWidget(wrap(SecurityScreen(
      controller: SessionsController(backend: b),
      onSignedOut: () => out = true,
    )));
    await tester.pumpAndSettle();
    expect(find.text('This device'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Sign out').first);
    await tester.pumpAndSettle();
    expect(b.calls, contains(anyOf('revoke:tablet', 'revoke:old')));
    await tester.scrollUntilVisible(find.widgetWithText(TextButton, 'Sign out everywhere'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.widgetWithText(TextButton, 'Sign out everywhere'));
    await tester.pumpAndSettle();
    expect(b.calls, contains('logoutAll'));
    expect(out, isTrue);
  });

  testWidgets('account screen: delete asks for confirmation and sends the password', (tester) async {
    final b = FakeAccountBackend();
    var deleted = false;
    DateTime? when = DateTime(2000);
    b.scheduledFor = DateTime.utc(2026, 2, 1);
    await tester.pumpWidget(wrap(AccountScreen(
      controller: AccountController(backend: b),
      onDeleted: (d) {
        deleted = true;
        when = d;
      },
    )));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Current password'), 'pw');
    await tester.scrollUntilVisible(find.widgetWithText(TextButton, 'Delete my account'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.widgetWithText(TextButton, 'Delete my account'));
    await tester.pumpAndSettle();
    expect(find.text('This permanently deletes your account and data. It cannot be undone.'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(b.calls.where((c) => c.startsWith('delete')), isEmpty);

    await tester.tap(find.widgetWithText(TextButton, 'Delete my account'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(TextButton, 'Delete my account')));
    await tester.pumpAndSettle();
    expect(b.calls, contains('delete:pw:null'));
    expect(deleted, isTrue);
    expect(when, DateTime.utc(2026, 2, 1));
  });

  testWidgets('account screen: a passwordless account deletes with a fresh social proof', (tester) async {
    final b = FakeAccountBackend()..passwordless = true;
    await tester.pumpWidget(wrap(AccountScreen(
      controller: AccountController(backend: b),
      socialSource: FakeSource(),
    )));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(TextField, 'Current password'), findsNothing);
    await tester.scrollUntilVisible(find.widgetWithText(TextButton, 'Delete my account'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.widgetWithText(TextButton, 'Delete my account'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.widgetWithText(TextButton, 'Delete my account')));
    await tester.pumpAndSettle();
    expect(b.calls, contains('delete:null:g-token'));
  });

  testWidgets('account screen: biometric switch needs a scan to turn on', (tester) async {
    final bio = FakeBio();
    final ctl = BiometricLockController(authenticator: bio, store: bio);
    await ctl.init();
    await tester.pumpWidget(wrap(AccountScreen(controller: AccountController(backend: FakeAccountBackend()), biometric: ctl)));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    expect(bio.scans, 1);
    expect(bio.stored, isTrue);
  });

  testWidgets('password fields hide their text and toggle on request', (tester) async {
    await tester.pumpWidget(wrap(LoginScreen(controller: LoginController(backend: FakeAccountBackend()))));
    TextField password() => tester.widget<TextField>(find.byType(TextField).at(1));
    expect(password().obscureText, isTrue);
    expect(password().autocorrect, isFalse);
    expect(password().enableSuggestions, isFalse);
    await tester.tap(find.byIcon(Icons.visibility));
    await tester.pump();
    expect(password().obscureText, isFalse);
  });
}
