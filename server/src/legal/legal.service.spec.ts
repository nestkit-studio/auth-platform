import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LegalService } from './legal.service';
import { AcceptanceMeta, LegalDocumentRecord, LegalStore } from '../ports/legal-store';

const doc = (type: string, language: string, version: number): LegalDocumentRecord => ({
  type,
  language,
  version,
  title: `${type} v${version}`,
  sections: [],
  effectiveDate: '2026-01-01',
  isPublished: true,
});

class MemoryLegalStore implements LegalStore {
  accepted: Record<string, Record<string, number>> = {};
  log: { userId: string; versions: Record<string, number>; meta: AcceptanceMeta }[] = [];
  constructor(public docs: LegalDocumentRecord[]) {}

  async listPublished() {
    return this.docs;
  }
  async findLatestPublished(type: string, language: string) {
    return (
      this.docs
        .filter((d) => d.type === type && d.language === language)
        .sort((a, b) => b.version - a.version)[0] ?? null
    );
  }
  async getAcceptedVersions(userId: string) {
    return this.accepted[userId] ?? {};
  }
  async saveAcceptance(userId: string, versions: Record<string, number>, meta: AcceptanceMeta) {
    this.accepted[userId] = { ...(this.accepted[userId] ?? {}), ...versions };
    this.log.push({ userId, versions, meta });
  }
}

describe('LegalService', () => {
  const make = (docs: LegalDocumentRecord[]) => {
    const store = new MemoryLegalStore(docs);
    return { store, service: new LegalService(store, { requiredTypes: ['terms', 'privacy'] }) };
  };

  it('lists the latest version per type regardless of language', async () => {
    const { service } = make([doc('terms', 'en', 2), doc('terms', 'uk', 3), doc('privacy', 'en', 1)]);
    expect(await service.listPublished()).toEqual([
      { type: 'privacy', version: 1, effectiveDate: '2026-01-01' },
      { type: 'terms', version: 3, effectiveDate: '2026-01-01' },
    ]);
  });

  it('falls back to en when the language has no document', async () => {
    const { service } = make([doc('terms', 'en', 1)]);
    expect((await service.getPublished('terms', 'pl')).language).toBe('en');
  });

  it('throws NotFound for an unknown type', async () => {
    const { service } = make([doc('terms', 'en', 1)]);
    await expect(service.getPublished('cookies', 'en')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reports pending documents newer than the accepted version', async () => {
    const { service, store } = make([doc('terms', 'en', 3), doc('privacy', 'en', 2)]);
    store.accepted.u1 = { terms: 3, privacy: 1 };
    const status = await service.getStatus('u1');
    expect(status.needsReaccept).toBe(true);
    expect(status.pending.map((p) => p.type)).toEqual(['privacy']);
  });

  it('ignores types that are not required', async () => {
    const { service } = make([doc('cookies', 'en', 5)]);
    expect((await service.getStatus('u1')).needsReaccept).toBe(false);
  });

  it('a new user has everything pending', async () => {
    const { service } = make([doc('terms', 'en', 1), doc('privacy', 'en', 1)]);
    expect((await service.getStatus('new')).pending).toHaveLength(2);
  });

  it('accepts current versions and logs the meta', async () => {
    const { service, store } = make([doc('terms', 'en', 3)]);
    await service.accept('u1', { terms: 3 }, { ip: '1.2.3.4' });
    expect(store.log).toEqual([{ userId: 'u1', versions: { terms: 3 }, meta: { ip: '1.2.3.4' } }]);
    expect((await service.getStatus('u1')).needsReaccept).toBe(false);
  });

  it('rejects a stale version, an unknown type and an empty body', async () => {
    const { service, store } = make([doc('terms', 'en', 3)]);
    await expect(service.accept('u1', { terms: 2 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.accept('u1', { nope: 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.accept('u1', {})).rejects.toBeInstanceOf(BadRequestException);
    expect(store.log).toHaveLength(0);
  });
});
