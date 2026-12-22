// Measuring: point-to-point distance, chained lengths (polyline) and spot measurements
// (coordinates and elevation). Points snap to vertices, edge midpoints and edges – of the model, and
// of the cut where a section plane cuts it (its corners, the midpoints of its straight runs, the runs).
import * as THREE from 'three';
import { t, fmtNum } from './i18n.js';
import { formatStation } from './alignment.js';
import { inDisplaySystems } from './crs.js';
import { MeshBVH } from 'three-mesh-bvh';

const SNAP_VERTEX_PX = 12;
const SNAP_MID_PX = 10;
const SNAP_EDGE_PX = 7;
const SNAP_PERP_PX = 10; // perpendicular from the last point onto an edge
// a corner of the cut is preferred to a model vertex this much nearer to the cursor: with a section,
// the cut is what is measured
const CUT_BONUS_PX = 4;
const SNAP_PROBES = [[8, 0], [-8, 0], [0, 8], [0, -8]];
const PICK_PX = 6; // a click this near a measurement's line or point selects it
const SEL_COLOR = 0xff9f1a; // --sel
const COLORS = { distance: 0x2f7de1, chain: 0x8e44ad, spot: 0x1fa971, objects: 0xd35400, angle: 0x16a085, area: 0xc0392b, element: 0x6c5ce7, laser: 0xd81b60 };
const FT = 0.3048;
const UNIT_KEY = 'vispecta.measureUnit';
// laser: the rays inside the element run this far under the face (m); a slanted edge is off by at most this
const LASER_EPS = 5e-4;
const LASER_GLYPH = { vert: '↕', side: '↔', square: '⊥' };

let seq = 1;

