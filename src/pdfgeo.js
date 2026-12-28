// PDF drawings in the view: where a page lies on the map. Without UI, testable in Node.
// 1. A geospatial PDF (ISO 32000-2 / OGC "GeoPDF" as GDAL, QGIS and ArcGIS write it): the page's
//    viewport (/VP) has a /Measure /GEO with ground points (/GPTS, lat/lon) at points of its box (/LPTS).
// 2. Otherwise the coordinate labels in the drawing's text (grid ticks, coordinate crosses): numbers
//    that read as eastings and northings, fitted with a similarity (scale, rotation, shift).
// 3. Otherwise the user places it: scale, rotation and centre, or two points with known coordinates.
// Placement is an affine [a, b, c, d, e, f] from PDF user space (points, y up) to map: E = a x + b y + c,
// N = d x + e y + f (as parseWorldFile in raster.js).
import { unzlibSync } from 'fflate';

export const PT = 0.0254 / 72; // a PDF point in metres (on paper)

const latin1 = (u8, a = 0, b = u8.length) => { let s = ''; for (let i = a; i < b; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(b, i + 8192))); return s; };

/** A small PDF object parser: dicts -> objects (keys without '/'), arrays, numbers, names ('/X'), strings ({s}), references ({ref}). */
export function parsePdfValue(text, pos = 0) {
  const ws = /[\s\0]/;
  let i = pos;
  const skip = () => { for (;;) { while (i < text.length && ws.test(text[i])) i++; if (text[i] === '%') { while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++; } else return; } };
  const delim = /[\s\0()<>[\]{}/%]/;
  const word = () => { const s = i; while (i < text.length && !delim.test(text[i])) i++; return text.slice(s, i); };
  const value = () => {
    skip();
    const c = text[i];
    if (c === '<' && text[i + 1] === '<') {
      i += 2; const o = {};
      for (;;) { skip(); if (text[i] === '>' && text[i + 1] === '>') { i += 2; return o; } if (i >= text.length) return o; if (text[i] !== '/') { i++; continue; } i++; const k = word(); o[k] = value(); }
    }
    if (c === '[') {
      i++; const a = [];
      for (;;) { skip(); if (text[i] === ']') { i++; return a; } if (i >= text.length) return a; a.push(value()); }
    }
    if (c === '(') {
      let depth = 0, s = '';
      for (i++; i < text.length; i++) {
        const ch = text[i];
        if (ch === '\\') { s += text[++i]; continue; }
        if (ch === '(') depth++;
        else if (ch === ')' && depth-- === 0) { i++; break; }
        s += ch;
      }
      return { s };
    }
    if (c === '<') { const e = text.indexOf('>', i); if (e < 0) { i = text.length; return null; } const hex = text.slice(i + 1, e).replace(/\s/g, ''); i = e + 1; let s = ''; for (let k = 0; k < hex.length; k += 2) s += String.fromCharCode(parseInt(hex.slice(k, k + 2).padEnd(2, '0'), 16)); return { s }; }
    if (c === '/') { i++; return `/${word()}`; }
    const w = word();
    if (!w) { i++; return null; }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // "n g R": a reference
      const m = /^\s+(\d+)\s+R(?![^\s\0()<>[\]{}/%])/.exec(text.slice(i, i + 24));
      if (/^\d+$/.test(w) && m) { i += m[0].length; return { ref: +w }; }
      return +w;
    }
    return w === 'true' ? true : w === 'false' ? false : null;
  };
  const v = value();
  return pos === 0 ? v : [v, i];
}

