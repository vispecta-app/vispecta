// Mesh files (#330): OBJ (with MTL and textures) and PLY with faces, read into triangles and written
// as an IFC 4.3 file (one IfcGeographicElement with IfcTriangulatedFaceSets), which Vispecta then
// opens like any model: shown, sectioned, measured and drawn. No UI here, so it can be tested in Node.
//
// Colours: one colour per triangle – the mean of its vertex colours, else its texture at the
// triangle's centre, else the material's Kd – snapped to LEVELS steps per channel; each colour is
// one face set with its own surface style.
// shortcut: a texture is baked to one colour per triangle, upgrade to UV textures in IfcModel if photo detail is needed.

const LEVELS = 8; // steps per colour channel: at most 512 face sets (draw calls)
const GREY = [0.75, 0.75, 0.75];

// ------------------------------------------------------------------ OBJ
/** Materials of an MTL file: name -> {kd: [r, g, b] (0–1) or null, map: texture file name or null}. */
export function parseMtl(text) {
  const out = new Map();
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const sp = line.indexOf(' ');
    const key = sp < 0 ? line : line.slice(0, sp), rest = sp < 0 ? '' : line.slice(sp + 1).trim();
    if (key === 'newmtl') { cur = { kd: null, map: null }; out.set(rest, cur); }
    else if (cur && key === 'Kd') cur.kd = rest.split(/\s+/).slice(0, 3).map(Number);
    else if (cur && key === 'map_Kd') cur.map = rest.split(/\s+/).pop().split(/[\\/]/).pop(); // options before the name; the file name only
  }
  return out;
}

/**
 * An OBJ file as triangles. Polygons are split into fans; negative indices count from the end.
 * Returns {pos, vcol, uv, tris, tuv, tmat, materials, mtllib}: tuv holds a vt index per corner (-1: none),
 * tmat a material name per triangle (index into materials).
 */
export function parseObj(text) {
  const pos = [], vcol = [], uv = [], tris = [], tuv = [], tmat = [];
  const materials = [];
  let mat = -1, hasVcol = false, mtllib = null;
  const matIndex = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const c0 = raw.charCodeAt(0);
    if (c0 !== 118 && c0 !== 102 && c0 !== 117 && c0 !== 109) continue; // v f u(semtl) m(tllib)
    const p = raw.trim().split(/\s+/);
    if (p[0] === 'v') {
      pos.push(+p[1], +p[2], +p[3]);
      if (p.length >= 7) { vcol.push(+p[4], +p[5], +p[6]); hasVcol = true; } else vcol.push(NaN, NaN, NaN);
    } else if (p[0] === 'vt') uv.push(+p[1], +p[2]);
    else if (p[0] === 'f') {
      const nv = pos.length / 3, nt = uv.length / 2;
      const vi = [], ti = [];
      for (let k = 1; k < p.length; k++) {
        const [a, b] = p[k].split('/');
        const i = +a, j = b ? +b : 0;
        vi.push(i < 0 ? nv + i : i - 1);
        ti.push(!j ? -1 : j < 0 ? nt + j : j - 1);
      }
      for (let k = 1; k + 1 < vi.length; k++) {
        tris.push(vi[0], vi[k], vi[k + 1]);
        tuv.push(ti[0], ti[k], ti[k + 1]);
        tmat.push(mat);
      }
    } else if (p[0] === 'usemtl') {
      const name = p.slice(1).join(' ');
      if (!matIndex.has(name)) { matIndex.set(name, materials.length); materials.push(name); }
      mat = matIndex.get(name);
    } else if (p[0] === 'mtllib') mtllib = p.slice(1).join(' ');
  }
  // colours in 0–255 are scaled to 0–1
  if (hasVcol && vcol.some((x) => x > 1)) for (let i = 0; i < vcol.length; i++) vcol[i] /= 255;
  return { pos, vcol: hasVcol ? vcol : null, uv, tris, tuv, tmat, materials, mtllib };
}