export class MeasureTool extends EventTarget {
  constructor(viewer, container) {
    super();
    this.viewer = viewer;
    this.container = container;
    this.mode = null; // 'distance' | 'chain' | 'spot' | 'objects' | 'angle' | 'area' | 'element' | 'laser' | null
    this.firstObject = null; // objects mode (#128): the element clicked first {model, id, point}
    this.snapOn = true;
    this.unit = 'm'; // 'm' | 'mm' | 'ft' (decimal feet) | 'ftin' (feet and inches): display only
    try { const u = localStorage.getItem(UNIT_KEY); if (['m', 'mm', 'ft', 'ftin'].includes(u)) this.unit = u; } catch { /* ignore */ }
    this.laserFar = false; // laser: the in-face lines run to the farther edge (Space flips)
    this.laserHover = null; // laser reading under the cursor (not in items until clicked)
    this.lockXY = false;
    // Which coordinates the spot label shows in the 3D view
    this.spotShow = { x: false, y: false, z: true };
    try { Object.assign(this.spotShow, JSON.parse(localStorage.getItem('onlineifc.spotLabel') || '{}')); } catch { /* ignore */ }
    this.items = []; // finished measurements
    this.current = null; // measurement in progress {type, points: []}
    this.hover = null; // {point, kind, hit}
    this.selected = null; // id of the measurement clicked in the view: Delete or Backspace removes it

    this.group = new THREE.Group();
    this.group.renderOrder = 20;
    viewer.scene.add(this.group);

    this.layer = document.createElement('div');
    this.layer.className = 'measure-layer';
    container.append(this.layer);
    this.marker = document.createElement('div');
    this.marker.className = 'snap-marker';
    this.marker.hidden = true;
    this.layer.append(this.marker);

    this.rubber = this.#line([new THREE.Vector3(), new THREE.Vector3()], 0xff9f1a, true);
    this.rubber.visible = false;
    this.group.add(this.rubber);

    viewer.renderHooks.push(() => this.#updateLabels());
    this.#bindPointer();
  }

  // ------------------------------------------------------------------- modes
  setMode(mode) {
    if (this.current) this.#finishCurrent();
    this.#clearFirstObject();
    this.mode = mode;
    this.viewer.dblclickCenters = !mode;
    this.container.classList.toggle('measuring', !!mode);
    this.#clearHover();
    this.#emit();
  }

  #emit() { this.dispatchEvent(new Event('change')); }

  // ----------------------------------------------------------------- pointer
  #bindPointer() {
    const el = this.viewer.renderer.domElement;
    let raf = 0;
    let last = null;
    el.addEventListener('pointermove', (e) => {
      if (!this.mode || e.buttons) { if (this.mode) this.#clearHover(); return; }
      last = e;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        this.#updateHover(last.clientX, last.clientY);
      });
    });
    el.addEventListener('pointerleave', () => this.#clearHover());
    el.addEventListener('dblclick', (e) => {
      if ((this.mode === 'chain' || this.mode === 'area') && this.current) {
        e.preventDefault();
        this.#finishCurrent();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (!this.mode || e.target.closest?.('input, textarea, select, .cm-editor')) return;
      if (e.key === 'Enter' && this.current) { this.#finishCurrent(); e.preventDefault(); }
      if (e.key === ' ' && this.mode === 'laser') {
        e.preventDefault(); // also keeps a focused button from being pressed
        this.laserFar = !this.laserFar;
        if (last) this.#updateHover(last.clientX, last.clientY);
        this.#emit();
      }
      if (e.key === 'Backspace' && this.current?.points.length) {
        const m = this.current;
        m.points.pop();
        if (!m.points.length) this.#discard(m); // also ends this.current
        else this.#redraw(m);
        this.#emit();
        e.preventDefault();
      }
    });
  }

  /** Called by the UI for a click in the viewport while measuring. */
  handleClick(clientX, clientY) {
    if (this.mode === 'objects') { this.#objectClick(clientX, clientY); return; }
    if (this.mode === 'element') { this.#elementClick(clientX, clientY); return; }
    if (this.mode === 'laser') {
      const hit = this.viewer.pick(clientX, clientY);
      const m = hit?.normal && this.laser(hit);
      if (m?.points.length > 1) this.#add(m);
      return;
    }
    const s = this.#snap(clientX, clientY);
    if (!s) return;
    const p = this.#locked(s.point);
    if (this.mode === 'spot') {
      this.#add({ type: 'spot', points: [p], info: this.#spotInfo(p, s.hit) });
      return;
    }
    if (!this.current) {
      this.current = { id: seq++, type: this.mode, points: [], objects: null };
      this.items.push(this.current);
    }
    const pts = this.current.points;
    if (pts.length && pts[pts.length - 1].distanceTo(p) < 1e-9) return; // double click on the same point
    pts.push(p);
    if ((this.mode === 'distance' && pts.length === 2) || (this.mode === 'angle' && pts.length === 3)) {
      const m = this.current;
      this.current = null;
      this.#redraw(m);
      this.#emit();
      return;
    }
    this.#redraw(this.current);
    this.#emit();
  }

  // ------------------------------------------------------------ between two objects (#128)
  #objectClick(clientX, clientY) {
    const hit = this.viewer.pick(clientX, clientY);
    if (!hit) return;
    const f = this.firstObject;
    if (!f) {
      const el = this.#dot('objects');
      this.firstObject = { model: hit.model, id: hit.id, point: hit.point, dot: { el, at: hit.point } };
      this.#emit();
      return;
    }
    if (f.model === hit.model && f.id === hit.id) return; // the same element again
    const r = objectDistance(this.viewer, f, { model: hit.model, id: hit.id });
    this.#clearFirstObject();
    if (!r) return;
    const name = (o) => `${o.model.typeName(o.id)} – ${o.model.label(o.id)}`;
    this.#add({ type: 'objects', points: [r.a, r.b], centres: [r.ca, r.cb], names: [name(f), name(hit)], dist: r.dist, cdist: r.ca.distanceTo(r.cb) });
  }

  // ------------------------------------------------------------ an element: volume, area, size
  #elementClick(clientX, clientY) {
    const hit = this.viewer.pick(clientX, clientY);
    if (!hit) return;
    const q = elementQuantities(this.viewer, hit.model, hit.id);
    if (!q) return;
    this.#add({ type: 'element', points: [hit.point.clone()], name: `${hit.model.typeName(hit.id)} – ${hit.model.label(hit.id)}`, ...q });
  }

  /**
   * Laser reading at a face hit (viewer.pick): from the point, along the face up/down and sideways to
   * its nearest edge or opening (laserFar: the farther), and square off the face to the first surface
   * opposite. The in-face rays run just inside the element, so they stop where its face ends; a
   * section plane ends them too. Sections and hidden elements count (viewer.raycast, BVH).
   */
  laser(hit) {
    const v = this.viewer, P = hit.point.clone(), n = hit.normal.clone().normalize();
    const camDir = v.camera.getWorldDirection(new THREE.Vector3());
    if (n.dot(camDir) > 0) n.negate(); // the side that faces the viewer
    const inFace = (d) => d.clone().addScaledVector(n, -d.dot(n));
    let a = inFace(v.fromIfc(0, 0, 1).sub(v.fromIfc(0, 0, 0)).normalize());
    if (a.lengthSq() < 0.01) a = inFace(new THREE.Vector3(0, 1, 0).applyQuaternion(v.camera.quaternion)); // a level face: up on the screen
    a.normalize();
    const b = n.clone().cross(a).normalize();
    const planes = v.cuttingPlanes().map((p) => p.plane);
    // how far a ray runs before a section cuts it away
    const cutFar = (o, d) => {
      let far = Infinity;
      for (const pl of planes) { const k = pl.normal.dot(d); if (k < -1e-12) far = Math.min(far, Math.max(0, -pl.distanceToPoint(o) / k)); }
      return far;
    };
    const inside = P.clone().addScaledVector(n, -LASER_EPS);
    const own = (model, id) => model === hit.model && id === hit.id;
    const along = (d) => {
      const far = cutFar(inside, d);
      const h = v.raycast(inside, d, far, own); // the element's own boundary: not a neighbour inside or touching it
      const end = h ? h.point : Number.isFinite(far) ? inside.clone().addScaledVector(d, far) : null;
      return end && end.addScaledVector(n, LASER_EPS);
    };
    const points = [P], kinds = [];
    for (const [d, kind] of [[a, 'vert'], [b, 'side']]) {
      const ends = [along(d), along(d.clone().negate())].filter((e) => e && e.distanceTo(P) > 1e-6).sort((p, q) => p.distanceTo(P) - q.distanceTo(P));
      const e = ends[this.laserFar ? ends.length - 1 : 0];
      if (e) { points.push(e); kinds.push(kind); }
    }
    const out = P.clone().addScaledVector(n, LASER_EPS);
    const sq = v.raycast(out, n, cutFar(out, n));
    if (sq) { points.push(sq.point.clone()); kinds.push('square'); }
    return { type: 'laser', points, kinds, name: `${hit.model.typeName(hit.id)} – ${hit.model.label(hit.id)}` };
  }

  #clearFirstObject() {
    if (this.firstObject?.dot) this.firstObject.dot.el.remove();
    this.firstObject = null;
  }

  /** The element picked first in objects mode, for the panel's hint. */
  get waitingForSecond() { return !!this.firstObject; }

  /** Esc: cancels the measurement in progress, or leaves the mode. Returns true if handled. */
  cancel() {
    if (this.firstObject) { this.#clearFirstObject(); this.#emit(); return true; }
    if (this.current) {
      if ((this.current.type === 'chain' && this.current.points.length >= 2) || (this.current.type === 'area' && this.current.points.length >= 3)) this.#finishCurrent();
      else this.#discard(this.current);
      this.#emit();
      return true;
    }
    if (this.selected != null) { this.select(null); return true; }
    if (this.mode) { this.setMode(null); return true; }
    return false;
  }

  #finishCurrent() {
    const m = this.current;
    this.current = null;
    if (!m) return;
    if (m.points.length < (m.type === 'area' || m.type === 'angle' ? 3 : 2)) this.#discard(m);
    else this.#redraw(m);
    this.rubber.visible = false;
    this.#emit();
  }

  #discard(m) {
    if (m.id === this.selected) this.selected = null;
    this.#disposeObjects(m);
    this.items = this.items.filter((x) => x !== m);
    if (this.current === m) this.current = null;
    this.rubber.visible = false;
  }

