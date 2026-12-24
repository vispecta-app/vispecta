// 2D drawings of sections (#63, moved out of main.js): the drawing dialog, its options, the
// annotated points chosen by hand (#48) and the drawing presets (#51).
import { t, fmtNum, decimalSign } from '../i18n.js';
import { heightAt, formatStation, stationAt } from '../alignment.js';
import { computeSection, planeAxes, layout, toSvg, toPdf, toDxf, renderBackground, SCALES } from '../drawing.js';
import { paperOf, tileIds, wireTiles } from './tiles.js';
import { $, $$, download, h, state, toast, viewer, withLoading } from './core.js';
import { outlineLoops, loopArea, planTriangles } from '../outline.js';
import { projects } from '../main.js';
import { AXIS_LABEL, planMarks, secViewer, sectionLetter, stationText } from './sections.js';
import { exportSeries, updateSeriesUi } from './profile.js';
import { today } from '../format.js';
import { WebIFC } from '../webifc.js';
import { stationSets } from './stationsets.js';
import { basicAttrs } from '../compare.js';
import { fillTemplate } from '../dims.js';
import { needsIndex, parseLayerMap, ruleIndex } from '../dxflayers.js';

// ====================================================================== plan outline
/**
 * The footprint of the selected elements (else of everything visible) seen from above, as closed
 * polylines on layer OUTLINE in a DXF, in map coordinates when the models are georeferenced.
 */
