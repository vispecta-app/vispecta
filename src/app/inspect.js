// Entity inspector (#342): the raw IFC instance as a tree (explicit attributes plain, inverse ones in
// italics, every reference expandable), its STEP line and path up to the project, who references
// it, and a search by #id, GlobalId or class. Opened from the right-click menu and the model card.
// Also the model statistics on the model card and the material layer drawing in the properties panel.
import { t, fmtNum } from '../i18n.js';
import { fmtValue } from '../ifc.js';
import { classOf, entity, findEntities, instancePath, modelStats, pathText, usersOf } from '../inspect.js';
import { $, addCloseX, h, toast, viewer } from './core.js';

const MAX = 200; // rows shown of a long list (results, users, a list of references)
const isRef = (v) => v && typeof v === 'object' && v.type === 5 && typeof v.value === 'number';
const copy = (text) => { navigator.clipboard?.writeText(text); toast(t('ctx.copied', { text: text.length > 80 ? `${text.slice(0, 80)}…` : text }), true); };

let dialog = null;

/** Opens the inspector on model (an IfcModel) at instance id (null: only the search). */
export function openInspector(model, id = null) {
  dialog?.remove();
  let current = model;
  const models = viewer.models.filter((m) => m.api);
  const modelSel = h('select', { id: 'insp-model', 'aria-label': t('csv.model') }, models.map((m, i) => h('option', { value: String(i), text: m.displayName, selected: m === model })));
  const query = h('input', { type: 'search', id: 'insp-query', placeholder: t('insp.query'), 'aria-label': t('insp.query') });
  const results = h('div', { class: 'insp-results', 'aria-live': 'polite' });
  const view = h('div', { class: 'insp-view' });

  /** A list of instances to pick from (search results, users). */
  function showList(head, rows) {
    results.replaceChildren(h('div', { class: 'muted small', text: head }),
      h('ul', { class: 'insp-list' }, rows.slice(0, MAX).map((r) => h('li', {}, h('button', { class: 'link', text: `#${r.id} ${r.cls}${r.attr ? ` · ${r.attr}` : ''}`, onclick: () => show(r.id) })))),
      rows.length > MAX ? h('div', { class: 'muted small', text: t('insp.more', { n: fmtNum(rows.length - MAX) }) }) : null);
  }

  function find() {
    const ids = findEntities(current, query.value);
    if (ids.length === 1) { results.replaceChildren(); show(ids[0]); return; }
    showList(ids.length ? t('insp.found', { n: fmtNum(ids.length) }) : t('insp.none'), ids.map((x) => ({ id: x, cls: classOf(current, x) })));
  }

  function findUsers(id) {
    const all = usersOf(current, id);
    const attrs = [...new Set(all.map((u) => u.attr))].sort();
    const head = t('insp.usersOf', { id, n: fmtNum(all.length) });
    showList(head, all);
    if (attrs.length > 1) {
      // optionally by attribute: e.g. only RelatedObjects, or only the Representation of a product
      const sel = h('select', { 'aria-label': t('insp.byAttr') }, h('option', { value: '', text: t('insp.anyAttr') }), attrs.map((a) => h('option', { value: a, text: a })));
      sel.addEventListener('change', () => { showList(head, sel.value ? all.filter((u) => u.attr === sel.value) : all); results.prepend(sel); sel.focus(); });
      results.prepend(sel);
    }
  }

  function show(id) {
    const e = entity(current, id);
    if (!e) { view.replaceChildren(h('div', { class: 'muted', text: t('insp.none') })); return; }
    const path = instancePath(current, id);
    view.replaceChildren(
      h('div', { class: 'insp-head' }, h('b', { text: `#${e.id} ${e.cls}` }),
        h('button', { class: 'btn xs', text: t('insp.users'), onclick: () => findUsers(id) }),
        h('button', { class: 'btn xs', text: t('insp.copyPath'), onclick: () => copy(pathText(current, path)) }),
        h('button', { class: 'btn xs', text: t('insp.copyStep'), onclick: () => copy(e.step) })),
      h('nav', { class: 'insp-path', 'aria-label': t('insp.path') }, path.flatMap((p, i) => [i ? ' › ' : null,
        p === id ? h('span', { text: `${classOf(current, p)} #${p}` }) : h('button', { class: 'link', text: `${classOf(current, p)} #${p}`, onclick: () => show(p) })]).filter(Boolean)),
      h('code', { class: 'insp-step', text: e.step }),
      h('div', { class: 'muted small', text: t('insp.legend') }),
      attrList(e));
  }

  /** The attributes of an instance; a reference opens into its own attributes when expanded. */
  function attrList(e) {
    return h('ul', { class: 'insp-tree' }, e.attrs.map((a) => h('li', { class: a.inverse ? 'inv' : '' }, valueNode(a.name, a.value))));
  }

  function valueNode(name, v) {
    if (isRef(v)) return refNode(name, v.value);
    if (Array.isArray(v) && v.some(isRef)) {
      const refs = v.flat(4).filter(isRef);
      const d = h('details', {}, h('summary', {}, h('span', { class: 'k', text: name }), ` (${fmtNum(refs.length)})`));
      d.addEventListener('toggle', () => {
        if (!d.open || d.dataset.filled) return;
        d.dataset.filled = '1';
        d.append(h('ul', { class: 'insp-tree' }, refs.slice(0, MAX).map((r, i) => h('li', {}, refNode(`[${i}]`, r.value)))),
          refs.length > MAX ? h('div', { class: 'muted small', text: t('insp.more', { n: fmtNum(refs.length - MAX) }) }) : null);
      });
      return d;
    }
    const s = v === null || v === undefined ? '$' : fmtValue(v);
    return h('span', {}, h('span', { class: 'k', text: name }), ' ', h('span', { class: 'v', text: s }));
  }

  function refNode(name, id) {
    const d = h('details', {}, h('summary', {}, h('span', { class: 'k', text: name }), ' ', h('span', { class: 'v', text: `#${id} ${classOf(current, id)}` })));
    d.addEventListener('toggle', () => {
      if (!d.open || d.dataset.filled) return;
      d.dataset.filled = '1';
      const e = entity(current, id);
      if (e) d.append(h('button', { class: 'link small', text: t('insp.open', { id }), onclick: () => show(id) }), attrList(e));
    });
    return d;
  }

  modelSel.addEventListener('change', () => { current = models[+modelSel.value] || current; results.replaceChildren(); view.replaceChildren(); });
  // the tree with the keyboard (as #199): each reference is a <details>, so Tab, Enter and Space and screen
  // readers work as they do; arrows move between the open rows, Right/Left open and close (or go to the parent)
  view.addEventListener('keydown', (ev) => {
    const s = ev.target.closest?.('summary');
    if (!s || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const d = s.parentElement;
    const list = [...view.querySelectorAll('summary')].filter((x) => x.getClientRects().length);
    const i = list.indexOf(s);
    let next = null;
    if (ev.key === 'ArrowDown') next = list[i + 1];
    else if (ev.key === 'ArrowUp') next = list[i - 1];
    else if (ev.key === 'ArrowRight') { if (!d.open) d.open = true; else next = list[i + 1]; }
    else if (ev.key === 'ArrowLeft') { if (d.open) d.open = false; else next = d.parentElement.closest('details')?.querySelector(':scope > summary'); }
    else return;
    ev.preventDefault();
    next?.focus();
  });
  query.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); find(); } });

  dialog = h('dialog', { id: 'inspect-dialog', 'aria-labelledby': 'inspect-dialog-title' },
    h('h2', { id: 'inspect-dialog-title', text: t('insp.title') }),
    h('div', { class: 'insp-search' }, models.length > 1 ? modelSel : null, query, h('button', { class: 'btn sm', text: t('insp.find'), onclick: find })),
    results, view);
  dialog.addEventListener('close', () => { dialog?.remove(); dialog = null; });
  document.body.append(dialog);
  addCloseX(dialog);
  dialog.showModal();
  if (id != null) show(id);
  (id != null ? $('.insp-head button', dialog) : query)?.focus();
}

