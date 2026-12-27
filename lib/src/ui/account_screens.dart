import 'package:flutter/material.dart';

import '../backend/auth_backend.dart';
import '../controllers/account_controller.dart';
import '../controllers/biometric_lock_controller.dart';
import '../controllers/consent_controller.dart';
import '../controllers/flow_controller.dart';
import '../controllers/sessions_controller.dart';
import '../controllers/social_sign_in_controller.dart';
import '../controllers/two_factor_controllers.dart';
import '../models/account.dart';
import '../models/auth_platform_exception.dart';
import '../models/consent.dart';
import 'auth_slots.dart';
import 'auth_strings.dart';

Widget _watch(Listenable l, WidgetBuilder b) => ListenableBuilder(listenable: l, builder: (c, _) => b(c));

String _message(FlowController ctl, AuthStrings s) {
  final wait = ctl.retryAfter;
  final base = s.errorFor(ctl.error!);
  return wait == null ? base : '$base ${s.retryIn(wait.inSeconds)}';
}

Widget? _err(BuildContext c, FlowController ctl, AuthStrings s, AuthSlots slots) =>
    ctl.error == null ? null : slots.error(c, _message(ctl, s));

/// Google and Apple buttons. When the backend answers `termsRequired` (a new
/// account), [onTermsRequired] lets the app show the documents; call the same
/// button again with the accepted versions through [acceptedVersions].
class SocialButtons extends StatelessWidget {
  const SocialButtons({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.showGoogle = true,
    this.showApple = true,
    this.acceptedVersions,
    this.onSuccess,
    this.onTermsRequired,
    this.onTwoFactorRequired,
  });

  final SocialSignInController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final bool showGoogle;

  /// Apple sign-in exists on iOS/macOS (and web); the app decides.
  final bool showApple;
  final Map<String, int>? acceptedVersions;
  final VoidCallback? onSuccess;
  final VoidCallback? onTermsRequired;

  /// The account has two-step sign-in: show `TwoFactorChallengeScreen` with this challenge.
  final void Function(String challenge)? onTwoFactorRequired;

  Future<void> _run(Future<bool> Function() action) async {
    if (await action()) {
      onSuccess?.call();
    } else if (controller.error == AuthErrorCode.termsRequired) {
      onTermsRequired?.call();
    } else if (controller.twoFactorChallenge case final challenge?) {
      onTwoFactorRequired?.call(challenge);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _watch(
      controller,
      (c) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            const Expanded(child: Divider()),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Text(strings.orDivider)),
            const Expanded(child: Divider()),
          ]),
          SizedBox(height: slots.spacing),
          if (showGoogle)
            slots.secondaryButton(c,
                label: strings.googleButton,
                onPressed: controller.isLoading ? null : () => _run(() => controller.signInWithGoogle(acceptedVersions: acceptedVersions))),
          if (showApple)
            slots.secondaryButton(c,
                label: strings.appleButton,
                onPressed: controller.isLoading ? null : () => _run(() => controller.signInWithApple(acceptedVersions: acceptedVersions))),
          if (controller.error != null && controller.error != AuthErrorCode.termsRequired && (controller.twoFactorChallenge == null || onTwoFactorRequired == null)) ?_err(c, controller, strings, slots),
        ],
      ),
    );
  }
}

/// Devices, sign-in history, password change and sign-out.
class SecurityScreen extends StatefulWidget {
  const SecurityScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onSignedOut,
  });

  final SessionsController controller;
  final AuthStrings strings;
  final AuthSlots slots;

  /// The current device is signed out (or everywhere): clear app state and leave.
  final VoidCallback? onSignedOut;

  @override
  State<SecurityScreen> createState() => _SecurityScreenState();
}

