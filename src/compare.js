// Comparing two versions of a model: elements are matched by GlobalId (or, #327, by Tag, a chosen
// attribute/property or the same geometry, tried in that order) and classified as added, removed,
// changed (properties and/or geometry) or unchanged.
import * as THREE from 'three';
import { t, fmtNum } from './i18n.js';
import { keyLabel } from './filters.js';
import { fmtValue } from './ifc.js';
import { csvRow } from './csv.js';
import { escXml as esc } from './format.js';
import { writeXlsx } from './xlsx.js';

export const CMP_COLORS = { added: 0x2fb344, removed: 0xe03131, changed: 0xf59f00, unchanged: 0xc8ccd2 };
const CMP_DEFAULT = { ...CMP_COLORS };
// colour-blind friendly (Okabe–Ito): blue = added, vermilion = removed, yellow = changed
const CMP_CVD = { added: 0x0072b2, removed: 0xd55e00, changed: 0xf0e442, unchanged: 0xc8ccd2 };
/** Switches the comparison colours for the colour-blind friendly style. */
export function setCompareColors(cvd) { Object.assign(CMP_COLORS, cvd ? CMP_CVD : CMP_DEFAULT); }
const MOVE_TOL = 0.002; // metres
const REL_TOL = 0.002; // relative change of volume/area that counts as changed geometry

/** The ways to match elements, in the order they are tried. */
export const MATCH_KEYS = ['guid', 'tag', 'prop', 'geom'];

/** All elements with geometry and all objects in the spatial tree. */
const objectIds = (model) => new Set([...model.elementIds, ...model.parent.keys()]);

// shortcut: values are rounded to a grid, so a change just across a grid line breaks a geometry match;
// switch to a tolerance search if that shows up in practice.
const grid = (v, step) => Math.round(v / step) || 0;

/** id -> matching key ('' = cannot be matched this way). */
function keyFn(model, by, prop) {
  const line = (id) => model.api.GetLine(model.modelID, id, false);
  if (by === 'guid') return (id) => fmtValue(line(id)?.GlobalId);
  if (by === 'tag') return (id) => fmtValue(line(id)?.Tag);
  if (by === 'prop') return (id) => { const v = (model._pindex.data.get(id) || basicAttrs(model, id))[prop]; return v === undefined ? '' : String(v); };
  return (id) => {
    const q = model.computeQuantities(id);
    // spatial objects (site, facility …) have no geometry: the same class and name instead
    if (!q) { const n = model.nameOf(id); return n ? `${model.typeName(id)}|${n}` : ''; }
    const c = centroidWorld(model, q);
    return [model.typeName(id), grid(c.x, 0.01), grid(c.y, 0.01), grid(c.z, 0.01), grid(q.length, 0.01), grid(q.width, 0.01), grid(q.height, 0.01), grid(q.volume, 0.001)].join('|');
  };
}

/**
 * Pairs the objects of two models, key by key; each key only sees what earlier keys left. A key
 * other than GlobalId only matches when it is unique in both models.
 */
export function matchObjects(oldM, newM, by = ['guid'], prop = '') {
  const left = objectIds(oldM), right = objectIds(newM);
  const pairs = [], count = {};
  for (const k of MATCH_KEYS.filter((x) => by.includes(x))) {
    const index = (m, ids) => {
      const f = keyFn(m, k, prop), map = new Map();
      for (const id of ids) {
        const v = f(id);
        if (v) map.set(v, k !== 'guid' && map.has(v) ? null : id); // GlobalId: the last one wins, as before
      }
      return map;
    };
    const ia = index(oldM, left), ib = index(newM, right);
    count[k] = 0;
    for (const [v, b] of ib) {
      const a = ia.get(v);
      if (a == null || b == null) continue;
      pairs.push({ a, b, by: k });
      left.delete(a); right.delete(b);
      count[k]++;
    }
  }
  return { pairs, added: [...right], removed: [...left], count };
}

function centroidWorld(model, q) {
  model.group.updateMatrixWorld(true);
  return new THREE.Vector3(q.cx, q.cz, -q.cy).applyMatrix4(model.group.matrixWorld);
}

/** Attributes for objects that are not in the property index (no geometry). */
export function basicAttrs(model, id) {
  const line = model.api.GetLine(model.modelID, id, false);
  const o = { 'attr:Class': model.typeName(id) };
  for (const k of ['Name', 'ObjectType', 'Tag', 'Description', 'LongName']) {
    const v = fmtValue(line?.[k]);
    if (v) o[`attr:${k}`] = v;
  }
  return o;
}

const same = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return a === b;
};

