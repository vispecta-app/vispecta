// The model tree and the classes list (#119): rows, eyes, search and reveal.
import { isSpatialType } from '../model.js';
import { fmtNum, t } from '../i18n.js';
import { $, EYE, EYE_OFF, h, state, viewer } from './core.js';
import { modelTitle } from './browser.js';
import { refreshVisibilityUi, rowClick, rowRegistry, selectionCount, setSelectionVisible, updateSpacesUi } from '../main.js';

// ========================================================================= tree
export const treeRegistry = new Map(); // key -> {row, expand, ids}

export function descendantIds(model, node, out = []) {
  if (model.elementIds.has(node.expressID)) out.push(node.expressID);
  for (const c of node.children || []) descendantIds(model, c, out);
  return out;
}

export function renderTree() {
  treeRegistry.clear();
  for (const k of [...rowRegistry.keys()]) if (k.startsWith('tree:')) rowRegistry.delete(k);
  const root = $('#tree');
  root.replaceChildren();
  const q = $('#tree-search').value.trim();
  if (q) return renderTreeSearch(q);
  if (!viewer.models.length) {
    root.append(h('div', { class: 'empty-hint', text: t('tree.empty') }));
    return;
  }
  const ul = h('ul');
  for (const m of viewer.models) {
    const modelNode = { expressID: -1, children: [m.tree, ...groupBranches(m)] };
    ul.append(treeNode(m, modelNode, { open: true, label: modelTitle(m), rootModel: true }));
  }
  root.append(h('div', { class: 'tree' }, ul));
}

/** Zones, Systems, Groups and Types under a model (#329): virtual nodes, only when the model has them. */
function groupBranches(m) {
  const gr = m.groupings();
  const nodeOf = (id, key, depth) => {
    const sub = depth < 4 ? gr.byId.get(id)?.members : null; // nested systems/groups, guarded against cycles
    return { expressID: id, key: `${key}:${id}`, children: (sub || []).map((x) => nodeOf(x, `${key}:${id}`, depth + 1)) };
  };
  return ['zones', 'systems', 'groups', 'types'].filter((k) => gr[k].length).map((k) => {
    const key = `${m.uid}:br:${k}`;
    return { expressID: -2, key, label: t(`tree.${k}`), cls: '', count: gr[k].length, children: gr[k].map((g) => nodeOf(g.id, key, 0)) };
  });
}

function treeNode(model, node, { open = false, label = null, cls = null, rootModel = false, groupKey = null, groupChildren = null } = {}) {
  const id = node.expressID;
  const children = groupChildren || node.children || [];
  const hasKids = children.length > 0;
  const ids = groupChildren ? groupChildren.flatMap((c) => descendantIds(model, c)) : descendantIds(model, node);

  const caret = h('span', { class: 'caret', text: hasKids ? '▸' : '' });
  const typeName = rootModel ? 'Model' : cls ?? node.cls ?? model.typeName(id);
  const text = label ?? node.label ?? model.label(id);
  const virtual = rootModel || !!groupChildren || id < 0; // no IFC entity of its own
  // every eye says whose it is, and aria-pressed whether it is shown (#200)
  const eye = h('button', { class: 'eye', title: t('tree.toggleVisibility'), 'aria-label': `${t('tree.toggleVisibility')}: ${text}` });
  const row = h('div', { class: `node${rootModel ? ' model-root' : ''}` },
    caret,
    ids.length ? eye : h('span', { class: 'eye' }),
    h('span', { class: 'lbl', text }),
    !virtual && text !== typeName ? h('span', { class: 'cls', text: typeName }) : null,
    groupChildren || node.count ? h('span', { class: 'count', text: String(node.count ?? groupChildren.length) }) : null,
  );
  const li = h('li', {}, row);
  let childUl = null;
  let expanded = false;

  const expand = () => {
    if (!hasKids || expanded) return;
    expanded = true;
    caret.textContent = '▾';
    childUl = h('ul');
    renderChildren(model, node, children, childUl, !!groupChildren);
    li.append(childUl);
    applyTreeSelection();
  };
  const collapse = () => {
    expanded = false;
    caret.textContent = '▸';
    childUl?.remove();
    childUl = null;
  };
  caret.addEventListener('click', (e) => { e.stopPropagation(); expanded ? collapse() : expand(); });
  row.addEventListener('dblclick', (e) => { e.stopPropagation(); const b = model.getBox(ids); if (!b.isEmpty()) viewer.fitBox(b); });
  const key = groupKey ?? node.key ?? (rootModel ? `${model.uid}:model` : `${model.uid}:${id}`);
  const rowKey = `tree:${key}`;
  row.dataset.key = rowKey;
  const entry = { row, expand, ids, eye, model, selfId: virtual ? null : id };
  row.addEventListener('click', (e) => rowClick(e, rowKey, entry, virtual ? null : id));
  eye.addEventListener('click', (e) => {
    e.stopPropagation();
    eyeClick(model, ids, rowKey);
  });
  treeRegistry.set(key, entry);
  rowRegistry.set(rowKey, entry);
  updateEye(treeRegistry.get(key));
  if (open) expand();
  return li;
}

