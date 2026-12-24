// Plan production (#373): sheets laid out along an alignment, each the plan of the visible elements in a frame
// turned to follow the line, with stationing, match lines, north arrow and grid ticks. No UI here (testable in Node).
// Sheet coordinates: metres from the middle of the frame, x along the sheet, y to its left (up on paper).
import { pointAt, stationMarks } from './alignment-math.js';
import { PAPERS, clipPolygonX, clipPolylineX } from './drawing.js';
import { outlineLoops, loopArea } from './outline.js';

const MARGIN = 15, TITLE = 30; // mm: as layout() with a row of title block fields (there always is one: the sheet number)
const NICE = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const nice = (m) => NICE.find((x) => x >= m) || NICE[NICE.length - 1];

/** The drawing area of a paper at a scale, in metres: [w, h]. */
export function frameSize(paper = 'A3', scale = 1000) {
  const [W, H] = PAPERS[paper] || PAPERS.A3;
  return [((W - 2 * MARGIN) * scale) / 1000, ((H - 2 * MARGIN - TITLE) * scale) / 1000];
}

/**
 * Sheets along al from distance s0 to s1: [{a, b, c: [x, y], ang, w, h}], each covering a..b along (one after the other, so
 * the match line of one is the start of the next), its frame w × h metres centred on the chord a–b and turned along it (ang,
 * radians from plan x), overlap metres longer than its part. toPlan(x, y) -> [x, y]: the alignment's coordinates to the plan's.
 */
export function planSheets(al, s0, s1, { paper = 'A3', scale = 1000, overlap = 20, toPlan = (x, y) => [x, y] } = {}) {
  const [w, h] = frameSize(paper, scale);
  const len = Math.max(w - Math.max(0, overlap || 0), w / 2);
  const at = (s) => { const p = pointAt(al, s); return toPlan(p.x, p.y); };
  const out = [];
  for (let a = s0; ; a += len) {
    const b = Math.min(a + len, s1);
    let pa = at(a), pb = at(b);
    if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 1e-3) { pa = at(Math.max(0, a - 0.5)); pb = at(a + 0.5); } // no length: the tangent
    out.push({ a, b, c: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2], ang: Math.atan2(pb[1] - pa[1], pb[0] - pa[0]), w, h });
    if (b >= s1 - 1e-6 || out.length >= 500) break;
  }
  return out;
}

/** A sheet moved du along and dv across its own direction and turned rot degrees (#373: nudged one by one). */
export function adjustSheet(sh, { du = 0, dv = 0, rot = 0 } = {}) {
  const c = Math.cos(sh.ang), s = Math.sin(sh.ang);
  return { ...sh, c: [sh.c[0] + du * c - dv * s, sh.c[1] + du * s + dv * c], ang: sh.ang + (rot * Math.PI) / 180 };
}

export const toSheet = (sh, [x, y]) => {
  const c = Math.cos(sh.ang), s = Math.sin(sh.ang), dx = x - sh.c[0], dy = y - sh.c[1];
  return [dx * c + dy * s, -dx * s + dy * c];
};
export const fromSheet = (sh, [u, v]) => {
  const c = Math.cos(sh.ang), s = Math.sin(sh.ang);
  return [sh.c[0] + u * c - v * s, sh.c[1] + u * s + v * c];
};
/** The four corners of a sheet's frame in plan coordinates. */
export const sheetCorners = (sh) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => fromSheet(sh, [(i * sh.w) / 2, (j * sh.h) / 2]));

const swap = (pts) => pts.map(([x, y]) => [y, x]);
const clipPoly = (l, w, h) => swap(clipPolygonX(swap(clipPolygonX(l, -w / 2, w / 2)), -h / 2, h / 2));
const clipLine = (l, w, h) => clipPolylineX(l, -w / 2, w / 2).flatMap((p) => clipPolylineX(swap(p), -h / 2, h / 2).map(swap));
// text angle along a direction, turned so it reads from below or the right
const upright = (deg) => { let d = ((deg % 360) + 540) % 360 - 180; if (d > 90) d -= 180; if (d <= -90) d += 180; return d; };

