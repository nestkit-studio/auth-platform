import 'package:auth_kit/auth_kit.dart';
import 'package:flutter_test/flutter_test.dart';

class FakeAccountBackend
    implements CredentialsBackend, SocialBackend, AccountBackend {
  AuthErrorCode? failWith;
  final calls = <String>[];

  void _maybeFail() {
    final code = failWith;
    if (code != null) throw AuthKitException(code);
  }

  @override
  Future<void> login(String email, String password) async {
    calls.add('login:$email:$password');
    _maybeFail();
  }

  @override
  Future<void> register({
    required String email,
    required String password,
    String? locale,
    Map<String, int>? acceptedVersions,
  }) async {
    calls.add('register:$email:$locale:$acceptedVersions');
    _maybeFail();
  }

  @override
  Future<void> signInWithGoogle(String idToken) async {
    calls.add('google:$idToken');
    _maybeFail();
  }

  @override
  Future<void> signInWithApple(AppleCredential credential) async {
    calls.add('apple:${credential.idToken}:${credential.givenName}');
    _maybeFail();
  }

  @override
  Future<AccountProfile> getProfile() async {
    _maybeFail();
    return const AccountProfile(
      id: 'u1',
      email: 'a@b.c',
      emailVerified: true,
      locale: 'en',
      hasPassword: true,
    );
  }

  @override
  Future<void> deleteAccount({String? password}) async {
    calls.add('delete:$password');
    _maybeFail();
  }

  @override
  Future<Map<String, dynamic>> exportData() async {
    _maybeFail();
    return {'user': 'u1'};
  }
}

class FakeSource implements SocialCredentialSource {
  String? google = 'g-token';
  AppleCredential? apple =
      const AppleCredential(idToken: 'a-token', givenName: 'Ann');

  @override
  Future<String?> googleIdToken() async => google;

  @override
  Future<AppleCredential?> appleCredential() async => apple;
}

class FakeBio implements BiometricAuthenticator, BiometricPreferenceStore {
  bool available = true;
  bool scanOk = true;
  bool stored = false;
  int scans = 0;

  @override
  Future<bool> isAvailable() async => available;

  @override
  Future<bool> authenticate(String reason) async {
    scans++;
    return scanOk;
  }

  @override
  Future<bool> isEnabled() async => stored;

  @override
  Future<void> setEnabled(bool value) async => stored = value;
}

