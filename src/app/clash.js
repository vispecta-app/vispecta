// Clash detection (#144): the test dialog (set A, set B, hard or clearance), the panel with the results
// (status, show, section, revision cloud) and the reports (PDF with a cross section per clash, Excel,
// CSV, BCF). The geometry is in ../clash.js.
import * as THREE from 'three';
import { t, fmtNum, decimalSign } from '../i18n.js';
import { formatStation, project } from '../alignment.js';
import { CLASH_EXCLUDE, CLASH_STATUSES, GROUP_RULES as GROUP_BY, groupClashes, mergeRuns, rootOf, runClash } from '../clash.js';
import { computeSection, layout, toPdfPages } from '../drawing.js';
import { shapeOutline } from '../annotations.js';
import { guidOf, guidIndex } from '../bcf.js';
import { writeXlsx } from '../xlsx.js';
import { $, ICONS, download, h, state, toast, viewer, withLoading } from './core.js';
import { allAlignments, alnLabel, autoSecView, renderPlanes, setStationPlane } from './sections.js';
import { labelOf } from './stationsets.js';
import { notes } from './notes.js';
import { applySelection, fitSelection, issues, projects } from '../main.js';
import { csvRow } from '../csv.js';
import { today } from '../format.js';

const KEY = 'vispecta.clash';
const COL_A = 0xd62728, COL_B = 0x1f77b4; // A red, B blue (Navisworks' colours)
const MAX_PDF = 150;
let results = []; // [{key, a, b, dist, overlap, point, box, status, note, found, gone, names}]
/** The clash results, for the dashboard (#372). */
export const clashResults = () => results;
let lastRun = null; // {candidates, elements, capped, at}
let filter = 'open';
let grouped = true; // one row per group, its clashes folded in (as Navisworks' and BIMcollab's groups)
// the rule of the groups (#328), saved with the test: by element A, B, class pair, model pair, station range
// along an alignment (al: its label, '' the nearest), distance (radius m) or a property of element A
let groupRule = { by: 'a', step: 100, radius: 5, prop: '', al: '' };
let groupNames = {}; // group key -> a name given by hand
let exceptions = []; // pairs never reported (#328): [{a, b}], a class or a model name each, '*' a wildcard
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
  $('#clash-asm-a').checked = !!s.assemblyA;
  $('#clash-asm-b').checked = !!s.assemblyB;
  renderExceptions();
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

function renderExceptions() {
  $('#clash-exc').open ||= exceptions.length > 0;
  $('#clash-exc-list').replaceChildren(...exceptions.map((r, i) => h('div', { class: 'clash-exc-row' },
    h('span', { class: 'clash-a', text: r.a }), h('span', { class: 'muted', text: ' × ' }), h('span', { class: 'clash-b', text: r.b }),
    h('button', { class: 'icon-btn', type: 'button', title: t('clash.excRemove'), 'aria-label': t('clash.excRemove'), html: ICONS.close,
      onclick: () => { exceptions.splice(i, 1); renderExceptions(); projects.touch?.(); } }))));
}

function addException(a, b) {
  a = String(a).trim(); b = String(b).trim();
  if (!a || !b) return false;
  if (!exceptions.some((r) => r.a.toLowerCase() === a.toLowerCase() && r.b.toLowerCase() === b.toLowerCase())) exceptions.push({ a, b });
  projects.touch?.();
  return true;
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
  return { models, classes: null, exclude: excluded[k], ids: sel, assembly: $(`#clash-asm-${k}`).checked };
}