class _SecurityScreenState extends State<SecurityScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  bool _changed = false;

  @override
  void initState() {
    super.initState();
    widget.controller.load();
  }

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    super.dispose();
  }

  Future<void> _end(Future<bool> Function() action) async {
    if (await action()) widget.onSignedOut?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _watch(
      ctl,
      (c) => slots.scaffold(
        c,
        title: s.securityTitle,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(s.devicesTitle, style: Theme.of(c).textTheme.titleMedium),
            for (final d in ctl.sessions)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(d.deviceName ?? d.ip ?? '—'),
                subtitle: Text(d.current ? s.thisDevice : d.lastUsedAt.toLocal().toString().split('.').first),
                trailing: d.current ? null : TextButton(onPressed: () => ctl.revoke(d.familyId), child: Text(s.revokeButton)),
              ),
            SizedBox(height: slots.spacing),
            slots.secondaryButton(c, label: s.signOutOthersButton, onPressed: ctl.sessions.length > 1 ? ctl.revokeOthers : null),
            slots.secondaryButton(c, label: s.signOutButton, onPressed: () => _end(ctl.logout)),
            slots.secondaryButton(c, label: s.signOutAllButton, onPressed: () => _end(ctl.logoutAll)),
            SizedBox(height: slots.spacing),
            Text(s.changePasswordTitle, style: Theme.of(c).textTheme.titleMedium),
            SizedBox(height: slots.spacing),
            slots.field(c, controller: _current, label: s.currentPasswordLabel, obscure: true, autofillHints: const [AutofillHints.password], showLabel: s.showPassword, hideLabel: s.hidePassword),
            SizedBox(height: slots.spacing),
            slots.field(c,
                controller: _next,
                label: s.newPasswordLabel,
                obscure: true,
                autofillHints: const [AutofillHints.newPassword],
                showLabel: s.showPassword,
                hideLabel: s.hidePassword,
                errorText: ctl.fieldErrors.contains(FieldError.passwordTooShort) ? s.fieldError(FieldError.passwordTooShort) : null),
            if (_changed && ctl.error == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.passwordChanged)),
            ?_err(c, ctl, s, slots),
            SizedBox(height: slots.spacing),
            slots.primaryButton(c, label: s.saveButton, loading: ctl.isLoading, onPressed: () async {
              final ok = await ctl.changePassword(current: _current.text, next: _next.text);
              if (ok) {
                _current.clear();
                _next.clear();
              }
              setState(() => _changed = ok);
            }),
            SizedBox(height: slots.spacing),
            Text(s.recentLoginsTitle, style: Theme.of(c).textTheme.titleMedium),
            for (final l in ctl.logins)
              ListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                leading: Icon(l.success ? Icons.check_circle_outline : Icons.warning_amber_outlined),
                title: Text('${l.success ? s.loginSucceeded : s.loginFailed} · ${l.method}'),
                subtitle: Text('${l.at.toLocal().toString().split('.').first}${l.ip == null ? '' : ' · ${l.ip}'}'),
              ),
          ],
        ),
      ),
    );
  }
}

