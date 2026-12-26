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
  }) {
    return TextField(
      controller: controller,
      obscureText: obscure,
      keyboardType: keyboardType,
      decoration: InputDecoration(labelText: label, errorText: errorText, border: const OutlineInputBorder()),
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