export async function runClashTest() {
  const mode = $('#clash-mode').value;
  const num = (id) => Math.max(0, +String($(id).value).replace(',', '.') || 0) / 1000;
  const a = setOf('a'), b = setOf('b');
  if (!a.ids && !a.models.size) return toast(t('clash.noSetA'));
  if (!b.ids && !b.models.size) return toast(t('clash.noSetB'));
  const opts = { a, b, mode, tolerance: num('#clash-tol'), buffer: num('#clash-buffer'), sameModel: $('#clash-same').checked, exceptions };
  if (mode === 'clearance' && !(opts.buffer > 0)) return toast(t('clash.needBuffer'));
  try {
    localStorage.setItem(KEY, JSON.stringify({ mode, tolerance: $('#clash-tol').value, buffer: $('#clash-buffer').value, sameModel: opts.sameModel, assemblyA: a.assembly, assemblyB: b.assembly, exclude: [...excluded.a].join(', '), modelsa: [...a.models].map((m) => m.name), modelsb: [...b.models].map((m) => m.name) }));
  } catch { /* ignore */ }
  let res;
  try {
    res = await withLoading((progress) => runClash(viewer, { ...opts, onProgress: (f) => progress(t('clash.running'), f) }));
  } catch (e) {
    console.error(e);
    return toast(t('clash.failed', { error: e.message || e }));
  }
  for (const c of res.clashes) c.names = [nameOf(c.aRoot || c.a), nameOf(c.bRoot || c.b)];
  // the other mode's results stay as they are (#187); a pair now excepted goes, it is not resolved
  results = [...mergeRuns(results.filter((c) => c.mode === mode && !res.excluded.has(c.key)), res.clashes.map((c) => ({ ...c, mode })), res.tested), ...results.filter((c) => c.mode !== mode)];
  lastRun = { ...res, mode, buffer: opts.buffer, tolerance: opts.tolerance, at: new Date().toISOString(), excluded: res.excluded.size };
  $('#clash-dialog').close();
  filter = 'open';
  await loadGroupValues();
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

/** The station of a clash for its group: on the alignment of the rule, else on the nearest. */
function stationFor(c) {
  const al = groupRule.al && allAlignments().find((a) => alnLabel(a) === groupRule.al);
  if (!al) return stationOf(c)?.station ?? null;
  return project(al, viewer.toIfc(c.point.clone())).station;
}

/** What groupClashes needs of a clash. */
function infoOf(c) {
  const side = (k) => { const x = k ? c.bRoot || c.b : c.aRoot || c.a; return x?.model ? `${x.model.uid}:${x.id}` : `n:${c.names?.[k]}`; };
  const model = (k) => { const x = k ? c.b : c.a; return x?.model ? x.model.alias || x.model.name : (k ? c.bModel : c.aModel) || ''; };
  return {
    ids: [side(0), side(1)], cls: [0, 1].map((k) => (c.names?.[k] || '').split(' – ')[0]), models: [model(0), model(1)],
    station: groupRule.by === 'station' && c.point ? stationFor(c) : null, value: c.gval,
  };
}

const groupsOf = (list) => groupClashes(list, groupRule, infoOf);
const groupLabel = (g) => groupNames[g.key] || (g.from !== undefined ? `${formatStation(g.from)} – ${formatStation(g.to)}` : g.label) || '–';
/** Each shown clash's group name, for the reports and BCF (only while grouped). */
const groupMap = (list) => new Map(grouped ? groupsOf(list).flatMap((g) => g.clashes.map((c) => [c, groupLabel(g)])) : []);

/** The values of the property the clashes are grouped by (element A, or its part with geometry). */
async function loadGroupValues() {
  const key = groupRule.prop.trim();
  if (groupRule.by !== 'property' || !key) return;
  await withLoading(async (progress) => {
    const idx = new Map();
    for (const c of results) {
      const x = c.aRoot || c.a;
      if (!x?.model) continue;
      if (!idx.has(x.model)) idx.set(x.model, /^name$/i.test(key) ? null : await x.model.buildPropertyIndex((f) => progress(t('sset.reading'), f)));
      const pi = idx.get(x.model);
      c.gval = /^name$/i.test(key) ? x.model.label(x.id) : labelOf(pi, x.id, key) || labelOf(pi, c.a.id, key);
    }
  });
}

function showGroupRule() {
  const by = groupRule.by, p = $('#clash-group-param');
  $('#clash-group-by').value = by;
  $('#clash-group-by').hidden = !grouped;
  p.hidden = !grouped || !['station', 'distance', 'property'].includes(by);
  p.value = by === 'station' ? groupRule.step : by === 'distance' ? groupRule.radius : groupRule.prop;
  p.title = t(`clash.param.${by === 'station' || by === 'distance' ? by : 'property'}`);
  p.setAttribute('aria-label', p.title);
  p.placeholder = by === 'property' ? 'Pset_X.Y' : '';
  const al = $('#clash-group-al');
  al.hidden = !grouped || by !== 'station';
  if (!al.hidden) {
    al.replaceChildren(h('option', { value: '', text: t('clash.nearestAl') }), ...allAlignments().filter((a) => !a.drawn).map((a) => h('option', { value: alnLabel(a), text: alnLabel(a) })));
    al.value = groupRule.al;
  }
}

function renderPanel() {
  const list = shown();
  const counts = Object.fromEntries(CLASH_STATUSES.map((s) => [s, results.filter((c) => c.status === s).length]));
  $('#clash-summary').textContent = lastRun ? t('clash.summary', { n: fmtNum(results.filter(isOpen).length), total: fmtNum(results.length), test: t(`clash.mode.${lastRun.mode}`) })
    + (lastRun.excluded ? ` · ${t('clash.excludedN', { n: fmtNum(lastRun.excluded) })}` : '') : '';
  showGroupRule();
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
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.show'), html: ICONS.zoom, onclick: () => show(c) }) : null,
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.section'), html: ICONS.section, onclick: () => section(c) }) : null,
        c.a?.model ? h('button', { class: 'icon-btn', title: t('clash.cloud'), html: ICONS.cloud, onclick: async () => { await show(c); cloud(c, i); } }) : null,
        grouped ? h('button', { class: 'icon-btn', title: t('clash.moveGroup'), 'aria-label': t('clash.moveGroup'), html: ICONS.edit, onclick: () => moveToGroup(c) }) : null),
      h('div', { class: 'clash-row2' }, st,
        h('div', { class: 'clash-names small' }, h('span', { class: 'clash-a', text: c.names?.[0] || '' }), h('span', { class: 'muted', text: ' × ' }), h('span', { class: 'clash-b', text: c.names?.[1] || '' }),
          c.assignee ? h('span', { class: 'muted', text: ` · ${c.assignee}` }) : null),
        h('button', { class: 'btn xs', type: 'button', text: t('clash.except'), title: t('clash.exceptTitle'), onclick: () => exceptPair(c) })));
  };
  let rows;
  if (!grouped) rows = list.slice(0, 500).map(row);
  else {
    // groups by the rule; the status and assignee chosen for a group go to all its clashes
    rows = groupsOf(list).slice(0, 300).map((g) => {
      const k = g.key, cs = g.clashes;
      const min = Math.min(...cs.map((c) => c.dist)), first = cs[0];
      const names = new Set(cs.map((c) => c.assignee || ''));
      const who = h('input', { class: 'clash-assignee', type: 'text', value: names.size === 1 ? [...names][0] : '', placeholder: t('clash.assignee'), 'aria-label': t('clash.assignee') });
      who.addEventListener('change', () => { for (const c of cs) c.assignee = who.value.trim(); renderPanel(); projects.touch?.(); });
      const st = h('select', { class: 'clash-status', 'aria-label': t('clash.status') },
        h('option', { value: '', text: '–' }), CLASH_STATUSES.map((v) => h('option', { value: v, selected: cs.every((c) => c.status === v), text: t(`clash.s.${v}`) })));
      st.addEventListener('change', () => { if (!st.value) return; for (const c of cs) c.status = st.value; renderPanel(); projects.touch?.(); });
      const isOpenG = openGroups.has(k);
      return h('div', { class: 'clash-group' },
        h('div', { class: 'clash-row clash-ghead' },
          h('button', { class: `mg-caret${isOpenG ? ' open' : ''}`, 'aria-expanded': String(isOpenG), 'aria-label': t('clash.group'), onclick: () => { if (isOpenG) openGroups.delete(k); else openGroups.add(k); renderPanel(); } }),
          h('span', { class: 'clash-a clash-gname', text: groupLabel(g) }),
          h('span', { class: 'mg-count', title: t('clash.groupCount'), text: String(cs.length) }),
          h('span', { class: 'clash-val', text: min > 0 ? mm(min) : '0 mm' }), st, who,
          h('button', { class: 'icon-btn', title: t('clash.renameGroup'), 'aria-label': t('clash.renameGroup'), html: ICONS.edit, onclick: () => renameGroup(g) }),
          first.a?.model ? h('button', { class: 'icon-btn', title: t('clash.show'), html: ICONS.zoom, onclick: () => showGroup(cs.filter((c) => c.a?.model)) }) : null),
        isOpenG ? h('div', { class: 'clash-gbody' }, cs.slice(0, 200).map(row)) : null);
    });
  }
  $('#clash-group').checked = grouped;
  $('#clash-list').replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted small', text: results.length ? t('clash.noneShown') : t('clash.none') })]),
    !grouped && list.length > 500 ? h('p', { class: 'muted small', text: t('rep.more', { n: fmtNum(list.length - 500) }) }) : null);
}

