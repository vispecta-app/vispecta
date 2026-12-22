// Edges of triangle meshes for the render styles (#321), without three.js (testable in Node).

/**
 * The edges of the triangles index[start .. start + count) as pairs of vertex indices, appended to
 * `out`. Vertices at the same place (to 0.1 mm) are one: faces are joined across split normals.
 * all: every edge once (the tessellation); otherwise feature edges only: open edges and edges
 * where the faces meet at more than `angle` degrees (like three.js EdgesGeometry).
 */
export function meshEdges(pos, index, start, count, { all = false, angle = 30, out = [] } = {}) {
  const cosMax = Math.cos((angle * Math.PI) / 180);
  const ids = new Map(); // quantized position -> one id per place
  const place = (v) => {
    const k = `${Math.round(pos[v * 3] * 1e4)},${Math.round(pos[v * 3 + 1] * 1e4)},${Math.round(pos[v * 3 + 2] * 1e4)}`;
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); }
    return id;
  };
  const open = new Map(); // edge key -> [a, b, nx, ny, nz] of the first face, until a second face meets it
  for (let i = start; i + 2 < start + count; i += 3) {
    const v = [index[i], index[i + 1], index[i + 2]];
    const p = v.map(place);
    if (p[0] === p[1] || p[1] === p[2] || p[0] === p[2]) continue; // degenerate
    const ax = pos[v[1] * 3] - pos[v[0] * 3], ay = pos[v[1] * 3 + 1] - pos[v[0] * 3 + 1], az = pos[v[1] * 3 + 2] - pos[v[0] * 3 + 2];
    const bx = pos[v[2] * 3] - pos[v[0] * 3], by = pos[v[2] * 3 + 1] - pos[v[0] * 3 + 1], bz = pos[v[2] * 3 + 2] - pos[v[0] * 3 + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let e = 0; e < 3; e++) {
      const pa = p[e], pb = p[(e + 1) % 3];
      const key = pa < pb ? pa * 0x100000000 + pb : pb * 0x100000000 + pa;
      const first = open.get(key);
      if (!first) { open.set(key, [v[e], v[(e + 1) % 3], nx, ny, nz]); continue; }
      open.delete(key);
      // both faces of a fold see the edge; |dot| also takes faces wound the other way (IFC often mixes them)
      if (all || Math.abs(first[2] * nx + first[3] * ny + first[4] * nz) <= cosMax) out.push(first[0], first[1]);
    }
  }
  for (const [a, b] of open.values()) out.push(a, b); // open edges: the outline of a sheet
  return out;
}
