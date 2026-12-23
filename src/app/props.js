// The properties panel (#119): attributes, property sets, quantities, editing and search.
import { KIND_TYPES } from '../model.js';
import { fmtNum, t } from '../i18n.js';
import { layersView } from './inspect.js';
import { $, $$, ICONS, h, state, toast, viewer } from './core.js';
import { renderModels } from './browser.js';
import { openCopyPset } from './copypset.js';
import { boreholePanel } from './geotech.js';
import { boreholeOf } from '../geotech.js';
import { descendantIds, renderTree, revealInTree, searchIndex } from './tree.js';
import { history, select, selectionCount, setEditMode } from '../main.js';
import { openStdPset } from './stdpset.js';
import { openReclass } from './reclass.js';

// =================================================================== properties
let propsToken = 0;
export async function renderProps({ keepScroll = false } = {}) {
  const token = ++propsToken;
  const root = $('#props');
  const scroll = root.scrollTop;
  const count = selectionCount();
  if (!state.active && !count) {
    root.replaceChildren(h('div', { class: 'empty-hint', text: t('props.empty') }));
    return;
  }

  const parts = [];
  if (count > 1 || !state.active) {
    const byClass = new Map();
    for (const [m, set] of state.selection) for (const id of set) {
      const ty = m.typeName(id);
      byClass.set(ty, (byClass.get(ty) || 0) + 1);
    }
    parts.push(h('div', { class: 'prop-head' },
      h('div', { class: 'cls', text: t('props.selection') }),
      h('div', { class: 'name', text: t('props.nSelected', { n: fmtNum(count) }) }),
      h('ul', { class: 'multi-list' }, [...byClass].sort((a, b) => b[1] - a[1]).map(([ty, n]) => h('li', {}, h('span', { text: ty }), h('span', { class: 'muted', text: fmtNum(n) })))),
    ));
    parts.push(selectionTotals());
  }

  if (state.editMode && count > 0) parts.push(...batchForm());
  else if (!state.editMode && count > 1) {
    parts.push(h('button', { class: 'btn sm hint-btn', onclick: () => setEditMode(true), text: t('props.editHint') }));
  }

  if (state.active) {
    const { model, id } = state.active;
    let data;
    try {
      data = await model.getElementData(id);
    } catch (e) {
      console.error(e);
      parts.push(h('div', { class: 'empty-hint', text: t('props.readFailed', { error: e.message }) }));
    }
    if (token !== propsToken) return;
    if (data) {
      // both labels share one cell, so the button keeps its width; "Copied" with a check goes back after 1.5 s (#223)
      const guidBtn = h('button', { class: 'swap-btn guid-copy', onclick: () => {
        navigator.clipboard?.writeText(data.guid);
        guidBtn.classList.add('done');
        clearTimeout(guidBtn.timer);
        guidBtn.timer = setTimeout(() => guidBtn.classList.remove('done'), 1500);
      } }, h('span', { text: t('props.copy') }), h('span', { html: ICONS.check }, t('props.copied')));
      parts.push(h('div', { class: 'prop-head' },
        h('div', { class: 'cls', text: data.cls }),
        h('div', { class: 'name', text: data.name || `#${id}` }),
        data.guid ? h('div', { class: 'guid' }, h('span', { text: data.guid }), guidBtn) : null,
        viewer.models.length > 1 ? h('div', { class: 'muted', text: model.name }) : null,
      ));
      // a borehole, or a layer of one: its log (#374)
      const bh = boreholeOf(model, id);
      if (bh !== null) parts.push(boreholePanel(model, bh, id, (l) => { select(model, [l], { activeId: l }); revealInTree(model, l); }));
      for (const sec of data.sections) parts.push(renderSection(model, id, sec));
    }
  }
  if (token !== propsToken) return;
  root.replaceChildren(...parts.filter(Boolean));
  filterProps();
  if (keepScroll) root.scrollTop = scroll;
}

/** Runs an edit, reports errors and refreshes the UI. */
async function commitEdit(model, fn, { refreshTree = false } = {}) {
  try {
    const result = await fn();
    searchIndex.delete(model);
    renderModels();
    if (refreshTree) renderTree();
    await renderProps({ keepScroll: true });
    history.commit(); // the edit is one undo step (#343), also when it took longer than the settle time
    return result;
  } catch (e) {
    console.error(e);
    toast(e.message || String(e));
    await renderProps({ keepScroll: true });
    return null;
  }
}

