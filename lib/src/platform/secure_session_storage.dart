import '../dio/session_storage.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The keystore settings the package uses for tokens. Android: values are encrypted with a key held in the Android Keystore
/// (EncryptedSharedPreferences). iOS: the item is readable after the first unlock (so a background refresh works) but is bound to
/// this device: it is not restored from a backup onto another phone and does not sync through iCloud Keychain.
const secureTokenStorage = FlutterSecureStorage(
  aOptions: AndroidOptions(encryptedSharedPreferences: true),
  iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
);

/// Tokens in the platform keystore (Keychain / EncryptedSharedPreferences), with the settings of [secureTokenStorage].
class SecureSessionStorage implements SessionStorage {
  SecureSessionStorage({FlutterSecureStorage? storage, this.prefix = 'auth_platform'})
      : _storage = storage ?? secureTokenStorage;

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
