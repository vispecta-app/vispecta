// Clash detection (#144): the test dialog (set A, set B, hard or clearance), the panel with the results
// (status, show, section, revision cloud) and the reports (PDF with a cross section per clash, Excel,
// CSV, BCF). The geometry is in ../clash.js.
import * as THREE from 'three';
import { t, fmtNum, decimalSign } from '../i18n.js';
import { formatStation, project } from '../alignment.js';
import { CLASH_EXCLUDE, CLASH_STATUSES, mergeRuns, runClash } from '../clash.js';
import { computeSection, layout, toPdfPages } from '../drawing.js';
import { shapeOutline } from '../annotations.js';
import { guidOf, guidIndex } from '../bcf.js';
import { writeXlsx } from '../xlsx.js';
import { $, download, h, state, toast, viewer, withLoading } from './core.js';
import { allAlignments, autoSecView, renderPlanes, setStationPlane } from './sections.js';
import { notes } from './notes.js';
import { applySelection, fitSelection, issues, projects } from '../main.js';

const KEY = 'vispecta.clash';
const COL_A = 0xd62728, COL_B = 0x1f77b4; // A red, B blue (Navisworks' colours)
const MAX_PDF = 150;
let results = []; // [{key, a, b, dist, overlap, point, box, status, note, found, gone, names}]
let lastRun = null; // {candidates, elements, capped, at}
let filter = 'open';
let grouped = true; // one row per element A, its clashes folded in (as Navisworks' and BIMcollab's groups)
const openGroups = new Set();
let selA = null, selB = null; // a set from the selection: Map<model, Set<id>>
const excluded = { a: null, b: null };

