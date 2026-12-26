import { BadRequestException } from '@nestjs/common';
import { MemoryConsentStore } from '../testing/memory';
import { ConsentService } from './consent.service';

const make = () => {
  let now = new Date('2026-03-01T10:00:00Z');
  const store = new MemoryConsentStore();
  const svc = new ConsentService(store, {
    categories: [{ id: 'essential', required: true }, { id: 'analytics' }, { id: 'ads' }, { id: 'tips', defaultGranted: true }],
    now: () => now,
  });
  return { store, svc, tick: (ms: number) => (now = new Date(now.getTime() + ms)) };
};
const by = (states: { category: string }[], id: string) => states.find((s) => s.category === id) as never as { granted: boolean; decided: boolean; updatedAt: Date | null };

describe('ConsentService', () => {
  it('starts denied except required and explicit defaults, and says nothing was decided', async () => {
    const { svc } = make();
    const s = await svc.get('user:1');
    expect(s.map((x) => [x.category, x.granted, x.decided])).toEqual([['essential', true, false], ['analytics', false, false], ['ads', false, false], ['tips', true, false]]);
  });

  it('records choices, logs them with the context and returns the new state', async () => {
    const { svc, store } = make();
    const s = await svc.set('user:1', { analytics: true, ads: false }, { ip: '1.1.1.1', userAgent: 'UA' });
    expect(by(s, 'analytics')).toMatchObject({ granted: true, decided: true });
    expect(by(s, 'ads')).toMatchObject({ granted: false, decided: true });
    expect(store.log.get('user:1')).toHaveLength(2);
    expect(store.log.get('user:1')![0]).toMatchObject({ ip: '1.1.1.1', userAgent: 'UA' });
    expect(await svc.isAllowed('user:1', 'analytics')).toBe(true);
    expect(await svc.isAllowed('user:1', 'ads')).toBe(false);
    expect(await svc.isAllowed('user:1', 'nope')).toBe(false);
  });

  it('does not log a choice that did not change, and keeps the full history of real changes', async () => {
    const { svc, store, tick } = make();
    await svc.set('u', { analytics: true });
    tick(1000);
    await svc.set('u', { analytics: true });
    expect(store.log.get('u')).toHaveLength(1);
    tick(1000);
    await svc.set('u', { analytics: false });
    expect((await svc.history('u')).map((h) => h.granted)).toEqual([false, true]);
  });

  it('rejects unknown categories, non-booleans, empty input and withdrawing a required category', async () => {
    const { svc } = make();
    await expect(svc.set('u', { nope: true })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.set('u', { analytics: 'yes' as never })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.set('u', {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.set('u', { essential: false })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.set('u', { analytics: true, ads: true, tips: true, essential: true, extra: true })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('withdrawAll turns every optional category off and leaves the required one', async () => {
    const { svc } = make();
    await svc.set('u', { analytics: true, ads: true });
    const s = await svc.withdrawAll('u');
    expect(s.filter((x) => x.granted).map((x) => x.category)).toEqual(['essential']);
  });

  it('claim carries the pre-login choice into the account, but the account decision wins', async () => {
    const { svc } = make();
    await svc.set('device:d1', { analytics: true, ads: true });
    await svc.set('user:1', { ads: false });
    const s = await svc.claim('device:d1', 'user:1');
    expect(by(s, 'analytics')).toMatchObject({ granted: true, decided: true });
    expect(by(s, 'ads').granted).toBe(false);
  });

  it('erase removes both the choices and the log', async () => {
    const { svc, store } = make();
    await svc.set('user:1', { analytics: true });
    await svc.erase('user:1');
    expect(store.choices.has('user:1')).toBe(false);
    expect(await svc.history('user:1')).toEqual([]);
  });

  it('refuses duplicate category ids', () => {
    expect(() => new ConsentService(new MemoryConsentStore(), { categories: [{ id: 'a' }, { id: 'a' }] })).toThrow();
  });
});
