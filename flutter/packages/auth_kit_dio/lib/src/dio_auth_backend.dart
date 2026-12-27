import 'package:auth_kit/auth_kit.dart';
import 'package:dio/dio.dart';

import 'endpoints.dart';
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
        SessionsBackend,
        ConsentBackend,
        InvitationsBackend,
        PasswordlessBackend,
        TwoFactorBackend {
  DioAuthBackend({
    required this.dio,
    required this.storage,
    this.device,
    this.endpoints = const AuthEndpoints(),
    void Function()? onSessionExpired,
    this.onDeletionCancelled,
    this.captchaToken,
  }) {
    final bare = Dio(BaseOptions(baseUrl: dio.options.baseUrl, headers: dio.options.headers));
    bare.httpClientAdapter = dio.httpClientAdapter;
    dio.interceptors.add(AuthRefreshInterceptor(
      dio: dio,
      storage: storage,
      refreshDio: bare,
      refreshPath: endpoints.path('refresh'),
      skipPaths: endpoints.skipRefresh,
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
  final AuthEndpoints endpoints;

  AuthEndpoints get _e => endpoints;

  /// Called when signing in cancelled a scheduled account deletion: tell the user.
  final void Function()? onDeletionCancelled;

  /// Gives the captcha token for an action (`register`, `login`, `forgot`, `resend`, `passwordless`), or null if
  /// there is none yet. Called before each request the backend may protect; the app shows its captcha widget here.
  final Future<String?> Function(String action)? captchaToken;

  Future<Options?> _human(String action) async {
    final token = await captchaToken?.call(action);
    return token == null ? null : Options(headers: {'X-Captcha-Token': token});
  }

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
      _saveSession(await dio.post<dynamic>(_e.path('verifyEmail'), data: {'email': email, 'code': code})));

  @override
  Future<void> verifyEmailWithToken(String token) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('verifyEmail'), data: {'token': token})));

  @override
  Future<void> resendVerification(String email) => _call(
      () async => dio.post<dynamic>(_e.path('resendVerification'), data: {'email': email}, options: await _human('resend')));

  // PasswordResetBackend
  @override
  Future<void> forgotPassword(String email) => _call(
      () async => dio.post<dynamic>(_e.path('forgotPassword'), data: {'email': email}, options: await _human('forgot')));

  @override
  Future<String> verifyResetCode(String email, String code) => _call(() async {
        final res = await dio.post<dynamic>(_e.path('verifyResetCode'), data: {'email': email, 'code': code});
        return (res.data as Map)['resetToken'] as String;
      });

  @override
  Future<void> resetPassword({required String resetToken, required String newPassword}) => _call(() =>
      dio.post<dynamic>(_e.path('resetPassword'), data: {'resetToken': resetToken, 'newPassword': newPassword}));

  // CredentialsBackend
  @override
  Future<void> login(String email, String password) => _call(() async => _saveSession(await dio.post<dynamic>(
      _e.path('login'),
      data: {'email': email, 'password': password},
      options: await _human('login'))));

  @override
  Future<void> register({
    required String email,
    required String password,
    String? locale,
    Map<String, int>? acceptedVersions,
  }) =>
      _call(() async => dio.post<dynamic>(
            _e.path('register'),
            data: {
              'email': email,
              'password': password,
              'locale': ?locale,
              'acceptedVersions': ?acceptedVersions,
            },
            options: await _human('register'),
          ));

  // SocialBackend
  @override
  Future<void> signInWithGoogle(SocialIdToken token, {Map<String, int>? acceptedVersions}) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('google'), data: {
            'idToken': token.idToken,
            'nonce': ?token.nonce,
            'acceptedVersions': ?acceptedVersions,
          })));

  @override
  Future<void> signInWithApple(AppleCredential credential, {Map<String, int>? acceptedVersions}) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('apple'), data: {
            'idToken': credential.idToken,
            'nonce': ?credential.nonce,
            'authorizationCode': ?credential.authorizationCode,
            'acceptedVersions': ?acceptedVersions,
          })));

  // LegalBackend
  DateTime? _day(Object? v) => v is String ? DateTime.parse(v) : null;

  @override
  Future<List<LegalDocumentSummary>> listLegal() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('legalList'));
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
        final res = await dio.get<dynamic>(_e.path('legalDocument', {'type': type}), queryParameters: {'lang': locale, 'format': 'rich'});
        final d = res.data as Map;
        return LegalDocument(
          type: d['type'] as String,
          version: d['version'] as int,
          title: d['title'] as String,
          effectiveDate: DateTime.parse(d['effectiveDate'] as String),
          changeSummary: d['changeSummary'] as String?,
          isFallback: d['isFallback'] == true,
          sections: [
            for (final s in d['sections'] as List)
              LegalSection(
                heading: s['heading'] as String?,
                paragraphs: [for (final p in (s['paragraphs'] as List? ?? const [])) p as String],
                blocks: s['blocks'] is List ? [for (final b in s['blocks'] as List) _block(b as Map)] : null,
              ),
          ],
        );
      });

  LegalBlock _block(Map b) => switch (b['type']) {
        'text' => LegalText(b['text'] as String),
        'subheading' => LegalSubheading(b['text'] as String),
        'bullets' => LegalBullets([for (final i in b['items'] as List) i as String]),
        'table' => LegalTable(
            headers: [for (final h in b['headers'] as List) h as String],
            rows: [for (final r in b['rows'] as List) [for (final c in r as List) c as String]],
          ),
        'highlight' => LegalHighlight(
            title: b['title'] as String,
            text: b['text'] as String,
            tone: LegalTone.values.asNameMap()[b['tone']] ?? LegalTone.info,
          ),
        _ => LegalText('${b['text'] ?? ''}'), // an unknown block from a newer backend still shows its text
      };

  @override
  Future<LegalStatus> getLegalStatus() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('legalStatus'));
        return LegalStatus(pending: [
          for (final d in (res.data as Map)['pending'] as List)
            LegalDocumentSummary(
              type: d['type'] as String,
              version: d['version'] as int,
              effectiveDate: DateTime.parse(d['effectiveDate'] as String),
              changeSummary: d['changeSummary'] as String?,
              requiredBy: _day(d['requiredBy']),
              blocking: d['blocking'] != false,
            ),
        ]);
      });

  @override
  Future<void> acceptTerms(Map<String, int> versionsByType) =>
      _call(() => dio.post<dynamic>(_e.path('acceptTerms'), data: {'versions': versionsByType}));

  // AccountBackend
  /// What a sensitive request carries to prove it is the owner: any of a password, a fresh id token, an emailed code and
  /// a second-factor code.
  Map<String, Object> _reauth({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => {
        'password': ?password,
        'social': ?_proof(social),
        'emailCode': ?emailCode,
        'twoFactorCode': ?twoFactorCode,
      };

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
  Future<AccountProfile> getProfile() => _call(() async => _profile((await dio.get<dynamic>(_e.path('me'))).data as Map));

  @override
  Future<AccountProfile> updateLocale(String locale) =>
      _call(() async => _profile((await dio.patch<dynamic>(_e.path('me'), data: {'locale': locale})).data as Map));

  @override
  Future<void> requestEmailChange({required String email, String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => _call(() =>
      dio.post<dynamic>(_e.path('changeEmail'), data: {'email': email, ..._reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode)}));

  @override
  Future<void> confirmEmailChange({required String email, required String code}) =>
      _call(() => dio.post<dynamic>(_e.path('confirmEmail'), data: {'email': email, 'code': code}));

  @override
  Future<DateTime?> deleteAccount({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => _call(() async {
        final res = await dio.delete<dynamic>(_e.path('me'), data: _reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode));
        await storage.clear(); // the server revoked every session either way
        final at = res.data is Map ? (res.data as Map)['scheduledFor'] : null;
        return at is String ? DateTime.parse(at) : null;
      });

  @override
  Future<Map<String, dynamic>> exportData({String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) => _call(() async {
        final res = await dio.post<dynamic>(_e.path('export'), data: _reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode));
        return Map<String, dynamic>.from(res.data as Map);
      });

  // SessionsBackend
  @override
  Future<List<SessionInfo>> listSessions() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('sessions'));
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
  Future<void> revokeSession(String familyId) => _call(() => dio.delete<dynamic>(_e.path('session', {'id': familyId})));

  @override
  Future<void> revokeOtherSessions() => _call(() => dio.post<dynamic>(_e.path('revokeOthers')));

  @override
  Future<void> logout() => _call(() async {
        try {
          await dio.post<dynamic>(_e.path('logout'));
        } finally {
          await storage.clear(); // signed out locally even if the server was unreachable
        }
      });

  @override
  Future<void> logoutAll() => _call(() async {
        await dio.post<dynamic>(_e.path('logoutAll'));
        await storage.clear();
      });

  @override
  Future<List<LoginRecord>> recentLogins() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('logins'));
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
        final res = await dio.post<dynamic>(_e.path('changePassword'), data: {'current': current, 'next': next});
        if (res.data is Map && (res.data as Map)['accessToken'] != null) await _saveSession(res);
      });

  // AccountBackend: login methods
  @override
  Future<LoginMethods> getLoginMethods() => _call(() async {
        final d = (await dio.get<dynamic>(_e.path('loginMethods'))).data as Map;
        return LoginMethods(hasPassword: d['hasPassword'] as bool, providers: [for (final p in d['providers'] as List) p as String]);
      });

  @override
  Future<void> setPassword({required String newPassword, SocialProof? social, String? emailCode, String? twoFactorCode}) => _call(() async {
        final res = await dio.post<dynamic>(_e.path('setPassword'), data: {'newPassword': newPassword, ..._reauth(social: social, emailCode: emailCode, twoFactorCode: twoFactorCode)});
        if (res.data is Map && (res.data as Map)['accessToken'] != null) await _saveSession(res);
      });

  @override
  Future<void> unlinkProvider(String provider, {String? password, SocialProof? social, String? emailCode, String? twoFactorCode}) =>
      _call(() => dio.delete<dynamic>(_e.path('identity', {'provider': provider}),
          data: _reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode)));

  // ConsentBackend
  List<ConsentState> _consents(Object? data) => [
        for (final c in data as List)
          ConsentState(
            category: c['category'] as String,
            granted: c['granted'] as bool,
            decided: c['decided'] as bool,
            required: c['required'] == true,
            updatedAt: _day(c['updatedAt']),
          ),
      ];

  @override
  Future<List<ConsentState>> getConsents() => _call(() async => _consents((await dio.get<dynamic>(_e.path('consents'))).data));

  @override
  Future<List<ConsentState>> setConsents(Map<String, bool> choices) =>
      _call(() async => _consents((await dio.put<dynamic>(_e.path('consents'), data: {'choices': choices})).data));

  @override
  Future<List<ConsentState>> withdrawAll() => _call(() async => _consents((await dio.delete<dynamic>(_e.path('consents'))).data));

  @override
  Future<List<ConsentState>> claimDeviceChoices() => _call(() async => _consents((await dio.post<dynamic>(_e.path('consentsClaim'))).data));

  @override
  Future<List<ConsentLogEntry>> consentHistory() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('consentsHistory'));
        return [
          for (final h in res.data as List)
            ConsentLogEntry(category: h['category'] as String, granted: h['granted'] as bool, at: DateTime.parse(h['at'] as String)),
        ];
      });

  // TwoFactorBackend
  @override
  Future<void> completeTwoFactor(String challenge, String code) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('twoFactorLogin'), data: {'challenge': challenge, 'code': code})));

  @override
  Future<TwoFactorStatus> getTwoFactorStatus() => _call(() async {
        final d = (await dio.get<dynamic>(_e.path('twoFactor'))).data as Map;
        return TwoFactorStatus(enabled: d['enabled'] as bool, recoveryCodesLeft: (d['recoveryCodesLeft'] as num).toInt());
      });

  @override
  Future<TwoFactorSetup> beginTwoFactorSetup({String? password, SocialProof? social, String? emailCode}) => _call(() async {
        final d = (await dio.post<dynamic>(_e.path('twoFactorSetup'), data: _reauth(password: password, social: social, emailCode: emailCode))).data as Map;
        return TwoFactorSetup(secret: d['secret'] as String, otpauthUri: d['otpauthUri'] as String);
      });

  @override
  Future<List<String>> enableTwoFactor(String code) => _call(() async {
        final d = (await dio.post<dynamic>(_e.path('twoFactorEnable'), data: {'code': code})).data as Map;
        return [for (final c in d['recoveryCodes'] as List) c as String];
      });

  @override
  Future<void> disableTwoFactor({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) => _call(() =>
      dio.delete<dynamic>(_e.path('twoFactor'), data: _reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode)));

  @override
  Future<List<String>> regenerateRecoveryCodes({String? password, SocialProof? social, String? emailCode, required String twoFactorCode}) => _call(() async {
        final d = (await dio.post<dynamic>(_e.path('twoFactorRecovery'),
                data: _reauth(password: password, social: social, emailCode: emailCode, twoFactorCode: twoFactorCode)))
            .data as Map;
        return [for (final c in d['recoveryCodes'] as List) c as String];
      });

  @override
  Future<void> requestReauthCode() => _call(() async => dio.post<dynamic>(_e.path('reauthCode'), options: await _human('passwordless')));

  // PasswordlessBackend
  @override
  Future<void> requestLoginCode(String email, {String? locale}) => _call(() async => dio.post<dynamic>(
        _e.path('loginCode'),
        data: {'email': email, 'locale': ?locale},
        options: await _human('passwordless'),
      ));

  @override
  Future<void> loginWithCode(String email, String code, {Map<String, int>? acceptedVersions, String? locale}) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('loginCodeVerify'),
          data: {'email': email, 'code': code, 'acceptedVersions': ?acceptedVersions, 'locale': ?locale})));

  @override
  Future<void> loginWithToken(String token, {Map<String, int>? acceptedVersions, String? locale}) =>
      _call(() async => _saveSession(await dio.post<dynamic>(_e.path('loginCodeVerify'),
          data: {'token': token, 'acceptedVersions': ?acceptedVersions, 'locale': ?locale})));

  // InvitationsBackend
  Invitation _invitation(Map d) => Invitation(
        id: d['id'] as String,
        scopeType: d['scopeType'] as String,
        scopeId: d['scopeId'] as String,
        email: d['email'] as String,
        role: d['role'] as String,
        status: InvitationStatus.values.asNameMap()[d['status']] ?? InvitationStatus.pending,
        expiresAt: DateTime.parse(d['expiresAt'] as String),
        createdAt: DateTime.parse(d['createdAt'] as String),
        expired: d['expired'] as bool? ?? false,
        emailSent: d['emailSent'] as bool?,
      );

  @override
  Future<Invitation> create({required String scopeType, required String scopeId, required String email, required String role}) =>
      _call(() async => _invitation((await dio.post<dynamic>(_e.path('invitations'), data: {'scopeType': scopeType, 'scopeId': scopeId, 'email': email, 'role': role})).data as Map));

  @override
  Future<List<Invitation>> listForScope({required String scopeType, required String scopeId}) => _call(() async {
        final res = await dio.get<dynamic>(_e.path('invitations'), queryParameters: {'scopeType': scopeType, 'scopeId': scopeId});
        return [for (final d in res.data as List) _invitation(d as Map)];
      });

  @override
  Future<void> cancel(String id) => _call(() => dio.delete<dynamic>(_e.path('invitation', {'id': id})));

  @override
  Future<List<Invitation>> listMine() => _call(() async {
        final res = await dio.get<dynamic>(_e.path('myInvitations'));
        return [for (final d in res.data as List) _invitation(d as Map)];
      });

  @override
  Future<void> accept(String id) => _call(() => dio.post<dynamic>(_e.path('acceptInvitation', {'id': id})));

  @override
  Future<void> decline(String id) => _call(() => dio.post<dynamic>(_e.path('declineInvitation', {'id': id})));
}

