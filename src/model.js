// A loaded IFC model: geometry, visibility, colours, selection, metadata and editing.
import * as THREE from 'three';
import { WebIFC } from './webifc.js'; // loaded with the first model (getApi)
import { acceleratedRaycast } from 'three-mesh-bvh';
import { bvhFor } from './bvh.js';
import { bucketBox, expandInstanced, transformVerts } from './ifc-geometry.js';
import { fmtValue, prettyTypeName, prettyRawName, decodeIfcString } from './ifc.js';
import { t } from './i18n.js';
import { layerSetUsage } from './inspect.js';
import { ramp, percentiles } from './pointcloud.js';
import { meshEdges } from './edges.js';
import { unitScale, readLengthScale, readUnitScale } from './units.js';
import { canChangeClass, predefinedOf, targetClasses } from './reclass.js';

// a natural ramp for terrain heights (#90): green lowland, ochre, brown, white tops
const EARTH = [[70, 125, 70], [150, 170, 90], [200, 180, 110], [150, 110, 70], [235, 235, 230]];
function rampEarth(t) {
  t = Math.max(0, Math.min(1, t)) * (EARTH.length - 1);
  const i = Math.min(EARTH.length - 2, Math.floor(t)), f = t - i, a = EARTH[i], b = EARTH[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

let nextUid = 1;
const XRAY_OPACITY = 0.12;
const PICK_MATERIAL = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/**
 * Frees a geometry that borrows its vertex attributes from a bucket (fades, highlights): only its
 * own index. three.js deletes the GPU buffers of every attribute of a disposed geometry, and the
 * bucket would then upload all its vertices again at the next frame.
 */
function disposeView(g) {
  for (const k of Object.keys(g.attributes)) g.deleteAttribute(k);
  g.dispose();
}

/** Removes a fade or highlight mesh: an instanced one shares its bucket's geometry, only its matrices are its own. */
function dropView(o) {
  o.removeFromParent();
  if (o.isInstancedMesh) o.dispose(); else disposeView(o.geometry);
}

/** An InstancedMesh of a bucket's instances k (indexes into b.inst), with matrices of its own. */
/** Render styles (#321): surfaces, lines, which edges. */
export const RENDER_STYLES = {
  shaded: { fill: true, lines: null },
  edges: { fill: true, lines: 'edges' },
  triangles: { fill: true, lines: 'all' },
  wireframe: { fill: false, lines: 'edges' },
};

/** Takes a bucket's lines out: their position attribute is the bucket's, index and matrices are their own. */
function dropLines(b) {
  if (!b.lines) return;
  b.lines.removeFromParent();
  b.lines.geometry.deleteAttribute('position');
  b.lines.geometry.dispose();
  b.lines.material.dispose();
  b.lines = null;
}

function instancesOf(b, ks, material) {
  const mesh = new THREE.InstancedMesh(b.geometry, material, ks.length);
  const M = b.inst.matrices, arr = mesh.instanceMatrix.array;
  ks.forEach((k, j) => arr.set(M.subarray(k * 16, k * 16 + 16), j * 16));
  mesh.boundingBox = b.mesh.boundingBox;
  mesh.boundingSphere = b.mesh.boundingSphere;
  mesh.raycast = () => {}; // picking uses pickTargets
  return mesh;
}

/**
 * Shared uniforms of the cut faces (cutlines.js): `active` while the hatched cut faces cover the
 * cut, and the spacing of their hatching.
 */
export const sectionFill = {
  active: { value: 0 },
  // spacing and line width of the hatching in device pixels
  hatchSize: { value: new THREE.Vector2(9, 2) },
};

/**
 * Colour styles for the original colours: the file colours, toned for a calmer or clearer picture.
 * sat: saturation factor, mix/to: blend towards a colour, light: lightness shift.
 */
export const COLOR_STYLES = {
  original: null,
  muted: { sat: 0.55, mix: 0.18, to: 0xd9d6cf, light: 0.02 },
  cvd: { cvd: true },
  light: { sat: 0.25, mix: 0.7, to: 0xeceae6, light: 0 },
  vivid: { sat: 1.45, mix: 0, to: 0xffffff, light: -0.03 },
};
export const colorStyle = { name: 'original' };
const tmpHsl = { h: 0, s: 0, l: 0 };
const styleCache = new Map();
/**
 * Okabe–Ito: a palette whose colours stay apart with the common kinds of colour blindness
 * (red–green: protan / deutan, and blue–yellow: tritan).
 */
export const OKABE_ITO = ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#56B4E9', '#CC79A7', '#F0E442', '#000000'];
// hue ranges (degrees) of the file colours -> Okabe–Ito colour
const CVD_HUES = [[15, 0xd55e00], [40, 0xe69f00], [75, 0xf0e442], [175, 0x009e73], [215, 0x56b4e9], [265, 0x0072b2], [330, 0xcc79a7], [360, 0xd55e00]];

/** Colour-blind friendly: a file colour snaps to the Okabe–Ito colour of its hue; greys stay grey. */
function cvdColor(c) {
  const out = c.clone();
  out.getHSL(tmpHsl);
  if (tmpHsl.s < 0.12) return out; // grey, white, black: unchanged
  const deg = tmpHsl.h * 360;
  const hex = CVD_HUES.find(([lim]) => deg < lim)[1];
  const l = tmpHsl.l;
  out.setHex(hex).getHSL(tmpHsl);
  // keep a little of the original lightness, so elements of the same hue stay apart
  out.setHSL(tmpHsl.h, tmpHsl.s, Math.min(0.92, Math.max(0.12, 0.7 * tmpHsl.l + 0.3 * l)));
  return out;
}

/** The colour shown for a file colour in the current style. */
export function styledColor(c) {
  const st = COLOR_STYLES[colorStyle.name];
  if (!st) return c;
  const key = `${colorStyle.name}|${c.getHex()}`;
  let out = styleCache.get(key);
  if (!out && st.cvd) { out = cvdColor(c); styleCache.set(key, out); }
  if (!out) {
    out = c.clone();
    out.getHSL(tmpHsl);
    out.setHSL(tmpHsl.h, Math.min(1, tmpHsl.s * st.sat), Math.min(1, Math.max(0, tmpHsl.l + st.light)));
    if (st.mix) out.lerp(new THREE.Color(st.to), st.mix);
    styleCache.set(key, out);
  }
  return out;
}

/*
 * Cut faces (#37): while the hatched cut faces are shown (uSectionActive), the model materials
 * discard their back faces, so the inside of cut solids is shown only by the faces that
 * cutlines.js computes in the section plane. While they are being computed, or with "Hatch cut
 * faces" off, back faces are drawn as usual.
 */
function installSectionFill(material) {
  material.userData.sectionFill = true; // cutlines.js cuts the meshes with this material
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSectionActive = sectionFill.active;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSectionActive;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n#if NUM_CLIPPING_PLANES > 0\nif (uSectionActive > 0.5 && !gl_FrontFacing) discard;\n#endif');
  };
  material.customProgramCacheKey = () => 'ifc-section-4';
}

/** Index of the last entry of the sorted array `starts` that is <= pos (binary search): the element an index position belongs to. */
function lastStartAtOrBefore(starts, pos) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/**
 * web-ifc 0.0.78 still lists a deleted line in GetLineIDsWithType (GetLine then gives undefined), so
 * every loop over a type would trip over a line that an undo deleted. The first deletion in a model
 * wraps that call on its (shared) IfcAPI once, so it leaves out the deleted ids of each model.
 */
const deletedIds = new WeakMap(); // api -> Map(modelID -> Set of deleted ids)
function hideDeleted(api, mid, gone) {
  if (!deletedIds.has(api)) {
    const byModel = new Map(), orig = api.GetLineIDsWithType.bind(api);
    api.GetLineIDsWithType = (m, ...rest) => {
      const v = orig(m, ...rest), g = byModel.get(m);
      if (!g?.size) return v;
      const ids = [];
      for (let i = 0; i < v.size(); i++) if (!g.has(v.get(i))) ids.push(v.get(i));
      return { size: () => ids.length, get: (i) => ids[i] };
    };
    deletedIds.set(api, byModel);
  }
  deletedIds.get(api).set(mid, gone);
}

export class IfcModel {
  constructor({ name, api, modelID, buckets, schema, fileSize, coordMatrix, spaceIds, sourceBlob }) {
    this.uid = nextUid++;
    this.name = name;
    this.api = api;
    this.modelID = modelID;
    this.schema = schema;
    this.fileSize = fileSize;
    this.coordMatrix = coordMatrix;
    this.rawCoordMatrix = coordMatrix.clone(); // as read by web-ifc
    this.unitFix = 1; // correction of a wrong length unit in the file (1000: "says mm but is m")
    this.spaceIds = spaceIds || new Set();
    this.sourceBlob = sourceBlob || null; // original file (File/Blob, read lazily), used while there are no edits
    this.version = 0; // incremented on every metadata edit
    this.changes = []; // human readable change log

    this.group = new THREE.Group();
    this.group.name = name;
    this.group.matrixAutoUpdate = false;

    this.visible = true;
    this.overrideColor = null; // THREE.Color, or null for the original colours
    this.opacity = 1;
    this.hidden = new Set(); // skjulte expressIDs
    this.elementOpacity = new Map(); // expressID -> own transparency (0..1)
    this.elementColor = new Map(); // expressID -> own colour (0xRRGGBB)
    this.xrayKeep = null; // X-ray mode: Set of elements kept solid (everything else is faded)
    this.selected = new Set();
    this.highlightMaterial = null;
    this.renderStyle = 'shaded'; // #321

    this.buckets = buckets.map((b) => this.#createBucket(b));
    this.elementIds = new Set();
    for (const b of this.buckets) {
      if (b.inst) for (const id of b.inst.ids) this.elementIds.add(id);
      else for (const it of b.items) this.elementIds.add(it.id);
    }

    // Spaces are hidden by default.
    for (const id of this.spaceIds) this.hidden.add(id);
    this.#rebuildAll();
  }

  #createBucket(b) {
    if (b.inst) return this.#createInstanced(b);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3, b.normals instanceof Int8Array));
    geometry.setIndex(new THREE.BufferAttribute(b.index, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    installSectionFill(material);
    const mesh = new THREE.Mesh(geometry, material);
    const bucket = {
      ...b,
      geometry,
      material,
      mesh,
      // current (visible) ranges in the index buffer, for picking
      curStarts: null,
      curIds: null,
      highlight: null,
    };
    mesh.userData.model = this;
    mesh.userData.bucket = bucket;
    this.group.add(mesh);
    this.#applyMaterial(bucket);
    return bucket;
  }

  /**
   * A bucket of one shared geometry with a matrix per element (#60), drawn as one InstancedMesh.
   * Tools that read whole buckets (positions, normals, index, items) get them expanded, on first use.
   */
  #createInstanced(b) {
    const { verts, index, ids, matrices } = b.inst;
    const vc = verts.length / 6, P = new Float32Array(vc * 3), N = new Float32Array(vc * 3);
    for (let k = 0; k < vc; k++) for (let j = 0; j < 3; j++) { P[k * 3 + j] = verts[k * 6 + j]; N[k * 3 + j] = verts[k * 6 + 3 + j]; }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    installSectionFill(material);
    const mesh = new THREE.InstancedMesh(geometry, material, ids.length);
    mesh.instanceMatrix.array.set(matrices);
    mesh.computeBoundingBox(); // of all instances: kept while some are hidden
    mesh.computeBoundingSphere();
    const bucket = { color: b.color, opacity: b.opacity, inst: b.inst, geometry, material, mesh, curStarts: null, curIds: null, highlight: null };
    let full = null;
    const expanded = () => (full ||= expandInstanced(b.inst));
    for (const k of ['positions', 'normals', 'index', 'items']) Object.defineProperty(bucket, k, { get: () => expanded()[k] });
    mesh.userData.model = this;
    mesh.userData.bucket = bucket;
    this.group.add(mesh);
    this.#applyMaterial(bucket);
    return bucket;
  }

  /**
   * Instanced buckets as ordinary ones, for what moves or colours single vertices (height colours,
   * a coordinate conversion that is not a similarity).
   */
  #deinstance() {
    if (!this.buckets.some((b) => b.inst)) return;
    const ex = this.explodeF;
    if (ex) this.setExplode(0);
    this.buckets = this.buckets.map((b) => {
      if (!b.inst) return b;
      for (const o of [b.mesh, b.highlight, b.pickMesh, ...(b.fades || [])]) if (o) dropView(o);
      dropLines(b);
      b.geometry.dispose(); b.material.dispose();
      return this.#createBucket({ color: b.color, opacity: b.opacity, ...expandInstanced(b.inst) });
    });
    this._itemsById = null;
    this.#rebuildAll();
    if (ex) this.setExplode(ex);
  }

  // ---------------------------------------------------------------- appearance
  #applyMaterial(b) {
    const m = b.material;
    const ramp = !!this.heightColors && !this.overrideColor && !!b.geometry.getAttribute('color');
    if (m.vertexColors !== ramp) { m.vertexColors = ramp; m.needsUpdate = true; }
    if (ramp) m.color.set(0xffffff);
    else m.color.copy(this.overrideColor || this.baseColor || styledColor(b.color));
    const op = b.opacity * this.opacity * (this.xrayKeep ? XRAY_OPACITY : 1);
    const transparent = op < 0.999;
    if (m.transparent !== transparent) m.needsUpdate = true;
    m.transparent = transparent;
    m.opacity = op;
    m.depthWrite = !transparent;
    this.#styleFill(m);
    if (b.lines) this.#styleLines(b);
    for (const f of b.fades || []) this.#styleFade(b, f);
    this.onChange?.();
  }

  /** Surfaces in the render style: hidden in wireframe (cut faces still come from them), pushed back behind their lines. */
  #styleFill(m) {
    const st = RENDER_STYLES[this.renderStyle];
    m.visible = st.fill;
    m.polygonOffset = !!st.lines;
    m.polygonOffsetFactor = 1;
    m.polygonOffsetUnits = 1;
  }

  #styleLines(b) {
    const c = b.lines.material.color.copy(b.material.color);
    if (RENDER_STYLES[this.renderStyle].fill) c.multiplyScalar(0.12); // dark edges on the surfaces (linear colour: about 40 % of the brightness)
  }

  /** Render style (#321): 'shaded', 'edges', 'triangles' or 'wireframe'. Display only. */
  setRenderStyle(style) {
    if (!RENDER_STYLES[style] || style === this.renderStyle) return;
    const kind = RENDER_STYLES[style].lines;
    if (kind !== RENDER_STYLES[this.renderStyle].lines) for (const b of this.buckets) { dropLines(b); b.edges = null; } // other edges, or none
    this.renderStyle = style;
    for (const b of this.buckets) { this.#updateLines(b); this.#applyMaterial(b); }
  }

  /**
   * The lines of a bucket for its shown elements (X-ray: the kept ones). The edges are found once
   * per bucket and style, on first use (#321): per element in a merged bucket, of the one shared
   * geometry in an instanced one.
   */
  #updateLines(b) {
    const kind = RENDER_STYLES[this.renderStyle].lines;
    if (!kind) return dropLines(b);
    const pos = b.geometry.getAttribute('position');
    const all = kind === 'all';
    if (!b.edges) {
      // shortcut: found on the main thread, a few seconds for the largest models; a worker if that hurts
      if (b.inst) b.edges = { index: Uint32Array.from(meshEdges(pos.array, b.geometry.index.array, 0, b.geometry.index.count, { all })) };
      else {
        const out = [], starts = new Int32Array(b.items.length + 1);
        b.items.forEach((it, k) => { starts[k] = out.length; meshEdges(pos.array, b.index, it.start, it.count, { all, out }); });
        starts[b.items.length] = out.length;
        b.edges = { index: Uint32Array.from(out), starts };
      }
    }
    const keep = this.xrayKeep;
    const shown = (id) => !this.hidden.has(id) && (!keep || keep.has(id));
    let g;
    if (b.inst) {
      const { ids, matrices } = b.inst, M = [];
      ids.forEach((id, k) => { if (shown(id)) M.push(k); });
      const arr = new Float32Array(M.length * 16);
      M.forEach((k, j) => arr.set(matrices.subarray(k * 16, k * 16 + 16), j * 16));
      g = new THREE.InstancedBufferGeometry();
      g.setAttribute('instanceMatrix', new THREE.InstancedBufferAttribute(arr, 16));
      g.instanceCount = M.length;
      g.setIndex(new THREE.BufferAttribute(b.edges.index, 1));
      g.boundingSphere = b.mesh.boundingSphere;
    } else {
      const { index, starts } = b.edges;
      const every = b.items.every((it) => shown(it.id));
      let sub = index;
      if (!every) {
        const parts = [];
        b.items.forEach((it, k) => { if (shown(it.id)) parts.push(index.subarray(starts[k], starts[k + 1])); });
        sub = new Uint32Array(parts.reduce((n, a) => n + a.length, 0));
        let o = 0;
        for (const a of parts) { sub.set(a, o); o += a.length; }
      }
      g = new THREE.BufferGeometry();
      g.setIndex(new THREE.BufferAttribute(sub, 1));
      g.boundingSphere = b.geometry.boundingSphere;
    }
    g.setAttribute('position', pos);
    if (b.lines) {
      // the same object with a new geometry: keep the material, free the old index and matrices
      const old = b.lines.geometry;
      old.deleteAttribute('position');
      old.dispose();
      b.lines.geometry = g;
    } else {
      const mat = new THREE.LineBasicMaterial();
      // drawn per instance like the InstancedMesh: three.js reads instanceMatrix from the geometry
      if (b.inst) mat.defines = { USE_INSTANCING: '' };
      b.lines = new THREE.LineSegments(g, mat);
      b.lines.raycast = () => {};
      b.lines.userData = { model: this, bucket: b, lines: true };
      this.group.add(b.lines);
      this.#styleLines(b);
    }
  }

  setColor(color) {
    this.overrideColor = color ? new THREE.Color(color) : null;
    for (const b of this.buckets) this.#applyMaterial(b);
  }

  /**
   * Colours the surfaces by height (terrain, #45): a ramp between the 2 % and 98 % heights of the
   * model. A model colour chosen in the browser still wins.
   */
  setHeightColors(mode) {
    // false: off; 'default' (or true): blue - teal - yellow - red; 'earth': green - ochre - brown - white (#90)
    mode = mode === true ? 'default' : mode || false;
    this.heightColors = mode;
    if (mode) this.#deinstance();
    const rampOf = mode === 'earth' ? rampEarth : ramp;
    if (mode) {
      let n = 0;
      for (const b of this.buckets) n += b.positions.length / 3;
      const ys = new Float32Array(n);
      let k = 0;
      for (const b of this.buckets) for (let i = 1; i < b.positions.length; i += 3) ys[k++] = b.positions[i];
      const [lo, hi] = percentiles(ys, 0.02, 0.98);
      const span = Math.max(1e-6, hi - lo);
      const c = new THREE.Color();
      for (const b of this.buckets) {
        const P = b.positions, col = new Float32Array(P.length);
        for (let i = 0; i < P.length; i += 3) {
          const [r, g, bb] = rampOf((P[i + 1] - lo) / span);
          c.setRGB(r / 255, g / 255, bb / 255, THREE.SRGBColorSpace);
          col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
        }
        b.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
      this.heightRange = [lo, hi];
    }
    // a draped orthophoto (#178) would cover the height colours: hidden while they are on
    for (const b of this.buckets) for (const o of b.mesh.children) if (o.userData.drape) o.visible = !mode && o.userData.ortho.visible;
    for (const b of this.buckets) this.#applyMaterial(b);
  }

  /** A colour used instead of the file's colours, below a colour chosen in the browser (terrain: green, #90). */
  setBaseColor(color) {
    this.baseColor = color ? new THREE.Color(color) : null;
    for (const b of this.buckets) this.#applyMaterial(b);
  }

  /** Re-applies the colours (after the colour style changed). */
  refreshColors() { for (const b of this.buckets) this.#applyMaterial(b); }

  setOpacity(op) {
    this.opacity = op;
    for (const b of this.buckets) this.#applyMaterial(b);
  }

  /**
   * Visibility: the model's own switch and the switch of its group in the model browser; the model
   * is shown when both are on. `visible` is the result.
   */
  setVisible(v) {
    this.ownVisible = v;
    this.#applyVisible();
  }

  setGroupHidden(off) {
    this.groupHidden = off;
    this.#applyVisible();
  }

  #applyVisible() {
    this.visible = this.ownVisible !== false && !this.groupHidden;
    this.group.visible = this.visible;
    this.onChange?.();
  }

  /** The name shown in the app: the alias, or the file name. */
  get displayName() { return this.alias || this.name; }

  // --------------------------------------------------------------- visibility
  #rebuild(b) {
    // Elements with their own colour/transparency are drawn in separate meshes (see #rebuildFades)
    const keep = this.xrayKeep;
    const faded = this.elementOpacity.size || this.elementColor.size || keep?.size
      ? (id) => this.elementOpacity.has(id) || this.elementColor.has(id) || !!keep?.has(id) : () => false;
    const excluded = (id) => this.hidden.has(id) || faded(id);
    if (b.inst) {
      // the shown instances' matrices first, and only those drawn
      const { ids, matrices } = b.inst, arr = b.mesh.instanceMatrix.array, cur = [];
      for (let k = 0; k < ids.length; k++) {
        if (excluded(ids[k])) continue;
        arr.set(matrices.subarray(k * 16, k * 16 + 16), cur.length * 16);
        cur.push(ids[k]);
      }
      b.mesh.count = cur.length;
      b.mesh.instanceMatrix.needsUpdate = true;
      b.curIds = Int32Array.from(cur);
      b.mesh.visible = cur.length > 0;
      this.#rebuildFades(b);
      if (RENDER_STYLES[this.renderStyle].lines) this.#updateLines(b);
      return;
    }
    const anyHidden = b.items.some((it) => excluded(it.id));
    const starts = [];
    const ids = [];
    if (!anyHidden) {
      if (b.geometry.index.array !== b.index) b.geometry.setIndex(new THREE.BufferAttribute(b.index, 1));
      for (const it of b.items) { starts.push(it.start); ids.push(it.id); }
    } else {
      let total = 0;
      for (const it of b.items) if (!excluded(it.id)) total += it.count;
      const out = new Uint32Array(total);
      let o = 0;
      for (const it of b.items) {
        if (excluded(it.id)) continue;
        starts.push(o); ids.push(it.id);
        out.set(b.index.subarray(it.start, it.start + it.count), o);
        o += it.count;
      }
      b.geometry.setIndex(new THREE.BufferAttribute(out, 1));
    }
    b.curStarts = Int32Array.from(starts);
    b.curIds = Int32Array.from(ids);
    b.mesh.visible = ids.length > 0;
    this.#rebuildFades(b);
    if (RENDER_STYLES[this.renderStyle].lines) this.#updateLines(b);
  }

  /**
   * Elements with their own colour and/or transparency are drawn in extra meshes,
   * one per bucket and style (colour + transparency).
   */
  #rebuildFades(b) {
    for (const f of b.fades || []) {
      dropView(f);
      f.material.dispose();
    }
    b.fades = [];
    const keep = this.xrayKeep;
    if (!this.elementOpacity.size && !this.elementColor.size && !keep?.size) return;
    const byStyle = new Map();
    const list = b.inst ? Array.from(b.inst.ids, (id, k) => ({ id, k })) : b.items;
    for (const it of list) {
      if (this.hidden.has(it.id)) continue;
      const kept = !!keep?.has(it.id);
      let op = this.elementOpacity.get(it.id);
      const col = this.elementColor.get(it.id);
      if (op === undefined && col === undefined && !kept) continue;
      if (keep && !kept) op = (op ?? 1) * XRAY_OPACITY; // styled elements are faded too in X-ray mode
      if (kept) op = 1;
      const key = `${col ?? 'base'}|${op ?? 1}`;
      if (!byStyle.has(key)) byStyle.set(key, { op: op ?? 1, col, items: [] });
      byStyle.get(key).items.push(it);
    }
    for (const { op, col, items } of byStyle.values()) {
      if (b.inst) {
        const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
        installSectionFill(mat);
        const mesh = instancesOf(b, items.map((it) => it.k), mat);
        mesh.userData = { model: this, bucket: b, fade: true, fadeOpacity: op, fadeColor: col, ids: Int32Array.from(items, (it) => it.id) };
        mesh.renderOrder = op < 0.999 ? 5 : 0;
        this.#styleFade(b, mesh);
        b.fades.push(mesh);
        this.group.add(mesh);
        continue;
      }
      let total = 0;
      for (const it of items) total += it.count;
      const out = new Uint32Array(total);
      const starts = [], ids = [];
      let o = 0;
      for (const it of items) {
        starts.push(o); ids.push(it.id);
        out.set(b.index.subarray(it.start, it.start + it.count), o);
        o += it.count;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', b.geometry.getAttribute('position'));
      g.setAttribute('normal', b.geometry.getAttribute('normal'));
      g.setIndex(new THREE.BufferAttribute(out, 1));
      g.boundingBox = b.geometry.boundingBox;
      g.boundingSphere = b.geometry.boundingSphere;
      const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
      installSectionFill(mat);
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData = { model: this, bucket: b, fade: true, fadeOpacity: op, fadeColor: col, starts: Int32Array.from(starts), ids: Int32Array.from(ids) };
      mesh.renderOrder = op < 0.999 ? 5 : 0;
      this.#styleFade(b, mesh);
      b.fades.push(mesh);
      this.group.add(mesh);
    }
  }

  #styleFade(b, f) {
    const m = f.material;
    const { fadeOpacity, fadeColor } = f.userData;
    if (fadeColor !== undefined) m.color.setHex(fadeColor);
    else m.color.copy(this.overrideColor || styledColor(b.color));
    // A colour override makes the element opaque unless it has its own transparency
    const base = fadeColor !== undefined ? this.opacity : b.opacity * this.opacity;
    const op = base * fadeOpacity;
    const transparent = op < 0.999;
    if (m.transparent !== transparent) m.needsUpdate = true;
    m.transparent = transparent;
    m.opacity = op;
    m.depthWrite = !transparent;
    this.#styleFill(m);
  }

  /** X-ray mode: everything is see-through except the given elements (null turns it off). */
  setXray(keepIds) {
    this.xrayKeep = keepIds ? new Set(keepIds) : null;
    for (const b of this.buckets) this.#applyMaterial(b);
    this.#rebuildAll();
  }

  /** Gives single elements their own colour (number like 0xff0000). null removes the colour. */
  setElementColor(ids, color) {
    for (const id of ids) {
      if (color === null || color === undefined) this.elementColor.delete(id);
      else this.elementColor.set(id, color);
    }
    this.#rebuildAll();
  }

  /** Several colours at once: Map id -> colour. Replaces all element colours. */
  setElementColors(map) {
    this.elementColor = new Map(map);
    this.#rebuildAll();
  }

  resetElementColors() {
    this.elementColor.clear();
    this.#rebuildAll();
  }

  /** Sets the transparency of single elements: 0 = invisible, 1 = solid (removes the override). */
  setElementOpacity(ids, opacity) {
    const op = Math.round(Math.min(1, Math.max(0, opacity)) * 20) / 20; // steps of 5 %
    for (const id of ids) {
      if (op >= 0.999) this.elementOpacity.delete(id);
      else this.elementOpacity.set(id, Math.max(op, 0.05));
    }
    this.#rebuildAll();
  }

  resetElementOpacity() {
    this.elementOpacity.clear();
    this.#rebuildAll();
  }

  #rebuildAll() {
    this.looks = (this.looks || 0) + 1; // hidden, colours or transparency may have changed (main.js undo snapshots)
    for (const b of this.buckets) this.#rebuild(b);
    this.#updateHighlight(); // (tells onChange)
  }

  hide(ids) { for (const id of ids) this.hidden.add(id); this.#rebuildAll(); }
  show(ids) { for (const id of ids) this.hidden.delete(id); this.#rebuildAll(); }
  showAll({ includeSpaces = false } = {}) {
    this.hidden.clear();
    if (!includeSpaces) for (const id of this.spaceIds) this.hidden.add(id);
    this.#rebuildAll();
  }
  /** Shows only the given elements. */
  isolate(ids) {
    const keep = new Set(ids);
    this.hidden.clear();
    for (const id of this.elementIds) if (!keep.has(id)) this.hidden.add(id);
    this.#rebuildAll();
  }
  isHidden(id) { return this.hidden.has(id); }

  // ------------------------------------------------------------------ picking
  /** expressID for en ramt trekant. */
  /**
   * Invisible meshes with a bounding volume hierarchy (BVH) over all triangles, used for fast
   * picking and snapping. They use the original index ('indirect' BVH), so hidden elements
   * are skipped by checking the hit, and nothing has to be rebuilt when visibility changes.
   */
  pickTargets() {
    const out = [];
    for (const b of this.buckets) {
      if (!b.pickMesh && b.inst) {
        b.geometry.boundsTree ||= bvhFor(b.geometry, null); // one instance's geometry: small
        const mesh = new THREE.Mesh(b.geometry, PICK_MATERIAL);
        mesh.visible = false;
        mesh.matrixAutoUpdate = false;
        mesh.userData = { model: this, bucket: b, pick: true, proxies: () => instanceProxies(mesh) };
        mesh.raycast = instancedRaycast;
        b.pickMesh = mesh;
        this.group.add(mesh);
        mesh.updateWorldMatrix(true, false, true);
      }
      if (!b.pickMesh) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', b.geometry.getAttribute('position'));
        g.setIndex(new THREE.BufferAttribute(b.index, 1));
        // built in the IFC worker or read from the cache; built now when there is none, or when the
        // positions were moved (warpPositions: b.positions0 holds them as loaded)
        g.boundsTree = bvhFor(g, b.positions0 || b.pos0 ? null : b.bvh);
        const mesh = new THREE.Mesh(g, PICK_MATERIAL);
        mesh.raycast = acceleratedRaycast;
        mesh.visible = false;
        mesh.matrixAutoUpdate = false;
        mesh.userData = { model: this, bucket: b, pick: true };
        b.itemStarts = Int32Array.from(b.items.map((it) => it.start));
        b.pickMesh = mesh;
        this.group.add(mesh);
        // its world matrix now, not at the next frame: a pick right away (the first click, or the
        // first after a coordinate conversion) would otherwise hit in the model's own coordinates
        mesh.updateWorldMatrix(true, false, true); // (forced: its matrix is never "auto-updated")
      }
      out.push(b.pickMesh);
    }
    return out;
  }

  /** expressID for a raycast hit on one of this model's meshes. */
  idFromHit(object, faceIndex) {
    const u = object.userData, pos = faceIndex * 3;
    if (u.instance !== undefined) return u.bucket.inst.ids[u.instance];
    if (u.pick) return u.bucket.items[lastStartAtOrBefore(u.bucket.itemStarts, pos)].id;
    if (u.fade) return u.ids[lastStartAtOrBefore(u.starts, pos)];
    return this.idFromFace(u.bucket, faceIndex);
  }

  idFromFace(bucket, faceIndex) {
    return bucket.curIds[lastStartAtOrBefore(bucket.curStarts, faceIndex * 3)];
  }

  // ---------------------------------------------------------------- highlight
  setSelection(ids, material) {
    this.highlightMaterial = material;
    this.selected = new Set(ids);
    this.#updateHighlight();
  }

  #updateHighlight() {
    for (const b of this.buckets) {
      if (b.highlight) {
        dropView(b.highlight);
        b.highlight = null;
      }
      if (!this.selected.size || !this.highlightMaterial) continue;
      const hm = this.#viewOf(b, (id) => this.selected.has(id) && !this.hidden.has(id), this.highlightMaterial);
      if (!hm) continue;
      b.highlight = hm;
      this.group.add(hm);
    }
    this.onChange?.();
  }

  /** A mesh of the elements of bucket b that keep(id) accepts, drawn over the model in `material`; null for none. */
  #viewOf(b, keep, material) {
    if (b.inst) {
      const ks = [];
      b.inst.ids.forEach((id, k) => { if (keep(id)) ks.push(k); });
      if (!ks.length) return null;
      const hm = instancesOf(b, ks, material);
      hm.renderOrder = 10;
      return hm;
    }
    let total = 0;
    for (const it of b.items) if (keep(it.id)) total += it.count;
    if (!total) return null;
    const out = new Uint32Array(total);
    let o = 0;
    for (const it of b.items) {
      if (!keep(it.id)) continue;
      out.set(b.index.subarray(it.start, it.start + it.count), o);
      o += it.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', b.geometry.getAttribute('position'));
    g.setAttribute('normal', b.geometry.getAttribute('normal'));
    g.setIndex(new THREE.BufferAttribute(out, 1));
    g.boundingBox = b.geometry.boundingBox;
    g.boundingSphere = b.geometry.boundingSphere;
    const hm = new THREE.Mesh(g, material);
    hm.renderOrder = 10;
    hm.raycast = () => {}; // the highlight itself must not be pickable
    return hm;
  }

  /** One element drawn over the model in `material` (the hover highlight, #345), as a group in this.group; null without geometry. */
  elementView(id, material) {
    const g = new THREE.Group();
    for (const b of this.buckets) { const m = this.#viewOf(b, (x) => x === id, material); if (m) g.add(m); }
    if (!g.children.length) return null;
    g.dispose = () => { for (const m of g.children) dropView(m); };
    this.group.add(g);
    return g;
  }

  /**
   * Quantities calculated from the triangulated 3D geometry (metres):
   * volume, surface area, plan area of upward faces and a plan-aligned bounding box
   * (length = longest side in plan, width = shortest side, height = vertical extent).
   * Returns null for elements without geometry. Results are cached per element.
   */
  computeQuantities(id) {
    if (!this._qto) this._qto = new Map();
    if (this._qto.has(id)) return this._qto.get(id);
    let vol = 0, area = 0, planArea = 0, zmin = Infinity, zmax = -Infinity;
    let sx = 0, sy = 0, sz = 0, nv = 0;
    const xy = [];
    const ax = new THREE.Vector3(), bx = new THREE.Vector3(), cx = new THREE.Vector3();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), cr = new THREE.Vector3();
    // three.js (x, y up, z) -> IFC (x, -z, y)
    const load = (v, P, i) => v.set(P[i * 3], -P[i * 3 + 2], P[i * 3 + 1]);
    let found = false;
    for (const [b, it] of this.itemsOf(id)) {
      const P = b.positions, I = b.index;
      {
        found = true;
        for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
          load(ax, P, I[k]); load(bx, P, I[k + 1]); load(cx, P, I[k + 2]);
          vol += ax.dot(cr.crossVectors(bx, cx)) / 6;
          e1.subVectors(bx, ax); e2.subVectors(cx, ax); cr.crossVectors(e1, e2);
          const len = cr.length();
          area += len / 2;
          if (len > 0 && cr.z / len > 0.7) planArea += cr.z / 2;
          for (const v of [ax, bx, cx]) {
            xy.push(v.x, v.y);
            sx += v.x; sy += v.y; sz += v.z; nv++;
            if (v.z < zmin) zmin = v.z;
            if (v.z > zmax) zmax = v.z;
          }
        }
      }
    }
    if (!found || !area) { this._qto.set(id, null); return null; }
    const rect = minAreaRect(xy);
    // centroid: average vertex position, in the model's own IFC-oriented coordinates (metres)
    const q = { volume: Math.abs(vol), area, planArea, length: rect.length, width: rect.width, height: zmax - zmin, cx: sx / nv, cy: sy / nv, cz: sz / nv };
    this._qto.set(id, q);
    return q;
  }

  /**
   * [bucket, item] pairs holding an element's triangles (index built once). An instance of an
   * instanced bucket comes as a bucket of its own, {positions, index}, in the model's coordinates.
   */
  itemsOf(id) {
    if (!this._itemsById) {
      this._itemsById = new Map();
      const add = (id, e) => {
        if (!this._itemsById.has(id)) this._itemsById.set(id, []);
        this._itemsById.get(id).push(e);
      };
      for (const b of this.buckets) {
        if (b.inst) b.inst.ids.forEach((id, k) => add(id, [b, k]));
        else for (const it of b.items) add(it.id, [b, it]);
      }
    }
    return (this._itemsById.get(id) || []).map(([b, it]) => {
      if (!b.inst) return [b, it];
      const { verts, index, matrices } = b.inst0 || b.inst; // as loaded, not as exploded
      const one = { color: b.color, opacity: b.opacity, positions: transformVerts(verts, matrices.subarray(it * 16, it * 16 + 16)).pos, index };
      return [one, { id, start: 0, count: index.length }];
    });
  }

  // ------------------------------------------------------------ property index
  /**
   * All attributes, properties and calculated quantities of all elements with geometry, for
   * filtering and colouring. Keys: 'attr:Name', 'pset:Pset_WallCommon.FireRating', 'calc:volume' …
   * Values are numbers or strings. Built in one pass over the relationships and cached.
   *
   * (#61) The work is cut into slices of about 12 ms, so the page stays responsive. An unedited
   * model keeps its index in the browser (this.indexCache, from the project's file key), so it is
   * built once per file. The calculated quantities are worked out per element only when they are
   * read (a filter or colour on calc:…), not for all elements up front.
   */
  async buildPropertyIndex(onProgress = () => {}, { lang = '' } = {}) {
    if (this._pindex && this._pindex.version === this.version && (!lang || this._pindex.lang === lang)) return this._pindex;
    const version = this.version; // an edit made while the index is built makes it stale: built again next time
    const cache = version === 0 ? this.indexCache : null;
    if (cache) {
      try {
        const hit = await cache.get(lang);
        if (hit?.ids && hit.v === 2) { // v2: numeric columns know their unit (older caches are built again)
          const { data, keys } = await unpackIndex(hit, () => this.#indexEntry());
          for (const o of data.values()) o['attr:Model'] = this.name; // the file may have been opened under another name
          for (const [id, o] of data) o[INDEX_ID] = id;
          this._pindex = { version, lang, data, keys };
          this.#addCalcKeys(this._pindex);
          onProgress(1);
          return this._pindex;
        }
      } catch (e) { console.warn('property index cache', e); }
    }
    const api = this.api, mid = this.modelID;
    const data = new Map();
    const keys = new Map(); // key -> {numeric, count, unit (LENGTHUNIT … of a length, area or volume, #qto)}
    const put = (id, key, v, unit) => {
      const o = data.get(id);
      if (!o || v === '' || v === null || v === undefined) return;
      if (key in o) return; // first value wins (instance before type)
      o[key] = v;
      let k = keys.get(key);
      if (!k) { k = { numeric: true, count: 0 }; keys.set(key, k); }
      if (unit && !k.unit) k.unit = unit;
      k.count++;
      if (typeof v !== 'number') k.numeric = false;
    };
    // yields to the page every ~12 ms (and reports progress then)
    let sliceStart = performance.now(), progress = 0;
    const tick = async (f) => {
      if (f !== undefined) progress = f;
      if (performance.now() - sliceStart < 12) return;
      onProgress(progress);
      await yieldToPage();
      sliceStart = performance.now();
    };
    const ids = [...this.elementIds];
    for (const id of ids) { const o = this.#indexEntry(); o[INDEX_ID] = id; data.set(id, o); }

    // Attributes
    let i = 0;
    for (const id of ids) {
      const line = api.GetLine(mid, id, false);
      put(id, 'attr:Model', this.name);
      put(id, 'attr:Class', this.typeName(id));
      for (const k of ['Name', 'ObjectType', 'Tag', 'PredefinedType', 'Description']) put(id, `attr:${k}`, rawIndexValue(line?.[k]));
      put(id, 'attr:Storey', this.#storeyOf(id));
      await tick(0.3 * (++i / ids.length));
    }

    // Property sets and quantities (instance)
    const psetCache = new Map();
    const psetValues = (pid) => {
      if (psetCache.has(pid)) return psetCache.get(pid);
      const out = [];
      const ps = api.GetLine(mid, pid, false);
      const pname = fmtValue(ps?.Name) || prettyTypeName(api, ps?.type);
      for (const h of ps?.HasProperties || ps?.Quantities || []) {
        const prop = api.GetLine(mid, h.value, false);
        if (!prop) continue;
        let v, unit = null;
        if ('NominalValue' in prop) { v = rawIndexValue(prop.NominalValue); unit = MEASURE_UNITS[prop.NominalValue?.name]; } else if ('EnumerationValues' in prop) v = fmtValue(prop.EnumerationValues);
        else for (const [k, u] of QTO_UNITS) if (k in prop) { v = rawIndexValue(prop[k]); unit = u; break; }
        // the unit type of a value in the model's own unit (no Unit of its own): sums convert it (qto.js)
        if (prop.Unit || !/^(LENGTH|AREA|VOLUME)UNIT$/.test(unit || '')) unit = null;
        if (v !== undefined && v !== '') out.push([`pset:${pname}.${fmtValue(prop.Name)}`, v, unit]);
      }
      psetCache.set(pid, out);
      return out;
    };
    const rels = api.GetLineIDsWithType(mid, WebIFC.IFCRELDEFINESBYPROPERTIES);
    for (let r = 0; r < rels.size(); r++) {
      const rel = api.GetLine(mid, rels.get(r), false);
      const def = rel.RelatingPropertyDefinition;
      const defs = Array.isArray(def) ? def.map((d) => d.value) : [def?.value];
      for (const o of rel.RelatedObjects || []) {
        if (!data.has(o.value)) continue;
        for (const d of defs) if (d) for (const [k, v, u] of psetValues(d)) put(o.value, k, v, u);
        await tick();
      }
      await tick(0.3 + 0.5 * (r / rels.size()));
    }

    // Types: name and type property sets
    const typeOfElement = new Map();
    const trels = api.GetLineIDsWithType(mid, WebIFC.IFCRELDEFINESBYTYPE);
    for (let r = 0; r < trels.size(); r++) {
      const rel = api.GetLine(mid, trels.get(r), false);
      const tid = rel.RelatingType?.value;
      if (!tid) continue;
      const ty = api.GetLine(mid, tid, false);
      const tname = fmtValue(ty?.Name);
      for (const o of rel.RelatedObjects || []) {
        if (!data.has(o.value)) continue;
        typeOfElement.set(o.value, tid);
        put(o.value, 'attr:Type', tname);
        for (const h of ty?.HasPropertySets || []) for (const [k, v, u] of psetValues(h.value)) put(o.value, k, v, u);
        await tick();
      }
      await tick(0.8 + 0.1 * (r / trels.size()));
    }

    // Materials
    const mrels = api.GetLineIDsWithType(mid, WebIFC.IFCRELASSOCIATESMATERIAL);
    const matByObject = new Map();
    for (let r = 0; r < mrels.size(); r++) {
      const rel = api.GetLine(mid, mrels.get(r), false);
      const name = materialNames(api, mid, rel.RelatingMaterial?.value).join(', ');
      if (!name) continue;
      for (const o of rel.RelatedObjects || []) matByObject.set(o.value, name);
      await tick(0.9 + 0.05 * (r / mrels.size()));
    }
    for (const id of ids) {
      const m = matByObject.get(id) ?? matByObject.get(typeOfElement.get(id));
      if (m) put(id, 'attr:Material', m);
      await tick();
    }
    // Presentation layers ("CAD layers")
    try {
      const { byElement } = this.layerIndex();
      for (const [id, names] of byElement) put(id, 'attr:Layer', names.join(', '));
    } catch (e) { console.warn('layers', e); }

    onProgress(1);
    this._pindex = { version, lang, data, keys };
    this.#addCalcKeys(this._pindex);
    // kept in the browser, in columns (fast to store and read back), without the calculated quantities
    if (cache && this.version === version) packIndex(data, keys).then((packed) => cache.put(lang, packed)).catch((e) => console.warn('property index cache', e));
    return this._pindex;
  }

  /**
   * An empty entry of the property index. Its prototype holds the calculated quantities
   * (calc:volume …) as getters: they are worked out from the geometry only when they are read (a
   * filter or colour on one of them), per element, not for all elements up front.
   */
  #indexEntry() {
    if (!this._calcProto) {
      const model = this, proto = {};
      for (const k of CALC_KEYS) {
        Object.defineProperty(proto, `calc:${k}`, {
          enumerable: false,
          get() {
            const q = model.computeQuantities(this[INDEX_ID]);
            return q ? Math.round(q[k] * 1000) / 1000 : undefined;
          },
        });
      }
      this._calcProto = proto;
    }
    return Object.create(this._calcProto);
  }

  #addCalcKeys(pindex) {
    const n = pindex.data.size;
    if (n) for (const k of CALC_KEYS) pindex.keys.set(`calc:${k}`, { numeric: true, count: n });
  }

  /** Sums of calculated quantities over several elements. */
  sumQuantities(ids) {
    const total = { count: 0, volume: 0, area: 0, planArea: 0, length: 0 };
    for (const id of ids) {
      const q = this.computeQuantities(id);
      if (!q) continue;
      total.count++;
      total.volume += q.volume; total.area += q.area; total.planArea += q.planArea; total.length += q.length;
    }
    return total;
  }

  /** Bounding box (in world coordinates) of some elements or of the whole model. */
  getBox(ids = null) {
    this.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const want = ids ? new Set(ids) : null;
    for (const b of this.buckets) {
      if (!want) {
        if (!b.mesh.visible) continue;
        const bb = bucketBox(b).clone().applyMatrix4(this.group.matrixWorld);
        box.union(bb);
        continue;
      }
      if (b.inst) continue; // (below, per element)
      const pos = b.positions;
      for (const it of b.items) {
        if (!want.has(it.id)) continue;
        for (let k = it.start; k < it.start + it.count; k++) {
          const vi = b.index[k] * 3;
          v.set(pos[vi], pos[vi + 1], pos[vi + 2]).applyMatrix4(this.group.matrixWorld);
          box.expandByPoint(v);
        }
      }
    }
    if (want) {
      for (const id of want) for (const [bk, it] of this.itemsOf(id)) {
        if (!bk.inst && bk.mesh) continue; // (done above)
        for (let k = it.start; k < it.start + it.count; k++) box.expandByPoint(v.fromArray(bk.positions, bk.index[k] * 3).applyMatrix4(this.group.matrixWorld));
      }
    }
    return box;
  }

  // -------------------------------------------------------- spatial structure
  /** Surface features (road markings …) are not contained in the structure (IfcFeatureElement.NotContained)
   * but adhere to an element (IfcRelAdheresToElement): they go under that element in the tree (#341). */
  #addAdhering() {
    const api = this.api, mid = this.modelID;
    const rels = api.GetLineIDsWithType(mid, WebIFC.IFCRELADHERESTOELEMENT);
    if (!rels.size()) return;
    const nodes = new Map();
    const walk = (n) => { nodes.set(n.expressID, n); for (const c of n.children || []) walk(c); };
    walk(this.tree);
    for (let i = 0; i < rels.size(); i++) {
      const rel = api.GetLine(mid, rels.get(i), false);
      const host = nodes.get(rel?.RelatingElement?.value);
      if (!host) continue;
      for (const r of [rel.RelatedSurfaceFeatures || []].flat()) {
        if (!r?.value || nodes.has(r.value)) continue;
        const n = { expressID: r.value, type: api.GetNameFromTypeCode(api.GetLineType(mid, r.value)), children: [] };
        (host.children ||= []).push(n);
        nodes.set(r.value, n);
      }
    }
  }

  /** Reads the spatial structure (tree); `tree` is a stored copy from the project cache, if any. */
  async loadStructure(tree = null) {
    const api = this.api;
    this.tree = tree || await api.properties.getSpatialStructure(this.modelID, false);
    if (!tree) this.#addAdhering();
    this.parent = new Map();
    this.spatialIds = new Set();
    const walk = (node, parent) => {
      if (parent) this.parent.set(node.expressID, parent.expressID);
      if (node.children?.length || isSpatialType(node.type)) this.spatialIds.add(node.expressID);
      for (const c of node.children || []) walk(c, node);
    };
    walk(this.tree, null);

    // Classes of all elements with geometry
    this.typeOf = new Map();
    this.classes = new Map(); // klassenavn -> [ids]
    for (const id of this.elementIds) {
      const t = prettyTypeName(api, api.GetLineType(this.modelID, id));
      this.typeOf.set(id, t);
      if (!this.classes.has(t)) this.classes.set(t, []);
      this.classes.get(t).push(id);
    }
    this.units = this.#readUnits();
    this.declaredLengthScale = this.#readLengthScale();
    this.lengthScale = this.declaredLengthScale * this.unitFix;
    this.georef = this.#readGeoref();
    this.header = this.#readHeader();
  }

  /**
   * Zones, systems, other groups and types with their members (#329), read on first use.
   * Returns { zones, systems, groups, types: [{ id, members }], of: Map(object -> [group ids]) }.
   */
  groupings() {
    if (this._groupings?.version === this.version) return this._groupings;
    const api = this.api, mid = this.modelID;
    const out = { version: this.version, zones: [], systems: [], groups: [], types: [], of: new Map() };
    const lines = (T) => {
      const r = [];
      try { const v = api.GetLineIDsWithType(mid, T); for (let i = 0; i < v.size(); i++) r.push(api.GetLine(mid, v.get(i), false)); } catch { /* type not in schema */ }
      return r;
    };
    const byId = new Map();
    const add = (list, gid, objs) => {
      let g = byId.get(gid);
      if (!g) { g = { id: gid, members: [] }; byId.set(gid, g); list.push(g); }
      for (const o of objs || []) if (o?.value) g.members.push(o.value);
    };
    for (const rel of [...lines(WebIFC.IFCRELASSIGNSTOGROUP), ...lines(WebIFC.IFCRELASSIGNSTOGROUPBYFACTOR)]) {
      const gid = rel?.RelatingGroup?.value;
      if (!gid) continue;
      const ty = this.typeName(gid);
      add(ty === 'IfcZone' ? out.zones : /System|Circuit/.test(ty) ? out.systems : out.groups, gid, rel.RelatedObjects);
      for (const o of rel.RelatedObjects || []) {
        if (!o?.value) continue;
        if (!out.of.has(o.value)) out.of.set(o.value, []);
        out.of.get(o.value).push(gid);
      }
    }
    for (const rel of lines(WebIFC.IFCRELDEFINESBYTYPE)) { const tid = rel?.RelatingType?.value; if (tid) add(out.types, tid, rel.RelatedObjects); }
    for (const k of ['zones', 'systems', 'groups', 'types']) out[k].sort((a, b) => this.label(a.id).localeCompare(this.label(b.id)));
    out.byId = byId;
    this._groupings = out;
    return out;
  }

  /** Whether the file has tasks (IfcTask, #346): cheap, for showing the Schedule menu item. */
  hasTasks() {
    try { return this.api.GetLineIDsWithType(this.modelID, WebIFC.IFCTASK).size() > 0; } catch { return false; }
  }

  /**
   * The tasks of the file as src/schedule.js reads them (#346): IFC4 IfcTask with IfcTaskTime
   * (scheduled time, else actual), subtasks by IfcRelNests, elements by IfcRelAssignsToProcess
   * (an assigned assembly or spatial element counts with the elements under it).
   * shortcut: IFC2x3 schedules (IfcScheduleTimeControl via IfcRelAssignsTasks) are not read; add when a real file needs it.
   */
  tasks() {
    if (this._tasks?.version === this.version) return this._tasks.list;
    const api = this.api, mid = this.modelID;
    const ids = (T) => { try { const v = api.GetLineIDsWithType(mid, T); const r = []; for (let i = 0; i < v.size(); i++) r.push(v.get(i)); return r; } catch { return []; } };
    const line = (id) => { try { return api.GetLine(mid, id, false); } catch { return null; } };
    const val = (x) => (x && typeof x === 'object' ? x.value : x) ?? null;
    const byId = new Map();
    for (const id of ids(WebIFC.IFCTASK)) {
      const l = line(id);
      const tt = l?.TaskTime?.value ? line(l.TaskTime.value) : null;
      byId.set(id, {
        id, name: val(l?.Name) || '', ident: val(l?.Identification) || '', type: val(l?.PredefinedType) || '',
        milestone: val(l?.IsMilestone) === true || val(l?.IsMilestone) === 'T',
        start: val(tt?.ScheduleStart) || val(tt?.ActualStart), finish: val(tt?.ScheduleFinish) || val(tt?.ActualFinish),
        duration: val(tt?.ScheduleDuration) || val(tt?.ActualDuration), children: [], elements: [],
      });
    }
    if (byId.size) {
      const geo = new Set(this.elementIds), nodes = new Map();
      const walk = (n) => { nodes.set(n.expressID, n); for (const c of n.children || []) walk(c); };
      if (this.tree) walk(this.tree);
      const under = (id, out) => {
        if (geo.has(id)) out.push(id);
        for (const c of nodes.get(id)?.children || []) under(c.expressID, out);
        return out;
      };
      for (const rid of ids(WebIFC.IFCRELNESTS)) {
        const r = line(rid), p = byId.get(r?.RelatingObject?.value);
        if (p) for (const o of r.RelatedObjects || []) if (byId.has(o?.value)) p.children.push(o.value);
      }
      for (const rid of ids(WebIFC.IFCRELASSIGNSTOPROCESS)) {
        const r = line(rid), t = byId.get(r?.RelatingProcess?.value);
        if (t) for (const o of r.RelatedObjects || []) if (o?.value) under(o.value, t.elements);
      }
    }
    const list = [...byId.values()];
    this._tasks = { version: this.version, list };
    return list;
  }

  /**
   * Corrects a wrong length unit: the geometry is scaled by f, the origin moved accordingly.
   * Called through Viewer.setUnitFix, which places the model again.
   */
  setUnitFix(f) {
    this.unitFix = f;
    const m = this.rawCoordMatrix.clone();
    m.elements[12] *= f; m.elements[13] *= f; m.elements[14] *= f;
    this.coordMatrix = m;
    if (this.declaredLengthScale !== undefined) this.lengthScale = this.declaredLengthScale * f;
  }

  /**
   * Moves every vertex by fn(x, y, z) -> [x, y, z] (in the model's own geometry coordinates), from
   * the positions as loaded; fn null puts them back (#107: a model converted into another map
   * coordinate system point by point, where one similarity transform is not exact enough).
   */
  warpPositions(fn) {
    const ex = this.explodeF;
    if (ex) this.setExplode(0); // (from the positions as they are now)
    if (fn) this.#deinstance();
    for (const b of this.buckets) {
      b.centers = null;
      if (!fn && !b.positions0) continue;
      const P = b.geometry.getAttribute('position');
      b.positions0 ||= P.array.slice();
      const src = b.positions0, dst = P.array;
      if (!fn) dst.set(src);
      else for (let i = 0; i < src.length; i += 3) { const q = fn(src[i], src[i + 1], src[i + 2]); dst[i] = q[0]; dst[i + 1] = q[1]; dst[i + 2] = q[2]; }
      if (!fn) b.positions0 = null;
      P.needsUpdate = true;
      b.geometry.computeBoundingBox();
      b.geometry.computeBoundingSphere();
      // picking builds its tree again from the new positions (b.bvh from the worker fits the
      // positions as loaded: it is used again when they are put back)
      if (b.pickMesh) { b.pickMesh.removeFromParent(); b.pickMesh.geometry.boundsTree = null; b.pickMesh = null; }
    }
    this.warped = !!fn;
    if (ex) this.setExplode(ex);
  }

  /**
   * Exploded view (#345): every element moved away from `center` (viewer coordinates) by f times
   * its distance from it; 0 puts them back. Display only: the meshes get vertices (or instance
   * matrices) of their own, while b.positions and the loaded matrices – what exports, quantities,
   * drawings and the cache read – stay as they are.
   */
  setExplode(f, center = this.explodeCenter) {
    this.explodeF = f || 0;
    this.explodeCenter = center;
    this.group.updateMatrixWorld(true);
    const c = f ? this.group.worldToLocal(center.clone()) : null, v = new THREE.Vector3(), M4 = new THREE.Matrix4();
    for (const b of this.buckets) {
      if (b.inst) {
        b.inst0 ||= b.inst;
        if (!f) b.inst = b.inst0;
        else {
          const M = b.inst0.matrices.slice(), mid = b.geometry.boundingBox.getCenter(new THREE.Vector3());
          for (let k = 0; k < M.length; k += 16) {
            v.copy(mid).applyMatrix4(M4.fromArray(M, k)).sub(c).multiplyScalar(f);
            M[k + 12] += v.x; M[k + 13] += v.y; M[k + 14] += v.z;
          }
          b.inst = { ...b.inst0, matrices: M };
        }
        // the bounds of all instances, kept while some are hidden (culling)
        const box = new THREE.Box3(), gb = b.geometry.boundingBox, M = b.inst.matrices;
        for (let k = 0; k < M.length; k += 16) box.union(gb.clone().applyMatrix4(M4.fromArray(M, k)));
        b.mesh.boundingBox = box;
        b.mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        continue;
      }
      const cur = b.geometry.getAttribute('position');
      if (!f) {
        if (!b.pos0) continue;
        b.pos0.version = cur.version; // a version not seen yet: the cut faces (cutlines.js) are found again
        b.pos0.needsUpdate = true;
        b.geometry.setAttribute('position', b.pos0);
        b.pos0 = null;
      } else {
        const fresh = !b.pos0;
        b.pos0 ||= cur;
        const src = b.pos0.array, dst = fresh ? new Float32Array(src.length) : cur.array, I = b.index;
        dst.set(src);
        if (!b.centers) {
          // the middle of each element's bounding box
          b.centers = new Float32Array(b.items.length * 3);
          b.items.forEach((it, j) => {
            const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
            for (let k = it.start; k < it.start + it.count; k++) for (let a = 0; a < 3; a++) { const x = src[I[k] * 3 + a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
            for (let a = 0; a < 3; a++) b.centers[j * 3 + a] = (lo[a] + hi[a]) / 2;
          });
        }
        b.items.forEach((it, j) => {
          const ox = (b.centers[j * 3] - c.x) * f, oy = (b.centers[j * 3 + 1] - c.y) * f, oz = (b.centers[j * 3 + 2] - c.z) * f;
          for (let k = it.start; k < it.start + it.count; k++) { const i = I[k] * 3; dst[i] = src[i] + ox; dst[i + 1] = src[i + 1] + oy; dst[i + 2] = src[i + 2] + oz; }
        });
        if (fresh) {
          const attr = new THREE.BufferAttribute(dst, 3);
          attr.version = cur.version;
          b.geometry.setAttribute('position', attr);
        }
        b.geometry.getAttribute('position').needsUpdate = true;
      }
      b.geometry.computeBoundingBox();
      b.geometry.computeBoundingSphere();
      // picking builds its tree from the shown positions, on the next pick
      if (b.pickMesh) { b.pickMesh.removeFromParent(); b.pickMesh.geometry.boundsTree = null; b.pickMesh = null; }
    }
    this.#rebuildAll(); // highlights, fades and lines take the new positions and matrices
  }

  /** Metres per length unit as the model is shown (after a unit correction). */
  get shownLengthScale() { return (this.declaredLengthScale ?? 1) * this.unitFix; }

  typeName(id) {
    if (this.typeOf?.has(id)) return this.typeOf.get(id);
    try { return prettyTypeName(this.api, this.api.GetLineType(this.modelID, id)); } catch { return ''; }
  }

  nameOf(id) {
    try {
      const line = this.api.GetLine(this.modelID, id, false);
      return fmtValue(line?.Name) || fmtValue(line?.LongName) || '';
    } catch { return ''; }
  }

  label(id) {
    const n = this.nameOf(id);
    return n ? `${n}` : `${this.typeName(id)} #${id}`;
  }

  #readHeader() {
    const out = {};
    try {
      const fn = this.api.GetHeaderLine(this.modelID, WebIFC.FILE_NAME);
      const args = fn?.arguments || [];
      const s = (x) => fmtValue(Array.isArray(x) ? x : x);
      out['hdr.fileName'] = s(args[0]);
      out['hdr.timestamp'] = s(args[1]);
      out['hdr.author'] = s(args[2]);
      out['hdr.organization'] = s(args[3]);
      out['hdr.preprocessor'] = s(args[4]);
      out['hdr.originatingSystem'] = s(args[5]);
    } catch { /* optional */ }
    return out;
  }

  #readUnits() {
    const units = {};
    try {
      const ids = this.api.GetLineIDsWithType(this.modelID, WebIFC.IFCUNITASSIGNMENT);
      if (!ids.size()) return units;
      const ua = this.api.GetLine(this.modelID, ids.get(0), true);
      for (const u of ua.Units || []) {
        const type = u?.UnitType?.value;
        if (!type) continue;
        if (u.Name?.value) {
          units[type] = siSymbol(u.Prefix?.value, u.Name.value);
        } else if (u.Name) {
          units[type] = fmtValue(u.Name);
        }
      }
    } catch { /* optional */ }
    return units;
  }

  /** Metres per project length unit (1 for m, 0.001 for mm …). */
  #readLengthScale() { return readLengthScale(this.api, this.modelID); }

  /**
   * Georeferencing: IfcMapConversion (IFC4+) and IfcSite.RefElevation.
   * Returns null when the model is not georeferenced.
   */
  #readGeoref() {
    const api = this.api;
    const out = { refElevation: null, map: null };
    try {
      const sites = api.GetLineIDsWithType(this.modelID, WebIFC.IFCSITE);
      if (sites.size()) {
        const site = api.GetLine(this.modelID, sites.get(0), false);
        const re = site?.RefElevation;
        const v = re && typeof re === 'object' ? Number(re._representationValue ?? re.value) : null;
        if (Number.isFinite(v)) out.refElevation = v * this.lengthScale;
      }
    } catch { /* optional */ }
    try {
      if (WebIFC.IFCMAPCONVERSION) {
        const ids = api.GetLineIDsWithType(this.modelID, WebIFC.IFCMAPCONVERSION);
        if (ids.size()) {
          const mc = api.GetLine(this.modelID, ids.get(0), true);
          const num = (x, d = 0) => {
            if (x === null || x === undefined) return d;
            const n = Number(typeof x === 'object' ? x._representationValue ?? x.value : x);
            return Number.isFinite(n) ? n : d;
          };
          const crs = mc.TargetCRS || {};
          const mapScale = crs.MapUnit && typeof crs.MapUnit === 'object' ? unitScale(crs.MapUnit) : this.lengthScale;
          let a = num(mc.XAxisAbscissa, 1), b = num(mc.XAxisOrdinate, 0);
          const len = Math.hypot(a, b) || 1;
          a /= len; b /= len;
          out.map = {
            eastings: num(mc.Eastings), northings: num(mc.Northings), height: num(mc.OrthogonalHeight),
            a, b, scale: num(mc.Scale, 1), mapScale, crs: fmtValue(crs.Name) || '', vdatum: fmtValue(crs.VerticalDatum) || '', // (#230)
          };
        }
      }
    } catch (e) { console.warn('IfcMapConversion', e); }
    return out.map || out.refElevation !== null ? out : null;
  }

  /**
   * Converts IFC project coordinates (metres) to map coordinates (metres) with IfcMapConversion.
   * Returns {e, n, h, crs} or null.
   */
  toMap(p) {
    const m = this.georef?.map;
    if (!m) return null;
    const x = p.x / this.lengthScale, y = p.y / this.lengthScale, z = p.z / this.lengthScale; // project units
    const e = m.eastings + m.scale * (m.a * x - m.b * y);
    const n = m.northings + m.scale * (m.b * x + m.a * y);
    const hh = m.height + z * m.scale;
    return { e: e * m.mapScale, n: n * m.mapScale, h: hh * m.mapScale, crs: m.crs };
  }

  /** Inverse of toMap: map coordinates (metres) -> IFC project coordinates (metres). */
  fromMap(e, n) {
    const m = this.georef?.map;
    if (!m) return null;
    const de = e / m.mapScale - m.eastings, dn = n / m.mapScale - m.northings;
    const x = (m.a * de + m.b * dn) / m.scale, y = (-m.b * de + m.a * dn) / m.scale;
    return { x: x * this.lengthScale, y: y * this.lengthScale };
  }

  /**
   * Presentation layers (IfcPresentationLayerAssignment – the "CAD layers" of the exporting
   * program): {byElement: Map(id -> [layer names]), byLayer: Map(name -> [ids])}. A layer can be
   * assigned to a representation, to a representation item, or to the representation of a type
   * that the element uses through a mapped item. Built on first use and cached.
   */
  layerIndex() {
    if (this._layers && this._layers.version === this.version) return this._layers;
    const api = this.api, mid = this.modelID;
    const byElement = new Map(), byLayer = new Map();
    const layerIds = [];
    for (const T of [WebIFC.IFCPRESENTATIONLAYERASSIGNMENT, WebIFC.IFCPRESENTATIONLAYERWITHSTYLE]) {
      if (T === undefined) continue;
      try { const v = api.GetLineIDsWithType(mid, T); for (let i = 0; i < v.size(); i++) layerIds.push(v.get(i)); } catch { /* type not in schema */ }
    }
    if (layerIds.length) {
      const itemLayers = new Map(); // layered item (representation or item) -> layer names
      for (const lid of layerIds) {
        const L = api.GetLine(mid, lid, false);
        const name = fmtValue(L?.Name) || `#${lid}`;
        for (const it of L?.AssignedItems || []) {
          if (!itemLayers.has(it.value)) itemLayers.set(it.value, []);
          itemLayers.get(it.value).push(name);
        }
      }
      const repCache = new Map();
      const repLayers = (repId, depth = 0) => {
        if (repCache.has(repId)) return repCache.get(repId);
        const out = new Set(itemLayers.get(repId) || []);
        const rep = api.GetLine(mid, repId, false);
        for (const it of rep?.Items || []) {
          for (const n of itemLayers.get(it.value) || []) out.add(n);
          if (depth < 3 && api.GetLineType(mid, it.value) === WebIFC.IFCMAPPEDITEM) {
            const mi = api.GetLine(mid, it.value, false);
            const map = mi?.MappingSource?.value ? api.GetLine(mid, mi.MappingSource.value, false) : null;
            if (map?.MappedRepresentation?.value) for (const n of repLayers(map.MappedRepresentation.value, depth + 1)) out.add(n);
          }
        }
        const arr = [...out];
        repCache.set(repId, arr);
        return arr;
      };
      for (const id of this.elementIds) {
        const line = api.GetLine(mid, id, false);
        const pds = line?.Representation?.value;
        if (!pds) continue;
        const P = api.GetLine(mid, pds, false);
        const names = new Set();
        for (const r of P?.Representations || []) for (const n of repLayers(r.value)) names.add(n);
        if (names.size) byElement.set(id, [...names]);
      }
      for (const [id, names] of byElement) for (const n of names) {
        if (!byLayer.has(n)) byLayer.set(n, []);
        byLayer.get(n).push(id);
      }
    }
    this._layers = { version: this.version, byElement, byLayer };
    return this._layers;
  }

  /** The storey an element belongs to: {id, name, elevation (m)} or null. */
  storeyInfo(id) {
    let p = this.parent.get(id);
    while (p !== undefined) {
      if (this.typeName(p) === 'IfcBuildingStorey') {
        const line = this.api.GetLine(this.modelID, p, false);
        const ev = line?.Elevation;
        const v = ev && typeof ev === 'object' ? Number(ev._representationValue ?? ev.value) : NaN;
        return { id: p, name: this.label(p), elevation: Number.isFinite(v) ? v * this.lengthScale : null };
      }
      p = this.parent.get(p);
    }
    return null;
  }

  // ------------------------------------------------------------------ metadata
  /**
   * Collects all metadata for an element as sections for the properties panel.
   * Row format: [label, value, meta] where meta can describe a link or an editable value.
   */
  async getElementData(id) {
    const api = this.api;
    const mid = this.modelID;
    const sections = [];

    const line = api.GetLine(mid, id, false);
    const cls = this.typeName(id);

    // Attributes
    const attrs = [[t('prop.class'), cls], [t('prop.expressId'), `#${id}`]];
    for (const [k, v] of Object.entries(line || {})) {
      if (k === 'expressID' || k === 'type') continue;
      const editable = isEditableAttr(k, v);
      attrs.push([k, this.#fmtAttr(v), editable ? { attr: k } : null]);
    }
    sections.push({ title: t('sec.attributes'), rows: attrs, open: true, kind: 'attrs' });

    // Quantities calculated from the geometry
    const q = this.computeQuantities(id);
    if (q) {
      const f = (v, d = 3) => v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
      sections.push({
        title: t('sec.calcQuantities'),
        rows: [
          [t('q.volume'), `${f(q.volume)} m³`],
          [t('q.area'), `${f(q.area, 2)} m²`],
          [t('q.planArea'), `${f(q.planArea, 2)} m²`],
          [t('q.length'), `${f(q.length)} m`],
          [t('q.width'), `${f(q.width)} m`],
          [t('q.height'), `${f(q.height)} m`],
        ],
        open: true,
        kind: 'calc',
        note: t('q.note'),
      });
    }

    // Location in the spatial structure
    const chain = [];
    let p = this.parent.get(id);
    while (p !== undefined) {
      chain.unshift([this.typeName(p), this.label(p), { link: p }]);
      p = this.parent.get(p);
    }
    if (chain.length) sections.push({ title: t('sec.location'), rows: chain, open: true });

    // Zones, systems and groups the element belongs to (#329)
    try {
      const gr = this.groupings();
      const rows = (gr.of.get(id) || []).map((g) => [this.typeName(g), this.label(g), { link: g, ids: gr.byId.get(g).members.filter((x) => this.elementIds.has(x)) }]);
      if (rows.length) sections.push({ title: t('sec.groups'), rows, open: true });
    } catch (e) { console.warn(e); }

    // Instance property sets and quantities
    try {
      const psets = await api.properties.getPropertySets(mid, id, true, false);
      for (const ps of psets) sections.push(this.#psetSection(ps, ''));
    } catch (e) { console.warn(e); }

    // Type and type properties
    try {
      const types = await api.properties.getTypeProperties(mid, id, true);
      for (const ty of types) {
        const rows = [[t('prop.class'), prettyTypeName(api, ty.type)], [t('prop.expressId'), `#${ty.expressID}`]];
        for (const k of ['Name', 'Description', 'GlobalId', 'Tag', 'ElementType', 'PredefinedType', 'ApplicableOccurrence']) {
          if (ty[k]) rows.push([k, fmtValue(ty[k])]);
        }
        sections.push({ title: `${t('sec.type')}: ${fmtValue(ty.Name) || prettyTypeName(api, ty.type)}`, rows, open: true });
        for (const ps of ty.HasPropertySets || []) {
          if (ps && typeof ps === 'object' && 'expressID' in ps) sections.push(this.#psetSection(ps, ` (${t('sec.typeSuffix')})`, true));
        }
      }
    } catch (e) { console.warn(e); }

    // Materials
    try {
      // the element's own materials and its type's: the second argument alone (true) gives only the type's
      const mats = [...await api.properties.getMaterialsProperties(mid, id, true, false), ...await api.properties.getMaterialsProperties(mid, id, true, true)];
      const rows = [];
      for (const m of mats) collectMaterials(m, rows, api, 0);
      if (rows.length) sections.push({ title: t('sec.materials'), rows, open: true, layers: layerSetUsage(api, mats) });
    } catch (e) { console.warn(e); }

    // Classifications (e.g. CCS, Uniclass, OmniClass) via IfcRelAssociatesClassification
    try {
      const rows = this.#classifications(id);
      if (rows.length) sections.push({ title: t('sec.classification'), rows, open: true });
    } catch (e) { console.warn(e); }

    sections.push({
      title: t('sec.model'),
      rows: [[t('hdr.file'), this.name], [t('hdr.schema'), this.schema], ...Object.entries(this.header).filter(([, v]) => v).map(([k, v]) => [t(k), v])],
      open: false,
    });

    return { id, cls, name: fmtValue(line?.Name), guid: fmtValue(line?.GlobalId), sections };
  }

  #fmtAttr(v) {
    if (v && typeof v === 'object' && !Array.isArray(v) && v.type === 5 && typeof v.value === 'number') {
      return `${this.typeName(v.value)} #${v.value}`;
    }
    if (Array.isArray(v) && v.length && v.every((x) => x && x.type === 5)) {
      return v.slice(0, 10).map((x) => `${this.typeName(x.value)} #${x.value}`).join(', ') + (v.length > 10 ? ` … (+${v.length - 10})` : '');
    }
    return fmtValue(v);
  }

  #psetSection(ps, suffix, isType = false) {
    const rows = [];
    const isQto = Array.isArray(ps.Quantities);
    const isPset = Array.isArray(ps.HasProperties);
    const list = ps.HasProperties || ps.Quantities || [];
    for (const prop of list) this.#propRows(prop, rows, '', isPset);
    if (!list.length) {
      // IfcPreDefinedPropertySet etc.: the attributes are the properties
      for (const [k, v] of Object.entries(ps)) {
        if (['expressID', 'type', 'GlobalId', 'OwnerHistory', 'Name', 'Description'].includes(k)) continue;
        const s = fmtValue(v);
        if (s) rows.push([k, s]);
      }
    }
    const shared = isType ? 0 : this.#relIndex().psetToElements.get(ps.expressID)?.length || 0;
    return {
      title: `${fmtValue(ps.Name) || prettyTypeName(this.api, ps.type)}${suffix}`,
      rows,
      open: true,
      kind: isQto ? 'qto' : 'pset',
      psetId: isPset ? ps.expressID : null,
      psetName: fmtValue(ps.Name),
      shared,
      isType,
    };
  }

  #propRows(prop, rows, prefix, editableSet) {
    if (!prop || typeof prop !== 'object') return;
    const name = prefix + (fmtValue(prop.Name) || `#${prop.expressID}`);
    if (Array.isArray(prop.HasProperties)) {
      for (const sub of prop.HasProperties) this.#propRows(sub, rows, `${name} › `, false);
      return;
    }
    let value = '';
    let unitType = null;
    if ('NominalValue' in prop) value = fmtValue(prop.NominalValue);
    else if ('EnumerationValues' in prop) value = fmtValue(prop.EnumerationValues);
    else if ('ListValues' in prop) value = fmtValue(prop.ListValues);
    else if ('UpperBoundValue' in prop || 'LowerBoundValue' in prop) {
      value = `${fmtValue(prop.LowerBoundValue)} – ${fmtValue(prop.UpperBoundValue)}`;
    } else if ('DefiningValues' in prop) {
      value = `${fmtValue(prop.DefiningValues)} → ${fmtValue(prop.DefinedValues)}`;
    } else if ('UsageName' in prop) {
      value = fmtValue(prop.PropertyReference) || fmtValue(prop.UsageName);
    } else {
      for (const [k, ut] of QTO_UNITS) {
        if (k in prop) { value = fmtValue(prop[k]); unitType = ut; break; }
      }
    }
    let unit = '';
    if (prop.Unit && typeof prop.Unit === 'object') {
      if (prop.Unit.Name?.value) unit = siSymbol(prop.Unit.Prefix?.value, prop.Unit.Name.value);
    } else if (unitType && this.units[unitType]) unit = this.units[unitType];
    else if (!unitType && prop.NominalValue?.name) {
      const ut = MEASURE_UNITS[prop.NominalValue.name];
      if (ut && this.units[ut]) unit = this.units[ut];
    }
    const meta = editableSet && 'NominalValue' in prop
      ? { propId: prop.expressID, raw: rawValue(prop.NominalValue), valueType: prop.NominalValue?.name || 'IFCLABEL', unit }
      : null;
    rows.push([name, value + (unit && value !== '' ? ` ${unit}` : ''), meta]);
  }

  #classifications(id) {
    const api = this.api;
    const rows = [];
    if (!this._clsIndex) {
      const rels = api.GetLineIDsWithType(this.modelID, WebIFC.IFCRELASSOCIATESCLASSIFICATION);
      this._clsIndex = new Map();
      for (let i = 0; i < rels.size(); i++) {
        const rel = api.GetLine(this.modelID, rels.get(i), false);
        for (const r of rel.RelatedObjects || []) {
          const oid = r.value;
          if (!this._clsIndex.has(oid)) this._clsIndex.set(oid, []);
          this._clsIndex.get(oid).push(rel.RelatingClassification?.value);
        }
      }
    }
    for (const cid of this._clsIndex.get(id) || []) {
      if (!cid) continue;
      const c = api.GetLine(this.modelID, cid, false);
      let system = '';
      const src = c.ReferencedSource?.value;
      if (src) system = fmtValue(api.GetLine(this.modelID, src, false)?.Name);
      const code = fmtValue(c.Identification) || fmtValue(c.ItemReference) || '';
      rows.push([system || t('sec.classification'), [code, fmtValue(c.Name)].filter(Boolean).join(' – ')]);
    }
    return rows;
  }

  /** Index over IfcRelDefinesByProperties: element -> psets and pset -> elements. */
  #relIndex() {
    if (this._relIndex) return this._relIndex;
    const api = this.api;
    const elementToPsets = new Map();
    const psetToElements = new Map();
    const rels = api.GetLineIDsWithType(this.modelID, WebIFC.IFCRELDEFINESBYPROPERTIES);
    for (let i = 0; i < rels.size(); i++) {
      const rel = api.GetLine(this.modelID, rels.get(i), false);
      const def = rel.RelatingPropertyDefinition;
      const defs = Array.isArray(def) ? def.map((d) => d.value) : [def?.value];
      for (const r of rel.RelatedObjects || []) {
        for (const d of defs) {
          if (!d) continue;
          if (!elementToPsets.has(r.value)) elementToPsets.set(r.value, []);
          elementToPsets.get(r.value).push(d);
          if (!psetToElements.has(d)) psetToElements.set(d, []);
          psetToElements.get(d).push(r.value);
        }
      }
    }
    this._relIndex = { elementToPsets, psetToElements };
    return this._relIndex;
  }

  // ------------------------------------------------------------------- editing
  // Undo of IFC edits: every edit writes its lines through #write, which keeps each line as it was
  // before; #touch closes the edit as one journal entry {description, lines: [{id, before, after}]}
  // (before null: the edit created the line; after null: it deleted it). editPos is the number of
  // entries in effect; the undo history (main.js) snapshots it and calls rewindEdits. web-ifc never
  // reuses a deleted id, so a line created again gets a new one: #ids maps old ids to new ones.
  #pending = null;
  #journal = [];
  #ids = new Map();
  #gone = new Set(); // deleted ids
  editPos = 0;

  #write(line) {
    const j = (this.#pending ??= new Map());
    const isNew = !(line.expressID > 0);
    if (!isNew && !j.has(line.expressID)) j.set(line.expressID, this.api.GetLine(this.modelID, line.expressID, false));
    this.api.WriteLine(this.modelID, line);
    if (isNew) j.set(line.expressID, null);
  }

  #touch(description) {
    const lines = [...(this.#pending || [])].map(([id, before]) => ({ id, before, after: this.api.GetLine(this.modelID, id, false) }));
    this.#pending = null;
    this.#journal.length = this.editPos; // a new edit after undo drops the redo steps
    this.#journal.push({ description, lines });
    this.editPos++;
    this.#changed();
    this.changes.push({ time: new Date(), description });
  }

  #changed() {
    this.version++;
    this._clsIndex = null;
    this._relIndex = null;
  }

  /** The descriptions of the edits between two journal positions (for "Undid: …"). */
  editsBetween(a, b) {
    return this.#journal.slice(Math.min(a, b), Math.max(a, b)).map((e) => e.description);
  }

  /** Undoes or redoes IFC edits until `pos` edits are in effect. */
  rewindEdits(pos) {
    pos = Math.max(0, Math.min(pos, this.#journal.length));
    while (this.editPos > pos) {
      const e = this.#journal[--this.editPos];
      for (const l of [...e.lines].reverse()) this.#put(l.id, l.before);
      this.changes.pop();
    }
    while (this.editPos < pos) {
      const e = this.#journal[this.editPos++];
      // created lines first, so the lines that point at them get their new ids
      for (const l of e.lines) if (!l.before) this.#put(l.id, l.after);
      for (const l of e.lines) if (l.before) this.#put(l.id, l.after);
      this.changes.push({ time: new Date(), description: e.description });
    }
    this.#changed();
  }

  /** Puts line `id` (an id as journalled) into the state `line` (null: deleted). */
  #put(id, line) {
    const api = this.api, mid = this.modelID;
    const cur = this.#cur(id);
    const exists = !this.#gone.has(cur);
    if (!line) {
      if (exists) { api.DeleteLine(mid, cur); this.#gone.add(cur); hideDeleted(api, mid, this.#gone); }
      return;
    }
    const copy = this.#remap(line);
    if (exists) { copy.expressID = cur; api.WriteLine(mid, copy); return; }
    copy.expressID = -1;
    api.WriteLine(mid, copy);
    this.#ids.set(cur, copy.expressID);
  }

  #cur(id) { while (this.#ids.has(id)) id = this.#ids.get(id); return id; }

  /** A copy of a line (prototypes kept, web-ifc needs them) with references to re-created lines updated. */
  #remap(v) {
    if (Array.isArray(v)) return v.map((x) => this.#remap(x));
    if (!v || typeof v !== 'object') return v;
    if (v instanceof WebIFC.Handle) return new WebIFC.Handle(this.#cur(v.value));
    const o = Object.create(Object.getPrototypeOf(v));
    for (const k of Object.keys(v)) o[k] = this.#remap(v[k]);
    // a real number read from the file keeps its STEP text ("250."), which WriteLine can't take back
    if (typeof o._internalValue === 'string' && typeof o._representationValue === 'number') o._internalValue = Number(o._internalValue);
    return o;
  }

  /** Changes a string attribute (Name, Description, ObjectType, Tag, LongName …). */
  setAttribute(id, key, text) {
    const api = this.api;
    const line = api.GetLine(this.modelID, id, false);
    if (!line || !(key in line)) throw new Error(t('err.noAttribute', { key }));
    const cur = line[key];
    const typeName = cur?.name || STRING_ATTRS[key] || 'IFCLABEL';
    const old = fmtValue(cur);
    line[key] = text === '' ? null : api.CreateIfcType(this.modelID, api.GetTypeCodeFromName(typeName), text);
    this.#write(line);
    this.#touch(t('chg.attr', { key, id, old, value: text }));
  }

  /** Sets a string attribute on many elements as one edit (#331); elements without it are skipped. Returns the count set. */
  setAttributeOnElements(ids, key, text) {
    const api = this.api, mid = this.modelID;
    let n = 0;
    for (const id of ids) {
      const line = api.GetLine(mid, id, false);
      if (!line || !(key in line)) continue;
      const typeName = line[key]?.name || STRING_ATTRS[key] || 'IFCLABEL';
      line[key] = text === '' ? null : api.CreateIfcType(mid, api.GetTypeCodeFromName(typeName), text);
      this.#write(line);
      n++;
    }
    if (n) this.#touch(t('chg.attrBatch', { key, value: text, count: n }));
    return n;
  }

  /** Changes the value of an IfcPropertySingleValue, keeping its value type. */
  setPropertyValue(propId, text, kind = null) {
    const api = this.api;
    const prop = api.GetLine(this.modelID, propId, false);
    const typeName = kind ? KIND_TYPES[kind] : prop.NominalValue?.name || 'IFCLABEL';
    const old = fmtValue(prop.NominalValue);
    prop.NominalValue = text === '' ? null : api.CreateIfcType(this.modelID, api.GetTypeCodeFromName(typeName), parseTyped(typeName, text));
    this.#write(prop);
    this.#touch(t('chg.prop', { name: fmtValue(prop.Name), old, value: text }));
  }

  #newProperty(name, text, kind) {
    const api = this.api;
    const typeName = KIND_TYPES[kind] || 'IFCLABEL';
    const value = text === '' ? null : api.CreateIfcType(this.modelID, api.GetTypeCodeFromName(typeName), parseTyped(typeName, text));
    const prop = api.CreateIfcEntity(this.modelID, WebIFC.IFCPROPERTYSINGLEVALUE,
      api.CreateIfcType(this.modelID, WebIFC.IFCIDENTIFIER, name), null, value, null);
    this.#write(prop);
    return prop.expressID;
  }

  /** Adds a single-value property to an existing property set. */
  addProperty(psetId, name, text, kind = 'text') {
    if (!name) throw new Error(t('err.nameRequired'));
    const api = this.api;
    const pset = api.GetLine(this.modelID, psetId, false);
    const existing = (pset.HasProperties || []).map((h) => api.GetLine(this.modelID, h.value, false));
    if (existing.some((p) => fmtValue(p?.Name) === name)) throw new Error(t('err.propExists', { name }));
    const pid = this.#newProperty(name, text, kind);
    pset.HasProperties = [...(pset.HasProperties || []), new WebIFC.Handle(pid)];
    this.#write(pset);
    this.#touch(t('chg.addProp', { name, pset: fmtValue(pset.Name), value: text }));
  }

  /** Removes a property from a property set. */
  removeProperty(psetId, propId) {
    const api = this.api;
    const pset = api.GetLine(this.modelID, psetId, false);
    const remaining = (pset.HasProperties || []).filter((h) => h.value !== propId);
    if (!remaining.length) throw new Error(t('err.lastProperty'));
    const prop = api.GetLine(this.modelID, propId, false);
    pset.HasProperties = remaining;
    this.#write(pset);
    this.#touch(t('chg.removeProp', { name: fmtValue(prop?.Name), pset: fmtValue(pset.Name) }));
  }

  /**
   * Sets a property on many elements at once. Existing values are overwritten, missing
   * properties are added, and elements without the property set get a new (shared) one.
   */
  async setPropertyOnElements(ids, psetName, propName, text, kind = 'text') {
    if (!propName) throw new Error(t('err.nameRequired'));
    // kind '' (a rule without a kind, #331): an existing property keeps its value type, a new one is text
    const r = this.#setProperties(ids, psetName, [{ name: propName, type: kind === '' ? null : KIND_TYPES[kind] || 'IFCLABEL', value: text }]);
    this.#touch(t('chg.batch', { pset: psetName, name: propName, value: text, count: ids.length }));
    return r;
  }

  /**
   * Adds a property set with several properties to many elements (a standard set from a template,
   * #343), the same way as setPropertyOnElements. props: [{name, type, value, enum}]: type is the
   * IFC value type (IFCLENGTHMEASURE …), value the text typed ('' leaves the value empty), enum
   * makes an IfcPropertyEnumeratedValue.
   */
  addPropertySet(ids, psetName, props) {
    if (!props.length) throw new Error(t('err.nameRequired'));
    const r = this.#setProperties(ids, psetName, props);
    this.#touch(t('chg.addPset', { pset: psetName, n: props.length, count: ids.length }));
    return r;
  }

  /**
   * Adds a quantity set (Qto_*, #343) to each element: an IfcElementQuantity of its own, as the values
   * differ per element. qs: [{name, type, value, calc}]: type the measure type (IFCLENGTHMEASURE …),
   * value the text typed (in the model's units) or '' to use the quantity calculated from the
   * element's geometry, calc its key (qtoCalc). Where an element has a set of that name of its own,
   * the quantities are set in it; a set it shares with other elements is left alone (counted as shared).
   * Calculated values the element has none of (no geometry; a gross quantity of an element with
   * openings) are left out (counted as missing). Returns {created, edited, added, missing, shared}.
   */
  addQuantitySet(ids, name, qs) {
    if (!name || !qs.length) throw new Error(t('err.nameRequired'));
    const api = this.api, mid = this.modelID;
    const typed = qs.map((q) => (q.value === '' ? null : parseTyped(q.type, q.value))); // a bad value stops before anything is written
    if (qs.some((q, i) => typed[i] === null && !q.calc)) throw new Error(t('err.number', { value: '' }));
    const scale = { volume: readUnitScale(api, mid, 'VOLUMEUNIT'), area: readUnitScale(api, mid, 'AREAUNIT'), planArea: readUnitScale(api, mid, 'AREAUNIT') };
    const len = readUnitScale(api, mid, 'LENGTHUNIT');
    let voids = null; // elements with openings: their geometry is net, so gross quantities stay unset
    const hasOpenings = (id) => {
      if (!voids) {
        voids = new Set();
        const rels = api.GetLineIDsWithType(mid, WebIFC.IFCRELVOIDSELEMENT);
        for (let i = 0; i < rels.size(); i++) voids.add(api.GetLine(mid, rels.get(i), false)?.RelatingBuildingElement?.value);
      }
      return voids.has(id);
    };
    const values = (id) => qs.map((q, i) => {
      if (typed[i] !== null) return typed[i];
      if (/^Gross/.test(q.name) && hasOpenings(id)) return null;
      const v = this.computeQuantities(id)?.[q.calc];
      return Number.isFinite(v) ? Number((v / (scale[q.calc] ?? len)).toPrecision(6)) : null;
    });
    const value = (q, v) => api.CreateIfcType(mid, api.GetTypeCodeFromName(q.type), v);
    const make = (q, v) => {
      const e = api.CreateIfcEntity(mid, WebIFC[QUANTITY_ENTITY[q.type]], api.CreateIfcType(mid, WebIFC.IFCLABEL, q.name), null, null, value(q, v), null);
      this.#write(e);
      return new WebIFC.Handle(e.expressID);
    };
    const index = this.#relIndex();
    const r = { created: 0, edited: 0, added: 0, missing: 0, shared: 0 };
    const fresh = [];
    let updated = 0; // elements whose own set was updated
    for (const id of ids) {
      const vals = values(id);
      r.missing += vals.filter((v) => v === null).length;
      const own = (index.elementToPsets.get(id) || []).find((pid) => {
        const ps = api.GetLine(mid, pid, false);
        return ps && Array.isArray(ps.Quantities) && fmtValue(ps.Name) === name;
      });
      if (own && (index.psetToElements.get(own) || []).length > 1) { r.shared++; continue; }
      if (!own) {
        const handles = qs.flatMap((q, i) => (vals[i] === null ? [] : [make(q, vals[i])]));
        if (handles.length) fresh.push([id, handles]);
        continue;
      }
      const ps = api.GetLine(mid, own, false);
      const handles = [...ps.Quantities];
      qs.forEach((q, i) => {
        if (vals[i] === null) return;
        const h = handles.find((hh) => fmtValue(api.GetLine(mid, hh.value, false)?.Name) === q.name);
        const cur = h && api.GetLine(mid, h.value, false);
        const key = cur && QTO_UNITS.map(([k]) => k).find((k) => k in cur);
        if (!key) { handles.push(make(q, vals[i])); r.added++; return; }
        cur[key] = value(q, vals[i]);
        this.#write(cur);
        r.edited++;
      });
      if (handles.length !== ps.Quantities.length) { ps.Quantities = handles; this.#write(ps); }
      updated++;
    }
    for (const [id, handles] of fresh) {
      const owner = api.GetLine(mid, id, false)?.OwnerHistory ?? null;
      const method = qs.some((q, i) => typed[i] === null) ? api.CreateIfcType(mid, WebIFC.IFCLABEL, QTO_METHOD) : null;
      const set = api.CreateIfcEntity(mid, WebIFC.IFCELEMENTQUANTITY, api.CreateIFCGloballyUniqueId(mid), owner,
        api.CreateIfcType(mid, WebIFC.IFCLABEL, name), null, method, handles);
      this.#write(set);
      const rel = api.CreateIfcEntity(mid, WebIFC.IFCRELDEFINESBYPROPERTIES, api.CreateIFCGloballyUniqueId(mid), owner,
        null, null, [new WebIFC.Handle(id)], new WebIFC.Handle(set.expressID));
      this.#write(rel);
      r.created++;
    }
    if (r.created + r.edited + r.added) this.#touch(t('chg.addQto', { pset: name, n: qs.length, count: r.created + updated }));
    return r;
  }

  #setProperties(ids, psetName, props) {
    if (!psetName) throw new Error(t('err.nameRequired'));
    const api = this.api;
    const mid = this.modelID;
    // p.type null: the type of the property that is there (IFCLABEL for a new one)
    const typed = (p, type) => (p.value === '' ? null : api.CreateIfcType(mid, api.GetTypeCodeFromName(type), parseTyped(type, p.value)));
    const vals = props.map((p) => typed(p, p.type || 'IFCLABEL'));
    const make = (i) => {
      const p = props[i];
      const e = p.enum
        ? api.CreateIfcEntity(mid, WebIFC.IFCPROPERTYENUMERATEDVALUE, api.CreateIfcType(mid, WebIFC.IFCIDENTIFIER, p.name), null, vals[i] ? [vals[i]] : null, null)
        : api.CreateIfcEntity(mid, WebIFC.IFCPROPERTYSINGLEVALUE, api.CreateIfcType(mid, WebIFC.IFCIDENTIFIER, p.name), null, vals[i], null);
      this.#write(e);
      return new WebIFC.Handle(e.expressID);
    };
    const index = this.#relIndex();
    const handled = new Set();
    const missing = [];
    // what to write, worked out first: a value that can't be read stops the edit before anything is written
    const plan = [];
    for (const id of ids) {
      const psetId = (index.elementToPsets.get(id) || []).find((pid) => {
        const ps = api.GetLine(mid, pid, false);
        return ps && Array.isArray(ps.HasProperties) && fmtValue(ps.Name) === psetName;
      });
      if (!psetId) { missing.push(id); continue; }
      if (handled.has(psetId)) continue;
      handled.add(psetId);
      const ps = api.GetLine(mid, psetId, false);
      const step = { ps, edits: [], adds: [] };
      props.forEach((p, i) => {
        const h = (ps.HasProperties || []).find((hh) => fmtValue(api.GetLine(mid, hh.value, false)?.Name) === p.name);
        if (!h) { step.adds.push(i); return; }
        const prop = api.GetLine(mid, h.value, false);
        const keep = !p.type && prop.NominalValue?.name;
        const v = keep ? typed(p, prop.NominalValue.name) : vals[i];
        if ('NominalValue' in prop) prop.NominalValue = v;
        else if ('EnumerationValues' in prop) prop.EnumerationValues = v ? [v] : null;
        else return;
        step.edits.push(prop);
      });
      plan.push(step);
    }
    let edited = 0, added = 0;
    for (const { ps, edits, adds } of plan) {
      for (const prop of edits) { this.#write(prop); edited++; }
      if (adds.length) { ps.HasProperties = [...(ps.HasProperties || []), ...adds.map(make)]; added += adds.length; this.#write(ps); }
    }
    if (missing.length) {
      const owner = api.GetLine(mid, missing[0], false)?.OwnerHistory ?? null;
      const pset = api.CreateIfcEntity(mid, WebIFC.IFCPROPERTYSET, api.CreateIFCGloballyUniqueId(mid), owner,
        api.CreateIfcType(mid, WebIFC.IFCLABEL, psetName), null, props.map((p, i) => make(i)));
      this.#write(pset);
      const rel = api.CreateIfcEntity(mid, WebIFC.IFCRELDEFINESBYPROPERTIES, api.CreateIFCGloballyUniqueId(mid), owner,
        null, null, missing.map((x) => new WebIFC.Handle(x)), new WebIFC.Handle(pset.expressID));
      this.#write(rel);
    }
    // Count elements that share an edited pset but were not part of the request
    const want = new Set(ids);
    let others = 0;
    for (const psid of handled) for (const e of index.psetToElements.get(psid) || []) if (!want.has(e)) others++;
    return { edited, added, created: missing.length, others };
  }

  /**
   * Copies a property set to other objects of this model – any object, also IfcProject and IfcSite
   * (IfcRelDefinesByProperties relates property sets to any IfcObjectDefinition; in IFC2X3 to any
   * IfcObject). The copy is independent: new properties, the source is not touched.
   * - from: {model, psetId}: the source, in this model or another one;
   * - name: the name of the copy (the source's name, or another one);
   * - ids: the objects to copy to. Where an object already has a property set of that name, the
   *   copied values are set in it (other properties stay); the others share one new property set.
   * Single, enumerated and list values are copied; other kinds (bounded, table, reference, complex)
   * are skipped and counted. Units are kept only within the same model.
   * Returns {props, skipped, created, merged, others}.
   */
  copyPropertySet(from, name, ids) {
    name = String(name || '').trim();
    if (!name) throw new Error(t('err.nameRequired'));
    if (!ids.length) throw new Error(t('cp.none'));
    const api = this.api, mid = this.modelID, src = from.model, sid = src.modelID;
    const same = src === this;
    const pset = api.GetLine(sid, from.psetId, false);
    if (!pset || !Array.isArray(pset.HasProperties)) throw new Error(t('cp.notPset'));
    const KINDS = { IFCPROPERTYSINGLEVALUE: ['NominalValue', 'Unit'], IFCPROPERTYENUMERATEDVALUE: ['EnumerationValues', 'EnumerationReference'], IFCPROPERTYLISTVALUE: ['ListValues', 'Unit'] };
    // the properties as {name, kind, args}: what a new entity in this model is made of
    const props = [];
    let skipped = 0;
    for (const hnd of pset.HasProperties) {
      const p = api.GetLine(sid, hnd.value, false);
      const kind = p ? String(api.GetNameFromTypeCode(p.type)).toUpperCase() : '';
      const n = fmtValue(p?.Name);
      if (!KINDS[kind] || !n) { skipped++; continue; }
      const [valueKey, refKey] = KINDS[kind];
      // from another model, a length, area or volume without its own unit is in that model's unit: converted to this one's
      let value = p[valueKey] ?? null;
      if (!same && !p.Unit && value) value = Array.isArray(value) ? value.map((v) => this.#inMyUnits(src, v)) : this.#inMyUnits(src, value);
      props.push({ name: n, kind, desc: p.Description?.value ?? null, value, ref: same ? p[refKey] ?? null : null });
    }
    if (!props.length) throw new Error(t('cp.nothing'));
    const ident = (x) => api.CreateIfcType(mid, WebIFC.IFCIDENTIFIER, x);
    const text = (x) => (x === null ? null : api.CreateIfcType(mid, WebIFC.IFCTEXT, x));
    const make = (pr) => {
      const code = pr.kind === 'IFCPROPERTYSINGLEVALUE' ? WebIFC.IFCPROPERTYSINGLEVALUE : pr.kind === 'IFCPROPERTYENUMERATEDVALUE' ? WebIFC.IFCPROPERTYENUMERATEDVALUE : WebIFC.IFCPROPERTYLISTVALUE;
      const e = api.CreateIfcEntity(mid, code, ident(pr.name), text(pr.desc), pr.value, pr.ref);
      this.#write(e);
      return new WebIFC.Handle(e.expressID);
    };

    const index = this.#relIndex();
    const merged = new Set(), missing = [];
    for (const id of ids) {
      const existing = (index.elementToPsets.get(id) || []).find((pid) => {
        const ps = api.GetLine(mid, pid, false);
        return ps && Array.isArray(ps.HasProperties) && fmtValue(ps.Name) === name && !(same && pid === from.psetId);
      });
      if (same && (index.elementToPsets.get(id) || []).includes(from.psetId) && fmtValue(pset.Name) === name) continue; // it has the source itself
      if (existing) merged.add(existing); else missing.push(id);
    }
    // existing sets of that name: copied values set, other properties kept
    for (const pid of merged) {
      const ps = api.GetLine(mid, pid, false);
      const handles = [...ps.HasProperties];
      for (const pr of props) {
        const i = handles.findIndex((hh) => fmtValue(api.GetLine(mid, hh.value, false)?.Name) === pr.name);
        const cur = i >= 0 ? api.GetLine(mid, handles[i].value, false) : null;
        if (cur && pr.kind === 'IFCPROPERTYSINGLEVALUE' && 'NominalValue' in cur) { cur.NominalValue = pr.value; this.#write(cur); } else if (i >= 0) handles[i] = make(pr);
        else handles.push(make(pr));
      }
      ps.HasProperties = handles;
      this.#write(ps);
    }
    // the other objects: one new property set for all of them
    if (missing.length) {
      const owner = api.GetLine(mid, missing[0], false)?.OwnerHistory ?? null;
      const ps = api.CreateIfcEntity(mid, WebIFC.IFCPROPERTYSET, api.CreateIFCGloballyUniqueId(mid), owner,
        api.CreateIfcType(mid, WebIFC.IFCLABEL, name), text(pset.Description?.value ?? null), props.map(make));
      this.#write(ps);
      const rel = api.CreateIfcEntity(mid, WebIFC.IFCRELDEFINESBYPROPERTIES, api.CreateIFCGloballyUniqueId(mid), owner,
        null, null, missing.map((x) => new WebIFC.Handle(x)), new WebIFC.Handle(ps.expressID));
      this.#write(rel);
    }
    // objects outside the request that share a merged set (they change too)
    const want = new Set(ids);
    let others = 0;
    for (const pid of merged) for (const e of index.psetToElements.get(pid) || []) if (!want.has(e)) others++;
    this._relIndex = null;
    const count = missing.length + [...merged].reduce((n, pid) => n + (index.psetToElements.get(pid) || []).filter((e) => want.has(e)).length, 0);
    this.#touch(t('chg.copyPset', { pset: name, n: count }));
    return { props: props.length, skipped, created: missing.length, merged: count - missing.length, others };
  }

  /** A measure value of model `src` (IfcLengthMeasure 5000 in mm) in this model's unit (5 in m); other values as they are. */
  #inMyUnits(src, v) {
    const ut = MEASURE_UNITS[v?.name];
    if (!/^(LENGTH|AREA|VOLUME)UNIT$/.test(ut || '')) return v;
    const a = siScale(src.units[ut]), b = siScale(this.units[ut]);
    const x = Number(v._representationValue ?? v.value);
    if (!a || !b || a === b || !Number.isFinite(x)) return v;
    return this.api.CreateIfcType(this.modelID, this.api.GetTypeCodeFromName(v.name), x * (a / b));
  }

  /** The classes an element of this model can get (#331), e.g. ['IfcActuator', …]. */
  targetClasses() { return targetClasses(WebIFC, this.api, this.schema); }

  /** The predefined type attribute of a class in this model's schema and its values, or null. */
  predefinedOf(cls) {
    const code = this.api.GetTypeCodeFromName(cls.toUpperCase());
    return predefinedOf(WebIFC, this.schema, cls, Object.keys(this.api.CreateIfcEntity(this.modelID, code)));
  }

  /**
   * What a change of class (#331) writes, for reclassIfcBlob: `ids` the elements, `cls` the new class
   * (IfcSignal), `pdt` the predefined type ('' keeps a value the new class knows, else NOTDEFINED).
   * Elements that are not elements (or openings) are skipped, as are those that have the class already.
   * Returns {edits, untype, skipped, untyped}. The model itself is not changed.
   */
  classChangePlan(ids, cls, pdt = '') {
    const api = this.api, mid = this.modelID;
    const code = api.GetTypeCodeFromName(String(cls).toUpperCase());
    if (!code || !targetClasses(WebIFC, api, this.schema).includes(cls)) throw new Error(t('rc.badClass', { cls, schema: this.schema }));
    const attrs = (c) => Object.keys(api.CreateIfcEntity(mid, c)).filter((k) => k !== 'expressID' && k !== 'type');
    const to = attrs(code);
    const pd = predefinedOf(WebIFC, this.schema, cls, to);
    const fromOf = new Map();
    const edits = new Map();
    let skipped = 0;
    for (const id of ids) {
      const c = api.GetLineType(mid, id);
      if (c === code || !canChangeClass(WebIFC, this.schema, c)) { skipped++; continue; }
      if (!fromOf.has(c)) fromOf.set(c, attrs(c));
      let value = null;
      if (pd) {
        const cur = fmtValue(api.GetLine(mid, id, false)?.[pd.name]);
        value = pdt || (pd.values.includes(cur) ? cur : pd.values.includes('NOTDEFINED') ? 'NOTDEFINED' : null);
      }
      edits.set(id, { type: cls.toUpperCase(), from: fromOf.get(c), to, pdt: pd && { name: pd.name, value } });
    }
    // a type object of another class no longer fits (IfcSignal needs an IfcSignalType)
    const untype = new Set();
    const rels = api.GetLineIDsWithType(mid, WebIFC.IFCRELDEFINESBYTYPE);
    for (let i = 0; i < rels.size(); i++) {
      const rel = api.GetLine(mid, rels.get(i), false);
      const tcls = prettyTypeName(api, api.GetLineType(mid, rel.RelatingType?.value));
      if (tcls === `${cls}Type` || (tcls === `${cls}Style` && /^IFC2X3/i.test(this.schema))) continue;
      for (const r of rel.RelatedObjects || []) if (edits.has(r.value)) untype.add(r.value);
    }
    return { edits, untype, skipped };
  }

  /**
   * The original file while there are no edits and it can still be read, else null. A file that was
   * changed, moved or synced on disk after it was opened throws NotFoundError on every read: it is
   * dropped, and the model in memory is used from then on.
   */
  async sourceFile() {
    if (this.changes.length || !this.sourceBlob) return null;
    try {
      await this.sourceBlob.slice(0, 1).arrayBuffer();
      return this.sourceBlob;
    } catch (e) {
      console.warn(`${this.name}: the original file can no longer be read, the model in memory is used`, e);
      this.sourceBlob = null;
      return null;
    }
  }

  /** The current file content (including edits). */
  async getBytes() {
    const src = await this.sourceFile();
    if (src) {
      try { return new Uint8Array(await src.arrayBuffer()); } catch { this.sourceBlob = null; }
    }
    return this.api.SaveModel(this.modelID);
  }

  /** The unit symbol a value of an IFC measure type is in, in this model (IFCLENGTHMEASURE -> 'mm'), or ''. */
  unitOf(type) { return this.units[MEASURE_UNITS[String(type).toUpperCase()]] || ''; }

  /** Collects all properties of all elements (for CSV export). */
  async exportRows(onProgress = () => {}) {
    const ids = [...this.elementIds];
    const rows = [];
    const c = { model: t('csv.model'), id: 'ExpressID', guid: 'GlobalId', cls: t('csv.class'), name: t('csv.name'), storey: t('csv.storey') };
    const cols = new Set(Object.values(c));
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const line = this.api.GetLine(this.modelID, id, false);
      const row = {
        [c.model]: this.name,
        [c.id]: id,
        [c.guid]: fmtValue(line?.GlobalId),
        [c.cls]: this.typeName(id),
        [c.name]: fmtValue(line?.Name),
        [c.storey]: this.#storeyOf(id),
      };
      const q = this.computeQuantities(id);
      if (q) {
        const r3 = (v) => Math.round(v * 1000) / 1000;
        for (const [k, v, u] of [['q.volume', q.volume, 'm³'], ['q.area', q.area, 'm²'], ['q.planArea', q.planArea, 'm²'],
          ['q.length', q.length, 'm'], ['q.width', q.width, 'm'], ['q.height', q.height, 'm']]) {
          const col = `${t('sec.calcQuantities')}.${t(k)} (${u})`;
          cols.add(col);
          row[col] = r3(v);
        }
      }
      try {
        // the element's own sets, then its type's: the last argument true alone gives only the type's
        const own = await this.api.properties.getPropertySets(this.modelID, id, true, false);
        const psets = [...own, ...await this.api.properties.getPropertySets(this.modelID, id, true, true)];
        for (const [i, ps] of psets.entries()) {
          const sec = this.#psetSection(ps, '', true);
          for (const [k, v, meta] of sec.rows) {
            // a number: its unit in the column name, so the cell is a number in the decimal sign of the language
            const num = meta && !STRING_TYPES.has(meta.valueType) && meta.raw !== '' && Number.isFinite(+meta.raw);
            const col = `${sec.title}.${k}${num && meta.unit ? ` (${meta.unit})` : ''}`;
            cols.add(col);
            if (i >= own.length && col in row) continue; // the element's own value wins over its type's
            row[col] = num ? +meta.raw : v;
          }
        }
      } catch { /* ignore */ }
      rows.push(row);
      if (i % 200 === 0) { onProgress(i / ids.length); await new Promise((r) => setTimeout(r, 0)); }
    }
    return { cols: [...cols], rows };
  }

  #storeyOf(id) {
    let p = this.parent.get(id);
    while (p !== undefined) {
      if (this.typeName(p) === 'IfcBuildingStorey') return this.label(p);
      p = this.parent.get(p);
    }
    return '';
  }

  dispose() {
    for (const o of this.group.children) if (o.userData.annotation) { o.geometry.dispose(); o.material.dispose(); }
    for (const b of this.buckets) {
      b.geometry.dispose();
      b.material.dispose();
      if (b.mesh.isInstancedMesh) b.mesh.dispose();
      if (b.highlight) dropView(b.highlight);
      dropLines(b);
      for (const f of b.fades || []) { dropView(f); f.material.dispose(); }
      if (b.pickMesh) b.pickMesh.geometry.boundsTree = null;
    }
    this.group.removeFromParent();
    deletedIds.get(this.api)?.delete(this.modelID);
    try { this.api.CloseModel(this.modelID); } catch { /* already closed */ }
  }
}

const STRING_ATTRS = {
  Name: 'IFCLABEL',
  Description: 'IFCTEXT',
  ObjectType: 'IFCLABEL',
  Tag: 'IFCIDENTIFIER',
  LongName: 'IFCLABEL',
  ElementType: 'IFCLABEL',
  Identification: 'IFCIDENTIFIER',
};

function isEditableAttr(key, v) {
  if (!(key in STRING_ATTRS)) return false;
  return v === null || v === undefined || (typeof v === 'object' && v.type === 1);
}

/** Value kinds the user can choose when adding properties. */
export const KIND_TYPES = {
  text: 'IFCLABEL',
  number: 'IFCREAL',
  integer: 'IFCINTEGER',
  bool: 'IFCBOOLEAN',
};

const INTEGER_TYPES = new Set(['IFCINTEGER', 'IFCPOSITIVEINTEGER', 'IFCINTEGERCOUNTRATEMEASURE', 'IFCCOUNTMEASURE', 'IFCDAYINMONTHNUMBER', 'IFCMONTHINYEARNUMBER', 'IFCYEARNUMBER', 'IFCNUMERICMEASURE_INT']);
const STRING_TYPES = new Set(['IFCLABEL', 'IFCTEXT', 'IFCIDENTIFIER', 'IFCDESCRIPTIVEMEASURE', 'IFCDATE', 'IFCDATETIME', 'IFCTIME', 'IFCDURATION', 'IFCURIREFERENCE', 'IFCGLOBALLYUNIQUEID']);

/** Converts user input into the JS value web-ifc expects for the given IFC value type. */
export function parseTyped(typeName, text) {
  const tn = String(typeName).toUpperCase();
  if (tn === 'IFCBOOLEAN' || tn === 'IFCLOGICAL') {
    const s = String(text).trim().toLowerCase();
    if (['true', 't', 'yes', 'y', '1', 'ja', 'sand', 'wahr'].includes(s)) return true;
    if (['false', 'f', 'no', 'n', '0', 'nej', 'falsk', 'nein', 'falsch'].includes(s)) return false;
    if (tn === 'IFCLOGICAL') return 'U';
    throw new Error(t('err.boolean', { value: text }));
  }
  if (STRING_TYPES.has(tn)) return String(text);
  if (INTEGER_TYPES.has(tn)) {
    const n = Number(String(text).replace(',', '.'));
    if (!Number.isInteger(n)) throw new Error(t('err.integer', { value: text }));
    return n;
  }
  if (/MEASURE|IFCREAL|IFCNUMBER|RATIO|IFCPOSITIVE/.test(tn)) {
    const n = Number(String(text).replace(',', '.'));
    if (!Number.isFinite(n)) throw new Error(t('err.number', { value: text }));
    return n;
  }
  return String(text);
}

/** The raw value of an IFC value object, for prefilling edit fields. */
function rawValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('_representationValue' in v) return String(v._representationValue);
    if ('value' in v) {
      if (v.value === true || v.value === 'T') return 'true';
      if (v.value === false || v.value === 'F') return 'false';
      return typeof v.value === 'string' ? decodeIfcString(v.value) : String(v.value);
    }
  }
  return String(v);
}

