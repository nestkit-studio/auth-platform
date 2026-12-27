import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_flows_test.dart' show FakeAccountBackend, FakeBio;
import 'fakes.dart';

Widget wrap(Widget child) => MaterialApp(home: child);

void main() {
  testWidgets('login: invalid email shows the field error and does not call the backend', (tester) async {
    final backend = FakeAccountBackend();
    await tester.pumpWidget(wrap(LoginScreen(controller: LoginController(backend: backend))));
    await tester.enterText(find.byType(TextField).first, 'nope');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    expect(find.text('Enter a valid email.'), findsOneWidget);
    expect(find.text('Check the highlighted fields.'), findsOneWidget);
    expect(backend.calls, isEmpty);
  });

  testWidgets('login: success fires onSuccess', (tester) async {
    final backend = FakeAccountBackend();
    var done = false;
    await tester.pumpWidget(wrap(LoginScreen(
      controller: LoginController(backend: backend),
      onSuccess: () => done = true,
    )));
    await tester.enterText(find.byType(TextField).at(0), 'a@b.c');
    await tester.enterText(find.byType(TextField).at(1), 'secret');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();
    expect(done, isTrue);
    expect(backend.calls, ['login:a@b.c:secret']);
  });

  testWidgets('login: a slot replaces the button without touching the logic', (tester) async {
    final backend = FakeAccountBackend();
    await tester.pumpWidget(wrap(LoginScreen(
      controller: LoginController(backend: backend),
      slots: AuthSlots(
        primaryButton: (c, {required label, required onPressed, loading = false}) =>
            ElevatedButton(onPressed: onPressed, child: Text('>> $label')),
      ),
    )));
    await tester.enterText(find.byType(TextField).at(0), 'a@b.c');
    await tester.enterText(find.byType(TextField).at(1), 'secret');
    await tester.tap(find.text('>> Sign in'));
    await tester.pumpAndSettle();
    expect(backend.calls, ['login:a@b.c:secret']);
  });

  testWidgets('register: shows terms and mismatch errors together', (tester) async {
    await tester.pumpWidget(wrap(RegisterScreen(controller: RegisterController(backend: FakeAccountBackend()))));
    await tester.enterText(find.byType(TextField).at(0), 'a@b.c');
    await tester.enterText(find.byType(TextField).at(1), 'password1');
    await tester.enterText(find.byType(TextField).at(2), 'password2');
    await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
    await tester.pump();
    expect(find.text('The passwords do not match.'), findsOneWidget);
    expect(find.text('Accept the terms to continue.'), findsOneWidget);
  });

  testWidgets('verify (code): wrong code shows the error text', (tester) async {
    final backend = FakeBackend()..failWith = AuthErrorCode.invalidCode;
    await tester.pumpWidget(wrap(VerifyEmailScreen(
      controller: VerifyEmailController(backend: backend, strategy: const CodeVerify('a@b.c')),
    )));
    await tester.enterText(find.byType(TextField), '000000');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pump();
    expect(find.text('The code is wrong.'), findsOneWidget);
  });

  testWidgets('verify (link): submits the token on open', (tester) async {
    final backend = FakeBackend();
    var done = false;
    await tester.pumpWidget(wrap(VerifyEmailScreen(
      controller: VerifyEmailController(backend: backend, strategy: const LinkVerify(token: 'jwt')),
      onSuccess: () => done = true,
    )));
    await tester.pumpAndSettle();
    expect(backend.calls, ['verifyToken:jwt']);
    expect(done, isTrue);
  });

  testWidgets('reset: walks through the three steps', (tester) async {
    final backend = FakeBackend();
    var done = false;
    await tester.pumpWidget(wrap(ResetPasswordScreen(
      controller: ResetPasswordController(backend: backend),
      onDone: () => done = true,
    )));
    await tester.enterText(find.byType(TextField), 'a@b.c');
    await tester.tap(find.widgetWithText(FilledButton, 'Send code'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '123456');
    await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'new-password');
    await tester.tap(find.widgetWithText(FilledButton, 'Save'));
    await tester.pumpAndSettle();
    expect(done, isTrue);
    expect(backend.calls.last, 'reset:reset-token:new-password');
  });

  testWidgets('terms reaccept: lists pending documents, accept and decline work', (tester) async {
    final backend = FakeBackend()
      ..status = LegalStatus(pending: [
        LegalDocumentSummary(type: 'terms', version: 3, effectiveDate: DateTime(2026)),
      ]);
    var accepted = false;
    var declined = false;
    await tester.pumpWidget(wrap(TermsReacceptScreen(
      controller: TermsReacceptController(backend: backend, onDeclined: () => declined = true),
      onAccepted: () => accepted = true,
    )));
    await tester.pumpAndSettle();
    expect(find.text('terms'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Accept'));
    await tester.pumpAndSettle();
    expect(accepted, isTrue);
    expect(backend.accepted, {'terms': 3});
    await tester.tap(find.widgetWithText(TextButton, 'Decline'));
    expect(declined, isTrue);
  });

  testWidgets('biometric gate: locked shows the lock screen, unlock reveals the app', (tester) async {
    final bio = FakeBio()..stored = true;
    final ctl = BiometricLockController(authenticator: bio, store: bio);
    await ctl.init();
    await tester.pumpWidget(wrap(BiometricGate(controller: ctl, child: const Text('secret app'))));
    expect(find.text('secret app'), findsNothing);
    await tester.tap(find.widgetWithText(FilledButton, 'Unlock'));
    await tester.pumpAndSettle();
    expect(find.text('secret app'), findsOneWidget);
  });

  testWidgets('legal screen renders the document', (tester) async {
    final backend = FakeBackend();
    await tester.pumpWidget(wrap(LegalScreen(
      controller: LegalController(backend: backend),
      type: 'terms',
      locale: 'en',
    )));
    await tester.pumpAndSettle();
    expect(find.text('T'), findsWidgets);
  });
}
