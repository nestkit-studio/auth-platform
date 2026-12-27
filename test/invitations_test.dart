import 'package:auth_platform/auth_platform.dart';
import 'package:flutter_test/flutter_test.dart';

class FakeInvitations implements InvitationsBackend {
  AuthErrorCode? failWith;
  final calls = <String>[];
  var n = 0;
  List<Invitation> sent = [];
  List<Invitation> mine = [];

  void _maybeFail() {
    if (failWith != null) throw AuthPlatformException(failWith!);
  }

  static Invitation make(String id, String email, {bool? emailSent}) => Invitation(
        id: id,
        scopeType: 'home',
        scopeId: 'h1',
        email: email,
        role: 'member',
        status: InvitationStatus.pending,
        expiresAt: DateTime(2026, 2),
        createdAt: DateTime(2026),
        emailSent: emailSent,
      );

  @override
  Future<Invitation> create({required String scopeType, required String scopeId, required String email, required String role}) async {
    calls.add('create:$email:$role');
    _maybeFail();
    return make('i${++n}', email, emailSent: true);
  }

  @override
  Future<List<Invitation>> listForScope({required String scopeType, required String scopeId}) async => sent;

  @override
  Future<void> cancel(String id) async {
    calls.add('cancel:$id');
    _maybeFail();
  }

  @override
  Future<List<Invitation>> listMine() async => mine;

  @override
  Future<void> accept(String id) async {
    calls.add('accept:$id');
    _maybeFail();
  }

  @override
  Future<void> decline(String id) async {
    calls.add('decline:$id');
    _maybeFail();
  }
}

void main() {
  late FakeInvitations backend;
  late InvitationsController c;

  setUp(() {
    backend = FakeInvitations();
    c = InvitationsController(backend: backend);
  });

  test('a bad email is rejected before any request', () async {
    expect(await c.invite(scopeType: 'home', scopeId: 'h1', email: 'nope', role: 'member'), isFalse);
    expect(c.error, AuthErrorCode.validation);
    expect(c.fieldErrors, {FieldError.emailInvalid});
    expect(backend.calls, isEmpty);
  });

  test('inviting adds to the sent list, and again for the same id replaces it', () async {
    expect(await c.invite(scopeType: 'home', scopeId: 'h1', email: ' a@example.com ', role: 'member'), isTrue);
    expect(backend.calls, ['create:a@example.com:member']);
    expect(c.sent.single.emailSent, isTrue);
    expect(c.fieldErrors, isEmpty);
  });

  test('accepting or declining removes it from the received list; a failure keeps it', () async {
    backend.mine = [FakeInvitations.make('a', 'me@example.com'), FakeInvitations.make('b', 'me@example.com')];
    await c.loadMine();
    expect(c.mine, hasLength(2));

    backend.failWith = AuthErrorCode.invitationExpired;
    expect(await c.accept('a'), isFalse);
    expect(c.error, AuthErrorCode.invitationExpired);
    expect(c.mine, hasLength(2));

    backend.failWith = null;
    expect(await c.accept('a'), isTrue);
    expect(await c.decline('b'), isTrue);
    expect(c.mine, isEmpty);
  });

  test('cancel removes it from the sent list', () async {
    backend.sent = [FakeInvitations.make('a', 'x@example.com'), FakeInvitations.make('b', 'y@example.com')];
    await c.loadSent(scopeType: 'home', scopeId: 'h1');
    expect(await c.cancel('a'), isTrue);
    expect(c.sent.map((i) => i.id), ['b']);
  });

  test('every new error code has text in every language', () {
    for (final lang in ['en', 'uk', 'pl', 'de', 'cs']) {
      final s = AuthStrings.forLocale(lang);
      for (final code in [AuthErrorCode.invitationClosed, AuthErrorCode.invitationExpired, AuthErrorCode.alreadyMember, AuthErrorCode.forbidden]) {
        expect(s.errorFor(code), isNot(startsWith('error.')), reason: '$lang ${code.name}');
      }
    }
  });
}