// ------------------------------------------------------------------ PLY
const PLY_TYPES = {
  char: ['getInt8', 1], int8: ['getInt8', 1], uchar: ['getUint8', 1], uint8: ['getUint8', 1],
  short: ['getInt16', 2], int16: ['getInt16', 2], ushort: ['getUint16', 2], uint16: ['getUint16', 2],
  int: ['getInt32', 4], int32: ['getInt32', 4], uint: ['getUint32', 4], uint32: ['getUint32', 4],
  float: ['getFloat32', 4], float32: ['getFloat32', 4], double: ['getFloat64', 8], float64: ['getFloat64', 8],
};

/** The header of a PLY file: {format, length (bytes), elements: [{name, count, props: [{name, type, list?: countType}]}]}. */
export function plyHeader(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  const end = head.indexOf('end_header');
  if (!head.startsWith('ply') || end < 0) throw new Error('Not a PLY file');
  let length = end + 10;
  if (head[length] === '\r') length++;
  length++;
  const elements = [];
  let format = '';
  for (const line of head.slice(0, end).split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'format') format = p[1];
    else if (p[0] === 'element') elements.push({ name: p[1], count: +p[2], props: [] });
    else if (p[0] === 'property' && elements.length) {
      const props = elements[elements.length - 1].props;
      if (p[1] === 'list') props.push({ name: p[4], type: p[3], list: p[2] }); else props.push({ name: p[2], type: p[1] });
    }
  }
  return { format, length, elements };
}

/** Does a PLY file have faces (a mesh) or only vertices (a point cloud)? */
export function plyHasFaces(bytes) {
  try { return plyHeader(bytes).elements.some((e) => e.name === 'face' && e.count > 0); } catch { return false; }
}

/** A PLY mesh (ASCII or binary) as triangles: {pos, vcol, tris} like parseObj, without textures. */
export function parsePly(buffer) {
  const bytes = new Uint8Array(buffer);
  const h = plyHeader(bytes);
  const vEl = h.elements.find((e) => e.name === 'vertex');
  if (!vEl) throw new Error('PLY without vertices');
  const names = vEl.props.map((q) => q.name);
  const ix = names.indexOf('x'), iy = names.indexOf('y'), iz = names.indexOf('z');
  if (ix < 0 || iy < 0 || iz < 0) throw new Error('PLY without x/y/z');
  const ic = ['red', 'green', 'blue'].map((n) => names.indexOf(n));
  const hasCol = ic.every((i) => i >= 0);
  const colScale = hasCol && /float|double/.test(vEl.props[ic[0]].type) ? 1 : 1 / 255;
  const pos = [], vcol = hasCol ? [] : null, tris = [];
  const onRow = (el, row) => {
    if (el === vEl) {
      pos.push(row[ix], row[iy], row[iz]);
      if (hasCol) vcol.push(row[ic[0]] * colScale, row[ic[1]] * colScale, row[ic[2]] * colScale);
    } else if (el.name === 'face') {
      const f = row.find(Array.isArray);
      if (f) for (let k = 1; k + 1 < f.length; k++) tris.push(f[0], f[k], f[k + 1]);
    }
  };
  if (h.format === 'ascii') {
    const tok = new TextDecoder('latin1').decode(bytes.subarray(h.length)).split(/\s+/).filter(Boolean);
    let t = 0;
    for (const el of h.elements) {
      for (let r = 0; r < el.count; r++) {
        const row = el.props.map((q) => {
          if (!q.list) return +tok[t++];
          const n = +tok[t++], a = new Array(n);
          for (let k = 0; k < n; k++) a[k] = +tok[t++];
          return a;
        });
        onRow(el, row);
      }
    }
  } else {
    const little = h.format === 'binary_little_endian';
    if (!little && h.format !== 'binary_big_endian') throw new Error(`PLY format "${h.format}" is not supported`);
    const v = new DataView(buffer);
    let o = h.length;
    const read = (type) => { const [fn, size] = PLY_TYPES[type] || PLY_TYPES.float; const x = v[fn](o, little); o += size; return x; };
    for (const el of h.elements) {
      for (let r = 0; r < el.count; r++) {
        const row = el.props.map((q) => {
          if (!q.list) return read(q.type);
          const n = read(q.list), a = new Array(n);
          for (let k = 0; k < n; k++) a[k] = read(q.type);
          return a;
        });
        onRow(el, row);
      }
    }
  }
  return { pos, vcol, uv: [], tris, tuv: null, tmat: null, materials: [] };
}

