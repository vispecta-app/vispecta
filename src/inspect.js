// Entity inspector (#342): an IFC instance as it is in the file – its STEP line, explicit and
// inverse attributes, who references it, the path up to the project – plus model statistics and
// material layer sets. Read-only, and all from the model web-ifc already holds (no second parse).
import { WebIFC } from './webifc.js';
import { decodeIfcString, prettyTypeName } from './ifc.js';

const isRef = (v) => v && typeof v === 'object' && v.type === 5 && typeof v.value === 'number';

/** Readable class name of an instance, '' when there is no such instance. */
export function classOf(model, id) {
  try { const ty = model.api.GetLineType(model.modelID, id); return ty ? prettyTypeName(model.api, ty) : ''; } catch { return ''; }
}

/**
 * One instance: {id, cls, step, attrs: [{name, value, inverse}]}, or null. Values are web-ifc's
 * (a reference is {type: 5, value: id}). Empty inverse attributes are left out.
 */
export function entity(model, id) {
  const { api, modelID: mid } = model;
  const raw = api.GetRawLineData(mid, id);
  if (!raw?.type) return null;
  const explicit = Object.keys(api.GetLine(mid, id, false)).filter((k) => k !== 'expressID' && k !== 'type');
  const full = api.GetLine(mid, id, false, true);
  const attrs = explicit.map((name) => ({ name, value: full[name] ?? null, inverse: false }));
  for (const name of Object.keys(full)) {
    if (name === 'expressID' || name === 'type' || explicit.includes(name)) continue;
    const v = full[name];
    if (v && (!Array.isArray(v) || v.length)) attrs.push({ name, value: v, inverse: true });
  }
  return { id, cls: prettyTypeName(api, raw.type), step: stepLine(api, raw), attrs };
}

/**
 * The instance as a STEP line, written again from web-ifc's raw data (reals keep the file's text).
 * shortcut: web-ifc drops derived attributes (*), so a line that has them comes out shorter; read the file itself if that matters.
 */
export function stepLine(api, raw) {
  const arg = (a) => {
    if (a === null || a === undefined) return '$';
    if (Array.isArray(a)) return `(${a.map(arg).join(',')})`;
    let s;
    if (a.type === 5) s = `#${a.value}`;
    else if (a.type === 3) s = `.${a.value}.`;
    else if (typeof a.value === 'boolean') s = a.value ? '.T.' : '.F.';
    else if (a.type === 4 || a.type === 10 || typeof a.value === 'number') s = String(a.value);
    else s = `'${String(a.value).replace(/'/g, "''")}'`;
    return a.typecode ? `${api.GetNameFromTypeCode(a.typecode).toUpperCase()}(${s})` : s;
  };
  return `#${raw.ID}=${api.GetNameFromTypeCode(raw.type).toUpperCase()}(${raw.arguments.map(arg).join(',')});`;
}

// who references whom: built once per model (and again after an edit), on the first "Find users"
const usersCache = new WeakMap();
function usersIndex(model) {
  const c = usersCache.get(model);
  if (c && c.n === model.changes?.length) return c.idx;
  // shortcut: one pass over every line on the main thread (a few seconds for a very large model), move to a worker if that hurts.
  const { api, modelID: mid } = model;
  const idx = new Map();
  const all = api.GetAllLines(mid);
  for (let i = 0; i < all.size(); i++) {
    const from = all.get(i);
    const add = (a) => {
      if (Array.isArray(a)) { a.forEach(add); return; }
      if (!isRef(a)) return;
      const list = idx.get(a.value);
      if (!list) idx.set(a.value, [from]); else if (list.at(-1) !== from) list.push(from);
    };
    api.GetRawLineData(mid, from).arguments?.forEach(add);
  }
  usersCache.set(model, { n: model.changes?.length, idx });
  return idx;
}

/** Instances that reference id: [{id, cls, attr}] (one row per attribute that holds it). */
export function usersOf(model, id) {
  const { api, modelID: mid } = model;
  const names = new Map(); // type code -> explicit attribute names
  const has = (a) => (Array.isArray(a) ? a.some(has) : isRef(a) && a.value === id);
  const out = [];
  for (const u of usersIndex(model).get(id) || []) {
    const raw = api.GetRawLineData(mid, u);
    if (!names.has(raw.type)) names.set(raw.type, Object.keys(api.GetLine(mid, u, false)).filter((k) => k !== 'expressID' && k !== 'type'));
    const cls = prettyTypeName(api, raw.type);
    raw.arguments.forEach((a, i) => { if (has(a)) out.push({ id: u, cls, attr: names.get(raw.type)[i] || `#${i + 1}` }); });
  }
  return out;
}