function renderChildren(model, node, children, ul, isGroup) {
  const parentSpatial = !isGroup && node.expressID !== -1 && isSpatialType(model.typeName(node.expressID));
  if (!parentSpatial) {
    // Long lists (e.g. thousands of walls) are rendered 500 rows at a time
    const CHUNK = 500;
    let shown = 0;
    const more = () => {
      const end = Math.min(children.length, shown + CHUNK);
      const frag = document.createDocumentFragment();
      for (; shown < end; shown++) frag.append(treeNode(model, children[shown], { open: node.expressID === -1 && !children[shown].label }));
      ul.append(frag);
      if (shown < children.length) {
        const btn = h('li', {}, h('button', { class: 'link tree-more', text: t('tree.showMore', { n: fmtNum(Math.min(CHUNK, children.length - shown)), rest: fmtNum(children.length - shown) }) }));
        btn.firstChild.addEventListener('click', (e) => { e.stopPropagation(); btn.remove(); more(); applyTreeSelection(); refreshTreeEyes(); });
        ul.append(btn);
      }
    };
    more();
    return;
  }
  // Under spatial nodes: spatial children first, then elements grouped by class
  const groups = new Map();
  for (const c of children) {
    const t0 = model.typeName(c.expressID);
    if (isSpatialType(t0)) ul.append(treeNode(model, c, { open: t0 === 'IfcSite' || t0 === 'IfcBuilding' }));
    else {
      if (!groups.has(t0)) groups.set(t0, []);
      groups.get(t0).push(c);
    }
  }
  for (const [ty, list] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    ul.append(treeNode(model, node, { label: ty, cls: ty, groupChildren: list, groupKey: `${model.uid}:${node.expressID}:cls:${ty}` }));
  }
}

function updateEye(entry) {
  if (!entry?.eye || !entry.ids.length) return;
  const allHidden = entry.ids.every((x) => entry.model.isHidden(x));
  entry.eye.innerHTML = allHidden ? EYE_OFF : EYE;
  entry.eye.classList.toggle('off', allHidden);
  entry.eye.setAttribute('aria-pressed', String(!allHidden));
  entry.row.classList.toggle('dim', allHidden);
}

export function refreshTreeEyes() { for (const e of treeRegistry.values()) updateEye(e); }

export function applyTreeSelection() {
  for (const [m, set] of state.selection) for (const id of set) treeRegistry.get(`${m.uid}:${id}`)?.row.classList.add('selected');
  for (const k of state.treeKeys) rowRegistry.get(k)?.row.classList.add('selected');
}

/** Eye button: on a selected row it applies to the whole selection, otherwise just to that row. */
function eyeClick(model, ids, rowKey) {
  const rowSelected = state.treeKeys.has(rowKey) && selectionCount() > 0;
  if (rowSelected) {
    let allHidden = true;
    for (const [m, set] of state.selection) for (const x of set) if (!m.isHidden(x)) { allHidden = false; break; }
    setSelectionVisible(allHidden);
    return;
  }
  const allHidden = ids.every((x) => model.isHidden(x));
  if (allHidden) model.show(ids); else model.hide(ids);
  refreshVisibilityUi();
}

export function revealInTree(model, id) {
  if ($('#tree-search').value.trim()) return;
  const chain = [];
  let p = model.parent.get(id);
  while (p !== undefined) { chain.unshift(p); p = model.parent.get(p); }
  treeRegistry.get(`${model.uid}:model`)?.expand();
  for (let i = 0; i < chain.length; i++) {
    treeRegistry.get(`${model.uid}:${chain[i]}`)?.expand();
    const next = chain[i + 1] ?? id;
    if (isSpatialType(model.typeName(chain[i])) && !isSpatialType(model.typeName(next))) {
      treeRegistry.get(`${model.uid}:${chain[i]}:cls:${model.typeName(next)}`)?.expand();
    }
  }
  const entry = treeRegistry.get(`${model.uid}:${id}`);
  if (entry) {
    entry.row.classList.add('selected');
    if ($('#tab-tree').classList.contains('active')) entry.row.scrollIntoView({ block: 'nearest' });
  }
}