/// Profile, language, biometric lock, data export, email change and deletion.
class AccountScreen extends StatefulWidget {
  const AccountScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.locales = const [],
    this.biometric,
    this.socialSource,
    this.reauthProvider = SocialProviderKind.google,
    this.onExport,
    this.onDeleted,
  });

  final AccountController controller;
  final AuthStrings strings;
  final AuthSlots slots;

  /// Language codes offered in the picker (empty hides it).
  final List<String> locales;
  final BiometricLockController? biometric;

  /// Needed for accounts without a password: gives a fresh id token for the proof.
  final SocialCredentialSource? socialSource;
  final SocialProviderKind reauthProvider;

  /// Receives the exported data; the app saves or shares it.
  final void Function(Map<String, dynamic> data)? onExport;
  /// Gets the date the account will be erased (null: already erased). Show
  /// `strings.deletionScheduledMessage(date)`, sign out and leave.
  final void Function(DateTime? scheduledFor)? onDeleted;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  final _newEmail = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  final _newPassword = TextEditingController();
  final _twoFactorCode = TextEditingController();
  final _reauthCode = TextEditingController();
  bool _codeSent = false;
  bool _reauthCodeSent = false;

  @override
  void initState() {
    super.initState();
    widget.controller.load();
  }

  @override
  void dispose() {
    _newEmail.dispose();
    _password.dispose();
    _code.dispose();
    _newPassword.dispose();
    _twoFactorCode.dispose();
    _reauthCode.dispose();
    super.dispose();
  }

  /// The extra proof an account without a password gives when it has no Google/Apple to sign again with.
  String? get _emailCode => _usesEmailCode ? _reauthCode.text.trim() : null;
  bool get _usesEmailCode =>
      !(widget.controller.profile?.hasPassword ?? true) && widget.socialSource == null && widget.controller.canEmailReauth;
  String? get _secondFactor => widget.controller.needsTwoFactorCode ? _twoFactorCode.text.trim() : null;

  Future<SocialProof?> _proof() async {
    final src = widget.socialSource;
    if (src == null) return null;
    if (widget.reauthProvider == SocialProviderKind.google) {
      final t = await src.googleIdToken();
      return t == null ? null : SocialProof(provider: SocialProviderKind.google, idToken: t.idToken, nonce: t.nonce);
    }
    final a = await src.appleCredential();
    return a == null ? null : SocialProof(provider: SocialProviderKind.apple, idToken: a.idToken, nonce: a.nonce);
  }

  Future<void> _requestEmail() async {
    final hasPassword = widget.controller.profile?.hasPassword ?? true;
    final proof = hasPassword ? null : await _proof();
    if (!hasPassword && proof == null && !_usesEmailCode) return;
    final ok = await widget.controller.requestEmailChange(_newEmail.text,
        password: hasPassword ? _password.text : null, social: proof, emailCode: _emailCode, twoFactorCode: _secondFactor);
    if (ok) setState(() => _codeSent = true);
  }

  Future<void> _setPassword() async {
    final proof = await _proof();
    if (proof == null && !_usesEmailCode) return;
    if (await widget.controller.setPassword(_newPassword.text, proof, emailCode: _emailCode, twoFactorCode: _secondFactor)) _newPassword.clear();
  }

  Future<void> _unlink(String provider) async {
    final hasPassword = widget.controller.loginMethods?.hasPassword ?? widget.controller.profile?.hasPassword ?? true;
    final proof = hasPassword ? null : await _proof();
    if (!hasPassword && proof == null && !_usesEmailCode) return;
    await widget.controller.unlinkProvider(provider,
        password: hasPassword ? _password.text : null, social: proof, emailCode: _emailCode, twoFactorCode: _secondFactor);
  }

  Future<void> _delete() async {
    final s = widget.strings;
    final hasPassword = widget.controller.profile?.hasPassword ?? true;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(s.deleteAccountTitle),
        content: Text(s.deleteAccountWarning),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(s.cancelButton)),
          TextButton(onPressed: () => Navigator.pop(c, true), child: Text(s.deleteButton)),
        ],
      ),
    );
    if (confirmed != true) return;
    final proof = hasPassword ? null : await _proof();
    if (!hasPassword && proof == null && !_usesEmailCode) return;
    if (await widget.controller.delete(
        password: hasPassword ? _password.text : null, social: proof, emailCode: _emailCode, twoFactorCode: _secondFactor)) {
      widget.onDeleted?.call(widget.controller.scheduledDeletion);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    final bio = widget.biometric;
    return _watch(
      Listenable.merge([ctl, ?bio]),
      (c) {
        final p = ctl.profile;
        final hasPassword = p?.hasPassword ?? true;
        return slots.scaffold(
          c,
          title: s.accountTitle,
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (p != null) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.mail_outline), title: Text(p.email)),
              if (widget.locales.isNotEmpty && p != null)
                DropdownButtonFormField<String>(
                  initialValue: widget.locales.contains(p.locale) ? p.locale : null,
                  decoration: InputDecoration(labelText: s.languageLabel, border: const OutlineInputBorder()),
                  items: [for (final l in widget.locales) DropdownMenuItem(value: l, child: Text(l.toUpperCase()))],
                  onChanged: (v) => v == null ? null : ctl.setLocale(v),
                ),
              if (bio != null && bio.available)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(s.biometricLabel),
                  value: bio.enabled,
                  onChanged: (on) => on ? bio.enable(s.biometricLabel) : bio.disable(),
                ),
              SizedBox(height: slots.spacing),
              if (ctl.loginMethods case final m?) ...[
                Text(s.loginMethodsTitle, style: Theme.of(c).textTheme.titleMedium),
                if (m.hasPassword) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.password), title: Text(s.passwordLabel)),
                for (final provider in m.providers)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(provider == 'apple' ? Icons.apple : Icons.account_circle_outlined),
                    title: Text(provider == 'apple' ? 'Apple' : 'Google'),
                    trailing: TextButton(onPressed: ctl.isLoading ? null : () => _unlink(provider), child: Text(s.unlinkButton)),
                  ),
                if (!m.hasPassword && (widget.socialSource != null || ctl.canEmailReauth)) ...[
                  slots.field(c, controller: _newPassword, label: s.newPasswordLabel, obscure: true, autofillHints: const [AutofillHints.newPassword], showLabel: s.showPassword, hideLabel: s.hidePassword),
                  SizedBox(height: slots.spacing),
                  slots.secondaryButton(c, label: s.setPasswordButton, onPressed: ctl.isLoading ? null : _setPassword),
                ],
                SizedBox(height: slots.spacing),
              ],
              Text(s.changeEmailTitle, style: Theme.of(c).textTheme.titleMedium),
              SizedBox(height: slots.spacing),
              slots.field(c, controller: _newEmail, label: s.newEmailLabel, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email]),
              if (hasPassword) ...[
                SizedBox(height: slots.spacing),
                slots.field(c, controller: _password, label: s.currentPasswordLabel, obscure: true, autofillHints: const [AutofillHints.password], showLabel: s.showPassword, hideLabel: s.hidePassword),
              ],
              if (_usesEmailCode) ...[
                SizedBox(height: slots.spacing),
                slots.secondaryButton(c, label: s.sendReauthCodeButton, onPressed: ctl.isLoading ? null : () async {
                  if (await ctl.requestReauthCode()) setState(() => _reauthCodeSent = true);
                }),
                if (_reauthCodeSent) slots.field(c, controller: _reauthCode, label: s.codeLabel, autofillHints: const [AutofillHints.oneTimeCode]),
              ],
              if (ctl.needsTwoFactorCode) ...[
                SizedBox(height: slots.spacing),
                slots.field(c, controller: _twoFactorCode, label: s.twoFactorCodeLabel, autofillHints: const [AutofillHints.oneTimeCode]),
              ],
              if (_codeSent) ...[
                SizedBox(height: slots.spacing),
                slots.field(c, controller: _code, label: s.codeLabel, keyboardType: TextInputType.number, autofillHints: const [AutofillHints.oneTimeCode]),
              ],
              SizedBox(height: slots.spacing),
              slots.primaryButton(c,
                  label: _codeSent ? s.verifyButton : s.sendCodeButton,
                  loading: ctl.isLoading,
                  onPressed: _codeSent
                      ? () async {
                          if (await ctl.confirmEmailChange(_newEmail.text, _code.text.trim())) setState(() => _codeSent = false);
                        }
                      : _requestEmail),
              ?_err(c, ctl, s, slots),
              SizedBox(height: slots.spacing),
              slots.secondaryButton(c, label: s.exportButton, onPressed: () async {
                final needsPassword = hasPassword && _password.text.isNotEmpty;
                if (await ctl.export(password: needsPassword ? _password.text : null, emailCode: _emailCode, twoFactorCode: _secondFactor) && ctl.exported != null) {
                  widget.onExport?.call(ctl.exported!);
                }
              }),
              slots.secondaryButton(c, label: s.deleteButton, onPressed: _delete),
            ],
          ),
        );
      },
    );
  }
}