/** Search: '#123' or '123' (express id), a GlobalId, or an IFC class name (its subtypes included). */
export function findEntities(model, query) {
  const { api, modelID: mid } = model;
  const q = String(query).trim();
  if (/^#?\d+$/.test(q)) { const id = +q.replace('#', ''); return classOf(model, id) ? [id] : []; }
  const code = WebIFC[q.toUpperCase()];
  if (/^ifc/i.test(q) && typeof code === 'number') {
    try { const v = api.GetLineIDsWithType(mid, code, true); const out = []; for (let i = 0; i < v.size(); i++) out.push(v.get(i)); return out; } catch { return []; }
  }
  if (/^[0-9A-Za-z_$]{22}$/.test(q)) {
    const v = api.GetLineIDsWithType(mid, WebIFC.IFCROOT, true);
    for (let i = 0; i < v.size(); i++) if (api.GetRawLineData(mid, v.get(i)).arguments[0]?.value === q) return [v.get(i)];
  }
  return [];
}

// inverse attribute -> the attribute of the relation that holds the parent
const UP = [['Decomposes', 'RelatingObject'], ['Nests', 'RelatingObject'], ['ContainedInStructure', 'RelatingStructure'],
  ['VoidsElements', 'RelatingBuildingElement'], ['FillsVoids', 'RelatingOpeningElement'], ['ContainedIn', 'RelatingPort'], ['AssignedToFlowElement', 'RelatingFlowElement']];

/** The parent of an instance on its way up to the project, or null. */
function parentOf(model, id) {
  const { api, modelID: mid } = model;
  if (api.GetLineType(mid, id) === WebIFC.IFCPROJECT) return null;
  const line = api.GetLine(mid, id, false, true);
  for (const [inv, key] of UP) {
    const r = [line[inv]].flat()[0];
    if (isRef(r)) { const p = api.GetLine(mid, r.value, false)?.[key]; if (isRef(p)) return p.value; }
  }
  // a relationship: up to the object it is about
  const rel = [line.RelatedObjects, line.RelatedElements].flat().find(isRef);
  if (rel) return rel.value;
  // anything else (geometry, a property, a material …): the first instance that references it
  return usersIndex(model).get(id)?.[0] ?? null;
}

/** Express ids from the top (the project, as far as it can be followed) down to id. */
export function instancePath(model, id) {
  const path = [];
  for (let cur = id; cur != null && !path.includes(cur) && path.length < 64; cur = parentOf(model, cur)) path.unshift(cur);
  return path;
}

/** The path as text: "IfcProject #1 > IfcSite #20 > IfcWall #123". */
export function pathText(model, path) {
  return path.map((id) => `${classOf(model, id)} #${id}`).join(' > ');
}

/** Model statistics: {lines, elements, triangles, classes: [[cls, n]] (most first), times}. */
export function modelStats(model) {
  const { api, modelID: mid } = model;
  const counts = new Map();
  const all = api.GetAllLines(mid);
  for (let i = 0; i < all.size(); i++) { const ty = api.GetLineType(mid, all.get(i)); counts.set(ty, (counts.get(ty) || 0) + 1); }
  let triangles = 0;
  for (const b of model.buckets) triangles += b.inst ? (b.inst.index.length / 3) * b.inst.ids.length : b.index.length / 3; // b.index would expand an instanced bucket
  const classes = [...counts].map(([ty, n]) => [prettyTypeName(api, ty), n]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { lines: all.size(), elements: model.elementIds.size, triangles, classes, times: model.loadTimes || {} };
}

/**
 * The layers of an IfcMaterialLayerSetUsage in web-ifc's nested material data (getMaterialsProperties,
 * recursive): {direction, sense, offset, layers: [{name, material, thickness, offset}]} or null.
 * Each layer's offset is where it starts, measured from the reference line in the usage's sense.
 */
export function layerSetUsage(api, mats) {
  const val = (v) => decodeIfcString(v && typeof v === 'object' ? v.value : v);
  const usage = (mats || []).find((m) => m && String(api.GetNameFromTypeCode(m.type)).toUpperCase() === 'IFCMATERIALLAYERSETUSAGE');
  const set = usage?.ForLayerSet;
  if (!set?.MaterialLayers?.length) return null;
  const sign = val(usage.DirectionSense) === 'NEGATIVE' ? -1 : 1;
  let at = Number(val(usage.OffsetFromReferenceLine)) || 0;
  const layers = set.MaterialLayers.map((l) => {
    const thickness = Number(val(l.LayerThickness)) || 0;
    const row = { name: val(l.Name) || '', material: val(l.Material?.Name) || '', thickness, offset: at };
    at += sign * thickness;
    return row;
  });
  return { direction: val(usage.LayerSetDirection) || '', sense: sign, offset: Number(val(usage.OffsetFromReferenceLine)) || 0, layers };
}
