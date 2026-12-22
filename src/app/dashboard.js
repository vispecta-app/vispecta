// Dashboard (#372): a panel beside the 3D view with tiles and bar charts of the elements, the BCF
// issues and the check results (IDS, quick check, clashes, flags) that filter each other. A click on
// a bar filters the other charts and selects those elements in 3D; an issue in the list opens it.
// Nothing is recomputed: the data is what the panels already hold (property index, results, topics).
import { t, fmtNum } from '../i18n.js';
import { keyLabel } from '../filters.js';
import { guidIndex } from '../bcf.js';
import { crossFilter, chartBars, toggleFilter, dueBucket } from '../dashboard.js';
import { $, ICONS, h, state, toast, viewer } from './core.js';
import { idsState } from './checks.js';
import { qcState } from './qc.js';
import { clashResults } from './clash.js';
import { flags } from './flags.js';
import { applySelection, fitSelection, isolateSelected, issues } from '../main.js';

const PROP_KEY = 'vispecta.dashProp';
const TOP = 12; // bars per chart; the rest is one line
const DONE = ['approved', 'resolved'];

let data = null, filters = {}, measure = 'count', propKey = '';
try { propKey = localStorage.getItem(PROP_KEY) || ''; } catch { /* ignore */ }

const tr = (k, fallback) => (t(k) === k ? fallback : t(k));
const str = (v) => (v === undefined || v === null || v === '' ? undefined : String(v));
const round = (n) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);

/** The rows of the dashboard from what is loaded and checked now. */
function build() {
  const els = [], at = new Map();
  const qc = qcState(), ids = idsState(), clashes = clashResults();
  for (const m of viewer.models) {
    for (const id of m.elementIds) {
      const d = m._pindex?.data.get(id) || {};
      at.set(`${m.uid}:${id}`, els.length);
      els.push({
        m, id, tps: [],
        dims: { model: m.displayName, cls: str(d['attr:Class']), type: str(d['attr:Type']), storey: str(d['attr:Storey']), prop: propKey ? str(d[propKey]) : undefined,
          ids: ids ? 'none' : undefined, qc: qc ? 'ok' : undefined, clash: clashes.length ? 'none' : undefined, flag: flags.length ? 'none' : undefined },
        q: { volume: +d['calc:volume'] || 0, area: +d['calc:area'] || 0, length: +d['calc:length'] || 0 },
      });
    }
  }
  const row = (m, id) => els[at.get(`${m.uid}:${id}`)];
  let gidx = null;
  const byGuid = (g) => (gidx ||= guidIndex(viewer.models)).get(g) || [];

  for (const { model, report } of ids || []) {
    for (const sp of report.specs) {
      for (const id of sp.applicableIds || []) { const r = row(model, id); if (r && r.dims.ids === 'none') r.dims.ids = 'pass'; }
      for (const f of sp.failed) { const r = row(model, f.id); if (r) r.dims.ids = 'fail'; }
    }
  }
  for (const c of qc?.checks || []) for (const x of c.items) if (x.id !== null) { const r = row(x.model, x.id); if (r) r.dims.qc = 'problem'; }
  for (const c of clashes) {
    const open = !DONE.includes(c.status) && !c.gone;
    for (const [x, g] of [[c.a, c.aGuid], [c.b, c.bGuid]]) {
      for (const e of x?.model ? [x] : g ? byGuid(g) : []) {
        const r = row(e.model, e.id);
        if (r && r.dims.clash !== 'open') r.dims.clash = open ? 'open' : 'resolved';
      }
    }
  }
  for (const f of flags) for (const e of byGuid(f.guid)) { const r = row(e.model, e.id); if (r) r.dims.flag = f.color; }

  const tps = issues.topics.map((tp, j) => {
    const linked = new Set();
    for (const vp of tp.viewpoints || []) for (const g of vp.selection || []) for (const e of byGuid(g)) { const i = at.get(`${e.model.uid}:${e.id}`); if (i !== undefined) linked.add(i); }
    for (const i of linked) els[i].tps.push(j);
    return { tp, els: [...linked], dims: { status: str(tp.status), priority: str(tp.priority), type: str(tp.type), assignee: str(tp.assignedTo), due: dueBucket(tp) } };
  });
  return { els, tps };
}

function valueLabel(key, v) {
  const dim = key.split(':')[1];
  if (dim === 'ids' || dim === 'qc' || dim === 'clash' || dim === 'due') return t(`dash.${dim}.${v}`);
  if (dim === 'flag') return v === 'none' ? t('dash.flag.none') : t(`flag.c.${v}`);
  if (dim === 'status') return tr(`bcf.status.${v}`, v);
  if (dim === 'priority') return tr(`bcf.prio.${v}`, v);
  if (dim === 'type' && key.startsWith('tp:')) return tr(`bcf.type.${v}`, v);
  return v;
}