/// Analytics, ads and marketing consent. Show it as a first-launch banner (with [onDone]) or as a settings
/// page. Nothing is on until the user turns it on; "Reject all" is as easy as "Accept all".
class ConsentScreen extends StatefulWidget {
  const ConsentScreen({
    super.key,
    required this.controller,
    required this.categories,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.intro,
    this.onDone,
  });

  final ConsentController controller;

  /// Texts for each category the backend knows (ids must match). Unknown ids are skipped.
  final List<ConsentCategoryInfo> categories;
  final AuthStrings strings;
  final AuthSlots slots;

  /// A short explanation above the switches (what the data is used for).
  final Widget? intro;
  final VoidCallback? onDone;

  @override
  State<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends State<ConsentScreen> {
  @override
  void initState() {
    super.initState();
    widget.controller.load();
  }

  Future<void> _run(Future<bool> Function() action) async {
    if (await action()) widget.onDone?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _watch(
      ctl,
      (c) => slots.scaffold(
        c,
        title: s.consentTitle,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.intro != null) Padding(padding: EdgeInsets.only(bottom: slots.spacing), child: widget.intro),
            for (final info in widget.categories)
              if (ctl.states.where((x) => x.category == info.id).firstOrNull case final state?)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(info.title),
                  subtitle: Text([?info.description, if (state.required) s.requiredLabel].join('\n')),
                  value: ctl.isGranted(info.id),
                  onChanged: state.required || ctl.isLoading ? null : (v) => ctl.toggle(info.id, v),
                ),
            SizedBox(height: slots.spacing),
            ?_err(c, ctl, s, slots),
            slots.primaryButton(c, label: s.acceptAllButton, loading: ctl.isLoading, onPressed: () => _run(ctl.acceptAll)),
            slots.secondaryButton(c, label: s.rejectAllButton, onPressed: ctl.isLoading ? null : () => _run(ctl.rejectAll)),
            slots.secondaryButton(c,
                label: s.saveChoicesButton, onPressed: ctl.isLoading || !ctl.hasUnsavedChanges ? null : () => _run(ctl.save)),
          ],
        ),
      ),
    );
  }
}

