import '../core.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'secure_session_storage.dart' show secureTokenStorage;
import 'package:local_auth/local_auth.dart';

/// Face ID, Touch ID and Android biometrics through `local_auth`.
class LocalAuthAuthenticator implements BiometricAuthenticator {
  LocalAuthAuthenticator({LocalAuthentication? auth}) : _auth = auth ?? LocalAuthentication();

  final LocalAuthentication _auth;

  @override
  Future<bool> isAvailable() async {
    try {
      return await _auth.isDeviceSupported() && (await _auth.getAvailableBiometrics()).isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<bool> authenticate(String reason) async {
    try {
      return await _auth.authenticate(localizedReason: reason);
    } catch (_) {
      return false;
    }
  }
}

/// Keeps the lock on/off flag in the platform keystore.
class SecureBiometricPreferenceStore implements BiometricPreferenceStore {
  SecureBiometricPreferenceStore({FlutterSecureStorage? storage, this.key = 'auth_platform.biometric_enabled'})
      : _storage = storage ?? secureTokenStorage;

  final FlutterSecureStorage _storage;
  final String key;

  @override
  Future<bool> isEnabled() async => (await _storage.read(key: key)) == '1';

  @override
  Future<void> setEnabled(bool value) => _storage.write(key: key, value: value ? '1' : '0');
}
