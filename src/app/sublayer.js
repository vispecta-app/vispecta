// Soil layer from an offset (#375): a layer under a reference surface (a terrain, the top or bottom
// of a model, or the alignment's vertical profile), an offset that is constant or varies by station,
// within a corridor along an alignment. Opened as its own model (an IfcGeotechnicalStratum made by
// Vispecta, like a terrain), so it is shown in 3D, cut in sections and the profile and kept in the
// project; the loaded IFC files are not changed. Its volume per station range comes from cut and fill.
import { t, fmtNum, decimalSign } from '../i18n.js';
import { formatStation, heightAt, parseStation, sAtStation, stationAt } from '../alignment.js';
import { SurfaceIndex, cutFill } from '../volumes.js';
import { layerMesh, offsetAt, parseOffsets } from '../sublayer.js';
import { csvField } from '../csv.js';
import { $, ICONS, download, h, markInvalid, state, toast, viewer } from './core.js';
import { allAlignments, alnLabel } from './sections.js';
import { modelTitle } from './browser.js';
import { openIfcFiles, runTerrainWorker, terrainGeoref, terrainLandXml, terrainTriangles } from './terrain.js';
import { projects } from '../main.js';
import { afterModelsChanged } from './files.js';

let current = null; // the layer model the dialog edits, null for a new one
let busy = null;

const num = (v, d) => { const n = +String(v).replace(',', '.'); return String(v).trim() && Number.isFinite(n) ? n : d; };
const refModel = (ref) => viewer.models.find((m) => m.name === ref?.model);

/** The layer's reference height as refZ(x, y, s), or null when its model or alignment is gone. */
function reference(def, al) {
  if (def.ref.kind === 'profile') return (x, y, s) => heightAt(al, s) ?? NaN;
  const m = refModel(def.ref);
  if (!m) return null;
  const idx = new SurfaceIndex(terrainTriangles(m), 4, def.ref.kind === 'bottom');
  return (x, y) => idx.zAt(x, y);
}

/** Everything the layer needs from its definition, or { bad: field id, text } when a value is wrong. */
function resolve(def) {
  const al = allAlignments().find((a) => a.name === def.al);
  if (!al) return { bad: '#sl-path', text: t('aln.none') };
  const rows = parseOffsets(def.offsets, parseStation);
  if (rows.bad !== undefined) return { bad: '#sl-offset', text: t('sl.badOffset', { v: rows.bad }) };
  const sRows = rows.map((r) => ({ s: rows.length > 1 ? sAtStation(al, r.st) : 0, off: r.off })).sort((a, b) => a.s - b.s);
  const from = parseStation(def.from), to = parseStation(def.to);
  if (from === null) return { bad: '#sl-from', text: t('st.bad', { v: def.from }) };
  if (to === null) return { bad: '#sl-to', text: t('st.bad', { v: def.to }) };
  const a = sAtStation(al, from), b = sAtStation(al, to);
  const s0 = Math.max(0, Math.min(a, b)), s1 = Math.min(al.length, Math.max(a, b));
  if (!(s1 > s0)) return { bad: '#sl-to', text: t('vol.empty') };
  const refZ = reference(def, al);
  if (!refZ) return { bad: '#sl-ref', text: t('sl.noRef') };
  const grid = Math.max(0.1, def.grid);
  return { al, s0, s1, left: Math.max(0, def.left), right: Math.max(0, def.right), grid, bin: Math.max(1, def.bin), refZ, off: (s) => offsetAt(sRows, s) };
}

/** The volume per station range (the layer is cut or fill against its reference, whichever side it lies). */
function volumes(r) {
  const v = cutFill({ al: r.al, s0: r.s0, s1: r.s1, left: r.left, right: r.right, ds: r.grid, dOff: r.grid, bin: r.bin, keepSamples: false,
    existing: { zAt: r.refZ }, design: { zAt: (x, y, s) => r.refZ(x, y, s) - r.off(s) } });
  return { al: r.al, area: v.area, volume: v.cut + v.fill, bins: v.bins.map((b) => ({ from: b.from, to: b.to, area: b.area, volume: b.cut + b.fill })) };
}

