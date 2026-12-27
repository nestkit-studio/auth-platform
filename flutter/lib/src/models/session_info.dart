class SessionInfo {
  const SessionInfo({
    required this.familyId,
    required this.createdAt,
    required this.lastUsedAt,
    required this.current,
    this.deviceName,
    this.ip,
  });

  final String familyId;
  final String? deviceName;
  final String? ip;
  final DateTime createdAt;
  final DateTime lastUsedAt;

  /// The device the app is running on; it cannot be signed out from the list.
  final bool current;
}

class LoginRecord {
  const LoginRecord({
    required this.at,
    required this.success,
    required this.method,
    this.ip,
  });

  final DateTime at;
  final bool success;
  final String method;
  final String? ip;
}