  #add(m) {
    m.id = seq++;
    this.items.push(m);
    this.#redraw(m);
    this.#emit();
  }

  /** Puts back a list of finished measurements (undo, #67); the objects are the earlier ones. */
  restore(items) {
    for (const m of [...this.items]) this.#discard(m);
    this.current = null;
    for (const m of items) {
      this.items.push(m);
      this.#redraw(m);
    }
    this.#emit();
  }

  remove(id) {
    const m = this.items.find((x) => x.id === id);
    if (m) this.#discard(m);
    this.#emit();
  }

  /** Selects a finished measurement (null: none); it is drawn in the selection colour. */
  select(id) {
    if (id === this.selected) return;
    const prev = this.items.find((x) => x.id === this.selected);
    this.selected = id;
    for (const m of [prev, this.items.find((x) => x.id === id)]) if (m?.objects) this.#redraw(m);
    this.#emit();
  }

  /**
   * The id of the finished measurement at a point of the view, or null: its label, or within a few
   * pixels of its points and lines (not with labelsOnly, which keeps clicks near them for measuring).
   */
  pickAt(clientX, clientY, labelsOnly = false) {
    for (const m of this.items) {
      if (m === this.current || !m.objects) continue;
      for (const { el } of m.objects.labels) {
        const r = el.getBoundingClientRect();
        if (r.width && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return m.id;
      }
    }
    if (labelsOnly) return null;
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    let best = null, bestD = PICK_PX;
    for (const m of this.items) {
      if (m === this.current || !m.objects) continue;
      const s = m.points.map((p) => this.viewer.toScreen(p));
      if (m.type === 'area' && s.length >= 3) s.push(s[0]);
      for (let i = 0; i < s.length; i++) {
        const a = m.type === 'laser' ? s[0] : s[i], b = m.type === 'laser' ? s[i] : s[i + 1]; // laser: rays from the first point
        if (!a) continue;
        const d = b ? segDist(x, y, a, b) : Math.hypot(x - a.x, y - a.y);
        if (d < bestD) { bestD = d; best = m.id; }
      }
    }
    return best;
  }

  clear() {
    for (const m of [...this.items]) this.#discard(m);
    this.current = null;
    this.#emit();
  }

  // ------------------------------------------------------------------ snapping
  #snap(clientX, clientY) {
    let s = this.#snapModels(clientX, clientY);
    // DWG/DXF drawings: their corners and lines win over a model's face or edge (not over its corners)
    if (this.snapOn && this.viewer.drawings?.length && s?.kind !== 'vertex') {
      const d = this.#snapDrawings(clientX, clientY);
      if (d && (d.kind === 'vertex' || !s || s.kind === 'face' || s.kind === 'edge')) return d; // drawn on top: before point clouds too
    }
    if (s?.kind === 'vertex' || !this.viewer.clouds?.length) return s;
    // point clouds (#27): a point under the cursor wins over a surface or edge behind it
    const cp = this.#cloudPoint(clientX, clientY);
    if (!cp) return s;
    if (!s) return cp;
    const cam = this.viewer.camera.position;
    return cp.point.distanceTo(cam) <= s.point.distanceTo(cam) + 0.05 ? cp : s;
  }

  /** The nearest corner (end of a line) or line of the visible drawings within the snap distance. */
  #snapDrawings(clientX, clientY) {
    const v = this.viewer, rect = v.renderer.domElement.getBoundingClientRect();
    const ray = this.#ray(clientX - rect.left, clientY - rect.top, rect);
    const mouse = { x: clientX - rect.left, y: clientY - rect.top };
    const px = (p) => { const sc = v.toScreen(p); return sc ? Math.hypot(sc.x - mouse.x, sc.y - mouse.y) : Infinity; };
    const a = new THREE.Vector3(), b = new THREE.Vector3(), onSeg = new THREE.Vector3(), onRay = new THREE.Vector3();
    // the line nearest to the ray, measured as an angle (so near and far lines count alike), then in pixels
    let best = null, bestAng = Infinity, n = 0;
    const corners = [];
    // the snap distance as an angle (perspective: the field of view over the canvas height; ortho: generous)
    const cam = v.camera, pxAng = cam.isPerspectiveCamera ? (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / rect.height : 1;
    const angTol = (SNAP_VERTEX_PX * 1.5 * pxAng) ** 2;
    for (const d of v.drawings) {
      if (!d.visible) continue;
      const M = d.group.matrixWorld;
      for (const l of d.layers) {
        if (!l.on || !l.obj) continue;
        const P = l.obj.geometry.getAttribute('position').array;
        for (let i = 0; i < P.length; i += 6) {
          if (++n > 400000) break; // shortcut: very large drawings snap only to their first 400 000 lines, a spatial index if that is not enough
          a.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(M); b.set(P[i + 3], P[i + 4], P[i + 5]).applyMatrix4(M);
          const d2 = ray.distanceSqToSegment(a, b, onRay, onSeg);
          const t = onRay.distanceTo(ray.origin);
          if (t <= 1e-6) continue;
          const ang = d2 / (t * t);
          if (ang < bestAng) { bestAng = ang; best = { on: onSeg.clone() }; }
          // corners near the ray (as an angle: cheap) are candidates; the one nearest in pixels wins below
          for (const e of [a, b]) {
            const te = e.clone().sub(ray.origin).dot(ray.direction);
            if (te > 1e-6 && ray.distanceSqToPoint(e) / (te * te) < angTol) corners.push(e.clone());
          }
        }
      }
    }
    if (!best) return null;
    let bestV = null, bestPx = SNAP_VERTEX_PX;
    for (const e of corners.slice(0, 2000)) { const d = px(e); if (d <= bestPx) { bestPx = d; bestV = e; } }
    if (bestV) return { point: bestV, kind: 'vertex', hit: null };
    return px(best.on) <= SNAP_EDGE_PX ? { point: best.on, kind: 'edge', hit: null } : null;
  }

  #cloudPoint(clientX, clientY) {
    const v = this.viewer, canvas = v.renderer.domElement, rect = canvas.getBoundingClientRect();
    const planes = v.cuttingPlanes().map((p) => p.plane);
    let best = null;
    for (const c of v.clouds) {
      const hit = c.pick(v.camera, canvas, clientX - rect.left, clientY - rect.top, SNAP_VERTEX_PX, planes);
      if (hit && (!best || hit.depth < best.depth)) best = hit;
    }
    return best ? { point: best.point, kind: 'point', depth: best.depth } : null;
  }

  #snapModels(clientX, clientY) {
    const v = this.viewer;
    const center = v.pick(clientX, clientY);
    const rect = v.renderer.domElement.getBoundingClientRect();
    // With a section, the hatched cut faces cover the opening: what lies behind them (the inside of a
    // cut solid) is not seen. Where a ray crosses a cut face before it hits the model, the cut face
    // is what is under the cursor – in the section plane – and the hit and its triangle's corners
    // are hidden.
    const cut = v.cutlines?.snapData?.() || null;
    const capOf = (dx, dy, h) => (cut?.caps.length ? this.#capPoint(this.#ray(clientX - rect.left + dx, clientY - rect.top + dy, rect), cut.caps, h?.point) : null);
    const capPoint = capOf(0, 0, center);
    const surface = capPoint ? { point: capPoint, kind: 'face', hit: center } : center ? { point: center.point, kind: 'face', hit: center } : null;
    if (!this.snapOn) return surface;
    // Also look at the surfaces just around the cursor, so corners can be caught from either side.
    const hits = center && !capPoint ? [center] : [];
    for (const [dx, dy] of SNAP_PROBES) {
      const h = v.pick(clientX + dx, clientY + dy);
      if (h?.face && !capOf(dx, dy, h) && !hits.some((x) => x.object === h.object && x.face.a === h.face.a && x.face.b === h.face.b)) hits.push(h);
    }
    const mouse = { x: clientX - rect.left, y: clientY - rect.top };
    const px = (p) => {
      const sc = v.toScreen(p);
      return sc ? Math.hypot(sc.x - mouse.x, sc.y - mouse.y) : Infinity;
    };
    const tris = hits.filter((h) => h.face).map((h) => {
      const pos = h.object.geometry.getAttribute('position');
      const mw = h.object.matrixWorld;
      return { hit: h, v: [h.face.a, h.face.b, h.face.c].map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mw)) };
    });
    // the cut (#measure): its corners, runs and their midpoints, where they can be seen – not behind
    // what is under the cursor
    const cam = v.camera.position;
    const depth = surface ? surface.point.distanceTo(cam) : Infinity;
    const seen = (p) => p.distanceTo(cam) <= depth + Math.max(0.05, depth * 0.01);
    const q = new THREE.Vector3(), q2 = new THREE.Vector3();

    // vertices: of the triangles around the cursor, and the corners of the cut
    let best = null;
    for (const tri of tris) {
      for (const p of tri.v) {
        const d = px(p);
        if (d <= SNAP_VERTEX_PX && (!best || d < best.d)) best = { d, point: p, kind: 'vertex', hit: tri.hit };
      }
    }
    if (cut) {
      const C = cut.corners;
      for (let i = 0; i < C.length; i += 3) {
        q.set(C[i], C[i + 1], C[i + 2]);
        const d = px(q);
        if (d <= SNAP_VERTEX_PX && (!best || d - CUT_BONUS_PX < best.d) && seen(q)) best = { d: d - CUT_BONUS_PX, point: q.clone(), kind: 'vertex', hit: center };
      }
    }
    if (best) return best;

    // edge midpoints: of the triangle under the cursor, and of the cut's straight runs
    const v3 = center?.face && !capPoint && tris[0]?.hit === center ? tris[0].v : null;
    const edges = v3 ? [[v3[0], v3[1]], [v3[1], v3[2]], [v3[2], v3[0]]] : [];
    for (const [a, b] of edges) {
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const d = px(mid);
      if (d <= SNAP_MID_PX && (!best || d < best.d)) best = { d, point: mid, kind: 'mid', hit: center };
    }
    const R = cut?.runs || [];
    const ray = this.#ray(clientX - rect.left, clientY - rect.top, rect);
    for (let i = 0; i < R.length; i += 6) {
      q.set((R[i] + R[i + 3]) / 2, (R[i + 1] + R[i + 4]) / 2, (R[i + 2] + R[i + 5]) / 2);
      const d = px(q);
      if (d <= SNAP_MID_PX && (!best || d < best.d) && seen(q)) best = { d, point: q.clone(), kind: 'mid', hit: center };
    }
    if (best) return best;

    // perpendicular: the foot of the perpendicular from the last point onto an edge near the cursor
    // (of the triangle under it, or of the cut) – where a measurement meets an edge at a right angle
    const line = new THREE.Line3();
    const last = (this.mode === 'distance' || this.mode === 'chain') ? this.current?.points.at(-1) : null;
    if (last) {
      const foot = (a, b) => {
        line.set(a, b);
        const tt = line.closestPointToPointParameter(last, false);
        return tt > 1e-6 && tt < 1 - 1e-6 && line.distance() > 1e-6 ? line.at(tt, new THREE.Vector3()) : null;
      };
      const cand = [...edges];
      for (let i = 0; i < R.length; i += 6) cand.push([new THREE.Vector3(R[i], R[i + 1], R[i + 2]), new THREE.Vector3(R[i + 3], R[i + 4], R[i + 5])]);
      for (const [a, b] of cand) {
        const f = foot(a, b);
        if (!f || f.distanceTo(last) < 1e-6) continue;
        const d = px(f);
        if (d <= SNAP_PERP_PX && (!best || d < best.d) && seen(f)) best = { d, point: f, kind: 'perp', hit: center };
      }
      if (best) return best;
    }

    // edges: of the triangle under the cursor, and the cut's runs (the point nearest to the ray)
    for (const [a, b] of edges) {
      line.set(a, b);
      const c = line.closestPointToPoint(center.point, true, new THREE.Vector3());
      const d = px(c);
      if (d <= SNAP_EDGE_PX && (!best || d < best.d)) best = { d, point: c, kind: 'edge', hit: center };
    }
    for (let i = 0; i < R.length; i += 6) {
      q.set(R[i], R[i + 1], R[i + 2]); q2.set(R[i + 3], R[i + 4], R[i + 5]);
      const on = new THREE.Vector3();
      ray.distanceSqToSegment(q, q2, null, on);
      const d = px(on);
      if (d <= SNAP_EDGE_PX && (!best || d < best.d) && seen(on)) best = { d, point: on, kind: 'edge', hit: center };
    }
    if (best) return best;
    return surface;
  }

  /** The ray under a pixel of the canvas. */
  #ray(x, y, rect) {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1), this.viewer.camera);
    return rc.ray;
  }

  /**
   * Where the ray meets a cut face before it reaches `behind` (the model hit; null: nothing hit), or
   * null: the nearest point where it crosses a section plane inside one of that plane's cut faces.
   */
  #capPoint(ray, caps, behind) {
    const far = behind ? ray.origin.distanceTo(behind) + 1e-6 : Infinity;
    let best = null, bestT = Infinity;
    const q = new THREE.Vector3(), tri = new THREE.Triangle();
    for (const { plane, others, tris } of caps) {
      if (!ray.intersectPlane(plane, q)) continue;
      const tt = ray.origin.distanceTo(q);
      if (tt > far || tt >= bestT) continue;
      if (others.some((o) => o.distanceToPoint(q) < -1e-6)) continue;
      for (let i = 0; i < tris.length; i += 9) {
        tri.a.set(tris[i], tris[i + 1], tris[i + 2]); tri.b.set(tris[i + 3], tris[i + 4], tris[i + 5]); tri.c.set(tris[i + 6], tris[i + 7], tris[i + 8]);
        if (tri.containsPoint(q)) { bestT = tt; best = q.clone(); break; }
      }
    }
    return best;
  }

  /**
   * "Lock XY": the second point of a distance keeps the X/Y of the first point, so only the
   * height difference (Z) is measured, on a vertical line through the first point.
   */
  #locked(p) {
    const a = this.current?.points[0];
    if (!this.lockXY || this.mode !== 'distance' || !a) return p.clone();
    return new THREE.Vector3(a.x, p.y, a.z); // three.js Y is IFC Z (up)
  }

  #updateHover(clientX, clientY) {
    if (this.mode === 'laser') {
      const hit = this.viewer.pick(clientX, clientY);
      this.#clearHover();
      if (!hit?.normal) return;
      this.hover = { point: hit.point, kind: 'face', hit };
      this.laserHover = this.laser(hit);
      this.#redraw(this.laserHover);
      return;
    }
    const raw = this.#snap(clientX, clientY);
    const s = raw ? { ...raw, point: this.#locked(raw.point) } : null;
    this.hover = s;
    if (!s) { this.#clearHover(); return; }
    this.marker.hidden = false;
    this.marker.dataset.kind = s.kind;
    this.marker.title = t(`measure.snap.${s.kind}`);
    const pts = this.current?.points;
    if (pts?.length) {
      const a = pts[pts.length - 1];
      this.#setLine(this.rubber, [a, s.point]);
      this.rubber.visible = true;
    } else this.rubber.visible = false;
    this.#positionMarker();
    this.#updatePreviewLabel();
  }

  #clearHover() {
    this.hover = null;
    this.marker.hidden = true;
    this.rubber.visible = false;
    if (this.previewLabel) this.previewLabel.hidden = true;
    if (this.laserHover) { this.#disposeObjects(this.laserHover); this.laserHover = null; }
  }

  #positionMarker() {
    if (!this.hover) return;
    const s = this.viewer.toScreen(this.hover.point);
    if (!s) { this.marker.hidden = true; return; }
    this.marker.style.transform = `translate(${s.x}px, ${s.y}px)`;
  }

  #updatePreviewLabel() {
    if (!this.previewLabel) {
      this.previewLabel = this.#label('preview');
    }
    const pts = this.current?.points;
    if (!this.hover || !pts?.length) { this.previewLabel.hidden = true; return; }
    const a = pts[pts.length - 1];
    this.previewLabel.hidden = false;
    this.previewLabel.textContent = this.fmtLen(a.distanceTo(this.hover.point));
    this.previewLabel._anchor = a.clone().add(this.hover.point).multiplyScalar(0.5);
  }

  // ------------------------------------------------------------------ geometry
  #line(points, color, dashed = false) {
    const g = new THREE.BufferGeometry().setFromPoints(points);
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color, dashSize: 0.15, gapSize: 0.1, depthTest: false, transparent: true, opacity: 0.95 })
      : new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
    const l = new THREE.Line(g, mat);
    l.renderOrder = 30;
    l.frustumCulled = false;
    if (dashed) l.computeLineDistances();
    return l;
  }

  #setLine(line, points) {
    line.geometry.setFromPoints(points);
    if (line.material.isLineDashedMaterial) line.computeLineDistances();
  }

  #label(cls) {
    const el = document.createElement('div');
    el.className = `m-label ${cls}`;
    this.layer.append(el);
    return el;
  }

  #dot(kind) {
    const el = document.createElement('div');
    el.className = `m-dot ${kind}`;
    this.layer.append(el);
    return el;
  }

  #disposeObjects(m) {
    if (!m.objects) return;
    for (const o of m.objects.lines) { this.group.remove(o); o.geometry.dispose(); o.material.dispose(); }
    for (const el of m.objects.labels) el.el.remove();
    for (const el of m.objects.dots) el.el.remove();
    m.objects = null;
  }

  #redraw(m) {
    this.#disposeObjects(m);
    const color = COLORS[m.type];
    const o = { lines: [], labels: [], dots: [] };
    m.objects = o;
    const pts = m.points;
    for (const p of pts) o.dots.push({ el: this.#dot(m.type), at: p });
    if (m.type === 'spot') {
      const el = this.#label('spot');
      el.textContent = this.#spotLabel(m.info);
      o.labels.push({ el, at: pts[0], offset: -18 });
    } else if (m.type === 'objects') {
      // the shortest distance (solid) and centre to centre (dashed)
      const main = this.#line(pts, color);
      this.group.add(main);
      o.lines.push(main);
      const el = this.#label('objects');
      el.textContent = this.fmtLen(m.dist);
      o.labels.push({ el, at: pts[0].clone().add(pts[1]).multiplyScalar(0.5) });
      const cc = this.#line(m.centres, color, true);
      cc.material.opacity = 0.5;
      this.group.add(cc);
      o.lines.push(cc);
      for (const c of m.centres) o.dots.push({ el: this.#dot('objects centre'), at: c });
      const el2 = this.#label('objects centre');
      el2.textContent = `⌖ ${this.fmtLen(m.cdist)}`;
      o.labels.push({ el: el2, at: m.centres[0].clone().add(m.centres[1]).multiplyScalar(0.5) });
    } else if (m.type === 'laser') {
      for (let i = 1; i < pts.length; i++) {
        const l = this.#line([pts[0], pts[i]], color, m === this.laserHover);
        this.group.add(l);
        o.lines.push(l);
        const el = this.#label('laser');
        el.textContent = `${LASER_GLYPH[m.kinds[i - 1]]} ${this.fmtLen(pts[0].distanceTo(pts[i]))}`;
        o.labels.push({ el, at: pts[0].clone().add(pts[i]).multiplyScalar(0.5) });
      }
    } else if (m.type === 'element') {
      const el = this.#label('element');
      el.textContent = this.fmtVol(m.volume, !m.closed);
      o.labels.push({ el, at: pts[0], offset: -18 });
    } else if (m.type === 'angle' && pts.length >= 2) {
      const main = this.#line(pts, color);
      this.group.add(main);
      o.lines.push(main);
      if (pts.length === 3) {
        const el = this.#label('angle');
        el.textContent = `${this.fmtNum3(angleOf(pts), 2)}°`;
        o.labels.push({ el, at: pts[1], offset: -18 });
      }
    } else if (m.type === 'area' && pts.length >= 2) {
      const closed = this.current !== m && pts.length >= 3;
      const main = this.#line(closed ? [...pts, pts[0]] : pts, color);
      this.group.add(main);
      o.lines.push(main);
      if (closed) {
        const el = this.#label('area');
        el.textContent = this.fmtArea(polygonArea(pts));
        o.labels.push({ el, at: pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length) });
      }
    } else if (pts.length >= 2) {
      const main = this.#line(pts, color);
      this.group.add(main);
      o.lines.push(main);
      for (let i = 1; i < pts.length; i++) {
        const el = this.#label(m.type);
        el.textContent = this.fmtLen(pts[i - 1].distanceTo(pts[i]));
        o.labels.push({ el, at: pts[i - 1].clone().add(pts[i]).multiplyScalar(0.5) });
      }
      if (m.type === 'distance') {
        // helper legs: horizontal and vertical component
        const [a, b] = pts;
        const corner = new THREE.Vector3(b.x, a.y, b.z);
        if (Math.abs(b.y - a.y) > 1e-4 && a.distanceTo(corner) > 1e-4) {
          const legs = this.#line([a, corner, b], color, true);
          legs.material.opacity = 0.45;
          this.group.add(legs);
          o.lines.push(legs);
        }
      }
      if (m.type === 'chain' && pts.length > 2 && this.current !== m) {
        const el = this.#label('chain total');
        el.textContent = `Σ ${this.fmtLen(this.length(m))}`;
        o.labels.push({ el, at: pts[pts.length - 1], offset: -22 });
      }
    }
    this.#markSelected(m);
  }

  #markSelected(m) {
    if (m.id !== this.selected) return;
    for (const l of m.objects.lines) l.material.color.set(SEL_COLOR);
    for (const x of [...m.objects.labels, ...m.objects.dots]) x.el.classList.add('sel');
  }

  #updateLabels() {
    const place = (el, at, offset = 0) => {
      const s = this.viewer.toScreen(at);
      if (!s) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.style.transform = `translate(${s.x}px, ${s.y + offset}px) translate(-50%, -50%)`;
    };
    for (const m of this.laserHover ? [...this.items, this.laserHover] : this.items) {
      if (!m.objects) continue;
      for (const d of m.objects.dots) place(d.el, d.at);
      for (const l of m.objects.labels) place(l.el, l.at, l.offset || 0);
    }
    if (this.firstObject?.dot) place(this.firstObject.dot.el, this.firstObject.dot.at);
    if (this.previewLabel && !this.previewLabel.hidden && this.previewLabel._anchor) place(this.previewLabel, this.previewLabel._anchor);
    this.#positionMarker();
  }

  /** Redraws labels after a language or unit change. */
  refresh() {
    for (const m of this.items) {
      if (m.type === 'spot') m.info = this.#spotInfo(m.points[0], m.info?.hit);
      this.#redraw(m);
    }
    this.#emit();
  }

  // ------------------------------------------------------------------ values
  length(m) {
    if (m.type === 'objects') return m.dist;
    let l = 0;
    for (let i = 1; i < m.points.length; i++) l += m.points[i - 1].distanceTo(m.points[i]);
    return l;
  }

  /** Distance components in IFC axes: dx, dy, dz and the horizontal distance. */
  components(m) {
    const a = this.viewer.toIfc(m.points[0]);
    const b = this.viewer.toIfc(m.points[m.points.length - 1]);
    const d = b.clone().sub(a);
    return { dx: d.x, dy: d.y, dz: d.z, horizontal: Math.hypot(d.x, d.y), slope: Math.hypot(d.x, d.y) > 1e-9 ? (d.z / Math.hypot(d.x, d.y)) * 100 : null };
  }

  #spotInfo(p, hit) {
    const ifc = this.viewer.toIfc(p);
    const ref = this.viewer.models[0];
    const info = { ifc, hit: hit ? { model: hit.model, id: hit.id } : null };
    info.map = ref?.toMap ? ref.toMap(ifc) : null;
    if (!info.map && ref?.georef?.refElevation !== null && ref?.georef?.refElevation !== undefined) info.refElevation = ref.georef.refElevation;
    const model = hit?.model;
    if (model?.storeyInfo) {
      const st = model.storeyInfo(hit.id);
      if (st) info.storey = st;
    }
    if (model) {
      info.element = `${model.typeName(hit.id)} – ${model.label(hit.id)}`;
    }
    if (this.alignments?.alignments.length) {
      info.align = this.alignments.locate({ x: ifc.x, y: ifc.y, z: ifc.z });
    }
    return info;
  }

  #spotLabel(info) {
    const geo = !!info.map;
    const c = geo ? { x: info.map.e, y: info.map.n, z: info.map.h } : info.ifc;
    const names = geo ? { x: 'E', y: 'N', z: 'H' } : { x: 'X', y: 'Y', z: 'Z' };
    const parts = [];
    for (const k of ['x', 'y', 'z']) {
      if (!this.spotShow[k]) continue;
      parts.push(`${names[k]} ${k === 'z' ? this.fmtLen(c[k], true) : this.fmtLen(c[k])}`);
    }
    return parts.length ? parts.join('\n') : '•';
  }

  /** Chooses which coordinates the spot labels show (x, y, z). */
  setSpotShow(key, on) {
    this.spotShow[key] = on;
    try { localStorage.setItem('onlineifc.spotLabel', JSON.stringify(this.spotShow)); } catch { /* ignore */ }
    this.refresh();
  }

  /** Chooses the length unit ('m', 'mm', 'ft', 'ftin'); remembered in the browser, labels redrawn. */
  setUnit(u) {
    this.unit = u;
    try { localStorage.setItem(UNIT_KEY, u); } catch { /* ignore */ }
    this.refresh();
  }

  get imperial() { return this.unit === 'ft' || this.unit === 'ftin'; }

  fmtLen(v, signed = false) {
    if (this.unit === 'ftin') return fmtFtIn(v, signed);
    if (this.unit === 'ft') return `${signed && v >= 0 ? '+' : ''}${(v / FT).toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} ft`;
    const mm = this.unit === 'mm';
    const n = mm ? v * 1000 : v;
    const s = n.toLocaleString(undefined, { minimumFractionDigits: mm ? 0 : 3, maximumFractionDigits: mm ? 0 : 3 });
    return `${signed && n >= 0 ? '+' : ''}${s} ${mm ? 'mm' : 'm'}`;
  }

  fmtArea(a) { return this.imperial ? `${this.fmtNum3(a / FT ** 2, 2)} ft²` : `${this.fmtNum3(a, 2)} m²`; }

  fmtVol(x, approx = false) { return `${this.imperial ? `${this.fmtNum3(x / FT ** 3)} ft³` : `${this.fmtNum3(x)} m³`}${approx ? ' ≈' : ''}`; }

  fmtCoord(v) {
    return v.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  }

  /** All measurements as rows for the panel and for copying. */
  rows() {
    return this.items.filter((m) => m.points.length).map((m, i) => {
      const n = i + 1;
      if (m.type === 'spot') {
        const info = m.info;
        const lines = [
          [t('measure.x'), this.fmtCoord(info.ifc.x)],
          [t('measure.y'), this.fmtCoord(info.ifc.y)],
          [t('measure.z'), this.fmtCoord(info.ifc.z)],
        ];
        if (info.map) {
          lines.push([t('measure.e'), this.fmtCoord(info.map.e)], [t('measure.n'), this.fmtCoord(info.map.n)], [t('measure.h'), this.fmtCoord(info.map.h)]);
          if (info.map.crs) lines.push([t('measure.crs'), info.map.crs]);
          const from = this.viewer.models[0]?.crs || this.viewer.projectCrs;
          for (const x of inDisplaySystems(this.viewer.displayCrs, from, info.map.e, info.map.n)) {
            lines.push([`${t('measure.e')} · ${x.code}`, this.fmtCoord(x.e)], [`${t('measure.n')} · ${x.code}`, this.fmtCoord(x.n)]);
          }
        } else if (info.refElevation !== undefined) {
          lines.push([t('measure.aboveSea'), this.fmtCoord(info.ifc.z + info.refElevation)]);
        }
        if (info.storey?.elevation !== null && info.storey?.elevation !== undefined) {
          lines.push([t('measure.aboveStorey', { name: info.storey.name }), this.fmtLen(info.ifc.z - info.storey.elevation, true)]);
        }
        if (info.element) lines.push([t('measure.element'), info.element]);
        if (info.align) {
          const a = info.align;
          lines.push([t('aln.alignment'), a.alignment.name], [t('aln.station'), formatStation(a.station, this.alignments.format)],
            [t('aln.offset'), this.fmtLen(a.offset, true)]);
          if (a.dz !== null) lines.push([t('aln.aboveProfile'), this.fmtLen(a.dz, true)]);
        }
        return { m, n, title: `${t('measure.spot')} ${n}`, value: this.#spotLabel(info).replace(/\n/g, ' · '), lines };
      }
      if (m.type === 'objects') {
        const c = this.components(m);
        const cc = this.components({ points: m.centres });
        return {
          m, n, title: `${t('measure.objects')} ${n}`, value: this.fmtLen(m.dist),
          lines: [
            [t('measure.nearest'), this.fmtLen(m.dist)],
            [t('measure.horizontal'), this.fmtLen(c.horizontal)], [t('measure.dz'), this.fmtLen(c.dz, true)],
            [t('measure.centres'), this.fmtLen(m.cdist)],
            [`${t('measure.centres')} – ${t('measure.horizontal').toLowerCase()}`, this.fmtLen(cc.horizontal)], [`${t('measure.centres')} – ΔZ`, this.fmtLen(cc.dz, true)],
            ['A', m.names[0]], ['B', m.names[1]],
          ],
        };
      }
      if (m.type === 'laser') {
        const segs = m.kinds.map((k, i) => [k, this.fmtLen(m.points[0].distanceTo(m.points[i + 1]))]);
        return {
          m, n, title: `${t('measure.laser')} ${n}`, value: segs.map(([k, v]) => `${LASER_GLYPH[k]} ${v}`).join(' · '),
          lines: [...segs.map(([k, v]) => [t(`measure.laser.${k}`), v]), [t('measure.element'), m.name]],
        };
      }
      if (m.type === 'element') {
        return {
          m, n, title: `${t('measure.element2')} ${n}`, value: this.fmtVol(m.volume, !m.closed),
          lines: [
            [t('measure.volume'), `${this.fmtVol(m.volume)}${m.closed ? '' : ` (${t('measure.notClosed')})`}`],
            [t('measure.surface'), this.fmtArea(m.area)],
            [t('measure.size'), m.size.map((x) => this.fmtLen(x)).join(' × ')],
            [t('measure.element'), m.name],
          ],
        };
      }
      if (m.type === 'angle') {
        const inProgress = this.current === m;
        const lines = [];
        if (m.points.length === 3) {
          const ifc = m.points.map((p) => this.viewer.toIfc(p));
          const plan = ifc.map((p) => new THREE.Vector3(p.x, p.y, 0));
          lines.push([t('measure.anglePlan'), `${this.fmtNum3(angleOf(plan), 2)}°`], ['BA / BC', `${this.fmtLen(m.points[1].distanceTo(m.points[0]))} / ${this.fmtLen(m.points[1].distanceTo(m.points[2]))}`]);
        }
        return { m, n, title: `${t('measure.angle')} ${n}${inProgress ? ` (${t('measure.inProgress')})` : ''}`, value: m.points.length === 3 ? `${this.fmtNum3(angleOf(m.points), 2)}°` : '–', lines };
      }
      if (m.type === 'area') {
        const inProgress = this.current === m;
        const ok = m.points.length >= 3;
        const ifc = m.points.map((p) => this.viewer.toIfc(p));
        const plan = ifc.map((p) => new THREE.Vector3(p.x, p.y, 0));
        let per = 0;
        for (let i = 0; i < m.points.length; i++) per += m.points[i].distanceTo(m.points[(i + 1) % m.points.length]);
        return {
          m, n, title: `${t('measure.area')} ${n}${inProgress ? ` (${t('measure.inProgress')})` : ''}`, value: ok ? this.fmtArea(polygonArea(m.points)) : '–',
          lines: ok ? [[t('measure.areaPlan'), this.fmtArea(polygonArea(plan))], [t('measure.perimeter'), this.fmtLen(per)], [t('measure.points'), fmtNum(m.points.length)]] : [],
        };
      }
      const len = this.length(m);
      const lines = [];
      if (m.points.length >= 2) {
        const c = this.components(m);
        if (m.type === 'distance') {
          lines.push([t('measure.horizontal'), this.fmtLen(c.horizontal)], [t('measure.dz'), this.fmtLen(c.dz, true)],
            ['ΔX / ΔY', `${this.fmtLen(c.dx, true)} / ${this.fmtLen(c.dy, true)}`]);
          if (c.slope !== null && Math.abs(c.dz) > 1e-4) {
            const n1 = Math.abs(c.horizontal / c.dz);
            lines.push([t('measure.slope'), `${c.slope.toFixed(2)} % · ${(c.slope * 10).toFixed(1)} ‰ · 1:${n1 >= 100 ? Math.round(n1) : n1.toFixed(2)} · ${(Math.atan(c.slope / 100) * 180 / Math.PI).toFixed(2)}°`]);
          }
          if (this.alignments?.alignments.length) {
            const pa = this.viewer.toIfc(m.points[0]), pb = this.viewer.toIfc(m.points[m.points.length - 1]);
            const A = this.alignments.locate(pa), B = this.alignments.locate(pb);
            if (A && B && A.alignment === B.alignment) {
              const f = this.alignments.format;
              lines.push([t('aln.stationFromTo'), `${formatStation(A.station, f)} → ${formatStation(B.station, f)}`],
                [t('aln.dStation'), this.fmtLen(B.s - A.s, true)]); // along the alignment, also across a jump in the chainage (#160)
            }
          }
        } else {
          lines.push([t('measure.segments'), fmtNum(m.points.length - 1)]);
        }
      }
      const inProgress = this.current === m;
      return {
        m, n,
        title: `${t(m.type === 'chain' ? 'measure.chain' : 'measure.distance')} ${n}${inProgress ? ` (${t('measure.inProgress')})` : ''}`,
        value: m.points.length >= 2 ? this.fmtLen(len) : '–',
        lines,
      };
    });
  }

  /** A number with up to d decimals in the language's format. */
  fmtNum3(x, d = 3) { return Number.isFinite(x) ? fmtNum(Math.round(x * 10 ** d) / 10 ** d) : '–'; }

  /** Text for the clipboard (tab separated). */
  toText(id) {
    const out = [];
    for (const r of this.rows()) {
      if (id != null && r.m.id !== id) continue;
      out.push(`${r.title}\t${r.value}`);
      for (const [k, v] of r.lines) out.push(`\t${k}\t${v}`);
    }
    return out.join('\n');
  }

  /** Zooms the camera to a measurement. */
  focus(id) {
    const m = this.items.find((x) => x.id === id);
    if (!m?.points.length) return;
    const box = new THREE.Box3().setFromPoints([...m.points, ...(m.centres || [])]);
    box.expandByScalar(Math.max(1, box.getSize(new THREE.Vector3()).length() * 0.3));
    this.viewer.fitBox(box);
  }
}

