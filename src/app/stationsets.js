// Cross-section sets (#218): named lists of stations on one alignment (masts, km posts, switches …).
// The section series exports one page per station of a set, and a station section can step through
// a set instead of a fixed interval. Sets are saved with the project.
import * as THREE from 'three';
import { t } from '../i18n.js';
import { formatStation, parseStation, project, stationAt, sAtStation } from '../alignment.js';
import { parseStationList, roundStations, stationListText, stationSetCsv, nextInSet } from '../stationsets.js';
import { guidOf } from '../bcf.js';
import { $, ICONS, download, h, state, toast, viewer, withLoading } from './core.js';
import { allAlignments, alnLabel, renderPlanes, setStationPlane } from './sections.js';
import { computeSection, sectionPaths, seriesBounds } from '../drawing.js';
import { drawnPaths } from './lines.js';
import { projects } from '../main.js';
import { openDrawingDialog } from './drawing.js';

/** {name, al, items: [{s, st, label, guid}]} – items in station order (by distance along the alignment). */
export const stationSets = [];
export const setsFor = (al) => stationSets.filter((x) => x.al === al);

/** The station of the set after (dir +1) or before (dir -1) distance s, or null at its ends. */
export function stepInSet(set, s, dir) {
  const i = nextInSet(set.items, s, dir);
  return i < 0 ? null : set.items[i];
}

let cur = null; // the set shown in the dialog
const touch = () => projects.touch?.();
const sortItems = (set) => set.items.sort((a, b) => a.s - b.s);
const dialogAl = () => allAlignments()[+$('#sset-path').value];

/** Item at station st (and its distance along the alignment; next to `near` where the stationing jumps). */
function itemAt(al, st, label = '', guid = '', near) {
  const s = sAtStation(al, st, near);
  return { s, st, label, guid };
}

export function openSetsDialog(al = null) {
  const list = allAlignments();
  if (!list.length) return toast(t('aln.none'));
  al = list.includes(al) ? al : list.includes(cur?.al) ? cur.al : list[0];
  $('#sset-path').replaceChildren(...list.map((a, i) => h('option', { value: String(i), text: alnLabel(a), selected: a === al })));
  if (cur?.al !== al) cur = setsFor(al)[0] || null;
  if (!$('#sset-from').value) {
    $('#sset-from').value = formatStation(stationAt(al, 0));
    $('#sset-to').value = formatStation(stationAt(al, al.length));
  }
  renderSet();
  $('#sset-dialog').showModal();
}

function renderSet() {
  const al = dialogAl();
  $('#sset-pick').replaceChildren(...setsFor(al).map((x, i) => h('option', { value: String(i), text: x.name, selected: x === cur })));
  $('#sset-pick').disabled = !cur;
  $('#sset-name').value = cur?.name || '';
  $('#sset-text').value = cur ? stationListText(cur.items, formatStation) : '';
  $('#sset-info').textContent = cur ? t('sset.count', { n: cur.items.length }) : t('sset.empty');
  for (const id of ['#sset-del', '#sset-csv', '#sset-series', '#sset-overview', '#sset-recompute']) $(id).disabled = !cur;
  $('#sset-recompute').disabled = !cur?.items.some((it) => it.guid);
}

/** The shown set, made when the first stations are added to an alignment without one. */
function ensureSet() {
  if (cur) return cur;
  const al = dialogAl();
  cur = { name: `${t('sset.set')} ${setsFor(al).length + 1}`, al, items: [] };
  stationSets.push(cur);
  return cur;
}

/** Adds items (or replaces all of them); stations outside the alignment are left out and reported. */
function putItems(items, { replace = false, extra = [] } = {}) {
  const set = ensureSet();
  const al = set.al;
  const ok = items.filter((it) => it.s >= -1e-3 && it.s <= al.length + 1e-3);
  const notes = [...extra];
  if (ok.length < items.length) notes.push(t('sset.outside', { n: items.length - ok.length, from: formatStation(stationAt(al, 0)), to: formatStation(stationAt(al, al.length)) }));
  set.items = replace ? ok : [...set.items, ...ok];
  sortItems(set);
  touch();
  renderSet();
  if (notes.length) $('#sset-info').textContent += ` · ${notes.join(' · ')}`;
}