/** All objects of a PDF as text (number -> the text between "obj" and "endobj"/"stream"), object streams opened. */
export function pdfObjects(u8) {
  const text = latin1(u8), objs = new Map();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const start = re.lastIndex, end = text.indexOf('endobj', start);
    const body = text.slice(start, end < 0 ? undefined : end);
    const si = body.search(/\bstream\r?\n/);
    const dictText = si >= 0 ? body.slice(0, si) : body;
    objs.set(+m[1], dictText);
    if (si >= 0 && /\/ObjStm\b/.test(dictText)) {
      try {
        const d = parsePdfValue(dictText);
        if (!/Flate/.test(JSON.stringify(d.Filter ?? ''))) continue;
        const s0 = start + si + body.slice(si).match(/^stream\r?\n/)[0].length;
        const len = typeof d.Length === 'number' ? d.Length : text.indexOf('endstream', s0) - s0;
        let raw;
        try { raw = unzlibSync(u8.subarray(s0, s0 + len)); } catch { raw = unzlibSync(u8.subarray(s0, text.indexOf('endstream', s0))); }
        const st = latin1(raw), head = st.slice(0, d.First).trim().split(/\s+/).map(Number);
        for (let k = 0; k + 1 < head.length; k += 2) {
          const a = d.First + head[k + 1], b = k + 3 < head.length ? d.First + head[k + 3] : st.length;
          if (!objs.has(head[k])) objs.set(head[k], st.slice(a, b));
        }
      } catch { /* a damaged object stream: its objects are not found */ }
    }
    if (end > 0) re.lastIndex = end;
  }
  return objs;
}

/**
 * The georeference of the first page of a geospatial PDF, or null: the viewport with the largest box
 * that has a /Measure /GEO. {bbox [x1 y1 x2 y2], gpts [[lat, lon]…], lpts [[u, v]…], epsg, wkt, geographic}.
 */
export function pdfGeoreference(u8) {
  const objs = pdfObjects(u8), cache = new Map();
  const get = (n) => { if (!cache.has(n)) { let v = null; try { v = objs.has(n) ? parsePdfValue(objs.get(n)) : null; } catch { v = null; } cache.set(n, v); } return cache.get(n); };
  const R = (v) => (v && typeof v === 'object' && 'ref' in v ? get(v.ref) : v);
  // the first page: down the page tree from the root /Pages (the one without /Parent)
  let node = null;
  for (const n of objs.keys()) { if (/\/Type\s*\/Pages\b/.test(objs.get(n))) { const v = get(n); if (v && !v.Parent) { node = v; break; } } }
  for (let guard = 0; node && node.Type === '/Pages' && guard < 64; guard++) node = R(R(node.Kids)?.[0]);
  if (!node) return null;
  const nums = (a) => (R(a) || []).map(R).map(Number);
  let best = null;
  for (const vp of (R(node.VP) || []).map(R)) {
    const ms = R(vp?.Measure);
    if (!ms || ms.Subtype !== '/GEO') continue;
    const bbox = nums(vp.BBox), g = nums(ms.GPTS);
    const l = ms.LPTS ? nums(ms.LPTS) : [0, 0, 0, 1, 1, 1, 1, 0];
    if (bbox.length !== 4 || g.length < 6 || l.length < g.length) continue;
    const area = Math.abs((bbox[2] - bbox[0]) * (bbox[3] - bbox[1]));
    if (best && best.area >= area) continue;
    const gcs = R(ms.GCS) || {};
    const wkt = R(gcs.WKT)?.s || null;
    let epsg = Number(R(gcs.EPSG)) || null;
    if (!epsg && wkt) { const a = /AUTHORITY\["EPSG",\s*"?(\d+)"?\]\s*\]\s*$/i.exec(wkt.trim()) || /ID\["EPSG",\s*(\d+)\]\s*\]\s*$/i.exec(wkt.trim()); epsg = a ? +a[1] : null; }
    const pairs = (a) => Array.from({ length: Math.floor(a.length / 2) }, (_, k) => [a[2 * k], a[2 * k + 1]]);
    best = { area, bbox, gpts: pairs(g), lpts: pairs(l).slice(0, g.length / 2), epsg, wkt, geographic: gcs.Type === '/GEOGCS' || (!!wkt && /^\s*GEOG/i.test(wkt)) };
  }
  if (!best) return null;
  delete best.area;
  return best;
}

/** The PDF points of a georeference's ground points: its box at the unit-square points LPTS. */
export function geoPdfPoints({ bbox, lpts }) {
  const [x1, y1, x2, y2] = bbox;
  return lpts.map(([u, v]) => [x1 + u * (x2 - x1), y1 + v * (y2 - y1)]);
}

