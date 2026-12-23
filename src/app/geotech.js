// Geotechnical strata (#374): colour the IfcGeotechnicalStratum elements per soil type (a property
// of the user's choice), see through them (boreholes and the track stay visible) and read the volume
// per type. Volumes inside a station range, the section box or a drawn area come from the quantity
// takeoff, opened for the strata only.
import * as THREE from 'three';
import { t, fmtNum } from '../i18n.js';
import { CATEGORICAL, keyLabel } from '../filters.js';
import { boreholeLog, isModelStratum, strataGroups, strataKeys } from '../geotech.js';
import { $, ICONS, h, toast, viewer } from './core.js';

let key = 'attr:Name', opacity = 0.6, groups = [];

const m2 = (v) => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const vol = (v) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

function apply() {
  groups.forEach((g, i) => {
    g.color = CATEGORICAL[i % CATEGORICAL.length];
    for (const [m, ids] of g.ids) { m.setElementColor(ids, g.color); m.setElementOpacity(ids, opacity); }
  });
}

function reset() {
  for (const g of groups) for (const [m, ids] of g.ids) { m.setElementColor(ids, null); m.setElementOpacity(ids, 1); }
}

/** ctx: {ensureIndex(), setSelection(Map), qto({only, onlyText, group1})} */
export async function openGeotech(ctx) {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  await ctx.ensureIndex();
  const keys = strataKeys(viewer.models);
  if (!keys.length) return toast(t('geo.none'));
  if (!keys.includes(key)) key = keys[0];
  reset();
  groups = strataGroups(viewer.models, key);
  apply();
  let dlg = $('#geotech');
  if (!dlg?.open) {
    dlg?.remove(); // just closed: its close event, which removes it, may not have run yet
    // not modal: the 3D view stays usable beside it
    dlg = h('dialog', { id: 'geotech', class: 'geo', 'aria-labelledby': 'geo-title' });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') dlg.close(); });
    dlg.addEventListener('close', (e) => e.target.remove());
    document.body.append(dlg);
    dlg.show();
  }
  render(dlg, ctx, keys);
}

function render(dlg, ctx, keys) {
  const sel = h('select', { class: 'sm', id: 'geo-key' }, keys.map((k) => h('option', { value: k, text: keyLabel(k), selected: k === key })));
  sel.addEventListener('change', () => { reset(); key = sel.value; groups = strataGroups(viewer.models, key); apply(); render(dlg, ctx, keys); });
  const op = h('input', { type: 'range', id: 'geo-opacity', min: '5', max: '100', step: '5', value: String(Math.round(opacity * 100)) });
  op.addEventListener('change', () => { opacity = +op.value / 100; apply(); });
  const total = groups.reduce((a, g) => ({ count: a.count + g.count, volume: a.volume + g.volume }), { count: 0, volume: 0 });
  const rows = groups.map((g) => {
    const tr = h('tr', { title: t('qto.rowTitle') },
      h('td', {}, h('span', { class: 'swatch-dot', style: `background:${hex(g.color)}` }), ' ', g.label || t('qto.unset')),
      h('td', { class: 'num', text: fmtNum(g.count) }), h('td', { class: 'num', text: vol(g.volume) }));
    tr.addEventListener('click', () => ctx.setSelection(g.ids));
    return tr;
  });
  dlg.replaceChildren(
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'geo-title', text: t('geo.title') }),
    h('p', { class: 'muted small', text: t('geo.intro') }),
    h('div', { class: 'qto-controls' },
      h('label', { class: 'field' }, h('span', { text: t('geo.key') }), sel),
      h('label', { class: 'field' }, h('span', { text: t('geo.opacity') }), op)),
    h('div', { class: 'qto-wrap' }, h('table', { class: 'qto-table', id: 'geo-table' },
      h('thead', {}, h('tr', {}, h('th', { text: keyLabel(key) }), h('th', { class: 'num', text: t('qto.count') }), h('th', { class: 'num', text: `${t('q.volume')} (m³)` }))),
      h('tbody', {}, rows),
      h('tfoot', {}, h('tr', {}, h('td', { text: t('qto.total') }), h('td', { class: 'num', text: fmtNum(total.count) }), h('td', { class: 'num', text: vol(total.volume) }))))),
    h('div', { class: 'dialog-btns' },
      h('button', { class: 'btn', text: t('flt.resetColors'), onclick: () => { reset(); dlg.close(); } }),
      h('button', { class: 'btn primary', id: 'geo-range', text: t('geo.range'),
        onclick: () => ctx.qto({ only: (d, m, id) => isModelStratum(m, id, d), onlyText: t('geo.qtoNote'), group1: key }) })));
}

/**
 * The log of borehole bh as a column (properties panel): one band per layer, as high as the layer
 * (at least one text line), in its colour in the 3D view; activeId is marked, pick(id) selects a layer.
 * Null when the borehole has no parts with geometry.
 */
export function boreholePanel(model, bh, activeId, pick) {
  const zOf = (id) => {
    const b = model.getBox([id]);
    return b.isEmpty() ? null : [viewer.toIfc(b.min).z, viewer.toIfc(b.max).z];
  };
  const log = boreholeLog(model, bh, zOf);
  if (!log) return null;
  const color = (id) => new THREE.Color(model.elementColor.get(id) ?? model.itemsOf(id)[0]?.[0].color ?? 0x999999).getHexString();
  return h('section', { class: 'bh-log', 'aria-label': t('geo.log') },
    h('div', { class: 'bh-head' }, h('strong', { text: `${t('geo.log')}: ${model.label(bh)}` }),
      h('span', { class: 'muted small', text: t('geo.logTop', { z: m2(log.top), depth: m2(log.layers.at(-1).to) }) })),
    h('ol', { class: 'bh-col' }, log.layers.map((l) => h('li', {},
      h('button', { class: `bh-layer${l.id === activeId ? ' on' : ''}`, style: `min-height:${Math.max(20, Math.round((l.to - l.from) * 12))}px`,
        'aria-pressed': String(l.id === activeId), onclick: () => pick(l.id) },
      h('span', { class: 'bh-band', style: `background:#${color(l.id)}` }),
      h('span', { class: 'bh-name', text: l.name }),
      h('span', { class: 'bh-depth', text: `${m2(l.from)}–${m2(l.to)} m` }))))));
}
