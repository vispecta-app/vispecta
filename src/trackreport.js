// Geometry report (#137, was the track report), for track and road: the elements of an alignment – horizontal (lines, arcs, transition curves),
// vertical (gradients and roundings) and cant – and a list of stations every few metres with
// coordinates, height, radius, gradient and cant. As CSV, Excel (.xlsx) and PDF.
import { heightAt, pointAt, stationAt } from './alignment.js';
import { jpegObj, pdfBytes, pdfStr } from './drawing.js';
import { logoSize, reportLogo } from './logo.js';
import { writeXlsx } from './xlsx.js';
import { csvField } from './csv.js';
import { ABBR } from './format.js';

// ------------------------------------------------------------------ along the alignment
/** Radius (m, positive) of the horizontal alignment at distance s: from its segments, or estimated from the line. */
export function radiusAt(al, s) {
  const H = al.horizontal;
  if (H?.length) {
    const seg = segAt(H, s);
    if (!seg) return Infinity;
    if (seg.type === 'CIRCULARARC') return seg.r0 || Infinity;
    if (seg.type === 'LINE') return Infinity;
    // transition: the radius changes along it (curvature linear)
    const k0 = seg.r0 ? 1 / seg.r0 : 0, k1 = seg.r1 ? 1 / seg.r1 : 0;
    const k = k0 + ((k1 - k0) * (s - seg.s0)) / (seg.L || 1);
    return k > 1e-9 ? 1 / k : Infinity;
  }
  return Math.abs(estimatedRadius(al, s));
}

// A line without design parameters: the circle through points 10 m before and after, + when it turns left (#191).
function estimatedRadius(al, s) {
  const a = pointAt(al, s - 10), b = pointAt(al, s), c = pointAt(al, s + 10);
  const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
  const area2 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return Math.abs(area2) < 1e-6 ? Infinity : (ab * bc * ca) / (2 * area2);
}

function segAt(list, s) {
  let seg = null;
  for (const x of list) if (s >= x.s0 - 1e-9) seg = x;
  return seg && s <= seg.s0 + seg.L + 1e-9 ? seg : null;
}

/** Heights (m) of the left and right rail above the alignment's profile at s, and the rail head distance. */
export function cantAt(al, s, manual = null) {
  const c = al.cant;
  if (c?.segs?.length) {
    const g = segAt(c.segs, s) || (s < c.segs[0].s0 ? c.segs[0] : c.segs[c.segs.length - 1]);
    const f = g.L ? Math.min(1, Math.max(0, (s - g.s0) / g.L)) : 0;
    return { left: g.cl0 + (g.cl1 - g.cl0) * f, right: g.cr0 + (g.cr1 - g.cr0) * f, railHead: c.railHead || 1.5 };
  }
  if (manual) return { left: manual.left || 0, right: manual.right || 0, railHead: 1.5 };
  return { left: 0, right: 0, railHead: 1.5 };
}

const r = (x, d) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

/** Gradient (‰) of the vertical profile at s, or null without one. */
export function gradientAt(al, s) {
  const V = al.vertical || [];
  let seg = null;
  for (const v of V) if (s >= v.s0 - 1e-9) seg = v;
  if (!seg) return null;
  const f = seg.L ? Math.min(1, Math.max(0, (s - seg.s0) / seg.L)) : 0;
  return (seg.g0 + (seg.g1 - seg.g0) * f) * 1000;
}

/** Signed radius (m, + left as IFC; Infinity: straight) at s. */
export function signedRadiusAt(al, s) {
  if (!al.horizontal?.length) return estimatedRadius(al, s);
  const R = radiusAt(al, s);
  if (!Number.isFinite(R)) return Infinity;
  let seg = null;
  for (const x of al.horizontal || []) if (s >= x.s0 - 1e-9) seg = x;
  const sign = seg ? Math.sign(seg.sr0 || seg.sr1 || 1) : 1;
  return sign * R;
}

/** The station list of the track report stops after this many rows (#152). */
export const MAX_STATIONS = 20000;

/**
 * The tables of the report. ctx: {t, fmt (station -> text), toMap (IFC {x,y,z} -> {x,y,z}) | null, step,
 * num (number -> text, optional)}
 * Returns [{key, name, header, rows, numeric: [bool]}]; a station list cut at MAX_STATIONS rows also has
 * cut: {rows, to} and note (the text that says so).
 */