export async function exportPlanOutline() {
  const selection = state.selection.size ? state.selection : null;
  let res;
  try {
    res = await withLoading(async (progress) => {
      progress(t('outl.working'), 0.3);
      await new Promise((r) => setTimeout(r, 30));
      const { tris, elements, map } = planTriangles(viewer, selection);
      return { loops: outlineLoops(tris), elements, map };
    });
  } catch (e) { console.error(e); return toast(t('drw.failed', { error: e.message || e })); }
  const { elements, map } = res;
  let { loops } = res;
  if (!loops.length) return toast(t('outl.empty'));
  const area = loops.reduce((s, l) => s + loopArea(l), 0);
  // in the chosen export system (#229)
  const conv = map && viewer.exportConverter().f;
  if (conv) loops = loops.map((l) => l.map(([x, y]) => conv(x, y)));
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const l of loops) for (const [x, y] of l) {
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
  }
  const names = viewer.models.filter((m) => m.visible && (!selection || selection.has(m))).map((m) => m.name.replace(/\.ifc$/i, ''));
  const info = { title: t('outl.title'), subtitle: names.join(', ') };
  const section = { layers: new Map([['OUTLINE', { loops, open: [] }]]), bounds, marks: [] };
  const file = (names[0] || 'model').replace(/[^\w\-æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_') || 'model';
  download(`${file}_outline.dxf`, toDxf(section, info), 'application/dxf');
  toast(t(map ? 'outl.doneMap' : 'outl.done', { loops: loops.length, elements, area: fmtNum(Math.round(area)) }), true);
}

// ====================================================================== drawing
export function planeLabel(p, i) {
  if (p.station) return `${t('st.section')} ${sectionLetter(p)}–${sectionLetter(p)} · ${t('st.label')} ${stationText(p)} (${p.station.al.name})`;
  return p.boxPart ? `${t('planes.boxPart')} ${p.axis.toUpperCase()} ${p.boxPart}` : `${i + 1}. ${t(AXIS_LABEL[p.axis])} (${viewer.getPlanePos(p).toFixed(2)} m)`;
}

/** plane: the one to draw; set: a cross-section set to export as a series (else the one the plane steps through, #264). */
export function openDrawingDialog(plane = null, set = null) {
  const planes = viewer.planes.filter((p) => p.enabled);
  if (!planes.length) return toast(t('drw.noPlane'));
  $('#drw-plane').replaceChildren(...planes.map((p, i) => h('option', { value: String(p.id), text: planeLabel(p, i), selected: plane ? p === plane : i === 0 })));
  fillScaleOptions();
  const m = viewer.models[0];
  const pSel = plane || planes[0];
  $('#drw-name').value = `${m ? m.name.replace(/\.ifc$/i, '') : 'Model'} – ${pSel.station ? `${t('st.section')} ${sectionLetter(pSel)}–${sectionLetter(pSel)} (${stationText(pSel)})` : t(AXIS_LABEL[pSel.axis] || 'planes.face')}`;
  restoreDrawingOptions();
  updateDxfUi();
  updateSeriesUi();
  const series = pSel.station && (set || pSel.stepSet);
  if (series) {
    $('#ser-set').value = String(stationSets.indexOf(series));
    if ($('#ser-set').value) { $('#ser-on').checked = true; $('#ser-range').hidden = true; }
  }
  renderAnnotClasses();
  updateAnnotUi();
  if (!$('#drawing-dialog').open) $('#drawing-dialog').showModal();
}
const DRW_OPTS = 'onlineifc.drawingOptions';
// fields of the label content and number formats (#49), remembered with the other options
const ANN_FMT_IDS = ['ann-row-off', 'ann-row-h', 'ann-row-dist', 'ann-dec', 'ann-off-ref', 'ann-off-zero', 'ann-off-dec', 'ann-off-unit', 'ann-off-pre', 'ann-off-suf', 'ann-off-plus', 'ann-h-ref', 'ann-h-zero', 'ann-h-dec', 'ann-h-unit', 'ann-h-pre', 'ann-h-suf', 'ann-sl-fmt', 'ann-sl-min'];
const ANN_EXCLUDED = 'onlineifc.annot.excluded';

/** Classes of the visible models as check boxes; the ones left out last time stay unticked. */
export function renderAnnotClasses() {
  let excluded = [];
  try { excluded = JSON.parse(localStorage.getItem(ANN_EXCLUDED) || '[]'); } catch { /* ignore */ }
  const counts = new Map();
  for (const m of viewer.models) {
    if (!m.visible) continue;
    // spatial elements with geometry count too (e.g. the terrain of IfcSite); spaces do not
    for (const [cls, ids] of m.classes) if (cls !== 'IfcSpace') counts.set(cls, (counts.get(cls) || 0) + ids.length);
    // annotation curves (e.g. breaklines) have no mesh, but where they cross the section can be annotated
    if (m.annotationLines && !m.classes.has('IfcAnnotation')) counts.set('IfcAnnotation', (counts.get('IfcAnnotation') || 0) + m.api.GetLineIDsWithType(m.modelID, WebIFC.IFCANNOTATION).size());
  }
  $('#ann-classes').replaceChildren(...[...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([cls, n]) =>
    h('label', { class: 'chk', title: cls }, h('input', { type: 'checkbox', value: cls, checked: !excluded.includes(cls) }), ` ${cls} `, h('small', { text: `(${fmtNum(n)})` }))));
}

/** The annotation of break points applies to vertical sections only. */
function updateAnnotUi() {
  const entry = viewer.planes.find((p) => String(p.id) === $('#drw-plane').value);
  const box = $('#drw-annot');
  box.hidden = !entry || planeAxes(entry).horizontal;
  box.classList.toggle('off', !$('#ann-on').checked);
}
$('#drw-plane').addEventListener('change', updateAnnotUi);
// the section window follows the drawing settings (its sheet view and its points, #51)
$('#drawing-dialog').addEventListener('change', (e) => { if (e.target.id !== 'drw-preset-file' && e.target.id !== 'dxl-file' && secViewer?.isOpen) secViewer.update(); });
$('#ann-on').addEventListener('change', updateAnnotUi);

// ------------------------------------------------- annotated points chosen by hand (#48)
/**
 * Points removed and added in the section window, per section: {removed: [[x, y]], added: [[x, y]]}
 * in drawing coordinates (x: offset from the alignment at a station). Cross sections at a station
 * are keyed by alignment and station (so a series at the same station gets them too), other
 * sections by plane and position. Saved in the project.
 */
export const annotEdits = new Map();
export function editKey(entry) {
  if (entry.station) return `st:${entry.station.al.id || entry.station.al.name}@${Math.round(stationAt(entry.station.al, entry.station.s) * 1000)}`;
  return `pl:${entry.plane.normal.toArray().map((v) => v.toFixed(4)).join(',')}@${entry.plane.constant.toFixed(3)}`;
}
/** Removes the annotated point at (x, y), or adds one there (op 'remove' | 'add'). */
export function editAnnotPoint(entry, op, x, y) {
  const k = editKey(entry);
  const e = annotEdits.get(k) || { removed: [], added: [] };
  const near = (q) => Math.abs(q[0] - x) < 0.02 && Math.abs(q[1] - y) < 0.02;
  if (op === 'remove') {
    // a point added by hand simply goes; a computed one is remembered as removed
    if (e.added.some(near)) e.added = e.added.filter((q) => !near(q)); else e.removed.push([x, y]);
  } else {
    e.removed = e.removed.filter((q) => !near(q));
    if (!e.added.some(near)) e.added.push([x, y]);
  }
  if (e.removed.length || e.added.length) annotEdits.set(k, e); else annotEdits.delete(k);
  projects.touch?.();
}
export function resetAnnotPoints(entry) { annotEdits.delete(editKey(entry)); projects.touch?.(); }

// ------------------------------------------------- dimensions and labels added by hand (#336)
/**
 * Per section key (as the points above): [item] (see dims.js), saved in the project. Labels of cross
 * sections are kept per alignment, so every section of a series that cuts the element shows them.
 */
export const drawDims = new Map();
const labelKey = (entry) => (entry.station ? `al:${entry.station.al.id || entry.station.al.name}` : editKey(entry));
const keyOfItem = (entry, it) => (it.kind === 'label' ? labelKey(entry) : editKey(entry));
export function dimsFor(entry) {
  const a = drawDims.get(editKey(entry)) || [], b = labelKey(entry) === editKey(entry) ? [] : drawDims.get(labelKey(entry)) || [];
  return [...a, ...b];
}
export function addDim(entry, it) {
  const k = keyOfItem(entry, it);
  drawDims.set(k, [...(drawDims.get(k) || []), it]);
  projects.touch?.();
}
export function removeDim(entry, it) {
  const k = keyOfItem(entry, it), list = (drawDims.get(k) || []).filter((x) => x !== it);
  if (list.length) drawDims.set(k, list); else drawDims.delete(k);
  projects.touch?.();
}
/** Text of a label: {Name}, {Tag}, {Class} … are attributes, {Pset.Property} properties (once the property index is built). */
export function labelText(m, id, tpl) {
  const data = m._pindex?.data.get(id) || basicAttrs(m, id);
  return fillTemplate(tpl, (key) => data[key.includes('.') ? `pset:${key}` : `attr:${key}`]);
}
/** The dimensions for computeSection, formatted as the annotation of the drawing dialog. */
export const dimOptions = () => ({ items: dimsFor, fmt: annotOptions({ force: true }), text: labelText });

/**
 * The drawing options chosen last time. Also at start, so the section window shows the points and
 * texts as set up before the dialog is opened.
 */
let updateDrwTiles = () => {}; // set by wireTiles below
function restoreDrawingOptions() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(DRW_OPTS) || 'null'); } catch { /* ignore */ }
  for (const [id, v] of Object.entries(saved || {})) {
    const el = $(`#${id}`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.tagName === 'SELECT') { if ([...el.options].some((o) => o.value === v)) el.value = v; } else el.value = v ?? '';
  }
  updateAnnotFormatUi();
  updateDrwTiles();
}