// the IfcPhysicalSimpleQuantity entity per measure type, for addQuantitySet
const QUANTITY_ENTITY = {
  IFCLENGTHMEASURE: 'IFCQUANTITYLENGTH', IFCAREAMEASURE: 'IFCQUANTITYAREA', IFCVOLUMEMEASURE: 'IFCQUANTITYVOLUME',
  IFCCOUNTMEASURE: 'IFCQUANTITYCOUNT', IFCMASSMEASURE: 'IFCQUANTITYWEIGHT', IFCTIMEMEASURE: 'IFCQUANTITYTIME',
};
const QTO_METHOD = 'Calculated by Vispecta from the triangulated geometry';

/**
 * The calculated quantity (a key of computeQuantities) that fills a standard quantity of this name,
 * or null: volume, surface area, footprint, and the length, width and height of the element's
 * smallest bounding rectangle in plan.
 */
export function qtoCalc(name) {
  if (/^(Net|Gross)?Volume$/.test(name)) return 'volume';
  if (/^(Net|Gross|Total)?SurfaceArea$/.test(name)) return 'area';
  if (/^(Net|Gross)?Foot[Pp]rintArea$|^(Plan|Projected)Area$/.test(name)) return 'planArea';
  return { Length: 'length', Width: 'width', Height: 'height' }[name] || null;
}

