import 'package:auth_platform/auth_platform.dart';
import 'package:flutter_test/flutter_test.dart';

class FakeAccountBackend
    implements CredentialsBackend, SocialBackend, AccountBackend {
  AuthErrorCode? failWith;
  bool passwordless = false;
  DateTime? scheduledFor;
  List<String> providers = const ['google'];
  final calls = <String>[];

  void _maybeFail() {
    final code = failWith;
    if (code != null) throw AuthPlatformException(code);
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
  Future<void> signInWithGoogle(SocialIdToken token, {Map<String, int>? acceptedVersions}) async {
    calls.add('google:${token.idToken}:${token.nonce}:$acceptedVersions');
    _maybeFail();
  }

  @override
  Future<void> signInWithApple(AppleCredential credential, {Map<String, int>? acceptedVersions}) async {
    calls.add('apple:${credential.idToken}:${credential.givenName}:${credential.authorizationCode}');
    _maybeFail();
  }

  @override
  Future<AccountProfile> getProfile() async {
    _maybeFail();
    return AccountProfile(
      id: 'u1',
      email: 'a@b.c',
      emailVerified: true,
      locale: 'en',
      hasPassword: !passwordless,
    );
  }

  @override
  Future<DateTime?> deleteAccount({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    calls.add('delete:$password:${social?.idToken}${emailCode == null ? '' : ':email=$emailCode'}${twoFactorCode == null ? '' : ':2fa=$twoFactorCode'}');
    _maybeFail();
    return scheduledFor;
  }

  @override
  Future<Map<String, dynamic>> exportData({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    calls.add('export:$password');
    _maybeFail();
    return {'user': 'u1'};
  }

  @override
  Future<AccountProfile> updateLocale(String locale) async {
    calls.add('locale:$locale');
    _maybeFail();
    return AccountProfile(
      id: 'u1',
      email: 'a@b.c',
      emailVerified: true,
      locale: locale,
      hasPassword: true,
    );
  }

  @override
  Future<void> requestEmailChange({required String email, String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    calls.add('emailReq:$email:$password:${social?.idToken}');
    _maybeFail();
  }

  @override
  Future<LoginMethods> getLoginMethods() async {
    _maybeFail();
    return LoginMethods(hasPassword: !passwordless, providers: providers);
  }

  @override
  Future<void> setPassword({required String newPassword, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    calls.add('setPassword:$newPassword:${social?.idToken}');
    _maybeFail();
    passwordless = false;
  }

  @override
  Future<void> unlinkProvider(String provider, {String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) async {
    calls.add('unlink:$provider:$password:${social?.idToken}');
    _maybeFail();
    providers = [for (final p in providers) if (p != provider) p];
  }

  @override
  Future<void> confirmEmailChange({required String email, required String code}) async {
    calls.add('emailConfirm:$email:$code');
    _maybeFail();
  }
}

class FakeSessions implements SessionsBackend {
  AuthErrorCode? failWith;
  final calls = <String>[];
  final now = DateTime(2026, 1, 1);

  void _maybeFail() {
    final code = failWith;
    if (code != null) throw AuthPlatformException(code);
  }

  @override
  Future<List<SessionInfo>> listSessions() async => [
        SessionInfo(familyId: 'me', createdAt: now, lastUsedAt: now, current: true),
        SessionInfo(familyId: 'tablet', createdAt: now, lastUsedAt: now, current: false),
        SessionInfo(familyId: 'old', createdAt: now, lastUsedAt: now, current: false),
      ];

  @override
  Future<List<LoginRecord>> recentLogins() async =>
      [LoginRecord(at: now, success: true, method: 'password')];

  @override
  Future<void> revokeSession(String familyId) async {
    calls.add('revoke:$familyId');
    _maybeFail();
  }

  @override
  Future<void> revokeOtherSessions() async {
    calls.add('revokeOthers');
    _maybeFail();
  }

  @override
  Future<void> logout() async {
    calls.add('logout');
    _maybeFail();
  }

  @override
  Future<void> logoutAll() async {
    calls.add('logoutAll');
    _maybeFail();
  }

  @override
  Future<void> changePassword({required String current, required String next}) async {
    calls.add('changePassword:$current:$next');
    _maybeFail();
  }
}

class FakeSource implements SocialCredentialSource {
  SocialIdToken? google = const SocialIdToken(idToken: 'g-token', nonce: 'n1');
  AppleCredential? apple = const AppleCredential(
      idToken: 'a-token', nonce: 'n2', authorizationCode: 'code-1', givenName: 'Ann');

  @override
  Future<SocialIdToken?> googleIdToken() async => google;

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
  group('AuthNonce', () {
    test('is url-safe, long enough and different every time', () {
      final a = AuthNonce.generate();
      final b = AuthNonce.generate();
      expect(a, matches(RegExp(r'^[A-Za-z0-9_-]{43}$')));
      expect(a, isNot(b));
    });
  });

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
      expect(b.calls, ['google:g-token:n1:null']);
    });

    test('apple passes the credential with the name', () async {
      final b = FakeAccountBackend();
      final c = SocialSignInController(backend: b, source: FakeSource());
      expect(await c.signInWithApple(), isTrue);
      expect(b.calls, ['apple:a-token:Ann:code-1']);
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

    test('the retry after termsRequired carries the accepted versions', () async {
      final b = FakeAccountBackend();
      final c = SocialSignInController(backend: b, source: FakeSource());
      await c.signInWithGoogle(acceptedVersions: {'terms': 3});
      expect(b.calls.single, 'google:g-token:n1:{terms: 3}');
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
      expect(b.calls, ['delete:pw:null']);
      expect(c.deleted, isTrue);
      expect(c.profile, isNull);
    });

    test('a scheduled deletion exposes its date and still marks the account as leaving', () async {
      final b = FakeAccountBackend()..scheduledFor = DateTime.utc(2026, 2, 1);
      final c = AccountController(backend: b);
      expect(await c.delete(password: 'pw'), isTrue);
      expect(c.deleted, isTrue);
      expect(c.scheduledDeletion, DateTime.utc(2026, 2, 1));
    });

    test('an immediate deletion has no date', () async {
      final c = AccountController(backend: FakeAccountBackend());
      await c.delete(password: 'pw');
      expect(c.scheduledDeletion, isNull);
    });

    test('export forwards the password when the backend asks for one', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      await c.export(password: 'pw');
      expect(b.calls, ['export:pw']);
    });

    test('a social account sends a fresh proof instead of a password', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      const proof = SocialProof(provider: SocialProviderKind.google, idToken: 'fresh', nonce: 'n');
      expect(await c.delete(social: proof), isTrue);
      expect(b.calls, ['delete:null:fresh']);
    });

    test('a wrong password does not mark the account deleted', () async {
      final b = FakeAccountBackend()..failWith = AuthErrorCode.unauthorized;
      final c = AccountController(backend: b);
      expect(await c.delete(password: 'bad'), isFalse);
      expect(c.deleted, isFalse);
      expect(c.error, AuthErrorCode.unauthorized);
    });
  });

  group('AccountController: locale and email change', () {
    test('updates the locale in the profile', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      expect(await c.setLocale('uk'), isTrue);
      expect(c.profile?.locale, 'uk');
    });

    test('rejects a malformed email before asking the backend', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      expect(await c.requestEmailChange('nope'), isFalse);
      expect(c.error, AuthErrorCode.validation);
      expect(b.calls, isEmpty);
    });

    test('request then confirm refreshes the profile', () async {
      final b = FakeAccountBackend();
      final c = AccountController(backend: b);
      expect(await c.requestEmailChange(' n@b.c ', password: 'pw'), isTrue);
      expect(await c.confirmEmailChange('n@b.c', '123456'), isTrue);
      expect(b.calls, ['emailReq:n@b.c:pw:null', 'emailConfirm:n@b.c:123456']);
      expect(c.profile, isNotNull);
    });
  });

  group('SessionsController', () {
    test('loads devices and sign-in history', () async {
      final c = SessionsController(backend: FakeSessions());
      expect(await c.load(), isTrue);
      expect(c.sessions, hasLength(3));
      expect(c.logins.single.success, isTrue);
    });

    test('revokes another device and drops it from the list', () async {
      final b = FakeSessions();
      final c = SessionsController(backend: b);
      await c.load();
      expect(await c.revoke('tablet'), isTrue);
      expect(c.sessions.map((s) => s.familyId), ['me', 'old']);
      expect(b.calls, ['revoke:tablet']);
    });

    test('refuses to revoke the current device from the list', () async {
      final b = FakeSessions();
      final c = SessionsController(backend: b);
      await c.load();
      expect(await c.revoke('me'), isFalse);
      expect(b.calls, isEmpty);
    });

    test('revoke others keeps only the current device', () async {
      final c = SessionsController(backend: FakeSessions());
      await c.load();
      await c.revokeOthers();
      expect(c.sessions.map((s) => s.familyId), ['me']);
    });

    test('logout marks the controller signed out', () async {
      final b = FakeSessions();
      final c = SessionsController(backend: b);
      await c.load();
      expect(await c.logout(), isTrue);
      expect(c.signedOut, isTrue);
      expect(c.sessions, isEmpty);
    });

    test('a failed logout does not mark signed out', () async {
      final b = FakeSessions()..failWith = AuthErrorCode.network;
      final c = SessionsController(backend: b);
      expect(await c.logoutAll(), isFalse);
      expect(c.signedOut, isFalse);
      expect(c.error, AuthErrorCode.network);
    });

    test('change password validates the new one first', () async {
      final b = FakeSessions();
      final c = SessionsController(backend: b);
      expect(await c.changePassword(current: 'old', next: 'short'), isFalse);
      expect(c.fieldErrors, {FieldError.passwordTooShort});
      expect(b.calls, isEmpty);
      expect(await c.changePassword(current: 'old', next: 'long-enough'), isTrue);
      expect(b.calls, ['changePassword:old:long-enough']);
    });
  });

  group('AccountController: sign-in methods', () {
    const proof = SocialProof(provider: SocialProviderKind.google, idToken: 'fresh');

    test('loads the methods, sets a password for a social account and refreshes both', () async {
      final b = FakeAccountBackend()..passwordless = true;
      final c = AccountController(backend: b);
      await c.loadLoginMethods();
      expect(c.loginMethods!.hasPassword, isFalse);
      expect(await c.setPassword('good-password', proof), isTrue);
      expect(b.calls, ['setPassword:good-password:fresh']);
      expect(c.loginMethods!.hasPassword, isTrue);
      expect(c.profile!.hasPassword, isTrue);
    });

    test('a short password is rejected before the request', () async {
      final b = FakeAccountBackend()..passwordless = true;
      final c = AccountController(backend: b);
      expect(await c.setPassword('short', proof), isFalse);
      expect(c.error, AuthErrorCode.validation);
      expect(b.calls, isEmpty);
    });

    test('unlinking updates the list; the last method is refused by the backend', () async {
      final b = FakeAccountBackend()..providers = ['google', 'apple'];
      final c = AccountController(backend: b);
      await c.unlinkProvider('apple', password: 'pw');
      expect(c.loginMethods!.providers, ['google']);
      expect(b.calls.last, 'unlink:apple:pw:null');
      b.failWith = AuthErrorCode.lastLoginMethod;
      expect(await c.unlinkProvider('google', password: 'pw'), isFalse);
      expect(c.error, AuthErrorCode.lastLoginMethod);
    });
  });

  group('retry-after', () {
    test('a failing controller exposes how long to wait and clears it on the next try', () async {
      final backend = _LockedBackend();
      final c = LoginController(backend: backend);
      await c.submit(email: 'a@b.c', password: 'x');
      expect(c.error, AuthErrorCode.rateLimited);
      expect(c.retryAfter, const Duration(seconds: 90));
      backend.lock = false;
      await c.submit(email: 'a@b.c', password: 'x');
      expect(c.retryAfter, isNull);
    });
  });

  group('TermsReacceptController: grace period', () {
    LegalStatus status({required bool blocking}) => LegalStatus(pending: [
          LegalDocumentSummary(
            type: 'terms',
            version: 3,
            effectiveDate: DateTime(2026, 3, 1),
            changeSummary: 'New data sharing',
            requiredBy: DateTime(2026, 3, 15),
            blocking: blocking,
          ),
        ]);

    test('inside the grace period the user may postpone', () async {
      final backend = FakeLegal()..status = status(blocking: false);
      var postponed = 0;
      final c = TermsReacceptController(backend: backend, onPostponed: () => postponed++);
      await c.load();
      expect(c.blocking, isFalse);
      expect(c.canPostpone, isTrue);
      expect(c.requiredBy, DateTime(2026, 3, 15));
      expect(c.postpone(), isTrue);
      expect(postponed, 1);
    });

    test('after the deadline there is no postponing', () async {
      final backend = FakeLegal()..status = status(blocking: true);
      var postponed = 0;
      final c = TermsReacceptController(backend: backend, onPostponed: () => postponed++);
      await c.load();
      expect(c.blocking, isTrue);
      expect(c.canPostpone, isFalse);
      expect(c.postpone(), isFalse);
      expect(postponed, 0);
    });

    test('nothing pending means nothing to postpone', () async {
      final c = TermsReacceptController(backend: FakeLegal());
      await c.load();
      expect(c.needsReaccept, isFalse);
      expect(c.canPostpone, isFalse);
    });
  });

  group('LegalSection', () {
    test('plain paragraphs become text blocks, real blocks win', () {
      const plain = LegalSection(heading: 'H', paragraphs: ['a', 'b']);
      expect(plain.blocks.map((b) => (b as LegalText).text), ['a', 'b']);
      const rich = LegalSection(blocks: [LegalSubheading('s')]);
      expect(rich.blocks.single, isA<LegalSubheading>());
    });
  });

  group('ConsentController', () {
    test('starts undecided, toggles locally, saves in one request', () async {
      final b = FakeConsent();
      final c = ConsentController(backend: b);
      await c.load();
      expect(c.needsDecision, isTrue);
      expect(c.isAllowed('analytics'), isFalse);
      c.toggle('analytics', true);
      expect(c.isGranted('analytics'), isTrue);
      expect(c.isAllowed('analytics'), isFalse, reason: 'a draft is not a saved choice');
      expect(c.hasUnsavedChanges, isTrue);
      await c.save();
      expect(b.calls, ['set:{analytics: true}']);
      expect(c.isAllowed('analytics'), isTrue);
      expect(c.hasUnsavedChanges, isFalse);
    });

    test('required categories cannot be toggled and an empty save sends nothing', () async {
      final b = FakeConsent();
      final c = ConsentController(backend: b);
      await c.load();
      c.toggle('essential', false);
      expect(c.hasUnsavedChanges, isFalse);
      expect(await c.save(), isTrue);
      expect(b.calls, isEmpty);
    });

    test('accept all and reject all', () async {
      final b = FakeConsent();
      final c = ConsentController(backend: b);
      await c.load();
      await c.acceptAll();
      expect(b.calls.last, 'set:{analytics: true, ads: true}');
      expect(c.isAllowed('ads'), isTrue);
      await c.rejectAll();
      expect(b.calls.last, 'withdraw');
      expect(c.isAllowed('ads'), isFalse);
      expect(c.needsDecision, isFalse);
    });

    test('toggling back to the saved value drops the draft', () async {
      final c = ConsentController(backend: FakeConsent());
      await c.load();
      await c.acceptAll();
      c.toggle('ads', false);
      expect(c.hasUnsavedChanges, isTrue);
      c.toggle('ads', true);
      expect(c.hasUnsavedChanges, isFalse);
    });

    test('claim after sign-in replaces the states', () async {
      final b = FakeConsent();
      final c = ConsentController(backend: b);
      await c.claimAfterSignIn();
      expect(b.calls, ['claim']);
    });
  });
}