// Search in the tree
export const searchIndex = new WeakMap(); // model -> {version, items}; weak: a removed model must not stay in memory
function buildIndex(model) {
  const cached = searchIndex.get(model);
  if (cached && cached.version === model.version) return cached.items;
  const out = [];
  const walk = (n) => {
    const line = (() => { try { return model.api.GetLine(model.modelID, n.expressID, false); } catch { return null; } })();
    const name = model.label(n.expressID);
    const cls = model.typeName(n.expressID);
    const guid = line?.GlobalId?.value || '';
    const tag = line?.Tag?.value || '';
    out.push({ id: n.expressID, name, cls, hay: `${name} ${cls} ${guid} ${tag} #${n.expressID}`.toLowerCase() });
    for (const c of n.children || []) walk(c);
  };
  walk(model.tree);
  searchIndex.set(model, { version: model.version, items: out });
  return out;
}

function renderTreeSearch(q) {
  const root = $('#tree');
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const ul = h('ul');
  let total = 0;
  const LIMIT = 500;
  for (const m of viewer.models) {
    for (const item of buildIndex(m)) {
      if (!terms.every((x) => item.hay.includes(x))) continue;
      total++;
      if (total > LIMIT) continue;
      const row = h('div', { class: 'node' },
        h('span', { class: 'caret' }),
        h('span', { class: 'lbl', text: item.name }),
        h('span', { class: 'cls', text: item.cls }),
        viewer.models.length > 1 ? h('span', { class: 'count', text: m.displayName }) : null,
      );
      const ids = m.elementIds.has(item.id) ? [item.id] : [];
      const rowKey = `tree:${m.uid}:${item.id}`;
      row.dataset.key = rowKey;
      const entry = { row, expand: () => {}, ids, model: m, selfId: item.id };
      row.addEventListener('click', (e) => rowClick(e, rowKey, entry, item.id));
      row.addEventListener('dblclick', () => { const b = m.getBox([item.id]); if (!b.isEmpty()) viewer.fitBox(b); });
      treeRegistry.set(`${m.uid}:${item.id}`, entry);
      rowRegistry.set(rowKey, entry);
      ul.append(h('li', {}, row));
    }
  }
  root.append(h('div', { class: 'muted', style: 'padding:0 4px 6px', text: total > LIMIT ? t('tree.resultsLimited', { n: fmtNum(total), limit: LIMIT }) : t('tree.results', { n: fmtNum(total) }) }));
  root.append(h('div', { class: 'tree' }, ul));
  applyTreeSelection();
}

let searchTimer = null;
$('#tree-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderTree, 250);
});

// ====================================================================== classes
export function renderClasses() {
  const root = $('#classes');
  root.replaceChildren();
  for (const k of [...rowRegistry.keys()]) if (k.startsWith('cls:')) rowRegistry.delete(k); // also with no model left: a row keeps its model alive
  if (!viewer.models.length) {
    root.append(h('div', { class: 'empty-hint', text: t('classes.empty') }));
    return;
  }
  for (const m of viewer.models) {
    const ul = h('ul');
    for (const [cls, ids] of [...m.classes].sort((a, b) => a[0].localeCompare(b[0]))) {
      const rowKey = `cls:${m.uid}:${cls}`;
      const allHidden = ids.every((x) => m.isHidden(x));
      const eye = h('button', { class: `eye${allHidden ? ' off' : ''}`, title: t('classes.toggle'), 'aria-label': `${t('classes.toggle')}: ${cls}`, 'aria-pressed': String(!allHidden) });
      eye.innerHTML = allHidden ? EYE_OFF : EYE;
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cls === 'IfcSpace' && !state.spacesVisible && ids.every((x) => m.isHidden(x))) { state.spacesVisible = true; updateSpacesUi(); }
        eyeClick(m, ids, rowKey);
      });
      const row = h('div', { class: `node${allHidden ? ' dim' : ''}`, 'data-key': rowKey }, eye, h('span', { class: 'lbl', text: cls }), h('span', { class: 'count', text: fmtNum(ids.length) }));
      const entry = { row, ids, model: m, selfId: null };
      rowRegistry.set(rowKey, entry);
      if (state.treeKeys.has(rowKey)) row.classList.add('selected');
      row.addEventListener('click', (e) => rowClick(e, rowKey, entry));
      row.addEventListener('dblclick', () => { const b = m.getBox(ids); if (!b.isEmpty()) viewer.fitBox(b); });
      ul.append(h('li', {}, row));
    }
    root.append(h('div', { class: 'tree' }, h('div', { class: 'node model-root' }, h('span', { class: 'lbl', text: modelTitle(m) })), ul));
  }
}