/** A length (m) in feet and inches to the nearest 1/16″, e.g. 12' 3 5/16". */
export function fmtFtIn(v, signed = false) {
  let s16 = Math.round((Math.abs(v) / 0.0254) * 16);
  const sign = v < 0 && s16 ? '-' : signed ? '+' : '';
  const ft = Math.floor(s16 / 192);
  s16 -= ft * 192;
  const inch = Math.floor(s16 / 16);
  let f = s16 % 16, den = 16;
  while (f && f % 2 === 0) { f /= 2; den /= 2; }
  return `${sign}${ft.toLocaleString()}' ${inch}${f ? ` ${f}/${den}` : ''}"`;
}

/** Distance on the screen from (x, y) to the segment a–b. */
function segDist(x, y, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}

/** The angle ABC in degrees (three points). */
export function angleOf([a, b, c]) {
  const u = a.clone().sub(b), v = c.clone().sub(b);
  const d = u.length() * v.length();
  return d > 1e-12 ? (Math.acos(Math.min(1, Math.max(-1, u.dot(v) / d))) * 180) / Math.PI : 0;
}

/** Area of a polygon in 3D (Newell): of its best plane. */
export function polygonArea(pts) {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n.length() / 2;
}

/**
 * Volume (m³, of the closed surface: signed tetrahedra), surface area (m²) and size (IFC X, Y, Z) of
 * an element from its triangles; closed: every edge is shared by two triangles (else the volume is an
 * estimate). Null without geometry.
 */
