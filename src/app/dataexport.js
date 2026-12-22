// Data export (#339): one row per element with the columns you choose – attributes, property sets,
// the calculated quantities, GlobalId, and the station and offset on a chosen alignment – as CSV or
// Excel, a steady source for Power BI or Excel dashboards. The column choice is kept in this browser,
// so a re-export has the same shape: a column the models lack stays, empty.
import * as THREE from 'three';
import { t, fmtNum, decimalSign } from '../i18n.js';
import { project } from '../alignment.js';
import { keyLabel } from '../filters.js';
import { guidOf } from '../bcf.js';
import { csvRow } from '../csv.js';
import { writeXlsx } from '../xlsx.js';
import { today } from '../format.js';
import { ICONS, download, h, state, toast, viewer, withLoading } from './core.js';
import { allAlignments, alnLabel } from './sections.js';

const KEY = 'vispecta.dataExport';
const GUID = 'attr:GlobalId'; // not in the property index: read from the model
const DEFAULT = ['attr:Model', GUID, 'attr:Class', 'attr:Name', 'attr:Storey', 'calc:volume'];
const ORDER = { attr: 0, calc: 1, pset: 2 };

const label = (k) => (k === GUID ? 'GlobalId' : keyLabel(k));
const r3 = (v) => Math.round(v * 1000) / 1000;

function saved() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

/** Centres (IFC coordinates) of some elements of a model, in one pass over its geometry. */
function centres(m, ids) {
  const want = new Set(ids), boxes = new Map(), v = new THREE.Vector3();
  m.group.updateMatrixWorld(true);
  for (const b of m.buckets) {
    for (const it of b.items) {
      if (!want.has(it.id)) continue;
      let bb = boxes.get(it.id);
      if (!bb) boxes.set(it.id, (bb = new THREE.Box3()));
      for (let k = it.start; k < it.start + it.count; k++) {
        const vi = b.index[k] * 3;
        bb.expandByPoint(v.set(b.positions[vi], b.positions[vi + 1], b.positions[vi + 2]).applyMatrix4(m.group.matrixWorld));
      }
    }
  }
  return new Map([...boxes].map(([id, bb]) => [id, viewer.toIfc(bb.getCenter(new THREE.Vector3()))]));
}

/** {header, rows}: one row per element [model, id], one column per index key, then station and offset on al. */
export function dataTable(list, keys, al = null) {
  const header = keys.map(label);
  if (al) header.push(`${t('aln.station')} (m) ${al.name}`, `${t('aln.offset')} (m)`);
  const at = new Map();
  if (al) {
    const per = new Map();
    for (const [m, id] of list) { if (!per.has(m)) per.set(m, []); per.get(m).push(id); }
    for (const [m, ids] of per) at.set(m, centres(m, ids));
  }
  const rows = list.map(([m, id]) => {
    const d = m._pindex?.data.get(id) || {};
    const row = keys.map((k) => (k === GUID ? guidOf(m, id) : d[k] ?? null));
    if (al) {
      const p = at.get(m)?.get(id);
      const r = p ? project(al, { x: p.x, y: p.y, z: p.z }) : null;
      row.push(r ? r3(r.station) : null, r ? r3(r.offset) : null);
    }
    return row;
  });
  return { header, rows };
}