/** The scale choices of the drawing dialog (also at start: the section window's sheet view uses them). */
function fillScaleOptions() {
  const sel = $('#drw-scale'), was = sel.value;
  sel.replaceChildren(h('option', { value: 'fit', text: t('drw.fit') }), ...SCALES.map((sc) => h('option', { value: String(sc), text: `1:${sc}` })));
  if ([...sel.options].some((o) => o.value === was)) sel.value = was;
}

/** The paper options of the drawing dialog, as toSvg / toPdf / toDxf take them. */
export function drawingOpts() {
  const scaleVal = $('#drw-scale').value || 'fit';
  return {
    paper: paperOf('drw'), scale: scaleVal === 'fit' ? 'fit' : +scaleVal, fill: $('#drw-fill').checked,
    mono: $('#drw-colors').value === 'mono', colors: $('#drw-colors').value,
    hatch: $('#drw-hatch').checked, lw: +$('#drw-lw').value || 0.35, // hatching and line weight (#50)
    // line rules from the layer standard (#335); without a loaded standard the class colours
    rules: $('#drw-colors').value === 'rules' && dxfLayerMap ? lineRules(dxfLayerMap) : null,
  };
}

/** The view behind the cut (#335) for computeSection: edges up to the view depth, hidden ones dashed; null when off. */
export function projOptions() {
  const depth = Math.min(200, +$('#drw-depth').value || 0);
  return depth > 0 ? { depth, hidden: $('#drw-hidden').checked } : null;
}