function kindSelect(value = 'text') {
  return h('select', { class: 'kind' }, Object.keys(KIND_TYPES).map((k) => h('option', { value: k, text: t(`kind.${k}`), selected: k === value })));
}

function valueInput(meta) {
  const vt = String(meta.valueType || '').toUpperCase();
  if (vt === 'IFCBOOLEAN' || vt === 'IFCLOGICAL') {
    const sel = h('select', {},
      h('option', { value: 'true', text: t('val.true'), selected: meta.raw === 'true' }),
      h('option', { value: 'false', text: t('val.false'), selected: meta.raw === 'false' }),
      meta.raw === '' ? h('option', { value: '', text: '—', selected: true }) : null);
    return sel;
  }
  return h('input', { type: 'text', value: meta.raw ?? '' });
}

function renderSection(model, elementId, sec) {
  const tbody = h('tbody');
  const editing = state.editMode;
  for (const [k, v, meta] of sec.rows) {
    const valueCell = h('td');
    if (meta?.link !== undefined) {
      const a = h('a', { text: v });
      a.addEventListener('click', () => {
        const node = findNode(model.tree, meta.link);
        const ids = meta.ids ?? (node ? descendantIds(model, node) : []);
        select(model, ids.length ? ids : [meta.link], { activeId: meta.link });
        revealInTree(model, meta.link);
      });
      valueCell.append(a);
    } else if (editing && meta?.attr) {
      const input = h('input', { type: 'text', value: v });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = v; input.blur(); } });
      input.addEventListener('change', () => commitEdit(model, () => model.setAttribute(elementId, meta.attr, input.value), { refreshTree: meta.attr === 'Name' }));
      valueCell.append(input);
    } else if (editing && meta?.propId) {
      const input = valueInput(meta);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
      input.addEventListener('change', () => commitEdit(model, () => model.setPropertyValue(meta.propId, input.value)));
      const del = h('button', { class: 'icon-btn', title: t('edit.removeProp'), html: ICONS.close });
      del.addEventListener('click', () => {
        if (!confirm(t('edit.removePropConfirm', { name: k }))) return;
        commitEdit(model, () => model.removeProperty(sec.psetId, meta.propId));
      });
      valueCell.append(h('div', { class: 'edit-cell' }, input, del));
    } else valueCell.textContent = v;
    tbody.append(h('tr', { 'data-k': k.toLowerCase(), 'data-v': String(v).toLowerCase() }, h('td', { text: k }), valueCell));
  }

  if (editing && sec.psetId) {
    const name = h('input', { type: 'text', placeholder: t('edit.propName') });
    const value = h('input', { type: 'text', placeholder: t('edit.value') });
    const kind = kindSelect();
    const add = h('button', { class: 'btn sm primary', text: t('edit.add') });
    add.addEventListener('click', () => commitEdit(model, () => model.addProperty(sec.psetId, name.value.trim(), value.value, kind.value)));
    tbody.append(h('tr', { class: 'add-row', 'data-k': '', 'data-v': '' }, h('td', {}, name), h('td', {}, h('div', { class: 'edit-cell' }, value, kind, add))));
  }

  let badge = String(sec.rows.length);
  let warn = null;
  if (sec.isType && editing && sec.psetId) warn = t('edit.typeShared');
  else if (sec.shared > 1) {
    badge = `${sec.rows.length} · ${t('props.sharedBy', { n: sec.shared })}`;
    if (editing && sec.psetId) warn = t('edit.sharedWarn', { n: sec.shared });
  }
  // copy the property set to other objects – the project, a site, the selection … (edit mode)
  const copy = editing && sec.psetId
    ? h('button', { class: 'icon-btn sec-copy', html: ICONS.copy, title: t('cp.button'), 'aria-label': t('cp.button'), onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      openCopyPset({ model, elementId, psetId: sec.psetId, name: sec.psetName || sec.title, count: sec.rows.length }, commitEdit);
    } })
    : null;
  return h('details', { class: `sec${sec.kind === 'qto' ? ' qto' : ''}${sec.kind === 'calc' ? ' calc' : ''}`, open: sec.open },
    h('summary', {}, h('span', { text: sec.title }), h('span', { class: 'badge', text: badge }), copy),
    warn ? h('div', { class: 'warn', text: warn }) : null,
    sec.note ? h('div', { class: 'sec-note', text: sec.note }) : null,
    h('table', { class: 'props' }, tbody),
    sec.layers ? layersView(sec.layers) : null,
  );
}

