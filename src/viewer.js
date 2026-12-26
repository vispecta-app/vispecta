// three.js scene: camera, navigation, lights, picking and section planes.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sectionFill, RENDER_STYLES } from './model.js';
import { bucketBox } from './ifc-geometry.js';
import { CutOutline } from './cutlines.js';
import { converter, fitSimilarity } from './crs.js';
import { selectInVolume } from './boxselect.js';
import { moveMatrix } from './move.js';
import { MAX_TILT, tiltAngles, tiltVector } from './planetilt.js';

/** Is a matrix the identity (to a micrometre in metres)? */
const nearIdentity = (m) => m.elements.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-6);

// IFC (Z up) <-> three.js (Y up)
const Y_UP = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
const Z_UP = Y_UP.clone().invert();
// an idle view is drawn again after this long anyway, in case a change asked for no frame
const IDLE_REDRAW_MS = 5000;
// a camera that moved less than this has not moved: 1e-5 of its distance to the target (about a
// hundredth of a pixel), and a turn of about 1e-5 rad (1 − |q·q'|)
const CAM_EPS_REL = 1e-5;
const CAM_EPS_ROT = 1e-11;
// at most one frame per this long (rAF runs at the screen's rate; 120 Hz screens get every second one)
const MIN_FRAME_MS = 10;

// Lighting (#344): presets for the directional lights (the hemisphere light is the ambient level)
export const LIGHT_PRESETS = {
  two: { sun: 1.6, fill: 0.5, dir: [0.6, 1, 0.4] }, // the light Vispecta always had
  head: { sun: 1.8, fill: 0, dir: null }, // from the camera
  top: { sun: 1.8, fill: 0, dir: [0, 1, 0] },
};
export const LIGHTING_DEFAULTS = { preset: 'two', intensity: 1, ambient: 1, ao: false, shadow: false, antialias: true };
// direction of the light that casts the ground shadow: nearly straight down, so the shadow lies under the objects
const SHADOW_DIR = new THREE.Vector3(0.25, 1, 0.15).normalize();

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** The axes of a box turned by `angle` (radians, counter-clockwise seen from above) about the vertical. */
export const boxAxes = (angle) => [new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle)), new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle))];

/** The six planes (min, max per axis) that keep the inside of a box {center, half, angle} (#324). */
export function boxPlanes({ center, half, angle = 0 }) {
  const out = [];
  boxAxes(angle).forEach((a, i) => {
    const c = center.dot(a), hl = half.getComponent(i), axis = 'xyz'[i];
    out.push({ axis, axisVec: a, boxPart: 'min', plane: new THREE.Plane(a.clone(), hl - c) });
    out.push({ axis, axisVec: a, boxPart: 'max', plane: new THREE.Plane(a.clone().negate(), c + hl) });
  });
  return out;
}

