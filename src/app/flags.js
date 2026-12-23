// Review flags (#334): G flags the selected elements (G again removes the flag), with a colour and a
// short note. The list in the Issues tab turns them into a view, BCF issues or a report. Flags are
// kept by GlobalId, in the project and the workspace file, and undo covers them.
import * as THREE from 'three';
import { t, fmtNum } from '../i18n.js';
import { guidIndex, guidOf } from '../bcf.js';
import { FLAG_COLORS, toggleFlags, flagsFromJSON } from '../flags.js';
import { $, ICONS, h, state, toast, viewer } from './core.js';
import { isolateSelected, issues, projects, refreshVisibilityUi, views } from '../main.js';

/** [{guid, model, name, cls, color, note, created}] */
export const flags = [];
let newColor = 'red';

const setFlags = (list) => { flags.splice(0, flags.length, ...list); renderFlags(); };
const changed = () => { renderFlags(); projects.touch?.(); };
const label = (f) => f.name || f.cls || f.guid;

const box = (map) => { const b = new THREE.Box3(); for (const [m, ids] of map) b.union(m.getBox(ids)); return b; };

/** The open elements of the flags: Map(model -> [expressID]). */
function elementsOf(list, idx = guidIndex(viewer.models)) {
  const map = new Map();
  for (const f of list) for (const { model, id } of idx.get(f.guid) || []) { if (!map.has(model)) map.set(model, []); map.get(model).push(id); }
  return map;
}

export function flagSelected() {
  const items = [];
  for (const [m, set] of state.selection) {
    for (const id of set) {
      const guid = guidOf(m, id);
      if (guid) items.push({ guid, model: m.alias || m.name, name: m.label(id), cls: m.typeName(id) });
    }
  }
  if (!items.length) return toast(t('msg.selectFirst'));
  const res = toggleFlags(flags, items, newColor);
  flags.splice(0, flags.length, ...res.flags);
  changed();
  toast(res.added ? t('flag.added', { n: fmtNum(res.added) }) : t('flag.removed', { n: fmtNum(res.removed) }), true);
}

/** The flagged elements selected, alone in the view and in their flag colours. */
function showFlags() {
  const map = elementsOf(flags);
  if (!map.size) return toast(t('flag.notOpen'));
  issues.ctx.setSelection(map);
  isolateSelected();
  const colour = new Map(flags.map((f) => [f.guid, FLAG_COLORS[f.color]]));
  for (const [m, ids] of map) m.setElementColors(new Map([...m.elementColor, ...ids.map((id) => [id, colour.get(guidOf(m, id))])]));
  refreshVisibilityUi();
  return map;
}

/**
 * Topics for the flags, each with a snapshot of its elements: one per flag, or one for all. The camera
 * and the selection are put back afterwards.
 */
function topicsOf(perFlag) {
  const cam = { pos: viewer.camera.position.clone(), target: viewer.controls.target.clone(), ortho: viewer.orthoHeight };
  const sel = new Map([...state.selection].map(([m, s]) => [m, [...s]]));
  const groups = perFlag ? flags.map((f) => [f]) : [flags];
  const topics = [], idx = guidIndex(viewer.models);
  for (const list of groups) {
    const map = elementsOf(list, idx);
    if (!map.size) continue;
    issues.ctx.setSelection(map);
    viewer.fitBox(box(map), { instant: true });
    const one = list.length === 1 ? list[0] : null;
    topics.push(issues.draft({
      title: one ? (one.note.split('\n')[0] || label(one)).slice(0, 120) : t('flag.allTitle', { n: fmtNum(list.length) }),
      description: list.map((f) => `${label(f)} (${f.model})${f.note ? `: ${f.note}` : ''}`).join('\n'),
      type: 'Issue', priority: 'Normal', assignedTo: '',
      labels: [...new Set(list.map((f) => t(`flag.c.${f.color}`)))],
    }));
  }
  viewer.camera.position.copy(cam.pos);
  viewer.controls.target.copy(cam.target);
  if (viewer.isOrtho) viewer.orthoHeight = cam.ortho;
  issues.ctx.setSelection(sel);
  if (!topics.length) toast(t('flag.notOpen'));
  return topics;
}

