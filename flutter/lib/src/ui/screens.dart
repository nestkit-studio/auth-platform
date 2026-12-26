import 'package:flutter/material.dart';

import '../controllers/biometric_lock_controller.dart';
import '../controllers/flow_controller.dart';
import '../controllers/legal_controller.dart';
import '../controllers/login_controller.dart';
import '../controllers/register_controller.dart';
import '../controllers/reset_password_controller.dart';
import '../controllers/terms_reaccept_controller.dart';
import '../controllers/verify_email_controller.dart';
import '../models/account.dart';
import '../models/legal.dart';
import 'auth_slots.dart';
import 'auth_strings.dart';

/// Rebuilds [builder] whenever [controller] notifies.
class _Watch extends StatelessWidget {
  const _Watch({required this.controller, required this.builder});

  final Listenable controller;
  final WidgetBuilder builder;

  @override
  Widget build(BuildContext context) => ListenableBuilder(listenable: controller, builder: (c, _) => builder(c));
}

List<Widget> _gap(double h, List<Widget> children) => [
      for (var i = 0; i < children.length; i++) ...[
        if (i > 0) SizedBox(height: h),
        children[i],
      ],
    ];

Widget? _errorOf(BuildContext c, FlowController ctl, AuthStrings s, AuthSlots slots) =>
    ctl.error == null ? null : slots.error(c, s.errorFor(ctl.error!));

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onSuccess,
    this.onForgotPassword,
    this.onRegister,
    this.extras = const [],
  });

  final LoginController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final VoidCallback? onSuccess;
  final VoidCallback? onForgotPassword;
  final VoidCallback? onRegister;

  /// Extra widgets under the form, e.g. social buttons.
  final List<Widget> extras;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (await widget.controller.submit(email: _email.text, password: _password.text)) {
      widget.onSuccess?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    return _Watch(
      controller: widget.controller,
      builder: (c) {
        final errors = widget.controller.fieldErrors;
        return slots.scaffold(
          c,
          title: s.loginTitle,
          body: AutofillGroup(child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _gap(slots.spacing, [
              slots.field(c,
                  controller: _email,
                  label: s.emailLabel,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.username, AutofillHints.email],
                  textInputAction: TextInputAction.next,
                  errorText: errors.contains(FieldError.emailInvalid) ? s.fieldError(FieldError.emailInvalid) : null),
              slots.field(c,
                  controller: _password,
                  label: s.passwordLabel,
                  obscure: true,
                  autofillHints: const [AutofillHints.password],
                  textInputAction: TextInputAction.done,
                  showLabel: s.showPassword,
                  hideLabel: s.hidePassword),
              ?_errorOf(c, widget.controller, s, slots),
              slots.primaryButton(c, label: s.loginButton, onPressed: _submit, loading: widget.controller.isLoading),
              if (widget.onForgotPassword != null)
                slots.secondaryButton(c, label: s.forgotPassword, onPressed: widget.onForgotPassword),
              if (widget.onRegister != null)
                slots.secondaryButton(c, label: s.registerButton, onPressed: widget.onRegister),
              ...widget.extras,
            ]),
          )),
        );
      },
    );
  }
}

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.locale,
    this.acceptedVersions,
    this.termsLink,
    this.onSuccess,
  });

  final RegisterController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final String? locale;
  final Map<String, int>? acceptedVersions;

  /// Placed next to the terms checkbox, e.g. a link to the policy screen.
  final Widget? termsLink;
  final VoidCallback? onSuccess;

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _terms = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final ok = await widget.controller.submit(
      email: _email.text,
      password: _password.text,
      confirmPassword: _confirm.text,
      termsAccepted: _terms,
      locale: widget.locale,
      acceptedVersions: widget.acceptedVersions,
    );
    if (ok) widget.onSuccess?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    String? err(FieldError e) => widget.controller.fieldErrors.contains(e) ? s.fieldError(e) : null;
    return _Watch(
      controller: widget.controller,
      builder: (c) => slots.scaffold(
        c,
        title: s.registerTitle,
        body: AutofillGroup(child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: _gap(slots.spacing, [
            slots.field(c, controller: _email, label: s.emailLabel, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.username, AutofillHints.email], textInputAction: TextInputAction.next, errorText: err(FieldError.emailInvalid)),
            slots.field(c, controller: _password, label: s.passwordLabel, obscure: true, autofillHints: const [AutofillHints.newPassword], textInputAction: TextInputAction.next, showLabel: s.showPassword, hideLabel: s.hidePassword, errorText: err(FieldError.passwordTooShort)),
            slots.field(c, controller: _confirm, label: s.confirmPasswordLabel, obscure: true, autofillHints: const [AutofillHints.newPassword], textInputAction: TextInputAction.done, showLabel: s.showPassword, hideLabel: s.hidePassword, errorText: err(FieldError.passwordsMismatch)),
            if (widget.controller.requireTerms)
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  value: _terms,
                  onChanged: (v) => setState(() => _terms = v ?? false),
                  title: Text(s.acceptTermsLabel),
                ),
                if (widget.termsLink != null) widget.termsLink!,
                ?(err(FieldError.termsNotAccepted) == null ? null : slots.error(c, err(FieldError.termsNotAccepted)!)),
              ]),
            ?_errorOf(c, widget.controller, s, slots),
            slots.primaryButton(c, label: s.registerButton, onPressed: _submit, loading: widget.controller.isLoading),
          ]),
        )),
      ),
    );
  }
}

