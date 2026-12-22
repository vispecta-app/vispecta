// Geotechnical strata (#374): colour the IfcGeotechnicalStratum elements per soil type (a property
// of the user's choice), see through them (boreholes and the track stay visible) and read the volume
// per type. Volumes inside a station range, the section box or a drawn area come from the quantity
// takeoff, opened for the strata only.
import { t, fmtNum } from '../i18n.js';
import { CATEGORICAL, keyLabel } from '../filters.js';
import { STRATUM, strataGroups, strataKeys } from '../geotech.js';
import { $, ICONS, h, toast, viewer } from './core.js';

let key = 'attr:Name', opacity = 0.6, groups = [];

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
  if (!dlg) {
    // not modal: the 3D view stays usable beside it
    dlg = h('dialog', { id: 'geotech', class: 'geo', 'aria-labelledby': 'geo-title' });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') dlg.close(); });
    dlg.addEventListener('close', () => dlg.remove());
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
        onclick: () => ctx.qto({ only: (d) => d['attr:Class'] === STRATUM, onlyText: t('geo.qtoNote'), group1: key }) })));
}
