import 'package:auth_platform/auth_platform.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  AuthPlatform build({bool phone = false}) =>
      AuthPlatformConfig(baseUrl: 'http://x', storage: MemorySessionStorage(), loginWithPhone: phone).build();

  test('login takes only an email unless the config allows a phone', () {
    expect(build().login().allowPhone, isFalse);
    expect(build(phone: true).login().allowPhone, isTrue);
  });
}
