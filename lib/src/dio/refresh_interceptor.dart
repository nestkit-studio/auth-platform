import 'dart:async';

import 'package:dio/dio.dart';

import 'session_storage.dart';

/// Adds the bearer token and, on 401, refreshes once for all concurrent
/// requests (single flight), then retries each request one time.
class AuthRefreshInterceptor extends Interceptor {
  AuthRefreshInterceptor({
    required this.dio,
    required this.storage,
    required Dio refreshDio,
    this.refreshPath = '/auth/refresh',
    this.onSessionExpired,
    this.skipPaths = const ['/auth/login', '/auth/register', '/auth/refresh'],
  }) : _refreshDio = refreshDio;

  /// The client whose requests get retried.
  final Dio dio;
  final SessionStorage storage;

  /// A bare client without this interceptor, so refresh cannot loop.
  final Dio _refreshDio;
  final String refreshPath;
  final void Function()? onSessionExpired;
  final List<String> skipPaths;

  static const _retriedKey = 'auth_kit_retried';

  Future<TokenPair?>? _inFlight;

  /// Why the last refresh left the session standing, for the requests that were waiting on it.
  DioException? _lastFailure;

  @override
  Future<void> onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    final tokens = await storage.read();
    if (tokens != null && !options.headers.containsKey('Authorization')) {
      options.headers['Authorization'] = 'Bearer ${tokens.accessToken}';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final req = err.requestOptions;
    final skip = skipPaths.any(req.path.endsWith);
    // A 401 with another reason (wrong password on delete or change-password) is the
    // answer to this request, not an expired token: refreshing would only burn a rotation.
    final data = err.response?.data;
    final reason = data is Map ? data['reason'] : null;
    final tokenProblem = reason == null || reason == 'unauthorized';
    if (err.response?.statusCode != 401 || !tokenProblem || skip || req.extra[_retriedKey] == true) {
      return handler.next(err);
    }
    final sent = req.headers['Authorization'] as String?;
    final tokens = await _refresh(sentAuthorization: sent);
    if (tokens == null) {
      // The session survived but could not be renewed right now: report why (no network, 5xx, 429)
      // instead of the original 401, which would read as "signed out".
      return handler.next(_lastFailure ?? err);
    }

    req.extra[_retriedKey] = true;
    req.headers['Authorization'] = 'Bearer ${tokens.accessToken}';
    try {
      handler.resolve(await dio.fetch<dynamic>(req));
    } on DioException catch (e) {
      handler.next(e);
    }
  }

  Future<TokenPair?> _refresh({String? sentAuthorization}) {
    return _inFlight ??= _doRefresh(sentAuthorization).whenComplete(() => _inFlight = null);
  }

  Future<TokenPair?> _doRefresh(String? sentAuthorization) async {
    _lastFailure = null;
    final current = await storage.read();
    // Another request already refreshed while this one was in flight.
    if (current != null && sentAuthorization != null && sentAuthorization != 'Bearer ${current.accessToken}') {
      return current;
    }
    final refresh = current?.refreshToken;
    if (refresh == null) {
      await _expire();
      return null;
    }
    try {
      final res = await _refreshDio.post<dynamic>(refreshPath, data: {'refreshToken': refresh});
      final data = res.data as Map;
      final next = TokenPair(accessToken: data['accessToken'] as String, refreshToken: data['refreshToken'] as String?);
      await storage.save(next);
      return next;
    } on DioException catch (e) {
      if (e.response?.data is Map && (e.response!.data as Map)['reason'] == 'rotated_recently') {
        // A parallel refresh won the race; take whatever it stored.
        final latest = await storage.read();
        if (latest != null && latest.refreshToken != refresh) return latest;
        // Nothing newer yet: the token is not refused, the answer just has not landed. Keep the session.
        _lastFailure = e;
        return null;
      }
      // Only a definite refusal ends the session. No answer, a 5xx or a 429 says nothing about the token,
      // so the session stays and the next request tries again.
      final status = e.response?.statusCode;
      if (status != null && status < 500 && status != 429) {
        await _expire();
      } else {
        _lastFailure = e;
      }
      return null;
    }
  }

  Future<void> _expire() async {
    await storage.clear();
    onSessionExpired?.call();
  }
}
