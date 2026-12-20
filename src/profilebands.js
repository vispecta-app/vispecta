// Geometry bands under the longitudinal profile (#293): rows along the path, drawn under the stationing of
// the profile drawing (SVG, PDF, DXF) and at the bottom of the profile window. No UI here (testable in Node).
import { heightAt, verticalElements } from './alignment-math.js';

export const BAND_KEYS = ['height', 'design', 'terrain', 'diff', 'grade', 'vcurve', 'curve', 'cant'];

const TRANSITION = /CLOTHOID|CUBIC|HELMERT|BLOSS|SINE|COSINE|VIENNESE/i;

/**
 * The band rows of a path between distances s0 and s1. on: {height, design, terrain, diff, grade, vcurve, curve, cant}
 * (booleans); labels: {design, terrain, diff, grade, curve, cant}; terrainAt(s) -> height of the terrain cut, or null.
 * A row: {key, label, value?(s) -> text|null (at the station ticks), spans?: [{a, b, text}], line?: [[s, v]]}
 * with v from -1 to 1 (curvature: + left turn; cant: 0 to 1; gradient: + convex vertical curve). Rows without data
 * are left out. on.height is not a row: it is the design height under the station texts.
 */
export function profileBands(al, s0, s1, on, { labels = {}, terrainAt = null } = {}) {
  const rows = [];
  const cut = (a, b) => [Math.max(a, s0), Math.min(b, s1)];
  const somewhere = (f) => { for (let i = 0; i <= 20; i++) if (f(s0 + ((s1 - s0) * i) / 20) !== null) return true; return false; };
  const design = (s) => { const z = heightAt(al, s); return z === null || !Number.isFinite(z) ? null : z; };
  const ground = terrainAt || (() => null);
  const hasDesign = somewhere(design), hasTerrain = somewhere(ground);
  if (on.design && hasDesign) rows.push({ key: 'design', label: labels.design || 'Design height', value: (s) => design(s)?.toFixed(2) ?? null });
  if (on.terrain && hasTerrain) rows.push({ key: 'terrain', label: labels.terrain || 'Terrain', value: (s) => ground(s)?.toFixed(2) ?? null });
  // design minus terrain, signed: + the design is above the terrain (fill), - below it (cut)
  if (on.diff && hasDesign && hasTerrain) {
    rows.push({ key: 'diff', label: labels.diff || 'Difference', value: (s) => {
      const z = design(s), g = ground(s);
      if (z === null || g === null) return null;
      const d = Math.round((z - g) * 100) / 100;
      return `${d > 0 ? '+' : d < 0 ? '-' : '±'}${Math.abs(d).toFixed(2)}`;
    } });
  }
  // gradients of the straight parts, the radius of each vertical curve between them; with on.vcurve the vertical
  // curves as arcs on a middle line: up for a convex curve (crest), down for a concave one (sag)
  if (on.grade && al.vertical?.length) {
    const { grades, vpis } = verticalElements(al);
    const spans = [], line = [], arcs = !!on.vcurve;
    for (const g of grades) {
      spans.push({ a: g.s0, b: g.s1, side: arcs ? -1 : 0, text: `${(g.g * 1000).toFixed(2)} ‰` });
      const [a, b] = cut(g.s0, g.s1);
      if (b > a) line.push([a, 0], [b, 0]);
    }
    for (const p of vpis) {
      const side = p.g1 < p.g0 ? 1 : -1;
      if (p.a !== null) {
        spans.push({ a: p.a, b: p.b, side: arcs ? side : 0, text: p.R ? `R ${Math.round(p.R)}` : '' });
        for (let i = 0; i <= 16; i++) {
          const s = p.a + ((p.b - p.a) * i) / 16;
          if (s >= s0 - 1e-9 && s <= s1 + 1e-9) line.push([s, side * 0.8 * Math.sin((Math.PI * i) / 16)]);
        }
      } else if (p.s > s0 && p.s < s1) line.push([p.s, 0], [p.s, side * 0.8], [p.s, 0]); // a kink without a curve
    }
    const inside = clipSpans(spans, s0, s1);
    line.sort((x, y) => x[0] - y[0]);
    if (inside.length) rows.push({ key: 'grade', label: labels.grade || 'Gradient', spans: inside, ...(arcs && line.length ? { line } : {}) });
  }
  // horizontal curvature: straight on the middle line, arcs up (left) or down (right), transitions as ramps
  if (on.curve && al.horizontal?.length) {
    const spans = [], line = [];
    for (const h of al.horizontal) {
      if (!(h.L > 1e-9)) continue;
      const [a, b] = cut(h.s0, h.s0 + h.L);
      if (b - a < 1e-9) continue;
      const side = Math.sign(h.sr0 || h.sr1 || 1), lineSeg = /LINE/i.test(h.type);
      const v0 = lineSeg || !h.r0 ? 0 : side, v1 = lineSeg || !h.r1 ? 0 : side;
      const trans = TRANSITION.test(h.type);
      const f = (s) => (h.L ? (s - h.s0) / h.L : 0);
      line.push([a, trans ? v0 + (v1 - v0) * f(a) : v0], [b, trans ? v0 + (v1 - v0) * f(b) : v0]);
      spans.push({ a, b, side: v0 || v1 ? side : 0, text: lineSeg ? '' : trans ? `L ${h.L.toFixed(1)}` : `R ${Math.round(h.r0 || h.r1)}` });
    }
    if (line.length) rows.push({ key: 'curve', label: labels.curve || 'Curvature', spans, line });
  }
  // cant: the height difference of the rails (mm, the outer rail is the higher one, so no side), as a line
  // scaled to the largest value in range
  if (on.cant && al.cant?.segs?.length) {
    const segs = al.cant.segs.filter((c) => c.L > 1e-9), d = (c, e) => Math.abs(e ? c.cl1 - c.cr1 : c.cl0 - c.cr0) * 1000;
    const spans = [], pts = [];
    for (const c of segs) {
      const [a, b] = cut(c.s0, c.s0 + c.L);
      if (b - a < 1e-9) continue;
      const at = (s) => d(c, 0) + ((d(c, 1) - d(c, 0)) * (s - c.s0)) / c.L;
      pts.push([a, at(a)], [b, at(b)]);
      const flat = Math.abs(d(c, 0) - d(c, 1)) < 0.05;
      spans.push({ a, b, side: d(c, 0) || d(c, 1) ? 1 : 0, text: flat && d(c, 0) >= 0.05 ? `D ${d(c, 0).toFixed(0)}` : '' });
    }
    const max = Math.max(...pts.map((p) => p[1]), 0);
    if (pts.length && max > 0) rows.push({ key: 'cant', label: labels.cant || 'Cant', spans, line: pts.map(([s, v]) => [s, v / max]) });
  }
  return rows;
}