const TITLES = {
  'el:model': () => t('csv.model'), 'el:cls': () => t('prop.class'), 'el:type': () => t('sec.type'), 'el:storey': () => t('csv.storey'),
  'el:prop': () => keyLabel(propKey), 'el:ids': () => t('dash.idsChart'), 'el:qc': () => t('dash.qcChart'), 'el:clash': () => t('dash.clashChart'), 'el:flag': () => t('dash.flagChart'),
  'tp:status': () => t('bcf.statusLabel'), 'tp:priority': () => t('bcf.priority'), 'tp:type': () => t('bcf.typeLabel'), 'tp:assignee': () => t('bcf.assigned'), 'tp:due': () => t('bcf.due'),
};
// bars that mean good or bad get a colour of their own (with the text it is never the colour alone)
const TONE = { pass: 'ok', ok: 'ok', resolved: 'ok', done: 'ok', fail: 'bad', problem: 'bad', open: 'bad', overdue: 'bad' };

/** A chart as a table: a button per value (it filters), its bar and its number – also what a screen reader reads. */
function chart(key) {
  const side = key.split(':')[0];
  const bars = chartBars(data, filters, key, side === 'el' ? measure : 'count');
  if (!bars.length) return null;
  const chosen = filters[key];
  let shown = bars.slice(0, TOP);
  if (chosen !== undefined && !shown.some((b) => b.value === chosen)) shown = [...shown.slice(0, TOP - 1), bars.find((b) => b.value === chosen)].filter(Boolean);
  const max = bars[0].n;
  const unit = side === 'el' && measure !== 'count' ? ` ${{ volume: 'm³', area: 'm²', length: 'm' }[measure]}` : '';
  const title = TITLES[key]();
  return h('figure', { class: 'dash-chart', 'data-key': key },
    h('figcaption', { text: title }),
    h('table', { class: 'dash-bars' },
      h('caption', { class: 'visually-hidden', text: title }),
      h('tbody', {}, shown.map((b) => {
        const label = valueLabel(key, b.value);
        const on = chosen === b.value;
        return h('tr', { class: `${on ? 'on' : ''}${chosen !== undefined && !on ? ' dim' : ''}` },
          h('th', { scope: 'row' }, h('button', { class: 'dash-val', 'aria-pressed': String(on), title: label, text: label, onclick: () => pick(key, b.value) })),
          h('td', { class: 'dash-barcell', 'aria-hidden': 'true' }, h('span', { class: `dash-bar ${TONE[b.value] || ''}`, style: `width:${Math.max(1, (100 * b.n) / max)}%` })),
          h('td', { class: 'num', text: `${fmtNum(round(b.n))}${unit}` }));
      })),
      bars.length > shown.length ? h('tfoot', {}, h('tr', {}, h('td', { colspan: '3', class: 'muted small', text: t('dash.more', { n: fmtNum(bars.length - shown.length) }) }))) : null));
}

function pick(key, value) {
  filters = toggleFilter(filters, key, value);
  selectFiltered();
  render();
}

/** The elements left by the filters are selected in 3D (none when nothing is filtered). */
function selectFiltered() {
  state.selection.clear();
  state.treeKeys.clear();
  state.active = null;
  if (Object.keys(filters).length) {
    for (const i of crossFilter(data, filters).els) {
      const r = data.els[i];
      if (!state.selection.has(r.m)) state.selection.set(r.m, new Set());
      state.selection.get(r.m).add(r.id);
    }
  }
  applySelection();
}

function openTopic(tp) {
  issues.openGuid = tp.guid;
  issues.show(tp);
  $('.tab[data-tab="issues"]')?.click();
  issues.render();
}

function tile(label, value, tone = '') {
  return h('div', { class: `dash-tile ${tone}` }, h('span', { class: 'dash-tile-n', text: value }), h('span', { class: 'dash-tile-l', text: label }));
}