const QTO_UNITS = [
  ['LengthValue', 'LENGTHUNIT'],
  ['AreaValue', 'AREAUNIT'],
  ['VolumeValue', 'VOLUMEUNIT'],
  ['WeightValue', 'MASSUNIT'],
  ['TimeValue', 'TIMEUNIT'],
  ['CountValue', null],
  ['NumberValue', null],
];

const MEASURE_UNITS = {
  IFCLENGTHMEASURE: 'LENGTHUNIT',
  IFCPOSITIVELENGTHMEASURE: 'LENGTHUNIT',
  IFCNONNEGATIVELENGTHMEASURE: 'LENGTHUNIT',
  IFCAREAMEASURE: 'AREAUNIT',
  IFCVOLUMEMEASURE: 'VOLUMEUNIT',
  IFCMASSMEASURE: 'MASSUNIT',
  IFCPLANEANGLEMEASURE: 'PLANEANGLEUNIT',
  IFCTHERMODYNAMICTEMPERATUREMEASURE: 'THERMODYNAMICTEMPERATUREUNIT',
};

const SI_PREFIX = { EXA: 'E', PETA: 'P', TERA: 'T', GIGA: 'G', MEGA: 'M', KILO: 'k', HECTO: 'h', DECA: 'da', DECI: 'd', CENTI: 'c', MILLI: 'm', MICRO: 'µ', NANO: 'n' };
const SI_NAME = {
  METRE: 'm', SQUARE_METRE: 'm²', CUBIC_METRE: 'm³', GRAM: 'g', SECOND: 's', RADIAN: 'rad', DEGREE_CELSIUS: '°C',
  KELVIN: 'K', NEWTON: 'N', PASCAL: 'Pa', WATT: 'W', JOULE: 'J', VOLT: 'V', AMPERE: 'A', HERTZ: 'Hz', LUMEN: 'lm', LUX: 'lx',
};