/**
 * Compares two models (old -> new). Both property indexes must be built.
 * by: the matching keys (MATCH_KEYS), prop: the index key for 'prop' ('pset:Pset_X.Y', 'attr:Name').
 * Returns {added: [idNew], removed: [idOld], changed: [{a, b, by, diffs, geom}], unchanged: [{a, b, by}],
 * by, prop, matched: {key: count}}.
 */
export async function compareModels(oldM, newM, onProgress = () => {}, { by = ['guid'], prop = '' } = {}) {
  const m = matchObjects(oldM, newM, by, prop);
  const res = { oldM, newM, added: m.added, removed: m.removed, changed: [], unchanged: [], by: Object.keys(m.count), prop, matched: m.count };
  let i = 0;
  const total = m.pairs.length;
  for (const { a: idA, b: idB, by: key } of m.pairs) {
    const oa = oldM._pindex.data.get(idA) || basicAttrs(oldM, idA), ob = newM._pindex.data.get(idB) || basicAttrs(newM, idB);
    const diffs = [];
    for (const k of new Set([...Object.keys(oa), ...Object.keys(ob)])) {
      if (k === 'attr:Model' || k.startsWith('calc:')) continue;
      if (!same(oa[k], ob[k])) diffs.push({ key: k, a: oa[k], b: ob[k] });
    }
    const qa = oldM.computeQuantities(idA), qb = newM.computeQuantities(idB);
    const geom = {};
    if (qa && qb) {
      const rel = (x, y) => Math.abs(x - y) > REL_TOL * Math.max(Math.abs(x), Math.abs(y), 1e-6);
      if (rel(qa.volume, qb.volume)) geom.volume = [qa.volume, qb.volume];
      if (rel(qa.area, qb.area)) geom.area = [qa.area, qb.area];
      const d = centroidWorld(oldM, qa).distanceTo(centroidWorld(newM, qb));
      if (d > MOVE_TOL) geom.moved = d;
    } else if (!!qa !== !!qb) geom.shape = true;
    if (diffs.length || Object.keys(geom).length) res.changed.push({ a: idA, b: idB, by: key, diffs, geom });
    else res.unchanged.push({ a: idA, b: idB, by: key });
    if (++i % 300 === 0) { onProgress(i / total); await new Promise((r) => setTimeout(r, 0)); }
  }
  return res;
}

/** Colours the result in the 3D view. The old model only shows removed elements. */
export function showComparison(res, { showUnchanged = true } = {}) {
  const { oldM, newM } = res;
  const cb = new Map();
  for (const id of res.added) cb.set(id, CMP_COLORS.added);
  for (const c of res.changed) cb.set(c.b, CMP_COLORS.changed);
  const unchanged = res.unchanged.map((u) => u.b);
  if (showUnchanged) for (const id of unchanged) cb.set(id, CMP_COLORS.unchanged); // neutral grey, so only changes stand out
  newM.setElementColors(cb);
  newM.resetElementOpacity();
  if (showUnchanged) newM.setElementOpacity(unchanged, 0.2);
  else newM.hide(unchanged);
  oldM.setVisible(true);
  oldM.isolate(res.removed);
  oldM.setElementColors(new Map(res.removed.map((id) => [id, CMP_COLORS.removed])));
}

export function clearComparison(res) {
  for (const m of [res.oldM, res.newM]) {
    m.resetElementColors();
    m.resetElementOpacity();
    m.showAll();
  }
}

/** Human readable description of a geometry change. */
export function geomText(geom) {
  const f = (v, d = 3) => v.toLocaleString(undefined, { maximumFractionDigits: d });
  const out = [];
  if (geom.volume) out.push([t('q.volume'), `${f(geom.volume[0])} → ${f(geom.volume[1])} m³`]);
  if (geom.area) out.push([t('q.area'), `${f(geom.area[0], 2)} → ${f(geom.area[1], 2)} m²`]);
  if (geom.moved) out.push([t('cmp.moved'), `${f(geom.moved)} m`]);
  if (geom.shape) out.push([t('cmp.geometry'), t('cmp.shapeChanged')]);
  return out;
}

const fv = (v) => (v === undefined ? '—' : typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 6 }) : String(v));

/** Name of a matching key. */
export const matchLabel = (res, k) => (k === 'prop' ? keyLabel(res.prop) : t(`cmp.by.${k}`));

const matchKeys = (res) => res.by.map((k) => `${matchLabel(res, k)} (${fmtNum(res.matched[k])})`).join(' · ');
/** "Matched by: GlobalId (120) · Tag (30)" */
export const matchText = (res) => t('cmp.matchedBy', { keys: matchKeys(res) });

