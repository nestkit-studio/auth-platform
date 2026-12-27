import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_flows_test.dart' show FakeAccountBackend, FakeConsent, FakeLegal, FakeSource;

Widget wrap(Widget child) => MaterialApp(home: child);

void main() {
  testWidgets('legal document view renders every block type and the fallback notice', (tester) async {
    final doc = LegalDocument(
      type: 'terms',
      version: 2,
      title: 'Terms',
      effectiveDate: DateTime(2026),
      isFallback: true,
      sections: const [
        LegalSection(heading: 'Data', blocks: [
          LegalText('We keep little.'),
          LegalSubheading('What we keep'),
          LegalBullets(['email', 'locale']),
          LegalTable(headers: ['Item', 'Days'], rows: [
            ['logs', '30']
          ]),
          LegalHighlight(title: 'Note', text: 'Read this', tone: LegalTone.warning),
        ]),
      ],
    );
    await tester.pumpWidget(wrap(Scaffold(body: LegalDocumentView(document: doc))));
    for (final t in ['Terms', 'This document is not available in your language yet.', 'Data', 'We keep little.', 'What we keep', 'email', 'locale', 'Item', 'logs', '30', 'Note', 'Read this']) {
      expect(find.text(t), findsOneWidget, reason: t);
    }
  });

  testWidgets('re-accept inside the grace period shows the change note, the deadline and a Later button', (tester) async {
    final backend = FakeLegal()
      ..status = LegalStatus(pending: [
        LegalDocumentSummary(type: 'terms', version: 3, effectiveDate: DateTime(2026, 3, 1), changeSummary: 'New data sharing', requiredBy: DateTime(2026, 3, 15), blocking: false),
      ]);
    var later = 0;
    await tester.pumpWidget(wrap(TermsReacceptScreen(
      controller: TermsReacceptController(backend: backend),
      onPostponed: () => later++,
    )));
    await tester.pumpAndSettle();
    expect(find.textContaining('New data sharing'), findsOneWidget);
    expect(find.text('Please accept by 2026-03-15.'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Later'));
    expect(later, 1);
  });

  testWidgets('re-accept past the deadline has no Later button', (tester) async {
    final backend = FakeLegal()
      ..status = LegalStatus(pending: [
        LegalDocumentSummary(type: 'terms', version: 3, effectiveDate: DateTime(2026, 3, 1), requiredBy: DateTime(2026, 3, 15), blocking: true),
      ]);
    await tester.pumpWidget(wrap(TermsReacceptScreen(controller: TermsReacceptController(backend: backend))));
    await tester.pumpAndSettle();
    expect(find.text('Later'), findsNothing);
    expect(find.widgetWithText(FilledButton, 'Accept'), findsOneWidget);
  });

  testWidgets('consent screen: switches are off by default, required is locked, accept all saves', (tester) async {
    final backend = FakeConsent();
    var done = 0;
    await tester.pumpWidget(wrap(ConsentScreen(
      controller: ConsentController(backend: backend),
      categories: const [
        ConsentCategoryInfo(id: 'essential', title: 'Essential', description: 'Needed to run'),
        ConsentCategoryInfo(id: 'analytics', title: 'Analytics'),
        ConsentCategoryInfo(id: 'ads', title: 'Ads'),
      ],
      onDone: () => done++,
    )));
    await tester.pumpAndSettle();
    final switches = tester.widgetList<SwitchListTile>(find.byType(SwitchListTile)).toList();
    expect(switches.map((s) => s.value), [true, false, false]);
    expect(switches.first.onChanged, isNull);
    expect(find.text('Always on'), findsNothing); // description text is joined with the label
    await tester.tap(find.widgetWithText(FilledButton, 'Accept all'));
    await tester.pumpAndSettle();
    expect(backend.calls, ['set:{analytics: true, ads: true}']);
    expect(done, 1);
  });

  testWidgets('consent screen: Reject all is as easy as Accept all, Save only after a change', (tester) async {
    final backend = FakeConsent();
    await tester.pumpWidget(wrap(ConsentScreen(
      controller: ConsentController(backend: backend),
      categories: const [ConsentCategoryInfo(id: 'analytics', title: 'Analytics'), ConsentCategoryInfo(id: 'ads', title: 'Ads')],
    )));
    await tester.pumpAndSettle();
    expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Save choices')).onPressed, isNull);
    await tester.tap(find.byType(Switch).first);
    await tester.pump();
    expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Save choices')).onPressed, isNotNull);
    await tester.tap(find.widgetWithText(TextButton, 'Save choices'));
    await tester.pumpAndSettle();
    expect(backend.calls, ['set:{analytics: true}']);
    await tester.tap(find.widgetWithText(TextButton, 'Reject all'));
    await tester.pumpAndSettle();
    expect(backend.calls.last, 'withdraw');
  });

  testWidgets('login shows how long to wait after a rate limit', (tester) async {
    final backend = _Locked();
    await tester.pumpWidget(wrap(LoginScreen(controller: LoginController(backend: backend))));
    await tester.enterText(find.byType(TextField).at(0), 'a@b.c');
    await tester.enterText(find.byType(TextField).at(1), 'pw');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();
    expect(find.text('Too many attempts. Try again later. Try again in 90s.'), findsOneWidget);
  });

  testWidgets('account: a Google-only account sets a password after a fresh proof', (tester) async {
    final b = FakeAccountBackend()..passwordless = true;
    await tester.pumpWidget(wrap(AccountScreen(controller: AccountController(backend: b), socialSource: FakeSource())));
    await tester.pumpAndSettle();
    expect(find.text('Sign-in methods'), findsOneWidget);
    expect(find.text('Google'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'New password'), 'good-password-1');
    await tester.tap(find.widgetWithText(TextButton, 'Set a password'));
    await tester.pumpAndSettle();
    expect(b.calls, contains('setPassword:good-password-1:g-token'));
    expect(find.widgetWithText(TextButton, 'Set a password'), findsNothing); // now it has one
  });

  testWidgets('account: disconnecting a provider shows the backend refusal for the last one', (tester) async {
    final b = FakeAccountBackend()..passwordless = true;
    await tester.pumpWidget(wrap(AccountScreen(controller: AccountController(backend: b), socialSource: FakeSource())));
    await tester.pumpAndSettle();
    b.failWith = AuthErrorCode.lastLoginMethod; // the backend refuses to drop the only way in
    await tester.scrollUntilVisible(find.text('Disconnect'), 100, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Disconnect'));
    await tester.pumpAndSettle();
    expect(find.text('This is your only way to sign in. Set a password first.'), findsWidgets);
  });
}

class _Locked implements CredentialsBackend {
  @override
  Future<void> login(String email, String password) async =>
      throw const AuthPlatformException(AuthErrorCode.rateLimited, retryAfter: Duration(seconds: 90));

  @override
  Future<void> register({required String email, required String password, String? locale, Map<String, int>? acceptedVersions}) async {}
}