// ------------------------------------------------- drawing presets (#51)
/**
 * A preset holds every setting of the drawing dialog (paper, scale, colours, hatching, line weight,
 * the annotation with its points, label content, number formats and layout), the classes left out
 * of the annotation and the section width (#66). Built-in presets come first; your own are kept in
 * this browser and in the project, and can be exported / imported as a small JSON file.
 */
const PRESET_KEY = 'onlineifc.drawingPresets';
const presetIds = () => ['drw-format', 'drw-paper', ...tileIds('drw'), 'drw-scale', 'drw-colors', 'drw-fill', 'drw-bg', 'drw-hatch', 'drw-lw', 'drw-depth', 'drw-hidden',
  'ann-on', 'ann-mode', 'ann-slopes', 'ann-outline', 'ann-angle', 'ann-mindist', 'ann-band', 'ann-text', 'ann-dims', ...ANN_FMT_IDS, 'drw-dxf-blocks', 'drw-dxf-simplify'];
const BUILTIN_PRESETS = [
  { name: 'preset.rail', builtin: true, values: { 'drw-format': 'pdf', 'drw-paper': 'A3', 'drw-scale': '100', 'drw-colors': 'shown', 'drw-fill': true, 'drw-bg': false, 'drw-hatch': true, 'drw-lw': '0.35',
    'ann-on': true, 'ann-mode': 'band', 'ann-slopes': true, 'ann-outline': 'top', 'ann-angle': '10', 'ann-mindist': '0', 'ann-band': 'under', 'ann-text': '1', 'ann-dims': 'chain',
    'ann-row-off': true, 'ann-row-h': true, 'ann-row-dist': false, 'ann-dec': 'auto', 'ann-off-ref': 'axis', 'ann-off-dec': '3', 'ann-off-unit': 'm', 'ann-off-plus': true,
    'ann-h-ref': 'abs', 'ann-h-dec': '3', 'ann-h-unit': 'm', 'ann-sl-fmt': 'auto', 'ann-sl-min': '0' } },
  { name: 'preset.overview', builtin: true, values: { 'drw-format': 'pdf', 'drw-paper': 'A3', 'drw-scale': 'fit', 'drw-colors': 'shown', 'drw-fill': true, 'drw-bg': true, 'drw-hatch': true, 'drw-lw': '0.35', 'ann-on': false } },
];
export let userPresets = [];
try { userPresets = JSON.parse(localStorage.getItem(PRESET_KEY) || '[]').filter((p) => p?.name && p.values); } catch { userPresets = []; }
const presetName = (p) => (p.builtin ? t(p.name) : p.name);
function savePresets() {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(userPresets)); } catch { /* ignore */ }
  projects.touch?.();
}
export function renderPresetSelect(selected = null) {
  const sel = $('#drw-preset');
  if (!sel) return;
  const cur = selected ?? sel.value;
  sel.replaceChildren(h('option', { value: '', text: t('preset.none') }),
    ...BUILTIN_PRESETS.map((p, i) => h('option', { value: `b${i}`, text: presetName(p) })),
    ...userPresets.map((p, i) => h('option', { value: `u${i}`, text: p.name })));
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  $('#drw-preset-del').disabled = !sel.value.startsWith('u');
  $('#drw-preset-export').disabled = !sel.value;
}
const presetOf = (v) => (v?.startsWith('b') ? BUILTIN_PRESETS[+v.slice(1)] : v?.startsWith('u') ? userPresets[+v.slice(1)] : null);
/** The dialog's settings as a preset. */
function currentPreset(name) {
  const values = {};
  for (const id of presetIds()) { const el = $(`#${id}`); if (el) values[id] = el.type === 'checkbox' ? el.checked : el.value; }
  const excluded = $$('#ann-classes input').filter((b) => !b.checked).map((b) => b.value);
  return { name, values, excluded, sectionWidth: viewer.sectionWidth || null, layerMap: dxfLayerSrc };
}
/** Puts a preset into the dialog (and its section width into the Sections panel). */
function applyPreset(p) {
  if (!p) return;
  // only the dialog's own settings: a preset (also one imported from a file) names the fields
  // it sets, and must not reach any other element on the page
  const allowed = new Set(presetIds());
  for (const [id, v] of Object.entries(p.values || {})) {
    if (!allowed.has(id)) continue;
    const el = document.getElementById(id);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.tagName === 'SELECT') { if ([...el.options].some((o) => o.value === String(v))) el.value = String(v); } else el.value = v ?? '';
  }
  if (p.excluded) for (const b of $$('#ann-classes input')) b.checked = !p.excluded.includes(b.value);
  if ('layerMap' in p) { try { setLayerMap(p.layerMap || null); } catch { setLayerMap(null); } }
  if ('sectionWidth' in p) {
    const num = (x) => (Number.isFinite(+x) && +x > 0 ? +x : 0);
    const w = p.sectionWidth && typeof p.sectionWidth === 'object' && (num(p.sectionWidth.left) || num(p.sectionWidth.right))
      ? { left: num(p.sectionWidth.left), right: num(p.sectionWidth.right) } : null;
    $('#plane-wl').value = w?.left || ''; $('#plane-wr').value = w?.right || '';
    viewer.setSectionWidth(w || null);
    try { localStorage.setItem('onlineifc.secWidth', JSON.stringify(w || null)); } catch { /* ignore */ }
  }
  updateAnnotUi?.();
  updateDxfUi();
  updateAnnotFormatUi();
  updateDrwTiles();
  updateSeriesUi?.();
  saveDrawingOptions();
  if (secViewer?.isOpen) { secViewer.view = null; secViewer.update(); }
}
$('#drw-preset').addEventListener('change', () => { applyPreset(presetOf($('#drw-preset').value)); renderPresetSelect(); });
$('#drw-preset-save').addEventListener('click', () => {
  const cur = presetOf($('#drw-preset').value);
  const name = prompt(t('preset.namePrompt'), cur && !cur.builtin ? cur.name : '')?.trim();
  if (!name) return;
  const p = currentPreset(name);
  const i = userPresets.findIndex((q) => q.name === name);
  if (i >= 0) userPresets[i] = p; else userPresets.push(p);
  savePresets();
  renderPresetSelect(`u${i >= 0 ? i : userPresets.length - 1}`);
  toast(t('preset.saved', { name }));
});
$('#drw-preset-del').addEventListener('click', () => {
  const v = $('#drw-preset').value;
  if (!v.startsWith('u')) return;
  const p = userPresets[+v.slice(1)];
  if (!confirm(t('preset.deleteConfirm', { name: p.name }))) return;
  userPresets.splice(+v.slice(1), 1);
  savePresets();
  renderPresetSelect('');
});
$('#drw-preset-export').addEventListener('click', () => {
  const p = presetOf($('#drw-preset').value);
  if (!p) return;
  const out = { vispectaDrawingPresets: 1, presets: [{ ...p, name: presetName(p), builtin: undefined }] };
  download(`${presetName(p).replace(/[^\w\-æøåÆØÅ ]+/g, '').trim().replace(/\s+/g, '_') || 'preset'}.vispecta-preset.json`, JSON.stringify(out, null, 2), 'application/json');
});
$('#drw-preset-import').addEventListener('click', () => $('#drw-preset-file').click());
$('#drw-preset-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = (Array.isArray(data?.presets) ? data.presets : [])
      .filter((p) => p && typeof p === 'object' && p.name && p.values && typeof p.values === 'object');
    if (!list.length) throw new Error('no presets');
    for (const p of list) {
      let name = String(p.name), n = 2;
      while (userPresets.some((q) => q.name === name)) name = `${p.name} (${n++})`;
      const excluded = Array.isArray(p.excluded) ? p.excluded.filter((x) => typeof x === 'string') : undefined;
      let layerMap = null;
      try { if (p.layerMap) { parseLayerMap(p.layerMap); layerMap = p.layerMap; } } catch { /* not a layer mapping: left out */ }
      userPresets.push({ name, values: p.values, excluded, sectionWidth: p.sectionWidth ?? null, layerMap });
    }
    savePresets();
    renderPresetSelect(`u${userPresets.length - 1}`);
    applyPreset(userPresets[userPresets.length - 1]);
    toast(t('preset.imported', { n: list.length }));
  } catch { toast(t('preset.importFailed')); }
});

