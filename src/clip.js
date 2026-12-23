// Clipping element geometry to a plan boundary (#195): a vertical prism over a drawn polygon, or a
// station range along an alignment. No UI and no three.js, so it runs in Node too.
//
// A boundary is a list of convex plan regions ([[x, y], …], counter-clockwise) that do not overlap.
// Triangles (IFC x, y, z; z up) are clipped against each region's vertical side planes. The cut
// faces of a vertical prism are vertical, so the volume of the part inside follows from the clipped
// surface alone (flux of (0, 0, z): signed plan area × mean height), without closing the cut.

/** The part of a polygon (points [x, y, …]) where nx * x + ny * y >= c; other coordinates are interpolated. */
function clipHalf(poly, nx, ny, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = nx * a[0] + ny * a[1] - c, db = nx * b[0] + ny * b[1] - c;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const f = da / (da - db); out.push(a.map((v, k) => v + (b[k] - v) * f)); }
  }
  return out;
}

/** Signed area of a plan polygon (counter-clockwise positive). */
export function planArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

/** The part of a polygon inside a convex counter-clockwise region. */
export function clipToRegion(poly, region) {
  let p = poly;
  for (let i = 0; i < region.length && p.length; i++) {
    const a = region[i], b = region[(i + 1) % region.length];
    p = clipHalf(p, a[1] - b[1], b[0] - a[0], (a[1] - b[1]) * a[0] + (b[0] - a[0]) * a[1]);
  }
  return p.length >= 3 ? p : [];
}

/** A simple plan polygon (open ring, either orientation) as counter-clockwise triangles (ear clipping). */
export function polygonRegions(pts) {
  let p = pts.map((q) => [q[0], q[1]]).filter((q, i, a) => i === 0 || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 1e-9);
  if (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-9) p.pop();
  if (p.length < 3) return [];
  if (planArea(p) < 0) p.reverse();
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const inTri = (q, a, b, c) => cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= 0;
  const out = [];
  while (p.length > 3) {
    let cut = -1;
    for (let i = 0; i < p.length && cut < 0; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
      if (cross(a, b, c) <= 1e-12) continue; // reflex or flat corner
      if (!p.some((q) => q !== a && q !== b && q !== c && inTri(q, a, b, c))) cut = i;
    }
    if (cut < 0) break; // self-intersecting: the rest is left out
    out.push([p[(cut + p.length - 1) % p.length], p[cut], p[(cut + 1) % p.length]]);
    p = p.filter((_, i) => i !== cut);
  }
  if (p.length === 3 && planArea(p) > 1e-12) out.push(p);
  return out;
}

/**
 * The plan regions of a station range: distance s0 to s1 along a path ({poly, cum} in IFC plan
 * coordinates), between the offsets lo and hi (m, right positive; null: no lateral limit). Each
 * segment of the path gets the region between the bisectors at its ends (perpendicular at s0, s1).
 */
