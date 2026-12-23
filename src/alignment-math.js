// Points and heights along an alignment (no IFC reading here: usable in tests and workers).

/** Height of the vertical profile at distance s (null without a profile). */
export function heightAt(al, s) {
  const v = al.vertical || [];
  if (!v.length) {
    // a drawn line: heights of its points, interpolated
    if (!al.zs) return null;
    const { cum, zs } = al;
    if (s <= 0) return zs[0];
    let k = 1;
    while (k < cum.length - 1 && cum[k] < s) k++;
    const L = cum[k] - cum[k - 1] || 1;
    return zs[k - 1] + ((zs[k] - zs[k - 1]) * Math.min(1, Math.max(0, (s - cum[k - 1]) / L)));
  }
  let seg = v[0];
  for (const x of v) if (s >= x.s0 - 1e-9) seg = x;
  const d = Math.min(Math.max(s - seg.s0, 0), seg.L || 0);
  if (seg.type === 'CONSTANTGRADIENT' || !seg.L) return seg.h0 + seg.g0 * d;
  if (seg.type === 'CIRCULARARC' && seg.R) {
    // exact circle (#292): sin of the slope angle changes linearly with the distance along
    const a0 = Math.atan(seg.g0), sg = seg.g1 < seg.g0 ? -1 : 1, q = Math.sin(a0) + (sg * d) / seg.R;
    if (Math.abs(q) < 1) return seg.h0 - sg * seg.R * (Math.sqrt(1 - q * q) - Math.cos(a0));
  }
  // parabolic arc: gradient changes linearly
  return seg.h0 + seg.g0 * d + ((seg.g1 - seg.g0) / (2 * seg.L)) * d * d;
}

/**
 * The vertical geometry of an alignment for the profile (#292): gradients [{s0, s1, g}] of the straight
 * parts, and the intersection points of the tangents [{s, z, g0, g1, R, T, a, b}] – a, b: distances of the
 * tangent points of a vertical curve (null at a plain change of gradient). Distances along; [] without
 * a vertical profile.
 */
export function verticalElements(al) {
  const v = al.vertical || [];
  const grades = [], vpis = [];
  for (let i = 0; i < v.length; i++) {
    const g = v[i];
    if (!(g.L > 0)) continue;
    if (g.type === 'CONSTANTGRADIENT' || Math.abs(g.g1 - g.g0) < 1e-9) {
      grades.push({ s0: g.s0, s1: g.s0 + g.L, g: g.g0 });
      const n = v.slice(i + 1).find((x) => x.L > 0);
      // a change of gradient right at the joint, without a curve
      if (n && n.type === 'CONSTANTGRADIENT' && Math.abs(n.g0 - g.g0) > 1e-9 && Math.abs(n.s0 - g.s0 - g.L) < 1e-6) {
        vpis.push({ s: n.s0, z: n.h0, g0: g.g0, g1: n.g0, R: 0, T: 0, a: null, b: null });
      }
      continue;
    }
    // the tangents at both ends of the curve meet at the VPI
    const hE = heightAt(al, g.s0 + g.L - 1e-9), x = (hE - g.g1 * g.L - g.h0) / (g.g0 - g.g1);
    vpis.push({ s: g.s0 + x, z: g.h0 + g.g0 * x, g0: g.g0, g1: g.g1, R: g.R || 0, T: g.L / 2, a: g.s0, b: g.s0 + g.L });
  }
  return { grades, vpis };
}

/** Point and direction of the horizontal alignment at distance s. */
export function pointAt(al, s) {
  const { poly, cum } = al;
  s = Math.min(Math.max(s, 0), al.length);
  let k = 1;
  while (k < cum.length - 1 && cum[k] < s) k++;
  const a = poly[k - 1], b = poly[k];
  const L = cum[k] - cum[k - 1] || 1;
  const tt = (s - cum[k - 1]) / L;
  const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L;
  return { x: a[0] + (b[0] - a[0]) * tt, y: a[1] + (b[1] - a[1]) * tt, dx, dy };
}

/*
 * Jumps in the chainage (#160). Every km mark on the axis (IfcReferent with Pset_Stationing.Station)
 * restarts the stationing at its own station, so stations are right on both sides of a jump. The
 * first mark sets station0; a later mark only makes a break where its station differs by more than
 * BREAK_TOL from the stationing before it. Two marks at the same place (the end of the old and the
 * start of the new chainage) make one break. Alignments without marks (drawn lines) keep
 * station = station0 + s.
 */