// ------------------------------------------------- DXF layer standard (#337)
/**
 * The office's layer mapping (a JSON file, see src/dxflayers.js) as loaded: dxfLayerSrc is the file's object
 * (kept in presets and in this browser), dxfLayerMap the checked mapping. null: one layer per IFC class.
 */
const DXL_KEY = 'vispecta.dxfLayerMap';
let dxfLayerSrc = null, dxfLayerMap = null;
/** Sets the mapping (throws, leaving the old one, when the object is not a layer mapping). */
function setLayerMap(src) {
  const map = src ? parseLayerMap(src) : null;
  dxfLayerSrc = src || null; dxfLayerMap = map;
  try { if (src) localStorage.setItem(DXL_KEY, JSON.stringify(src)); else localStorage.removeItem(DXL_KEY); } catch { /* ignore */ }
  $('#dxl-info').textContent = map ? t('dxl.loaded', { name: map.name || '–', n: map.rules.length }) : t('dxl.none');
  $('#dxl-check').disabled = $('#dxl-clear').disabled = !map;
  $('#dxl-result').hidden = true;
}
/** The layer options of every DXF export: mapping, a block per element, simplification (mm in the field). */
export async function dxfOptions() {
  const o = { blocks: $('#drw-dxf-blocks').checked, simplify: Math.max(0, numIn('#drw-dxf-simplify')) / 1000 };
  if (!dxfLayerMap) return o;
  await indexFor(dxfLayerMap);
  return { ...o, layerMap: dxfLayerMap, dataOf };
}
const dataOf = (ref) => ref.m._pindex?.data.get(ref.id) || basicAttrs(ref.m, ref.id);
let rulesOf = null; // the same object for the same mapping, so the drawings can keep their styles
const lineRules = (map) => (rulesOf?.map === map ? rulesOf : (rulesOf = { map, dataOf }));
export async function indexFor(map) {
  if (!needsIndex(map)) return;
  for (const m of viewer.models) if (m.visible && m.buildPropertyIndex) await m.buildPropertyIndex();
}
// the layer standard is shown for DXF, and for SVG/PDF when its rules style the lines (#335)
function updateDxfUi() {
  const dxf = $('#drw-format').value === 'dxf', rules = $('#drw-colors').value === 'rules';
  $('#drw-dxf').hidden = !dxf && !rules;
  for (const id of ['#drw-dxf-blocks', '#drw-dxf-simplify']) $(id).closest('label').hidden = !dxf;
}
$('#drw-format').addEventListener('change', updateDxfUi);
$('#drw-colors').addEventListener('change', () => {
  updateDxfUi();
  // the section window styles by property rules once the property index is there
  if ($('#drw-colors').value === 'rules' && dxfLayerMap) indexFor(dxfLayerMap).then(() => secViewer?.isOpen && secViewer.update());
});
$('#dxl-load').addEventListener('click', () => $('#dxl-file').click());
$('#dxl-clear').addEventListener('click', () => setLayerMap(null));
$('#dxl-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try { setLayerMap(JSON.parse(await file.text())); toast(t('dxl.loaded', { name: dxfLayerMap.name || file.name, n: dxfLayerMap.rules.length })); } catch (err) { toast(t('dxl.failed', { error: err.message || err })); }
});
// Check: how many elements of the visible models each rule takes (the first rule that matches wins)
$('#dxl-check').addEventListener('click', async () => {
  const map = dxfLayerMap;
  if (!map) return;
  const counts = new Array(map.rules.length).fill(0);
  let none = 0;
  await withLoading(async (progress) => {
    progress(t('sset.reading'), 0.3);
    await indexFor(map);
    for (const m of viewer.models) {
      if (!m.visible || !m.elementIds) continue;
      for (const id of m.elementIds) {
        const i = ruleIndex(map, m.typeName(id) || 'IfcElement', m._pindex?.data.get(id) || basicAttrs(m, id));
        if (i >= 0) counts[i]++; else none++;
      }
    }
  });
  const box = $('#dxl-result');
  box.replaceChildren(...map.rules.map((r, i) => h('li', { text: `${r.key}${r.value === null ? '' : ` = ${r.value}`} → ${r.cut.layer}: ${fmtNum(counts[i])}` })),
    h('li', { class: 'muted', text: t('dxl.unmatched', { n: fmtNum(none) }) }));
  box.hidden = false;
});
try { const s = localStorage.getItem(DXL_KEY); setLayerMap(s ? JSON.parse(s) : null); } catch { setLayerMap(null); }