/** Metres (m², m³) in one unit of an SI symbol from siSymbol: mm -> 0.001, cm² -> 0.0001; null for other units. */
export function siScale(sym) {
  const m = /^(da|[khdcmµ])?m([²³]?)$/.exec(sym || '');
  if (!m) return null;
  const p = m[1] ? { da: 10, k: 1e3, h: 1e2, d: 0.1, c: 0.01, m: 1e-3, µ: 1e-6 }[m[1]] : 1;
  return p ** (m[2] === '²' ? 2 : m[2] === '³' ? 3 : 1);
}

function siSymbol(prefix, name) {
  const p = prefix ? SI_PREFIX[prefix] ?? '' : '';
  const n = SI_NAME[name] ?? name.toLowerCase();
  return p + n;
}

export function isSpatialType(ty) {
  const n = String(ty).toUpperCase();
  return ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCFACILITY', 'IFCFACILITYPART', 'IFCBRIDGE', 'IFCROAD', 'IFCRAILWAY', 'IFCMARINEFACILITY'].includes(n);
}

/** A value for the property index: number when numeric, otherwise a display string. */
const CALC_KEYS = ['volume', 'area', 'planArea', 'length', 'width', 'height'];
const INDEX_ID = Symbol('id'); // the element of a property index entry (not stored, not listed)

