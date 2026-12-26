import 'package:auth_kit/auth_kit.dart';
import 'package:dio/dio.dart';

import 'error_mapper.dart';
import 'refresh_interceptor.dart';
import 'session_storage.dart';

class DeviceInfo {
  const DeviceInfo({required this.id, this.name});

  /// Stable per-install id (not a hardware serial). Drives "new device" emails.
  final String id;
  final String? name;
}

/// All backend ports over one Dio client, following auth-core `docs/CONTRACT.md`.
/// Tokens from login, registration-verify and social sign-in go to [storage].
class DioAuthBackend
    implements
        VerificationBackend,
        PasswordResetBackend,
        LegalBackend,
        CredentialsBackend,
        SocialBackend,
        AccountBackend,
        SessionsBackend {
  DioAuthBackend({
    required this.dio,
    required this.storage,
    this.device,
    void Function()? onSessionExpired,
    this.onDeletionCancelled,
  }) {
    final bare = Dio(BaseOptions(baseUrl: dio.options.baseUrl, headers: dio.options.headers));
    bare.httpClientAdapter = dio.httpClientAdapter;
    dio.interceptors.add(AuthRefreshInterceptor(
      dio: dio,
      storage: storage,
      refreshDio: bare,
      onSessionExpired: onSessionExpired,
    ));
    if (device != null) {
      dio.options.headers['X-Device-Id'] = device!.id;
      if (device!.name != null) dio.options.headers['X-Device-Name'] = device!.name;
    }
  }

  final Dio dio;
  final SessionStorage storage;
  final DeviceInfo? device;

  /// Called when signing in cancelled a scheduled account deletion: tell the user.
  final void Function()? onDeletionCancelled;

  Future<T> _call<T>(Future<T> Function() fn) async {
    try {
      return await fn();
    } catch (e) {
      throw mapDioError(e);
    }
  }

  Future<void> _saveSession(Response<dynamic> res) async {
    final data = res.data as Map;
    if (data['deletionCancelled'] == true) onDeletionCancelled?.call();
    await storage.save(TokenPair(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String?,
    ));
  }

  // VerificationBackend
  @override
  Future<void> verifyEmailWithCode(String email, String code) => _call(() async =>
      _saveSession(await dio.post<dynamic>('/auth/verify-email', data: {'email': email, 'code': code})));

  @override
  Future<void> verifyEmailWithToken(String token) =>
      _call(() async => _saveSession(await dio.post<dynamic>('/auth/verify-email', data: {'token': token})));

  @override
  Future<void> resendVerification(String email) =>
      _call(() => dio.post<dynamic>('/auth/resend-verification', data: {'email': email}));

  // PasswordResetBackend
  @override
  Future<void> forgotPassword(String email) =>
      _call(() => dio.post<dynamic>('/auth/forgot-password', data: {'email': email}));

  @override
  Future<String> verifyResetCode(String email, String code) => _call(() async {
        final res = await dio.post<dynamic>('/auth/verify-reset-code', data: {'email': email, 'code': code});
        return (res.data as Map)['resetToken'] as String;
      });

  @override
  Future<void> resetPassword({required String resetToken, required String newPassword}) => _call(() =>
      dio.post<dynamic>('/auth/reset-password', data: {'resetToken': resetToken, 'newPassword': newPassword}));

  // CredentialsBackend
  @override
  Future<void> login(String email, String password) => _call(
      () async => _saveSession(await dio.post<dynamic>('/auth/login', data: {'email': email, 'password': password})));

  @override
  Future<void> register({
    required String email,
    required String password,
    String? locale,
    Map<String, int>? acceptedVersions,
  }) =>
      _call(() => dio.post<dynamic>('/auth/register', data: {
            'email': email,
            'password': password,
            'locale': ?locale,
            'acceptedVersions': ?acceptedVersions,
          }));

  // SocialBackend
  @override
  Future<void> signInWithGoogle(SocialIdToken token, {Map<String, int>? acceptedVersions}) =>
      _call(() async => _saveSession(await dio.post<dynamic>('/auth/google', data: {
            'idToken': token.idToken,
            'nonce': ?token.nonce,
            'acceptedVersions': ?acceptedVersions,
          })));

  @override
  Future<void> signInWithApple(AppleCredential credential, {Map<String, int>? acceptedVersions}) =>
      _call(() async => _saveSession(await dio.post<dynamic>('/auth/apple', data: {
            'idToken': credential.idToken,
            'nonce': ?credential.nonce,
            'authorizationCode': ?credential.authorizationCode,
            'acceptedVersions': ?acceptedVersions,
          })));

  // LegalBackend
  @override
  Future<List<LegalDocumentSummary>> listLegal() => _call(() async {
        final res = await dio.get<dynamic>('/legal');
        return [
          for (final d in res.data as List)
            LegalDocumentSummary(
              type: d['type'] as String,
              version: d['version'] as int,
              effectiveDate: DateTime.parse(d['effectiveDate'] as String),
            ),
        ];
      });

  @override
  Future<LegalDocument> getLegalDocument(String type, String locale) => _call(() async {
        final res = await dio.get<dynamic>('/legal/$type', queryParameters: {'lang': locale});
        final d = res.data as Map;
        return LegalDocument(
          type: d['type'] as String,
          version: d['version'] as int,
          title: d['title'] as String,
          effectiveDate: DateTime.parse(d['effectiveDate'] as String),
          sections: [
            for (final s in d['sections'] as List)
              LegalSection(
                heading: s['heading'] as String?,
                paragraphs: [for (final p in (s['paragraphs'] as List? ?? const [])) p as String],
              ),
          ],
        );
      });

  @override
  Future<LegalStatus> getLegalStatus() => _call(() async {
        final res = await dio.get<dynamic>('/me/legal-status');
        return LegalStatus(pending: [
          for (final d in (res.data as Map)['pending'] as List)
            LegalDocumentSummary(
              type: d['type'] as String,
              version: d['version'] as int,
              effectiveDate: DateTime.parse(d['effectiveDate'] as String),
            ),
        ]);
      });

  @override
  Future<void> acceptTerms(Map<String, int> versionsByType) =>
      _call(() => dio.post<dynamic>('/me/accept-terms', data: {'versions': versionsByType}));

  // AccountBackend
  Map<String, Object>? _proof(SocialProof? p) => p == null
      ? null
      : {'provider': p.provider.name, 'idToken': p.idToken, 'nonce': ?p.nonce};

  AccountProfile _profile(Map d) => AccountProfile(
        id: d['id'] as String,
        email: d['email'] as String,
        emailVerified: d['emailVerified'] as bool,
        locale: d['locale'] as String,
        hasPassword: d['hasPassword'] as bool,
      );

  @override
  Future<AccountProfile> getProfile() => _call(() async => _profile((await dio.get<dynamic>('/me')).data as Map));

  @override
  Future<AccountProfile> updateLocale(String locale) =>
      _call(() async => _profile((await dio.patch<dynamic>('/me', data: {'locale': locale})).data as Map));

  @override
  Future<void> requestEmailChange({required String email, String? password, SocialProof? social}) =>
      _call(() => dio.post<dynamic>('/me/email', data: {'email': email, 'password': ?password, 'social': ?_proof(social)}));

  @override
  Future<void> confirmEmailChange({required String email, required String code}) =>
      _call(() => dio.post<dynamic>('/me/email/confirm', data: {'email': email, 'code': code}));

  @override
  Future<DateTime?> deleteAccount({String? password, SocialProof? social}) => _call(() async {
        final res = await dio.delete<dynamic>('/me', data: {'password': ?password, 'social': ?_proof(social)});
        await storage.clear(); // the server revoked every session either way
        final at = res.data is Map ? (res.data as Map)['scheduledFor'] : null;
        return at is String ? DateTime.parse(at) : null;
      });

  @override
  Future<Map<String, dynamic>> exportData({String? password, SocialProof? social}) => _call(() async {
        final res = await dio.post<dynamic>('/me/export', data: {'password': ?password, 'social': ?_proof(social)});
        return Map<String, dynamic>.from(res.data as Map);
      });

  // SessionsBackend
  @override
  Future<List<SessionInfo>> listSessions() => _call(() async {
        final res = await dio.get<dynamic>('/me/sessions');
        return [
          for (final s in res.data as List)
            SessionInfo(
              familyId: s['familyId'] as String,
              deviceName: s['deviceName'] as String?,
              ip: s['ip'] as String?,
              createdAt: DateTime.parse(s['createdAt'] as String),
              lastUsedAt: DateTime.parse(s['lastUsedAt'] as String),
              current: s['current'] as bool,
            ),
        ];
      });

  @override
  Future<void> revokeSession(String familyId) => _call(() => dio.delete<dynamic>('/me/sessions/$familyId'));

  @override
  Future<void> revokeOtherSessions() => _call(() => dio.post<dynamic>('/me/sessions/revoke-others'));

  @override
  Future<void> logout() => _call(() async {
        try {
          await dio.post<dynamic>('/auth/logout');
        } finally {
          await storage.clear(); // signed out locally even if the server was unreachable
        }
      });

  @override
  Future<void> logoutAll() => _call(() async {
        await dio.post<dynamic>('/auth/logout-all');
        await storage.clear();
      });

  @override
  Future<List<LoginRecord>> recentLogins() => _call(() async {
        final res = await dio.get<dynamic>('/me/logins');
        return [
          for (final e in res.data as List)
            LoginRecord(
              at: DateTime.parse(e['at'] as String),
              success: e['success'] as bool,
              method: e['method'] as String,
              ip: e['ip'] as String?,
            ),
        ];
      });

  @override
  Future<void> changePassword({required String current, required String next}) => _call(() async {
        final res = await dio.post<dynamic>('/auth/change-password', data: {'current': current, 'next': next});
        if (res.data is Map && (res.data as Map)['accessToken'] != null) await _saveSession(res);
      });
}
