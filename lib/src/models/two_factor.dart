/// A freshly issued authenticator secret. Show [otpauthUri] as a QR code and [secret] for typing by hand.
class TwoFactorSetup {
  const TwoFactorSetup({required this.secret, required this.otpauthUri});

  final String secret;
  final String otpauthUri;
}

class TwoFactorStatus {
  const TwoFactorStatus({required this.enabled, required this.recoveryCodesLeft});

  final bool enabled;
  final int recoveryCodesLeft;
}