$('#sset-path').addEventListener('change', () => { cur = setsFor(dialogAl())[0] || null; renderSet(); });
$('#sset-pick').addEventListener('change', () => { cur = setsFor(dialogAl())[+$('#sset-pick').value] || null; renderSet(); });
$('#sset-new').addEventListener('click', () => { cur = null; ensureSet(); touch(); renderSet(); $('#sset-name').select(); });
$('#sset-del').addEventListener('click', () => {
  if (!cur) return;
  stationSets.splice(stationSets.indexOf(cur), 1);
  for (const p of viewer.planes) if (p.stepSet === cur) p.stepSet = null;
  cur = setsFor(dialogAl())[0] || null;
  touch();
  renderSet();
});
$('#sset-name').addEventListener('change', () => { const v = $('#sset-name').value.trim(); if (!v) return renderSet(); ensureSet().name = v; touch(); renderSet(); });

// the list itself: typed or pasted, one station per line
$('#sset-text').addEventListener('change', () => {
  const al = dialogAl();
  const { items, bad } = parseStationList($('#sset-text').value, parseStation);
  // a station typed again keeps its place where the stationing jumps (#160)
  const old = cur?.items || [];
  const out = items.map((it) => {
    const o = old.find((x) => Math.abs(x.st - it.st) < 5e-4 && (x.guid || '') === it.guid);
    return o ? { ...o, label: it.label } : itemAt(al, it.st, it.label, it.guid);
  });
  if (!cur && !out.length) return renderSet();
  putItems(out, { replace: true, extra: bad.length ? [t('sset.badLines', { lines: bad.slice(0, 8).join(', ') })] : [] });
});

// round stations: every km / hm … between two stations, on round values
$('#sset-round').addEventListener('click', () => {
  const al = dialogAl();
  const from = parseStation($('#sset-from').value), to = parseStation($('#sset-to').value), step = +String($('#sset-step').value).replace(',', '.');
  if (from === null || to === null || !(step > 0)) return toast(t('ser.bad'));
  const sts = roundStations(from, to, step);
  if (!sts.length) return toast(t('sset.none'));
  putItems(sts.map((st) => itemAt(al, st)));
});

/** Value of an element's property for its label: 'Name', 'Tag', 'Pset_X.Mast' or just 'Mast'. */
export function labelOf(pindex, id, key) {
  const o = pindex?.data.get(id);
  if (!o) return '';
  const k = key.toLowerCase();
  const hit = Object.keys(o).find((x) => x.toLowerCase() === k || x.toLowerCase() === `attr:${k}`) ||
    Object.keys(o).find((x) => x.toLowerCase().endsWith(`.${k}`));
  return hit ? String(o[hit]) : '';
}

/** Station, label and GlobalId of an element: its centre projected onto the alignment. */
function placeElement(al, model, id, pindex, key, maxDist) {
  const box = model.getBox([id]);
  if (box.isEmpty()) return { item: null };
  const c = box.getCenter(new THREE.Vector3());
  const r = project(al, viewer.toIfc(c));
  const label = (key ? labelOf(pindex, id, key) : '') || model.label(id);
  return { item: { s: r.s, st: r.station, label, guid: guidOf(model, id) }, far: r.dist > maxDist ? r.dist : 0 };
}

const selected = () => [...state.selection].filter(([m, ids]) => viewer.models.includes(m) && ids.size);

// pick mode (#316): the dialog steps aside (its fields kept) so elements can be selected in the model
// browser or the view; Enter / Done adds them, Esc / ✕ goes back without a change
const pickBar = h('div', { class: 'float le-bar', hidden: true });
$('#viewport').append(pickBar);
const pickText = h('span', { class: 'le-text', 'aria-live': 'polite' });
const pickCount = () => { pickText.textContent = t('sset.pickHint', { n: selected().reduce((n, [, ids]) => n + ids.size, 0) }); };
const pickKey = (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (e.key === 'Enter') { e.preventDefault(); endPick(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); endPick(false); }
};
function startPick() {
  pickBar.replaceChildren(pickText,
    h('button', { class: 'btn sm primary', type: 'button', title: t('sset.pickDoneTitle'), html: ICONS.check, onclick: () => endPick(true) }, t('sset.pickDone')),
    h('button', { class: 'icon-btn', type: 'button', title: t('sset.pickCancel'), 'aria-label': t('sset.pickCancel'), html: ICONS.close, onclick: () => endPick(false) }));
  pickCount();
  pickBar.hidden = false;
  $('#sset-dialog').close();
  viewer.addEventListener('selectionchanged', pickCount);
  document.addEventListener('keydown', pickKey, true);
}
async function endPick(add) {
  if (pickBar.hidden) return;
  if (add && !selected().length) return toast(t('sset.noSelection')); // stay in pick mode
  pickBar.hidden = true;
  viewer.removeEventListener('selectionchanged', pickCount);
  document.removeEventListener('keydown', pickKey, true);
  $('#sset-dialog').showModal();
  if (add) await addSelected();
}
$('#sset-elements').addEventListener('click', startPick);