/** Spans cut to [s0, s1], sorted, without the empty ones. */
function clipSpans(spans, s0, s1) {
  return spans.map((x) => ({ ...x, a: Math.max(x.a, s0), b: Math.min(x.b, s1) })).filter((x) => x.b - x.a > 1e-9).sort((p, q) => p.a - q.a);
}

/**
 * Height of the topmost of the given pieces ([[A, B]], A/B = [s, z × exag]) at s, or null. Pieces are put in
 * bins along s first, so many lookups stay fast.
 */
export function topAlong(pieces, exag, s0, s1) {
  const n = 512, w = Math.max(s1 - s0, 1e-6) / n, bins = Array.from({ length: n }, () => []);
  const bin = (s) => Math.min(n - 1, Math.max(0, Math.floor((s - s0) / w)));
  for (const p of pieces) {
    const lo = Math.min(p[0][0], p[1][0]), hi = Math.max(p[0][0], p[1][0]);
    for (let i = bin(lo); i <= bin(hi); i++) bins[i].push(p);
  }
  return (s) => {
    let top = null;
    for (const [A, B] of bins[bin(s)]) {
      const lo = Math.min(A[0], B[0]), hi = Math.max(A[0], B[0]);
      if (s < lo - 1e-6 || s > hi + 1e-6) continue;
      const z = hi - lo < 1e-9 ? Math.max(A[1], B[1]) : A[1] + ((B[1] - A[1]) * (s - A[0])) / (B[0] - A[0]);
      if (top === null || z > top) top = z;
    }
    return top === null ? null : top / exag;
  };
}