const classSet = (text) => new Set(String(text).split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
const nameOf = (x) => (x?.model ? `${x.model.typeName(x.id)} – ${x.model.label(x.id)}` : '');
const mm = (m) => `${fmtNum(Math.round(m * 1000))} mm`;
/** The size of a clash: its distance, how deep the elements overlap, or only that they intersect. */
const valueOf = (c) => (c.dist > 0 ? mm(c.dist) : c.overlap > 0 ? `⊓ ${mm(c.overlap)}` : c.overlap === null ? t('clash.crossing') : '0 mm');
const valueLong = (c) => (c.dist > 0 ? `${t('clash.dist')} ${mm(c.dist)}` : c.overlap > 0 ? `${t('clash.overlap')} ${mm(c.overlap)}` : t('clash.crossing'));
const settings = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

// ------------------------------------------------------------------ the test
export function openClashDialog() {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  const s = settings();
  for (const k of ['a', 'b']) excluded[k] ||= classSet(s.exclude || CLASH_EXCLUDE);
  if (s.mode) $('#clash-mode').value = s.mode;
  if (s.tolerance !== undefined) $('#clash-tol').value = s.tolerance;
  if (s.buffer !== undefined) $('#clash-buffer').value = s.buffer;
  $('#clash-same').checked = !!s.sameModel;
  renderSets();
  showMode();
  $('#clash-dialog').showModal();
}

function showMode() {
  const hard = $('#clash-mode').value === 'hard';
  $('#clash-tol-row').hidden = !hard;
  $('#clash-buffer-row').hidden = hard;
}

/** The two sets: models to tick and the classes in them (ticked: left out), or the selection. */
function renderSets() {
  for (const k of ['a', 'b']) {
    const box = $(`#clash-set-${k}`);
    const prev = new Map([...box.querySelectorAll('input[data-uid]')].map((i) => [i.dataset.uid, i.checked]));
    const sel = k === 'a' ? selA : selB;
    const s = settings()[`models${k}`] || [];
    const models = viewer.models.filter((m) => m.visible && m.elementIds.size);
    const n = sel ? [...sel.values()].reduce((a, x) => a + x.size, 0) : 0;
    const isOn = (m) => (prev.has(String(m.uid)) ? prev.get(String(m.uid)) : (s.length ? s.includes(m.name) : true));
    const modelRow = (m) => {
      const cb = h('input', { type: 'checkbox', 'data-uid': String(m.uid), checked: isOn(m) });
      cb.addEventListener('change', () => renderSets());
      return h('label', { class: 'chk' }, cb, h('span', { text: m.alias || m.name }));
    };
    // the model browser's groups (#24): a box for the whole group, its models under it
    const groupRows = (name, ms) => {
      if (!ms.length) return [];
      const all = ms.every(isOn), some = ms.some(isOn);
      const cb = h('input', { type: 'checkbox', checked: all });
      cb.indeterminate = some && !all;
      cb.addEventListener('change', () => {
        for (const i of box.querySelectorAll('input[data-uid]')) if (ms.some((m) => String(m.uid) === i.dataset.uid)) i.checked = cb.checked;
        renderSets();
      });
      return [h('label', { class: 'chk clash-mgroup' }, cb, h('b', { text: name }), h('span', { class: 'muted small', text: ` ${ms.length}` })),
        h('div', { class: 'clash-mgroup-models' }, ms.map(modelRow))];
    };
    const modelRows = state.modelGroups.length
      ? [...state.modelGroups.flatMap((g) => groupRows(g.name, models.filter((m) => m.groupId === g.id))),
        ...groupRows(t('mg.loose'), models.filter((m) => !state.modelGroups.some((g) => g.id === m.groupId)))]
      : models.map(modelRow);
    const on = new Set(models.filter(isOn));
    const count = new Map();
    for (const m of on) for (const [cls, ids] of m.classes || []) count.set(cls, (count.get(cls) || 0) + ids.length);
    const classes = [...count].sort((p, q) => p[0].localeCompare(q[0])).map(([cls, c]) => {
      const cb = h('input', { type: 'checkbox', checked: excluded[k].has(cls.toUpperCase()) });
      cb.addEventListener('change', () => { if (cb.checked) excluded[k].add(cls.toUpperCase()); else excluded[k].delete(cls.toUpperCase()); });
      return h('label', { class: 'chk' }, cb, h('span', { text: cls }), h('span', { class: 'muted small', text: ` ${fmtNum(c)}` }));
    });
    box.replaceChildren(
      h('div', { class: 'card-btns' },
        h('button', { class: 'btn xs', type: 'button', text: t('clash.useSelection'), onclick: () => useSelection(k) }),
        sel ? h('button', { class: 'btn xs', type: 'button', text: t('clash.useModels'), onclick: () => { if (k === 'a') selA = null; else selB = null; renderSets(); } }) : null),
      sel ? h('p', { class: 'small', text: t('clash.fromSelection', { n: fmtNum(n) }) }) : h('div', {},
        h('div', { class: 'clash-models' }, modelRows),
        h('div', { class: 'muted small', text: t('clash.leftOut') }),
        h('div', { class: 'clr-classes' }, classes)));
  }
}

function useSelection(k) {
  if (!state.selection.size) return toast(t('msg.selectFirst'));
  const copy = new Map([...state.selection].map(([m, s]) => [m, new Set(s)]));
  if (k === 'a') selA = copy; else selB = copy;
  renderSets();
}

function setOf(k) {
  const sel = k === 'a' ? selA : selB;
  const models = new Set([...$(`#clash-set-${k}`).querySelectorAll('input[data-uid]')].filter((i) => i.checked).map((i) => viewer.models.find((m) => String(m.uid) === i.dataset.uid)).filter(Boolean));
  return { models, classes: null, exclude: excluded[k], ids: sel };
}

export async function runClashTest() {
  const mode = $('#clash-mode').value;
  const num = (id) => Math.max(0, +String($(id).value).replace(',', '.') || 0) / 1000;
  const a = setOf('a'), b = setOf('b');
  if (!a.ids && !a.models.size) return toast(t('clash.noSetA'));
  if (!b.ids && !b.models.size) return toast(t('clash.noSetB'));
  const opts = { a, b, mode, tolerance: num('#clash-tol'), buffer: num('#clash-buffer'), sameModel: $('#clash-same').checked };
  if (mode === 'clearance' && !(opts.buffer > 0)) return toast(t('clash.needBuffer'));
  try {
    localStorage.setItem(KEY, JSON.stringify({ mode, tolerance: $('#clash-tol').value, buffer: $('#clash-buffer').value, sameModel: opts.sameModel, exclude: [...excluded.a].join(', '), modelsa: [...a.models].map((m) => m.name), modelsb: [...b.models].map((m) => m.name) }));
  } catch { /* ignore */ }
  let res;
  try {
    res = await withLoading((progress) => runClash(viewer, { ...opts, onProgress: (f) => progress(t('clash.running'), f) }));
  } catch (e) {
    console.error(e);
    return toast(t('clash.failed', { error: e.message || e }));
  }
  for (const c of res.clashes) c.names = [nameOf(c.a), nameOf(c.b)];
  results = mergeRuns(results.filter((c) => c.mode === mode), res.clashes.map((c) => ({ ...c, mode })));
  lastRun = { ...res, mode, buffer: opts.buffer, tolerance: opts.tolerance, at: new Date().toISOString() };
  $('#clash-dialog').close();
  filter = 'open';
  openPanel();
  if (res.capped) toast(t('clash.capped'));
  projects.touch?.();
}

// ------------------------------------------------------------------ the results
const isOpen = (c) => !['approved', 'resolved'].includes(c.status);
const shown = () => results.filter((c) => (filter === 'all' ? true : filter === 'open' ? isOpen(c) : c.status === filter));

function openPanel() { $('#clash-panel').hidden = false; renderPanel(); }
export function closeClashPanel() { $('#clash-panel').hidden = true; }

/** Where a clash is on the nearest alignment: {al, s, station, offset} or null. */
function stationOf(c) {
  const p = viewer.toIfc(c.point.clone());
  let best = null;
  for (const al of allAlignments()) {
    if (al.drawn || al.hidden) continue;
    const r = project(al, { x: p.x, y: p.y, z: p.z });
    if (!best || Math.abs(r.offset) < Math.abs(best.offset)) best = { ...r, al };
  }
  return best && Math.abs(best.offset) < 200 ? best : null;
}

function renderPanel() {
  const list = shown();
  const counts = Object.fromEntries(CLASH_STATUSES.map((s) => [s, results.filter((c) => c.status === s).length]));
  $('#clash-summary').textContent = lastRun ? t('clash.summary', { n: fmtNum(results.filter(isOpen).length), total: fmtNum(results.length), test: t(`clash.mode.${lastRun.mode}`) }) : '';
  $('#clash-filter').replaceChildren(...['open', 'all', ...CLASH_STATUSES].map((f) => h('option', { value: f, selected: f === filter, text: f === 'open' || f === 'all' ? t(`clash.f.${f}`) : `${t(`clash.s.${f}`)} (${counts[f]})` })));
  const row = (c) => {
    const i = results.indexOf(c) + 1;
    const st = h('select', { class: 'clash-status', 'aria-label': t('clash.status') }, CLASH_STATUSES.map((s) => h('option', { value: s, selected: s === c.status, text: t(`clash.s.${s}`) })));
    st.addEventListener('change', () => { c.status = st.value; renderPanel(); projects.touch?.(); });
    const loc = c.a?.model ? stationOf(c) : null;
    const value = valueOf(c);
    return h('div', { class: `clash-item s-${c.status}${c.gone ? ' gone' : ''}` },
      h('div', { class: 'clash-row' },
        h('b', { text: `#${i}` }),
        h('span', { class: 'clash-val', title: c.dist > 0 ? t('clash.distTitle') : t('clash.overlapTitle'), text: value }),
        loc ? h('span', { class: 'muted small', text: formatStation(loc.station) }) : null,
        h('span', { class: 'spacer' }),
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.show'), text: '◎', onclick: () => show(c) }) : null,
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.section'), text: '⫴', onclick: () => section(c) }) : null,
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.cloud'), text: '☁', onclick: async () => { await show(c); cloud(c, i); } }) : null),
      h('div', { class: 'clash-row2' }, st,
        h('div', { class: 'clash-names small' }, h('span', { class: 'clash-a', text: c.names?.[0] || '' }), h('span', { class: 'muted', text: ' × ' }), h('span', { class: 'clash-b', text: c.names?.[1] || '' }))));
  };
  let rows;
  if (!grouped) rows = list.slice(0, 500).map(row);
  else {
    // groups: element A with all its clashes; the status chosen for a group goes to all of them
    const groups = new Map();
    for (const c of list) { const k = c.a ? `${c.a.model.uid}:${c.a.id}` : `n:${c.names?.[0]}`; (groups.get(k) || groups.set(k, []).get(k)).push(c); }
    rows = [...groups].slice(0, 300).map(([k, cs]) => {
      const min = Math.min(...cs.map((c) => c.dist)), first = cs[0];
      const st = h('select', { class: 'clash-status', 'aria-label': t('clash.status') },
        h('option', { value: '', text: '–' }), CLASH_STATUSES.map((v) => h('option', { value: v, selected: cs.every((c) => c.status === v), text: t(`clash.s.${v}`) })));
      st.addEventListener('change', () => { if (!st.value) return; for (const c of cs) c.status = st.value; renderPanel(); projects.touch?.(); });
      const isOpenG = openGroups.has(k);
      return h('div', { class: 'clash-group' },
        h('div', { class: 'clash-row clash-ghead' },
          h('button', { class: `mg-caret${isOpenG ? ' open' : ''}`, 'aria-expanded': String(isOpenG), 'aria-label': t('clash.group'), onclick: () => { if (isOpenG) openGroups.delete(k); else openGroups.add(k); renderPanel(); } }),
          h('span', { class: 'clash-a clash-gname', text: first.names?.[0] || '' }),
          h('span', { class: 'mg-count', title: t('clash.groupCount'), text: String(cs.length) }),
          h('span', { class: 'clash-val', text: min > 0 ? mm(min) : '0 mm' }), st,
          first.a?.model ? h('button', { class: 'icon-btn', title: t('clash.show'), text: '◎', onclick: () => showGroup(cs) }) : null),
        isOpenG ? h('div', { class: 'clash-gbody' }, cs.slice(0, 200).map(row)) : null);
    });
  }
  $('#clash-group').checked = grouped;
  $('#clash-list').replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted small', text: results.length ? t('clash.noneShown') : t('clash.none') })]),
    !grouped && list.length > 500 ? h('p', { class: 'muted small', text: t('rep.more', { n: fmtNum(list.length - 500) }) }) : null);
}

/** A group: element A red, all its clashing elements blue, zoomed to them. */
async function showGroup(cs) {
  state.selection.clear();
  for (const c of cs) for (const x of [c.a, c.b]) { if (!state.selection.has(x.model)) state.selection.set(x.model, new Set()); state.selection.get(x.model).add(x.id); }
  applySelection();
  colourPair(null);
  for (const m of viewer.models) {
    const map = new Map(m.elementColor);
    for (const c of cs) { if (c.b.model === m) map.set(c.b.id, COL_B); if (c.a.model === m) map.set(c.a.id, COL_A); }
    m.setElementColors(map);
  }
  fitSelection();
}

/** Selects the pair, colours A red and B blue, and zooms to it. */
async function show(c) {
  state.selection.clear();
  for (const x of [c.a, c.b]) { if (!state.selection.has(x.model)) state.selection.set(x.model, new Set()); state.selection.get(x.model).add(x.id); }
  applySelection();
  colourPair(c);
  fitSelection();
  await new Promise((r) => setTimeout(r, 700));
}

function colourPair(c) {
  for (const m of viewer.models) {
    const map = new Map(m.elementColor);
    for (const [id] of map) if (map.get(id) === COL_A || map.get(id) === COL_B) map.delete(id);
    if (c?.a.model === m) map.set(c.a.id, COL_A);
    if (c?.b.model === m) map.set(c.b.id, COL_B);
    m.setElementColors(map);
  }
  viewer.invalidate();
}

/** A station section at the clash (the nearest alignment), else a vertical section across the view. */
function planeAt(c, { temp = false } = {}) {
  const loc = stationOf(c);
  if (loc) {
    // the section window's own station plane is moved there; a report uses a plane of its own
    const e = (!temp && viewer.planes.find((p) => p.station?.al === loc.al)) || viewer.addPlane('x');
    // 0.2 m into the smaller element: a section exactly on its end face would only touch it
    let s = loc.s;
    if (c.a?.model && c.b?.model) {
      const ba = c.a.model.getBox([c.a.id]), bb = c.b.model.getBox([c.b.id]);
      const vol = (b) => { const z = b.getSize(new THREE.Vector3()); return z.x * z.y * z.z; };
      const ci = viewer.toIfc((vol(ba) < vol(bb) ? ba : bb).getCenter(new THREE.Vector3()));
      const sc = project(loc.al, { x: ci.x, y: ci.y, z: ci.z }).s;
      s += Math.max(-0.2, Math.min(0.2, sc - s));
    }
    setStationPlane(e, loc.al, s, -1);
    return { e, loc };
  }
  const dir = viewer.camera.getWorldDirection(new THREE.Vector3()).setY(0);
  if (dir.lengthSq() < 1e-9) dir.set(0, 0, -1);
  return { e: viewer.addPlane('custom', { normal: dir.normalize().negate(), point: c.point.clone() }), loc: null };
}

async function section(c) {
  await show(c);
  const { e } = planeAt(c);
  renderPlanes();
  autoSecView(e);
}

/** A revision cloud round the clash, in the plane square to the view, with the clash as its text. */
function cloud(c, i) {
  const m = viewer.camera.matrixWorld;
  const U = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize(), V = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize();
  const o = c.point.clone();
  const corners = [];
  const b = c.box || new THREE.Box3().setFromCenterAndSize(o, new THREE.Vector3(1, 1, 1));
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) corners.push(new THREE.Vector3(x, y, z).sub(o));
  const us = corners.map((p) => p.dot(U)), vs = corners.map((p) => p.dot(V));
  const pad = 0.5, half = (lo, hi) => [Math.min(lo, -0.75) - pad, Math.max(hi, 0.75) + pad];
  const [u0, u1] = half(Math.min(...us), Math.max(...us)), [v0, v1] = half(Math.min(...vs), Math.max(...vs));
  const pts = shapeOutline('cloud', u0, v0, u1, v1).map(([u, v]) => o.clone().addScaledVector(U, u).addScaledVector(V, v));
  const anchor = o.clone().addScaledVector(U, u0).addScaledVector(V, v1);
  const value = valueOf(c);
  notes.add({ p: anchor, kind: 'cloud', pts, text: `${t('clash.clashNo', { n: i })}: ${c.names[0]} × ${c.names[1]} (${value})`, color: '#e74c3c' });
  projects.touch?.();
}

