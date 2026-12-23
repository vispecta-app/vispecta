// Drawing sheets (#338): several drawings at their scale and 3D views as pictures on one paper, with a title block
// from a small library. Layout and PDF only, no UI (see app/sheets.js), so it runs in Node too.
import { PAPERS, fit, jpegObj, pdfBytes, pdfStr } from './drawing.js';

/**
 * Title block: {name, w, h, cells: [{x, y, w, h, field?, label?, text?}]} in mm from its top left. A cell shows the
 * sheet's value of `field` under a small `label`, or a fixed `text`. Fields date and scale are filled in by the sheet.
 */
export const TITLE_BLOCKS = [
  { name: 'Standard', builtin: true, w: 180, h: 30, cells: [
    { x: 0, y: 0, w: 120, h: 10, field: 'project' }, { x: 120, y: 0, w: 60, h: 10, field: 'number' },
    { x: 0, y: 10, w: 120, h: 10, field: 'title' }, { x: 120, y: 10, w: 60, h: 10, field: 'rev' },
    { x: 0, y: 20, w: 45, h: 10, field: 'date' }, { x: 45, y: 20, w: 45, h: 10, field: 'scale' },
    { x: 90, y: 20, w: 45, h: 10, field: 'drawn' }, { x: 135, y: 20, w: 45, h: 10, field: 'checked' },
  ] },
  { name: 'Compact', builtin: true, w: 130, h: 20, cells: [
    { x: 0, y: 0, w: 90, h: 10, field: 'project' }, { x: 90, y: 0, w: 40, h: 10, field: 'number' },
    { x: 0, y: 10, w: 60, h: 10, field: 'title' }, { x: 60, y: 10, w: 35, h: 10, field: 'date' }, { x: 95, y: 10, w: 35, h: 10, field: 'scale' },
  ] },
];

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const num = (v, lo, hi) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : null);

/** Title blocks from a library file (an array, or {titleBlocks: [...]}): checked and clamped, at most 50; throws when none is usable. */
export function parseTitleBlocks(text) {
  const raw = JSON.parse(text);
  const list = Array.isArray(raw) ? raw : raw?.titleBlocks;
  if (!Array.isArray(list)) throw new Error('no titleBlocks');
  const out = [];
  for (const b of list.slice(0, 50)) {
    const name = str(b?.name, 80)?.trim(), w = num(b?.w, 20, 800), h = num(b?.h, 5, 300);
    if (!name || w === null || h === null || !Array.isArray(b.cells)) continue;
    const cells = [];
    for (const c of b.cells.slice(0, 60)) {
      const x = num(c?.x, 0, w), y = num(c?.y, 0, h), cw = num(c?.w, 1, w), ch = num(c?.h, 1, h);
      if (x === null || y === null || cw === null || ch === null) continue;
      const field = typeof c.field === 'string' && /^[\w.-]{1,40}$/.test(c.field) ? c.field : undefined;
      const cell = { x, y, w: Math.min(cw, w - x), h: Math.min(ch, h - y), field, label: str(c.label, 120), text: str(c.text, 200) };
      if (cell.w >= 1 && cell.h >= 1 && (field || cell.text || cell.label)) cells.push(cell);
    }
    if (cells.length) out.push({ name, w, h, cells });
  }
  if (!out.length) throw new Error('no usable title block');
  return out;
}

/** The library file of the given title blocks. */
export const titleBlocksJson = (blocks) => JSON.stringify({ titleBlocks: blocks.map(({ builtin: _b, ...b }) => b) }, null, 2);

/** Paper size in mm: [W, H] for 'A0'..'A4', landscape or portrait. */
export function paperSize(paper, orient = 'landscape') {
  const [a, b] = PAPERS[paper] || PAPERS.A3;
  return orient === 'portrait' ? [b, a] : [a, b];
}

const FRAME = 7.5, GAP = 6, CAP = 6; // mm: frame from the paper edge, between items, the caption under an item

/**
 * Places the items ({w, h} in mm) in rows from the top left, in order, above the title block.
 * -> {W, H, frame: [x, y, w, h], block: [x, y], items: [{x, y}] (top left of each), fits}.
 * shortcut: the whole band beside the title block stays free; place by hand if a sheet needs that space.
 */
