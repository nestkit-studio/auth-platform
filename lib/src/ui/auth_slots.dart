import 'package:flutter/material.dart';

/// Replaceable building blocks. The defaults are plain Material; an app swaps
/// any of them to fit its design without touching flow logic.
class AuthSlots {
  const AuthSlots({
    this.scaffold = _scaffold,
    this.field = _field,
    this.primaryButton = _primaryButton,
    this.secondaryButton = _secondaryButton,
    this.error = _error,
    this.spacing = 16,
  });

  final Widget Function(BuildContext, {required String title, required Widget body}) scaffold;
  final Widget Function(
    BuildContext, {
    required TextEditingController controller,
    required String label,
    String? errorText,
    bool obscure,
    TextInputType? keyboardType,
    Iterable<String>? autofillHints,
    TextInputAction? textInputAction,
    String? showLabel,
    String? hideLabel,
  }) field;
  final Widget Function(BuildContext, {required String label, required VoidCallback? onPressed, bool loading}) primaryButton;
  final Widget Function(BuildContext, {required String label, required VoidCallback? onPressed}) secondaryButton;
  final Widget Function(BuildContext, String message) error;
  final double spacing;

  static Widget _scaffold(BuildContext context, {required String title, required Widget body}) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 420), child: body),
          ),
        ),
      ),
    );
  }

  static Widget _field(
    BuildContext context, {
    required TextEditingController controller,
    required String label,
    String? errorText,
    bool obscure = false,
    TextInputType? keyboardType,
    Iterable<String>? autofillHints,
    TextInputAction? textInputAction,
    String? showLabel,
    String? hideLabel,
  }) {
    return _Field(
      controller: controller,
      label: label,
      errorText: errorText,
      obscure: obscure,
      keyboardType: keyboardType,
      autofillHints: autofillHints,
      textInputAction: textInputAction,
      showLabel: showLabel,
      hideLabel: hideLabel,
    );
  }

  static Widget _primaryButton(BuildContext context, {required String label, required VoidCallback? onPressed, bool loading = false}) {
    return FilledButton(
      onPressed: loading ? null : onPressed,
      child: loading
          ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
          : Text(label),
    );
  }

  static Widget _secondaryButton(BuildContext context, {required String label, required VoidCallback? onPressed}) {
    return TextButton(onPressed: onPressed, child: Text(label));
  }

  static Widget _error(BuildContext context, String message) {
    return Text(message, style: TextStyle(color: Theme.of(context).colorScheme.error));
  }
}

/// Password fields get a show/hide toggle and turn off suggestions, autocorrect and
/// (through the platform) keyboard learning of what the user types.
class _Field extends StatefulWidget {
  const _Field({
    required this.controller,
    required this.label,
    this.errorText,
    this.obscure = false,
    this.keyboardType,
    this.autofillHints,
    this.textInputAction,
    this.showLabel,
    this.hideLabel,
  });

  final TextEditingController controller;
  final String label;
  final String? errorText;
  final bool obscure;
  final TextInputType? keyboardType;
  final Iterable<String>? autofillHints;
  final TextInputAction? textInputAction;
  final String? showLabel;
  final String? hideLabel;

  @override
  State<_Field> createState() => _FieldState();
}

class _FieldState extends State<_Field> {
  bool _hidden = true;

  @override
  Widget build(BuildContext context) {
    final secret = widget.obscure;
    return TextField(
      controller: widget.controller,
      obscureText: secret && _hidden,
      keyboardType: widget.keyboardType,
      autofillHints: widget.autofillHints,
      textInputAction: widget.textInputAction,
      autocorrect: false,
      enableSuggestions: !secret,
      enableIMEPersonalizedLearning: !secret,
      decoration: InputDecoration(
        labelText: widget.label,
        errorText: widget.errorText,
        border: const OutlineInputBorder(),
        suffixIcon: secret
            ? IconButton(
                tooltip: _hidden ? widget.showLabel : widget.hideLabel,
                icon: Icon(_hidden ? Icons.visibility : Icons.visibility_off),
                onPressed: () => setState(() => _hidden = !_hidden),
              )
            : null,
      ),
    );
  }
}
