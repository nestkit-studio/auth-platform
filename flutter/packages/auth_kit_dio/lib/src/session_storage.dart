class TokenPair {
  const TokenPair({required this.accessToken, this.refreshToken});

  final String accessToken;
  final String? refreshToken;
}

/// Where the app keeps tokens (flutter_secure_storage, Hive, memory in tests).
abstract interface class SessionStorage {
  Future<TokenPair?> read();

  Future<void> save(TokenPair tokens);

  Future<void> clear();
}

class MemorySessionStorage implements SessionStorage {
  TokenPair? _tokens;

  @override
  Future<TokenPair?> read() async => _tokens;

  @override
  Future<void> save(TokenPair tokens) async => _tokens = tokens;

  @override
  Future<void> clear() async => _tokens = null;
}