// from model elements: the selection (a filter, a class in the model browser …) projected onto the alignment
async function addSelected() {
  const al = dialogAl();
  const sel = selected();
  const key = $('#sset-label').value.trim();
  const maxDist = Math.max(+String($('#sset-maxdist').value).replace(',', '.') || 0, 0) || Infinity;
  const items = [], far = [];
  await withLoading(async (progress) => {
    for (const [m, ids] of sel) {
      const pindex = key && !/^name$/i.test(key) ? await m.buildPropertyIndex((f) => progress(t('sset.reading'), f)) : null;
      for (const id of ids) {
        const { item, far: d } = placeElement(al, m, id, pindex, key, maxDist);
        if (!item) continue; // no geometry: no place along the alignment
        if (d) far.push(`${item.label} (${d.toFixed(1)} m)`); else items.push(item);
      }
    }
  });
  // an element that is already in the set gets its new station, not a second line
  const set = ensureSet();
  set.items = set.items.filter((x) => !x.guid || !items.some((it) => it.guid === x.guid));
  putItems(items, { extra: far.length ? [t('sset.far', { n: far.length, list: far.slice(0, 6).join(', ') })] : [] });
}

/**
 * Recompute (instead of an automatic update when the model changes): elements of the set get the
 * station where they are now; typed stations stay. Elements that are gone are kept and reported.
 */
export function recomputeSet(set) {
  const index = new Map();
  for (const m of viewer.models) for (const id of m.elementIds) { const g = guidOf(m, id); if (g) index.set(g, { m, id }); }
  let moved = 0, missing = 0;
  for (const it of set.items) {
    if (!it.guid) continue;
    const e = index.get(it.guid), box = e?.m.getBox([e.id]);
    if (!e || box.isEmpty()) { missing++; continue; }
    const r = project(set.al, viewer.toIfc(box.getCenter(new THREE.Vector3())));
    if (Math.abs(r.s - it.s) > 1e-3) moved++;
    it.s = r.s; it.st = r.station;
  }
  sortItems(set);
  return { moved, missing };
}
$('#sset-recompute').addEventListener('click', () => {
  if (!cur) return;
  const r = recomputeSet(cur);
  touch();
  renderSet();
  toast(t('sset.recomputed', r), true);
});

$('#sset-csv').addEventListener('click', () => {
  if (!cur) return;
  download(`${cur.name.replace(/[^\w.-]+/g, '_')}.csv`, `\ufeff${stationSetCsv(cur.items, formatStation)}`, 'text/csv');
});
// the series of this set: the 2D drawing dialog for a cross section on its alignment, set preselected (#264)
$('#sset-series').addEventListener('click', () => {
  if (!cur) return;
  const plane = planeFor(cur);
  if (!plane) return toast(t('sset.seriesNoPlane'));
  const set = cur;
  $('#sset-dialog').close();
  openDrawingDialog(plane, set);
});
$('#sset-overview').addEventListener('click', () => { if (cur) { const set = cur; $('#sset-dialog').close(); openSetOverview(set); } });

/** The cross section that shows a set: one on its alignment, preferably one stepping through it. */
function planeFor(set) {
  const on = viewer.planes.filter((p) => p.enabled && p.station?.al === set.al);
  return on.find((p) => p.stepSet === set) || on[0] || null;
}