/** A number from a field (comma or point), 0 when empty. */
const numIn = (sel) => { const v = +String($(sel).value).replace(',', '.'); return Number.isFinite(v) ? v : 0; };
/** Decimals from a field, 0–4. */
const decIn = (sel) => Math.min(4, Math.max(0, Math.round(numIn(sel))));
/** The zero fields only matter for "chosen offset" / "chosen level". */
function updateAnnotFormatUi() {
  $('#ann-off-zero').hidden = $('#ann-off-ref').value !== 'custom';
  $('#ann-h-zero').hidden = $('#ann-h-ref').value !== 'custom';
}
for (const id of ['#ann-off-ref', '#ann-h-ref']) $(id).addEventListener('change', updateAnnotFormatUi);
fillScaleOptions();
restoreDrawingOptions();
updateDrwTiles = wireTiles('drw');
renderPresetSelect();
// the section window shows the same texts: update it when a format changes
$('#ann-format').addEventListener('change', () => { if (secViewer?.isOpen) secViewer.update(); });

/** Options of the annotation as chosen in the drawing dialog (null when off). */
export function annotOptions({ force = false } = {}) {
  if (!force && !$('#ann-on').checked) return null;
  const boxes = $$('#ann-classes input');
  return {
    mode: $('#ann-mode').value,
    slopes: $('#ann-slopes').checked,
    // layout on paper (#50)
    band: $('#ann-band').value,
    textScale: +$('#ann-text').value || 1,
    dims: $('#ann-dims').value,
    classes: boxes.length ? new Set(boxes.filter((b) => b.checked).map((b) => b.value)) : null,
    // which points (#48): outline, smallest bend, smallest distance, and the points edited by hand
    outline: $('#ann-outline').value,
    angle: Math.min(89, Math.max(1, +$('#ann-angle').value || 10)),
    minDist: Math.max(0, +String($('#ann-mindist').value).replace(',', '.') || 0),
    editsFor: (entry) => annotEdits.get(editKey(entry)) || null,
    dec: $('#ann-dec').value !== 'auto' ? $('#ann-dec').value : decimalSign(),
    labels: { offset: t('ann.offset'), height: t('ann.height'), dist: t('ann.dist') },
    // label content and number formats (#49)
    offsetRef: $('#ann-off-ref').value,
    offsetZero: numIn('#ann-off-zero'),
    heightZeroFor: (entry) => {
      const r = $('#ann-h-ref').value;
      if (r === 'custom') return numIn('#ann-h-zero');
      if (r === 'axis' && entry.station) return heightAt(entry.station.al, entry.station.s) ?? 0;
      return 0;
    },
    fmt: {
      rows: { offset: $('#ann-row-off').checked, height: $('#ann-row-h').checked, dist: $('#ann-row-dist').checked },
      off: { dec: decIn('#ann-off-dec'), unit: $('#ann-off-unit').value, prefix: $('#ann-off-pre').value, suffix: $('#ann-off-suf').value, plus: $('#ann-off-plus').checked },
      height: { dec: decIn('#ann-h-dec'), unit: $('#ann-h-unit').value, prefix: $('#ann-h-pre').value, suffix: $('#ann-h-suf').value },
      slope: { fmt: $('#ann-sl-fmt').value, min: numIn('#ann-sl-min') },
    },
  };
}

