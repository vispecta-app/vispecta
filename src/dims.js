// Dimensions and element labels added by hand to a drawing (#336). Placed in the section window,
// snapped to the cut lines, kept per section (see app/drawing.js) and drawn as marks (drawing.js), so
// the window, PDF, SVG and DXF all show them; DXF writes them as DIMENSION entities where it can.
//
// item: {kind, pts: [[x, y], …] in drawing metres, guid, tpl (labels)}
//   aligned / horizontal / vertical: two points and where the dimension line goes
//   chain: two or more points, measured along x, the line over the highest
//   angle: vertex and a point on each arm; radius: three points on the arc
//   level, coord: one point; label: the point on the element and where the text goes
export const DIM_KINDS = ['aligned', 'horizontal', 'vertical', 'chain', 'angle', 'radius', 'level', 'coord', 'label'];
/** Clicks a kind takes (chain: until Enter or a click on its last point). */
export const DIM_CLICKS = { aligned: 3, horizontal: 3, vertical: 3, chain: Infinity, angle: 3, radius: 3, level: 1, coord: 1, label: 2 };
export const DIM_COLOR = '#1d3557';
const LABEL_COLOR = '#222222';
export const DIM_TEXT = 2.5; // mm on paper (times the annotation's text scale)
// the template of a new label: the first attribute or property with a value wins
export const LABEL_TEMPLATE = '{Tag|Name}';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b, f = 1) => [a[0] + b[0] * f, a[1] + b[1] * f];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const unit = (v) => { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L, v[1] / L]; };
/** Text angle along u, turned so the text never reads upside down (degrees). */
const readable = (u) => { let a = (Math.atan2(u[1], u[0]) * 180) / Math.PI; if (a > 90.001) a -= 180; else if (a <= -90) a += 180; return a; };
const upOf = (deg) => [-Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];