/**
 * The property index in columns (#61), for IndexedDB: the element ids, and per key either a
 * Float64Array (numbers, NaN where missing) or a table of the distinct texts and a Uint32Array of
 * positions in it (0 where missing). Typed arrays are copied in one go; thousands of small objects
 * would block the page while they are stored and read back.
 */
async function packIndex(data, keys) {
  const ids = Int32Array.from(data.keys());
  const objs = [...data.values()];
  const cols = [];
  let t = performance.now();
  for (const [key, info] of keys) {
    if (key.startsWith('calc:')) continue;
    if (info.numeric) {
      const a = new Float64Array(ids.length).fill(NaN);
      for (let i = 0; i < objs.length; i++) { const v = objs[i][key]; if (v !== undefined) a[i] = v; }
      cols.push({ key, numeric: true, count: info.count, unit: info.unit || null, values: a });
    } else {
      const dict = [''], at = new Map(), idx = new Uint32Array(ids.length);
      for (let i = 0; i < objs.length; i++) {
        const v = objs[i][key];
        if (v === undefined) continue;
        const sv = String(v);
        let k = at.get(sv);
        if (k === undefined) { k = dict.length; dict.push(sv); at.set(sv, k); }
        idx[i] = k;
      }
      cols.push({ key, numeric: false, count: info.count, dict, idx });
    }
    if (performance.now() - t > 12) { await yieldToPage(); t = performance.now(); }
  }
  return { v: 2, ids, cols };
}