export async function cloudsForShown() {
  const list = shown().filter((c) => c.a?.model).slice(0, 100);
  if (!list.length) return toast(t('clash.noneShown'));
  let n = 0;
  await withLoading(async (progress, job) => {
    for (const [k, c] of list.entries()) {
      if (job.stopped) break; // the clouds made so far stay
      progress(t('clash.clouds'), k / list.length); await show(c); cloud(c, results.indexOf(c) + 1); n++;
    }
  }, { stoppable: true });
  colourPair(null);
  toast(t('clash.cloudsDone', { n }), true);
}

// ------------------------------------------------------------------ reports
const rowsOf = (list) => list.map((c) => {
  const loc = c.a?.model ? stationOf(c) : null, p = c.point ? viewer.toIfc(c.point.clone()) : null;
  const g = (x, gx) => (x?.model ? guidOf(x.model, x.id) : gx || '');
  return [results.indexOf(c) + 1, t(`clash.s.${c.status}`), c.names?.[0] || '', c.a?.model?.name || c.aModel || '', g(c.a, c.aGuid), c.names?.[1] || '', c.b?.model?.name || c.bModel || '', g(c.b, c.bGuid),
    Math.round(c.dist * 1000), c.overlap === null ? null : Math.round(c.overlap * 1000), loc ? formatStation(loc.station) : '', p ? Math.round(p.x * 1000) / 1000 : null, p ? Math.round(p.y * 1000) / 1000 : null, p ? Math.round(p.z * 1000) / 1000 : null];
});
const header = () => ['#', t('clash.status'), 'A', `A ${t('clash.model')}`, 'A GlobalId', 'B', `B ${t('clash.model')}`, 'B GlobalId', `${t('clash.dist')} (mm)`, `${t('clash.overlap')} (mm)`, t('aln.station'), 'X', 'Y', 'Z'];