export function trackTables(al, ctx) {
  const { t, fmt } = ctx;
  const st = (s) => fmt(stationAt(al, s));
  const out = [];
  const typeName = (kind, type) => { const k = `trk.${kind}.${type}`, v = t(k); return v === k ? String(type || '').toLowerCase() : v; };
  const side = (v) => (v > 0 ? t('trk.left') : v < 0 ? t('trk.right') : '');
  // horizontal
  if (al.horizontal?.length) {
    out.push({
      key: 'horizontal', name: t('trk.horizontal'),
      header: ['#', t('trk.type'), t('trk.from'), t('trk.to'), `${t('trk.length')} (m)`, `R ${t('trk.start')} (m)`, `R ${t('trk.end')} (m)`, t('trk.turn'), 'A (m)'],
      rows: al.horizontal.filter((h) => h.L > 1e-9).map((h, i) => {
        const clothoid = /CLOTHOID/i.test(h.type) && ((!h.r0) !== (!h.r1)) ? Math.sqrt((h.r0 || h.r1) * h.L) : null;
        // a transition is given by its length (and A), not by the radii at its ends
        const arc = !/LINE/i.test(h.type) && !/CLOTHOID|CUBIC|HELMERT|BLOSS|SINE|COSINE|VIENNESE/i.test(h.type);
        return [i + 1, typeName('h', h.type), st(h.s0), st(h.s0 + h.L), r(h.L, 3), arc && h.r0 ? r(h.r0, 3) : null, arc && h.r1 ? r(h.r1, 3) : null, side(h.sr0 || h.sr1 || 0), clothoid ? r(clothoid, 3) : null];
      }),
    });
  }
  // vertical
  if (al.vertical?.length) {
    out.push({
      key: 'vertical', name: t('trk.vertical'),
      header: ['#', t('trk.type'), t('trk.from'), t('trk.to'), `${t('trk.length')} (m)`, `${t('trk.height')} ${t('trk.start')} (m)`, `${t('trk.height')} ${t('trk.end')} (m)`, `i ${t('trk.start')} (‰)`, `i ${t('trk.end')} (‰)`, 'Rv (m)'],
      rows: al.vertical.filter((v) => v.L > 1e-9).map((v, i) => [i + 1, typeName('v', v.type), st(v.s0), st(v.s0 + v.L), r(v.L, 3), r(heightAt(al, v.s0), 3), r(heightAt(al, v.s0 + v.L), 3), r(v.g0 * 1000, 3), r(v.g1 * 1000, 3), v.R ? r(v.R, 1) : null]),
    });
  }
  // cant
  if (al.cant?.segs?.length) {
    out.push({
      key: 'cant', name: t('trk.cant'),
      header: ['#', t('trk.from'), t('trk.to'), `${t('trk.length')} (m)`, `${ABBR.cant} ${t('trk.start')} (mm)`, `${ABBR.cant} ${t('trk.end')} (mm)`, t('trk.highRail')],
      rows: al.cant.segs.filter((c) => c.L > 1e-9).map((c, i) => {
        const d0 = (c.cl0 - c.cr0) * 1000, d1 = (c.cl1 - c.cr1) * 1000;
        return [i + 1, st(c.s0), st(c.s0 + c.L), r(c.L, 3), r(Math.abs(d0), 1), r(Math.abs(d1), 1), side(Math.abs(d0) > Math.abs(d1) ? d0 : d1)];
      }),
    });
  }
  // limits (all optional): a "Check" column on the element tables, empty where an element is within them
  const L = ctx.limits || {};
  const has = (k) => Number.isFinite(L[k]) && L[k] > 0;
  if (['rMin', 'lTransMin', 'gMax', 'rvMin', 'dMax'].some(has)) {
    const fails = {
      horizontal: (row) => [
        has('rMin') && [row[5], row[6]].some((x) => x !== null && x < L.rMin) ? `R < ${L.rMin}` : '',
        has('lTransMin') && /CLOTHOID|CUBIC|HELMERT|BLOSS|SINE|VIENNESE/i.test(String(row.type)) && row[4] < L.lTransMin ? `L < ${L.lTransMin}` : '',
      ],
      vertical: (row) => [
        has('gMax') && [row[7], row[8]].some((x) => Math.abs(x) > L.gMax) ? `|i| > ${L.gMax}` : '',
        has('rvMin') && row[9] !== null && row[9] < L.rvMin ? `Rv < ${L.rvMin}` : '',
      ],
      cant: (row) => [has('dMax') && Math.max(row[4], row[5]) > L.dMax ? `${ABBR.cant} > ${L.dMax}` : ''],
    };
    for (const tb of out) {
      if (!fails[tb.key]) continue;
      tb.header = [...tb.header, t('trk.check')];
      const src = tb.key === 'horizontal' ? (al.horizontal || []).filter((h) => h.L > 1e-9) : [];
      tb.rows = tb.rows.map((row, i) => { row.type = src[i]?.type; return [...row, fails[tb.key](row).filter(Boolean).join(', ') || null]; });
      tb.failures = tb.rows.filter((row) => row.at(-1)).length;
    }
  }
  // stations every step metres (and the end), at most MAX_STATIONS of them
  const step = Math.max(1, ctx.step || 10);
  const rows = [];
  const ss = [];
  for (let s = 0; s < al.length - 1e-6; s += step) ss.push(s);
  ss.push(al.length);
  const kept = ss.slice(0, MAX_STATIONS);
  // a road (or a track without cant) gets no cant column
  const hasCant = !!al.cant?.segs?.length;
  for (const s of kept) {
    const p = pointAt(al, s), z = heightAt(al, s);
    const m = ctx.toMap ? ctx.toMap({ x: p.x, y: p.y, z: z ?? 0 }) : { x: p.x, y: p.y };
    const R = signedRadiusAt(al, s), g = gradientAt(al, s);
    const c = hasCant ? cantAt(al, s) : null;
    const extra = ctx.toMap && ctx.extra ? ctx.extra(m.x, m.y).flatMap((x) => [r(x.e, 3), r(x.n, 3)]) : [];
    rows.push([st(s), r(m.x, 3), r(m.y, 3), z === null ? null : r(z, 3), Number.isFinite(R) ? r(Math.abs(R), 1) : null, Number.isFinite(R) ? side(R) : '', g === null ? null : r(g, 2), ...(hasCant ? [r(Math.abs(c.left - c.right) * 1000, 1)] : []), ...extra]);
  }
  // the extra display systems (#229) as the last columns, so the others keep their place
  const extraHead = (ctx.toMap && ctx.extraCodes || []).flatMap((code) => [`E (m) ${code}`, `N (m) ${code}`]);
  const stations = { key: 'stations', name: t('trk.stations'), header: [t('aln.station'), ctx.toMap ? 'E (m)' : 'X (m)', ctx.toMap ? 'N (m)' : 'Y (m)', `${t('trk.height')} (m)`, 'R (m)', t('trk.turn'), 'i (‰)', ...(hasCant ? ['D (mm)'] : []), ...extraHead], rows };
  // a cut list must not look complete (#152): the report and every export say where it ends
  if (ss.length > kept.length) {
    const to = st(kept[kept.length - 1]);
    stations.cut = { rows: kept.length, to };
    stations.note = t('trk.cut', { n: (ctx.num || String)(kept.length), to });
  }
  out.push(stations);
  return out;
}

