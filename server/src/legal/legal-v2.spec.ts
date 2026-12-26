import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { LegalAdminStore, LegalDocumentRecord, LegalStore } from '../ports/legal-store';
import { legalSectionsFromMarkdown, toPlainParagraphs, validateSections } from './legal-content';
import { renderLegalFragment, renderLegalPage } from './legal-html';
import { LegalAdminService } from './legal-admin.service';
import { LegalService } from './legal.service';

const text = (t: string) => ({ type: 'text' as const, text: t });
const doc = (v: number, over: Partial<LegalDocumentRecord> = {}): LegalDocumentRecord => ({
  type: 'terms', language: 'en', version: v, title: `T${v}`, sections: [{ heading: 'h', blocks: [text('p')] }],
  effectiveDate: '2026-01-01', isPublished: true, ...over,
});

class MemStore implements LegalStore, LegalAdminStore {
  docs: LegalDocumentRecord[] = [];
  accepted: Record<string, Record<string, number>> = {};
  async listPublished() { return this.docs.filter((d) => d.isPublished); }
  async findLatestPublished() { return null; }
  async getAcceptedVersions(u: string) { return this.accepted[u] ?? {}; }
  async saveAcceptance(u: string, v: Record<string, number>) { this.accepted[u] = { ...this.accepted[u], ...v }; }
  async listAll() { return this.docs.map((d) => ({ ...d })); }
  async find(t: string, l: string, v: number) { return this.docs.find((d) => d.type === t && d.language === l && d.version === v) ?? null; }
  async insert(d: LegalDocumentRecord) { this.docs.push({ ...d }); }
  async update(t: string, l: string, v: number, patch: object) { Object.assign(this.docs.find((d) => d.type === t && d.language === l && d.version === v)!, patch); }
  async delete(t: string, l: string, v: number) { this.docs = this.docs.filter((d) => !(d.type === t && d.language === l && d.version === v)); }
}