export function elementQuantities(viewer, model, id) {
  const P = elementTriangles(model, id);
  if (P.length < 9) return null;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), o = new THREE.Vector3(P[0], P[1], P[2]);
  let vol = 0, area = 0;
  const edges = new Map();
  const key = (i) => `${Math.round(P[i] * 1e4)},${Math.round(P[i + 1] * 1e4)},${Math.round(P[i + 2] * 1e4)}`;
  const box = new THREE.Box3();
  for (let i = 0; i < P.length; i += 9) {
    a.set(P[i], P[i + 1], P[i + 2]).sub(o); b.set(P[i + 3], P[i + 4], P[i + 5]).sub(o); c.set(P[i + 6], P[i + 7], P[i + 8]).sub(o);
    vol += a.dot(b.clone().cross(c)) / 6;
    area += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    const k = [key(i), key(i + 3), key(i + 6)];
    for (let e = 0; e < 3; e++) { const ab = [k[e], k[(e + 1) % 3]].sort().join('|'); edges.set(ab, (edges.get(ab) || 0) + 1); }
    for (let j = 0; j < 9; j += 3) box.expandByPoint(viewer.toIfc(new THREE.Vector3(P[i + j], P[i + j + 1], P[i + j + 2])));
  }
  let closed = true;
  for (const n of edges.values()) if (n % 2) { closed = false; break; }
  const s = box.getSize(new THREE.Vector3());
  return { volume: Math.abs(vol), area, closed, size: [s.x, s.y, s.z] };
}

