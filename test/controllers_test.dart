import 'package:auth_platform/auth_platform.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

void main() {
  group('VerifyEmailController', () {
    test('code mode submits email and code', () async {
      final backend = FakeBackend();
      final c = VerifyEmailController(
        backend: backend,
        strategy: const CodeVerify('a@b.c'),
      );
      expect(await c.submit('123456'), isTrue);
      expect(backend.calls, ['verifyCode:a@b.c:123456']);
      expect(c.status, FlowStatus.success);
    });

    test('link mode submits the token', () async {
      final backend = FakeBackend();
      final c = VerifyEmailController(
        backend: backend,
        strategy: const LinkVerify(token: 'jwt'),
      );
      expect(await c.submit(), isTrue);
      expect(backend.calls, ['verifyToken:jwt']);
    });

    test('maps a backend failure to an error code', () async {
      final backend = FakeBackend()..failWith = AuthErrorCode.invalidCode;
      final c = VerifyEmailController(
        backend: backend,
        strategy: const CodeVerify('a@b.c'),
      );
      expect(await c.submit('000000'), isFalse);
      expect(c.status, FlowStatus.failure);
      expect(c.error, AuthErrorCode.invalidCode);
    });

    test('resend is blocked during the cooldown and allowed after', () async {
      var now = DateTime(2026, 1, 1, 12);
      final backend = FakeBackend();
      final c = VerifyEmailController(
        backend: backend,
        strategy: const CodeVerify('a@b.c'),
        now: () => now,
      );
      expect(c.canResend, isTrue);
      expect(await c.resend(), isTrue);
      expect(c.canResend, isFalse);
      expect(await c.resend(), isFalse);
      expect(backend.calls, ['resend:a@b.c']);

      now = now.add(const Duration(seconds: 61));
      expect(c.canResend, isTrue);
      expect(c.resendRemaining, Duration.zero);
    });

    test('resend does nothing in link mode', () async {
      final backend = FakeBackend();
      final c = VerifyEmailController(
        backend: backend,
        strategy: const LinkVerify(token: 'jwt'),
      );
      expect(await c.resend(), isFalse);
      expect(backend.calls, isEmpty);
    });
  });

  group('ResetPasswordController', () {
    test('walks email → code → password → done', () async {
      final backend = FakeBackend();
      final c = ResetPasswordController(backend: backend);
      expect(c.step, ResetStep.requestEmail);

      await c.requestReset('a@b.c');
      expect(c.step, ResetStep.enterCode);

      await c.submitCode('123456');
      expect(c.step, ResetStep.newPassword);

      await c.setNewPassword('new-pass');
      expect(c.step, ResetStep.done);
      expect(backend.calls.last, 'reset:reset-token:new-pass');
    });

    test('stays on the step when the code is wrong', () async {
      final backend = FakeBackend();
      final c = ResetPasswordController(backend: backend);
      await c.requestReset('a@b.c');
      backend.failWith = AuthErrorCode.invalidCode;
      expect(await c.submitCode('000000'), isFalse);
      expect(c.step, ResetStep.enterCode);
      expect(c.error, AuthErrorCode.invalidCode);
    });

    test('link mode jumps straight to the new password', () async {
      final backend = FakeBackend();
      final c = ResetPasswordController(backend: backend)
        ..startWithToken('from-link');
      expect(c.step, ResetStep.newPassword);
      await c.setNewPassword('new-pass');
      expect(backend.calls.last, 'reset:from-link:new-pass');
    });

    test('password cannot be set before a token exists', () async {
      final c = ResetPasswordController(backend: FakeBackend());
      expect(await c.setNewPassword('x'), isFalse);
    });
  });

  group('TermsReacceptController', () {
    final pending = [
      LegalDocumentSummary(
        type: 'terms',
        version: 3,
        effectiveDate: DateTime(2026, 1, 1),
      ),
      LegalDocumentSummary(
        type: 'privacy',
        version: 2,
        effectiveDate: DateTime(2026, 1, 1),
      ),
    ];

    test('accept sends pending versions and clears the status', () async {
      final backend = FakeBackend()..status = LegalStatus(pending: pending);
      final c = TermsReacceptController(backend: backend);
      await c.load();
      expect(c.needsReaccept, isTrue);

      expect(await c.accept(), isTrue);
      expect(backend.accepted, {'terms': 3, 'privacy': 2});
      expect(c.needsReaccept, isFalse);
    });

    test('decline calls back and does not touch the backend', () {
      var declined = false;
      final backend = FakeBackend();
      TermsReacceptController(
        backend: backend,
        onDeclined: () => declined = true,
      ).decline();
      expect(declined, isTrue);
      expect(backend.accepted, isNull);
    });
  });

  group('LegalController', () {
    test('opens a document', () async {
      final c = LegalController(backend: FakeBackend());
      expect(await c.open('terms', 'en'), isTrue);
      expect(c.current?.type, 'terms');
    });

    test('reports not found', () async {
      final backend = FakeBackend()..failWith = AuthErrorCode.notFound;
      final c = LegalController(backend: backend);
      expect(await c.open('nope', 'en'), isFalse);
      expect(c.error, AuthErrorCode.notFound);
    });
  });

  test('a controller disposed mid-request does not throw', () async {
    final c = LegalController(backend: FakeBackend());
    final f = c.open('terms', 'en');
    c.dispose();
    await f;
  });
}