/** The columns back into the index: {data: Map(id -> entry), keys}. newEntry() makes an entry. */
async function unpackIndex({ ids, cols }, newEntry) {
  const objs = Array.from(ids, () => newEntry());
  const keys = new Map();
  let t = performance.now();
  for (const c of cols) {
    keys.set(c.key, { numeric: c.numeric, count: c.count, ...(c.unit && { unit: c.unit }) });
    if (c.numeric) { const a = c.values; for (let i = 0; i < a.length; i++) if (a[i] === a[i]) objs[i][c.key] = a[i]; }
    else { const { dict, idx } = c; for (let i = 0; i < idx.length; i++) if (idx[i]) objs[i][c.key] = dict[idx[i]]; }
    if (performance.now() - t > 12) { await yieldToPage(); t = performance.now(); }
  }
  const data = new Map();
  for (let i = 0; i < ids.length; i++) data.set(ids[i], objs[i]);
  return { data, keys };
}

/** Gives the page a moment (input, painting) between slices of work. */
function yieldToPage() {
  if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
  return new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
}

export function rawIndexValue(v) {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'object' && !Array.isArray(v)) {
    const x = '_representationValue' in v ? v._representationValue : v.value;
    if (typeof x === 'number' && Number.isFinite(x)) return x;
    if (typeof x === 'boolean') return x ? t('val.true') : t('val.false');
    if (x === 'T') return t('val.true');
    if (x === 'F') return t('val.false');
  }
  const s = fmtValue(v);
  return s === '' ? undefined : s;
}

