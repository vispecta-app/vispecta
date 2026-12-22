// Soil layer from an offset (#375): a layer between a reference surface and the same surface moved
// down (or up) by an offset that is constant or varies by station, within a corridor along an
// alignment. An analysis layer like terrain and cut and fill: the IFC files are not edited. No UI here
// (testable in Node); the mesh is written as an IFC model by the terrain worker.
import { pointAt } from './alignment-math.js';

/**
 * The offset text: one number (constant) or lines of "station offset" (separated by spaces, tabs or
 * a semicolon; decimal comma or point). Returns [{ st, off }] sorted by station, or { bad: line }.
 * parseStation turns a station text into metres (null when it is not one).
 */
export function parseOffsets(text, parseStation) {
  const lines = String(text).split(/\n/).map((l) => l.trim()).filter(Boolean);
  const num = (v) => { const n = +String(v).replace(',', '.'); return v !== '' && Number.isFinite(n) ? n : null; };
  if (lines.length === 1 && num(lines[0]) !== null) return [{ st: 0, off: num(lines[0]) }];
  const rows = [];
  for (const l of lines) {
    const parts = l.split(/\s*;\s*|\t+|\s+/);
    const off = num(parts.pop() ?? '');
    const st = parts.length ? parseStation(parts.join('')) : null;
    if (off === null || st === null) return { bad: l };
    rows.push({ st, off });
  }
  if (!rows.length) return { bad: '' };
  return rows.sort((a, b) => a.st - b.st);
}

/** The offset at s from rows [{ s, off }] sorted by s: linear between rows, the end value beyond them. */
export function offsetAt(rows, s) {
  if (s <= rows[0].s) return rows[0].off;
  for (let i = 1; i < rows.length; i++) {
    if (s <= rows[i].s) {
      const a = rows[i - 1], b = rows[i];
      return a.off + ((b.off - a.off) * (s - a.s)) / (b.s - a.s || 1);
    }
  }
  return rows[rows.length - 1].off;
}

/**
 * The layer as a closed triangle mesh on a grid along the alignment, from s0 to s1 and from `right` m
 * right to `left` m left, every `grid` m. refZ(x, y, s): the reference height (NaN where there is
 * none); off(s): the offset, positive downwards. Returns { xy, zs, tris, surface } in IFC coordinates
 * minus (ox, oy): xy/zs are the points (upper ones first, then lower), tris the point indices of the
 * closed mesh, surface the offset surface as 9 numbers per triangle (absolute coordinates).
 */
export function layerMesh({ al, s0, s1, left, right, grid, refZ, off }) {
  const n = Math.max(1, Math.round((s1 - s0) / grid)), m = Math.max(1, Math.round((left + right) / grid));
  const ds = (s1 - s0) / n, dOff = (left + right) / m, N = (n + 1) * (m + 1);
  const xy = new Float64Array(4 * N), zs = new Float64Array(2 * N), ok = new Uint8Array(N), zo = new Float64Array(N);
  const p0 = pointAt(al, s0), ox = p0.x, oy = p0.y;
  for (let i = 0; i <= n; i++) {
    const s = s0 + i * ds, p = pointAt(al, s), d = off(s);
    for (let j = 0; j <= m; j++) {
      const o = -right + j * dOff, k = i * (m + 1) + j;
      const x = p.x - p.dy * o, y = p.y + p.dx * o, z = refZ(x, y, s);
      if (Number.isNaN(z)) continue;
      ok[k] = 1;
      zo[k] = z - d;
      xy[2 * k] = xy[2 * (N + k)] = x - ox; xy[2 * k + 1] = xy[2 * (N + k) + 1] = y - oy;
      zs[k] = Math.max(z, z - d); zs[N + k] = Math.min(z, z - d);
    }
  }
  const cell = (i, j) => i >= 0 && j >= 0 && i < n && j < m && ok[i * (m + 1) + j] && ok[(i + 1) * (m + 1) + j] && ok[(i + 1) * (m + 1) + j + 1] && ok[i * (m + 1) + j + 1];
  const tris = [], surface = [];
  const wall = (P, Q) => tris.push(N + P, N + Q, Q, N + P, Q, P); // outward when the cell is left of P→Q
  const put = (k) => surface.push(xy[2 * k] + ox, xy[2 * k + 1] + oy, zo[k]);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (!cell(i, j)) continue;
      // a → b along the alignment, → c to the left: counter-clockwise seen from above
      const a = i * (m + 1) + j, b = a + m + 1, c = b + 1, d = a + 1;
      tris.push(a, b, c, a, c, d, N + a, N + c, N + b, N + a, N + d, N + c);
      for (const k of [a, b, c, a, c, d]) put(k);
      if (!cell(i, j - 1)) wall(a, b);
      if (!cell(i + 1, j)) wall(b, c);
      if (!cell(i, j + 1)) wall(c, d);
      if (!cell(i - 1, j)) wall(d, a);
    }
  }
  return { xy, zs, tris: Uint32Array.from(tris), surface: Float64Array.from(surface), ox, oy };
}