/**
 * The drawing of one sheet (i of n) as a section for layout() and the writers: the plan in sheet coordinates, clipped to the frame.
 * groups: Map(class -> flat plan triangles [x0, y0, x1, y1, x2, y2, …]); al: the alignment, toPlan as for planSheets;
 * others: plan polylines of other alignments; fmt(s) -> station text at distance s; matchText(n) -> "match line · sheet n";
 * grid(e, n) -> [east text, north text]. Scale for the sizes on paper.
 */
export function sheetSection(sh, i, n, { groups = new Map(), al, toPlan = (x, y) => [x, y], others = [], fmt = (s) => s.toFixed(0), matchText = (k) => `${k}`, grid = (e, nn) => [`E ${e}`, `N ${nn}`], scale = 1000 } = {}) {
  const { w, h } = sh, mm = scale / 1000, local = (p) => toSheet(sh, p);
  const reach = Math.hypot(w, h) / 2;
  // the plan: footprints per class, the biggest first so small elements (rails) stay on top
  const layers = [];
  for (const [cls, tris] of groups) {
    const keep = [];
    for (let k = 0; k + 5 < tris.length; k += 6) {
      const p = [local([tris[k], tris[k + 1]]), local([tris[k + 2], tris[k + 3]]), local([tris[k + 4], tris[k + 5]])];
      if (p.every((q) => q[0] < -w / 2) || p.every((q) => q[0] > w / 2) || p.every((q) => q[1] < -h / 2) || p.every((q) => q[1] > h / 2)) continue;
      keep.push(p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1]);
    }
    const loops = outlineLoops(keep).map((l) => clipPoly(l, w, h)).filter((l) => l.length >= 3);
    if (loops.length) layers.push([cls, { loops, open: [], elements: 0, area: loops.reduce((a, l) => a + Math.abs(loopArea(l)), 0) }]);
  }
  layers.sort((x, y) => y[1].area - x[1].area);
  const marks = [];
  const line = (pts, o) => { for (const p of clipLine(pts, w, h)) if (p.length > 1) marks.push({ line: p, ...o }); };
  const inside = (p, pad = 0) => Math.abs(p[0]) <= w / 2 - pad && Math.abs(p[1]) <= h / 2 - pad;
  // the alignment over the frame, sampled every ~2 mm on paper
  const at = (s) => { const q = pointAt(al, s); return { p: local(toPlan(q.x, q.y)), d: local(toPlan(q.x + q.dx, q.y + q.dy)) }; };
  const lo = Math.max(0, sh.a - reach), hi = Math.min(al.length, sh.b + reach), step = Math.max(0.5, 2 * mm);
  const axis = [];
  for (let s = lo; s < hi; s += step) axis.push(at(s).p);
  axis.push(at(hi).p);
  for (const o of others) line(o.map(local), { color: '#7f8c8d', w: 0.25, dash: 'dashdot', layer: 'OTHER_ALIGNMENTS' });
  line(axis, { color: '#C8372D', w: 0.35, dash: 'dashdot', layer: 'ALIGNMENT_AXIS' });
  // station ticks every ~10 mm on paper, labelled every fifth; on both sides of a jump in the chainage
  const tick = nice(10 * mm);
  for (const { s, station } of stationMarks(al, lo, hi, tick)) {
    const { p, d } = at(s), t = [d[0] - p[0], d[1] - p[1]], L = Math.hypot(...t) || 1, nx = -t[1] / L, ny = t[0] / L;
    if (!inside(p, 3 * mm)) continue;
    const big = Math.abs(station / (5 * tick) - Math.round(station / (5 * tick))) < 1e-6, r = (big ? 2.5 : 1.5) * mm;
    marks.push({ line: [[p[0] - nx * r, p[1] - ny * r], [p[0] + nx * r, p[1] + ny * r]], color: '#C8372D', w: big ? 0.35 : 0.25, layer: 'STATIONING' });
    if (big) marks.push({ text: fmt(s), at: [p[0] + nx * 3.5 * mm, p[1] + ny * 3.5 * mm], size: 2.2, rot: upright((Math.atan2(ny, nx) * 180) / Math.PI), color: '#C8372D', layer: 'STATIONING' });
  }
  // match lines at the joints with the previous and the next sheet, across the line
  for (const [s, k] of [[sh.a, i], [sh.b, i + 2]]) {
    if (k < 1 || k > n) continue;
    const { p, d } = at(s), t = [d[0] - p[0], d[1] - p[1]], L = Math.hypot(...t) || 1, nx = -t[1] / L, ny = t[0] / L, r = 0.35 * h;
    line([[p[0] - nx * r, p[1] - ny * r], [p[0] + nx * r, p[1] + ny * r]], { color: '#1f6feb', w: 0.5, dash: 'dash', layer: 'MATCH_LINES' });
    const q = [p[0] + nx * (r - 2 * mm), p[1] + ny * (r - 2 * mm)];
    if (inside(q)) marks.push({ text: matchText(k), at: q, dx: 0, size: 2.6, bold: true, anchor: 'end', rot: upright((Math.atan2(ny, nx) * 180) / Math.PI), color: '#1f6feb', layer: 'MATCH_LINES' });
  }
  // grid crosses in the plan's coordinates, about every 80 mm on paper, labelled with their east / north
  const gs = nice(80 * mm), cs = sheetCorners(sh);
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  const ex = local([sh.c[0] + 1, sh.c[1]]), ux = [ex[0], ex[1]], uy = [-ex[1], ex[0]], arm = 2 * mm;
  for (let e = Math.ceil(Math.min(...xs) / gs) * gs; e <= Math.max(...xs); e += gs) {
    for (let nn = Math.ceil(Math.min(...ys) / gs) * gs; nn <= Math.max(...ys); nn += gs) {
      const p = local([e, nn]);
      if (!inside(p, 8 * mm)) continue;
      marks.push({ line: [[p[0] - ux[0] * arm, p[1] - ux[1] * arm], [p[0] + ux[0] * arm, p[1] + ux[1] * arm]], color: '#555', w: 0.18, layer: 'GRID' },
        { line: [[p[0] - uy[0] * arm, p[1] - uy[1] * arm], [p[0] + uy[0] * arm, p[1] + uy[1] * arm]], color: '#555', w: 0.18, layer: 'GRID' });
      const [et, nt] = grid(e, nn);
      marks.push({ text: et, at: p, dx: 1, dy: -1, size: 1.6, color: '#555', layer: 'GRID' }, { text: nt, at: p, dx: 1, dy: 1.8, size: 1.6, color: '#555', layer: 'GRID' });
    }
  }
  // north arrow in the top right corner: plan y is north
  const na = [w / 2 - 12 * mm, h / 2 - 22 * mm], nd = [uy[0], uy[1]];
  marks.push({ arrow: na, dir: nd, size: 12, w: 0.6, color: '#000', layer: 'NORTH_ARROW' },
    { text: 'N', at: [na[0] + nd[0] * 15 * mm, na[1] + nd[1] * 15 * mm], size: 3.5, bold: true, anchor: 'middle', dy: 1.2, color: '#000', layer: 'NORTH_ARROW' });
  return { layers: new Map(layers), bounds: { minX: -w / 2, maxX: w / 2, minY: -h / 2, maxY: h / 2 }, marks, clip: true, sheet: sh };
}

