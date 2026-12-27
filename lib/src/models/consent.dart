/// One consent category (analytics, ads, marketing) and the user's choice.
class ConsentState {
  const ConsentState({
    required this.category,
    required this.granted,
    required this.decided,
    this.required = false,
    this.updatedAt,
  });

  final String category;
  final bool granted;

  /// The user already chose; otherwise [granted] is the default.
  final bool decided;

  /// Always on, cannot be withdrawn (technical cookies).
  final bool required;
  final DateTime? updatedAt;
}

class ConsentLogEntry {
  const ConsentLogEntry({required this.category, required this.granted, required this.at});

  final String category;
  final bool granted;
  final DateTime at;
}

/// Text for one category in the consent screen. The id must match the backend.
class ConsentCategoryInfo {
  const ConsentCategoryInfo({required this.id, required this.title, this.description});

  final String id;
  final String title;
  final String? description;
}

class LoginMethods {
  const LoginMethods({required this.hasPassword, required this.providers});

  final bool hasPassword;

  /// 'google', 'apple'.
  final List<String> providers;
}
