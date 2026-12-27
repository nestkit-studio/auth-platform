import 'package:auth_kit_dio/auth_kit_dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  AuthKit build({bool phone = false}) =>
      AuthKitConfig(baseUrl: 'http://x', storage: MemorySessionStorage(), loginWithPhone: phone).build();

  test('login takes only an email unless the config allows a phone', () {
    expect(build().login().allowPhone, isFalse);
    expect(build(phone: true).login().allowPhone, isTrue);
  });
}