/** Builds (or rebuilds) the layer of def, replacing the model old. Returns the new model. */
export async function buildLayer(def, old = null) {
  const r = resolve(def);
  if (r.bad) { markInvalid($(r.bad)); toast(r.text); return null; }
  const mesh = layerMesh(r);
  if (!mesh.tris.length) { toast(t('sl.empty')); return null; }
  const source = `${def.offsets.trim().split('\n').length > 1 ? t('sl.varying') : `${fmtNum(num(def.offsets, 0))} m`} · ${refText(def.ref)}`;
  const res = await runTerrainWorker({ layer: { ...mesh, name: def.name, georef: terrainGeoref(), source, grid: r.grid } }, t('sl.running'));
  const before = new Set(viewer.models);
  await openIfcFiles([new File([res.ifc], `${def.name}.ifc`, { type: 'application/x-step' })], null, { fit: false });
  const m = viewer.models.find((x) => !before.has(x));
  if (!m) return null;
  if (old) removeModel(old);
  m.layerDef = def;
  m.layerVol = volumes(r);
  m.layerSurface = mesh.surface;
  afterModelsChanged();
  projects.touch?.();
  return m;
}

function removeModel(m) {
  state.selection.delete(m);
  if (state.active?.model === m) state.active = null;
  viewer.removeModel(m);
}

function refText(ref) {
  if (ref.kind === 'profile') return t('sl.refProfile');
  const m = refModel(ref);
  return t(ref.kind === 'bottom' ? 'sl.refBottom' : 'sl.refTop', { name: m ? modelTitle(m) : ref.model });
}

function defaultDef() {
  const list = allAlignments(), al = list.find((a) => !a.hidden) || list[0];
  const terrain = viewer.models.find((m) => m.terrain) || viewer.models.find((m) => m.elementIds.size && !m.layerDef);
  let name = t('sl.nameDefault'), i = 1;
  while (viewer.models.some((m) => m.name === `${name}.ifc`)) name = `${t('sl.nameDefault')} ${++i}`;
  return { name, al: al?.name || '', ref: terrain ? { kind: 'top', model: terrain.name } : { kind: 'profile' }, offsets: String(0.3).replace('.', decimalSign()),
    from: al ? formatStation(stationAt(al, 0)) : '', to: al ? formatStation(stationAt(al, al.length)) : '', left: 10, right: 10, grid: 1, bin: 100 };
}

/** The dialog for a new layer (m null) or for the layer model m. Not modal: the 3D view stays usable. */
export function openSubLayer(m = null) {
  if (!allAlignments().length) return toast(t('aln.none'));
  if (m && !m.layerDef) m = null;
  current = m;
  let dlg = $('#sublayer');
  if (!dlg) {
    dlg = h('dialog', { id: 'sublayer', class: 'geo', 'aria-labelledby': 'sl-title' });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') dlg.close(); });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.show();
  }
  const def = current?.layerDef || defaultDef();
  if (current && !current.layerVol) { // after a reload
    const r = resolve(def);
    if (!r.bad) { current.layerVol = volumes(r); current.layerSurface = layerMesh(r).surface; }
  }
  render(dlg, def);
}