export function flagsToIssues(perFlag) {
  const list = topicsOf(perFlag);
  if (!list.length) return;
  issues.topics.unshift(...list);
  issues.dirty = true;
  issues.render();
  toast(t('flag.bcfDone', { n: fmtNum(list.length) }), true);
}

export function flagsReport() {
  const list = topicsOf(true);
  return list.length ? issues.report(list, { title: t('flag.reportTitle'), file: 'flags-report' }) : null;
}

export function flagsSaveView() {
  if (!showFlags()) return;
  views.add(t('flag.viewName'));
  toast(t('flag.viewSaved'), true);
}

// ------------------------------------------------------- saving and undo
export const flagsToJSON = () => (flags.length ? flags.map((f) => ({ ...f })) : undefined);
export const flagsRestore = (list) => setFlags(flagsFromJSON(list));
/** Flags of a workspace file join the ones here. */
export function flagsMerge(list) {
  const have = new Set(flags.map((f) => f.guid));
  setFlags([...flags, ...flagsFromJSON(list).filter((f) => !have.has(f.guid))]);
}

// ------------------------------------------------------------------- list
export function renderFlags() {
  const root = $('#flags');
  if (!root) return;
  const colourSelect = (value, onchange, aria) => {
    const s = h('select', { class: 'sm', 'aria-label': aria }, Object.keys(FLAG_COLORS).map((c) => h('option', { value: c, text: t(`flag.c.${c}`), selected: c === value })));
    s.addEventListener('change', () => onchange(s.value));
    return s;
  };
  const rows = flags.map((f) => {
    const note = h('input', { type: 'text', value: f.note, placeholder: t('flag.notePh'), 'aria-label': t('flag.notePh') });
    note.addEventListener('change', () => { f.note = note.value.trim(); changed(); });
    return h('div', { class: 'flag-row' },
      h('span', { class: 'swatch-dot', style: `background:#${FLAG_COLORS[f.color].toString(16).padStart(6, '0')}` }),
      colourSelect(f.color, (c) => { f.color = c; changed(); }, t('flag.colour')),
      h('button', { class: 'link flag-name', text: label(f), title: `${f.cls} · ${f.model}`, onclick: () => {
        const map = elementsOf([f]);
        if (!map.size) return toast(t('flag.notOpen'));
        issues.ctx.setSelection(map);
        viewer.fitBox(box(map));
      } }),
      note,
      h('button', { class: 'icon-btn', html: ICONS.close, title: t('flag.remove'), 'aria-label': t('flag.remove'), onclick: () => { setFlags(flags.filter((x) => x !== f)); projects.touch?.(); } }));
  });
  const btn = (key, fn, title) => h('button', { class: 'btn sm', text: t(key), title: title ? t(title) : null, onclick: fn });
  root.replaceChildren(h('div', { class: 'flt-section flags' },
    h('h2', { text: t('flag.title', { n: fmtNum(flags.length) }) }),
    h('div', { class: 'flag-new' }, h('span', { class: 'muted small', text: t('flag.hint') }), colourSelect(newColor, (c) => { newColor = c; }, t('flag.newColour'))),
    rows.length ? h('div', { class: 'flag-list' }, rows) : null,
    rows.length ? h('div', { class: 'flt-btns' },
      btn('flag.show', showFlags, 'flag.showTitle'),
      btn('flag.saveView', flagsSaveView),
      btn('flag.bcfEach', () => flagsToIssues(true)),
      btn('flag.bcfAll', () => flagsToIssues(false)),
      btn('rep.button', flagsReport, 'flag.reportBtnTitle'),
      h('button', { class: 'btn sm danger', text: t('flag.clear'), onclick: () => { if (confirm(t('flag.clearConfirm', { n: fmtNum(flags.length) }))) { setFlags([]); projects.touch?.(); } } })) : null));
}