/// Code mode shows the input and the resend button; link mode shows a status.
class VerifyEmailScreen extends StatefulWidget {
  const VerifyEmailScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onSuccess,
  });

  final VerifyEmailController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final VoidCallback? onSuccess;

  @override
  State<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends State<VerifyEmailScreen> {
  final _code = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (widget.controller.strategy is LinkVerify) {
      WidgetsBinding.instance.addPostFrameCallback((_) async {
        if (await widget.controller.submit()) widget.onSuccess?.call();
      });
    }
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (await widget.controller.submit(_code.text.trim())) widget.onSuccess?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _Watch(
      controller: ctl,
      builder: (c) {
        final isCode = ctl.strategy is CodeVerify;
        final secs = ctl.resendRemaining.inSeconds;
        return slots.scaffold(
          c,
          title: s.verifyEmailTitle,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _gap(slots.spacing, [
              if (isCode) slots.field(c, controller: _code, label: s.codeLabel, keyboardType: TextInputType.number, autofillHints: const [AutofillHints.oneTimeCode]),
              ?_errorOf(c, ctl, s, slots),
              if (isCode) slots.primaryButton(c, label: s.verifyButton, onPressed: _submit, loading: ctl.isLoading),
              if (!isCode && ctl.isLoading) const Center(child: CircularProgressIndicator()),
              if (isCode)
                slots.secondaryButton(c, label: ctl.canResend ? s.resendButton : s.resendIn(secs), onPressed: ctl.canResend ? ctl.resend : null),
            ]),
          ),
        );
      },
    );
  }
}

class ResetPasswordScreen extends StatefulWidget {
  const ResetPasswordScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onDone,
  });

  final ResetPasswordController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final VoidCallback? onDone;

  @override
  State<ResetPasswordScreen> createState() => _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends State<ResetPasswordScreen> {
  final _email = TextEditingController();
  final _code = TextEditingController();
  final _password = TextEditingController();

  @override
  void dispose() {
    _email.dispose();
    _code.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _next() async {
    final c = widget.controller;
    switch (c.step) {
      case ResetStep.requestEmail:
        await c.requestReset(_email.text.trim());
      case ResetStep.enterCode:
        await c.submitCode(_code.text.trim());
      case ResetStep.newPassword:
        if (await c.setNewPassword(_password.text)) widget.onDone?.call();
      case ResetStep.done:
        widget.onDone?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _Watch(
      controller: ctl,
      builder: (c) {
        final (label, button) = switch (ctl.step) {
          ResetStep.requestEmail => (s.emailLabel, s.sendCodeButton),
          ResetStep.enterCode => (s.codeLabel, s.verifyButton),
          ResetStep.newPassword => (s.newPasswordLabel, s.saveButton),
          ResetStep.done => (s.passwordChanged, s.loginButton),
        };
        final input = switch (ctl.step) {
          ResetStep.requestEmail => _email,
          ResetStep.enterCode => _code,
          _ => _password,
        };
        return slots.scaffold(
          c,
          title: s.resetPasswordTitle,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _gap(slots.spacing, [
              if (ctl.step == ResetStep.done)
                Text(s.passwordChanged)
              else
                slots.field(c, controller: input, label: label, obscure: ctl.step == ResetStep.newPassword, showLabel: s.showPassword, hideLabel: s.hidePassword, autofillHints: switch (ctl.step) {
                  ResetStep.requestEmail => const [AutofillHints.email],
                  ResetStep.enterCode => const [AutofillHints.oneTimeCode],
                  _ => const [AutofillHints.newPassword],
                }),
              ?_errorOf(c, ctl, s, slots),
              slots.primaryButton(c, label: button, onPressed: _next, loading: ctl.isLoading),
            ]),
          ),
        );
      },
    );
  }
}

/// Renders a legal document. Replace via [sectionBuilder] to match the app.
class LegalDocumentView extends StatelessWidget {
  const LegalDocumentView({super.key, required this.document, this.sectionBuilder});

  final LegalDocument document;
  final Widget Function(BuildContext, LegalSection)? sectionBuilder;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(document.title, style: theme.textTheme.headlineSmall),
        const SizedBox(height: 12),
        for (final section in document.sections)
          sectionBuilder?.call(context, section) ??
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (section.heading != null) Text(section.heading!, style: theme.textTheme.titleMedium),
                  for (final p in section.paragraphs)
                    Padding(padding: const EdgeInsets.only(top: 6), child: Text(p)),
                ]),
              ),
      ],
    );
  }
}