/** CSV: one section per table, ';' between fields, the decimal sign of the language. */
export function tablesToCsv(tables, { dec = '.', title = '' } = {}) {
  const q = (v) => csvField(v, dec);
  const L = [];
  if (title) L.push(q(title), '');
  for (const tb of tables) {
    L.push(q(tb.name), ...(tb.note ? [q(tb.note)] : []), tb.header.map(q).join(';'), ...tb.rows.map((row) => row.map(q).join(';')), '');
  }
  return `﻿${L.join('\r\n')}`; // BOM: Excel reads UTF-8 (æ, ø, å, ‰)
}

export function tablesToXlsx(tables, { title = '' } = {}) {
  // a note (a cut list, #152) at the end of the header row: in sight at the top of the sheet
  return writeXlsx(tables.map((tb) => ({ name: tb.name, rows: [tb.note ? [...tb.header, tb.note] : tb.header, ...tb.rows] })), { title });
}

/** PDF: A4 landscape, one table after the other, the header row repeated on every page. */
export function tablesToPdf(tables, { title = '', subtitle = '', dec = '.' } = {}) {
  const k = 72 / 25.4, W = 297, H = 210, m = 12, fs = 7.5, rowH = 4.2;
  const pages = [];
  let cur = null, y = 0;
  const fmtCell = (v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', dec) : String(v));
  // width of a text in mm (Helvetica, approximately: 0.5 em per character, 0.55 for digits)
  const tw = (s, size = fs) => String(s).length * size * 0.36 * 0.55 * 1.05;
  const newPage = () => { cur = []; pages.push(cur); y = m + 14; };
  const text = (x, yy, s, bold = false, size = fs, right = false) => {
    const xx = right ? x - tw(s, size) : x;
    cur.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${(xx * k).toFixed(2)} ${((H - yy) * k).toFixed(2)} Td (${pdfStr(s)}) Tj ET`);
  };
  const line = (x0, y0, x1, y1, w = 0.2) => cur.push(`${(w * k).toFixed(2)} w ${(x0 * k).toFixed(2)} ${((H - y0) * k).toFixed(2)} m ${(x1 * k).toFixed(2)} ${((H - y1) * k).toFixed(2)} l S`);
  newPage();
  for (const tb of tables) {
    const cells = tb.rows.map((row) => row.map(fmtCell));
    const widths = tb.header.map((hd, ci) => Math.min(70, Math.max(tw(hd) + 3, ...cells.slice(0, 500).map((c) => tw(c[ci]) + 3))));
    const total = widths.reduce((a, b) => a + b, 0), sc = total > W - 2 * m ? (W - 2 * m) / total : 1;
    const X = []; let x = m;
    for (const w of widths) { X.push(x); x += w * sc; }
    const numeric = tb.header.map((_, ci) => tb.rows.some((row) => typeof row[ci] === 'number'));
    const head = () => {
      text(m, y, tb.name, true, 10); y += 6;
      if (tb.note) { text(m, y, tb.note, true, fs); y += rowH + 0.6; } // a cut list (#152), on every page of the table
      tb.header.forEach((hd, ci) => text(numeric[ci] ? X[ci] + widths[ci] * sc - 1.5 : X[ci], y, hd, true, fs, numeric[ci]));
      line(m, y + 1.2, m + total * sc, y + 1.2, 0.3); y += rowH + 0.6;
    };
    if (y > H - m - 30) newPage();
    head();
    for (const c of cells) {
      if (y > H - m - 6) { newPage(); head(); }
      c.forEach((v, ci) => text(numeric[ci] ? X[ci] + widths[ci] * sc - 1.5 : X[ci], y, v, false, fs, numeric[ci]));
      y += rowH;
    }
    y += 6;
  }
  // header and footer of every page
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  // the report logo (#339) at the top right, above the header line; one image object for all pages
  const logo = reportLogo();
  const logoNo = logo ? objs.push(jpegObj(logo.jpeg)) : 0;
  const [lw, lh] = logo ? logoSize(logo, 45, 10) : [0, 0];
  pages.forEach((pg, i) => {
    cur = pg;
    if (logo) cur.push(`q ${(lw * k).toFixed(2)} 0 0 ${(lh * k).toFixed(2)} ${((W - m - lw) * k).toFixed(2)} ${((H - m - 8) * k).toFixed(2)} cm /Im2 Do Q`);
    text(m, m + 2, title, true, 12);
    if (subtitle) text(m, m + 7.5, subtitle, false, 8);
    line(m, m + 9.5, W - m, m + 9.5, 0.4);
    text(W - m, H - m + 6, `${i + 1} / ${pages.length}`, false, 7, true);
    text(m, H - m + 6, 'Vispecta', false, 7);
    const content = ['0 0 0 RG 0 0 0 rg 1 J 1 j', ...pg].join('\n');
    const no = objs.length + 1;
    kids.push(`${no} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(W * k).toFixed(2)} ${(H * k).toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${logo ? ` /XObject << /Im2 ${logoNo} 0 R >>` : ''} >> /Contents ${no + 1} 0 R >>`);
    objs.push({ dict: `<< /Length ${content.length} >>`, stream: content });
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  return pdfBytes(objs, title);
}
