import { LEGAL_TONES, LegalBlock, LegalSection } from '../ports/legal-store';

/** Блоки, які старий клієнт не знає, у простий текст: підзаголовок, таблиця, виділення. */
export function toPlainParagraphs(sections: LegalSection[]): { heading?: string; paragraphs: string[] }[] {
  return sections.map((s) => ({
    ...(s.heading !== undefined ? { heading: s.heading } : {}),
    paragraphs: s.blocks.flatMap((b): string[] => {
      switch (b.type) {
        case 'text':
        case 'subheading':
          return [b.text];
        case 'bullets':
          return b.items.map((i) => `• ${i}`);
        case 'table':
          return [b.headers.join(' / ') + ':', ...b.rows.map((r) => r.join(' — '))];
        case 'highlight':
          return [`${b.title}: ${b.text}`];
      }
    }),
  }));
}

const MAX_TEXT = 20_000;
const MAX_SECTIONS = 100;
const MAX_BLOCKS = 400;

export class LegalContentError extends Error {}

/**
 * Перевіряє форму документа з адмінки: клієнти малюють його без довіри до даних, тож кожен рядок
 * обмежений, невідомі типи блоків відхиляються, зайві поля відкидаються.
 */
export function validateSections(input: unknown): LegalSection[] {
  const str = (v: unknown, what: string) => {
    if (typeof v !== 'string' || !v.trim() || v.length > MAX_TEXT) {
      throw new LegalContentError(`${what}: text of 1..${MAX_TEXT} characters is required`);
    }
    return v;
  };
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_SECTIONS) {
    throw new LegalContentError(`sections: 1..${MAX_SECTIONS} sections are required`);
  }
  let blocks = 0;
  return input.map((raw: unknown, i) => {
    const sec = raw as { heading?: unknown; blocks?: unknown };
    const where = `section ${i + 1}`;
    if (!Array.isArray(sec?.blocks)) throw new LegalContentError(`${where}: blocks are required`);
    blocks += sec.blocks.length;
    if (blocks > MAX_BLOCKS) throw new LegalContentError(`sections: at most ${MAX_BLOCKS} blocks in total`);
    return {
      ...(sec.heading !== undefined ? { heading: str(sec.heading, `${where}, heading`) } : {}),
      blocks: sec.blocks.map((b: unknown, j: number): LegalBlock => {
        const at = `${where}, block ${j + 1}`;
        const block = b as Record<string, unknown>;
        switch (block?.type) {
          case 'text':
            return { type: 'text', text: str(block.text, at) };
          case 'subheading':
            return { type: 'subheading', text: str(block.text, at) };
          case 'bullets':
            if (!Array.isArray(block.items) || block.items.length === 0) throw new LegalContentError(`${at}: empty list`);
            return { type: 'bullets', items: block.items.map((x) => str(x, at)) };
          case 'table': {
            if (!Array.isArray(block.headers) || block.headers.length === 0) throw new LegalContentError(`${at}: table has no headers`);
            if (!Array.isArray(block.rows) || block.rows.length === 0) throw new LegalContentError(`${at}: table has no rows`);
            const cols = block.headers.length;
            return {
              type: 'table',
              headers: block.headers.map((h) => str(h, at)),
              rows: block.rows.map((row) => {
                if (!Array.isArray(row) || row.length !== cols) throw new LegalContentError(`${at}: every row needs ${cols} cells`);
                return row.map((c) => str(c, at));
              }),
            };
          }
          case 'highlight': {
            const tone = (LEGAL_TONES as readonly unknown[]).includes(block.tone) ? (block.tone as (typeof LEGAL_TONES)[number]) : 'info';
            return { type: 'highlight', title: str(block.title, at), text: str(block.text, at), tone };
          }
          default:
            throw new LegalContentError(`${at}: unknown block type`);
        }
      }),
    };
  });
}

/**
 * Markdown у блоки (для документів, що живуть у `.md`): `#`/`##` починає розділ, `###` підзаголовок,
 * `- `/`* ` список, таблиця з `|`, решта абзаци. Інлайн-розмітка (`**`, посилання) лишається текстом.
 */
export function legalSectionsFromMarkdown(md: string): LegalSection[] {
  const sections: LegalSection[] = [];
  let cur: LegalSection = { blocks: [] };
  const push = (b: LegalBlock) => cur.blocks.push(b);
  const flush = () => {
    if (cur.heading !== undefined || cur.blocks.length) sections.push(cur);
  };
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: string[] = [];
  let table: string[][] = [];
  const endPara = () => {
    if (para.length) push({ type: 'text', text: para.join(' ') });
    para = [];
  };
  const endList = () => {
    if (list.length) push({ type: 'bullets', items: list });
    list = [];
  };
  const endTable = () => {
    if (table.length >= 2) push({ type: 'table', headers: table[0], rows: table.slice(1) });
    table = [];
  };
  const endAll = () => {
    endPara();
    endList();
    endTable();
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      endAll();
      continue;
    }
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      endAll();
      if (h[1].length === 3) push({ type: 'subheading', text: h[2] });
      else {
        flush();
        cur = { heading: h[2], blocks: [] };
      }
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      endPara();
      endTable();
      list.push(line.replace(/^[-*]\s+/, ''));
      continue;
    }
    if (line.startsWith('|')) {
      endPara();
      endList();
      const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue; // роздільник заголовка
      table.push(cells);
      continue;
    }
    endList();
    endTable();
    para.push(line);
  }
  endAll();
  flush();
  return sections;
}