export function sheetLayout({ paper, orient }, items, block) {
  const [W, H] = paperSize(paper, orient);
  const fx = FRAME, fw = W - 2 * FRAME, fh = H - 2 * FRAME, x0 = fx + GAP, right = fx + fw - GAP, bottom = fx + fh - block.h - GAP;
  let x = x0, y = fx + GAP, rowH = 0, fits = true;
  const pos = items.map((it) => {
    if (x > x0 && x + it.w > right) { x = x0; y += rowH + GAP; rowH = 0; }
    const p = { x, y };
    if (x + it.w > right + 0.01 || y + it.h + CAP > bottom + 0.01) fits = false;
    x += it.w + GAP; rowH = Math.max(rowH, it.h + CAP);
    return p;
  });
  return { W, H, frame: [fx, fx, fw, fh], block: [fx + fw - block.w, fx + fh - block.h], items: pos, fits };
}

/**
 * The sheet as a one-page vector PDF.
 * sheet {paper, orient, title}; items [{w, h, caption, content (PDF operators in pt, origin bottom left) | jpeg {bytes, width, height}}];
 * block (a title block); values {field: text}; labels {field: label} for cells without their own label.
 */
export function sheetPdf(sheet, items, block, values = {}, labels = {}) {
  const lay = sheetLayout(sheet, items, block);
  const k = 72 / 25.4, Hpt = lay.H * k;
  const P = (x, y) => `${(x * k).toFixed(2)} ${(Hpt - y * k).toFixed(2)}`;
  const rect = (x, y, w, h) => `${P(x, y + h)} ${(w * k).toFixed(2)} ${(h * k).toFixed(2)} re`;
  const text = (x, y, size, s, bold = false) => `BT /${bold ? 'F2' : 'F1'} ${(size * k).toFixed(2)} Tf ${P(x, y)} Td (${pdfStr(s)}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', null, null];
  const xo = [], c = ['1 J 1 j'];
  items.forEach((it, i) => {
    const { x, y } = lay.items[i], name = `/X${i + 1}`, no = objs.length + 1;
    xo.push(`${name} ${no} 0 R`);
    if (it.jpeg) {
      objs.push(jpegObj(it.jpeg));
      c.push(`q ${(it.w * k).toFixed(2)} 0 0 ${(it.h * k).toFixed(2)} ${(x * k).toFixed(2)} ${(Hpt - (y + it.h) * k).toFixed(2)} cm ${name} Do Q`);
    } else {
      const bw = (it.w * k).toFixed(2), bh = (it.h * k).toFixed(2);
      objs.push({ dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 ${bw} ${bh}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Length ${it.content.length} >>`, stream: it.content });
      c.push(`q 1 0 0 1 ${(x * k).toFixed(2)} ${(Hpt - (y + it.h) * k).toFixed(2)} cm ${name} Do Q`);
    }
    c.push(`q 0 0 0 RG ${(0.25 * k).toFixed(3)} w ${rect(x, y, it.w, it.h)} S Q`, '0 0 0 rg', text(x, y + it.h + 4.2, 3, fit(String(it.caption ?? ''), 3, Math.max(it.w, 40), true), true));
  });
  const [fx, fy, fw, fh] = lay.frame, [bx, by] = lay.block;
  c.push(`0 0 0 RG ${(0.5 * k).toFixed(3)} w ${rect(fx, fy, fw, fh)} S`, `${(0.35 * k).toFixed(3)} w ${rect(bx, by, block.w, block.h)} S`, `${(0.25 * k).toFixed(3)} w`);
  for (const cl of block.cells) {
    const x = bx + cl.x, y = by + cl.y, label = cl.label ?? labels[cl.field] ?? cl.field ?? '';
    c.push(`0 0 0 RG ${rect(x, y, cl.w, cl.h)} S`);
    const vs = Math.min(3.5, cl.h * 0.38), value = cl.field ? values[cl.field] : cl.text;
    if (label) c.push('0.333 0.333 0.333 rg', text(x + 1.5, y + Math.min(2.8, cl.h * 0.3), Math.min(2, cl.h * 0.22), fit(String(label), Math.min(2, cl.h * 0.22), cl.w - 3)));
    c.push('0 0 0 rg', text(x + 1.5, y + cl.h - Math.max(1.2, (cl.h - vs) * 0.3), vs, fit(String(value ?? ''), vs, cl.w - 3, true), true));
  }
  const content = c.join('\n');
  objs[4] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(lay.W * k).toFixed(2)} ${Hpt.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xo.length ? ` /XObject << ${xo.join(' ')} >>` : ''} >> /Contents 6 0 R >>`;
  objs[5] = { dict: `<< /Length ${content.length} >>`, stream: content };
  return { bytes: pdfBytes(objs, sheet.title), fits: lay.fits };
}

/** The scales of a sheet's drawings for the title block, e.g. "1:100, 1:500"; '–' with only views. */
export const scalesText = (scales) => [...new Set(scales.filter(Boolean))].sort((a, b) => a - b).map((s) => `1:${s}`).join(', ') || '–';
