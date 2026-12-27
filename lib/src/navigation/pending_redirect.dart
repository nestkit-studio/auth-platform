/// Where to send the person right after they sign in.
///
/// Keep one instance above the router (a provider, a service, a field of the app root). Logging in often
/// replaces the whole router, which would drop a `?redirect=` query. Call [set] before opening the login
/// screen and [take] once the session exists.
class PendingRedirect {
  String? _location;

  /// The remembered path, without clearing it.
  String? get location => _location;

  /// Remembers [location] if it is an in-app path (see [isSafeInternalPath]); anything else is ignored,
  /// so a crafted deep link cannot make the app open an outside URL after login.
  void set(String location) {
    if (isSafeInternalPath(location)) _location = location;
  }

  /// Returns the path and forgets it, so the next sign-in does not jump back to a stale screen.
  String? take() {
    final value = _location;
    _location = null;
    return value;
  }

  void clear() => _location = null;
}

/// A path inside the app: one leading `/`, no scheme, no host.
bool isSafeInternalPath(String location) {
  if (!location.startsWith('/')) return false;
  // `//host` reads as a protocol-relative URL, `/\host` as one in some parsers.
  if (location.startsWith('//') || location.startsWith('/\\')) return false;
  final uri = Uri.tryParse(location);
  if (uri == null) return false;
  return !uri.hasScheme && !uri.hasAuthority;
}