export function stationRegions(al, s0, s1, lo = null, hi = null) {
  const { poly, cum } = al;
  if (s0 > s1) [s0, s1] = [s1, s0];
  // shortcut: "no lateral limit" is 2 km each side; past the centre of a curve the bisectors close the region
  const W = 2000;
  const L = lo ?? -W, H = hi ?? W;
  const dir = (k) => { const a = poly[k - 1], b = poly[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const out = [];
  for (let k = 1; k < poly.length; k++) {
    if (cum[k] <= s0 || cum[k - 1] >= s1 || cum[k] - cum[k - 1] < 1e-9) continue;
    const [ux, uy] = dir(k), a = poly[k - 1], len = cum[k] - cum[k - 1];
    const at = (s) => [a[0] + ux * (s - cum[k - 1]), a[1] + uy * (s - cum[k - 1])];
    // dividing lines: [point, normal pointing ahead]
    const bis = (j) => { const d1 = dir(j), d2 = dir(j + 1), nx = d1[0] + d2[0], ny = d1[1] + d2[1], l = Math.hypot(nx, ny); return l > 1e-9 ? [nx / l, ny / l] : [ux, uy]; };
    const start = cum[k - 1] > s0 && k > 1 ? [poly[k - 1], bis(k - 1)] : [at(Math.max(s0, cum[k - 1])), [ux, uy]];
    const end = cum[k] < s1 && k < poly.length - 1 ? [poly[k], bis(k)] : [at(Math.min(s1, cum[k])), [ux, uy]];
    // a wide box along the segment (right of the path = (uy, -ux)), cut by the dividing lines
    const B = 5 * (Math.max(Math.abs(L), Math.abs(H)) + len);
    const corner = (t, o) => [a[0] + ux * t + uy * o, a[1] + uy * t - ux * o];
    let r = [corner(-B, H), corner(len + B, H), corner(len + B, L), corner(-B, L)];
    r = clipHalf(r, start[1][0], start[1][1], start[1][0] * start[0][0] + start[1][1] * start[0][1]);
    r = clipHalf(r, -end[1][0], -end[1][1], -(end[1][0] * end[0][0] + end[1][1] * end[0][1]));
    if (r.length >= 3 && planArea(r) > 1e-12) out.push(planArea(r) > 0 ? r : r.reverse());
  }
  return out;
}

/** Plan bounding box [x0, y0, x1, y1] of points. */
const bbox = (pts) => pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);

/**
 * A boundary prepared for clipping: regions with their boxes, the plan area, and a coarse grid over
 * the box whose cells list the regions touching them (#249: wide station regions overlap in their boxes).
 */
export function makeBoundary(regions) {
  const rs = regions.map((r) => ({ r, b: bbox(r) }));
  const box = bbox(regions.flat()), G = 256;
  const cell = Math.max(box[2] - box[0], box[3] - box[1]) / G || 1;
  const nx = Math.max(1, Math.ceil((box[2] - box[0]) / cell)), ny = Math.max(1, Math.ceil((box[3] - box[1]) / cell));
  const cells = new Array(nx * ny);
  const ci = (v, o, n) => Math.min(n - 1, Math.max(0, Math.floor((v - o) / cell)));
  rs.forEach(({ r, b }, k) => {
    for (let j = ci(b[1], box[1], ny); j <= ci(b[3], box[1], ny); j++) {
      // the region is convex: its part in a row of cells spans one x interval
      const y0 = box[1] + j * cell, strip = clipHalf(clipHalf(r, 0, 1, y0 - 1e-9), 0, -1, -(y0 + cell + 1e-9));
      if (!strip.length) continue;
      const sb = bbox(strip);
      for (let i = ci(sb[0], box[0], nx); i <= ci(sb[2], box[0], nx); i++) (cells[j * nx + i] ||= []).push(k);
    }
  });
  return { regions: rs, box, area: regions.reduce((s, r) => s + planArea(r), 0), grid: { cell, nx, ny, cells, ci, seen: new Float64Array(rs.length), stamp: 0 } };
}

/**
 * Surface sums of triangles (flat [x, y, z, …] IFC, three points each), in full and inside the
 * boundary: zf (flux of z, ±volume of a closed surface), area, planArea (faces looking up, as
 * Model.computeQuantities counts them). The part inside of a quantity = its full value × in/full.
 */
export function clipSums(P, boundary) {
  const full = { zf: 0, area: 0, planArea: 0 }, inside = { zf: 0, area: 0, planArea: 0 };
  const add = (s, poly, up) => {
    // a planar polygon as a fan: flux of z, 3D area, plan area of upward faces
    const o = poly[0];
    for (let i = 1; i + 1 < poly.length; i++) {
      const b = poly[i], c = poly[i + 1];
      const e1 = [b[0] - o[0], b[1] - o[1], b[2] - o[2]], e2 = [c[0] - o[0], c[1] - o[1], c[2] - o[2]];
      const cz = (e1[0] * e2[1] - e1[1] * e2[0]) / 2;
      s.zf += cz * (o[2] + b[2] + c[2]) / 3;
      s.area += Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], cz * 2) / 2;
      if (up) s.planArea += cz;
    }
  };
  for (let i = 0; i + 8 < P.length; i += 9) {
    const tri = [[P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], [P[i + 6], P[i + 7], P[i + 8]]];
    const e1 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]], e2 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
    const nz = e1[0] * e2[1] - e1[1] * e2[0], n = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], nz);
    const up = n > 0 && nz / n > 0.7;
    add(full, tri, up);
    const tb = bbox(tri), B = boundary.box;
    if (tb[2] < B[0] || tb[0] > B[2] || tb[3] < B[1] || tb[1] > B[3]) continue;
    const g = boundary.grid, { nx, ny, cells, ci, seen } = g, stamp = ++g.stamp; // stamp: per triangle, across calls
    for (let j = ci(tb[1], B[1], ny); j <= ci(tb[3], B[1], ny); j++) {
      for (let x = ci(tb[0], B[0], nx); x <= ci(tb[2], B[0], nx); x++) {
        for (const k of cells[j * nx + x] || []) {
          if (seen[k] === stamp) continue; // already clipped against this region
          seen[k] = stamp;
          const { r, b } = boundary.regions[k];
          if (tb[2] < b[0] || tb[0] > b[2] || tb[3] < b[1] || tb[1] > b[3]) continue;
          const part = clipToRegion(tri, r);
          if (part.length) add(inside, part, up);
        }
      }
    }
  }
  return { full, inside };
}

/**
 * The shares of an element inside the boundary, from clipSums: volume (by the flux of z), area,
 * planArea, and the share used to prorate everything else (volume, else surface area).
 */
export function clipShares({ full, inside }) {
  const r = (a, b) => (Math.abs(b) > 1e-12 ? Math.min(1, Math.max(0, a / b)) : 0);
  const volume = r(inside.zf, full.zf), area = r(inside.area, full.area), plan = r(inside.planArea, full.planArea);
  return { volume, area, planArea: plan, prorate: Math.abs(full.zf) > 1e-9 ? volume : area };
}
