// Plan production (#373): the dialog, the sheet frames in 3D and the PDF / DXF export of plan sheets along an alignment.
import * as THREE from 'three';
import { t } from '../i18n.js';
import { formatStation, heightAt, parseStation, sAtStation, stationAt } from '../alignment.js';
import { layout, toDxf, toPdfPages } from '../drawing.js';
import { planTriangles } from '../outline.js';
import { adjustSheet, planSheets, sectionInPlan, sheetCorners, sheetSection } from '../plansheets.js';
import { $, download, h, markInvalid, toast, viewer, withLoading } from './core.js';
import { allAlignments, alnLabel } from './sections.js';
import { dxfOptions } from './drawing.js';
import { OVERLAY_ORDER } from '../cutlines.js';
import { today } from '../format.js';
import { zipSync, strToU8 } from 'fflate';

const KEY = 'vispecta.planSheet';
const IDS = { paper: '#psh-paper', scale: '#psh-scale', overlap: '#psh-overlap', project: '#psh-tb-project', number: '#psh-tb-number', rev: '#psh-tb-rev', drawn: '#psh-tb-drawn' };
try {
  const o = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (o) for (const [k, id] of Object.entries(IDS)) if (o[k] != null) $(id).value = String(o[k]);
} catch { /* ignore */ }

let adjust = []; // per sheet {du, dv, rot}: nudged and turned by hand, kept while the sheets are laid out again
let frames = null; // the frames in 3D
let lastPath = null; // the alignment the range and the adjustments belong to

const path = () => allAlignments()[+$('#psh-path').value] || null;
// plan coordinates: the map's when the models are georeferenced (as planTriangles), else IFC x / y
const planMatrices = () => { const toIfc = viewer.mapToIfcMatrix(); return { toIfc, fromIfc: toIfc ? toIfc.clone().invert() : null }; };
const toPlanOf = (fromIfc) => (x, y) => { if (!fromIfc) return [x, y]; const v = new THREE.Vector3(x, y, 0).applyMatrix4(fromIfc); return [v.x, v.y]; };

export function openPlanSheets() {
  const list = allAlignments();
  const sel = $('#psh-path'), keep = list.includes(lastPath);
  sel.replaceChildren(...list.map((a, i) => h('option', { value: String(i), text: alnLabel(a) })));
  if (!list.length) sel.append(h('option', { value: '', text: t('prof.noPath') }));
  sel.value = String(keep ? list.indexOf(lastPath) : 0);
  if (keep) renderList(); else pathChanged();
  $('#plansheet-dialog').open || $('#plansheet-dialog').showModal();
}

function pathChanged() {
  const al = path();
  adjust = [];
  lastPath = al;
  if (al) { $('#psh-from').value = formatStation(stationAt(al, 0)); $('#psh-to').value = formatStation(stationAt(al, al.length)); }
  renderList();
}
$('#psh-path').addEventListener('change', pathChanged);
for (const [k, id] of Object.entries(IDS)) {
  $(id).addEventListener('change', () => {
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.keys(IDS).map((x) => [x, $(IDS[x]).value])))); } catch { /* ignore */ }
    if (k === 'paper' || k === 'scale' || k === 'overlap') renderList();
  });
}
for (const id of ['#psh-from', '#psh-to']) $(id).addEventListener('change', () => renderList());

/** The alignment, range and sheets of the dialog (adjusted by hand), or null with a message. */
function sheetsNow(quiet = false) {
  const al = path();
  if (!al) { if (!quiet) toast(t('prof.noPath')); return null; }
  const from = parseStation($('#psh-from').value), to = parseStation($('#psh-to').value);
  if (from === null || to === null) {
    if (quiet) return null;
    for (const [v, id] of [[from, '#psh-from'], [to, '#psh-to']]) if (v === null) markInvalid($(id));
    toast(t('st.bad', { v: from === null ? $('#psh-from').value : $('#psh-to').value }));
    return null;
  }
  const a = sAtStation(al, from), b = sAtStation(al, to);
  const s0 = Math.max(0, Math.min(a, b)), s1 = Math.min(al.length, Math.max(a, b));
  const scale = +$('#psh-scale').value || 1000, paper = $('#psh-paper').value;
  const { toIfc, fromIfc } = planMatrices(), toPlan = toPlanOf(fromIfc);
  const sheets = planSheets(al, s0, s1, { paper, scale, overlap: Math.abs(+$('#psh-overlap').value) || 0, toPlan }).map((sh, i) => adjustSheet(sh, adjust[i]));
  return { al, sheets, scale, paper, toPlan, toIfc, map: !!fromIfc };
}