// least squares: the solution of the normal equations for rows [coefficients…, value]
function lsq(rows, n) {
  const A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (const r of rows) for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; A[i][n] += r[i] * r[n]; }
  const D = A.map((r, i) => Math.abs(r[i]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (!(Math.abs(A[p][c]) > 1e-9 * Math.max(...D))) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j <= n; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map((r, i) => r[n] / A[i][i]);
}

/** The affine from PDF points to map points (three or more pairs), null when they are on a line. */
export function affineFrom(src, dst) {
  if (src.length < 3) return null;
  // centred, so the normal equations stay well conditioned with map coordinates in the millions
  const cx = src.reduce((s, p) => s + p[0], 0) / src.length, cy = src.reduce((s, p) => s + p[1], 0) / src.length;
  const ex = lsq(src.map(([x, y], i) => [x - cx, y - cy, 1, dst[i][0]]), 3), ny = lsq(src.map(([x, y], i) => [x - cx, y - cy, 1, dst[i][1]]), 3);
  if (!ex || !ny) return null;
  return [ex[0], ex[1], ex[2] - ex[0] * cx - ex[1] * cy, ny[0], ny[1], ny[2] - ny[0] * cx - ny[1] * cy];
}

/** The similarity (no mirror) that takes PDF points p1, p2 to map points m1, m2. */
export function affineFrom2(p1, p2, m1, m2) {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], d2 = dx * dx + dy * dy;
  if (!(d2 > 0)) return null;
  const de = m2[0] - m1[0], dn = m2[1] - m1[1];
  const p = (de * dx + dn * dy) / d2, q = (dn * dx - de * dy) / d2; // s cos, s sin
  return [p, -q, m1[0] - p * p1[0] + q * p1[1], q, p, m1[1] - q * p1[0] - p * p1[1]];
}

/** Scale (metres per PDF point), rotation (radians, counter-clockwise) and the map point of PDF point c. */
export function similarityParts(aff, c) {
  const [a, b, , d, e] = aff;
  return { s: Math.sqrt(Math.abs(a * e - b * d)), rot: Math.atan2(d - b, a + e), at: applyAffine(aff, c) };
}
/** The similarity with scale s, rotation rot that takes PDF point c to map point m. */
export function affineOf(s, rot, c, m) {
  const p = s * Math.cos(rot), q = s * Math.sin(rot);
  return [p, -q, m[0] - p * c[0] + q * c[1], q, p, m[1] - q * c[0] - p * c[1]];
}
export const applyAffine = (A, [x, y]) => [A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]];

// a coordinate in a label: an axis letter (E/Ø/Y east, N/X north; X/Y only with the size check) and a number with thousands spaces or dots
const COORD = /(?:^|[^\p{L}\d])(E|Ø|O|N|X|Y|Easting|Northing)?\s*[=:]?\s*([+-]?\d{1,3}(?:[ .\u00a0\u2009]\d{3})+(?:[.,]\d+)?|[+-]?\d{4,8}(?:[.,]\d+)?)(?!\d)\s*(?:m\b)?/giu;
const isN = (v) => v >= 1e6 && v < 1e7, isE = (v) => v >= 1e5 && v < 1e6;

/** The coordinates a text item names: [{axis 'E'|'N', v}]; plain numbers by size (UTM-like: E 6 digits, N 7). */
export function labelCoords(str) {
  const out = [];
  for (const m of String(str).matchAll(COORD)) {
    const ax = (m[1] || '').toUpperCase();
    // "6 175 400", "6.175.400,5" thousands separators; "512300.25", "512300,25" decimals
    // "512.300" is a thousands dot (the pattern above), not 512.3
    const [, int, dec = ''] = /^[+-]?\d{1,3}(?:[ .\u00a0\u2009]\d{3})+$/.test(m[2]) ? [, m[2]] : /^([+-]?\d+)([.,]\d+)?$/.exec(m[2]) || /^([+-]?[\d .\u00a0\u2009]*?\d)([.,]\d{1,2}|[.,]\d{4,})?$/.exec(m[2]) || [, m[2]];
    const v = +(int.replace(/[ .\u00a0\u2009]/g, '') + dec.replace(',', '.'));
    if (!Number.isFinite(v)) continue;
    let axis = null;
    if (ax === 'E' || ax === 'Ø' || ax === 'O' || ax === 'EASTING') axis = 'E';
    else if (ax === 'N' || ax === 'NORTHING') axis = 'N';
    else if (isN(v)) axis = 'N';
    else if (isE(v)) axis = 'E';
    if (axis && Math.abs(v) >= 1000) out.push({ axis, v });
  }
  return out;
}