// ------------------------------------------------------------------ colours and IFC
/**
 * The colour of every triangle. mtl: Map from parseMtl or null; textures: Map file name (lower case)
 * -> {width, height, data (RGBA bytes)}. Returns a Uint8Array of colour keys and the palette.
 */
export function faceColours(mesh, mtl = null, textures = new Map()) {
  const { vcol, uv, tris, tuv, tmat, materials } = mesh;
  const nt = tris.length / 3;
  const keys = new Uint16Array(nt);
  const q = (x) => Math.max(0, Math.min(LEVELS - 1, Math.round((Number.isFinite(x) ? x : 0.75) * (LEVELS - 1))));
  const mats = materials.map((name) => {
    const m = mtl?.get(name);
    return { kd: m?.kd || null, tex: m?.map ? textures.get(m.map.toLowerCase()) || null : null };
  });
  const c = [0, 0, 0];
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, d = tris[t * 3 + 2] * 3;
    const m = tmat && tmat[t] >= 0 ? mats[tmat[t]] : null;
    if (vcol && Number.isFinite(vcol[a])) for (let k = 0; k < 3; k++) c[k] = (vcol[a + k] + vcol[b + k] + vcol[d + k]) / 3;
    else if (m?.tex && tuv && tuv[t * 3] >= 0) {
      let u = 0, w = 0;
      for (let k = 0; k < 3; k++) { const j = tuv[t * 3 + k] * 2; u += uv[j]; w += uv[j + 1]; }
      const tx = m.tex, fu = u / 3 - Math.floor(u / 3), fv = w / 3 - Math.floor(w / 3);
      const px = Math.min(tx.width - 1, Math.floor(fu * tx.width)), py = Math.min(tx.height - 1, Math.floor((1 - fv) * tx.height)); // v runs up
      const o = (py * tx.width + px) * 4;
      for (let k = 0; k < 3; k++) c[k] = tx.data[o + k] / 255;
    } else { const kd = m?.kd || GREY; for (let k = 0; k < 3; k++) c[k] = kd[k]; }
    keys[t] = (q(c[0]) * LEVELS + q(c[1])) * LEVELS + q(c[2]);
  }
  return keys;
}

function guid() {
  const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  let s = C[Math.floor(Math.random() * 4)];
  for (let i = 0; i < 21; i++) s += C[Math.floor(Math.random() * 64)];
  return s;
}
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;
const num = (x) => {
  if (!Number.isFinite(x)) return '0.';
  const s = String(Math.round(x * 1e4) / 1e4);
  return s.includes('.') || s.includes('e') ? s : `${s}.`;
};
const real = (x) => { const s = String(+x).replace(/^(-?\d+)(?=e)/, '$1.').replace('e', 'E'); return /[.E]/.test(s) ? s : `${s}.`; };

/**
 * The mesh as an IFC 4.3 file. toIfc: column-major 4×4 (file coordinates -> IFC) or null; georef:
 * {map} written as the file's IfcMapConversion, or null. Returns {ifc, points, triangles}.
 */
