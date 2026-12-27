import 'package:auth_kit_dio/auth_kit_dio.dart';
import 'package:auth_kit_platform/auth_kit_platform.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  test('session storage round-trips and clears', () async {
    final s = SecureSessionStorage();
    expect(await s.read(), isNull);
    await s.save(const TokenPair(accessToken: 'a', refreshToken: 'r'));
    final t = await s.read();
    expect([t?.accessToken, t?.refreshToken], ['a', 'r']);
    await s.save(const TokenPair(accessToken: 'a2'));
    expect((await s.read())?.refreshToken, isNull);
    await s.clear();
    expect(await s.read(), isNull);
  });

  test('biometric preference defaults to off and persists', () async {
    final p = SecureBiometricPreferenceStore();
    expect(await p.isEnabled(), isFalse);
    await p.setEnabled(true);
    expect(await p.isEnabled(), isTrue);
    await p.setEnabled(false);
    expect(await p.isEnabled(), isFalse);
  });
}