export function clashExcel() {
  const list = shown();
  download(`clashes-${new Date().toISOString().slice(0, 10)}.xlsx`, writeXlsx([{ name: t('clash.title'), rows: [header(), ...rowsOf(list)] }], { title: t('clash.title') }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
export function clashCsv() {
  const q = (v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', decimalSign()) : /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const L = [header(), ...rowsOf(shown())].map((r) => r.map(q).join(';'));
  download(`clashes-${new Date().toISOString().slice(0, 10)}.csv`, `﻿${L.join('\r\n')}\r\n`, 'text/csv');
}

/** PDF: a page per clash with its cross section, A red and B blue, the clash in the title block. */
export async function clashPdf() {
  const list = shown().filter((c) => c.a?.model).slice(0, MAX_PDF);
  if (!list.length) return toast(t('clash.noneShown'));
  const keepColors = new Map(viewer.models.map((m) => [m, new Map(m.elementColor)]));
  const keepWidth = viewer.sectionWidth;
  const pages = [];
  try {
    await withLoading(async (progress) => {
      for (const [k, c] of list.entries()) {
        progress(t('clash.pdfMaking', { i: k + 1, n: list.length }), k / list.length);
        colourPair(c);
        const { e, loc } = planeAt(c, { temp: true });
        // the section round the clash: 10 m beyond it on each side of the alignment
        if (loc) viewer.sectionWidth = { left: Math.max(10, loc.offset + 10), right: Math.max(10, -loc.offset + 10) };
        await new Promise((r) => setTimeout(r, 0));
        let s;
        try { s = computeSection(viewer, e, {}); } finally { viewer.removePlane(e); }
        if (!s.layers.size) continue;
        const opts = { paper: 'A3', scale: 'fit', colors: 'shown', fill: true, hatch: true, lw: 0.35 };
        const i = results.indexOf(c) + 1;
        const value = valueLong(c);
        const info = {
          title: `${t('clash.clashNo', { n: i })} – ${t(`clash.s.${c.status}`)} – ${value}${loc ? ` – ${formatStation(loc.station)}` : ''}`,
          subtitle: `A (${t('clash.red')}): ${c.names[0]} [${c.a.model.name}] × B (${t('clash.blue')}): ${c.names[1]} [${c.b.model.name}]`,
          date: new Date().toISOString().slice(0, 10),
        };
        pages.push({ section: s, lay: layout(s, opts), info, opts });
      }
    });
  } finally {
    for (const [m, map] of keepColors) m.setElementColors(map);
    viewer.sectionWidth = keepWidth;
    renderPlanes();
  }
  if (!pages.length) return toast(t('clash.noSections'));
  download(`clash-report-${new Date().toISOString().slice(0, 10)}.pdf`, toPdfPages(pages), 'application/pdf');
  toast(t('clash.pdfDone', { n: pages.length }), true);
}

/** A BCF issue per clash shown: the pair selected and coloured, the camera on it. */
export async function clashIssues() {
  const list = shown().filter((c) => c.a?.model);
  if (!list.length) return toast(t('clash.noneShown'));
  if (list.length > 25 && !confirm(t('clr.issuesMany', { n: list.length }))) return;
  await withLoading(async (progress) => {
    for (const [k, c] of list.entries()) {
      progress(t('clr.issuesMaking', { i: k + 1, n: list.length }), k / list.length);
      await show(c);
      const loc = stationOf(c);
      issues.create({
        title: `${t('clash.clashNo', { n: results.indexOf(c) + 1 })}: ${c.names[0]} × ${c.names[1]}`,
        description: `${valueLong(c)}${loc ? ` · ${formatStation(loc.station)}` : ''}\nA: ${c.a.model.name}\nB: ${c.b.model.name}`,
        type: 'Clash', priority: 'Normal', assignedTo: '',
      });
    }
  });
  colourPair(null);
  toast(t('clr.issuesDone', { n: list.length }), true);
}

export function clearClashes() {
  if (results.length && !confirm(t('clash.clearConfirm'))) return;
  results = []; lastRun = null;
  colourPair(null);
  renderPanel();
  projects.touch?.();
}

// ------------------------------------------------------------------ saved in the project
export function clashState() {
  if (!results.length) return undefined;
  return {
    run: lastRun ? { mode: lastRun.mode, at: lastRun.at } : null,
    results: results.slice(0, 5000).map((c) => ({
      key: c.key, mode: c.mode, status: c.status, note: c.note || '', found: c.found, dist: c.dist, overlap: c.overlap,
      p: c.point ? viewer.toIfc(c.point.clone()).toArray() : null, names: c.names,
      aGuid: c.a?.model ? guidOf(c.a.model, c.a.id) : c.aGuid, bGuid: c.b?.model ? guidOf(c.b.model, c.b.id) : c.bGuid,
      aModel: c.a?.model?.name || c.aModel, bModel: c.b?.model?.name || c.bModel,
    })),
  };
}

export function restoreClashes(st) {
  results = [];
  lastRun = st?.run ? { ...st.run } : null;
  if (!Array.isArray(st?.results)) { renderPanel(); return; }
  const idx = guidIndex(viewer.models);
  const at = (g) => (typeof g === 'string' ? idx.get(g)?.[0] || null : null);
  for (const r of st.results) {
    if (!r || typeof r.key !== 'string' || !CLASH_STATUSES.includes(r.status)) continue;
    const ok = (v) => Number.isFinite(v) ? v : 0;
    const p = Array.isArray(r.p) && r.p.length === 3 && r.p.every(Number.isFinite) ? viewer.fromIfc(...r.p) : null;
    const a = at(r.aGuid), b = at(r.bGuid);
    results.push({
      key: r.key, mode: r.mode === 'clearance' ? 'clearance' : 'hard', status: r.status, note: String(r.note || '').slice(0, 2000), found: r.found,
      dist: ok(r.dist), overlap: r.overlap === null ? null : ok(r.overlap), point: p, box: p ? new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(1, 1, 1)) : null,
      names: Array.isArray(r.names) ? r.names.slice(0, 2).map((x) => String(x).slice(0, 300)) : ['', ''],
      a: a && b ? a : null, b: a && b ? b : null, aGuid: r.aGuid, bGuid: r.bGuid, aModel: r.aModel, bModel: r.bModel,
    });
  }
  renderPanel();
}

// ------------------------------------------------------------------ wiring
$('#clash-mode').addEventListener('change', showMode);
$('#clash-filter').addEventListener('change', (e) => { filter = e.target.value; renderPanel(); });
$('#clash-group').addEventListener('change', (e) => { grouped = e.target.checked; renderPanel(); });
export const clashActions = {
  clash: () => openClashDialog(),
  'clash-run': () => runClashTest(),
  'clash-results': () => { if (!results.length) return toast(t('clash.none')); openPanel(); },
  'clash-close': () => closeClashPanel(),
  'clash-retest': () => openClashDialog(),
  'clash-clouds': () => cloudsForShown(),
  'clash-pdf': () => clashPdf(),
  'clash-xlsx': () => clashExcel(),
  'clash-csv': () => clashCsv(),
  'clash-bcf': () => clashIssues(),
  'clash-clear': () => clearClashes(),
};
export const clashResults = () => results;