function render(dlg, def) {
  const field = (label, input, title) => h('label', { class: 'field', title: title || '' }, h('span', { text: label }), input);
  const input = (id, value) => h('input', { id, class: 'sm', value: String(value) });
  const list = allAlignments();
  const refs = [h('option', { value: 'profile', text: t('sl.refProfile') })];
  for (const m of viewer.models) {
    if (m === current || !m.elementIds.size) continue;
    refs.push(h('option', { value: `top:${m.uid}`, text: refText({ kind: 'top', model: m.name }) }));
    if (!m.terrain) refs.push(h('option', { value: `bottom:${m.uid}`, text: refText({ kind: 'bottom', model: m.name }) }));
  }
  const refVal = def.ref.kind === 'profile' ? 'profile' : `${def.ref.kind}:${refModel(def.ref)?.uid}`;
  for (const o of refs) o.selected = o.value === refVal;
  const form = h('div', { class: 'qto-controls sl-form' },
    field(t('sl.name'), input('sl-name', def.name)),
    field(t('prof.path'), h('select', { id: 'sl-path', class: 'sm' }, list.map((a) => h('option', { value: a.name, text: alnLabel(a), selected: a.name === def.al })))),
    field(t('sl.ref'), h('select', { id: 'sl-ref', class: 'sm' }, refs)),
    field(t('sl.offset'), h('textarea', { id: 'sl-offset', rows: '2', class: 'sm', value: def.offsets }), t('sl.offsetTitle')),
    field(t('prof.from'), input('sl-from', def.from)), field(t('prof.to'), input('sl-to', def.to)),
    field(t('vol.left'), input('sl-left', fmtNum(def.left))), field(t('vol.right'), input('sl-right', fmtNum(def.right))),
    field(t('vol.grid'), input('sl-grid', fmtNum(def.grid)), t('vol.gridTitle')), field(t('vol.bin'), input('sl-bin', fmtNum(def.bin))));
  const read = () => {
    const [kind, uid] = $('#sl-ref').value.split(':');
    const model = viewer.models.find((m) => String(m.uid) === uid)?.name;
    return { name: $('#sl-name').value.trim() || t('sl.nameDefault'), al: $('#sl-path').value, ref: kind === 'profile' ? { kind } : { kind, model },
      offsets: $('#sl-offset').value, from: $('#sl-from').value, to: $('#sl-to').value,
      left: num($('#sl-left').value, 10), right: num($('#sl-right').value, 10), grid: num($('#sl-grid').value, 1), bin: num($('#sl-bin').value, 100) };
  };
  const build = async () => {
    if (busy) { busy.again = true; return; }
    busy = {};
    try {
      const m = await buildLayer(read(), current);
      if (m) { current = m; if (dlg.open) render(dlg, m.layerDef); }
    } catch (e) { console.error(e); toast(t('sl.failed', { error: e.message || e })); }
    const again = busy.again;
    busy = null;
    if (again) build();
  };
  // once the layer is there, it follows every change of the offset or the limits
  form.addEventListener('change', () => { if (current) build(); });
  const v = current?.layerVol;
  const m3 = (x) => fmtNum(Math.round(x));
  const results = v ? [
    h('p', { id: 'sl-total', class: 'sl-total', 'data-volume': String(v.volume), 'data-area': String(v.area), text: t('sl.total', { v: m3(v.volume), a: m3(v.area) }) }),
    h('div', { class: 'qto-wrap' }, h('table', { class: 'qto-table', id: 'sl-table' },
      h('thead', {}, h('tr', {}, ...[t('vol.colFrom'), t('vol.colTo'), `${t('vol.tArea')} (m²)`, `${t('q.volume')} (m³)`].map((x, i) => h('th', { class: i > 1 ? 'num' : '', text: x })))),
      h('tbody', {}, v.bins.map((b) => h('tr', {}, h('td', { text: formatStation(stationAt(v.al, b.from)) }), h('td', { text: formatStation(stationAt(v.al, b.to)) }),
        h('td', { class: 'num', text: m3(b.area) }), h('td', { class: 'num', text: m3(b.volume) })))),
      h('tfoot', {}, h('tr', {}, h('td', { text: t('vol.total') }), h('td', { text: '' }), h('td', { class: 'num', text: m3(v.area) }), h('td', { class: 'num', text: m3(v.volume) })))))]
    : [h('p', { class: 'muted small', text: t('sl.hint') })];
  dlg.replaceChildren(
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'sl-title', text: t('sl.title') }),
    h('p', { class: 'muted small', text: t('sl.intro') }),
    form, ...results,
    h('div', { class: 'dialog-btns' },
      h('button', { class: 'btn', id: 'sl-csv', text: 'CSV', disabled: !v, onclick: () => layerCsv(current) }),
      h('button', { class: 'btn', id: 'sl-landxml', text: t('ter.lxExport'), title: t('sl.lxTitle'), disabled: !current?.layerSurface, onclick: () => terrainLandXml(current, current.layerSurface) }),
      h('button', { class: 'btn primary', id: 'sl-build', text: current ? t('sl.update') : t('sl.build'), onclick: build })));
}

function layerCsv(m) {
  const v = m?.layerVol;
  if (!v) return;
  const q = (x) => (typeof x === 'number' ? x.toFixed(3).replace('.', decimalSign()) : csvField(x));
  const rows = [['station_from', 'station_to', 'area_m2', 'volume_m3'], ...v.bins.map((b) => [formatStation(stationAt(v.al, b.from)), formatStation(stationAt(v.al, b.to)), b.area, b.volume]),
    ['total', '', v.area, v.volume]];
  download(`${m.name.replace(/\.ifc$/i, '')}-volumes.csv`, rows.map((r) => r.map(q).join(';')).join('\n'), 'text/csv');
}