const OVERVIEW_MAX = 200; // shortcut: every cut is computed up front, fine for masts along a few km; page it if sets get longer
/** Contact sheet of a set (#263): the cut at every station at one scale; a click moves the station section there. */
export async function openSetOverview(set) {
  const plane = planeFor(set);
  if (!plane) return toast(t('sset.seriesNoPlane'));
  if (!set.items.length) return toast(t('sset.empty'));
  const al = set.al, s0 = plane.station.s, items = set.items.slice(0, OVERVIEW_MAX), cuts = [];
  try {
    await withLoading(async (progress) => {
      for (let i = 0; i < items.length; i++) {
        progress(t('ser.progress', { i: i + 1, n: items.length, st: formatStation(items[i].st) }), i / items.length);
        await new Promise((r) => setTimeout(r, 0));
        setStationPlane(plane, al, items[i].s);
        cuts.push(computeSection(viewer, plane, {}));
      }
    });
  } catch (e) {
    console.error(e);
    return toast(t('drw.failed', { error: e.message || e }));
  } finally {
    setStationPlane(plane, al, s0);
    renderPlanes();
  }
  const bounds = seriesBounds(cuts.map((c) => c.bounds));
  const NS = 'http://www.w3.org/2000/svg';
  const thumb = (cut, b) => {
    const svg = document.createElementNS(NS, 'svg');
    if (Number.isFinite(b.minX)) {
      const pad = 0.05 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      svg.setAttribute('viewBox', `${b.minX - pad} ${-b.maxY - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxY - b.minY + 2 * pad}`);
      for (const p of sectionPaths(cut)) {
        const el = document.createElementNS(NS, 'path');
        for (const [k, v] of Object.entries({ d: p.d, fill: p.fill, stroke: p.stroke, 'stroke-width': 1, 'fill-rule': 'evenodd', 'vector-effect': 'non-scaling-stroke' })) el.setAttribute(k, v);
        svg.append(el);
      }
    }
    svg.setAttribute('aria-hidden', 'true');
    return svg;
  };
  const dlg = h('dialog', { class: 'xwide sset-sheet-dialog', 'aria-labelledby': 'sset-sheet-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'sset-sheet-title', text: t('sset.overviewTitle', { name: set.name }) }),
    h('p', { class: 'muted small', text: t('sset.overviewHint') }),
    set.items.length > items.length ? h('p', { class: 'muted small', text: t('sset.overviewMax', { n: items.length }) }) : null,
    h('div', { class: 'sset-sheet' }, items.map((it, i) => {
      const caption = `${formatStation(it.st)}${it.label ? ` · ${it.label}` : ''}`;
      return h('button', { type: 'button', class: 'sset-thumb', title: caption, onclick: () => {
        plane.stepSet = set;
        setStationPlane(plane, al, it.s);
        renderPlanes();
        dlg.close();
      } }, thumb(cuts[i], bounds[i]), h('span', { text: caption }));
    })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

$('#sset-import').addEventListener('click', () => $('#sset-file').click());
$('#sset-file').addEventListener('change', async () => {
  const f = $('#sset-file').files[0];
  $('#sset-file').value = '';
  if (!f) return;
  const text = (await f.text()).replace(/^\ufeff/, '');
  $('#sset-text').value = [$('#sset-text').value.trim(), text].filter(Boolean).join('\n');
  $('#sset-text').dispatchEvent(new Event('change'));
});

// ------------------------------------------------------------------ project
export function setsToJSON() {
  return stationSets.filter((x) => x.al).map((x) => ({ name: x.name, path: x.al.name, drawn: !!x.al.drawn, items: x.items.map(({ s, st, label, guid }) => ({ s, st, label, guid })) }));
}
export function setsFromJSON(list) {
  stationSets.length = 0;
  cur = null;
  const als = [...viewer.models.flatMap((m) => m.alignments || []), ...drawnPaths]; // hidden models too
  for (const x of list || []) {
    const al = als.find((a) => a.name === x.path && !!a.drawn === !!x.drawn);
    if (al) stationSets.push({ name: x.name, al, items: (x.items || []).map((it) => ({ s: it.s, st: it.st, label: it.label || '', guid: it.guid || '' })) });
  }
}

// A replaced model (e.g. after a Python script) brings new alignment objects: its sets move to the
// alignment of the same name; the sets of a removed model go with it (#254).
viewer.addEventListener('modelremoved', ({ model }) => {
  const gone = new Set(model.alignments || []);
  if (!stationSets.some((x) => gone.has(x.al))) return;
  const als = viewer.models.flatMap((m) => m.alignments || []);
  for (let i = stationSets.length - 1; i >= 0; i--) {
    const set = stationSets[i];
    if (!gone.has(set.al)) continue;
    const al = als.find((a) => a.name === set.al.name);
    if (al) {
      set.al = al;
      for (const it of set.items) it.s = sAtStation(al, it.st, it.s);
      sortItems(set);
    } else {
      stationSets.splice(i, 1);
      if (cur === set) cur = null;
    }
  }
  touch();
});