/** ctx: {ensureIndex(), filterMatches() -> Map(model -> [ids])} */
export async function openDataExport(ctx) {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  await ctx.ensureIndex();
  const keep = saved();
  let keys = (keep.keys?.length ? keep.keys : DEFAULT).slice();

  const scope = h('select', { id: 'dx-scope' },
    h('option', { value: 'visible', text: t('qto.scopeVisible') }),
    h('option', { value: 'selection', text: t('qto.scopeSelection'), selected: state.selection.size > 0 }),
    h('option', { value: 'filter', text: t('dx.scopeFilter') }));
  const modelBoxes = viewer.models.map((m) => h('input', { type: 'checkbox', checked: true }));
  const alns = allAlignments();
  const alSel = h('select', { id: 'dx-aln' }, h('option', { value: '', text: t('dx.noStation') }),
    alns.map((a, i) => h('option', { value: String(i), text: alnLabel(a), selected: a.name === keep.al })));
  const count = h('span', { class: 'muted small' });
  const search = h('input', { type: 'search', id: 'dx-search', placeholder: t('dx.search'), 'aria-label': t('dx.search') });
  const list = h('div', { class: 'dx-cols', id: 'dx-cols' });

  // every key of the loaded models, the chosen ones first in their order (a remembered one the models lack too)
  const all = new Set(keys);
  const rest = new Set([GUID]);
  for (const m of viewer.models) for (const k of m._pindex?.keys.keys() || []) rest.add(k);
  const sorted = [...rest].filter((k) => !all.has(k))
    .sort((a, b) => (ORDER[a.split(':')[0]] ?? 3) - (ORDER[b.split(':')[0]] ?? 3) || label(a).localeCompare(label(b)));
  const boxes = new Map();
  for (const k of [...keys, ...sorted]) {
    const cb = h('input', { type: 'checkbox', checked: keys.includes(k), value: k });
    cb.addEventListener('change', () => {
      keys = cb.checked ? [...keys, k] : keys.filter((x) => x !== k);
      showCount();
    });
    boxes.set(k, h('label', { class: 'chk', title: k }, cb, ` ${label(k)}`));
  }
  list.append(...boxes.values());
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    for (const [k, el] of boxes) el.hidden = !!q && !`${k} ${label(k)}`.toLowerCase().includes(q);
  });
  const showCount = () => { count.textContent = t('dx.chosen', { n: keys.length }); };
  showCount();

  function elements() {
    const on = new Set(viewer.models.filter((m, i) => modelBoxes[i].checked));
    const out = [];
    if (scope.value === 'filter') {
      for (const [m, ids] of ctx.filterMatches()) if (on.has(m)) for (const id of ids) out.push([m, id]);
      return out;
    }
    for (const m of on) {
      if (scope.value === 'selection') for (const id of state.selection.get(m) || []) out.push([m, id]);
      else if (m.visible) for (const id of m.elementIds) if (!m.hidden.has(id)) out.push([m, id]);
    }
    return out;
  }

  async function run(fmt) {
    if (!keys.length) return toast(t('dx.noColumns'));
    const els = elements();
    if (!els.length) return toast(t('dx.noElements'));
    const al = alSel.value === '' ? null : alns[+alSel.value];
    try { localStorage.setItem(KEY, JSON.stringify({ keys, al: al?.name || '' })); } catch { /* ignore */ }
    let tb;
    await withLoading(async (progress) => {
      progress(t('dx.making', { n: fmtNum(els.length) }), 0);
      await new Promise((r) => setTimeout(r, 0));
      tb = dataTable(els, keys, al);
    });
    const file = `elements-${today()}`;
    if (fmt === 'xlsx') {
      download(`${file}.xlsx`, writeXlsx([{ name: t('dx.sheet'), rows: [tb.header, ...tb.rows] }], { title: t('dx.title') }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } else {
      const dec = decimalSign();
      download(`${file}.csv`, `﻿${[tb.header, ...tb.rows].map((r) => csvRow(r, dec)).join('\r\n')}\r\n`, 'text/csv;charset=utf-8');
    }
    toast(t('dx.done', { n: fmtNum(tb.rows.length), cols: tb.header.length }), true);
  }

  document.getElementById('data-export-dialog')?.remove();
  const dialog = h('dialog', { id: 'data-export-dialog', class: 'wide', 'aria-labelledby': 'dx-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'dx-title', text: t('dx.title') }),
    h('p', { class: 'muted small', text: t('dx.intro') }),
    h('label', { class: 'field' }, h('span', { text: t('qto.scope') }), scope),
    viewer.models.length > 1 ? h('div', { class: 'field' }, h('span', { text: t('dx.models') }),
      h('div', { class: 'dx-models' }, viewer.models.map((m, i) => h('label', { class: 'chk' }, modelBoxes[i], ` ${m.displayName}`)))) : null,
    h('label', { class: 'field' }, h('span', { text: t('dx.station') }), alSel),
    h('div', { class: 'field' }, h('span', { text: t('dx.columns') }), search, list, count),
    h('div', { class: 'dialog-btns' },
      h('button', { class: 'btn', id: 'dx-csv', text: 'CSV', onclick: () => run('csv') }),
      h('button', { class: 'btn primary', id: 'dx-xlsx', text: 'Excel', onclick: () => run('xlsx') })));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