/** The triangles of an element, in world coordinates (non-indexed). */
export function elementTriangles(model, id) {
  model.group.updateMatrixWorld(true);
  const M = model.group.matrixWorld, v = new THREE.Vector3(), out = [];
  for (const b of model.buckets) {
    const P = b.positions, I = b.index;
    for (const it of b.items) {
      if (it.id !== id) continue;
      for (let k = it.start; k < it.start + it.count; k++) {
        const vi = I[k] * 3;
        v.set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(M);
        out.push(v.x, v.y, v.z);
      }
    }
  }
  return new Float32Array(out);
}

/**
 * Shortest distance between the surfaces of two elements ({model, id}) and their centres (the
 * middle of their bounding boxes), in viewer coordinates (#128): {a, b (nearest points), dist, ca, cb},
 * or null when one has no geometry. Touching or overlapping elements give 0.
 */
export function objectDistance(viewer, A, B) {
  const pa = elementTriangles(A.model, A.id), pb = elementTriangles(B.model, B.id);
  if (pa.length < 9 || pb.length < 9) return null;
  const geom = (p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.boundsTree = new MeshBVH(g); return g; };
  const ga = geom(pa), gb = geom(pb);
  const t1 = { point: new THREE.Vector3(), distance: Infinity }, t2 = { point: new THREE.Vector3(), distance: Infinity };
  ga.boundsTree.closestPointToGeometry(gb, new THREE.Matrix4(), t1, t2);
  // surfaces that cross each other: distance 0 where they meet
  let dist = t1.distance;
  if (dist > 0 && ga.boundsTree.intersectsGeometry(gb, new THREE.Matrix4())) dist = 0;
  const ca = A.model.getBox([A.id]).getCenter(new THREE.Vector3()), cb = B.model.getBox([B.id]).getCenter(new THREE.Vector3());
  ga.dispose(); gb.dispose();
  return { a: t1.point.clone(), b: t2.point.clone(), dist, ca, cb };
}