/// Second step of a sign-in: a code from the authenticator app, or a recovery code.
class TwoFactorChallengeScreen extends StatefulWidget {
  const TwoFactorChallengeScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.onSuccess,
    this.onCancel,
  });

  final TwoFactorChallengeController controller;
  final AuthStrings strings;
  final AuthSlots slots;
  final VoidCallback? onSuccess;

  /// Back to the sign-in screen (the challenge lives a few minutes anyway).
  final VoidCallback? onCancel;

  @override
  State<TwoFactorChallengeScreen> createState() => _TwoFactorChallengeScreenState();
}

class _TwoFactorChallengeScreenState extends State<TwoFactorChallengeScreen> {
  final _code = TextEditingController();

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (await widget.controller.submit(_code.text)) widget.onSuccess?.call();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _watch(
      ctl,
      (c) => slots.scaffold(
        c,
        title: s.twoFactorTitle,
        body: AutofillGroup(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(s.twoFactorChallengeIntro),
              SizedBox(height: slots.spacing),
              slots.field(c, controller: _code, label: s.twoFactorCodeLabel, autofillHints: const [AutofillHints.oneTimeCode], textInputAction: TextInputAction.done),
              ?_err(c, ctl, s, slots),
              SizedBox(height: slots.spacing),
              slots.primaryButton(c, label: s.verifyButton, onPressed: _submit, loading: ctl.isLoading),
              if (widget.onCancel != null) slots.secondaryButton(c, label: s.cancelButton, onPressed: widget.onCancel),
            ],
          ),
        ),
      ),
    );
  }
}

/// Turn two-step sign-in on and off and manage the recovery codes.
///
/// The package draws no QR code (that would need a dependency): pass [qrBuilder] with the one you use, for example from
/// `qr_flutter`, and it gets the `otpauth://` link. The secret is also shown for typing by hand.
class TwoFactorSetupScreen extends StatefulWidget {
  const TwoFactorSetupScreen({
    super.key,
    required this.controller,
    this.strings = const EnglishAuthStrings(),
    this.slots = const AuthSlots(),
    this.hasPassword = true,
    this.socialSource,
    this.reauthProvider = SocialProviderKind.google,
    this.qrBuilder,
    this.onDone,
  });

  final TwoFactorSetupController controller;
  final AuthStrings strings;
  final AuthSlots slots;

  /// `AccountProfile.hasPassword`: with a password the screen asks for it; without, it uses [socialSource] or an emailed code.
  final bool hasPassword;
  final SocialCredentialSource? socialSource;
  final SocialProviderKind reauthProvider;
  final Widget Function(BuildContext context, String otpauthUri)? qrBuilder;
  final VoidCallback? onDone;

  @override
  State<TwoFactorSetupScreen> createState() => _TwoFactorSetupScreenState();
}

class _TwoFactorSetupScreenState extends State<TwoFactorSetupScreen> {
  final _password = TextEditingController();
  final _emailCode = TextEditingController();
  final _code = TextEditingController();

  @override
  void initState() {
    super.initState();
    widget.controller.load();
  }

  @override
  void dispose() {
    _password.dispose();
    _emailCode.dispose();
    _code.dispose();
    super.dispose();
  }

  bool get _useEmailCode => !widget.hasPassword && widget.socialSource == null;

  Future<SocialProof?> _social() async {
    final src = widget.socialSource;
    if (widget.hasPassword || src == null) return null;
    if (widget.reauthProvider == SocialProviderKind.google) {
      final t = await src.googleIdToken();
      return t == null ? null : SocialProof(provider: SocialProviderKind.google, idToken: t.idToken, nonce: t.nonce);
    }
    final a = await src.appleCredential();
    return a == null ? null : SocialProof(provider: SocialProviderKind.apple, idToken: a.idToken, nonce: a.nonce);
  }

  String? get _pw => widget.hasPassword ? _password.text : null;
  String? get _mail => _useEmailCode ? _emailCode.text.trim() : null;

