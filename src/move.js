// Moving a misplaced model (#326): a translation and a rotation about Z, in IFC project
// coordinates (m, Z up). Display only: the file is not changed.
import * as THREE from 'three';

/** {dx, dy, dz, rot (degrees, counter-clockwise about Z), px, py (pivot)} -> IFC -> IFC matrix. */
export function moveMatrix({ dx = 0, dy = 0, dz = 0, rot = 0, px = 0, py = 0 }) {
  const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  // T(d) · T(p) · Rz · T(-p)
  return new THREE.Matrix4().set(
    c, -s, 0, dx + px - (c * px - s * py),
    s, c, 0, dy + py - (s * px + c * py),
    0, 0, 1, dz,
    0, 0, 0, 1);
}

/** A move as kept in a project: only finite numbers, null when it does nothing. */
export function cleanMove(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const k of ['dx', 'dy', 'dz', 'rot', 'px', 'py']) out[k] = Number.isFinite(+v[k]) ? +v[k] : 0;
  return out.dx || out.dy || out.dz || out.rot ? out : null;
}
