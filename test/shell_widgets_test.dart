import 'package:auth_platform/auth_platform.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

Widget wrap(Widget child) => MaterialApp(home: Scaffold(body: child));

void main() {
  group('PendingRedirect', () {
    test('keeps in-app paths and hands them over once', () {
      final r = PendingRedirect()..set('/shared/abc?x=1');
      expect(r.location, '/shared/abc?x=1');
      expect(r.take(), '/shared/abc?x=1');
      expect(r.take(), isNull);
    });

    test('ignores anything that could leave the app', () {
      final r = PendingRedirect();
      for (final bad in ['https://evil.example', '//evil.example', r'/\evil.example', 'shared/abc', 'javascript:alert(1)', '']) {
        r.set(bad);
        expect(r.location, isNull, reason: bad);
      }
    });

    test('a rejected value does not erase an earlier good one', () {
      final r = PendingRedirect()..set('/a');
      r.set('//x');
      expect(r.take(), '/a');
    });
  });

  group('AuthLinkParser', () {
    const parser = AuthLinkParser(oauthScheme: 'myapp');

    test('reads tokens from the fragment of a callback', () {
      final link = parser.parse(Uri.parse('myapp://auth/callback#access_token=a&refresh_token=r')) as OAuthCallback;
      expect(link.isSuccess, isTrue);
      expect(link.refreshToken, 'r');
    });

    test('a callback without a token, or with an error, is an error, not silence', () {
      expect((parser.parse(Uri.parse('myapp://auth/callback')) as OAuthCallback).error, 'missing_token');
      expect((parser.parse(Uri.parse('myapp://auth/callback#error=google_failed')) as OAuthCallback).error, 'google_failed');
    });

    test('a token in the query of a callback is not accepted', () {
      expect((parser.parse(Uri.parse('myapp://auth/callback?access_token=a')) as OAuthCallback).isSuccess, isFalse);
    });

    test('verify and reset links carry their token', () {
      final v = parser.parse(Uri.parse('https://app.example.com/verify-email?token=t1')) as EmailTokenLink;
      expect((v.kind, v.token), (EmailTokenKind.verifyEmail, 't1'));
      final r = parser.parse(Uri.parse('https://app.example.com/reset-password/?token=t2')) as EmailTokenLink;
      expect((r.kind, r.token), (EmailTokenKind.resetPassword, 't2'));
    });

    test('other links and links without a token are left to the router', () {
      expect(parser.parse(Uri.parse('https://app.example.com/shared/1')), isNull);
      expect(parser.parse(Uri.parse('https://app.example.com/verify-email')), isNull);
      expect(const AuthLinkParser().parse(Uri.parse('myapp://auth/callback#access_token=a')), isNull);
    });
  });

  testWidgets('legal footer shows the agreement and calls the right link', (tester) async {
    final opened = <String>[];
    await tester.pumpWidget(wrap(LegalFooter(links: [
      LegalFooterLink(label: 'Terms', onTap: () => opened.add('terms')),
      LegalFooterLink(label: 'Privacy', onTap: () => opened.add('privacy')),
    ])));
    expect(find.text('By continuing you agree to:'), findsOneWidget);
    await tester.tap(find.text('Privacy'));
    expect(opened, ['privacy']);
  });

  testWidgets('verify banner is hidden when confirmed, resends once and then waits out the cooldown', (tester) async {
    final backend = FakeBackend();
    var now = DateTime(2026);
    final c = ResendVerificationController(backend: backend, email: 'a@example.com', now: () => now);

    await tester.pumpWidget(wrap(VerifyEmailBanner(controller: c, verified: true)));
    expect(find.text('Please confirm your email address.'), findsNothing);

    await tester.pumpWidget(wrap(VerifyEmailBanner(controller: c, verified: false)));
    expect(find.text('Please confirm your email address.'), findsOneWidget);
    await tester.tap(find.text('Send again'));
    await tester.pump();
    expect(backend.calls, ['resend:a@example.com']);
    expect(find.text('We sent you a new message.'), findsOneWidget);
    expect(find.text('Send again'), findsNothing);

    expect(await c.resend(), isFalse);
    now = now.add(const Duration(seconds: 61));
    expect(c.canResend, isTrue);
  });
}