  Future<void> _begin() async {
    final social = await _social();
    if (!widget.hasPassword && !_useEmailCode && social == null) return;
    await widget.controller.begin(password: _pw, social: social, emailCode: _mail);
  }

  Future<void> _disable() async {
    final social = await _social();
    if (await widget.controller.disable(password: _pw, social: social, emailCode: _mail, twoFactorCode: _code.text.trim())) {
      _code.clear();
      widget.onDone?.call();
    }
  }

  Future<void> _regenerate() async {
    final social = await _social();
    await widget.controller.regenerateRecoveryCodes(password: _pw, social: social, emailCode: _mail, twoFactorCode: _code.text.trim());
    _code.clear();
  }

  Widget _proofFields(BuildContext c, AuthStrings s, AuthSlots slots, TwoFactorSetupController ctl) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.hasPassword)
            slots.field(c, controller: _password, label: s.currentPasswordLabel, obscure: true, autofillHints: const [AutofillHints.password], showLabel: s.showPassword, hideLabel: s.hidePassword),
          if (_useEmailCode) ...[
            slots.secondaryButton(c, label: s.sendReauthCodeButton, onPressed: ctl.isLoading ? null : ctl.requestReauthCode),
            if (ctl.reauthCodeSent) slots.field(c, controller: _emailCode, label: s.codeLabel, autofillHints: const [AutofillHints.oneTimeCode]),
          ],
        ],
      );

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final slots = widget.slots;
    final ctl = widget.controller;
    return _watch(ctl, (c) {
      final children = <Widget>[];
      if (ctl.recoveryCodes.isNotEmpty) {
        children
          ..add(Text(s.recoveryCodesTitle, style: Theme.of(c).textTheme.titleMedium))
          ..add(Text(s.recoveryCodesWarning))
          ..add(SelectableText(ctl.recoveryCodes.join('\n'), style: const TextStyle(fontFamily: 'monospace', fontSize: 16)))
          ..add(slots.primaryButton(c, label: s.recoveryCodesSavedButton, onPressed: () {
            ctl.recoveryCodesSaved();
            widget.onDone?.call();
          }));
      } else if (ctl.setup case final setup?) {
        children
          ..add(Text(s.twoFactorSetupIntro))
          ..add(_ifNotNull(widget.qrBuilder, (b) => Center(child: b(c, setup.otpauthUri))))
          ..add(Text(s.twoFactorSecretLabel, style: Theme.of(c).textTheme.labelLarge))
          ..add(SelectableText(setup.secret, style: const TextStyle(fontFamily: 'monospace', fontSize: 16)))
          ..add(slots.field(c, controller: _code, label: s.twoFactorCodeLabel, autofillHints: const [AutofillHints.oneTimeCode]))
          ..add(slots.primaryButton(c, label: s.twoFactorEnableButton, loading: ctl.isLoading, onPressed: () async {
            if (await ctl.enable(_code.text)) _code.clear();
          }));
      } else if (ctl.enabled) {
        children
          ..add(ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.verified_user_outlined), title: Text(s.twoFactorOnLabel), subtitle: Text(s.recoveryCodesLeft(ctl.twoFactorStatus.recoveryCodesLeft))))
          ..add(_proofFields(c, s, slots, ctl))
          ..add(slots.field(c, controller: _code, label: s.twoFactorCodeLabel, autofillHints: const [AutofillHints.oneTimeCode]))
          ..add(slots.secondaryButton(c, label: s.regenerateCodesButton, onPressed: ctl.isLoading ? null : _regenerate))
          ..add(slots.secondaryButton(c, label: s.twoFactorDisableButton, onPressed: ctl.isLoading ? null : _disable));
      } else {
        children
          ..add(Text(s.twoFactorSetupIntro))
          ..add(_proofFields(c, s, slots, ctl))
          ..add(slots.primaryButton(c, label: s.twoFactorEnableButton, loading: ctl.isLoading, onPressed: _begin));
      }
      final err = _err(c, ctl, s, slots);
      return slots.scaffold(
        c,
        title: s.twoFactorTitle,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < children.length; i++) ...[if (i > 0) SizedBox(height: slots.spacing), children[i]],
            if (err != null) ...[SizedBox(height: slots.spacing), err],
          ],
        ),
      );
    });
  }
}

Widget _ifNotNull<T>(T? value, Widget Function(T) build) => value == null ? const SizedBox.shrink() : build(value);
