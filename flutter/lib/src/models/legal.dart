/// Version and effective date of one published legal document.
class LegalDocumentSummary {
  const LegalDocumentSummary({
    required this.type,
    required this.version,
    required this.effectiveDate,
  });

  final String type;
  final int version;
  final DateTime effectiveDate;
}

class LegalSection {
  const LegalSection({this.heading, this.paragraphs = const []});

  final String? heading;
  final List<String> paragraphs;
}

class LegalDocument {
  const LegalDocument({
    required this.type,
    required this.version,
    required this.title,
    required this.effectiveDate,
    required this.sections,
  });

  final String type;
  final int version;
  final String title;
  final DateTime effectiveDate;
  final List<LegalSection> sections;
}

/// What the user still has to accept. Empty [pending] means nothing to do.
class LegalStatus {
  const LegalStatus({this.pending = const []});

  final List<LegalDocumentSummary> pending;

  bool get needsReaccept => pending.isNotEmpty;
}