const BREAK_TOL = 0.01; // m: marks placed by a point, or with rounded stations, make no break
const breakCache = new WeakMap();
const onAxis = (r) => !r.beside && r.station !== null && r.station !== undefined && r.along !== null && r.along !== undefined;
const stationIn = (list, station0, s) => {
  let st = station0 + s;
  for (const b of list) if (b.s <= s + 1e-9) st = b.station + (s - b.s);
  return st;
};

/** The breaks of an alignment: [{s, station, before, name}] along it (before: the station just before the break). */
export function stationBreaks(al) {
  const refs = al.referents;
  if (!refs?.length) return [];
  const c = breakCache.get(al);
  if (c && c.refs === refs && c.n === refs.length && c.station0 === al.station0) return c.list;
  const list = [];
  for (const r of refs.filter(onAxis).sort((a, b) => a.along - b.along)) {
    const last = list[list.length - 1];
    if (last && Math.abs(last.s - r.along) < BREAK_TOL && Math.abs(last.before - r.station) < BREAK_TOL) continue; // the end of the old chainage
    const before = stationIn(list, al.station0, r.along);
    if (Math.abs(r.station - before) <= BREAK_TOL) continue;
    if (last && Math.abs(last.s - r.along) < BREAK_TOL) list.pop(); // a second new station at the same place: the last one wins
    list.push({ s: r.along, station: r.station, before: last && Math.abs(last.s - r.along) < BREAK_TOL ? last.before : before, name: r.name || null });
  }
  breakCache.set(al, { refs, n: refs.length, station0: al.station0, list });
  return list;
}

/** The station at distance s along the alignment. */
export const stationAt = (al, s) => stationIn(stationBreaks(al), al.station0, s);

/**
 * The distance along the alignment of a station. Before the start and after the end it goes on
 * past the ends. A station that occurs twice (the chainage jumps back) gives the place nearest to
 * `near` (a distance along), else the first; a station skipped by a jump forward gives the jump.
 */
export function sAtStation(al, station, near = null) {
  const list = stationBreaks(al);
  if (!list.length) return station - al.station0;
  const segs = [{ s0: -Infinity, st0: al.station0, base: 0 }, ...list.map((b) => ({ s0: b.s, st0: b.station, base: b.s }))];
  let best = null;
  segs.forEach((g, i) => {
    const s = g.base + (station - g.st0), s1 = i + 1 < segs.length ? segs[i + 1].s0 : Infinity;
    if (s < g.s0 - 1e-9 || s > s1 + 1e-9) return;
    if (best === null || (near !== null && Math.abs(s - near) < Math.abs(best - near))) best = s;
  });
  if (best !== null) return best;
  const gap = list.find((b) => station > b.before && station < b.station);
  return gap ? gap.s : station - al.station0;
}

/**
 * Stations that are whole multiples of step between distances s0 and s1, on both sides of every
 * jump: [{s, station}] along the alignment. At a jump only the new chainage gets a mark.
 */
export function stationMarks(al, s0, s1, step, max = 20000) {
  const out = [];
  if (!(step > 0)) return out;
  const list = stationBreaks(al);
  const segs = [{ s: -Infinity, st: al.station0, base: 0 }, ...list.map((b) => ({ s: b.s, st: b.station, base: b.s }))];
  segs.forEach((g, i) => {
    const a = Math.max(s0, g.s), last = i + 1 === segs.length, b = last ? s1 : Math.min(s1, segs[i + 1].s);
    if (b < a) return;
    const at = (s) => g.st + (s - g.base);
    for (let st = Math.ceil((at(a) - 1e-6) / step) * step; out.length < max; st += step) {
      const s = g.base + (st - g.st);
      if (s > b + 1e-6 || (!last && s >= b - 1e-6 && b === segs[i + 1].s)) break;
      out.push({ s, station: st });
    }
  });
  return out;
}

/**
 * The jumps in the chainage of an alignment (#151, #160): [{name, station, computed, diff, s}] along
 * it, where computed is the station just before the jump. Marks beside the axis are left out.
 */
export function stationJumps(al, tol = BREAK_TOL) {
  return stationBreaks(al).filter((b) => Math.abs(b.station - b.before) > tol)
    .map((b) => ({ name: b.name, station: b.station, computed: b.before, diff: b.station - b.before, s: b.s }));
}