function renameGroup(g) {
  const n = prompt(t('clash.renamePrompt'), groupLabel(g));
  if (n === null) return;
  if (n.trim()) groupNames[g.key] = n.trim().slice(0, 200); else delete groupNames[g.key];
  renderPanel(); projects.touch?.();
}

/** A clash into a group of its own name (one typed before joins it); empty: back to the rule. */
function moveToGroup(c) {
  const n = prompt(t('clash.moveGroupPrompt'), c.group || '');
  if (n === null) return;
  c.group = n.trim().slice(0, 200);
  renderPanel(); projects.touch?.();
}

/** An exception for the class pair of a clash; it applies from the next run. */
function exceptPair(c) {
  const [a, b] = infoOf(c).cls;
  if (addException(a, b)) toast(t('clash.excepted', { a, b }), true);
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
const rowsOf = (list, groups = groupMap(list)) => list.map((c) => {
  const loc = c.a?.model ? stationOf(c) : null, p = c.point ? viewer.toIfc(c.point.clone()) : null;
  const g = (x, gx) => (x?.model ? guidOf(x.model, x.id) : gx || '');
  return [results.indexOf(c) + 1, t(`clash.s.${c.status}`), c.names?.[0] || '', c.a?.model?.name || c.aModel || '', g(c.a, c.aGuid), c.names?.[1] || '', c.b?.model?.name || c.bModel || '', g(c.b, c.bGuid),
    Math.round(c.dist * 1000), c.overlap === null ? null : Math.round(c.overlap * 1000), loc ? formatStation(loc.station) : '', p ? Math.round(p.x * 1000) / 1000 : null, p ? Math.round(p.y * 1000) / 1000 : null, p ? Math.round(p.z * 1000) / 1000 : null,
    groups.get(c) || '', c.assignee || ''];
});
const header = () => ['#', t('clash.status'), 'A', `A ${t('clash.model')}`, 'A GlobalId', 'B', `B ${t('clash.model')}`, 'B GlobalId', `${t('clash.dist')} (mm)`, `${t('clash.overlap')} (mm)`, t('aln.station'), 'X', 'Y', 'Z', t('clash.groupCol'), t('clash.assignee')];

export function clashExcel() {
  const list = shown();
  const sheets = [{ name: t('clash.title'), rows: [header(), ...rowsOf(list)] }];
  // the exceptions applied, so the report says what was never looked at
  if (exceptions.length) sheets.push({ name: t('clash.exceptions'), rows: [['A', 'B'], ...exceptions.map((r) => [r.a, r.b])] });
  download(`clashes-${today()}.xlsx`, writeXlsx(sheets, { title: t('clash.title') }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
export function clashCsv() {
  const dec = decimalSign();
  const L = [header(), ...rowsOf(shown())].map((r) => csvRow(r, dec));
  download(`clashes-${today()}.csv`, `﻿${L.join('\r\n')}\r\n`, 'text/csv');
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
          date: today(),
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
  download(`clash-report-${today()}.pdf`, toPdfPages(pages), 'application/pdf');
  toast(t('clash.pdfDone', { n: pages.length }), true);
}

/** A BCF issue per clash shown: the pair selected and coloured, the camera on it. */
export async function clashIssues() {
  const list = shown().filter((c) => c.a?.model);
  if (!list.length) return toast(t('clash.noneShown'));
  if (list.length > 25 && !confirm(t('clr.issuesMany', { n: list.length }))) return;
  const groups = groupMap(shown());
  await withLoading(async (progress) => {
    for (const [k, c] of list.entries()) {
      progress(t('clr.issuesMaking', { i: k + 1, n: list.length }), k / list.length);
      await show(c);
      issues.create({
        title: `${t('clash.clashNo', { n: results.indexOf(c) + 1 })}: ${c.names[0]} × ${c.names[1]}`,
        description: `${valueLong(c)}\nA: ${c.a.model.name}\nB: ${c.b.model.name}`,
        type: 'Clash', priority: 'Normal', assignedTo: c.assignee || '', at: c.point ? viewer.toIfc(c.point.clone()) : null, labels: groups.get(c) ? [groups.get(c)] : [],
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
  if (!results.length && !exceptions.length) return undefined;
  return {
    run: lastRun ? { mode: lastRun.mode, at: lastRun.at, excluded: lastRun.excluded || 0 } : null,
    group: { ...groupRule }, groupNames: { ...groupNames }, exceptions: exceptions.map((r) => ({ ...r })),
    // every result someone worked on is kept; only untouched new ones are capped
    results: results.filter((c, i) => i < 5000 || c.status !== 'new' || c.note || c.assignee || c.group).map((c) => ({
      key: c.key, mode: c.mode, status: c.status, note: c.note || '', found: c.found, dist: c.dist, overlap: c.overlap,
      p: c.point ? viewer.toIfc(c.point.clone()).toArray() : null, names: c.names,
      aGuid: c.a?.model ? guidOf(c.a.model, c.a.id) : c.aGuid, bGuid: c.b?.model ? guidOf(c.b.model, c.b.id) : c.bGuid,
      aModel: c.a?.model?.name || c.aModel, bModel: c.b?.model?.name || c.bModel,
      group: c.group || '', assignee: c.assignee || '', one: c.aRoot || c.bRoot ? [!!c.aRoot, !!c.bRoot] : undefined,
    })),
  };
}

export function restoreClashes(st) {
  results = [];
  lastRun = st?.run ? { ...st.run } : null;
  const str = (v, n = 200) => String(v ?? '').slice(0, n);
  const g = st?.group || {};
  groupRule = { by: GROUP_BY.includes(g.by) ? g.by : 'a', step: +g.step > 0 ? +g.step : 100, radius: +g.radius >= 0 ? +g.radius : 5, prop: str(g.prop), al: str(g.al, 300) };
  groupNames = Object.fromEntries(Object.entries(st?.groupNames && typeof st.groupNames === 'object' ? st.groupNames : {}).map(([k, v]) => [str(k, 600), str(v)]));
  exceptions = (Array.isArray(st?.exceptions) ? st.exceptions : []).filter((r) => r?.a && r?.b).map((r) => ({ a: str(r.a), b: str(r.b) }));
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
      group: str(r.group), assignee: str(r.assignee),
      aRoot: a && b && r.one?.[0] ? rootOf(a) : undefined, bRoot: a && b && r.one?.[1] ? rootOf(b) : undefined,
    });
  }
  renderPanel();
  if (groupRule.by === 'property') loadGroupValues().then(renderPanel);
}

// ------------------------------------------------------------------ wiring
$('#clash-mode').addEventListener('change', showMode);
$('#clash-filter').addEventListener('change', (e) => { filter = e.target.value; renderPanel(); });
$('#clash-group').addEventListener('change', (e) => { grouped = e.target.checked; renderPanel(); });
const ruleChanged = async () => { await loadGroupValues(); renderPanel(); projects.touch?.(); };
$('#clash-group-by').addEventListener('change', (e) => { groupRule.by = e.target.value; ruleChanged(); });
$('#clash-group-al').addEventListener('change', (e) => { groupRule.al = e.target.value; ruleChanged(); });
$('#clash-group-param').addEventListener('change', (e) => {
  const v = String(e.target.value).trim(), n = +v.replace(',', '.');
  if (groupRule.by === 'station' && n > 0) groupRule.step = n;
  else if (groupRule.by === 'distance' && n >= 0) groupRule.radius = n;
  else if (groupRule.by === 'property') groupRule.prop = v;
  ruleChanged();
});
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
  'clash-exc-add': () => { if (addException($('#clash-exc-a').value, $('#clash-exc-b').value)) { $('#clash-exc-a').value = ''; $('#clash-exc-b').value = ''; renderExceptions(); } },
};