/** Material names of an IfcMaterial / layer set / list / constituent set / profile set. */
function materialNames(api, mid, id, depth = 0) {
  if (!id || depth > 5) return [];
  const m = api.GetLine(mid, id, false);
  if (!m) return [];
  const tn = String(api.GetNameFromTypeCode(m.type)).toUpperCase();
  const sub = (h) => (h && typeof h === 'object' && 'value' in h ? materialNames(api, mid, h.value, depth + 1) : []);
  switch (tn) {
    case 'IFCMATERIAL': return [fmtValue(m.Name)].filter(Boolean);
    case 'IFCMATERIALLAYERSETUSAGE': return sub(m.ForLayerSet);
    case 'IFCMATERIALPROFILESETUSAGE': return sub(m.ForProfileSet);
    case 'IFCMATERIALLAYERSET': return [...new Set((m.MaterialLayers || []).flatMap((l) => sub(l)))];
    case 'IFCMATERIALLAYER': return sub(m.Material);
    case 'IFCMATERIALLIST': return [...new Set((m.Materials || []).flatMap((x) => sub(x)))];
    case 'IFCMATERIALCONSTITUENTSET': return [...new Set((m.MaterialConstituents || []).flatMap((x) => sub(x)))];
    case 'IFCMATERIALCONSTITUENT': return sub(m.Material);
    case 'IFCMATERIALPROFILESET': return [...new Set((m.MaterialProfiles || []).flatMap((x) => sub(x)))];
    case 'IFCMATERIALPROFILE': return sub(m.Material);
    default: return fmtValue(m.Name) ? [fmtValue(m.Name)] : [];
  }
}