class _LockedBackend implements CredentialsBackend {
  bool lock = true;

  @override
  Future<void> login(String email, String password) async {
    if (lock) throw const AuthPlatformException(AuthErrorCode.rateLimited, retryAfter: Duration(seconds: 90));
  }

  @override
  Future<void> register({required String email, required String password, String? locale, Map<String, int>? acceptedVersions}) async {}
}

class FakeLegal implements LegalBackend {
  LegalStatus status = const LegalStatus();

  @override
  Future<List<LegalDocumentSummary>> listLegal() async => status.pending;

  @override
  Future<LegalDocument> getLegalDocument(String type, String locale) =>
      throw UnimplementedError();

  @override
  Future<LegalStatus> getLegalStatus() async => status;

  @override
  Future<void> acceptTerms(Map<String, int> versionsByType) async {
    status = const LegalStatus();
  }
}

class FakeConsent implements ConsentBackend {
  final calls = <String>[];
  var _states = const [
    ConsentState(category: 'essential', granted: true, decided: false, required: true),
    ConsentState(category: 'analytics', granted: false, decided: false),
    ConsentState(category: 'ads', granted: false, decided: false),
  ];

  List<ConsentState> _apply(Map<String, bool> m) => _states = [
        for (final s in _states)
          m.containsKey(s.category) ? ConsentState(category: s.category, granted: m[s.category]!, decided: true, required: s.required) : s,
      ];

  @override
  Future<List<ConsentState>> getConsents() async => _states;

  @override
  Future<List<ConsentState>> setConsents(Map<String, bool> choices) async {
    calls.add('set:$choices');
    return _apply(choices);
  }

  @override
  Future<List<ConsentState>> withdrawAll() async {
    calls.add('withdraw');
    return _apply({for (final s in _states) if (!s.required) s.category: false});
  }

  @override
  Future<List<ConsentState>> claimDeviceChoices() async {
    calls.add('claim');
    return _states;
  }

  @override
  Future<List<ConsentLogEntry>> consentHistory() async => const [];
}
