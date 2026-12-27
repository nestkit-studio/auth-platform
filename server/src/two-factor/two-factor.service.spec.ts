import { randomBytes } from 'node:crypto';
import { MemoryTwoFactorStore } from '../testing/memory';
import { base32Decode, base32Encode, matchTotp, stepOf, totpAt } from './totp';
import { TwoFactorError, TwoFactorService } from './two-factor.service';

const KEY = randomBytes(32).toString('base64');

describe('TOTP (RFC 6238)', () => {
  // Test vectors from RFC 6238 appendix B (SHA-1, 8 digits): the secret is ASCII "12345678901234567890".
  const secret = Buffer.from('12345678901234567890');
  it('matches the RFC vectors', () => {
    expect(totpAt(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(totpAt(secret, Math.floor(1234567890 / 30), 8)).toBe('89005924');
    expect(totpAt(secret, Math.floor(20000000000 / 30), 8)).toBe('65353130');
  });

  it('accepts one step either side and nothing further, and rejects malformed input', () => {
    const at = new Date(1_700_000_000_000);
    const now = stepOf(at);
    for (const d of [-1, 0, 1]) expect(matchTotp(secret, totpAt(secret, now + d), at)).toBe(now + d);
    for (const d of [-2, 2, 10]) expect(matchTotp(secret, totpAt(secret, now + d), at)).toBeNull();
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 3456']) expect(matchTotp(secret, bad, at)).toBeNull();
  });

  it('base32 round-trips random bytes', () => {
    for (let i = 0; i < 50; i++) {
      const b = randomBytes(1 + (i % 25));
      expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
    }
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });
});

describe('TwoFactorService', () => {
  let now: Date;
  let store: MemoryTwoFactorStore;
  let svc: TwoFactorService;
  const codeNow = async (secretB32: string, offset = 0) => totpAt(base32Decode(secretB32), stepOf(now) + offset);

  beforeEach(() => {
    now = new Date('2026-01-01T12:00:10Z');
    store = new MemoryTwoFactorStore();
    svc = new TwoFactorService(store, { issuer: 'My App', encryptionKey: KEY, recoveryPepper: 'test-pepper-0123456789', now: () => now });
  });

  it('refuses to start without the settings that make it safe', () => {
    expect(() => new TwoFactorService(store, { issuer: '', encryptionKey: KEY, recoveryPepper: 'test-pepper-0123456789' })).toThrow('issuer');
    expect(() => new TwoFactorService(store, { issuer: 'a', encryptionKey: KEY, recoveryPepper: '' })).toThrow('recoveryPepper');
    expect(() => new TwoFactorService(store, { issuer: 'a', encryptionKey: Buffer.alloc(16).toString('base64'), recoveryPepper: 'test-pepper-0123456789' })).toThrow('32 bytes');
  });

  it('setup gives a secret and an otpauth link, and stores the secret only encrypted', async () => {
    const s = await svc.beginSetup('u1', 'a@example.com');
    expect(s.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(s.otpauthUri).toBe(`otpauth://totp/My%20App:a%40example.com?secret=${s.secret}&issuer=My%20App&algorithm=SHA1&digits=6&period=30`);
    expect(store.records.get('u1')!.secret).not.toContain(s.secret);
    expect(await svc.isEnabled('u1')).toBe(false);
  });

  it('is not on until the first correct code; then it hands out recovery codes once', async () => {
    const s = await svc.beginSetup('u1', 'a@example.com');
    await expect(svc.enable('u1', '000000')).rejects.toMatchObject({ reason: 'invalid_code' });
    expect(await svc.isEnabled('u1')).toBe(false);
    const codes = await svc.enable('u1', await codeNow(s.secret));
    expect(await svc.isEnabled('u1')).toBe(true);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    expect(await svc.status('u1')).toEqual({ enabled: true, recoveryCodesLeft: 10 });
    // Hashes only: no plain recovery code is stored.
    expect(JSON.stringify([...store.recovery.get('u1')!])).not.toContain(codes[0].replace('-', ''));
  });

  it('setup cannot be restarted over an enabled second factor, nor enabled twice', async () => {
    const s = await svc.beginSetup('u1', 'a');
    await svc.enable('u1', await codeNow(s.secret));
    await expect(svc.beginSetup('u1', 'a')).rejects.toBeInstanceOf(TwoFactorError);
    await expect(svc.enable('u1', await codeNow(s.secret, 1))).rejects.toMatchObject({ reason: 'already_enabled' });
    await expect(svc.enable('nobody', '123456')).rejects.toMatchObject({ reason: 'not_started' });
  });

  it('a TOTP code works once; the next step works; an older one does not', async () => {
    const s = await svc.beginSetup('u1', 'a');
    await svc.enable('u1', await codeNow(s.secret));         // uses the current step
    expect(await svc.verify('u1', await codeNow(s.secret))).toBeNull();       // same step again: replay
    expect(await svc.verify('u1', await codeNow(s.secret, 1))).toBe('totp');  // the next step is fine
    expect(await svc.verify('u1', await codeNow(s.secret, 1))).toBeNull();
    expect(await svc.verify('u1', await codeNow(s.secret, -1))).toBeNull();   // older than the last accepted one
    now = new Date(now.getTime() + 60_000);
    expect(await svc.verify('u1', await codeNow(s.secret))).toBe('totp');
  });

  it('two parallel uses of one TOTP code let one through', async () => {
    const s = await svc.beginSetup('u1', 'a');
    await svc.enable('u1', await codeNow(s.secret));
    const c = await codeNow(s.secret, 1);
    const r = await Promise.all([svc.verify('u1', c), svc.verify('u1', c)]);
    expect(r.filter((x) => x === 'totp')).toHaveLength(1);
  });

  it('recovery codes work once, in any case and with or without the dash, and are counted', async () => {
    const s = await svc.beginSetup('u1', 'a');
    const codes = await svc.enable('u1', await codeNow(s.secret));
    expect(await svc.verify('u1', codes[0].toLowerCase())).toBe('recovery');
    expect(await svc.verify('u1', codes[0])).toBeNull();
    expect(await svc.verify('u1', codes[1].replace('-', ' '))).toBe('recovery');
    expect((await svc.status('u1')).recoveryCodesLeft).toBe(8);
    const r = await Promise.all([svc.verify('u1', codes[2]), svc.verify('u1', codes[2])]);
    expect(r.filter((x) => x === 'recovery')).toHaveLength(1);
  });

  it('wrong, malformed or unrelated codes fail, and nothing works for a user without 2FA', async () => {
    const s = await svc.beginSetup('u1', 'a');
    await svc.enable('u1', await codeNow(s.secret));
    for (const bad of ['', '123456', 'ABCDE-FGHJK', 'ZZZZZ-ZZZZZ', '12345', 'AAAAAAAAAAAA']) expect(await svc.verify('u1', bad)).toBeNull();
    expect(await svc.verify('nobody', '123456')).toBeNull();
    await svc.beginSetup('pending', 'a');
    expect(await svc.verify('pending', '123456')).toBeNull(); // a secret that was never confirmed does not count
  });

  it('new recovery codes replace every old one; disable removes everything', async () => {
    const s = await svc.beginSetup('u1', 'a');
    const old = await svc.enable('u1', await codeNow(s.secret));
    const fresh = await svc.regenerateRecovery('u1');
    expect(await svc.verify('u1', old[0])).toBeNull();
    expect(await svc.verify('u1', fresh[0])).toBe('recovery');
    await svc.disable('u1');
    expect(await svc.status('u1')).toEqual({ enabled: false, recoveryCodesLeft: 0 });
    await expect(svc.regenerateRecovery('u1')).rejects.toMatchObject({ reason: 'not_enabled' });
  });

  it('a stored secret cannot be moved to another user (it is bound to the user id)', async () => {
    const s = await svc.beginSetup('u1', 'a');
    await svc.enable('u1', await codeNow(s.secret));
    const rec = store.records.get('u1')!;
    store.records.set('u2', { ...rec, userId: 'u2' });
    // Authenticated encryption fails loudly instead of quietly accepting a moved record.
    await expect(svc.verify('u2', await codeNow(s.secret, 1))).rejects.toThrow();
  });
});
