import 'package:auth_platform/auth_platform.dart';
import 'package:flutter_test/flutter_test.dart';

import 'account_flows_test.dart' show FakeAccountBackend;

void main() {
  group('LoginController with allowPhone', () {
    test('accepts an email or a phone number and sends it as typed', () async {
      for (final id in ['a@b.co', '+380 50 123-45-67', '(050) 1234567']) {
        final c = LoginController(backend: FakeAccountBackend(), allowPhone: true);
        expect(await c.submit(email: id, password: 'x'), isTrue, reason: id);
        expect(c.fieldErrors, isEmpty);
      }
    });

    test('rejects something that is neither', () async {
      final c = LoginController(backend: FakeAccountBackend(), allowPhone: true);
      expect(await c.submit(email: 'not-an-id', password: 'x'), isFalse);
      expect(c.fieldErrors, {FieldError.identifierInvalid});
      expect(await c.submit(email: '12345', password: 'x'), isFalse);
    });

    test('a plain controller still wants an email', () async {
      final c = LoginController(backend: FakeAccountBackend());
      expect(await c.submit(email: '+380501234567', password: 'x'), isFalse);
      expect(c.fieldErrors, {FieldError.emailInvalid});
    });
  });
}