/** Centre of the circle through three points, or null when they lie on a line. */
export function circleThrough(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const s = Math.max(Math.hypot(...sub(b, a)), Math.hypot(...sub(c, b)), 1e-9);
  if (Math.abs(d) < 1e-9 * s * s) return null;
  const A = dot(a, a), B = dot(b, b), C = dot(c, c);
  return [(A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / d, (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d];
}

/** Text of a label from a template: {A|B} is replaced by the first of A, B with a value (get(key) -> value). */
export function fillTemplate(tpl, get) {
  return String(tpl || '').replace(/\{([^}]*)\}/g, (_, keys) => {
    for (const k of keys.split('|')) { const v = get(k.trim()); if (v !== undefined && v !== null && v !== '') return String(v); }
    return '';
  }).trim();
}

/**
 * Marks of the items (see drawing.js), coordinates in drawing metres, sizes in paper mm; k is metres per
 * paper mm (on screen: per 4.5 px), F the number formats (annotFormat), dec the decimal sign, zero the
 * drawing's [offset, height] origin.
 * Marks of one DXF dimension share dimId; the first carries dxf: the DIMENSION entity's points.
 */
export function dimMarks(items, { k, F, dec = '.', ts = 1, zero = [0, 0] }) {
  const out = [];
  let gid = 0;
  const L = 'DIMENSIONS';
  const line = (pts, o = {}) => out.push({ line: pts, color: o.color || DIM_COLOR, w: o.w ?? 0.18, dash: 'solid', layer: o.layer || L, closed: o.closed, fill: o.fill, dimId: o.free ? undefined : gid });
  const text = (s, at, o = {}) => { const size = (o.size ?? DIM_TEXT) * ts; out.push({ text: s, at, size, rot: o.rot || 0, anchor: o.anchor || 'middle', color: o.color || DIM_COLOR, layer: o.layer || L, dxfH: size * k, live: true, dimId: o.free ? undefined : gid }); };
  const tick = (p, u) => { const d = unit(add(u, [-u[1], u[0]])); line([add(p, d, -1.1 * k), add(p, d, 1.1 * k)], { w: 0.3 }); };
  const start = (dxf) => { gid++; out.push({ dimId: gid, dxf, layer: L }); };
  const deg = (r) => `${((Math.abs(r) * 180) / Math.PI).toFixed(1).replace('.', dec)}°`;
  // a dimension between A and B measured along u, its line through P
  const linear = (A, B, u, P, type) => {
    const n = [-u[1], u[0]], oa = dot(sub(P, A), n), ob = dot(sub(P, B), n);
    const A2 = add(A, n, oa), B2 = add(B, n, ob), mid = add(A2, sub(B2, A2), 0.5);
    const rot = readable(u);
    start({ type, rot: type === 'vertical' ? 90 : 0, def: B2, p1: A, p2: B, mid });
    for (const [Q, o] of [[A, oa], [B, ob]]) { const s = Math.sign(o) || 1; line([add(Q, n, s * Math.min(k, Math.abs(o))), add(Q, n, o + s * 1.5 * k)], { color: '#9aa0a6', w: 0.1 }); }
    line([A2, B2]);
    tick(A2, u); tick(B2, u);
    text(F.dist(Math.abs(dot(sub(B, A), u))), add(mid, upOf(rot), 0.9 * k), { rot });
  };
  for (const it of items) {
    const P = it.pts;
    if (!P?.length) continue;
    if ((it.kind === 'aligned' || it.kind === 'horizontal' || it.kind === 'vertical') && P.length >= 3) {
      const u = it.kind === 'horizontal' ? [1, 0] : it.kind === 'vertical' ? [0, 1] : unit(sub(P[1], P[0]));
      linear(P[0], P[1], u, P[2], it.kind);
    } else if (it.kind === 'chain' && P.length >= 2) {
      const y = Math.max(...P.map((q) => q[1])) + 8 * k * ts;
      for (let i = 1; i < P.length; i++) linear(P[i - 1], P[i], [1, 0], [P[i][0], y], 'horizontal');
    } else if (it.kind === 'angle' && P.length >= 3) {
      const [V, A, B] = P, r = 10 * k * ts, a1 = Math.atan2(A[1] - V[1], A[0] - V[0]);
      let d = Math.atan2(B[1] - V[1], B[0] - V[0]) - a1;
      if (d > Math.PI) d -= 2 * Math.PI; else if (d <= -Math.PI) d += 2 * Math.PI;
      const at = (a, R) => [V[0] + R * Math.cos(a), V[1] + R * Math.sin(a)];
      start({ type: 'angle', def: at(a1 + d / 2, r), p1: A, p2: B, vertex: V, mid: at(a1 + d / 2, r + 2.5 * k * ts) });
      line(Array.from({ length: 25 }, (_, i) => at(a1 + (d * i) / 24, r)));
      for (const a of [a1, a1 + d]) line([V, at(a, r + 1.5 * k)], { color: '#9aa0a6', w: 0.1 });
      text(deg(d), at(a1 + d / 2, r + 2.5 * k * ts), {});
    } else if (it.kind === 'radius' && P.length >= 3) {
      const C = circleThrough(P[0], P[1], P[2]);
      if (!C) continue;
      const R = Math.hypot(...sub(P[1], C)), v = unit(sub(C, P[1])), S = add(P[1], v, Math.min(R, 15 * k * ts));
      const rot = readable(v);
      start({ type: 'radius', def: C, p1: P[1], mid: add(S, upOf(rot), 0.9 * k) });
      line([S, P[1]]);
      out.push({ arrow: P[1], tip: true, dir: sub(P[1], S), size: 2.5, color: DIM_COLOR, layer: L, live: true, dimId: gid });
      text(`R ${F.dist(R)}`, add(add(S, sub(P[1], S), 0.5), upOf(rot), 0.9 * k), { rot });
    } else if (it.kind === 'level') {
      const [Q] = P, s = 1.5 * k * ts, hh = 2.6 * k * ts;
      start({ type: 'level', def: zero, p1: Q, p2: [Q[0] + 14 * k * ts, Q[1] + hh], mid: [Q[0] + 2 * k * ts, Q[1] + hh + 0.7 * k] });
      line([Q, [Q[0] - s, Q[1] + hh], [Q[0] + s, Q[1] + hh]], { closed: true, fill: DIM_COLOR });
      line([[Q[0] - s, Q[1] + hh], [Q[0] + 14 * k * ts, Q[1] + hh]]);
      text(F.height(Q[1]), [Q[0] + 2 * k * ts, Q[1] + hh + 0.7 * k], { anchor: 'start' });
    } else if (it.kind === 'coord') {
      const [Q] = P, s = 0.9 * k, T = add(Q, [3 * k * ts, 5 * k * ts]);
      line([[Q[0] - s, Q[1] - s], [Q[0] + s, Q[1] + s]], { free: true });
      line([[Q[0] - s, Q[1] + s], [Q[0] + s, Q[1] - s]], { free: true });
      line([Q, T], { free: true });
      text(`${F.off(Q[0])} / ${F.height(Q[1])}`, add(T, [0.6 * k, 0.4 * k]), { anchor: 'start', free: true });
    } else if (it.kind === 'label' && P.length >= 2) {
      const [Q, T] = P, sd = T[0] >= Q[0] ? 1 : -1, s = 0.5 * k;
      const o = { color: LABEL_COLOR, layer: 'LABELS', free: true };
      line([[Q[0] - s, Q[1] - s], [Q[0] + s, Q[1] - s], [Q[0] + s, Q[1] + s], [Q[0] - s, Q[1] + s]], { ...o, closed: true, fill: LABEL_COLOR });
      line([Q, T, add(T, [sd * 2 * k * ts, 0])], { ...o, w: 0.18 });
      text(it.text || '?', add(T, [sd * 2.6 * k * ts, -0.9 * k * ts]), { ...o, anchor: sd > 0 ? 'start' : 'end' });
    }
  }
  return out;
}

/** The item with a point within tol of p (the last one wins), or null. */
export function dimAt(items, p, tol) {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < tol)) return items[i];
  return null;
}