export function meshIfc(mesh, keys, { name, toIfc = null, georef = null, format = 'Mesh' }) {
  const P = mesh.pos, T = mesh.tris, nv = P.length / 3;
  const X = new Float64Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], m = toIfc;
    X[i * 3] = m ? m[0] * x + m[4] * y + m[8] * z + m[12] : x;
    X[i * 3 + 1] = m ? m[1] * x + m[5] * y + m[9] * z + m[13] : y;
    X[i * 3 + 2] = m ? m[2] * x + m[6] * y + m[10] * z + m[14] : z;
  }
  // the element at its first point, rounded: the numbers in the file stay small
  const ox = Math.round(X[0] || 0), oy = Math.round(X[1] || 0), oz = Math.round(X[2] || 0);
  const groups = new Map();
  let nt = 0;
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2];
    if (a === b || b === c || a === c || !(a < nv && b < nv && c < nv && a >= 0 && b >= 0 && c >= 0)) continue; // degenerate or broken
    let g = groups.get(keys[t]);
    if (!g) groups.set(keys[t], (g = []));
    g.push(a, b, c);
    nt++;
  }
  if (!nt) throw new Error('The file has no triangles');
  const L = [];
  let id = 0;
  const e = (s) => { L.push(`#${++id}=${s};`); return `#${id}`; };
  const units = e(`IFCUNITASSIGNMENT((${e('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')},${e('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')}))`);
  const wcs = e(`IFCAXIS2PLACEMENT3D(${e('IFCCARTESIANPOINT((0.,0.,0.))')},$,$)`);
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},$)`);
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const project = e(`IFCPROJECT(${str(guid())},$,${str(name)},${str(`${format} mesh opened with Vispecta`)},$,$,$,(${ctx}),${units})`);
  const m = georef?.map;
  if (m) {
    const crs = e(`IFCPROJECTEDCRS(${str(m.crs || 'Map')},$,$,$,$,$,$)`);
    e(`IFCMAPCONVERSION(${ctx},${crs},${num(m.eastings * m.mapScale)},${num(m.northings * m.mapScale)},${num(m.height * m.mapScale)},${real(m.a)},${real(m.b)},${real(m.scale * m.mapScale)},$,$)`);
  }
  const sitePl = e(`IFCLOCALPLACEMENT($,${wcs})`);
  const site = e(`IFCSITE(${str(guid())},$,${str('Site')},$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  e(`IFCRELAGGREGATES(${str(guid())},$,$,$,${project},(${site}))`);
  const elPl = e(`IFCLOCALPLACEMENT(${sitePl},${e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((${num(ox)},${num(oy)},${num(oz)}))`)},$,$)`)})`);
  const items = [];
  const used = new Int32Array(nv);
  for (const [key, g] of groups) {
    used.fill(-1);
    const coords = [], idx = [];
    for (let i = 0; i < g.length; i++) {
      const v = g[i];
      if (used[v] < 0) { used[v] = coords.length; coords.push(`(${num(X[v * 3] - ox)},${num(X[v * 3 + 1] - oy)},${num(X[v * 3 + 2] - oz)})`); }
    }
    for (let i = 0; i < g.length; i += 3) idx.push(`(${used[g[i]] + 1},${used[g[i + 1]] + 1},${used[g[i + 2]] + 1})`);
    const fs = e(`IFCTRIANGULATEDFACESET(${e(`IFCCARTESIANPOINTLIST3D((${coords.join(',')}),$)`)},$,$,(${idx.join(',')}),$)`);
    const r = Math.floor(key / LEVELS / LEVELS), gg = Math.floor(key / LEVELS) % LEVELS, b = key % LEVELS;
    const colour = e(`IFCCOLOURRGB($,${[r, gg, b].map((x) => (x / (LEVELS - 1)).toFixed(3)).join(',')})`);
    e(`IFCSTYLEDITEM(${fs},(${e(`IFCSURFACESTYLE($,.BOTH.,(${e(`IFCSURFACESTYLESHADING(${colour},0.)`)}))`)}),$)`);
    items.push(fs);
  }
  const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${e(`IFCSHAPEREPRESENTATION(${body},'Body','Tessellation',(${items.join(',')}))`)}))`);
  // USERDEFINED, not TERRAIN: the mesh keeps its own colours (a terrain is shown green)
  const el = e(`IFCGEOGRAPHICELEMENT(${str(guid())},$,${str(name)},$,${str('Mesh')},${elPl},${shape},$,.USERDEFINED.)`);
  e(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(guid())},$,$,$,(${el}),${site})`);
  const pv = [['Source', `IFCLABEL(${str(format)})`], ['Vertices', `IFCINTEGER(${nv})`], ['Triangles', `IFCINTEGER(${nt})`]]
    .map(([k, v]) => e(`IFCPROPERTYSINGLEVALUE(${str(k)},$,${v},$)`));
  e(`IFCRELDEFINESBYPROPERTIES(${str(guid())},$,$,$,(${el}),${e(`IFCPROPERTYSET(${str(guid())},$,'Vispecta_Mesh',$,(${pv.join(',')}))`)})`);
  const now = new Date().toISOString().slice(0, 19);
  const ifc = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [Reference]'),'2;1');
FILE_NAME(${str(`${name}.ifc`)},'${now}',(''),(''),'Vispecta','Vispecta','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
${L.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
  return { ifc, points: nv, triangles: nt };
}