class LegalScreen extends StatefulWidget {
  const LegalScreen({
    super.key,
    required this.controller,
    required this.type,
    required this.locale,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
  });

  final LegalController controller;
  final String type;
  final String locale;
  final AuthStrings strings;
  final AuthSlots slots;

  @override
  State<LegalScreen> createState() => _LegalScreenState();
}

class _LegalScreenState extends State<LegalScreen> {
  @override
  void initState() {
    super.initState();
    widget.controller.open(widget.type, widget.locale);
  }

  @override
  Widget build(BuildContext context) {
    final ctl = widget.controller;
    return _Watch(
      controller: ctl,
      builder: (c) => Scaffold(
        appBar: AppBar(title: Text(ctl.current?.title ?? '')),
        body: switch (ctl) {
          _ when ctl.isLoading => const Center(child: CircularProgressIndicator()),
          _ when ctl.error != null => Center(child: widget.slots.error(c, widget.strings.errorFor(ctl.error!))),
          _ when ctl.current != null => LegalDocumentView(document: ctl.current!),
          _ => const SizedBox.shrink(),
        },
      ),
    );
  }
}

class TermsReacceptScreen extends StatefulWidget {
  const TermsReacceptScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onAccepted,
    this.documentTile,
  });

  final TermsReacceptController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final VoidCallback? onAccepted;

  /// Builds one row per pending document, e.g. a tile that opens [LegalScreen].
  final Widget Function(BuildContext, LegalDocumentSummary)? documentTile;

  @override
  State<TermsReacceptScreen> createState() => _TermsReacceptScreenState();
}

class _TermsReacceptScreenState extends State<TermsReacceptScreen> {
  @override
  void initState() {
    super.initState();
    widget.controller.load();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _Watch(
      controller: ctl,
      builder: (c) => slots.scaffold(
        c,
        title: s.termsReacceptTitle,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: _gap(slots.spacing, [
            for (final d in ctl.pending)
              widget.documentTile?.call(c, d) ?? ListTile(title: Text(d.type), subtitle: Text('v${d.version}')),
            ?_errorOf(c, ctl, s, slots),
            slots.primaryButton(c, label: s.acceptButton, loading: ctl.isLoading, onPressed: () async {
              if (await ctl.accept()) widget.onAccepted?.call();
            }),
            slots.secondaryButton(c, label: s.declineButton, onPressed: ctl.decline),
          ]),
        ),
      ),
    );
  }
}

/// Wrap the app (or a subtree): shows the lock screen while the controller is locked.
class BiometricGate extends StatelessWidget {
  const BiometricGate({
    super.key,
    required this.controller,
    required this.child,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.reason = 'Unlock the app',
  });

  final BiometricLockController controller;
  final Widget child;
  final AuthStrings strings;
  final AuthSlots slots;
  final String reason;

  @override
  Widget build(BuildContext context) {
    return _Watch(
      controller: controller,
      builder: (c) {
        if (!controller.locked) return child;
        return slots.scaffold(
          c,
          title: strings.lockedTitle,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _gap(slots.spacing, [
              ?_errorOf(c, controller, strings, slots),
              slots.primaryButton(c, label: strings.unlockButton, loading: controller.isLoading, onPressed: () => controller.unlock(reason)),
            ]),
          ),
        );
      },
    );
  }
}
