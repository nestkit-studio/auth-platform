@TestOn('vm')
library;

import 'dart:io';

import 'package:auth_kit/auth_kit.dart';
import 'package:auth_kit_dio/auth_kit_dio.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// Grace-period deletion against a live auth-core server started with a deletion grace:
///   PORT=4011 DELETION_GRACE_MS=2592000000 node dist/testing/contract-server.js
///   AUTH_KIT_E2E_GRACE_URL=http://127.0.0.1:4011 flutter test test/contract_grace_e2e_test.dart
final _maybeUrl = Platform.environment['AUTH_KIT_E2E_GRACE_URL'];

void main() {
  final url = _maybeUrl;
  if (url == null) {
    test('grace e2e (set AUTH_KIT_E2E_GRACE_URL to run)', () {}, skip: 'needs a server with a deletion grace');
    return;
  }

  final email = 'grace${DateTime.now().microsecondsSinceEpoch}@example.com';
  const password = 'correct-horse-battery';
  var cancelledNotices = 0;
  final storage = MemorySessionStorage();
  final api = DioAuthBackend(
    dio: Dio(BaseOptions(baseUrl: url)),
    storage: storage,
    device: const DeviceInfo(id: 'dev-grace', name: 'Grace phone'),
    onDeletionCancelled: () => cancelledNotices++,
  );
  final admin = Dio(BaseOptions(baseUrl: url));

  Future<List<Map>> mails() async => (await admin.get<List<dynamic>>('/__test/mail')).data!.cast<Map>();

  test('delete schedules, login restores, a second delete is purged after the date', () async {
    await api.register(email: email, password: password, acceptedVersions: {'terms': 1});
    final code = ((await mails()).lastWhere((m) => m['to'] == email)['params'] as Map)['code'] as String;
    await api.verifyEmailWithCode(email, code);

    final due = await api.deleteAccount(password: password);
    expect(due, isNotNull);
    expect(due!.isAfter(DateTime.now().add(const Duration(days: 29))), isTrue);
    expect(await storage.read(), isNull);
    expect((await mails()).any((m) => m['to'] == email && m['template'] == 'deletion-scheduled'), isTrue);

    await api.login(email, password); // signing in cancels it
    expect(cancelledNotices, 1);
    expect((await mails()).any((m) => m['to'] == email && m['template'] == 'deletion-cancelled'), isTrue);
    expect((await api.getProfile()).email, email);

    final again = await api.deleteAccount(password: password);
    expect(again, isNotNull);
    await admin.post<dynamic>('/__test/advance', data: {'ms': 31 * 24 * 60 * 60 * 1000});
    final purged = await admin.post<dynamic>('/__test/purge');
    expect((purged.data as Map)['erased'], greaterThanOrEqualTo(1));
    try {
      await api.login(email, password);
      fail('the account should be gone');
    } on AuthKitException catch (e) {
      expect(e.code, AuthErrorCode.unauthorized);
    }
  });

  test('export is a POST with the contract format and no secrets', () async {
    final other = 'export$email';
    await api.register(email: other, password: password, acceptedVersions: {'terms': 1});
    final code = ((await mails()).lastWhere((m) => m['to'] == other)['params'] as Map)['code'] as String;
    await api.verifyEmailWithCode(other, code);
    final data = await api.exportData();
    expect(data['format'], 'auth-core.export/1');
    expect((data['user'] as Map)['email'], other);
    expect((data['consents'] as List).single['type'], 'terms');
    expect((data['loginHistory'] as List), isNotEmpty);
    expect(data.toString(), isNot(contains('passwordHash')));
    expect(data.toString(), isNot(contains('h(')));
  });
}
