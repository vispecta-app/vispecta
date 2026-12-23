// 3D mesh export (#377): the visible elements, in their current colours and transparency, as a
// three.js scene for GLTFExporter / STLExporter. Coordinates are IFC (Z up) or glTF (Y up), around a
// local origin (offset kept in the file) or in project coordinates.
import * as THREE from 'three';
import { styledColor } from './model.js';

/** The element's colour (THREE.Color) and opacity as the viewer draws them (X-ray left out). */
function look(m, b, id) {
  const own = m.elementColor.get(id);
  const color = own !== undefined ? new THREE.Color(own) : (m.overrideColor || m.baseColor || styledColor(b.color));
  const op = (own !== undefined ? 1 : b.opacity) * m.opacity * (m.elementOpacity.get(id) ?? 1);
  return { color, op };
}

const shown = (m, id) => !m.hidden.has(id) && (m.elementOpacity.get(id) ?? 1) > 0;

/** Viewer world -> IFC coordinates (Z up, before the local offset). */
export function ifcMatrix(referenceMatrix) {
  const m = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  return referenceMatrix ? m.multiply(referenceMatrix.clone().invert()) : m;
}

/** The camera as a PDF 3D view {c2w, co, fov} in the export's coordinates (Z up, offset subtracted).
 *  PDF cameras look along their +z with y down; three.js cameras look along -z with y up. */
export function pdfView(camera, target, fov, referenceMatrix, offset) {
  const T = ifcMatrix(referenceMatrix), e = camera.matrixWorld.elements;
  const dir = (k, s) => new THREE.Vector3(e[k] * s, e[k + 1] * s, e[k + 2] * s).transformDirection(T);
  const pos = camera.getWorldPosition(new THREE.Vector3());
  const co = pos.distanceTo(target);
  pos.applyMatrix4(T).sub(new THREE.Vector3(...offset));
  return { c2w: [...dir(0, 1).toArray(), ...dir(4, -1).toArray(), ...dir(8, -1).toArray(), ...pos.toArray()], co, fov };
}

/** {elements, triangles} of what an export would hold, without reading the geometry. */
export function meshStats(models) {
  let elements = 0, triangles = 0;
  for (const m of models) {
    if (!m.visible) continue;
    for (const b of m.buckets) {
      if (b.inst) {
        const per = b.inst.index.length / 3;
        for (const id of b.inst.ids) if (shown(m, id)) { elements++; triangles += per; }
      } else for (const it of b.items) if (shown(m, it.id)) { elements++; triangles += it.count / 3; }
    }
  }
  return { elements, triangles };
}

/** Rough file size in bytes: GLB holds positions, normals and indices; STL 50 bytes a triangle; glTF as base64. */
export function sizeEstimate({ triangles }, fmt) {
  if (fmt === 'stl') return 84 + 50 * triangles;
  if (fmt === 'pdf') return triangles * 16 + 50000; // U3D: positions, one normal a face, packed indices; deflated
  if (fmt === 'html') return Math.round(triangles * 24 * 4 / 3) + 20000; // positions + indices as base64, one vertex per triangle
  const glb = triangles * (3 * 4 + 3 * 24); // index + (shared) vertex data, roughly one vertex per index
  return fmt === 'gltf' ? Math.round(glb * 4 / 3) : glb;
}

/**
 * The visible elements of models as a THREE.Group.
 * referenceMatrix: viewer.referenceMatrix (null: none); perElement: one mesh per element (named by
 * describe(model, id) -> {name, extras}), else one per material; localOrigin: centre the coordinates
 * on a whole-metre offset; zUp: IFC axes, else glTF's Y up. onModel(k) is awaited between models.
 * Returns {group, triangles, elements, offset: [x, y, z] in IFC coordinates}.
 */
export async function buildMeshScene(models, { referenceMatrix = null, perElement = true, localOrigin = true, zUp = false, describe = null, onModel = async () => {} } = {}) {
  const toIfc = ifcMatrix(referenceMatrix);
  const M = new THREE.Matrix4(), v = new THREE.Vector3();
  const pieces = []; // {m, id, color, op, pos: Float64Array (IFC), idx: Uint32Array}
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let k = 0;
  for (const m of models) {
    await onModel(k++);
    if (!m.visible) continue;
    m.group.updateMatrixWorld(true);
    M.multiplyMatrices(toIfc, m.group.matrixWorld);
    for (const b of m.buckets) {
      const P = b.positions, I = b.index;
      for (const it of b.items) {
        if (!shown(m, it.id)) continue;
        const map = new Map(), pos = [], idx = new Uint32Array(it.count);
        for (let j = 0; j < it.count; j++) {
          const src = I[it.start + j];
          let n = map.get(src);
          if (n === undefined) {
            n = map.size; map.set(src, n);
            v.set(P[src * 3], P[src * 3 + 1], P[src * 3 + 2]).applyMatrix4(M);
            pos.push(v.x, v.y, v.z);
            for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], v.getComponent(a)); hi[a] = Math.max(hi[a], v.getComponent(a)); }
          }
          idx[j] = n;
        }
        pieces.push({ m, id: it.id, ...look(m, b, it.id), pos: Float64Array.from(pos), idx });
      }
    }
  }
  const offset = localOrigin && pieces.length ? lo.map((x, a) => Math.round((x + hi[a]) / 2)) : [0, 0, 0];
  const mats = new Map();
  const material = ({ color, op }) => {
    const key = `${color.getHexString()}|${op.toFixed(3)}`;
    if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, opacity: op, transparent: op < 0.999, metalness: 0, roughness: 1, side: THREE.DoubleSide }));
    return mats.get(key);
  };
  const toOut = (pos) => {
    const out = new Float32Array(pos.length);
    for (let j = 0; j < pos.length; j += 3) {
      const x = pos[j] - offset[0], y = pos[j + 1] - offset[1], z = pos[j + 2] - offset[2];
      if (zUp) { out[j] = x; out[j + 1] = y; out[j + 2] = z; } else { out[j] = x; out[j + 1] = z; out[j + 2] = -y; }
    }
    return out;
  };
  const mesh = (pos, idx, mat) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    return new THREE.Mesh(g, mat);
  };
  const group = new THREE.Group();
  let triangles = 0;
  if (perElement) {
    for (const p of pieces) {
      const o = mesh(toOut(p.pos), p.idx, material(p));
      const d = describe?.(p.m, p.id) || {};
      o.name = d.name || `#${p.id}`;
      if (d.extras) o.userData = d.extras;
      group.add(o);
      triangles += p.idx.length / 3;
    }
  } else {
    const byMat = new Map();
    for (const p of pieces) { const mt = material(p); if (!byMat.has(mt)) byMat.set(mt, []); byMat.get(mt).push(p); }
    for (const [mt, list] of byMat) {
      let nv = 0, ni = 0;
      for (const p of list) { nv += p.pos.length; ni += p.idx.length; }
      const pos = new Float64Array(nv), idx = new Uint32Array(ni);
      let ov = 0, oi = 0;
      for (const p of list) {
        pos.set(p.pos, ov);
        for (let j = 0; j < p.idx.length; j++) idx[oi + j] = p.idx[j] + ov / 3;
        ov += p.pos.length; oi += p.idx.length;
      }
      group.add(mesh(toOut(pos), idx, mt));
      triangles += ni / 3;
    }
  }
  group.userData = { vispectaOffset: offset, upAxis: zUp ? 'Z' : 'Y' };
  return { group, triangles, elements: pieces.length, offset };
}