void main() {
  group('LoginController', () {
    test('validates before calling the backend', () async {
      final b = FakeAccountBackend();
      final c = LoginController(backend: b);
      expect(await c.submit(email: 'nope', password: ''), isFalse);
      expect(c.fieldErrors,
          {FieldError.emailInvalid, FieldError.passwordTooShort});
      expect(c.error, AuthErrorCode.validation);
      expect(b.calls, isEmpty);
    });

    test('trims the email and calls the backend', () async {
      final b = FakeAccountBackend();
      final c = LoginController(backend: b);
      expect(await c.submit(email: ' a@b.c ', password: 'secret'), isTrue);
      expect(b.calls, ['login:a@b.c:secret']);
      expect(c.fieldErrors, isEmpty);
    });

    test('surfaces a backend error code', () async {
      final b = FakeAccountBackend()..failWith = AuthErrorCode.rateLimited;
      final c = LoginController(backend: b);
      expect(await c.submit(email: 'a@b.c', password: 'secret'), isFalse);
      expect(c.error, AuthErrorCode.rateLimited);
    });
  });

  group('RegisterController', () {
    test('collects every field error at once', () async {
      final c = RegisterController(backend: FakeAccountBackend());
      await c.submit(email: 'x', password: 'short', confirmPassword: 'other');
      expect(c.fieldErrors, {
        FieldError.emailInvalid,
        FieldError.passwordTooShort,
        FieldError.passwordsMismatch,
        FieldError.termsNotAccepted,
      });
    });

    test('sends locale and accepted versions', () async {
      final b = FakeAccountBackend();
      final c = RegisterController(backend: b);
      final ok = await c.submit(
        email: 'a@b.c',
        password: 'password1',
        confirmPassword: 'password1',
        termsAccepted: true,
        locale: 'uk',
        acceptedVersions: {'terms': 3},
      );
      expect(ok, isTrue);
      expect(b.calls, ['register:a@b.c:uk:{terms: 3}']);
    });

    test('terms can be made optional', () async {
      final c = RegisterController(
        backend: FakeAccountBackend(),
        requireTerms: false,
      );
      expect(await c.submit(email: 'a@b.c', password: 'password1'), isTrue);
    });
  });

  group('SocialSignInController', () {
    test('google passes the id token', () async {
      final b = FakeAccountBackend();
      final c = SocialSignInController(backend: b, source: FakeSource());
      expect(await c.signInWithGoogle(), isTrue);
      expect(b.calls, ['google:g-token']);
    });

    test('apple passes the credential with the name', () async {
      final b = FakeAccountBackend();
      final c = SocialSignInController(backend: b, source: FakeSource());
      expect(await c.signInWithApple(), isTrue);
      expect(b.calls, ['apple:a-token:Ann']);
    });

    test('a dismissed sheet is not an error', () async {
      final b = FakeAccountBackend();
      final c = SocialSignInController(
        backend: b,
        source: FakeSource()..google = null,
      );
      expect(await c.signInWithGoogle(), isFalse);
      expect(c.status, FlowStatus.idle);
      expect(c.error, isNull);
      expect(b.calls, isEmpty);
    });

    test('a backend failure is reported', () async {
      final b = FakeAccountBackend()..failWith = AuthErrorCode.unauthorized;
      final c = SocialSignInController(backend: b, source: FakeSource());
      expect(await c.signInWithGoogle(), isFalse);
      expect(c.error, AuthErrorCode.unauthorized);
    });
  });

  group('BiometricLockController', () {
    test('cold start with the lock on begins locked', () async {
      final bio = FakeBio()..stored = true;
      final c = BiometricLockController(authenticator: bio, store: bio);
      await c.init();
      expect(c.locked, isTrue);
      expect(await c.unlock('why'), isTrue);
      expect(c.locked, isFalse);
    });

    test('unavailable hardware forces the lock off', () async {
      final bio = FakeBio()
        ..available = false
        ..stored = true;
      final c = BiometricLockController(authenticator: bio, store: bio);
      await c.init();
      expect(c.enabled, isFalse);
      expect(c.locked, isFalse);
      expect(await c.enable('why'), isFalse);
    });

    test('enabling needs a successful scan', () async {
      final bio = FakeBio()..scanOk = false;
      final c = BiometricLockController(authenticator: bio, store: bio);
      await c.init();
      expect(await c.enable('why'), isFalse);
      expect(bio.stored, isFalse);
      expect(c.error, AuthErrorCode.unauthorized);

      bio.scanOk = true;
      expect(await c.enable('why'), isTrue);
      expect(bio.stored, isTrue);
      expect(c.enabled, isTrue);
    });

    test('a failed scan keeps it locked', () async {
      final bio = FakeBio()..stored = true;
      final c = BiometricLockController(authenticator: bio, store: bio);
      await c.init();
      bio.scanOk = false;
      expect(await c.unlock('why'), isFalse);
      expect(c.locked, isTrue);
    });

    test('locks after the grace period in background, not before', () async {
      var now = DateTime(2026, 1, 1, 12);
      final bio = FakeBio()..stored = true;
      final c = BiometricLockController(
        authenticator: bio,
        store: bio,
        now: () => now,
      );
      await c.init();
      await c.unlock('why');

      c.onPaused();
      now = now.add(const Duration(seconds: 10));
      c.onResumed();
      expect(c.locked, isFalse);

      c.onPaused();
      now = now.add(const Duration(seconds: 31));
      c.onResumed();
      expect(c.locked, isTrue);
    });

    test('disable clears the lock and the stored flag', () async {
      final bio = FakeBio()..stored = true;
      final c = BiometricLockController(authenticator: bio, store: bio);
      await c.init();
      await c.disable();
      expect(c.locked, isFalse);
      expect(bio.stored, isFalse);
    });
  });

  group('AccountController', () {
    test('loads the profile', () async {
      final c = AccountController(backend: FakeAccountBackend());
      expect(await c.load(), isTrue);
      expect(c.profile?.email, 'a@b.c');
    });

    test('exports data', () async {
      final c = AccountController(backend: FakeAccountBackend());
      await c.export();
      expect(c.exported, {'user': 'u1'});
    });

    test('delete sends the password and clears the profile', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      await c.load();
      expect(await c.delete(password: 'pw'), isTrue);
      expect(b.calls, ['delete:pw']);
      expect(c.deleted, isTrue);
      expect(c.profile, isNull);
    });

    test('a wrong password does not mark the account deleted', () async {
      final b = FakeAccountBackend()..failWith = AuthErrorCode.unauthorized;
      final c = AccountController(backend: b);
      expect(await c.delete(password: 'bad'), isFalse);
      expect(c.deleted, isFalse);
      expect(c.error, AuthErrorCode.unauthorized);
    });
  });
}