function saveDrawingOptions() {
  try { localStorage.setItem(ANN_EXCLUDED, JSON.stringify($$('#ann-classes input').filter((b) => !b.checked).map((b) => b.value))); } catch { /* ignore */ }
  const out = {};
  for (const id of ['drw-format', 'drw-paper', ...tileIds('drw'), 'drw-scale', 'drw-colors', 'drw-fill', 'drw-bg', 'ann-on', 'ann-mode', 'ann-slopes', 'ann-outline', 'ann-angle', 'ann-mindist', 'drw-hatch', 'drw-lw', 'drw-depth', 'drw-hidden', 'ann-band', 'ann-text', 'ann-dims', ...ANN_FMT_IDS, 'drw-dxf-blocks', 'drw-dxf-simplify']) {
    const el = $(`#${id}`);
    if (el) out[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  try { localStorage.setItem(DRW_OPTS, JSON.stringify(out)); } catch { /* ignore */ }
}

/** The section of a plane with the annotation, dimensions and view depth of the drawing dialog (also for sheets, #338). */
export function cutFor(entry) {
  if (entry.station) entry.stationLabel = `${t('st.axis')} ${formatStation(stationAt(entry.station.al, entry.station.s))}`;
  const plan = planeAxes(entry).horizontal;
  return computeSection(viewer, entry, { marks: plan ? planMarks : [], annot: plan ? null : annotOptions(), dims: dimOptions(), proj: projOptions() });
}

export async function exportDrawing() {
  const entry = viewer.planes.find((p) => String(p.id) === $('#drw-plane').value);
  if (!entry) return;
  const format = $('#drw-format').value;
  const opts = drawingOpts();
  if (opts.rules) await indexFor(opts.rules.map); // rules on properties need the property index
  $('#drawing-dialog').close();
  saveDrawingOptions();
  if (entry.station && $('#ser-on').checked) {
    const base = $('#drw-name').value.trim() || 'Section';
    const file = base.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_') || 'sections';
    return exportSeries(entry, opts, base.replace(/\s*–\s*(Section|Snit|Schnitt|सेक्शन).*$/, ''), `${file}_series`, $('#drw-bg').checked, format);
  }
  let section;
  try {
    section = await withLoading(async (progress) => { progress(t('drw.cutting'), 0.3); await new Promise((r) => setTimeout(r, 30)); return cutFor(entry); });
  } catch (e) { console.error(e); return toast(t('drw.failed', { error: e.message || e })); }
  if (!section.layers.size) return toast(t('drw.empty'));
  const name = $('#drw-name').value.trim() || 'Section';
  const info = {
    title: name,
    subtitle: `${planeLabel(entry, viewer.planes.indexOf(entry))} · ${viewer.models.filter((m) => m.visible).map((m) => m.name).join(', ')}`,
    date: today(),
  };
  const file = name.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_') || 'section';
  if (format === 'dxf') {
    // the annotation and the hatching sized for the scale the PDF would get (#50)
    download(`${file}.dxf`, toDxf(section, info, { scale: layout(section, opts).scale, hatch: opts.hatch, ...(await dxfOptions()) }), 'application/dxf');
  } else {
    const lay = layout(section, opts);
    if (!lay.fits) toast(t('drw.tooBig', { scale: lay.scale }));
    if ($('#drw-bg').checked) {
      const helpersWere = viewer.showPlaneHelpers;
      const fillWas = viewer.sectionFillOn !== false;
      viewer.setHelpersVisible(false);
      viewer.setSectionFill(false); // no red cut faces in the background image
      // in a plan, the cross sections at stations are marks: they do not cut the background either
      const off = planeAxes(entry).horizontal ? viewer.planes.filter((p) => p.station && p.enabled) : [];
      for (const p of off) viewer.togglePlane(p, false);
      try { opts.background = renderBackground(viewer, section, lay); } catch (e) { console.warn('background', e); }
      for (const p of off) viewer.togglePlane(p, true);
      viewer.setSectionFill(fillWas);
      viewer.setHelpersVisible(helpersWere);
    }
    if (format === 'svg') download(`${file}.svg`, toSvg(section, lay, info, opts), 'image/svg+xml');
    else download(`${file}.pdf`, toPdf(section, lay, info, opts), 'application/pdf');
  }
  let n = 0;
  for (const L of section.layers.values()) n += L.elements;
  toast(t('drw.done', { n: fmtNum(n), layers: section.layers.size }), true);
}

