// Box selection (#323): the elements inside, or touched by, a convex volume (the frustum of a
// rectangle on screen, cut by the active sections). Found through each bucket's picking BVH, so
// only the triangles near the volume's faces are tested one by one.
import * as THREE from 'three';
import { NOT_INTERSECTED, INTERSECTED, CONTAINED } from 'three-mesh-bvh';

const EPS = 1e-5; // metres: a vertex this close to a face of the volume counts as inside

/** The part of a convex polygon (array of Vector3) on the kept (positive) side of every plane. */
export function clipPolygon(pts, planes) {
  for (const pl of planes) {
    if (!pts.length) break;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const da = pl.distanceToPoint(a), db = pl.distanceToPoint(b);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) out.push(a.clone().lerp(b, da / (da - db)));
    }
    pts = out;
  }
  return pts;
}

/** A box against the kept side of planes: outside one of them, inside all, or in between. */
function boxSide(box, planes) {
  let inside = true;
  for (const { normal: n, constant: c } of planes) {
    const hi = n.x * (n.x > 0 ? box.max.x : box.min.x) + n.y * (n.y > 0 ? box.max.y : box.min.y) + n.z * (n.z > 0 ? box.max.z : box.min.z) + c;
    if (hi < -EPS) return NOT_INTERSECTED;
    const lo = n.x * (n.x > 0 ? box.min.x : box.max.x) + n.y * (n.y > 0 ? box.min.y : box.max.y) + n.z * (n.z > 0 ? box.min.z : box.max.z) + c;
    if (lo < -EPS) inside = false;
  }
  return inside ? CONTAINED : INTERSECTED;
}

/**
 * Map model -> [expressID] of the shown elements that have something left after the cuts (planes,
 * kept side positive) inside the volume (planes, kept side positive). whole: only elements whose
 * whole remaining part is inside the volume (window); otherwise any part (crossing).
 */
export function selectInVolume(models, volume, cuts, whole) {
  const out = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const model of models) {
    if (!model.visible) continue;
    const touched = new Set();
    // an instanced bucket's pick mesh stands for one mesh per instance (#60)
    for (const mesh of model.pickTargets().flatMap((m) => m.userData.proxies?.() || m)) {
      const inv = mesh.matrixWorld.clone().invert();
      const all = [...volume, ...cuts].map((p) => p.clone().applyMatrix4(inv));
      mesh.geometry.boundsTree.shapecast({
        intersectsBounds: (box) => boxSide(box, all),
        intersectsTriangle: (tri, i, contained) => {
          const id = model.idFromHit(mesh, i);
          if (!touched.has(id) && !model.hidden.has(id) && (contained || clipPolygon([tri.a, tri.b, tri.c], all).length)) touched.add(id);
          return false;
        },
      });
    }
    let ids = [...touched];
    // window: no triangle of the element may stick out of the volume where the cuts leave it
    // (the planes in the model's coordinates, those of the elements' positions)
    const inv = model.group.matrixWorld.clone().invert();
    const vol = volume.map((p) => p.clone().applyMatrix4(inv)), cut = cuts.map((p) => p.clone().applyMatrix4(inv));
    if (whole) ids = ids.filter((id) => model.itemsOf(id).every(([bk, it]) => {
      const P = bk.positions;
      for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
        a.fromArray(P, bk.index[k] * 3); b.fromArray(P, bk.index[k + 1] * 3); c.fromArray(P, bk.index[k + 2] * 3);
        for (const p of clipPolygon([a, b, c], cut)) if (vol.some((pl) => pl.distanceToPoint(p) < -EPS)) return false;
      }
      return true;
    }));
    if (ids.length) out.set(model, ids);
  }
  return out;
}