/**
 * All differences, one row per property or geometry change:
 * [status, matched by, GlobalId old, GlobalId new, class, name, what, old, new]. fmt formats old/new values.
 */
export function reportRows(res, fmt = fv) {
  const { oldM, newM } = res;
  const line = (m, id) => m.api.GetLine(m.modelID, id, false);
  const gid = (m, id) => fmtValue(line(m, id)?.GlobalId);
  const info = (m, id) => [m.typeName(id), fmtValue(line(m, id)?.Name)];
  const rows = [[t('cmp.status'), t('cmp.matchCol'), `GlobalId (${t('cmp.old')})`, `GlobalId (${t('cmp.new')})`, t('csv.class'), t('csv.name'), t('cmp.what'), t('cmp.old'), t('cmp.new')]];
  for (const id of res.added) rows.push([t('cmp.added'), '', '', gid(newM, id), ...info(newM, id), '', '', '']);
  for (const id of res.removed) rows.push([t('cmp.removed'), '', gid(oldM, id), '', ...info(oldM, id), '', '', '']);
  for (const c of res.changed) {
    const base = [t('cmp.changed'), matchLabel(res, c.by), gid(oldM, c.a), gid(newM, c.b), ...info(newM, c.b)];
    for (const d of c.diffs) rows.push([...base, keyLabel(d.key), fmt(d.a), fmt(d.b)]);
    for (const [k, v] of geomText(c.geom)) rows.push([...base, k, ...(v.includes('→') ? v.split(' → ') : ['', v])]);
  }
  return rows;
}

/** CSV report (semicolon separated) of all differences. */
export function comparisonCsv(res) {
  const rows = reportRows(res).slice(1).map((r) => [r[0], r[3] || r[2], r[4], r[5], r[6], r[7], r[8]]);
  rows.unshift([t('cmp.status'), 'GlobalId', t('csv.class'), t('csv.name'), t('cmp.what'), t('cmp.old'), t('cmp.new')]);
  return '\uFEFF' + rows.map((r) => csvRow(r)).join('\r\n');
}

/** Summary lines: [label, value]. */
function summaryRows(res) {
  return [
    [t('cmp.oldModel'), res.oldM.name], [t('cmp.newModel'), res.newM.name], [t('cmp.matchCol'), matchKeys(res)],
    ...['added', 'removed', 'changed', 'unchanged'].map((k) => [t(`cmp.${k}`), res[k].length]),
    [t('cmp.date'), new Date().toISOString().slice(0, 16).replace('T', ' ')],
  ];
}

/** Excel workbook: a summary sheet and the changes down to single properties. */
export function comparisonXlsx(res) {
  return writeXlsx([
    { name: t('cmp.sheetSummary'), rows: [[t('cmp.title'), ''], ...summaryRows(res)] },
    { name: t('cmp.sheetChanges'), rows: reportRows(res, (v) => (v === undefined ? '—' : v)) },
  ], { title: t('cmp.title') });
}

/** Self-contained HTML report; snapshot is a data URL of the 3D view (optional). */
export function comparisonHtml(res, { snapshot = '', lang = 'en' } = {}) {
  const hex = (k) => `#${CMP_COLORS[k].toString(16).padStart(6, '0')}`;
  const [head, ...rows] = reportRows(res);
  const status = { [t('cmp.added')]: 'added', [t('cmp.removed')]: 'removed', [t('cmp.changed')]: 'changed' };
  const tr = (cells, tag = 'td') => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<!DOCTYPE html>
<html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${esc(t('cmp.title'))} – ${esc(res.newM.name)}</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:2em;color:#222}table{border-collapse:collapse;margin:1em 0}th,td{border:1px solid #ccc;padding:3px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}img{max-width:100%;border:1px solid #ccc}${Object.keys(CMP_COLORS).map((k) => `.${k} td:first-child{border-left:6px solid ${hex(k)}}`).join('')}</style></head><body>
<h1>${esc(t('cmp.title'))}</h1>
<table>${summaryRows(res).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(typeof v === 'number' ? fmtNum(v) : v)}</td></tr>`).join('')}</table>
${snapshot ? `<img src="${esc(snapshot)}" alt="">` : ''}
<h2>${esc(t('cmp.sheetChanges'))}</h2>
<table>${tr(head, 'th')}${rows.map((r) => tr(r).replace('<tr>', `<tr class="${status[r[0]]}">`)).join('')}</table>
</body></html>`;
}

export function summaryText(res) {
  return t('cmp.summary', {
    added: fmtNum(res.added.length), removed: fmtNum(res.removed.length),
    changed: fmtNum(res.changed.length), unchanged: fmtNum(res.unchanged.length),
  });
}
