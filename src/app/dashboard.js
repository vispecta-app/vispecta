// Dashboard (#372): a panel beside the 3D view with tiles and bar charts of the elements, the BCF
// issues and the check results (IDS, quick check, clashes, flags) that filter each other. A click on
// a bar filters the other charts and selects those elements in 3D; an issue in the list opens it.
// Nothing is recomputed: the data is what the panels already hold (property index, results, topics).
// It can be limited to a station range, the section box or a drawn area (the quantity takeoff's
// boundary), and exported as one PNG or PDF page for a status report.
import { t, fmtNum } from '../i18n.js';
import { keyLabel } from '../filters.js';
import { guidIndex } from '../bcf.js';
import { crossFilter, chartBars, toggleFilter, dueBucket, issuesOverTime } from '../dashboard.js';
import { pdfBytes, jpegObj } from '../drawing.js';
import { $, ICONS, h, state, toast, viewer, download } from './core.js';
import { idsState } from './checks.js';
import { qcState } from './qc.js';
import { clashResults } from './clash.js';
import { flags } from './flags.js';
import { applySelection, fitSelection, isolateSelected, issues } from '../main.js';

const PROP_KEY = 'vispecta.dashProp';
const TOP = 12; // bars per chart; the rest is one line
const DONE = ['approved', 'resolved'];

let data = null, filters = {}, measure = 'count', propKey = '';
let scope = '', boundary = null; // '' (everything), 'station', 'box' or 'area'; boundary: the takeoff's (#195)
try { propKey = localStorage.getItem(PROP_KEY) || ''; } catch { /* ignore */ }

const tr = (k, fallback) => (t(k) === k ? fallback : t(k));
const str = (v) => (v === undefined || v === null || v === '' ? undefined : String(v));
const round = (n) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);