/** Model statistics on a model card: filled when opened (counting every line takes a moment). */
export function statsDetails(m) {
  const d = h('details', { class: 'model-stats' }, h('summary', { text: t('insp.stats') }));
  d.addEventListener('toggle', () => {
    if (!d.open || d.dataset.filled) return;
    d.dataset.filled = '1';
    const s = modelStats(m);
    const ms = (x) => `${fmtNum(Math.round(x))} ms`;
    const row = (k, v) => h('tr', {}, h('td', { text: k }), h('td', { text: v }));
    d.append(
      h('table', { class: 'props' }, h('tbody', {},
        row(t('insp.entities'), fmtNum(s.lines)), row(t('insp.elements'), fmtNum(s.elements)), row(t('insp.triangles'), fmtNum(s.triangles)),
        ...Object.entries(s.times).map(([k, v]) => row(`${t('insp.time')}: ${t(`insp.stage.${k}`)}`, ms(v))))),
      h('details', {}, h('summary', { text: t('insp.classes', { n: fmtNum(s.classes.length) }) }),
        h('table', { class: 'props' }, h('tbody', {}, s.classes.map(([c, n]) => row(c, fmtNum(n)))))),
      h('button', { class: 'btn xs', text: t('insp.title'), onclick: () => openInspector(m) }));
  });
  return d;
}

/** The layers of an IfcMaterialLayerSetUsage: a cross-section drawing and a table (#342). */
export function layersView(u) {
  const total = u.layers.reduce((s, l) => s + l.thickness, 0) || 1;
  const W = 240, H = 60, colors = ['#c9b18b', '#9fb7c9', '#d6d0c4', '#a9c29b', '#c7a2a2', '#b8aed1'];
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = el('svg', { viewBox: `-4 -4 ${W + 8} ${H + 8}`, class: 'layer-svg', role: 'img', 'aria-label': t('insp.layers') });
  // offsets across the wall (or slab) from left to right; the dashed line is the reference line
  const lo = Math.min(u.offset, u.offset + u.sense * total);
  const x = (o) => ((o - lo) / total) * W;
  u.layers.forEach((l, i) => {
    const a = x(l.offset), b = x(l.offset + u.sense * l.thickness);
    svg.append(el('rect', { x: Math.min(a, b), y: 0, width: Math.abs(b - a), height: H, fill: colors[i % colors.length], stroke: '#555', 'stroke-width': 0.5 }));
  });
  if (0 >= lo && 0 <= lo + total) svg.append(el('line', { x1: x(0), x2: x(0), y1: -4, y2: H + 4, stroke: 'currentColor', 'stroke-dasharray': '3 2' }));
  return h('div', { class: 'layers' }, svg,
    h('table', { class: 'props layer-table' },
      h('thead', {}, h('tr', {}, ['#', t('csv.name'), t('insp.thickness'), t('mat.material'), t('insp.offset')].map((c) => h('th', { text: c })))),
      h('tbody', {}, u.layers.map((l, i) => h('tr', {}, h('td', { text: String(i + 1) }), h('td', { text: l.name || '—' }), h('td', { text: fmtNum(l.thickness) }), h('td', { text: l.material || '—' }), h('td', { text: fmtNum(l.offset) }))))),
    h('div', { class: 'muted small', text: t('insp.layersNote', { dir: u.direction || '?' }) }));
}
