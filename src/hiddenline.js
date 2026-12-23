// Projected edges in section drawings (#335): the edges of the elements behind the section plane, up
// to a view depth, split into the parts you see and the parts other elements hide. No three.js here
// (testable in Node).

/**
 * tri: projected triangles [x, y, d, x, y, d, x, y, d, ...] (x, y in the drawing, d the distance behind
 * the plane, growing away from the viewer); own: the element number of each triangle.
 * caps: Map(element -> cut loops [[x, y], ...]): the cut faces, at d = 0 in front of everything behind.
 * crease: edges where faces meet at more than this many degrees are drawn (plus outlines and silhouettes).
 * Returns Map(element -> {vis: [[a, b], ...], hid: [[a, b], ...]}) of 2D segments.
 */
export function projectEdges(tri, own, { depth, caps = new Map(), crease = 30, eps = 2e-4 } = {}) {
  const nT = own.length, out = new Map();
  const res = (e) => { let r = out.get(e); if (!r) out.set(e, (r = { vis: [], hid: [] })); return r; };
  // ---- feature edges: vertices at the same place (to 0.01 mm) are one, across elements (so seams are found)
  const ids = new Map(), vtx = new Int32Array(nT * 3);
  for (let i = 0; i < nT * 3; i++) {
    const k = `${Math.round(tri[i * 3] * 1e5)},${Math.round(tri[i * 3 + 1] * 1e5)},${Math.round(tri[i * 3 + 2] * 1e5)}`;
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = ids.size));
    vtx[i] = id;
  }
  const nrm = new Float64Array(nT * 3);
  const faces = new Map(); // edge key -> [triangle * 3 + corner of the edge's start]
  for (let t = 0; t < nT; t++) {
    const a = vtx[t * 3], b = vtx[t * 3 + 1], c = vtx[t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const o = t * 9;
    const ux = tri[o + 3] - tri[o], uy = tri[o + 4] - tri[o + 1], ud = tri[o + 5] - tri[o + 2];
    const wx = tri[o + 6] - tri[o], wy = tri[o + 7] - tri[o + 1], wd = tri[o + 8] - tri[o + 2];
    const nx = uy * wd - ud * wy, ny = ud * wx - ux * wd, nd = ux * wy - uy * wx, L = Math.hypot(nx, ny, nd) || 1;
    nrm[t * 3] = nx / L; nrm[t * 3 + 1] = ny / L; nrm[t * 3 + 2] = nd / L;
    for (let e = 0; e < 3; e++) {
      const p = vtx[t * 3 + e], q = vtx[t * 3 + ((e + 1) % 3)];
      const key = p < q ? p * 0x8000000 + q : q * 0x8000000 + p;
      let f = faces.get(key);
      if (!f) faces.set(key, (f = []));
      f.push(t * 3 + e);
    }
  }
  const P = (t, c) => t * 9 + c * 3; // offset of corner c of triangle t
  // the part of a face's third corner across the edge, perpendicular to it (which way the face goes from the edge)
  const side = (f) => {
    const t = (f / 3) | 0, e = f % 3, a = P(t, e), b = P(t, (e + 1) % 3), c = P(t, (e + 2) % 3);
    const ex = tri[b] - tri[a], ey = tri[b + 1] - tri[a + 1], ed = tri[b + 2] - tri[a + 2], el = ex * ex + ey * ey + ed * ed || 1;
    const vx = tri[c] - tri[a], vy = tri[c + 1] - tri[a + 1], vd = tri[c + 2] - tri[a + 2], s = (vx * ex + vy * ey + vd * ed) / el;
    return [vx - s * ex, vy - s * ey, vd - s * ed];
  };
  const cosMax = Math.cos((crease * Math.PI) / 180);
  const dotN = (f, g) => { const s = ((f / 3) | 0) * 3, u = ((g / 3) | 0) * 3; return nrm[s] * nrm[u] + nrm[s + 1] * nrm[u + 1] + nrm[s + 2] * nrm[u + 2]; };
  const cross2 = (a, b, c) => (tri[b] - tri[a]) * (tri[c + 1] - tri[a + 1]) - (tri[b + 1] - tri[a + 1]) * (tri[c] - tri[a]);
  const edges = []; // [x0, y0, d0, x1, y1, d1, element]
  for (const F of faces.values()) {
    let fs = F;
    if (F.length > 2) {
      // flush solids: faces of two elements on one plane, lying on each other, are inside, not seen
      const gone = new Set();
      for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) {
        if (own[(F[i] / 3) | 0] === own[(F[j] / 3) | 0] || Math.abs(dotN(F[i], F[j])) < 0.9999) continue;
        const si = side(F[i]), sj = side(F[j]);
        if (si[0] * sj[0] + si[1] * sj[1] + si[2] * sj[2] > 0) { gone.add(i); gone.add(j); }
      }
      fs = F.filter((_, i) => !gone.has(i));
    }
    if (!fs.length) continue;
    if (fs.length === 2) {
      const [f, g] = fs;
      if (Math.abs(dotN(f, g)) >= cosMax) {
        // a smooth or flat join: only drawn where the surface folds away from the viewer (its silhouette)
        const tf = (f / 3) | 0, tg = (g / 3) | 0, a = P(tf, f % 3), b = P(tf, ((f % 3) + 1) % 3);
        const sf = cross2(a, b, P(tf, ((f % 3) + 2) % 3)), sg = cross2(a, b, P(tg, ((g % 3) + 2) % 3));
        if (!(sf * sg > 1e-12)) continue;
      }
    }
    const f = fs[0], t = (f / 3) | 0, a = P(t, f % 3), b = P(t, ((f % 3) + 1) % 3);
    edges.push([tri[a], tri[a + 1], tri[a + 2], tri[b], tri[b + 1], tri[b + 2], own[t]]);
  }
  // ---- occluders: the triangles cut at the plane (what is in front of it is gone), with their depth planes
  const occ = [];
  for (let t = 0; t < nT; t++) {
    const poly = [];
    for (let c = 0; c < 3; c++) {
      const p = P(t, c), q = P(t, (c + 1) % 3), dp = tri[p + 2], dq = tri[q + 2];
      if (dp >= 0) poly.push([tri[p], tri[p + 1], dp]);
      if ((dp >= 0) !== (dq >= 0)) { const s = dp / (dp - dq); poly.push([tri[p] + s * (tri[q] - tri[p]), tri[p + 1] + s * (tri[q + 1] - tri[p + 1]), 0]); }
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      const [A, B, C] = [poly[0], poly[k], poly[k + 1]];
      const det = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (Math.abs(det) < 1e-12) continue; // seen edge-on
      // depth as a plane over the drawing: d = gx x + gy y + g0
      const gx = ((B[2] - A[2]) * (C[1] - A[1]) - (C[2] - A[2]) * (B[1] - A[1])) / det;
      const gy = ((C[2] - A[2]) * (B[0] - A[0]) - (B[2] - A[2]) * (C[0] - A[0])) / det;
      occ.push({ p: det > 0 ? [A, B, C] : [A, C, B], gx, gy, g0: A[2] - gx * A[0] - gy * A[1], dMin: Math.min(A[2], B[2], C[2]),
        x0: Math.min(A[0], B[0], C[0]), x1: Math.max(A[0], B[0], C[0]), y0: Math.min(A[1], B[1], C[1]), y1: Math.max(A[1], B[1], C[1]) });
    }
  }
  // a grid over the drawing, so each edge only meets the triangles near it
  let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
  for (const o of occ) { gx0 = Math.min(gx0, o.x0); gy0 = Math.min(gy0, o.y0); gx1 = Math.max(gx1, o.x1); gy1 = Math.max(gy1, o.y1); }
  const n = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(occ.length / 4))));
  const cw = (gx1 - gx0) / n || 1, ch = (gy1 - gy0) / n || 1;
  const cell = (v, v0, w) => Math.max(0, Math.min(n - 1, Math.floor((v - v0) / w)));
  const grid = Array.from({ length: n * n }, () => []);
  occ.forEach((o, i) => {
    for (let cx = cell(o.x0, gx0, cw); cx <= cell(o.x1, gx0, cw); cx++) for (let cy = cell(o.y0, gy0, ch); cy <= cell(o.y1, gy0, ch); cy++) grid[cy * n + cx].push(i);
  });
  const seen = new Int32Array(occ.length).fill(-1);
  const capList = [...caps].map(([e, loops]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of loops) for (const [x, y] of l) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { e, loops, x0, x1, y0, y1 };
  });
  const insideCap = (cp, x, y) => {
    let inside = false;
    for (const l of cp.loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
      const [xi, yi] = l[i], [xj, yj] = l[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  // ---- each edge: the part inside the view depth, less what the triangles and the cut faces in front hide
  edges.forEach(([x0, y0, d0, x1, y1, d1, e], ei) => {
    let t0 = 0, t1 = 1;
    const dd = d1 - d0;
    if (Math.abs(dd) < 1e-12) { if (d0 < 0 || d0 > depth) return; } else {
      const a = (0 - d0) / dd, b = (depth - d0) / dd;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    }
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (t1 - t0 < 1e-9 || len * (t1 - t0) < 1e-5) return; // outside, or pointing at the viewer
    if (Math.max(d0 + t0 * dd, d0 + t1 * dd) < eps) return; // on the plane: the cut draws it
    const hidden = [];
    const sx0 = Math.min(x0 + t0 * dx, x0 + t1 * dx), sx1 = Math.max(x0 + t0 * dx, x0 + t1 * dx);
    const sy0 = Math.min(y0 + t0 * dy, y0 + t1 * dy), sy1 = Math.max(y0 + t0 * dy, y0 + t1 * dy);
    const segMax = Math.max(d0 + t0 * dd, d0 + t1 * dd);
    for (let cx = cell(sx0, gx0, cw); cx <= cell(sx1, gx0, cw); cx++) for (let cy = cell(sy0, gy0, ch); cy <= cell(sy1, gy0, ch); cy++) {
      for (const oi of grid[cy * n + cx]) {
        if (seen[oi] === ei) continue;
        seen[oi] = ei;
        const o = occ[oi];
        if (o.dMin > segMax - eps || o.x0 > sx1 || o.x1 < sx0 || o.y0 > sy1 || o.y1 < sy0) continue;
        // the part of the edge over the triangle (strictly inside its three sides)
        let lo = t0, hi = t1;
        for (let k = 0; k < 3 && lo < hi; k++) {
          const A = o.p[k], B = o.p[(k + 1) % 3];
          const ex = B[0] - A[0], ey = B[1] - A[1], el = Math.hypot(ex, ey);
          const f0 = (ex * (y0 - A[1]) - ey * (x0 - A[0])) / el, f1 = (ex * (y1 - A[1]) - ey * (x1 - A[0])) / el - f0; // distance left of the side
          const tol = 1e-7;
          if (Math.abs(f1) < 1e-15) { if (f0 <= tol) hi = lo; continue; }
          const tc = (tol - f0) / f1;
          if (f1 > 0) lo = Math.max(lo, tc); else hi = Math.min(hi, tc);
        }
        if (hi - lo < 1e-9) continue;
        // ... where the edge is behind the triangle: g(t) = edge depth − triangle depth, linear in t
        const g0 = d0 - (o.gx * x0 + o.gy * y0 + o.g0), g1 = dd - (o.gx * dx + o.gy * dy);
        if (Math.abs(g1) < 1e-15) { if (g0 > eps) hidden.push([lo, hi]); continue; }
        const tc = (eps - g0) / g1;
        if (g1 > 0) lo = Math.max(lo, tc); else hi = Math.min(hi, tc);
        if (hi - lo > 1e-9) hidden.push([lo, hi]);
      }
    }
    // the cut faces: an even-odd test between the edge's crossings of their loops
    for (const cp of capList) {
      if (cp.x0 > sx1 || cp.x1 < sx0 || cp.y0 > sy1 || cp.y1 < sy0) continue;
      const ts = [t0, t1];
      for (const l of cp.loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        const [ax, ay] = l[j], bx = l[i][0] - ax, by = l[i][1] - ay, den = dx * by - dy * bx;
        if (Math.abs(den) < 1e-15) continue;
        const t = ((ax - x0) * by - (ay - y0) * bx) / den, u = ((ax - x0) * dy - (ay - y0) * dx) / den;
        if (t > t0 && t < t1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < ts.length; k++) {
        const tm = (ts[k] + ts[k + 1]) / 2;
        // inside on both sides of the edge: an edge along the loop (the cut face's own outline) stays seen
        const mx = x0 + tm * dx, my = y0 + tm * dy, nx = (-dy / len) * 1e-6, ny = (dx / len) * 1e-6;
        if (ts[k + 1] - ts[k] > 1e-9 && d0 + tm * dd > eps && insideCap(cp, mx + nx, my + ny) && insideCap(cp, mx - nx, my - ny)) hidden.push([ts[k], ts[k + 1]]);
      }
    }
    // merge the hidden parts; the rest is seen
    hidden.sort((a, b) => a[0] - b[0]);
    const r = res(e), at = (t) => [x0 + t * dx, y0 + t * dy];
    let cur = t0;
    for (let k = 0; k < hidden.length;) {
      const lo = hidden[k][0];
      let hi = hidden[k][1];
      while (++k < hidden.length && hidden[k][0] <= hi) hi = Math.max(hi, hidden[k][1]);
      if (lo > cur) r.vis.push([at(cur), at(lo)]);
      r.hid.push([at(lo), at(hi)]);
      cur = hi;
    }
    if (cur < t1) r.vis.push([at(cur), at(t1)]);
  });
  return out;
}
