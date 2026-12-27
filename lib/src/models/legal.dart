/// Version and effective date of one published legal document. In a "what to accept"
/// list it also carries the deadline and the change note.
class LegalDocumentSummary {
  const LegalDocumentSummary({
    required this.type,
    required this.version,
    required this.effectiveDate,
    this.changeSummary,
    this.requiredBy,
    this.blocking = true,
  });

  final String type;
  final int version;
  final DateTime effectiveDate;

  /// What changed in this version (written by the admin).
  final String? changeSummary;

  /// Last day the user may postpone accepting. Null: no grace period.
  final DateTime? requiredBy;

  /// The deadline has passed (or there is none): block the app until accepted.
  final bool blocking;
}

enum LegalTone { info, warning, danger, success, neutral }

/// Content blocks of a document. A client that gets plain `paragraphs` from an older
/// backend sees each paragraph as a [LegalText].
sealed class LegalBlock {
  const LegalBlock();
}

class LegalText extends LegalBlock {
  const LegalText(this.text);
  final String text;
}

class LegalSubheading extends LegalBlock {
  const LegalSubheading(this.text);
  final String text;
}

class LegalBullets extends LegalBlock {
  const LegalBullets(this.items);
  final List<String> items;
}

class LegalTable extends LegalBlock {
  const LegalTable({required this.headers, required this.rows});
  final List<String> headers;
  final List<List<String>> rows;
}

class LegalHighlight extends LegalBlock {
  const LegalHighlight({required this.title, required this.text, this.tone = LegalTone.info});
  final String title;
  final String text;
  final LegalTone tone;
}

class LegalSection {
  const LegalSection({this.heading, this.paragraphs = const [], List<LegalBlock>? blocks}) : _blocks = blocks;

  final String? heading;

  /// Flat text for backends that do not send blocks.
  final List<String> paragraphs;
  final List<LegalBlock>? _blocks;

  List<LegalBlock> get blocks => _blocks ?? [for (final p in paragraphs) LegalText(p)];
}

class LegalDocument {
  const LegalDocument({
    required this.type,
    required this.version,
    required this.title,
    required this.effectiveDate,
    required this.sections,
    this.changeSummary,
    this.isFallback = false,
  });

  final String type;
  final int version;
  final String title;
  final DateTime effectiveDate;
  final List<LegalSection> sections;
  final String? changeSummary;

  /// The document is not translated into the requested language.
  final bool isFallback;
}

/// What the user still has to accept. Empty [pending] means nothing to do.
class LegalStatus {
  const LegalStatus({this.pending = const []});

  final List<LegalDocumentSummary> pending;

  bool get needsReaccept => pending.isNotEmpty;

  /// At least one document is past its deadline: the app should not let the user go on.
  bool get blocking => pending.any((p) => p.blocking);
}
