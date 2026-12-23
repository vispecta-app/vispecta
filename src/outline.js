// Plan outline: the footprint of elements seen from above, as the union of their triangles
// projected onto the XY plane. Written as closed polylines in DXF for CAD programs.
import * as THREE from 'three';
import ClipperLib from 'clipper-lib';

const MM = 1000; // Clipper works in integers: millimetres
const CLOSE = 5; // mm: gaps narrower than 2 × this between neighbouring elements are closed

/**
 * Union of 2D triangles. tris: flat [x0, y0, x1, y1, x2, y2, …] in metres.
 * Returns closed loops [[x, y] …] in metres: outer boundaries counter-clockwise, holes clockwise.
 * Loops smaller than minArea (m²) are dropped.
 */
export function outlineLoops(tris, { minArea = 0.01 } = {}) {
  if (tris.length < 6) return [];
  // relative to the first point: map coordinates in mm are beyond Clipper's fast integer range
  const ox = tris[0], oy = tris[1];
  const paths = [];
  for (let i = 0; i + 5 < tris.length; i += 6) {
    const a = { X: Math.round((tris[i] - ox) * MM), Y: Math.round((tris[i + 1] - oy) * MM) };
    let b = { X: Math.round((tris[i + 2] - ox) * MM), Y: Math.round((tris[i + 3] - oy) * MM) };
    let c = { X: Math.round((tris[i + 4] - ox) * MM), Y: Math.round((tris[i + 5] - oy) * MM) };
    const area2 = (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
    if (area2 === 0) continue; // vertical faces add nothing to a plan
    if (area2 < 0) [b, c] = [c, b]; // all counter-clockwise, so the non-zero union never cancels
    paths.push([a, b, c]);
  }
  const C = ClipperLib;
  const unite = (src) => {
    const clip = new C.Clipper();
    clip.AddPaths(src, C.PolyType.ptSubject, true);
    const out = new C.Paths();
    clip.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return out;
  };
  // in chunks, then pairwise: one union of all triangles is far slower (neighbours come in order,
  // so each chunk melts into a few polygons)
  let parts = [];
  for (let i = 0; i < paths.length; i += 256) parts.push(unite(paths.slice(i, i + 256)));
  while (parts.length > 1) {
    const next = [];
    for (let i = 0; i < parts.length; i += 2) next.push(i + 1 < parts.length ? unite([...parts[i], ...parts[i + 1]]) : parts[i]);
    parts = next;
  }
  const union = parts[0] || [];
  // morphological closing (grow, then shrink by the same): hairline gaps between elements vanish,
  // mitred corners stay where they were
  const grow = (src, d) => {
    const o = new C.ClipperOffset(10, 0.25);
    o.AddPaths(src, C.JoinType.jtMiter, C.EndType.etClosedPolygon);
    const out = new C.Paths();
    o.Execute(out, d);
    return out;
  };
  const closed = C.Clipper.CleanPolygons(grow(grow(union, CLOSE), -CLOSE), 1);
  return closed
    .filter((p) => p.length >= 3 && Math.abs(C.Clipper.Area(p)) >= minArea * MM * MM)
    .map((p) => p.map((q) => [q.X / MM + ox, q.Y / MM + oy]));
}

/** Signed area (m²) of a loop: positive counter-clockwise (outer boundary), negative for a hole. */
export function loopArea(l) {
  let s = 0;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) s += (l[j][0] - l[i][0]) * (l[j][1] + l[i][1]);
  return s / 2;
}

/**
 * The visible elements (or only the visible ones of `selection`: Map(model -> Set(id))) projected onto the plan, as flat
 * 2D triangles in map coordinates (E, N) when the models are georeferenced, else IFC X/Y.
 * Returns {tris: Float64Array, elements, map: boolean}; with keyOf(model, id) -> key the triangles go into groups
 * (Map(key -> [x0, y0, …])) instead, and elements whose key is null are left out (plan sheets #373: per class, no terrain).
 */
export function planTriangles(viewer, selection = null, keyOf = null) {
  // viewer (Y up) -> IFC (Z up) -> map coordinates
  const toIfc = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  if (viewer.referenceMatrix) toIfc.multiply(viewer.referenceMatrix.clone().invert());
  const fromIfc = viewer.mapToIfcMatrix()?.invert() || null;
  const toPlan = fromIfc ? fromIfc.multiply(toIfc) : toIfc;
  const out = [], groups = new Map();
  let elements = 0;
  const M = new THREE.Matrix4(), v = new THREE.Vector3();
  for (const m of viewer.models) {
    if (!m.visible) continue;
    const sel = selection?.get(m);
    if (selection && !sel?.size) continue;
    m.group.updateMatrixWorld(true);
    M.multiplyMatrices(toPlan, m.group.matrixWorld);
    for (const b of m.buckets) {
      const P = b.positions, I = b.index;
      for (const it of b.items) {
        if ((sel && !sel.has(it.id)) || m.hidden.has(it.id) || (m.elementOpacity.get(it.id) ?? 1) < 0.1) continue;
        const key = keyOf ? keyOf(m, it.id) : null;
        if (keyOf && key === null) continue;
        const dst = keyOf ? (groups.get(key) || groups.set(key, []).get(key)) : out;
        elements++;
        for (let k = it.start; k < it.start + it.count; k++) {
          const vi = I[k] * 3;
          v.set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(M);
          dst.push(v.x, v.y);
        }
      }
    }
  }
  return { tris: Float64Array.from(out), elements, map: !!fromIfc, groups };
}