/**
 * The placement from coordinate labels: items [{str, x, y}] (x, y the label's centre, PDF points).
 * A similarity fitted to the eastings and northings, labels that do not fit dropped (more than tol PDF
 * points off). Null without two eastings and two northings at different places, or at no sensible scale.
 * shortcut: labels sit next to their tick or cross, so the fit is off by about the label's offset (a few mm
 * on paper); snap to the drawn ticks if that is not good enough.
 */
export function labelGeoreference(items, tol = 12) {
  let eqs = [];
  for (const it of items) for (const c of labelCoords(it.str)) eqs.push({ ...c, x: it.x, y: it.y });
  // numbers far from the others on their axis (a drawing number, a date) are not coordinates of this sheet
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
  for (const axis of ['E', 'N']) { const m = med(eqs.filter((q) => q.axis === axis).map((q) => q.v)); eqs = eqs.filter((q) => q.axis !== axis || Math.abs(q.v - m) < 5e4); }
  const spread = (axis, k) => { const v = eqs.filter((q) => q.axis === axis).map((q) => q[k]); return v.length ? Math.max(...v) - Math.min(...v) : 0; };
  for (let round = 0; round < 64; round++) {
    const nE = eqs.filter((q) => q.axis === 'E'), nN = eqs.filter((q) => q.axis === 'N');
    if (nE.length < 2 || nN.length < 2 || new Set(nE.map((q) => q.v)).size < 2 || new Set(nN.map((q) => q.v)).size < 2) return null;
    // E = p x − q y + tx, N = q x + p y + ty, centred
    const cx = eqs.reduce((s, q) => s + q.x, 0) / eqs.length, cy = eqs.reduce((s, q) => s + q.y, 0) / eqs.length;
    const e0 = nE.reduce((s, q) => s + q.v, 0) / nE.length, n0 = nN.reduce((s, q) => s + q.v, 0) / nN.length;
    let sol = lsq(eqs.map((q) => (q.axis === 'E' ? [q.x - cx, -(q.y - cy), 1, 0, q.v - e0] : [q.y - cy, q.x - cx, 0, 1, q.v - n0])), 4);
    if (!sol) { // labels only along one edge each: the rotation cannot be told, so north is up
      const s3 = lsq(eqs.map((q) => (q.axis === 'E' ? [q.x - cx, 1, 0, q.v - e0] : [q.y - cy, 0, 1, q.v - n0])), 3);
      sol = s3 && [s3[0], 0, s3[1], s3[2]];
    }
    if (!sol) return null;
    const [p, q, tx, ty] = sol, s = Math.hypot(p, q);
    const sane = s > 1e-4 && s < 50; // 1:30 … 1:180 000
    const aff = [p, -q, tx + e0 - p * cx + q * cy, q, p, ty + n0 - q * cx - p * cy];
    const res = eqs.map((r) => Math.abs(applyAffine(aff, [r.x, r.y])[r.axis === 'E' ? 0 : 1] - r.v) / s);
    const worst = res.indexOf(Math.max(...res));
    if (sane && res[worst] <= tol) {
      if (spread('E', 'v') <= 0 || spread('N', 'v') <= 0) return null;
      return { aff, n: eqs.length, rms: Math.sqrt(res.reduce((t, r) => t + r * r, 0) / res.length) * s };
    }
    eqs = eqs.filter((_, i) => i !== worst);
  }
  return null;
}
