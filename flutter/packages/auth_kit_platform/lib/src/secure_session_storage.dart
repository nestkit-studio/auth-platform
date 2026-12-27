import 'package:auth_kit_dio/auth_kit_dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Tokens in the platform keystore (Keychain / EncryptedSharedPreferences).
class SecureSessionStorage implements SessionStorage {
  SecureSessionStorage({FlutterSecureStorage? storage, this.prefix = 'auth_kit'})
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;
  final String prefix;

  String get _access => '$prefix.access';
  String get _refresh => '$prefix.refresh';

  @override
  Future<TokenPair?> read() async {
    final access = await _storage.read(key: _access);
    if (access == null) return null;
    return TokenPair(accessToken: access, refreshToken: await _storage.read(key: _refresh));
  }

  @override
  Future<void> save(TokenPair tokens) async {
    await _storage.write(key: _access, value: tokens.accessToken);
    if (tokens.refreshToken != null) {
      await _storage.write(key: _refresh, value: tokens.refreshToken);
    } else {
      await _storage.delete(key: _refresh);
    }
  }

  @override
  Future<void> clear() async {
    await _storage.delete(key: _access);
    await _storage.delete(key: _refresh);
  }
}