/// Consent before the user signs in (the first-launch banner): the same API by `X-Device-Id`.
/// After signing in call `ConsentController.claimAfterSignIn` on the signed-in backend.
class AnonymousConsentBackend implements ConsentBackend {
  AnonymousConsentBackend({required this.dio, required DeviceInfo device, this.endpoints = const AuthEndpoints()}) {
    dio.options.headers['X-Device-Id'] = device.id;
  }

  final Dio dio;
  final AuthEndpoints endpoints;

  AuthEndpoints get _e => endpoints;

  List<ConsentState> _parse(Object? data) => [
        for (final c in data as List)
          ConsentState(
            category: c['category'] as String,
            granted: c['granted'] as bool,
            decided: c['decided'] as bool,
            required: c['required'] == true,
            updatedAt: c['updatedAt'] is String ? DateTime.parse(c['updatedAt'] as String) : null,
          ),
      ];

  Future<T> _call<T>(Future<T> Function() fn) async {
    try {
      return await fn();
    } catch (e) {
      throw mapDioError(e);
    }
  }

  @override
  Future<List<ConsentState>> getConsents() => _call(() async => _parse((await dio.get<dynamic>(_e.path('deviceConsents'))).data));

  @override
  Future<List<ConsentState>> setConsents(Map<String, bool> choices) =>
      _call(() async => _parse((await dio.put<dynamic>(_e.path('deviceConsents'), data: {'choices': choices})).data));

  /// Rejecting everything before sign-in: sends `false` for each optional category the backend listed.
  @override
  Future<List<ConsentState>> withdrawAll() => _call(() async {
        final now = _parse((await dio.get<dynamic>(_e.path('deviceConsents'))).data);
        return _parse((await dio.put<dynamic>(_e.path('deviceConsents'), data: {'choices': {for (final s in now) if (!s.required) s.category: false}})).data);
      });

  @override
  Future<List<ConsentState>> claimDeviceChoices() => getConsents();

  @override
  Future<List<ConsentLogEntry>> consentHistory() async => const [];
}
