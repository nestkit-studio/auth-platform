enum InvitationStatus { pending, accepted, declined, cancelled }

/// An invitation to join something (a home, a family, a team). What [scopeType] and [role] mean is the app's business.
class Invitation {
  const Invitation({
    required this.id,
    required this.scopeType,
    required this.scopeId,
    required this.email,
    required this.role,
    required this.status,
    required this.expiresAt,
    required this.createdAt,
    this.expired = false,
    this.emailSent,
  });

  final String id;
  final String scopeType;
  final String scopeId;
  final String email;
  final String role;
  final InvitationStatus status;
  final DateTime expiresAt;
  final DateTime createdAt;

  /// Still marked pending, but past its date: it cannot be accepted any more.
  final bool expired;

  /// Only on a freshly created invitation: whether the email went out. `false` is not an error, the invitation
  /// is valid and shows up in the invitee's app.
  final bool? emailSent;

  bool get isOpen => status == InvitationStatus.pending && !expired;
}