function collectMaterials(obj, rows, api, depth) {
  if (!obj || typeof obj !== 'object' || depth > 6) return;
  const tn = String(api.GetNameFromTypeCode(obj.type)).toUpperCase();
  const name = (o) => decodeIfcString(o?.Name?.value ?? '');
  switch (tn) {
    case 'IFCMATERIAL':
      rows.push([t('mat.material'), name(obj)]);
      return;
    case 'IFCMATERIALLAYERSETUSAGE':
      collectMaterials(obj.ForLayerSet, rows, api, depth + 1);
      return;
    case 'IFCMATERIALLAYERSET': {
      if (obj.LayerSetName) rows.push([t('mat.layerSet'), fmtValue(obj.LayerSetName)]);
      (obj.MaterialLayers || []).forEach((l, i) => {
        const th = fmtValue(l.LayerThickness);
        rows.push([`${t('mat.layer')} ${i + 1}`, `${name(l.Material) || fmtValue(l.Name) || '?'}${th ? ` (${th})` : ''}`]);
      });
      return;
    }
    case 'IFCMATERIALLIST':
      for (const m of obj.Materials || []) collectMaterials(m, rows, api, depth + 1);
      return;
    case 'IFCMATERIALCONSTITUENTSET':
      for (const c of obj.MaterialConstituents || []) {
        rows.push([fmtValue(c.Name) || t('mat.constituent'), name(c.Material) + (c.Fraction ? ` (${fmtValue(c.Fraction)})` : '')]);
      }
      return;
    case 'IFCMATERIALPROFILESETUSAGE':
      collectMaterials(obj.ForProfileSet, rows, api, depth + 1);
      return;
    case 'IFCMATERIALPROFILESET':
      for (const p of obj.MaterialProfiles || []) {
        rows.push([fmtValue(p.Name) || t('mat.profile'), name(p.Material) + (p.Profile?.ProfileName ? ` – ${fmtValue(p.Profile.ProfileName)}` : '')]);
      }
      return;
    default:
      if (obj.Name) rows.push([prettyRawName(tn), fmtValue(obj.Name)]);
  }
}

/**
 * Minimum-area enclosing rectangle of 2D points (rotating calipers over the convex hull).
 * Returns {length, width} with length >= width.
 */
function minAreaRect(flat) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 3) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const a = Math.hypot(maxX - minX, maxY - minY);
    return { length: a, width: 0 };
  }
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const el = Math.hypot(ex, ey);
    if (el < 1e-12) continue;
    const ux = ex / el, uy = ey / el;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of hull) {
      const u = x * ux + y * uy, v = -x * uy + y * ux;
      if (u < minU) minU = u; if (u > maxU) maxU = u;
      if (v < minV) minV = v; if (v > maxV) maxV = v;
    }
    const a = maxU - minU, b = maxV - minV;
    if (!best || a * b < best.area - 1e-12) best = { area: a * b, length: Math.max(a, b), width: Math.min(a, b) };
  }
  return best || { length: 0, width: 0 };
}

// ---------------------------------------------------------------- instanced picking (#60)
const _sphere = new THREE.Sphere(), _mat = new THREE.Matrix4(), _ray = new THREE.Ray();
// matrices -> each instance's bounding sphere in the pick mesh's own coordinates (x, y, z, r); keyed by
// the array, as an exploded view gets new matrices
const instSpheres = new WeakMap();

function spheresOf(b) {
  const M = b.inst.matrices;
  let S = instSpheres.get(M);
  if (S) return S;
  const s = b.geometry.boundingSphere, n = b.inst.ids.length;
  S = new Float64Array(n * 4);
  for (let k = 0; k < n; k++) {
    _sphere.copy(s).applyMatrix4(_mat.fromArray(M, k * 16));
    S[k * 4] = _sphere.center.x; S[k * 4 + 1] = _sphere.center.y; S[k * 4 + 2] = _sphere.center.z; S[k * 4 + 3] = _sphere.radius;
  }
  instSpheres.set(M, S);
  return S;
}

/**
 * The pick mesh of an instanced bucket hits per instance: a hit's object is a stand-in mesh with
 * that instance's world matrix (userData.instance), so the hit's face and point read as on any mesh.
 * The ray is tested against the instances' spheres in the mesh's own coordinates: 150k sleepers took
 * ~45 ms a pick with a matrix product per instance.
 */
function instancedRaycast(raycaster, intersects) {
  const S = spheresOf(this.userData.bucket);
  _ray.copy(raycaster.ray).applyMatrix4(_mat.copy(this.matrixWorld).invert());
  for (let k = 0; k * 4 < S.length; k++) {
    _sphere.center.set(S[k * 4], S[k * 4 + 1], S[k * 4 + 2]);
    _sphere.radius = S[k * 4 + 3];
    if (_ray.intersectsSphere(_sphere)) acceleratedRaycast.call(proxyOf(this, k), raycaster, intersects);
  }
}

// a new stand-in each time: kept per instance they stayed in memory (box selection over 150k: ~190 MB)
function proxyOf(pick, k) {
  const ud = pick.userData;
  const p = new THREE.Mesh(pick.geometry, PICK_MATERIAL);
  p.matrixAutoUpdate = false;
  p.userData = { model: ud.model, bucket: ud.bucket, pick: true, instance: k };
  p.matrixWorld.fromArray(ud.bucket.inst.matrices, k * 16).premultiply(pick.matrixWorld);
  return p;
}

/** Stand-in meshes for all instances of an instanced pick mesh (box selection). */
function instanceProxies(pick) {
  return Array.from(pick.userData.bucket.inst.ids, (_, k) => proxyOf(pick, k));
}
