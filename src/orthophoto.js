// An orthophoto (GeoTIFF picture) in the view: a flat textured quad at its map position, kept with the
// DWG/DXF drawings as a 2D base in plan. Like a flat drawing it lies at a level of its own (default:
// under the models). Map coordinates go into the project's system when one is chosen, then through
// the models' map conversion (inverse IfcMapConversion) when they have one.
// Draped (#178): shown on every terrain it covers instead of flat. The terrain's own geometry gets a
// texture coordinate per vertex (its map position, back into the picture's system), and a second mesh
// with the picture is drawn on it. Display only: the IFC, sections and drawings are unchanged.
import * as THREE from 'three';
import { converter } from './crs.js';

let uid = 1;

// shortcut: a fixed total for all orthophotos open at once (#251); measure real GPU memory if users hit it
export const ORTHO_BUDGET = 64e6;

/** The texture side for the next orthophoto when usedPx pixels are already open: the rest of the budget, 1024–gpuMax. */
export function orthoMaxSize(usedPx, gpuMax = 4096) {
  return Math.min(gpuMax, 4096, Math.max(1024, Math.floor(Math.sqrt(Math.max(0, ORTHO_BUDGET - usedPx)))));
}

export class Orthophoto {
  /** data: what readOrthophoto (raster.js) returns. */
  constructor(viewer, name, data) {
    this.uid = `o${uid++}`;
    this.ortho = true;
    this.viewer = viewer;
    this.name = name;
    this.data = data;
    this.visible = true;
    this.onTop = false;
    this.unit = 1;
    this.flat = true;
    this.layers = []; // as a drawing has: none, so the drawing code (measure snap, projects) passes over it
    this.level = null; // m, IFC; null: the lowest point of the models
    this.opacity = 1;
    this.groupName = null; // pictures in the same group share height, opacity and draping
    this.drape = true; // on the terrains it covers; flat where there is none
    this.drapes = []; // [bucket geometry, overlay mesh] on terrains
    this.group = new THREE.Group();
    this.group.name = `orthophoto ${name}`;
    this.group.matrixAutoUpdate = false;
    viewer.scene.add(this.group);
    const tex = new THREE.DataTexture(data.rgba, data.w, data.h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = viewer.renderer?.capabilities?.getMaxAnisotropy?.() || 1;
    tex.needsUpdate = true;
    this.texture = tex;
    this.material = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: !!data.alpha, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    // the drape: the picture by the per-vertex attribute uvName of the terrain, nothing outside it
    this.uvName = `ortho_${this.uid}`;
    this.drapeMaterial = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: !!data.alpha, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.drapeMaterial.onBeforeCompile = (sh) => {
      sh.vertexShader = `attribute vec2 ${this.uvName};\n${sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = ${this.uvName};`)}`;
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'if (any(lessThan(vMapUv, vec2(0.0))) || any(greaterThan(vMapUv, vec2(1.0)))) discard;\n#include <map_fragment>');
    };
    this.drapeMaterial.customProgramCacheKey = () => this.uvName;
    this.mesh = null;
    this.build();
  }
  /** (Re)builds the quad: after a change of level, coordinate system or the models. */
  build() {
    const v = this.viewer;
    if (this.mesh) { this.group.remove(this.mesh); this.mesh.geometry.dispose(); }
    const conv = this.data.crs && v.projectCrs ? converter(this.data.crs, v.projectCrs) : null;
    const toIfc = v.mapToIfcMatrix?.() || null;
    this.placement = toIfc ? 'map' : 'raw';
    const pts = this.data.corners.map(([e, n]) => {
      const [x, y] = conv ? conv(e, n) : [e, n];
      return new THREE.Vector3(x, y, 0).applyMatrix4(toIfc || new THREE.Matrix4());
    });
    const box = v.sceneBox({ visibleOnly: false, clouds: false });
    const z = this.level ?? (box.isEmpty() ? 0 : v.toIfc(box.min.clone()).z);
    this.levelShown = z;
    // corners relative to the first, so the numbers on the GPU stay small; texture row 0 is the top
    const O = pts[0];
    const pos = new Float32Array(pts.flatMap((p) => [p.x - O.x, p.y - O.y, 0]));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    g.setIndex([0, 3, 1, 1, 3, 2]);
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.raycast = () => {};
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    // IFC (Z up, relative to the first corner at height z) -> viewer
    this.toIfc = toIfc;
    this.ifcToWorld = (v.referenceMatrix || new THREE.Matrix4()).clone().multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
    this.group.matrix.copy(this.ifcToWorld).multiply(new THREE.Matrix4().makeTranslation(O.x, O.y, z));
    this.group.matrixWorldNeedsUpdate = true;
    this.group.updateMatrixWorld(true);
    this.#buildDrapes(conv && converter(v.projectCrs, this.data.crs));
    this.group.visible = this.visible;
    v.invalidate?.();
  }
  /** Puts the picture on the terrains it covers (model.terrain), and hides the flat quad when it is on one. */
  #buildDrapes(back) {
    for (const [g, o] of this.drapes) { o.parent?.remove(o); g.deleteAttribute(this.uvName); }
    this.drapes = [];
    const terrains = this.drape ? this.viewer.models.filter((m) => m.terrain) : [];
    if (terrains.length) {
      // viewer -> IFC -> map coordinates (project system): the inverse of the quad's placement (build)
      const toMap = new THREE.Matrix4().copy(this.ifcToWorld).multiply(this.toIfc || new THREE.Matrix4()).invert();
      const [c0, c1, , c3] = this.data.corners;
      const ex = [c1[0] - c0[0], c1[1] - c0[1]], ey = [c3[0] - c0[0], c3[1] - c0[1]], det = ex[0] * ey[1] - ex[1] * ey[0];
      const p = new THREE.Vector3(), M = new THREE.Matrix4();
      for (const m of terrains) {
        m.group.updateMatrixWorld(true);
        for (const b of m.buckets) {
          if (b.inst) continue; // (repeated objects on a terrain model are not draped)
          M.copy(toMap).multiply(b.mesh.matrixWorld);
          const P = b.geometry.getAttribute('position'), uv = new Float32Array(P.count * 2);
          let inside = false;
          for (let i = 0; i < P.count; i++) {
            p.fromBufferAttribute(P, i).applyMatrix4(M);
            const [e, n] = back ? back(p.x, p.y) : [p.x, p.y];
            const dx = e - c0[0], dy = n - c0[1];
            const u = (dx * ey[1] - dy * ey[0]) / det, w = (ex[0] * dy - ex[1] * dx) / det;
            uv[i * 2] = u; uv[i * 2 + 1] = w;
            if (u >= 0 && u <= 1 && w >= 0 && w <= 1) inside = true;
          }
          if (!inside) continue;
          b.geometry.setAttribute(this.uvName, new THREE.BufferAttribute(uv, 2));
          const o = new THREE.Mesh(b.geometry, this.drapeMaterial);
          o.raycast = () => {};
          o.userData.drape = true;
          o.userData.ortho = this;
          o.visible = this.visible && !m.heightColors; // height colours chosen on the terrain win over the picture
          b.mesh.add(o);
          this.drapes.push([b.geometry, o]);
        }
      }
    }
    this.mesh.visible = !this.drapes.length;
  }
  setVisible(b) { this.visible = b; this.group.visible = b; for (const [, o] of this.drapes) o.visible = b && !o.parent?.userData.model?.heightColors; this.viewer.invalidate?.(); }
  setLevel(z) { this.level = Number.isFinite(z) ? z : null; this.build(); }
  setOpacity(o) {
    this.opacity = Math.min(1, Math.max(0.05, +o || 1));
    this.material.opacity = this.opacity;
    this.material.transparent = !!this.data.alpha || this.opacity < 1;
    this.material.needsUpdate = true;
    this.drapeMaterial.opacity = this.opacity;
    this.drapeMaterial.transparent = this.material.transparent;
    this.drapeMaterial.needsUpdate = true;
    this.viewer.invalidate?.();
  }
  setUnit() {}
  setOnTop() {}
  setLayer() {}
  getBox() {
    if (!this.mesh) return new THREE.Box3();
    this.mesh.geometry.computeBoundingBox();
    return this.mesh.geometry.boundingBox.clone().applyMatrix4(this.group.matrixWorld);
  }
  /** On the terrains (true) or flat at its level. */
  setDrape(on) { this.drape = !!on; this.build(); }
  dispose() {
    this.drape = false;
    this.#buildDrapes(null);
    this.drapeMaterial.dispose();
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.viewer.scene.remove(this.group);
    this.viewer.invalidate?.();
  }
}
