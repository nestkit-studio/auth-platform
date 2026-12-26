import { BcryptHasher, LegacyAwareHasher } from './index';

describe('hashers', () => {
  const fast = new BcryptHasher(4);

  it('bcrypt hashes and verifies', async () => {
    const h = await fast.hash('secret-1');
    expect(h).not.toContain('secret-1');
    expect(await fast.verify('secret-1', h)).toBe(true);
    expect(await fast.verify('secret-2', h)).toBe(false);
  });

  it('legacy-aware hasher routes by hash shape and flags old hashes for rehash', async () => {
    const legacy = fast;
    const primary = { hash: async (p: string) => `new:${p}`, verify: async (p: string, h: string) => h === `new:${p}` };
    const h = new LegacyAwareHasher(primary, legacy, (x) => x.startsWith('$2'));
    const old = await legacy.hash('pw');
    expect(await h.verify('pw', old)).toBe(true);
    expect(h.needsRehash(old)).toBe(true);
    expect(await h.verify('pw', await h.hash('pw'))).toBe(true);
    expect(h.needsRehash('new:pw')).toBe(false);
  });
});