/** The rows of the dashboard from what is loaded and checked now. */
function build() {
  const els = [], at = new Map();
  const qc = qcState(), ids = idsState(), clashes = clashResults();
  // limited: only the visible elements reaching into the boundary, their quantities by their share inside (as the takeoff)
  const bound = scope ? boundary.resolve(scope) : null;
  if (bound?.error) return { els, tps: [], error: bound.error };
  const shareOf = bound && boundary.sharer(bound);
  for (const m of viewer.models) {
    if (bound && !m.visible) continue;
    for (const id of m.elementIds) {
      const d = m._pindex?.data.get(id) || {};
      const sh = shareOf ? shareOf(m, id) : null;
      if (shareOf && !(sh?.area > 1e-9)) continue;
      at.set(`${m.uid}:${id}`, els.length);
      els.push({
        m, id, tps: [],
        dims: { model: m.displayName, cls: str(d['attr:Class']), type: str(d['attr:Type']), storey: str(d['attr:Storey']), prop: propKey ? str(d[propKey]) : undefined,
          ids: ids ? 'none' : undefined, qc: qc ? 'ok' : undefined, clash: clashes.length ? 'none' : undefined, flag: flags.length ? 'none' : undefined },
        q: { volume: (+d['calc:volume'] || 0) * (sh ? sh.volume : 1), area: (+d['calc:area'] || 0) * (sh ? sh.area : 1), length: (+d['calc:length'] || 0) * (sh ? sh.prorate : 1) },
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

  const tps = issues.topics.map((tp) => {
    const linked = new Set();
    for (const vp of tp.viewpoints || []) for (const g of vp.selection || []) for (const e of byGuid(g)) { const i = at.get(`${e.model.uid}:${e.id}`); if (i !== undefined) linked.add(i); }
    return { tp, els: [...linked], dims: { status: str(tp.status), priority: str(tp.priority), type: str(tp.type), assignee: str(tp.assignedTo), due: dueBucket(tp) } };
  }).filter((x) => !bound || x.els.length); // limited: the issues about an element inside
  tps.forEach((x, j) => x.els.forEach((i) => els[i].tps.push(j)));
  return { els, tps, bound: bound?.info || null };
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

const tile = (label, value, tone = '') => ({ label, value, tone });

/** What the filters leave: {els, tps} rows. */
function left() {
  const l = crossFilter(data, filters);
  return { els: [...l.els].map((i) => data.els[i]), tps: [...l.tps].map((j) => data.tps[j]) };
}

/** The tiles [{label, value, tone}] of what is left. */
function tiles({ els, tps }) {
  const sum = (k) => els.reduce((s, r) => s + r.q[k], 0);
  const count = (dim, v) => els.filter((r) => r.dims[dim] === v).length;
  return [
    tile(t('dash.tElements'), fmtNum(els.length)),
    ...['volume', 'area', 'length'].map((k) => [k, sum(k)]).filter(([, n]) => n > 0)
      .map(([k, n]) => tile(`${t(`q.${k}`)} (${{ volume: 'm³', area: 'm²', length: 'm' }[k]})`, fmtNum(round(n)))),
    data.tps.length ? tile(t('dash.tIssues'), fmtNum(tps.filter((x) => !['Resolved', 'Closed'].includes(x.dims.status)).length)) : null,
    data.tps.length ? tile(t('dash.tOverdue'), fmtNum(tps.filter((x) => x.dims.due === 'overdue').length), tps.some((x) => x.dims.due === 'overdue') ? 'bad' : '') : null,
    idsState() ? tile(t('dash.tIds'), fmtNum(count('ids', 'fail')), count('ids', 'fail') ? 'bad' : 'ok') : null,
    qcState() ? tile(t('dash.tQc'), fmtNum(count('qc', 'problem')), count('qc', 'problem') ? 'bad' : 'ok') : null,
    clashResults().length ? tile(t('dash.tClash'), fmtNum(count('clash', 'open')), count('clash', 'open') ? 'bad' : 'ok') : null,
    flags.length ? tile(t('dash.tFlags'), fmtNum(els.filter((r) => r.dims.flag && r.dims.flag !== 'none').length)) : null,
  ].filter(Boolean);
}

/** The chart keys shown, by section. */
function chartKeys() {
  return {
    el: ['el:model', 'el:cls', 'el:type', 'el:storey', ...(propKey ? ['el:prop'] : [])].filter((k) => k !== 'el:model' || viewer.models.length > 1),
    checks: ['el:ids', 'el:qc', 'el:clash', 'el:flag'].filter((k) => data.els.some((r) => r.dims[k.slice(3)] !== undefined)),
    tp: data.tps.length ? ['tp:status', 'tp:priority', 'tp:type', 'tp:assignee', 'tp:due'] : [],
  };
}

const periodLabel = (unit, p) => new Date(`${p}${unit === 'month' ? '-01' : ''}T00:00:00Z`)
  .toLocaleDateString(undefined, unit === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Issues opened and closed per week or month, with the number still open as the bar; not a filter. */
function timeChart(tps) {
  const ot = issuesOverTime(tps.map((x) => x.tp));
  if (!ot) return null;
  const max = Math.max(1, ...ot.rows.map((r) => r.open));
  return h('figure', { class: 'dash-chart dash-time', 'data-key': 'time' },
    h('figcaption', { text: t('dash.time') }),
    h('table', { class: 'dash-bars' },
      h('caption', { class: 'visually-hidden', text: t('dash.time') }),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col', text: t(ot.unit === 'month' ? 'dash.timeMonth' : 'dash.timeWeek') }), h('td', { 'aria-hidden': 'true' }),
        h('th', { scope: 'col', class: 'num', text: t('dash.timeOpened') }), h('th', { scope: 'col', class: 'num', text: t('dash.timeClosed') }),
        h('th', { scope: 'col', class: 'num', text: t('dash.timeOpen') }))),
      h('tbody', {}, ot.rows.map((r) => h('tr', {},
        h('th', { scope: 'row', class: 'small', text: periodLabel(ot.unit, r.period) }),
        h('td', { class: 'dash-barcell', 'aria-hidden': 'true' }, h('span', { class: 'dash-bar', style: `width:${(100 * r.open) / max}%` })),
        h('td', { class: 'num', text: fmtNum(r.opened) }), h('td', { class: 'num', text: fmtNum(r.closed) }), h('td', { class: 'num', text: fmtNum(r.open) }))))));
}

/** The scope select and, for a station range or an area, its fields (the takeoff's). */
function scopeControls(dlg) {
  const rebuild = () => { data = build(); selectFiltered(); render(); };
  const sel = h('select', { id: 'dash-scope', 'aria-label': t('dash.scope') },
    [['', 'dash.scopeAll'], ['station', 'qto.scopeStation'], ['box', 'qto.scopeBox'], ['area', 'qto.scopeArea']]
      .map(([v, k]) => h('option', { value: v, text: t(k), selected: v === scope })));
  sel.addEventListener('change', () => { scope = sel.value; if (scope) boundary.defaults(scope); filters = {}; rebuild(); });
  const fields = scope === 'station' || scope === 'area'
    ? boundary.controls(scope, rebuild, { before: () => { dlg.style.display = 'none'; }, after: () => { dlg.style.display = ''; scope = 'area'; rebuild(); } }, 'dash-draw-area')
    : null;
  return [h('label', { class: 'field dash-field' }, h('span', { text: t('dash.scope') }), sel), fields];
}

function render() {
  const dlg = $('#dashboard');
  if (!dlg || !data) return;
  const { els, tps } = left();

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
    `${TITLES[k]()}: ${valueLabel(k, v)}`, h('span', { 'aria-hidden': 'true', html: ICONS.close })));
  const charts = (keys) => h('div', { class: 'dash-grid' }, keys.map(chart));
  const keys = chartKeys();
  const [scopeSel, scopeFields] = scopeControls(dlg);
  const focus = dlg.contains(document.activeElement) ? document.activeElement.dataset.qto : null;

  const body = h('div', { class: 'dash-body' },
    h('div', { class: 'dash-bar-top' },
      h('label', { class: 'field dash-field' }, h('span', { text: t('dash.measure') }), measureSel),
      h('label', { class: 'field dash-field' }, h('span', { text: t('dash.prop') }), propSel),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', id: 'dash-isolate', html: `${ICONS.isolate}<span>${t('dash.isolate')}</span>`, onclick: () => isolateSelected() }),
      h('button', { class: 'btn sm', html: `${ICONS.zoom}<span>${t('dash.zoom')}</span>`, onclick: () => fitSelection() }),
      h('button', { class: 'btn sm', id: 'dash-refresh', html: `${ICONS.refresh}<span>${t('dash.refresh')}</span>`, onclick: () => { data = build(); render(); } }),
      h('button', { class: 'btn sm', id: 'dash-png', title: t('dash.export'), text: 'PNG', onclick: () => exportPage('png') }),
      h('button', { class: 'btn sm', id: 'dash-pdf', title: t('dash.export'), text: 'PDF', onclick: () => exportPage('pdf') })),
    h('div', { class: 'dash-bar-top dash-scope' }, scopeSel),
    scopeFields,
    data.error ? h('p', { class: 'small dash-scope-info', text: data.error })
      : data.bound ? h('p', { class: 'muted small dash-scope-info', text: `${boundary.text(data.bound)} ${t('dash.scopeNote')}` }) : null,
    chips.length ? h('div', { class: 'dash-chips' }, chips,
      h('button', { class: 'link', id: 'dash-reset', text: t('dash.reset'), onclick: () => { filters = {}; selectFiltered(); render(); } })) : null,
    h('div', { class: 'dash-tiles', id: 'dash-tiles' }, tiles({ els, tps }).map((x) => h('div', { class: `dash-tile ${x.tone}` },
      h('span', { class: 'dash-tile-n', text: x.value }), h('span', { class: 'dash-tile-l', text: x.label })))),
    h('h3', { text: t('dash.elements') }),
    charts(keys.el),
    h('h3', { text: t('dash.checks') }),
    keys.checks.length ? charts(keys.checks) : h('p', { class: 'muted small', text: t('dash.noChecks') }),
    h('h3', { text: t('dash.issues') }),
    keys.tp.length ? charts(keys.tp) : h('p', { class: 'muted small', text: t('dash.noIssues') }),
    tps.length ? timeChart(tps) : null,
    tps.length ? h('ul', { class: 'dash-topics', id: 'dash-topics' }, tps.slice(0, 50).map((x) => h('li', {},
      h('button', { class: 'link', text: x.tp.title || t('bcf.untitled'), onclick: () => openTopic(x.tp) }),
      h('span', { class: 'muted small', text: ` · ${valueLabel('tp:status', x.dims.status)}${x.dims.due === 'overdue' ? ` · ${t('dash.due.overdue')}` : ''}` })))) : null);
  dlg.querySelector('.dash-body')?.remove();
  dlg.append(body);
  if (focus) dlg.querySelector(`[data-qto="${focus}"]`)?.focus(); // typing on in the next station field
}

// The export page: A4 landscape in CSS pixels (96 dpi), drawn at 3× (288 dpi), on white for print
const PAGE = { W: 1123, H: 794, S: 3, M: 32, BARS: 8 };

/** The dashboard as it stands (scope, filters, tiles, charts) drawn on one page. */
function paintPage() {
  const { W, H, S, M } = PAGE;
  const cvd = document.documentElement.hasAttribute('data-cvd');
  const col = { text: '#1d1d1f', muted: '#5f6368', line: '#d0d4d9', bar: '#0A7A73', ok: cvd ? '#0072B2' : '#167a50', bad: cvd ? '#D55E00' : '#d2413a' };
  const cv = document.createElement('canvas');
  cv.width = W * S; cv.height = H * S;
  const g = cv.getContext('2d');
  g.scale(S, S);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  const text = (s, x, y, { px = 9, bold = false, color = col.text, align = 'left', max = 0 } = {}) => {
    g.font = `${bold ? 600 : 400} ${px}px Inter, system-ui, sans-serif`;
    g.fillStyle = color;
    g.textAlign = align;
    let v = String(s ?? '');
    if (max && g.measureText(v).width > max) { while (v.length > 1 && g.measureText(`${v}…`).width > max) v = v.slice(0, -1); v += '…'; }
    g.fillText(v, x, y);
  };
  const shown = left();
  text(t('dash.title'), M, 44, { px: 20, bold: true });
  // the date, the scope and the filters first: the model list can be long and is cut
  const sub = [new Date().toLocaleDateString(), data.bound ? boundary.text(data.bound) : '',
    ...Object.entries(filters).map(([k, v]) => `${TITLES[k]()}: ${valueLabel(k, v)}`)].filter(Boolean).join('  ·  ');
  text(sub, M, 62, { color: col.muted, max: W - 2 * M });
  text(viewer.models.map((m) => m.displayName).join(', '), M, 76, { px: 8, color: col.muted, max: W - 2 * M });

  let x = M, y = 90;
  for (const tl of tiles(shown)) {
    if (x + 118 > W - M) { x = M; y += 54; }
    g.strokeStyle = col.line; g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, 118, 46);
    text(tl.value, x + 8, y + 24, { px: 17, bold: true, color: col[tl.tone] || col.text, max: 104 });
    text(tl.label, x + 8, y + 38, { px: 8, color: col.muted, max: 104 });
    x += 126;
  }

  // the charts in four columns, each into the shortest one; a chart that does not fit is left out
  const k = chartKeys(), colW = (W - 2 * M - 3 * 16) / 4, top = y + 66, bottom = H - 30, rowH = 13;
  const colY = [top, top, top, top];
  const specs = [...k.el, ...k.checks, ...k.tp].map((key) => {
    const side = key.split(':')[0], bars = chartBars(data, filters, key, side === 'el' ? measure : 'count');
    const unit = side === 'el' && measure !== 'count' ? ` ${{ volume: 'm³', area: 'm²', length: 'm' }[measure]}` : '';
    return { title: TITLES[key](), more: Math.max(0, bars.length - PAGE.BARS), max: bars[0]?.n || 1, chosen: filters[key],
      rows: bars.slice(0, PAGE.BARS).map((b) => ({ value: b.value, label: valueLabel(key, b.value), n: b.n, tone: TONE[b.value], num: `${fmtNum(round(b.n))}${unit}` })) };
  }).filter((sp) => sp.rows.length);
  const ot = shown.tps.length ? issuesOverTime(shown.tps.map((r) => r.tp), new Date(), PAGE.BARS) : null;
  if (ot) {
    specs.push({ title: t('dash.time'), more: 0, max: Math.max(1, ...ot.rows.map((r) => r.open)),
      rows: ot.rows.map((r) => ({ label: periodLabel(ot.unit, r.period), n: r.open, num: `${fmtNum(r.open)} (+${fmtNum(r.opened)} −${fmtNum(r.closed)})` })) });
  }
  for (const sp of specs) {
    const hgt = 16 + sp.rows.length * rowH + (sp.more ? rowH : 0) + 14;
    const c = colY.indexOf(Math.min(...colY));
    if (colY[c] + hgt > bottom) continue;
    const x0 = M + c * (colW + 16);
    let yy = colY[c];
    text(sp.title, x0, yy + 9, { px: 9.5, bold: true, max: colW });
    yy += 16;
    for (const r of sp.rows) {
      text(r.label, x0, yy + 9, { px: 8.5, max: colW * 0.36 - 4, bold: sp.chosen === r.value });
      g.globalAlpha = sp.chosen !== undefined && sp.chosen !== r.value ? 0.3 : 1;
      g.fillStyle = col[r.tone] || col.bar;
      g.fillRect(x0 + colW * 0.36, yy + 2, Math.max(1, (colW * 0.36 * r.n) / sp.max), 9);
      g.globalAlpha = 1;
      text(r.num, x0 + colW, yy + 9, { px: 8.5, align: 'right', max: colW * 0.28 - 4 });
      yy += rowH;
    }
    if (sp.more) text(t('dash.more', { n: fmtNum(sp.more) }), x0, yy + 9, { px: 8, color: col.muted });
    colY[c] += hgt;
  }
  text('Vispecta', M, H - 16, { px: 8, color: col.muted });
  return cv;
}

/** One page for a status report: PNG, or a PDF page (A4 landscape) holding that picture. */
async function exportPage(kind) {
  await document.fonts?.ready;
  const cv = paintPage();
  const name = `dashboard-${new Date().toISOString().slice(0, 10)}`;
  if (kind === 'png') return cv.toBlob((b) => download(`${name}.png`, b, 'image/png'), 'image/png');
  // shortcut: the PDF page is the picture (text not selectable); draw it with PDF text if reports need searching
  const bytes = Uint8Array.from(atob(cv.toDataURL('image/jpeg', 0.92).split(',')[1]), (ch) => ch.charCodeAt(0));
  const Wp = 841.89, Hp = 595.28, content = `q ${Wp} 0 0 ${Hp} 0 0 cm /Im1 Do Q`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${Wp} ${Hp}] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>`,
    { dict: `<< /Length ${content.length} >>`, stream: content }, jpegObj({ bytes, width: cv.width, height: cv.height })];
  download(`${name}.pdf`, pdfBytes(objs, t('dash.title')), 'application/pdf');
}

/** ctx: {ensureIndex(), boundary (the takeoff's Boundary, so both share a station range or area)} */
export async function openDashboard(ctx) {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  await ctx.ensureIndex();
  boundary = ctx.boundary;
  filters = {};
  data = build();
  let dlg = $('#dashboard');
  if (dlg && !dlg.open) { dlg.remove(); dlg = null; } // closed, its async 'close' removal still pending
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