/** The list of sheets with their nudge and turn fields, and the frames in 3D when they are shown. */
function renderList() {
  const r = sheetsNow(true), box = $('#psh-list');
  if (!r) { box.replaceChildren(); drawFrames(null); return; }
  const num = (i, k, label) => h('input', { type: 'number', step: 'any', value: String(adjust[i]?.[k] || 0), 'aria-label': `${t('psh.sheetN', { i: i + 1 })}: ${label}`,
    onchange: (e) => { adjust[i] = { ...adjust[i], [k]: +e.target.value || 0 }; renderList(); } });
  box.replaceChildren(h('table', { class: 'psh-table' },
    h('tr', {}, h('th', { text: t('psh.sheet') }), h('th', { text: t('psh.along') }), h('th', { text: t('psh.across') }), h('th', { text: t('psh.turn') })),
    r.sheets.map((sh, i) => h('tr', {}, h('td', { text: `${i + 1} · ${formatStation(stationAt(r.al, sh.a))} – ${formatStation(stationAt(r.al, sh.b))}` }),
      h('td', {}, num(i, 'du', t('psh.along'))), h('td', {}, num(i, 'dv', t('psh.across'))), h('td', {}, num(i, 'rot', t('psh.turn')))))));
  if (frames) drawFrames(r);
}

/** The sheet frames as lines over the model at the height of the alignment, with the sheet number (null: removes them). */
function drawFrames(r) {
  if (frames) { viewer.scene.remove(frames); frames.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); frames = null; }
  if (r) {
    const pts = [];
    for (const sh of r.sheets) {
      const z = (heightAt(r.al, (sh.a + sh.b) / 2) ?? 0) + 0.5;
      const cs = sheetCorners(sh).map(([x, y]) => { const v = new THREE.Vector3(x, y, 0); if (r.toIfc) v.applyMatrix4(r.toIfc); return viewer.fromIfc(v.x, v.y, z); });
      for (let k = 0; k < 4; k++) pts.push(cs[k], cs[(k + 1) % 4]);
    }
    frames = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x1f6feb, depthTest: false, transparent: true }));
    frames.name = 'plan-sheets';
    frames.renderOrder = OVERLAY_ORDER + 20;
    frames.frustumCulled = false;
    viewer.scene.add(frames);
  }
  $('#psh-show').setAttribute('aria-pressed', String(!!frames));
  viewer.invalidate();
}
export function togglePlanFrames() {
  if (frames) return drawFrames(null);
  const r = sheetsNow();
  if (r) drawFrames(r);
}

function titleFields(i, n) {
  return [...['project', 'number', 'rev', 'drawn'].map((k) => ({ label: t(`prof.tb.${k}`), value: $(IDS[k]).value.trim() })).filter((f) => f.value),
    { label: t('prof.tb.sheet'), value: `${i + 1} / ${n}` }];
}

/** The pages of all sheets: [{section, lay, info, opts}]. */
function pages(r) {
  const { al, sheets, scale, paper, toPlan } = r;
  const { groups } = planTriangles(viewer, null, (m, id) => (m.terrain ? null : m.typeName(id) || 'IfcElement'));
  const others = allAlignments().filter((o) => o !== al && !o.hidden).map((o) => o.poly.map(([x, y]) => toPlan(x, y)));
  const fmt = (s) => formatStation(stationAt(al, s));
  const grid = (e, n) => (r.map ? [`E ${Math.round(e)}`, `N ${Math.round(n)}`] : [`X ${Math.round(e)}`, `Y ${Math.round(n)}`]);
  const models = viewer.models.filter((m) => m.visible).map((m) => m.name).join(', ');
  return sheets.map((sh, i) => {
    const section = sheetSection(sh, i, sheets.length, { groups, al, toPlan, others, fmt, grid, scale, matchText: (k) => t('psh.match', { n: k }) });
    const opts = { paper, scale, fill: true, colors: 'class', fields: titleFields(i, sheets.length) };
    const info = { title: `${t('psh.drawingTitle')} ${fmt(sh.a)} – ${fmt(sh.b)}`, subtitle: `${al.name} · ${models}`, date: today() };
    return { section, lay: layout(section, opts), info, opts };
  });
}

export async function exportPlanSheets(fmt) {
  const r = sheetsNow();
  if (!r) return;
  let list;
  try {
    list = await withLoading(async (progress) => {
      progress(t('outl.working'), 0.3);
      await new Promise((res) => setTimeout(res, 30));
      return pages(r);
    });
  } catch (e) { console.error(e); return toast(t('drw.failed', { error: e.message || e })); }
  const clean = (x) => x.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_');
  const file = clean(`${t('psh.drawingTitle')} ${r.al.name}`) || 'plan';
  if (fmt === 'pdf') download(`${file}.pdf`, toPdfPages(list), 'application/pdf');
  else {
    // one DXF per sheet, in plan coordinates, so the sheets lie on the map where they belong
    const files = {}, w = String(list.length).length, dx = await dxfOptions();
    list.forEach((pg, i) => { files[`${String(i + 1).padStart(w, '0')}_${clean(pg.info.title)}.dxf`] = strToU8(toDxf(sectionInPlan(pg.section, r.scale), pg.info, { scale: r.scale, fields: pg.opts.fields, ...dx })); });
    download(`${file}.zip`, zipSync(files, { level: 6 }), 'application/zip');
  }
  toast(t('psh.done', { n: list.length }), true);
}
