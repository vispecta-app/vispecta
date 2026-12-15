// An orthophoto (GeoTIFF picture) in the view: a flat textured quad at its map position, kept with the
// DWG/DXF drawings as a 2D base in plan. Like a flat drawing it lies at a level of its own (default:
// under the models). Map coordinates go into the project's system when one is chosen, then through
// the models' map conversion (inverse IfcMapConversion) when they have one.
import * as THREE from 'three';
import { converter } from './crs.js';

let uid = 1;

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
    this.groupName = null; // pictures in the same group share height and opacity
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
    this.group.matrix.copy(v.referenceMatrix || new THREE.Matrix4())
      .multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1))
      .multiply(new THREE.Matrix4().makeTranslation(O.x, O.y, z));
    this.group.matrixWorldNeedsUpdate = true;
    this.group.updateMatrixWorld(true);
    this.group.visible = this.visible;
    v.invalidate?.();
  }
  setVisible(b) { this.visible = b; this.group.visible = b; this.viewer.invalidate?.(); }
  setLevel(z) { this.level = Number.isFinite(z) ? z : null; this.build(); }
  setOpacity(o) {
    this.opacity = Math.min(1, Math.max(0.05, +o || 1));
    this.material.opacity = this.opacity;
    this.material.transparent = !!this.data.alpha || this.opacity < 1;
    this.material.needsUpdate = true;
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
  dispose() {
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.viewer.scene.remove(this.group);
    this.viewer.invalidate?.();
  }
}