/** Sums of the calculated quantities of the selected elements. */
function selectionTotals() {
  const tot = { count: 0, volume: 0, area: 0, planArea: 0, length: 0 };
  for (const [m, set] of state.selection) {
    const r = m.sumQuantities(set);
    for (const k of Object.keys(tot)) tot[k] += r[k];
  }
  if (!tot.count) return null;
  const f = (v, d = 3) => v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const tbody = h('tbody', {}, [
    [t('q.volume'), `${f(tot.volume)} m³`],
    [t('q.area'), `${f(tot.area, 2)} m²`],
    [t('q.planArea'), `${f(tot.planArea, 2)} m²`],
    [t('q.lengthSum'), `${f(tot.length)} m`],
  ].map(([k, v]) => h('tr', { 'data-k': k.toLowerCase(), 'data-v': v.toLowerCase() }, h('td', { text: k }), h('td', { text: v }))));
  return h('details', { class: 'sec calc', open: true },
    h('summary', {}, h('span', { text: t('q.totals') }), h('span', { class: 'badge', text: t('q.count', { n: fmtNum(tot.count) }) })),
    h('div', { class: 'sec-note', text: t('q.note') }),
    h('table', { class: 'props' }, tbody));
}

/** Form for setting a property on all selected elements, and the button for a standard set (#343). */
function batchForm() {
  const count = selectionCount();
  const pset = h('input', { type: 'text', placeholder: 'Pset_…', list: 'pset-names' });
  const prop = h('input', { type: 'text', placeholder: t('edit.propName') });
  const value = h('input', { type: 'text', placeholder: t('edit.value') });
  const kind = kindSelect();
  const apply = h('button', { class: 'btn primary sm', text: t('edit.applyTo', { n: fmtNum(count) }) });
  const datalist = h('datalist', { id: 'pset-names' }, ['Pset_WallCommon', 'Pset_DoorCommon', 'Pset_WindowCommon', 'Pset_SlabCommon', 'Pset_BeamCommon', 'Pset_ColumnCommon', 'Pset_SpaceCommon'].map((n) => h('option', { value: n })));
  apply.addEventListener('click', async () => {
    const psetName = pset.value.trim();
    const propName = prop.value.trim();
    if (!psetName || !propName) return toast(t('err.nameRequired'));
    let total = { edited: 0, added: 0, created: 0, others: 0 };
    for (const [m, set] of state.selection) {
      const r = await commitEdit(m, () => m.setPropertyOnElements([...set], psetName, propName, value.value, kind.value));
      if (!r) return;
      for (const k of Object.keys(total)) total[k] += r[k];
    }
    toast(t('edit.batchDone', total) + (total.others ? ` ${t('edit.batchOthers', { n: total.others })}` : ''), true);
  });
  return [h('details', { class: 'batch', open: count > 1 || !state.active },
    h('summary', { class: 'batch-title', text: t('edit.batchTitle', { n: fmtNum(count) }) }),
    h('div', { class: 'batch-grid' },
      h('label', { text: t('edit.pset') }), pset,
      h('label', { text: t('edit.propName') }), prop,
      h('label', { text: t('edit.value') }), h('div', { class: 'edit-cell' }, value, kind)),
    datalist,
    h('div', { class: 'batch-foot' }, h('span', { class: 'muted small', text: t('edit.batchHelp') }), apply),
  ), h('div', { class: 'batch-more' },
    h('button', { class: 'btn sm', id: 'std-pset-btn', onclick: () => openStdPset(commitEdit), text: t('sp.button') }),
    h('button', { class: 'btn sm', id: 'reclass-btn', onclick: openReclass, text: t('rc.button') }))];
}

function findNode(node, id) {
  if (node.expressID === id) return node;
  for (const c of node.children || []) { const r = findNode(c, id); if (r) return r; }
  return null;
}

function filterProps() {
  const q = $('#prop-search').value.trim().toLowerCase();
  for (const sec of $$('#props details.sec')) {
    let any = false;
    const titleHit = q && sec.querySelector('summary').textContent.toLowerCase().includes(q);
    for (const tr of $$('tr', sec)) {
      const hit = !q || titleHit || tr.dataset.k.includes(q) || tr.dataset.v.includes(q);
      tr.hidden = !hit;
      any ||= hit;
    }
    sec.hidden = !any;
    if (q && any) sec.open = true;
  }
}
$('#prop-search').addEventListener('input', filterProps);
