import { LegalBlock, LegalDocumentRecord } from '../ports/legal-store';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const block = (b: LegalBlock): string => {
  switch (b.type) {
    case 'text':
      return `<p>${esc(b.text)}</p>`;
    case 'subheading':
      return `<h3>${esc(b.text)}</h3>`;
    case 'bullets':
      return `<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
    case 'table':
      return `<div class="scroll"><table><thead><tr>${b.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows
        .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`;
    case 'highlight':
      return `<aside class="hl ${esc(b.tone)}"><strong>${esc(b.title)}</strong><p>${esc(b.text)}</p></aside>`;
  }
};

/** Лише тіло документа, щоб вставити на свою сторінку (лендінг, веб-застосунок). Усе екрановано. */
export function renderLegalFragment(doc: Pick<LegalDocumentRecord, 'title' | 'sections' | 'effectiveDate' | 'version'>): string {
  const sections = doc.sections
    .map((s) => `<section>${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${s.blocks.map(block).join('')}</section>`)
    .join('\n');
  return `<article class="legal"><h1>${esc(doc.title)}</h1><p class="meta">${esc(doc.effectiveDate)} · v${doc.version}</p>${sections}</article>`;
}

const STYLE =
  'body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f}' +
  'h1{font-size:1.8rem}h2{margin-top:2rem}.meta{color:#6e6e73}' +
  '.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d2d2d7;padding:.4rem .6rem;text-align:left}' +
  '.hl{border-left:4px solid #0071e3;background:#f5f5f7;padding:.6rem 1rem;margin:1rem 0}' +
  '.hl.warning{border-color:#bf4800}.hl.danger{border-color:#d70015}.hl.success{border-color:#1d8a3a}' +
  '@media(prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}.hl{background:#1d1d1f}th,td{border-color:#424245}}';

/**
 * Повна сторінка для URL політики (Google Play, App Store, посилання в листах). Без скриптів і
 * зовнішніх ресурсів, тож контролер може віддати її із суворим CSP.
 */
export function renderLegalPage(
  doc: Pick<LegalDocumentRecord, 'title' | 'sections' | 'effectiveDate' | 'version'>,
  opts: { lang?: string } = {},
): string {
  const lang = /^[a-zA-Z-]{2,10}$/.test(opts.lang ?? '') ? opts.lang : 'en';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="index,follow"><title>${esc(doc.title)}</title><style>${STYLE}</style></head><body>${renderLegalFragment(doc)}</body></html>`;
}