/** A sheet section back in plan coordinates (for DXF: the sheets lie where they are), with its frame on layer SHEET_FRAME. */
export function sectionInPlan(sec, scale = 1000) {
  const sh = sec.sheet, P = (p) => fromSheet(sh, p), deg = (sh.ang * 180) / Math.PI;
  const layers = new Map([...sec.layers].map(([k, L]) => [k, { ...L, loops: L.loops.map((l) => l.map(P)), open: L.open.map((l) => l.map(P)) }]));
  const marks = sec.marks.map((mk) => {
    if (mk.line) return { ...mk, line: mk.line.map(P) };
    if (mk.arrow) { const o = P([0, 0]), d = P(mk.dir); return { ...mk, arrow: P(mk.arrow), dir: [d[0] - o[0], d[1] - o[1]] }; }
    // the offset on paper (mm, y down) is along the sheet, so it turns with it
    const k = scale / 1000, at = [mk.at[0] + (mk.dx || 0) * k, mk.at[1] - (mk.dy || 0) * k];
    return { ...mk, at: P(at), dx: 0, dy: 0, rot: (mk.rot || 0) + deg, dxfH: ((mk.size ?? 3) * k) };
  });
  const cs = sheetCorners(sh);
  marks.push({ line: cs, closed: true, layer: 'SHEET_FRAME' });
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  return { layers, marks, bounds: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) } };
}
