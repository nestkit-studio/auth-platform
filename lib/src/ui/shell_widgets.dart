import 'package:flutter/material.dart';

import '../controllers/resend_verification_controller.dart';
import 'auth_strings.dart';

/// One link in [LegalFooter]: a label and what tapping it does (usually open a `LegalScreen`).
class LegalFooterLink {
  const LegalFooterLink({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;
}

/// "By continuing you agree to: Terms • Privacy" under a login or register form.
/// [extra] fits project-specific notices, such as a medical disclaimer.
class LegalFooter extends StatelessWidget {
  const LegalFooter({
    super.key,
    required this.links,
    this.strings = const EnglishAuthStrings(),
    this.extra,
    this.textStyle,
    this.linkStyle,
  });

  final List<LegalFooterLink> links;
  final AuthStrings strings;
  final Widget? extra;
  final TextStyle? textStyle;
  final TextStyle? linkStyle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final base = textStyle ?? theme.textTheme.bodySmall;
    final link = linkStyle ??
        base?.copyWith(color: theme.colorScheme.primary, decoration: TextDecoration.underline, decorationColor: theme.colorScheme.primary);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(strings.legalFooterAgreement, style: base, textAlign: TextAlign.center),
        const SizedBox(height: 8),
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 6,
          runSpacing: 4,
          children: [
            for (var i = 0; i < links.length; i++) ...[
              if (i > 0) Text('•', style: base),
              InkWell(
                onTap: links[i].onTap,
                child: Padding(padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 2), child: Text(links[i].label, style: link)),
              ),
            ],
          ],
        ),
        if (extra != null) ...[const SizedBox(height: 12), extra!],
      ],
    );
  }
}

/// Reminder for a signed-in user whose email is not confirmed, with a "send again" button.
/// Hidden when [verified] is true. Pass `profile.emailVerified`.
class VerifyEmailBanner extends StatelessWidget {
  const VerifyEmailBanner({
    super.key,
    required this.controller,
    required this.verified,
    this.strings = const EnglishAuthStrings(),
    this.padding = const EdgeInsets.fromLTRB(16, 8, 16, 0),
  });

  final ResendVerificationController controller;
  final bool verified;
  final AuthStrings strings;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    if (verified) return const SizedBox.shrink();
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final scheme = Theme.of(context).colorScheme;
        final failed = controller.error != null;
        final message = failed
            ? strings.errorFor(controller.error!)
            : controller.sent
                ? strings.verifyBannerSent
                : strings.verifyBannerMessage;
        return Padding(
          padding: padding,
          child: Material(
            color: failed ? scheme.errorContainer : scheme.secondaryContainer,
            borderRadius: BorderRadius.circular(12),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Expanded(child: Text(message)),
                  if (controller.canResend)
                    TextButton(
                      onPressed: controller.isLoading ? null : controller.resend,
                      child: Text(strings.resendButton),
                    ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