function render() {
  const dlg = $('#dashboard');
  if (!dlg || !data) return;
  const left = crossFilter(data, filters);
  const els = [...left.els].map((i) => data.els[i]), tps = [...left.tps].map((j) => data.tps[j]);
  const sum = (k) => els.reduce((s, r) => s + r.q[k], 0);
  const count = (dim, v) => els.filter((r) => r.dims[dim] === v).length;
  const tiles = [
    tile(t('dash.tElements'), fmtNum(els.length)),
    ...['volume', 'area', 'length'].map((k) => [k, sum(k)]).filter(([, n]) => n > 0)
      .map(([k, n]) => tile(`${t(`q.${k}`)} (${{ volume: 'm³', area: 'm²', length: 'm' }[k]})`, fmtNum(round(n)))),
    data.tps.length ? tile(t('dash.tIssues'), fmtNum(tps.filter((x) => !['Resolved', 'Closed'].includes(x.dims.status)).length)) : null,
    data.tps.length ? tile(t('dash.tOverdue'), fmtNum(tps.filter((x) => x.dims.due === 'overdue').length), tps.some((x) => x.dims.due === 'overdue') ? 'bad' : '') : null,
    idsState() ? tile(t('dash.tIds'), fmtNum(count('ids', 'fail')), count('ids', 'fail') ? 'bad' : 'ok') : null,
    qcState() ? tile(t('dash.tQc'), fmtNum(count('qc', 'problem')), count('qc', 'problem') ? 'bad' : 'ok') : null,
    clashResults().length ? tile(t('dash.tClash'), fmtNum(count('clash', 'open')), count('clash', 'open') ? 'bad' : 'ok') : null,
    flags.length ? tile(t('dash.tFlags'), fmtNum(els.filter((r) => r.dims.flag && r.dims.flag !== 'none').length)) : null,
  ];

  const propSel = h('select', { id: 'dash-prop', 'aria-label': t('dash.prop') },
    h('option', { value: '', text: t('dash.propNone') }),
    [...new Set(viewer.models.flatMap((m) => [...(m._pindex?.keys.keys() || [])]))]
      .filter((k) => !k.startsWith('calc:') && !['attr:Class', 'attr:Type', 'attr:Storey', 'attr:Model'].includes(k))
      .sort((a, b) => keyLabel(a).localeCompare(keyLabel(b)))
      .map((k) => h('option', { value: k, text: keyLabel(k), selected: k === propKey })));
  propSel.addEventListener('change', () => {
    propKey = propSel.value;
    try { localStorage.setItem(PROP_KEY, propKey); } catch { /* ignore */ }
    delete filters['el:prop'];
    data = build();
    selectFiltered();
    render();
  });
  const measureSel = h('select', { id: 'dash-measure', 'aria-label': t('dash.measure') },
    ['count', 'volume', 'area', 'length'].map((k) => h('option', { value: k, text: k === 'count' ? t('dash.count') : t(`q.${k}`), selected: k === measure })));
  measureSel.addEventListener('change', () => { measure = measureSel.value; render(); });

  const chips = Object.entries(filters).map(([k, v]) => h('button', { class: 'dash-chip', title: t('dash.removeFilter'), onclick: () => pick(k, v) },
    `${TITLES[k]()}: ${valueLabel(k, v)} `, h('span', { 'aria-hidden': 'true', text: '✕' })));
  const charts = (keys) => h('div', { class: 'dash-grid' }, keys.map(chart));
  const checks = ['el:ids', 'el:qc', 'el:clash', 'el:flag'].filter((k) => data.els.some((r) => r.dims[k.slice(3)] !== undefined));

  const body = h('div', { class: 'dash-body' },
    h('div', { class: 'dash-bar-top' },
      h('label', { class: 'field dash-field' }, h('span', { text: t('dash.measure') }), measureSel),
      h('label', { class: 'field dash-field' }, h('span', { text: t('dash.prop') }), propSel),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', id: 'dash-isolate', html: `${ICONS.isolate}<span>${t('dash.isolate')}</span>`, onclick: () => isolateSelected() }),
      h('button', { class: 'btn sm', html: `${ICONS.zoom}<span>${t('dash.zoom')}</span>`, onclick: () => fitSelection() }),
      h('button', { class: 'btn sm', id: 'dash-refresh', html: `${ICONS.refresh}<span>${t('dash.refresh')}</span>`, onclick: () => { data = build(); render(); } })),
    chips.length ? h('div', { class: 'dash-chips' }, chips,
      h('button', { class: 'link', id: 'dash-reset', text: t('dash.reset'), onclick: () => { filters = {}; selectFiltered(); render(); } })) : null,
    h('div', { class: 'dash-tiles', id: 'dash-tiles' }, tiles),
    h('h3', { text: t('dash.elements') }),
    charts(['el:model', 'el:cls', 'el:type', 'el:storey', ...(propKey ? ['el:prop'] : [])].filter((k) => k !== 'el:model' || viewer.models.length > 1)),
    h('h3', { text: t('dash.checks') }),
    checks.length ? charts(checks) : h('p', { class: 'muted small', text: t('dash.noChecks') }),
    h('h3', { text: t('dash.issues') }),
    data.tps.length ? charts(['tp:status', 'tp:priority', 'tp:type', 'tp:assignee', 'tp:due']) : h('p', { class: 'muted small', text: t('dash.noIssues') }),
    tps.length ? h('ul', { class: 'dash-topics', id: 'dash-topics' }, tps.slice(0, 50).map((x) => h('li', {},
      h('button', { class: 'link', text: x.tp.title || t('bcf.untitled'), onclick: () => openTopic(x.tp) }),
      h('span', { class: 'muted small', text: ` · ${valueLabel('tp:status', x.dims.status)}${x.dims.due === 'overdue' ? ` · ${t('dash.due.overdue')}` : ''}` })))) : null);
  dlg.querySelector('.dash-body')?.remove();
  dlg.append(body);
}

/** ctx: {ensureIndex()} */
export async function openDashboard(ctx) {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  await ctx.ensureIndex();
  filters = {};
  data = build();
  let dlg = $('#dashboard');
  if (!dlg) {
    // not modal: the 3D view stays usable beside it
    dlg = h('dialog', { id: 'dashboard', class: 'dash', 'aria-labelledby': 'dash-title' },
      h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
      h('h2', { id: 'dash-title', text: t('dash.title') }));
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') dlg.close(); });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.show();
  }
  render();
}