describe('LegalService: effective date, material changes, grace period', () => {
  let now = new Date('2026-03-01T10:00:00Z');
  const make = (docs: LegalDocumentRecord[]) => {
    const store = new MemStore();
    store.docs = docs;
    return { store, svc: new LegalService(store, { requiredTypes: ['terms'], now: () => now }) };
  };
  beforeEach(() => { now = new Date('2026-03-01T10:00:00Z'); });

  it('a version is invisible and not required before its effective date', async () => {
    const { svc, store } = make([doc(1), doc(2, { effectiveDate: '2026-04-01' })]);
    store.accepted.u = { terms: 1 };
    expect((await svc.getPublished('terms', 'en')).version).toBe(1);
    expect((await svc.listPublished())[0].version).toBe(1);
    expect((await svc.getStatus('u')).needsReaccept).toBe(false);
    now = new Date('2026-04-01T00:00:00Z');
    expect((await svc.getPublished('terms', 'en')).version).toBe(2);
    expect((await svc.getStatus('u')).needsReaccept).toBe(true);
  });

  it('a minor change does not ask for acceptance, a material one does', async () => {
    const { svc, store } = make([doc(1), doc(2, { material: false, changeSummary: 'typo' })]);
    store.accepted.u = { terms: 1 };
    expect((await svc.getStatus('u')).needsReaccept).toBe(false);
    store.docs.push(doc(3, { changeSummary: 'new data sharing' }));
    const s = await svc.getStatus('u');
    expect(s.pending).toHaveLength(1);
    expect(s.pending[0]).toMatchObject({ type: 'terms', version: 3, changeSummary: 'new data sharing' });
  });

  it('a skipped minor version still counts when a later material one arrives', async () => {
    const { svc, store } = make([doc(1), doc(2, { material: false }), doc(3)]);
    store.accepted.u = { terms: 1 };
    expect((await svc.getStatus('u')).pending[0].version).toBe(3);
  });

  it('the grace period lets the user postpone, then it blocks', async () => {
    const { svc, store } = make([doc(1), doc(2, { effectiveDate: '2026-03-01', graceDays: 14 })]);
    store.accepted.u = { terms: 1 };
    let s = await svc.getStatus('u');
    expect(s.pending[0]).toMatchObject({ requiredBy: '2026-03-15', blocking: false });
    expect(s.blocking).toBe(false);
    now = new Date('2026-03-15T23:00:00Z');
    expect((await svc.getStatus('u')).blocking).toBe(false); // останній день ще можна
    now = new Date('2026-03-16T00:00:01Z');
    s = await svc.getStatus('u');
    expect(s.blocking).toBe(true);
  });

  it('without a grace period it blocks at once; a brand-new user is never given grace', async () => {
    const { svc, store } = make([doc(1, { graceDays: 30 })]);
    expect((await svc.getStatus('new')).pending[0]).toMatchObject({ blocking: true, requiredBy: null });
    store.docs.push(doc(2));
    store.accepted.u = { terms: 1 };
    expect((await svc.getStatus('u')).blocking).toBe(true);
  });

  it('accepting clears the status and a stale version is refused', async () => {
    const { svc, store } = make([doc(1), doc(2)]);
    store.accepted.u = { terms: 1 };
    await expect(svc.accept('u', { terms: 1 })).rejects.toBeInstanceOf(BadRequestException);
    await svc.accept('u', { terms: 2 });
    expect((await svc.getStatus('u')).needsReaccept).toBe(false);
  });

  it('falls back to the default language and says so', async () => {
    const { svc } = make([doc(1), doc(1, { language: 'uk' })]);
    expect(await svc.getPublished('terms', 'uk')).toMatchObject({ language: 'uk', isFallback: false });
    expect(await svc.getPublished('terms', 'pl')).toMatchObject({ language: 'en', isFallback: true });
    await expect(svc.getPublished('nope', 'en')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('LegalAdminService', () => {
  let now = new Date('2026-03-01T10:00:00Z');
  const make = (extra: Partial<ConstructorParameters<typeof LegalAdminService>[1]> = {}) => {
    const store = new MemStore();
    return { store, admin: new LegalAdminService(store, { types: ['terms', 'privacy'], languages: ['en', 'uk'], now: () => now, ...extra }) };
  };
  const input = (over = {}) => ({
    type: 'terms', language: 'en', title: 'Terms', effectiveDate: '2026-03-01',
    sections: [{ heading: 'Intro', blocks: [text('Hello')] }], ...over,
  });

  it('draft → publish → next draft gets the next version', async () => {
    const { admin, store } = make();
    const d1 = await admin.createDraft(input());
    expect(d1).toMatchObject({ version: 1, isPublished: false, material: true, graceDays: 0 });
    await admin.updateDraft('terms', 'en', 1, { title: 'Terms v1', effectiveDate: '2026-03-01', sections: input().sections, graceDays: 7, changeSummary: ' fixed ' });
    expect(store.docs[0]).toMatchObject({ title: 'Terms v1', graceDays: 7, changeSummary: 'fixed' });
    await admin.publish('terms', 'en', 1);
    expect(store.docs[0]).toMatchObject({ isPublished: true });
    expect(store.docs[0].publishedAt).toEqual(now);
    expect((await admin.createDraft(input({ title: 'Terms 2' }))).version).toBe(2);
  });

  it('allows one draft per type and language, and keeps published versions immutable', async () => {
    const { admin } = make();
    await admin.createDraft(input());
    await expect(admin.createDraft(input())).rejects.toBeInstanceOf(ConflictException);
    await admin.createDraft(input({ language: 'uk' })); // інша мова не заважає
    await admin.publish('terms', 'en', 1);
    await expect(admin.updateDraft('terms', 'en', 1, input())).rejects.toBeInstanceOf(ConflictException);
    await expect(admin.removeDraft('terms', 'en', 1)).rejects.toBeInstanceOf(ConflictException);
    await expect(admin.publish('terms', 'en', 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('removes a draft', async () => {
    const { admin, store } = make();
    await admin.createDraft(input());
    await admin.removeDraft('terms', 'en', 1);
    expect(store.docs).toEqual([]);
    await expect(admin.get('terms', 'en', 1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects unknown types and languages', async () => {
    const { admin } = make();
    await expect(admin.createDraft(input({ type: 'cookies' }))).rejects.toBeInstanceOf(NotFoundException);
    await expect(admin.createDraft(input({ language: 'xx' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(admin.get('terms', 'en', 1.5)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('validates the title, date, grace, summary and content', async () => {
    const { admin } = make();
    const bad = async (over: object) => expect(admin.createDraft(input(over))).rejects.toBeInstanceOf(BadRequestException);
    await bad({ title: '' });
    await bad({ title: 'x'.repeat(201) });
    await bad({ effectiveDate: '2026-13-45' });
    await bad({ effectiveDate: 'tomorrow' });
    await bad({ graceDays: -1 });
    await bad({ graceDays: 400 });
    await bad({ graceDays: 1.5 });
    await bad({ changeSummary: 'x'.repeat(2001) });
    await bad({ sections: [] });
    await bad({ sections: [{ blocks: [{ type: 'script', text: '<script>' }] }] });
    await bad({ sections: [{ blocks: [{ type: 'table', headers: ['a', 'b'], rows: [['1']] }] }] });
    await bad({ sections: [{ blocks: [{ type: 'bullets', items: [] }] }] });
    await bad({ sections: [{ blocks: [text('x'.repeat(20_001))] }] });
  });

  it('overview separates current, upcoming and draft', async () => {
    const { admin, store } = make();
    store.docs = [
      doc(1), doc(2, { effectiveDate: '2026-06-01' }), doc(3, { isPublished: false }),
    ];
    const ov = await admin.overview();
    const en = ov[0].languages.find((l) => l.language === 'en')!;
    expect([en.current?.version, en.upcoming?.version, en.draft?.version]).toEqual([1, 2, 3]);
    expect(ov[0].languages.find((l) => l.language === 'uk')).toMatchObject({ current: null, upcoming: null, draft: null });
    expect(JSON.stringify(ov)).not.toContain('sections');
  });

  it('the publish hook runs, and a failing hook does not undo the publication', async () => {
    const seen: number[] = [];
    const errors: unknown[] = [];
    const { admin, store } = make({ onPublished: (d) => { seen.push(d.version); throw new Error('mail down'); }, onHookError: (e) => errors.push(e) });
    await admin.createDraft(input());
    await admin.publish('terms', 'en', 1);
    expect(seen).toEqual([1]);
    expect(errors).toHaveLength(1);
    expect(store.docs[0].isPublished).toBe(true);
  });
});

describe('content helpers', () => {
  it('flattens rich blocks for old clients', () => {
    const plain = toPlainParagraphs([
      { heading: 'H', blocks: [text('a'), { type: 'subheading', text: 'sub' }, { type: 'bullets', items: ['x', 'y'] }, { type: 'table', headers: ['k', 'v'], rows: [['1', '2']] }, { type: 'highlight', title: 'Note', text: 'body', tone: 'info' }] },
    ]);
    expect(plain).toEqual([{ heading: 'H', paragraphs: ['a', 'sub', '• x', '• y', 'k / v:', '1 — 2', 'Note: body'] }]);
  });

  it('keeps only known fields and falls back to a safe tone', () => {
    const [s] = validateSections([{ heading: 'H', evil: 1, blocks: [{ type: 'highlight', title: 't', text: 'x', tone: 'neon', onclick: 'x' }] }]);
    expect(s).toEqual({ heading: 'H', blocks: [{ type: 'highlight', title: 't', text: 'x', tone: 'info' }] });
  });

  it('imports Markdown: sections, subheadings, lists, tables and paragraphs', () => {
    const md = ['# Terms', '', 'Intro line', 'continues here.', '', '## Data', '', '### What we keep', '- email', '- locale', '', '| Item | Days |', '| --- | --- |', '| logs | 30 |', '| backups | 90 |', '', 'Last paragraph.'].join('\n');
    const sections = legalSectionsFromMarkdown(md);
    expect(sections).toEqual([
      { heading: 'Terms', blocks: [{ type: 'text', text: 'Intro line continues here.' }] },
      {
        heading: 'Data',
        blocks: [
          { type: 'subheading', text: 'What we keep' },
          { type: 'bullets', items: ['email', 'locale'] },
          { type: 'table', headers: ['Item', 'Days'], rows: [['logs', '30'], ['backups', '90']] },
          { type: 'text', text: 'Last paragraph.' },
        ],
      },
    ]);
    expect(() => validateSections(sections)).not.toThrow();
  });
});

describe('HTML rendering', () => {
  const d = { title: 'Terms <b>', effectiveDate: '2026-01-01', version: 3, sections: [{ heading: 'H"1', blocks: [
    text('<script>alert(1)</script>'),
    { type: 'bullets' as const, items: ['<img src=x onerror=1>'] },
    { type: 'table' as const, headers: ['<h>'], rows: [['<td>']] },
    { type: 'highlight' as const, title: '<t>', text: '<x>', tone: 'danger' as const },
  ] }] };

  it('escapes every value', () => {
    const html = renderLegalPage(d, { lang: 'en' });
    expect(html).not.toMatch(/<script|<img|<b>|<t>|<x>|<h>(?!1)/);
    expect(html).toContain('&lt;td&gt;');
    expect(html).toContain('&lt;img src=x onerror=1&gt;');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('H&quot;1');
  });

  it('is a complete page with no scripts or external resources', () => {
    const html = renderLegalPage(d, { lang: 'uk' });
    expect(html).toMatch(/^<!doctype html><html lang="uk">/);
    expect(html).not.toMatch(/<script|<img|<link|<iframe|<a |href=|@import|url\(/);
    expect(renderLegalPage(d, { lang: '"><x' })).toContain('lang="en"');
  });

  it('the fragment is just the article', () => {
    const f = renderLegalFragment({ ...d, title: 'T' });
    expect(f.startsWith('<article class="legal">')).toBe(true);
    expect(f).not.toContain('<html');
  });
});