export class Viewer extends EventTarget {
  /** `antialias`: multisampling of the canvas, fixed when the renderer is made (#344). */
  constructor(container, { antialias = true } = {}) {
    super();
    this.antialias = antialias;
    this.container = container;
    this.models = [];
    this.renderStyle = 'shaded'; // #321
    this.background = null; // #321: null = the theme's
    this.clouds = []; // point clouds (#27)
    this.projectCrs = null; // the project's map coordinate system, e.g. 'EPSG:25832' (#107)
    this.displayCrs = []; // up to two more systems coordinates are also shown and exported in (#229)
    this.exportCrs = null; // the system map coordinates are exported in (DXF plan outline, LandXML); null = as they are (#229)

    // No preserveDrawingBuffer (it costs on many GPUs, most on phones): everything that reads the
    // canvas – screenshot, issue snapshots, view thumbnails – renders a frame right before reading.
    const renderer = new THREE.WebGLRenderer({ antialias });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.localClippingEnabled = false;
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 20000);
    this.camera.position.set(20, 15, 20);
    this.perspCamera = this.camera;
    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
    this.isOrtho = false;
    this.orthoHeight = 20; // visible height in metres in orthographic mode

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.001;
    this.controls.maxDistance = Infinity;
    // Navigation: left = pan (Shift/Ctrl+left = rotate), middle/wheel button = rotate,
    // right = rotate, wheel = zoom towards the surface under the cursor (handled below).
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.sceneRadius = 10;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.6, 1, 0.4);
    this.scene.add(sun);
    this.sun = sun;
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-0.5, 0.3, -0.8);
    this.scene.add(fill);
    this.fill = fill;
    // Ground shadow (#344): a light without intensity casts it onto a shadow-only plane under the
    // models. Its map depends on the models, not on the camera, so it is drawn again only in still frames.
    this.lighting = { ...LIGHTING_DEFAULTS, antialias };
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.shadowLight = new THREE.DirectionalLight(0xffffff, 0);
    this.shadowLight.shadow.mapSize.setScalar(Math.min(4096, renderer.capabilities.maxTextureSize));
    this.shadowLight.shadow.bias = -0.0005;
    this.scene.add(this.shadowLight, this.shadowLight.target);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.3 }));
    this.ground.receiveShadow = true;
    this.ground.visible = false;
    this.ground.raycast = () => {}; // never picked or measured
    this.scene.add(this.ground);
    this.movingUntil = 0; // effects (#344) are left out of frames until then: the camera moves

    this.modelRoot = new THREE.Group();
    this.scene.add(this.modelRoot);
    this.helpers = new THREE.Group();
    this.scene.add(this.helpers);

    this.highlightMaterial = new THREE.MeshLambertMaterial({
      color: 0xff9f1a,
      emissive: 0x663a00,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });

    // Section planes
    this.planes = []; // {id, plane, axis, helper, enabled}
    this.cutlines = new CutOutline(this); // hatched cut faces and their outline (#37, #68)
    this.planeSeq = 1;
    this.areaPlanes = []; // the active work area (#324): crops the view, without cut faces
    this.showPlaneHelpers = false; // the planes as see-through sheets: off unless chosen in the settings

    this.raycaster = new THREE.Raycaster();
    this.#bindPointer();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.renderHooks = []; // functions called every frame after rendering (e.g. measurement labels)
    this.beforeRenderHooks = []; // called before every frame, screenshots too (e.g. annotations keep their size on screen)
    this.dblclickCenters = true;
    // Render on demand: a frame is drawn while the camera moves, for a short while after any input
    // or invalidate() – models and clouds ask for it themselves when their look changes – and
    // otherwise every few seconds as a safety net. An idle view costs no GPU time, which matters for
    // large models (fans, battery).
    this.dirtyUntil = 0;
    let lastRender = 0;
    // The camera of the last frame. A camera at rest is compared with a tolerance: the controls
    // recompute its position from angles on every update, and for most resting cameras that flips
    // the last bits back and forth (1e-14 m) – compared exactly, the view was drawn without end.
    const lastPos = new THREE.Vector3(Infinity, Infinity, Infinity);
    const lastQuat = new THREE.Quaternion();
    let lastOrtho = 0;
    const camMoved = () => {
      const c = this.camera, o = this.isOrtho ? this.orthoHeight : -1;
      const eps = CAM_EPS_REL * Math.max(1e-3, c.position.distanceTo(this.controls.target), this.isOrtho ? this.orthoHeight : 0);
      return c.position.distanceToSquared(lastPos) > eps * eps
        || 1 - Math.abs(c.quaternion.dot(lastQuat)) > CAM_EPS_ROT
        || Math.abs(o - lastOrtho) > eps;
    };
    const loop = (now = performance.now()) => {
      requestAnimationFrame(loop);
      const moved = this.controls.update();
      // at most about 60 frames a second, also on 120 Hz screens: a heavy model at 120 frames keeps
      // the GPU at its limit and the view lags behind the mouse (Chrome draws at the screen's rate,
      // Safari at 60)
      if (now - lastRender < MIN_FRAME_MS) return;
      const camMove = moved || camMoved();
      if (camMove) {
        // like point thinning: effects come back in one more frame once the camera has stood 200 ms
        this.movingUntil = now + 200;
        clearTimeout(this._stillTimer);
        this._stillTimer = setTimeout(() => this.invalidate(), 220);
      }
      if (!camMove && now > this.dirtyUntil && now - lastRender < IDLE_REDRAW_MS) return;
      lastPos.copy(this.camera.position);
      lastQuat.copy(this.camera.quaternion);
      lastOrtho = this.isOrtho ? this.orthoHeight : -1;
      lastRender = now;
      this.#updateClip();
      if (this.split) this.#renderSplit(now, camMove);
      this.renderFrame();
      for (const fn of this.renderHooks) fn();
    };
    const wake = () => this.invalidate(400);
    for (const ev of ['pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'input', 'change', 'click']) {
      window.addEventListener(ev, wake, { capture: true, passive: true });
    }
    // Moving the mouse redraws only over the 3D view (hover, snapping, labels) or while a button is
    // held (dragging a slider or a window): not for every movement over the panels and menus.
    window.addEventListener('pointermove', (e) => { if (e.buttons || container.contains(e.target)) wake(); }, { capture: true, passive: true });
    loop();
  }

  /** Asks for the view to be drawn again (for `ms` milliseconds, e.g. while something loads). */
  invalidate(ms = 100) {
    this.dirtyUntil = Math.max(this.dirtyUntil, performance.now() + ms);
  }

  resize() {
    const w = Math.round((this.container.clientWidth || 1) * (this.split ? 0.5 : 1));
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.invalidate?.();
    this.perspCamera.aspect = w / h;
    this.perspCamera.updateProjectionMatrix();
    this.#updateOrthoFrustum();
  }

  /** Field of view of the perspective camera (also used to size the orthographic view). */
  get fov() { return this.perspCamera.fov; }

  #updateOrthoFrustum() {
    const c = this.orthoCamera;
    const aspect = (this.renderer.domElement.clientWidth || 1) / (this.container.clientHeight || 1);
    const h = this.orthoHeight / 2;
    c.left = -h * aspect; c.right = h * aspect; c.top = h; c.bottom = -h;
    const r = Math.max(this.sceneRadius * 20, 2000);
    c.near = -r; c.far = r; // negative near: nothing is clipped behind the camera
    c.zoom = 1;
    c.updateProjectionMatrix();
  }

  /** Switches between perspective and orthographic (parallel) projection, keeping the view. */
  setOrthographic(on) {
    if (on === this.isOrtho) return;
    const from = this.camera;
    const to = on ? this.orthoCamera : this.perspCamera;
    const target = this.controls.target;
    const tan = Math.tan((this.fov * Math.PI) / 360);
    to.position.copy(from.position);
    to.quaternion.copy(from.quaternion);
    to.up.copy(from.up);
    if (on) {
      this.orthoHeight = Math.max(0.5, 2 * from.position.distanceTo(target) * tan);
    } else {
      // place the perspective camera so the model appears the same size
      const dir = from.position.clone().sub(target).normalize();
      to.position.copy(target).addScaledVector(dir, Math.max(0.5, this.orthoHeight / (2 * tan)));
    }
    this.camera = to;
    this.controls.object = to;
    this.isOrtho = on;
    this.#updateOrthoFrustum();
    this.controls.update();
    this.dispatchEvent(new Event('camera'));
  }

  setOrthoHeight(h) { this.orthoHeight = Math.max(0.02, h); this.#updateOrthoFrustum(); }

  /** Visible height (orthographic) for a bounding size. */
  #fitOrtho(size) {
    if (!this.isOrtho) return;
    this.orthoHeight = Math.max(size, 0.5) * 1.1;
    this.#updateOrthoFrustum();
  }

  // ---------------------------------------------------------------- models
  addModel(model) {
    // The first model defines the coordinate system; the following models are moved
    // so they lie correctly relative to it (federation).
    if (!this.referenceMatrix) {
      this.referenceMatrix = model.coordMatrix.clone();
      this.referenceModel = model;
    }
    this.#place(model);
    this.models.push(model);
    this.modelRoot.add(model.group);
    model.onChange = () => this.invalidate(100); // a change of its look is drawn, whatever caused it
    model.setSelection([], this.highlightMaterial);
    model.setRenderStyle?.(this.renderStyle);
    for (const c of this.clouds) this.placeCloud(c); // the model may bring the map conversion (#27)
    this.#updateSceneRadius();
    this.invalidate(1000);
  }

  // ---------------------------------------------------------- point clouds (#27)
  /**
   * Adds a point cloud. Its points are in its own coordinates: either the IFC coordinates of the
   * models, or map coordinates (UTM, DKS …) that the models' IfcMapConversion turns into IFC
   * coordinates. placeCloud picks whichever lands nearer the models. Without models, the first
   * cloud defines the coordinate system.
   */
  addCloud(cloud) {
    this.#cloudToProject(cloud);
    if (!this.referenceMatrix) {
      const [x, y, z] = cloud.origin;
      this.referenceMatrix = new THREE.Matrix4().makeTranslation(-x, -z, y); // IFC (x, y, z) -> viewer (x, z, -y), at the origin
    }
    this.clouds.push(cloud);
    this.modelRoot.add(cloud.points);
    cloud.onChange = () => this.invalidate(100);
    cloud.setPointSize(cloud.pointSize, this.renderer.getPixelRatio());
    this.placeCloud(cloud);
    this.#updateSceneRadius();
    this.invalidate(500);
  }

  removeCloud(cloud) {
    this.clouds = this.clouds.filter((c) => c !== cloud);
    cloud.dispose();
    if (!this.models.length && !this.clouds.length) { this.referenceMatrix = null; this.referenceModel = null; }
    this.#updateSceneRadius();
    this.invalidate(300);
  }

  /** The IfcMapConversion used for map coordinates: of the reference model, else of any model. */
  /** The model whose IfcMapConversion is used for map coordinates, or null. */
  mapModel() { return this.#mapModel(); }

  /**
   * The map coordinates of exports (#229): {crs, f}, where f(e, n) -> [e, n] converts from the map coordinates
   * mapToIfcMatrix() works in into the chosen export system; f is null when they stay as they are.
   */
  exportConverter() {
    const mm = this.mapModel();
    const from = this.projectCrs || mm?.crs || mm?.georef?.map?.crs || null;
    const f = this.exportCrs && from && this.exportCrs !== from ? converter(from, this.exportCrs) : null;
    return f ? { crs: this.exportCrs, f } : { crs: from, f: null };
  }

  /** Map coordinates (E, N, H in metres) -> IFC coordinates, as a matrix; null without a map conversion. */
  mapToIfcMatrix() {
    // with a project coordinate system (#107): its map coordinates -> the reference model's IFC
    // coordinates. A reference model in another system is converted with a fitted similarity.
    const r = this.referenceModel;
    if (this.projectCrs && r && r.crs && r.crs !== this.projectCrs) {
      const fit = this.#fitModel(r);
      if (fit) return fit.S.clone().multiply(this.ifcToMapOf(r)).invert();
    }
    const mm = this.#mapModel();
    if (!mm) return this.projectCrs && (this.models.length || this.clouds.length) ? new THREE.Matrix4() : null;
    return this.#mapToIfcOf(mm);
  }

  /** A model's IFC coordinates (m) -> its map coordinates (m): its IfcMapConversion, or as they are. */
  ifcToMapOf(m) {
    return m.georef?.map ? this.#mapToIfcOf(m).invert() : new THREE.Matrix4();
  }

  #mapToIfcOf(mm) {
    const m = mm.georef.map, ls = mm.lengthScale || 1;
    const k = ls / (m.scale * m.mapScale), t = ls / m.scale;
    return new THREE.Matrix4().set(
      k * m.a, k * m.b, 0, -t * (m.a * m.eastings + m.b * m.northings),
      -k * m.b, k * m.a, 0, -t * (-m.b * m.eastings + m.a * m.northings),
      0, 0, k, -t * m.height,
      0, 0, 0, 1);
  }

  #mapModel() {
    if (this.referenceModel?.georef?.map) return this.referenceModel;
    return this.models.find((m) => m.georef?.map) || null;
  }

  /** Places a cloud (see addCloud). Returns the distance (m) between the cloud and the models, or null. */
  /**
   * A cloud with a known coordinate system (#107): its points converted into the project's system
   * (point by point), or back into its own when the project has none.
   */
  #cloudToProject(cloud) {
    if (!cloud.crs) return;
    const want = this.projectCrs || cloud.crs, have = cloud.dataCrs || cloud.crs;
    if (have === want) return;
    const conv = converter(have, want);
    if (!conv) return;
    cloud.reproject(conv);
    cloud.dataCrs = want;
  }

  placeCloud(cloud) {
    this.#cloudToProject(cloud);
    const toViewer = new THREE.Matrix4().copy(this.referenceMatrix || new THREE.Matrix4())
      .multiply(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)); // IFC (Z up) -> viewer (Y up)
    const [ox, oy, oz] = cloud.origin;
    const raw = new THREE.Matrix4().makeTranslation(ox, oy, oz); // source = IFC coordinates
    const candidates = [['raw', raw]];
    const toIfc = this.mapToIfcMatrix(); // map (e, n, h) -> IFC project coordinates (m): inverse IfcMapConversion
    if (toIfc) candidates.push(['map', toIfc.multiply(raw)]);
    // a cloud in a known system with a project system (#107): map coordinates, not a guess
    if (this.projectCrs && cloud.crs && toIfc) candidates.shift();
    // the models' extent, in IFC coordinates
    const box = this.sceneBox({ visibleOnly: false, clouds: false });
    const center = box.isEmpty() ? null : this.toIfc(box.getCenter(new THREE.Vector3()));
    let best = candidates[0], bestD = Infinity;
    for (const c of candidates) {
      const o = new THREE.Vector3(0, 0, 0).applyMatrix4(c[1]); // the cloud's origin in IFC coordinates
      const d = center ? Math.hypot(o.x - center.x, o.y - center.y) : 0;
      if (d < bestD) { best = c; bestD = d; }
    }
    cloud.placement = best[0];
    cloud.toIfcMatrix = best[1].clone(); // the cloud's own coordinates -> IFC (terrain, #45)
    cloud.points.matrix.multiplyMatrices(toViewer, best[1]);
    cloud.points.matrixWorldNeedsUpdate = true;
    cloud.points.updateMatrixWorld(true);
    // distance between the cloud's centre and the models (for the warning about far apart data, #28)
    if (!center) return null;
    const cb = cloud.getBox();
    const cc = this.toIfc(cb.getCenter(new THREE.Vector3()));
    const size = box.getSize(new THREE.Vector3()).length() / 2 + cb.getSize(new THREE.Vector3()).length() / 2;
    return Math.max(0, Math.hypot(cc.x - center.x, cc.y - center.y) - size);
  }

  // ------------------------------------------------- coordinate systems (#107)
  /** Model geometry coordinates -> its IFC coordinates (m, Z up). */
  #localToIfc(m) {
    const f = m.unitFix || 1;
    return Z_UP.clone().multiply(m.coordMatrix.clone().invert()).multiply(new THREE.Matrix4().makeScale(f, f, f));
  }

  /** The model's extent in its map coordinates: [x0, y0, x1, y1], or null. */
  #mapExtent(m) {
    const L = this.#localToIfc(m), M = this.ifcToMapOf(m);
    const box = new THREE.Box3();
    for (const b of m.buckets) box.union(bucketBox(b));
    const out = [Infinity, Infinity, -Infinity, -Infinity], v = new THREE.Vector3();
    const add = () => { out[0] = Math.min(out[0], v.x); out[1] = Math.min(out[1], v.y); out[2] = Math.max(out[2], v.x); out[3] = Math.max(out[3], v.y); };
    if (!box.isEmpty()) for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) { v.set(x, y, z).applyMatrix4(L).applyMatrix4(M); add(); }
    // alignments (IFC coordinates): a model may hold nothing else
    for (const al of m.alignments || []) for (const [x, y] of al.poly0 || al.poly) { v.set(x, y, 0).applyMatrix4(M); add(); }
    return out[0] <= out[2] ? out : null;
  }

  /** The similarity from the model's map system into the project's, fitted over its extent (and the converter). */
  #fitModel(m) {
    const conv = converter(m.crs, this.projectCrs);
    const ext = conv && this.#mapExtent(m);
    if (!ext) return null;
    const fit = fitSimilarity(conv, ext);
    const S = new THREE.Matrix4().set(fit.a, -fit.b, 0, fit.tx, fit.b, fit.a, 0, fit.ty, 0, 0, 1, 0, 0, 0, 0, 1);
    return { conv, S, residual: fit.residual, scale: Math.hypot(fit.a, fit.b), rotation: Math.atan2(fit.b, fit.a) };
  }

  /**
   * Places every model, cloud and alignment for the project coordinate system (#107). A model in
   * another system gets a similarity transform (model.crsT); where that is off by more than half a
   * millimetre somewhere in the model, its vertices are converted one by one as well. Returns
   * [{model, from, residual, warped}] for the models that are converted.
   */
  applyCrs() {
    const out = [];
    for (const m of this.models) { m.crsT = null; m.crsInfo = null; }
    const P = this.projectCrs ? this.mapToIfcMatrix() : null;
    for (const m of this.models) {
      let exact = null;
      if (P && m.crs && this.projectCrs && m.crs === this.projectCrs) {
        // the same system, but maybe another map conversion than the frame: placed by its georeference
        const T = P.clone().multiply(this.ifcToMapOf(m));
        if (m !== this.referenceModel && !nearIdentity(T)) m.crsT = T;
      } else if (P && m.crs && this.projectCrs) {
        const fit = this.#fitModel(m);
        if (fit) {
          const Mb = this.ifcToMapOf(m);
          const T = P.clone().multiply(fit.S).multiply(Mb);
          // the reference model defines the IFC frame: its similarity is the identity by construction
          if (m !== this.referenceModel) m.crsT = T;
          const v = new THREE.Vector3();
          exact = (x, y, z) => {
            v.set(x, y, z).applyMatrix4(Mb);
            const [u, w] = fit.conv(v.x, v.y);
            return v.set(u, w, v.z).applyMatrix4(P);
          };
          m.crsInfo = { from: m.crs, to: this.projectCrs, residual: fit.residual, scale: fit.scale, rotation: fit.rotation, warped: fit.residual > 5e-4 };
          out.push({ model: m, ...m.crsInfo });
        }
      }
      // vertices: converted one by one where the similarity is not exact enough
      if (exact && m.crsInfo.warped) {
        const L = this.#localToIfc(m), T = m.crsT || new THREE.Matrix4();
        const back = L.clone().invert().multiply(T.clone().invert());
        const q = new THREE.Vector3();
        m.warpPositions((x, y, z) => { q.set(x, y, z).applyMatrix4(L); const e = exact(q.x, q.y, q.z); e.applyMatrix4(back); return [e.x, e.y, e.z]; });
      } else if (m.warped) m.warpPositions(null);
      // a move by hand (#326), in project IFC coordinates after any conversion
      const U = m.move ? moveMatrix(m.move) : null;
      // alignments: their points in project IFC coordinates (the stationing stays as designed)
      for (const al of m.alignments || []) {
        al.poly0 ||= al.poly.map((p) => p.slice());
        const T = m.crsT, v = new THREE.Vector3();
        al.poly = exact ? al.poly0.map(([x, y]) => { const e = exact(x, y, 0); return [e.x, e.y]; })
          : T ? al.poly0.map(([x, y]) => { v.set(x, y, 0).applyMatrix4(T); return [v.x, v.y]; })
            : al.poly0.map((p) => p.slice());
        if (U) al.poly = al.poly.map(([x, y]) => { v.set(x, y, 0).applyMatrix4(U); return [v.x, v.y]; });
        // heights: the vertical profile moves with the model (a map conversion's height)
        const dz = (exact ? exact(0, 0, 0).z : T ? T.elements[14] : 0) + (U ? U.elements[14] : 0);
        for (const vs of al.vertical || []) { vs.h00 ??= vs.h0; vs.h0 = vs.h00 + dz; }
      }
      if (U) m.crsT = U.multiply(m.crsT || new THREE.Matrix4());
      this.#place(m);
    }
    for (const c of this.clouds) this.placeCloud(c);
    this.modelRoot.updateMatrixWorld(true);
    this.#updateSceneRadius();
    this.invalidate(500);
    this.dispatchEvent(new Event('crschanged'));
    return out;
  }

  /** Group matrix of a model: from its own coordinates into those of the reference model. */
  #place(model) {
    const f = model.unitFix || 1;
    const mat = model.group.matrix.copy(this.referenceMatrix);
    // a model in another map coordinate system (#107): IFC -> its map -> project map -> project IFC
    if (model.crsT) mat.multiply(Y_UP).multiply(model.crsT).multiply(Z_UP);
    mat.multiply(model.coordMatrix.clone().invert());
    if (f !== 1) mat.multiply(new THREE.Matrix4().makeScale(f, f, f));
    model.group.matrixWorldNeedsUpdate = true;
  }

  /**
   * Corrects the length unit of a model (f = 1000: the file says millimetres but the coordinates are
   * metres). When the model defines the coordinate system, the other models are placed again.
   */
  setUnitFix(model, f) {
    model.setUnitFix(f);
    if (model === this.referenceModel) {
      this.referenceMatrix = model.coordMatrix.clone();
      for (const m of this.models) this.#place(m);
    } else {
      this.#place(model);
    }
    for (const c of this.clouds) this.placeCloud(c);
    this.modelRoot.updateMatrixWorld(true);
    this.#updateSceneRadius();
    this.dispatchEvent(Object.assign(new Event('modelmoved'), { model }));
  }

  #updateSceneRadius() {
    const box = this.sceneBox({ visibleOnly: false });
    this.sceneRadius = box.isEmpty() ? 10 : Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1);
  }

  /** Swaps a model for a new version of it (e.g. after a Python script), keeping its position in the list and its look. */
  replaceModel(oldModel, newModel) {
    const idx = this.models.indexOf(oldModel);
    if (oldModel.unitFix !== 1) newModel.setUnitFix(oldModel.unitFix);
    if (oldModel === this.referenceModel) this.referenceModel = newModel;
    this.addModel(newModel);
    this.models.pop();
    this.models.splice(idx < 0 ? this.models.length : idx, 0, newModel);
    if (oldModel.overrideColor) newModel.setColor(oldModel.overrideColor);
    if (oldModel.opacity !== 1) newModel.setOpacity(oldModel.opacity);
    newModel.alias = oldModel.alias;
    newModel.move = oldModel.move || null; // a move by hand stays (#326)
    newModel.groupId = oldModel.groupId;
    newModel.setGroupHidden(!!oldModel.groupHidden);
    newModel.setVisible(oldModel.ownVisible !== false);
    if (idx >= 0) this.removeModel(oldModel);
  }

  removeModel(model) {
    this.models = this.models.filter((m) => m !== model);
    model.dispose();
    if (!this.models.length && !this.clouds.length) { this.referenceMatrix = null; this.referenceModel = null; }
    if (this.models.length || this.clouds.length) for (const c of this.clouds) this.placeCloud(c);
    this.#updateSceneRadius();
    this.invalidate(300);
    this.dispatchEvent(Object.assign(new Event('modelremoved'), { model }));
  }

  sceneBox({ visibleOnly = true, clouds = true } = {}) {
    const box = new THREE.Box3();
    for (const m of this.models) {
      if (visibleOnly && !m.visible) continue;
      box.union(m.getBox());
    }
    if (clouds) for (const c of this.clouds) if (!visibleOnly || c.visible) box.union(c.getBox());
    return box;
  }

  // ------------------------------------------------------------ camera
  /** `instant`: no flight, the camera is there now (for a snapshot right after, #334). */
  fitBox(box, { keepDirection = true, instant = false } = {}) {
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const dist = Math.max(size, 0.5) / (2 * Math.tan((this.fov * Math.PI) / 360)) * 1.1;
    this.#fitOrtho(size);
    let dir = new THREE.Vector3(1, 0.8, 1).normalize();
    if (keepDirection) {
      dir = this.camera.position.clone().sub(this.controls.target);
      if (dir.lengthSq() < 1e-8) dir.set(1, 0.8, 1);
      dir.normalize();
    }
    const pos = center.clone().add(dir.multiplyScalar(dist));
    if (!instant) return this.#animateTo(pos, center);
    this.#cancelFlight();
    this.camera.position.copy(pos);
    this.controls.target.copy(center);
    this.camera.lookAt(center);
    this.camera.updateMatrixWorld();
  }

  fitAll() { this.fitBox(this.sceneBox()); }

  setView(name) {
    const box = this.sceneBox();
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const dist = size / (2 * Math.tan((this.fov * Math.PI) / 360)) * 1.1;
    this.#fitOrtho(size);
    const dirs = {
      top: new THREE.Vector3(0, 1, 0.0001),
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      left: new THREE.Vector3(-1, 0, 0),
      right: new THREE.Vector3(1, 0, 0),
      iso: new THREE.Vector3(1, 0.8, 1),
    };
    const d = (dirs[name] || dirs.iso).clone().normalize();
    this.#animateTo(center.clone().add(d.multiplyScalar(dist)), center);
  }

  /** Animates the camera to a position looking at a target. */
  flyTo(pos, target) { this.#animateTo(pos, target); }

  /**
   * Turns the camera to look square-on at a face (#322): along the face normal, from the side the
   * camera is on, at the same distance; the point becomes the orbit pivot. point, normal: viewer
   * coordinates (as pick() gives them).
   */
  lookAtFace(point, normal) {
    const n = normal.clone().normalize();
    const cam = this.camera.position;
    if (n.dot(cam.clone().sub(point)) < 0) n.negate();
    if (this.orbitMode === 'free') {
      // keep the screen's up as far as it goes, so lookAt has an up that is not along the view
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion).projectOnPlane(n);
      if (up.lengthSq() > 1e-6) this.camera.up.copy(up.normalize());
    }
    this.#animateTo(point.clone().addScaledVector(n, Math.max(cam.distanceTo(point), 0.05)), point.clone());
  }

  /**
   * 'turntable' (OrbitControls, up stays up) or 'free' (trackball-like: rotates about the screen's
   * axes, so the model can be seen from any side; #322).
   */
  orbitMode = 'turntable';

  setOrbitMode(mode) {
    this.orbitMode = mode === 'free' ? 'free' : 'turntable';
    this.controls.enableRotate = this.orbitMode === 'turntable';
    if (this.orbitMode === 'turntable') {
      this.perspCamera.up.set(0, 1, 0);
      this.orthoCamera.up.set(0, 1, 0);
      this.controls.update(); // levels the horizon again
    }
  }

  /** True while a camera flight is running. */
  flying = false;

  #animateTo(pos, target) {
    const p0 = this.camera.position.clone();
    const t0 = this.controls.target.clone();
    const start = performance.now();
    const dur = 450;
    const id = ++this.#flight; // a newer flight or user input makes this one stop
    this.flying = true;
    const step = (now) => {
      if (id !== this.#flight) return;
      const k = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(p0, pos, e);
      this.controls.target.lerpVectors(t0, target, e);
      if (k < 1) requestAnimationFrame(step);
      else { this.controls.update(); this.flying = false; } // turned to the target before flying ends
    };
    requestAnimationFrame(step);
  }

  #flight = 0;
  #wheelNear = null; // {x, y, time, point}: the nearby depth of a wheel gesture over empty space (#227)

  #cancelFlight() { this.#flight++; this.flying = false; }

  // ------------------------------------------------------------ picking
  /**
   * The visible models seen from above, for the key plan of a section: {url (PNG data URL), x0, y0,
   * x1, y1 (its extent in IFC plan coordinates, metres)}, or null. Drawn without the sections, point
   * clouds and overlays, with the models' colours and hidden elements as they are shown. Kept until
   * the models or what is shown of them change, so a moving section costs nothing. cachedOnly: only
   * an image made already (null otherwise).
   */
  planImage(maxPx = 640, { cachedOnly = false } = {}) {
    const models = this.models.filter((m) => m.visible && m.elementIds.size);
    if (!models.length) return null;
    const sig = models.map((m) => {
      const e = m.group.matrixWorld.elements;
      return [m.uid, m.version, m.hidden.size, m.elementColor.size, m.elementOpacity.size, m.opacity, m.overrideColor?.getHex() ?? '', m.heightColors || '', e[12].toFixed(2), e[13].toFixed(2), e[14].toFixed(2)].join(':');
    }).join('|');
    if (this._plan?.sig === sig) return this._plan.img;
    if (cachedOnly) return null;
    // the extent in IFC coordinates
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const m of models) {
      const b = m.getBox();
      if (b.isEmpty()) continue;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const q = this.toIfc(new THREE.Vector3(x, y, z));
        x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
      }
    }
    if (!(x1 > x0) && !(y1 > y0)) return null;
    const pad = 0.02 * Math.max(x1 - x0, y1 - y0, 1);
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    const w = x1 - x0, h = y1 - y0;
    // drawn into a corner of the 3D view's own canvas (the shaders it uses are compiled already; a
    // render target of its own would compile them all again), read at once, and the view drawn again
    // before the browser shows anything
    const r = this.renderer, el = r.domElement, pr = r.getPixelRatio();
    const fit = Math.min(maxPx, el.width, el.height);
    const W = Math.max(8, Math.floor(w >= h ? fit : (fit * w) / h)), H = Math.max(8, Math.floor(h >= w ? fit : (fit * h) / w));
    // a camera looking straight down, its image axes along IFC x (right) and y (up)
    const o = this.fromIfc(0, 0, 0);
    const up = this.fromIfc(0, 1, 0).sub(o).normalize();
    const top = this.fromIfc((x0 + x1) / 2, (y0 + y1) / 2, z1 + 10), below = this.fromIfc((x0 + x1) / 2, (y0 + y1) / 2, z0 - 10);
    const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.1, top.distanceTo(below) + 1);
    cam.position.copy(top);
    cam.up.copy(up);
    cam.lookAt(below);
    cam.updateMatrixWorld();
    // only the models: no overlays, point clouds, sections, background or fog
    const off = [];
    for (const c of this.scene.children) if (c !== this.modelRoot && !c.isLight && c.visible) { c.visible = false; off.push(c); }
    for (const c of this.clouds) if (c.points.visible) { c.points.visible = false; off.push(c.points); }
    this.modelRoot.traverse((c) => { if (c.userData.drape && c.visible) { c.visible = false; off.push(c); } }); // orthophotos on terrain: 3D only
    const clip = r.clippingPlanes, bg = this.scene.background, fog = this.scene.fog;
    const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    try {
      r.clippingPlanes = [];
      this.scene.background = null; this.scene.fog = null;
      r.setClearColor(0xffffff, 1);
      r.setViewport(0, 0, W / pr, H / pr);
      r.setScissor(0, 0, W / pr, H / pr);
      r.setScissorTest(true);
      r.clear();
      r.render(this.scene, cam);
      ctx.drawImage(el, 0, el.height - H, W, H, 0, 0, W, H); // the bottom left corner (GL: from the bottom)
    } finally {
      r.setScissorTest(false);
      r.setViewport(0, 0, el.width / pr, el.height / pr);
      r.clippingPlanes = clip;
      this.scene.background = bg; this.scene.fog = fog;
      r.setClearColor(clear, alpha);
      for (const c of off) c.visible = true;
      this.renderFrame(); // the view again, in the same task: nothing of the above is ever shown
    }
    const img = { url: canvas.toDataURL('image/png'), x0, y0, x1, y1 };
    this._plan = { sig, img };
    return img;
  }

  /** IFC (metres, Z up) -> viewer coordinates. Inverse of toIfc. */
  fromIfc(x, y, z) {
    const q = new THREE.Vector3(x, z, -y);
    if (this.referenceMatrix) q.applyMatrix4(this.referenceMatrix);
    return q;
  }

  /** Keeps near/far planes suited to how close the camera is to the model. */
  #updateClip() {
    if (this.isOrtho) return;
    const d = this.camera.position.distanceTo(this.controls.target);
    const near = Math.min(Math.max(d / 200, 0.002), 5);
    // Far plane: the whole scene, but no more than 200 000 × the near plane (the depth buffer loses
    // precision when the two are too far apart – models far from each other would flicker or vanish
    // when zooming in on one of them).
    const far = Math.min(Math.max(this.sceneRadius * 6 + this.camera.position.length() * 2, 1000), Math.max(near * 2e5, 1000));
    if (Math.abs(near - this.camera.near) / this.camera.near > 0.15 || Math.abs(far - this.camera.far) / this.camera.far > 0.15) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Moves the orbit pivot to the depth of a point, without turning the view.
   * Rotation and panning then feel anchored to what is under the cursor.
   */
  #pivotAtDepthOf(point) {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const depth = point.clone().sub(this.camera.position).dot(dir);
    if (depth > 1e-4) this.controls.target.copy(this.camera.position).addScaledVector(dir, depth);
  }

  /** Distance along `ray` to the depth of the nearest geometry within ~80 px of the cursor (or null). */
  #nearbyDepth(x, y, ray) {
    for (const r of [10, 25, 50, 80]) {
      let best = null;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const h = this.pick(x + Math.cos(a) * r, y + Math.sin(a) * r);
        if (!h) continue;
        const t = h.point.clone().sub(ray.origin).dot(ray.direction);
        if (t > 0 && (best === null || t < best)) best = t;
      }
      if (best !== null) return best;
    }
    return null;
  }

  /** Wheel zoom: moves towards the point under the cursor, so you can zoom all the way in. */
  #onWheel(e) {
    // the section window and floating panels in the view have their own wheel (zoom, scrolling)
    if (e.target.closest?.('.secview, .float')) return;
    e.preventDefault();
    e.stopPropagation();
    this.#cancelFlight();
    if (!this.controls.enabled) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 400;
    dy = Math.max(-300, Math.min(300, dy));
    if (this.isOrtho) {
      // orthographic: change the visible height, keeping the point under the cursor in place
      const rect = this.renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector3(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1, 0);
      const before = ndc.clone().unproject(this.camera);
      this.orthoHeight = Math.min(Math.max(this.orthoHeight * Math.pow(0.85, -dy / 100), 0.02), this.sceneRadius * 40 + 100);
      this.#updateOrthoFrustum();
      const after = ndc.clone().unproject(this.camera);
      const delta = before.sub(after);
      this.camera.position.add(delta);
      this.controls.target.add(delta);
      return;
    }
    const hit = this.pick(e.clientX, e.clientY); // also aims this.raycaster at the cursor
    const cam = this.camera.position;
    const ray = this.raycaster.ray.clone();
    let P;
    if (hit) P = hit.point;
    else {
      // Nothing under the cursor (thin elements, gaps): zoom towards the depth of the nearest
      // geometry around the cursor, so the camera does not fly past or through the model.
      // up to 48 more picks: once per gesture, then the same world point while the cursor stays (#227)
      const now = performance.now(), c = this.#wheelNear;
      let near;
      if (c && now - c.time < 150 && Math.hypot(c.x - e.clientX, c.y - e.clientY) < 4) {
        c.time = now;
        near = c.point ? c.point.clone().sub(ray.origin).dot(ray.direction) : null;
        if (near !== null && near <= 0) near = null;
      } else {
        near = this.#nearbyDepth(e.clientX, e.clientY, ray);
        this.#wheelNear = { x: e.clientX, y: e.clientY, time: now, point: near === null ? null : ray.at(near, new THREE.Vector3()) };
      }
      const box = this.sceneBox();
      const d = near ?? Math.max(cam.distanceTo(this.controls.target), box.isEmpty() ? 0 : box.distanceToPoint(cam), 0.5);
      P = ray.at(d, new THREE.Vector3());
    }
    const s = Math.pow(0.85, -dy / 100); // < 1 zooms in
    const toCam = cam.clone().sub(P);
    let dist = toCam.length() * s;
    if (dist < 0.02 && s < 1) {
      // Right at the surface: keep going forward at a small fixed step (lets you pass through)
      const step = Math.min(Math.max(this.sceneRadius * 0.002, 0.05), 1);
      cam.addScaledVector(ray.direction, step);
      this.controls.target.addScaledVector(ray.direction, step);
      return;
    }
    dist = Math.max(dist, 0.02);
    const newPos = P.clone().add(toCam.setLength(dist));
    const delta = newPos.clone().sub(cam);
    cam.copy(newPos);
    this.controls.target.add(delta);
    this.#pivotAtDepthOf(P);
  }

  #bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    // Capture-phase listeners on the container run before OrbitControls' own listeners.
    this.container.addEventListener('wheel', (e) => this.#onWheel(e), { capture: true, passive: false });
    this.controls.addEventListener('start', () => this.#cancelFlight());
    this.#bindFreeOrbit();
    this.container.addEventListener('pointerdown', (e) => {
      if (e.target !== el || e.pointerType === 'touch') return;
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) this.#pivotAtDepthOf(hit.point);
    }, { capture: true });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // touch has no right button (and iOS fires no contextmenu): a finger held still opens the context menu
    let hold = null, held = false, fingers = 0;
    const unhold = () => { clearTimeout(hold); hold = null; };
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (e.pointerType !== 'touch') return;
      held = false; unhold();
      if (++fingers > 1) return;
      hold = setTimeout(() => {
        hold = null; held = true;
        this.dispatchEvent(Object.assign(new Event('context'), { hit: this.pick(down.x, down.y), originalEvent: { clientX: down.x, clientY: down.y } }));
      }, 550);
    });
    el.addEventListener('pointermove', (e) => { if (hold && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) unhold(); });
    const lift = (e) => { if (e.pointerType === 'touch') { fingers = Math.max(0, fingers - 1); unhold(); } };
    el.addEventListener('pointercancel', (e) => { lift(e); down = null; });
    el.addEventListener('pointerup', (e) => {
      lift(e);
      if (held) { held = false; down = null; return; } // the long press opened the menu: no pick on lifting
      if (down && e.button === 2) {
        // right click without dragging (dragging with the right button rotates): context menu
        const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        down = null;
        if (moved <= 5) this.dispatchEvent(Object.assign(new Event('context'), { hit: this.pick(e.clientX, e.clientY), originalEvent: e }));
        return;
      }
      if (!down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 5) return;
      const hit = this.pick(e.clientX, e.clientY);
      this.dispatchEvent(Object.assign(new Event('pick'), { hit, originalEvent: e }));
    });
    el.addEventListener('dblclick', (e) => {
      if (!this.dblclickCenters) return;
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) this.#animateTo(
        this.camera.position.clone().sub(this.controls.target).multiplyScalar(0.6).add(hit.point),
        hit.point,
      );
    });
  }

  // Free orbit: OrbitControls' own rotation is off, a drag with a rotate button (or one finger)
  // turns the camera about the pivot around the screen's axes and carries camera.up along, which
  // OrbitControls' lookAt then keeps.
  #bindFreeOrbit() {
    const el = this.renderer.domElement;
    const touches = new Set();
    let last = null;
    const isRotate = (e) => {
      if (e.pointerType === 'touch') return touches.size === 1;
      const mb = this.controls.mouseButtons;
      const act = [mb.LEFT, mb.MIDDLE, mb.RIGHT][e.button];
      return act === THREE.MOUSE.ROTATE || (act === THREE.MOUSE.PAN && (e.ctrlKey || e.metaKey || e.shiftKey));
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') touches.add(e.pointerId);
      last = null;
      if (this.orbitMode !== 'free' || !this.controls.enabled || !isRotate(e)) return;
      last = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.#cancelFlight();
    });
    el.addEventListener('pointermove', (e) => {
      if (!last || e.pointerId !== last.id) return;
      if (e.pointerType === 'touch' && touches.size !== 1) { last = null; return; }
      const k = (2 * Math.PI) / Math.max(1, el.clientHeight) * this.controls.rotateSpeed;
      const dx = (e.clientX - last.x) * k, dy = (e.clientY - last.y) * k;
      last.x = e.clientX; last.y = e.clientY;
      const c = this.camera, target = this.controls.target;
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion);
      const q = new THREE.Quaternion().setFromAxisAngle(up, -dx)
        .multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy));
      c.position.sub(target).applyQuaternion(q).add(target);
      c.quaternion.premultiply(q);
      c.up.copy(up.applyQuaternion(q));
    });
    const end = (e) => { touches.delete(e.pointerId); if (last?.id === e.pointerId) last = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.#firstHit(this.raycaster, null, true);
  }

  /**
   * The first visible element along a ray (viewer coordinates), as pick(): sections and hidden
   * elements count; accept(model, id): only those elements.
   */
  raycast(origin, dir, far = Infinity, accept = null) {
    return this.#firstHit(new THREE.Raycaster(origin, dir, 0, far), accept);
  }

  /** throughSeeThrough: an element made see-through (#374: strata around a borehole) yields to what is behind it, if anything. */
  #firstHit(raycaster, accept = null, throughSeeThrough = false) {
    let seeThrough = null;
    const targets = [];
    for (const m of this.models) if (m.visible) targets.push(...m.pickTargets());
    const hits = raycaster.intersectObjects(targets, false);
    const active = this.clipPlanes();
    for (const h of hits) {
      if (active.some((pl) => pl.distanceToPoint(h.point) < -1e-6)) continue; // cut away by a section
      const { model } = h.object.userData;
      const id = model.idFromHit(h.object, h.faceIndex);
      if (model.hidden.has(id) || (accept && !accept(model, id))) continue;
      const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : null;
      const hit = { model, id, point: h.point.clone(), normal, object: h.object, face: h.face };
      if (throughSeeThrough && (model.elementOpacity.get(id) ?? 1) < 1) { seeThrough ||= hit; continue; }
      return hit;
    }
    return seeThrough;
  }

  /**
   * Box selection (#323): the elements in a rectangle on screen (client px corners), as a Map
   * model -> [expressID]. whole: only those entirely inside (window), else all it touches (crossing).
   * Hidden elements and what the sections cut away do not count.
   */
  pickRect(x0, y0, x1, y1, whole) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const nx = (x) => ((x - r.left) / r.width) * 2 - 1, ny = (y) => 1 - ((y - r.top) / r.height) * 2;
    const ax = nx(Math.min(x0, x1)), bx = nx(Math.max(x0, x1)), ay = ny(Math.max(y0, y1)), by = ny(Math.min(y0, y1));
    if (!(bx > ax && by > ay)) return new Map();
    // the camera's projection narrowed to the rectangle: its frustum is the volume selected
    const m = new THREE.Matrix4().makeScale(2 / (bx - ax), 2 / (by - ay), 1).setPosition(-(bx + ax) / (bx - ax), -(by + ay) / (by - ay), 0);
    this.camera.updateMatrixWorld();
    m.multiply(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);
    const volume = new THREE.Frustum().setFromProjectionMatrix(m).planes;
    return selectInVolume(this.models, volume, this.cuttingPlanes().map((p) => p.plane), whole);
  }

  // ------------------------------------------------------------ sections
  /**
   * Adds a section plane.
   * axis: 'x' | 'y' | 'z' | 'custom'. The normal points to the side that is kept.
   */
  addPlane(axis, { normal = null, point = null } = {}) {
    // centre of the models: stray points in a point cloud (noise) must not lift the plane above them
    let box = this.sceneBox({ clouds: false });
    if (box.isEmpty()) box = this.sceneBox();
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    let n;
    if (axis === 'x') n = new THREE.Vector3(-1, 0, 0);
    else if (axis === 'y') n = new THREE.Vector3(0, -1, 0); // horizontal section: keep what is below
    else if (axis === 'z') n = new THREE.Vector3(0, 0, -1);
    else n = normal.clone().normalize().negate(); // clicked face: cut away what is in front
    const p = point ? point.clone() : center;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, p);
    const axisVec = axis === 'custom' ? n.clone().negate() : AXES[axis].clone();
    const entry = { id: this.planeSeq++, axis, axisVec, plane, enabled: true, helper: null };
    this.planes.push(entry);
    // a free plane that is exactly a cross section of an alignment (e.g. from a saved view)
    // becomes a station plane again
    if (axis === 'custom') this.stationResolver?.(entry);
    this.#updateClipping();
    return entry;
  }

  /** After a plane was changed from outside (e.g. moved along an alignment). */
  updatePlane() { this.#updateClipping(); }

  /**
   * The plane's position along its axis (in metres). A tilted plane: where it crosses the axis line
   * through the centre of the models, so tilting it about that point keeps its position.
   */
  getPlanePos(entry) {
    const n = entry.plane.normal, A = entry.axisVec, k = n.dot(A);
    if (Math.abs(Math.abs(k) - 1) < 1e-12) return -entry.plane.constant * k;
    const o = this.#tiltCentre();
    return A.dot(o) - (n.dot(o) + entry.plane.constant) / k;
  }

  setPlanePos(entry, pos) {
    const n = entry.plane.normal, A = entry.axisVec, k = n.dot(A);
    if (Math.abs(Math.abs(k) - 1) < 1e-12) entry.plane.constant = -pos / k;
    else entry.plane.constant = -n.dot(this.#planeAxisPoint(entry, pos));
    this.#updateHelper(entry);
    if (entry.boxPart) this.#updateBoxHelper();
    this.invalidate();
    this.dispatchEvent(new Event('planeschanged'));
  }

  /** The range the plane can be moved in, from the scene's bounding box. */
  planeRange(entry) {
    const box = this.sceneBox();
    if (box.isEmpty()) return { min: -10, max: 10 };
    const e = entry.axisVec;
    const d = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) d.push(e.x * x + e.y * y + e.z * z);
    const lo = Math.min(...d), hi = Math.max(...d);
    const pad = 0.02 * (hi - lo || 1);
    return { min: lo - pad, max: hi + pad };
  }

  #tiltCentre() {
    let box = this.sceneBox({ visibleOnly: false, clouds: false });
    if (box.isEmpty()) box = this.sceneBox({ visibleOnly: false });
    return box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  }

  /** The point at `pos` on the plane's axis line through the centre of the models (the tilt pivot). */
  #planeAxisPoint(entry, pos = this.getPlanePos(entry)) {
    const o = this.#tiltCentre(), A = entry.axisVec;
    return o.addScaledVector(A, pos - A.dot(o));
  }
  planePivot(entry) { return this.#planeAxisPoint(entry); }

  /** Whether a plane can be tilted: the X / Y / plan sections (not station, face or box planes). */
  canTilt(entry) { return !entry.boxPart && !entry.station && AXES[entry.axis] !== undefined; }

  /** The tilt of an X / Y / plan section [a1, a2] in radians (see planetilt.js). */
  planeTilt(entry) { return tiltAngles(entry.axisVec, entry.plane.normal); }

  /** Tilts the plane to the angles a1, a2 (radians) about its pivot; it keeps its side and position. */
  setPlaneTilt(entry, a1, a2) {
    const lim = (MAX_TILT * Math.PI) / 180, c = (a) => Math.max(-lim, Math.min(lim, a));
    const P = this.#planeAxisPoint(entry);
    const sign = entry.plane.normal.dot(entry.axisVec) >= 0 ? 1 : -1;
    entry.plane.setFromNormalAndCoplanarPoint(tiltVector(entry.axisVec, c(a1), c(a2)).multiplyScalar(sign), P);
    this.#updateClipping();
  }

  flipPlane(entry) { entry.plane.negate(); this.#updateClipping(); }

  togglePlane(entry, on) { entry.enabled = on; this.#updateClipping(); }

  /**
   * Whether a plane cuts the 3D view (#39). Off: the model is shown whole, but the plane stays a
   * section – the section window, the drawings and the section marks A–A keep working.
   */
  setPlaneCut(entry, on) { entry.cut3d = on; this.#updateClipping(); }

  /** The planes that cut the 3D view: switched on, and not with the 3D cut turned off (#39). */
  cuttingPlanes() { return this.planes.filter((p) => p.enabled && p.cut3d !== false); }

  /** Every plane that clips the 3D view: the cutting sections and the active work area (#324). */
  clipPlanes() { return [...this.cuttingPlanes().map((p) => p.plane), ...this.areaPlanes]; }

  /** Crops the view to a box {center, half, angle} (a work area, #324), or not (null). */
  setWorkArea(frame) { this.areaPlanes = frame ? boxPlanes(frame).map((x) => x.plane) : []; this.#updateClipping(); }

  removePlane(entry) {
    this.planes = this.planes.filter((p) => p !== entry);
    if (entry.helper) { this.helpers.remove(entry.helper); entry.helper.geometry.dispose(); }
    this.#updateClipping();
  }

  clearPlanes() { for (const p of [...this.planes]) this.removePlane(p); }

  /** Section box: six planes around the selected elements or the whole scene. */
  addSectionBox(box) {
    if (box.isEmpty()) return [];
    const pad = box.getSize(new THREE.Vector3()).multiplyScalar(0.02);
    const b = box.clone().expandByVector(pad);
    const out = boxPlanes({ center: b.getCenter(new THREE.Vector3()), half: b.getSize(new THREE.Vector3()).multiplyScalar(0.5) })
      .map((x) => ({ id: this.planeSeq++, ...x, enabled: true, helper: null }));
    this.planes.push(...out);
    this.#updateClipping();
    return out;
  }

  /**
   * The section box as {center, half, angle} (half along the box's own axes x, up, z), or null when
   * there is none (all six sides on, #324).
   */
  sectionBoxFrame() {
    const parts = this.planes.filter((p) => p.boxPart && p.enabled);
    if (parts.length !== 6) return null;
    const pos = {};
    for (const p of parts) pos[p.axis + p.boxPart] = this.getPlanePos(p);
    const ax = parts.find((p) => p.axis === 'x').axisVec;
    const angle = Math.atan2(-ax.z, ax.x);
    const axes = boxAxes(angle);
    const center = new THREE.Vector3(), half = new THREE.Vector3();
    for (const [i, k] of ['x', 'y', 'z'].entries()) {
      const lo = pos[`${k}min`], hi = pos[`${k}max`];
      if (!(hi > lo)) return null;
      center.addScaledVector(axes[i], (lo + hi) / 2);
      half.setComponent(i, (hi - lo) / 2);
    }
    return { center, half, angle };
  }

  /** Turns the section box about the vertical through its centre, to `angle` (radians, #324). */
  setBoxAngle(angle) {
    const f = this.sectionBoxFrame();
    if (!f) return;
    for (const x of boxPlanes({ ...f, angle })) {
      const e = this.planes.find((p) => p.enabled && p.boxPart === x.boxPart && p.axis === x.axis);
      e.plane.copy(x.plane);
      e.axisVec.copy(x.axisVec);
    }
    this.#updateClipping();
  }

  /** Shows or hides the cut faces and their outline (e.g. while a drawing background is rendered). */
  setSectionFill(v) { this.sectionFillOn = v; this.cutlines.setShown(v); this.invalidate(); }

  /** Width of cross sections at a station (#66): {left, right} in metres (0 = no limit), or null. */
  setSectionWidth(w) { this.sectionWidth = w; this.#updateClipping(); }

  /** Hatched cut faces (on by default); off: only the outline, the inside of the cut solids shows. */
  setSectionHatch(v) {
    this.sectionHatchOn = v;
    const r = this.renderer.getPixelRatio();
    sectionFill.hatchSize.value.set(Math.round(8 * r), Math.max(1, Math.round(1.6 * r)));
    this.cutlines.setFaces(v);
  }

  /** The plane shown in the section window: its helper is drawn stronger, in the accent colour. */
  setPlaneHighlight(entry) { this.highlightPlane = entry || null; for (const p of this.planes) this.#updateHelper(p); this.invalidate(); }

  setHelpersVisible(v) { this.showPlaneHelpers = v; this.#updateClipping(); }

  #updateClipping() {
    this.invalidate();
    this.dispatchEvent(new Event('planeschanged'));
    this.renderer.clippingPlanes = this.clipPlanes();
    for (const p of this.planes) this.#updateHelper(p);
    this.#updateBoxHelper();
  }

  /** The section box as a wireframe, so it can be seen where it doesn't cut anything (yet). */
  #updateBoxHelper() {
    if (!this.boxHelper) {
      this.boxHelper = new THREE.Box3Helper(new THREE.Box3(), 0x3aa0ff);
      this.boxHelper.material.transparent = true;
      this.boxHelper.material.opacity = 0.9;
      this.boxHelper.raycast = () => {};
      // the helper lies in a group turned like the box: its box is in the box's own axes (#324)
      this.boxFrame = new THREE.Group();
      this.boxFrame.add(this.boxHelper);
      this.helpers.add(this.boxFrame);
    }
    const f = this.sectionBoxFrame();
    this.boxHelper.visible = !!f && this.showPlaneHelpers !== false;
    if (!f) return;
    this.boxFrame.rotation.set(0, f.angle, 0);
    const c = new THREE.Vector3(...boxAxes(f.angle).map((a) => f.center.dot(a)));
    this.boxHelper.box.set(c.clone().sub(f.half), c.clone().add(f.half));
  }

  #updateHelper(entry) {
    if (!entry.helper) {
      const geom = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({ color: 0x3aa0ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false });
      const mesh = new THREE.Mesh(geom, mat);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: 0x3aa0ff, transparent: true, opacity: 0.6 }));
      mesh.add(edges);
      mesh.raycast = () => {};
      edges.raycast = () => {};
      entry.helper = mesh;
      this.helpers.add(mesh);
    }
    const h = entry.helper;
    const hi = entry === this.highlightPlane;
    h.material.color.setHex(hi ? 0x0a7a73 : 0x3aa0ff);
    h.material.opacity = hi ? 0.16 : 0.08;
    h.children[0].material.color.setHex(hi ? 0x0a7a73 : 0x3aa0ff);
    h.children[0].material.opacity = hi ? 1 : 0.6;
    // only with the planes on (settings); the one of the section window is coloured (its cut outline shows where it is)
    // and the one being tilted, so the handles have a sheet to belong to
    h.visible = (this.showPlaneHelpers || entry === this.tiltPlane) && entry.enabled && entry.cut3d !== false && !entry.boxPart;
    const box = this.sceneBox();
    const size = box.isEmpty() ? 10 : box.getSize(new THREE.Vector3()).length() * 0.8;
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const pt = entry.plane.projectPoint(center, new THREE.Vector3());
    h.position.copy(pt);
    h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), entry.plane.normal);
    h.scale.set(size, size, 1);
    // cross section at a station: centred on the alignment, as wide as the section width (#66)
    if (entry.station && entry.anchor) {
      const n = entry.plane.normal;
      const up = new THREE.Vector3(0, 1, 0).projectOnPlane(n).normalize();
      const right = new THREE.Vector3().crossVectors(n, up).normalize();
      const w = this.sectionWidth;
      const lo = w?.left > 0 ? -w.left : -size / 2, hi = w?.right > 0 ? w.right : size / 2;
      const at = entry.plane.projectPoint(entry.anchor, new THREE.Vector3());
      at.y = pt.y; // keep the height of the scene centre
      h.position.copy(at).addScaledVector(right, (lo + hi) / 2);
      // right × up is the third axis: a right-handed basis (with n as the third axis it would be a
      // mirror, and the rotation taken from it is wrong – the plane stood askew next to the cut)
      h.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, new THREE.Vector3().crossVectors(right, up)));
      h.scale.set(hi - lo, size, 1);
    }
  }

  /** Viewer (three.js) coordinates -> IFC coordinates of the first model (metres, Z up). */
  toIfc(p) {
    const q = p.clone();
    if (this.referenceMatrix) q.applyMatrix4(this.referenceMatrix.clone().invert());
    return new THREE.Vector3(q.x, -q.z, q.y);
  }

  /** World point -> pixel position in the viewport (null when behind the camera). */
  toScreen(p) {
    const v = p.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    const w = this.renderer.domElement.clientWidth;
    const hgt = this.renderer.domElement.clientHeight;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * hgt };
  }

  /** Renders the scene once (with the cut faces, #37). Used by the loop and for snapshots. */
  renderFrame({ still = false } = {}) {
    for (const fn of this.beforeRenderHooks) fn();
    this.cutlines.update({ still });
    const effects = still || performance.now() >= this.movingUntil;
    if (this.lighting.preset === 'head') this.sun.position.copy(this.camera.position).sub(this.controls.target).normalize();
    if (this.lighting.shadow && effects) this.#updateShadow();
    // point clouds: fewer points while the camera moves; 200 ms after the last movement one more
    // frame is rendered with all points
    if (this.clouds.length) {
      const c0 = this.camera, pm = c0.projectionMatrix.elements;
      // rounded: the damping of the controls keeps nudging the camera by tiny amounts long after it seems to stand
      const key = `${c0.position.toArray().map((x) => x.toFixed(3)).join(',')}|${c0.quaternion.toArray().map((x) => x.toFixed(5)).join(',')}|${pm[0].toFixed(5)},${pm[5].toFixed(5)}`;
      const changed = key !== this._camKey;
      const moving = !still && changed;
      if (changed) {
        this._camKey = key;
        clearTimeout(this._lodTimer);
        // the camera stays: a frame with all points, and COPC clouds load what this view needs (#52)
        this._lodTimer = setTimeout(() => { this.invalidate(); this.dispatchEvent(new Event('camerastill')); }, 200);
      }
      for (const c of this.clouds) c.updateLod(moving);
    }
    const edl = !!this.edl && this.clouds.some((c) => c.visible);
    const ao = this.lighting.ao && effects;
    if (edl || ao) this.#renderEdl(edl, ao);
    else {
      if (!this.lighting.ao) this.#freeEdl(); // kept while the camera only moves
      this.renderer.render(this.scene, this.camera);
    }
  }

  /**
   * Lighting of the view (#344), any of LIGHTING_DEFAULTS' keys: `preset` (LIGHT_PRESETS),
   * `intensity` and `ambient` (factors), `ao` (ambient occlusion), `shadow` (ground shadow).
   * `antialias` is only kept: it takes effect when the viewer is made again (a reload).
   */
  setLighting(patch) {
    const L = Object.assign(this.lighting, patch);
    if (!LIGHT_PRESETS[L.preset]) L.preset = 'two';
    const P = LIGHT_PRESETS[L.preset];
    this.hemi.intensity = 2.2 * L.ambient;
    this.sun.intensity = P.sun * L.intensity;
    this.fill.intensity = P.fill * L.intensity;
    if (P.dir) this.sun.position.set(...P.dir);
    const on = !!L.shadow;
    if (this.renderer.shadowMap.enabled !== on) { // the materials are compiled again once
      this.renderer.shadowMap.enabled = on;
      this.shadowLight.castShadow = on;
      this.ground.visible = false;
      this._shadowAt = 0;
    }
    this.invalidate();
  }

  /** Fits the shadow light and the ground plane to the models and draws the shadow map (at most twice a second). */
  #updateShadow() {
    const now = performance.now();
    if (now - (this._shadowAt || 0) < 500) return;
    this._shadowAt = now;
    const box = this.sceneBox({ clouds: false });
    this.ground.visible = !box.isEmpty();
    if (box.isEmpty()) return;
    this.modelRoot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const R = Math.max(size.length() / 2, 0.5), margin = 0.3 * Math.max(size.x, size.z, 1);
    const L = this.shadowLight, cam = L.shadow.camera;
    L.target.position.copy(c);
    L.position.copy(c).addScaledVector(SHADOW_DIR, 2 * R);
    L.target.updateMatrixWorld();
    L.updateMatrixWorld();
    cam.left = cam.bottom = -R; cam.right = cam.top = R; cam.near = R * 0.5; cam.far = R * 3.5;
    cam.updateProjectionMatrix();
    this.ground.position.set(c.x, box.min.y - 0.002 * Math.max(size.y, 1), c.z);
    this.ground.scale.set(size.x + 2 * margin, 1, size.z + 2 * margin);
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** The EDL target is large (multisampled, half float, the size of the canvas): freed when not used. */
  #freeEdl() {
    if (!this._edl) return;
    const e = this._edl;
    e.target.dispose(); // with its depth texture
    e.mat.dispose();
    e.quad.geometry.dispose();
    this._edl = null;
  }

  /**
   * Eye-dome lighting (#52): the scene is drawn into a target with a depth texture, and a pass
   * darkens each point pixel by how much nearer it is than its neighbours – edges and depth show in
   * dense clouds without normals. Points mark their pixels in the alpha channel, so models keep
   * their own shading. The same pass adds ambient occlusion (#344): from the depth alone, each pixel
   * is darkened by how much of the geometry around it lies above its surface.
   */
  #renderEdl(edl = true, ao = false) {
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    if (!this._edl) {
      // 8 bits per channel, stored as sRGB (the hardware converts on write and read): no banding in
      // the dark tones, and half the memory of a half-float target. The alpha channel stays linear
      // (it carries the point mark, 0.5).
      const target = new THREE.WebGLRenderTarget(size.x, size.y, { samples: this.antialias ? 4 : 0, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace });
      target.depthTexture = new THREE.DepthTexture(size.x, size.y);
      const mat = new THREE.ShaderMaterial({
        uniforms: { tColor: { value: target.texture }, tDepth: { value: target.depthTexture }, near: { value: 0.1 }, far: { value: 1000 }, ortho: { value: 0 }, px: { value: new THREE.Vector2() }, strength: { value: 1 }, radius: { value: 1.4 },
          edlOn: { value: 1 }, aoOn: { value: 0 }, invProj: { value: new THREE.Matrix4() }, p11: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `#include <packing>
          uniform sampler2D tColor; uniform sampler2D tDepth; uniform float near; uniform float far; uniform float ortho;
          uniform vec2 px; uniform float strength; uniform float radius; varying vec2 vUv;
          uniform float edlOn; uniform float aoOn; uniform mat4 invProj; uniform float p11;
          float logZ(vec2 uv) {
            float d = texture2D(tDepth, uv).x;
            if (d >= 1.0) return 0.0;
            float z = ortho > 0.5 ? -orthographicDepthToViewZ(d, near, far) : -perspectiveDepthToViewZ(d, near, far);
            return log2(max(z, 1e-4));
          }
          vec3 viewPos(vec2 uv) {
            vec4 v = invProj * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2.0 - 1.0, 1.0);
            return v.xyz / v.w;
          }
          float occlusion(vec3 p) {
            // the normal from the neighbour on the same surface (the nearer depth), not across an edge
            vec3 l = viewPos(vUv - vec2(px.x, 0.0)), r = viewPos(vUv + vec2(px.x, 0.0));
            vec3 d = viewPos(vUv - vec2(0.0, px.y)), u = viewPos(vUv + vec2(0.0, px.y));
            vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
            vec3 dy = abs(u.z - p.z) < abs(p.z - d.z) ? u - p : p - d;
            vec3 n = normalize(cross(dx, dy));
            float wpp = (ortho > 0.5 ? 2.0 : -2.0 * p.z) / p11 * px.y; // metres per pixel
            float R = clamp(1.5, 4.0 * wpp, 64.0 * wpp); // 1.5 m, at least 4 and at most 64 pixels
            float rpx = R / wpp;
            // depth resolution (24 bits) far from a perspective camera: a flat surface must not darken itself
            float zErr = ortho > 0.5 ? 0.0 : p.z * p.z / near * 1.2e-7;
            float rot = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float occ = 0.0;
            for (int i = 0; i < 16; i++) {
              float t = (float(i) + 0.5) / 16.0, a = float(i) * 2.39996 + rot;
              vec2 suv = vUv + vec2(cos(a), sin(a)) * t * rpx * px;
              if (texture2D(tDepth, suv).x >= 1.0) continue;
              vec3 v = viewPos(suv) - p;
              float len = length(v);
              occ += max(0.0, (dot(n, v) - 2.0 * zErr) / max(len, 1e-6) - 0.1) * clamp(1.0 - len / (2.0 * R), 0.0, 1.0);
            }
            return clamp(1.0 - 2.5 * occ / 16.0, 0.0, 1.0);
          }
          void main() {
            vec4 c = texture2D(tColor, vUv);
            if (edlOn < 0.5) {
              if (aoOn > 0.5 && texture2D(tDepth, vUv).x < 1.0) c.rgb *= occlusion(viewPos(vUv));
            } else if (c.a > 0.4 && c.a < 0.6) {
              float d0 = logZ(vUv), sum = 0.0;
              for (int i = 0; i < 8; i++) {
                float a = float(i) * 0.785398;
                float dn = logZ(vUv + vec2(cos(a), sin(a)) * px * radius);
                if (dn != 0.0) sum += max(0.0, d0 - dn); // the background next to a point adds nothing
              }
              c.rgb *= exp(-sum / 8.0 * 300.0 * strength * 0.02);
              c.a = 1.0;
            } else if (aoOn > 0.5 && texture2D(tDepth, vUv).x < 1.0) c.rgb *= occlusion(viewPos(vUv));
            gl_FragColor = c;
            #include <colorspace_fragment>
          }`,
        depthTest: false, depthWrite: false, transparent: true, blending: THREE.NoBlending,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      this._edl = { target, mat, quad, scene: new THREE.Scene().add(quad), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
    }
    const e = this._edl, cam = this.camera;
    if (e.target.width !== size.x || e.target.height !== size.y) e.target.setSize(size.x, size.y);
    e.mat.uniforms.near.value = cam.near;
    e.mat.uniforms.far.value = cam.far;
    e.mat.uniforms.ortho.value = cam.isOrthographicCamera ? 1 : 0;
    e.mat.uniforms.px.value.set(1 / size.x, 1 / size.y);
    e.mat.uniforms.strength.value = this.edlStrength ?? 1;
    e.mat.uniforms.edlOn.value = edl ? 1 : 0;
    e.mat.uniforms.aoOn.value = ao ? 1 : 0;
    e.mat.uniforms.invProj.value.copy(cam.projectionMatrixInverse);
    e.mat.uniforms.p11.value = cam.projectionMatrix.elements[5];
    if (edl) for (const c of this.clouds) c.edlMark.value = 1;
    r.setRenderTarget(e.target);
    r.clear();
    r.render(this.scene, cam);
    if (edl) for (const c of this.clouds) c.edlMark.value = 0;
    r.setRenderTarget(null);
    const clip = r.clippingPlanes;
    r.clippingPlanes = [];
    r.render(e.scene, e.cam);
    r.clippingPlanes = clip;
  }

  /** Render style of all models (#321): 'shaded', 'edges', 'triangles' or 'wireframe'. */
  setRenderStyle(style) {
    if (!RENDER_STYLES[style]) return;
    this.renderStyle = style;
    for (const m of this.models) m.setRenderStyle?.(style);
    this.invalidate();
  }

  /**
   * Background of the 3D view (#321): null for the theme's, or {top, bottom} colours (the same for
   * a solid one). The canvas stays transparent: the colour is the viewport's, and painted under
   * the picture where the canvas is read (screenshot, issue snapshots, view thumbnails).
   */
  setBackground(bg) {
    this.background = bg;
    this.container.style.background = bg ? (bg.top === bg.bottom ? bg.top : `linear-gradient(180deg, ${bg.top} 0%, ${bg.bottom} 100%)`) : '';
  }

  /** Paints the chosen background into a 2D context of size w × h; false with the theme's. */
  paintBackground(g, w, h) {
    const bg = this.background;
    if (!bg) return false;
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, bg.top);
    grad.addColorStop(1, bg.bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    return true;
  }

  /**
   * Exploded view (#345): f = 0 … 1, every element moves out from the middle of the visible models
   * by f times its distance from it. Display only (IfcModel.setExplode); 0 turns it off.
   */
  setExplode(f) {
    if (f && !this.explodeCenter) {
      const box = this.sceneBox({ clouds: false });
      if (box.isEmpty()) return;
      this.explodeCenter = box.getCenter(new THREE.Vector3());
    }
    if (!f) this.explodeCenter = null;
    this.explode = f || 0;
    for (const m of this.models) if (f || m.explodeF) m.setExplode(f, this.explodeCenter);
    this.invalidate();
  }

  /**
   * Split view (#345): the 3D view in the left half and a plan (straight down, orthographic) in the
   * right half, with a camera of its own: drag pans, the wheel zooms. Both show the same scene, so
   * selection, sections and colours are shared.
   */
  setSplit(on) {
    if (!!on === !!this.split) return;
    if (on) {
      const el = document.createElement('canvas');
      el.className = 'split-plan';
      el.setAttribute('role', 'img');
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1);
      const box = this.sceneBox();
      const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()), size = box.isEmpty() ? new THREE.Vector3(20, 20, 20) : box.getSize(new THREE.Vector3());
      const zUp = this.fromIfc(0, 0, 1).sub(this.fromIfc(0, 0, 0)).normalize();
      cam.up.copy(this.fromIfc(0, 1, 0).sub(this.fromIfc(0, 0, 0)).normalize()); // north up
      const far = size.length() + 20;
      cam.position.copy(c).addScaledVector(zUp, far / 2);
      cam.far = far * 2;
      cam.lookAt(c);
      this.split = { el, cam, height: Math.max(size.x, size.z, 1) * 1.1, drawnAt: 0, dirty: true };
      let drag = null;
      el.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); });
      el.addEventListener('pointermove', (e) => {
        if (!drag || !this.split) return;
        const k = this.split.height / (el.clientHeight || 1), right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        cam.position.addScaledVector(right, -(e.clientX - drag.x) * k).addScaledVector(cam.up, (e.clientY - drag.y) * k);
        drag = { x: e.clientX, y: e.clientY };
        this.split.dirty = true;
      });
      el.addEventListener('pointerup', () => { drag = null; });
      el.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!this.split) return;
        // about the point under the cursor
        const r = el.getBoundingClientRect(), S = this.split, aspect = r.width / (r.height || 1);
        const dx = ((e.clientX - r.left) / r.width - 0.5) * S.height * aspect, dy = (0.5 - (e.clientY - r.top) / r.height) * S.height;
        const f = Math.exp(Math.sign(e.deltaY) * 0.15), right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        cam.position.addScaledVector(right, dx * (1 - f)).addScaledVector(cam.up, dy * (1 - f));
        S.height = Math.max(0.5, S.height * f);
        S.dirty = true;
        this.invalidate();
      }, { passive: false });
      this.renderer.domElement.after(el); // under the status bar and the panels over the view
    } else {
      this.split.el.remove();
      this.split = null;
    }
    this.container.classList.toggle('split', !!on);
    this.renderer.domElement.style.width = on ? '50%' : '';
    this.resize();
  }

  /**
   * Draws the plan of the split view into its canvas: rendered into the 3D view's own canvas (its
   * shaders are compiled already), copied, and the 3D view drawn over it in the same task. Within the
   * budget of the 3D view: not while its camera moves, and at most four times a second unless the plan's own camera moved.
   */
  #renderSplit(now, camMove) {
    const S = this.split;
    if (!S.dirty && (camMove || now - S.drawnAt < 250)) return;
    S.dirty = false;
    S.drawnAt = now;
    const r = this.renderer, src = r.domElement, el = S.el;
    if (el.width !== src.width || el.height !== src.height) { el.width = src.width; el.height = src.height; }
    const cam = S.cam, aspect = src.width / (src.height || 1), h = S.height / 2;
    cam.left = -h * aspect; cam.right = h * aspect; cam.top = h; cam.bottom = -h;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    r.render(this.scene, cam);
    const g = el.getContext('2d');
    g.clearRect(0, 0, el.width, el.height);
    g.drawImage(src, 0, 0);
  }

  screenshot() {
    this.renderFrame({ still: true });
    const src = this.renderer.domElement;
    if (!this.background) return src.toDataURL('image/png');
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const g = c.getContext('2d');
    this.paintBackground(g, c.width, c.height);
    g.drawImage(src, 0, 0);
    return c.toDataURL('image/png');
  }
}
