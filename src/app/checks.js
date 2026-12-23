// Checks of models (#63, moved out of main.js): the IDS check (ifctester in the Python worker) with
// its results panel, and the comparison of two model versions with its panel and 3D colours.
import { t, fmtNum } from '../i18n.js';
import { keyLabel } from '../filters.js';
import { runIdsCheck, colorIdsResult, idsCsv, specSummary, IDS_EXAMPLES, failRows, filterRows, failedOf, idsOverview, idsHtml } from '../ids.js';
import { readIds } from '../idsdoc.js';
import { fmtBytes } from '../format.js';
import { reportLogo } from '../logo.js';
import { compareModels, showComparison, clearComparison, comparisonCsv, comparisonHtml, comparisonXlsx, geomText, matchText, summaryText, CMP_COLORS, MATCH_KEYS } from '../compare.js';
import { $, $$, download, ICONS, h, state, toast, viewer, withLoading } from './core.js';
import { applySelection, issues, projects, refreshVisibilityUi, select } from '../main.js';
import { python } from './python.js';
import { modelTitle, renderModels } from './browser.js';

// ========================================================================== IDS
let idsResults = null; // [{model, report, fileSize, stale}]
let idsName = '';
let idsMeta = { at: null, text: '', facets: null }; // when it ran, the IDS text and its requirement facets per specification
/** The latest IDS results, for the dashboard (#372). */
export const idsState = () => idsResults;
const idsOpen = new Set(); // "modelUid:specIndex" of expanded specifications
const idsViews = new Map(); // "modelUid:specIndex" -> {req, q, sort, dir, page} of its failing-elements table (#376)
const IDS_PAGE = 100;

/** The requirement facets per specification of an IDS text (null when it can't be read). */
function readFacets(text) {
  try { return readIds(new DOMParser().parseFromString(text, 'application/xml')).specs.map((s) => s.requirements); } catch { return null; }
}

export function openIdsDialog() {
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  $('#ids-models').replaceChildren(...viewer.models.map((m) => h('label', { class: 'chk' },
    h('input', { type: 'checkbox', value: String(m.uid), checked: true }), h('span', { text: `${modelTitle(m)} · ${m.schema}` }))));
  renderIdsExamples();
  $('#ids-overview').replaceChildren();
  $('#ids-dialog').showModal();
}

/** The example IDS files: choose one instead of a file of your own (and download it to look inside). */
function renderIdsExamples() {
  const sel = $('#ids-example');
  const keep = sel.value;
  sel.replaceChildren(h('option', { value: '', text: t('ids.exampleNone') }),
    ...IDS_EXAMPLES.map((x) => h('option', { value: x.file, text: t(`ids.ex.${x.key}`) })));
  sel.value = keep;
  updateIdsExample();
}
function updateIdsExample() {
  const ex = IDS_EXAMPLES.find((x) => x.file === $('#ids-example').value);
  const dl = $('#ids-example-dl');
  dl.hidden = !ex;
  if (ex) { dl.href = `examples/ids/${ex.file}`; dl.setAttribute('download', ex.file); }
  $('#ids-example-desc').textContent = ex ? t(`ids.ex.${ex.key}Desc`) : '';
  $('#ids-overview').replaceChildren();
}
$('#ids-example').addEventListener('change', () => { if ($('#ids-example').value) $('#ids-file').value = ''; updateIdsExample(); });
$('#ids-file').addEventListener('change', () => { if ($('#ids-file').files.length) { $('#ids-example').value = ''; updateIdsExample(); } });

/** The chosen IDS file in plain words, read-only, before checking (#376). */
export async function showIdsOverview() {
  const ids = await chosenIds();
  if (ids === null) return toast(t('ids.chooseFile'));
  if (!ids) return;
  const box = $('#ids-overview');
  let doc;
  try { doc = readIds(new DOMParser().parseFromString(ids.text, 'application/xml')); } catch { box.replaceChildren(h('p', { class: 'bad small', text: t('ids.ov.bad') })); return; }
  box.replaceChildren(h('div', {},
    h('h3', { text: doc.info.title || ids.name }),
    doc.info.description ? h('p', { class: 'small', text: doc.info.description }) : null,
    idsOverview(doc).map((s) => h('section', { class: 'ids-ov-spec' },
      h('b', { text: s.name }),
      s.description ? h('div', { class: 'small', text: s.description }) : null,
      h('div', { class: 'muted small', text: [s.when, s.versions && `IFC ${s.versions}`].filter(Boolean).join(' · ') }),
      h('div', { class: 'small' }, h('i', { text: `${t('ids.ov.applies')}: ` }), s.applies.join(', ')),
      h('div', { class: 'small' }, h('i', { text: `${t('ids.ov.requires')}: ` }), s.requires.length ? null : t('ids.ov.noReq')),
      s.requires.length ? h('ul', { class: 'small' }, s.requires.map((r) => h('li', { text: r }))) : null,
      s.instructions ? h('div', { class: 'muted small', text: s.instructions }) : null))));
}

/** The IDS file or example chosen in the IDS dialog: {text, name}; null if none, false if it can't be read. */
export async function chosenIds() {
  const file = $('#ids-file').files[0];
  const example = $('#ids-example').value;
  if (file) return { text: await file.text(), name: file.name };
  if (!example) return null;
  try {
    const r = await fetch(`examples/ids/${example}`);
    if (!r.ok) throw new Error(String(r.status));
    return { text: await r.text(), name: example };
  } catch { toast(t('ids.failed')); return false; }
}

export async function runIds() {
  const ids = await chosenIds();
  if (ids === null) return toast(t('ids.chooseFile'));
  if (ids) await runIdsText(ids.text, ids.name);
}

/** Checks the models ticked in the IDS dialog against this IDS text (also used by the IDS editor, #325). */
export async function runIdsText(text, name) {
  const uids = $$('#ids-models input:checked').map((i) => +i.value);
  const models = viewer.models.filter((m) => uids.includes(m.uid));
  if (!models.length) return toast(t('msg.loadFirst'));
  $('#ids-dialog').close();
  const res = await runIdsCheck(python, models, text, name);
  if (!res) { toast(t('ids.failed')); return; }
  for (const e of res) e.fileSize = e.model.fileSize;
  idsName = name;
  idsMeta = { at: new Date().toISOString(), text, facets: readFacets(text) };
  idsResults = res;
  idsOpen.clear();
  idsViews.clear();
  renderIds();
  projects.touch?.();
}

function idsSelect(model, ids) {
  state.selection.clear();
  state.treeKeys.clear();
  if (ids.length) state.selection.set(model, new Set(ids));
  state.active = ids.length === 1 ? { model, id: ids[0] } : null;
  applySelection();
  const b = model.getBox(ids);
  if (!b.isEmpty()) viewer.fitBox(b);
}

const rowCache = new WeakMap(); // specification -> its rows
const rowsOf = (sp, i) => { if (!rowCache.has(sp)) rowCache.set(sp, failRows(sp, idsMeta.facets?.[i] || null)); return rowCache.get(sp); };

/** The failing elements of one specification as a table: searchable, sortable and paged (#376). */
function idsTable(entry, i, view, box) {
  const sp = entry.report.specs[i];
  const rows = filterRows(rowsOf(sp, i), view);
  const pages = Math.max(1, Math.ceil(rows.length / IDS_PAGE));
  view.page = Math.min(view.page, pages - 1);
  const from = view.page * IDS_PAGE, shown = rows.slice(from, from + IDS_PAGE);
  const redraw = () => idsTable(entry, i, view, box);
  const th = (key) => h('th', { 'aria-sort': view.sort === key ? (view.dir > 0 ? 'ascending' : 'descending') : null },
    h('button', { class: 'link', text: `${t(`ids.col.${key}`)}${view.sort === key ? (view.dir > 0 ? ' ▲' : ' ▼') : ''}`,
      onclick: () => { view.dir = view.sort === key ? -view.dir : 1; view.sort = key; redraw(); } }));
  const tr = (r) => {
    const el = h('tr', { tabindex: '0' }, ['cls', 'name', 'prop', 'exp', 'act'].map((k) => h('td', { text: r[k], title: k === 'act' ? r.reason : r[k] })));
    const go = () => idsSelect(entry.model, [r.f.id]);
    el.addEventListener('click', go);
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    return el;
  };
  box.replaceChildren(
    h('table', { class: 'ids-table' }, h('thead', {}, h('tr', {}, ['cls', 'name', 'prop', 'exp', 'act'].map((k) => th(k)))), h('tbody', {}, shown.map(tr))),
    h('div', { class: 'ids-pager' },
      h('button', { class: 'icon-btn', text: '‹', title: t('ids.prevPage'), 'aria-label': t('ids.prevPage'), disabled: view.page === 0, onclick: () => { view.page--; redraw(); } }),
      h('span', { class: 'muted small', text: t('ids.rows', { from: fmtNum(rows.length ? from + 1 : 0), to: fmtNum(from + shown.length), n: fmtNum(rows.length) }) }),
      h('button', { class: 'icon-btn', text: '›', title: t('ids.nextPage'), 'aria-label': t('ids.nextPage'), disabled: view.page >= pages - 1, onclick: () => { view.page++; redraw(); } })));
}

/** One issue per failing requirement, its failing elements selected in the viewpoint (#376). */
async function idsIssues() {
  const list = [];
  for (const entry of idsResults) entry.report.specs.forEach((sp, i) => sp.requirements.forEach((r, ri) => { if (!r.status && failedOf(sp, ri).length) list.push({ entry, sp, i, r, ri }); }));
  if (!list.length) return;
  if (list.length > 25 && !confirm(t('clr.issuesMany', { n: list.length }))) return;
  await withLoading(async (progress) => {
    for (const [k, { entry, sp, i, r, ri }] of list.entries()) {
      progress(t('clr.issuesMaking', { i: k + 1, n: list.length }), k / list.length);
      const failed = failedOf(sp, ri);
      idsSelect(entry.model, failed.slice(0, 500).map((f) => f.id));
      await new Promise((res) => setTimeout(res, 300));
      const rows = rowsOf(sp, i).filter((x) => x.req === ri);
      issues.create({
        title: `IDS: ${sp.name || `#${i + 1}`} – ${r.description}`.slice(0, 250),
        description: `${idsName} · ${entry.model.name}\n${specSummary(sp)}\n\n${rows.slice(0, 30).map((x) => `- ${x.name} (${x.cls}): ${x.act}`).join('\n')}${rows.length > 30 ? `\n${t('rep.more', { n: rows.length - 30 })}` : ''}`,
        type: 'Issue', priority: 'Normal', assignedTo: '', labels: ['IDS'],
      });
    }
  });
  issues.render?.();
  $('.tab[data-tab="issues"]').click();
  toast(t('ids.issuesDone', { n: list.length }), true);
}

function renderIds() {
  const panel = $('#ids-panel');
  panel.hidden = !idsResults;
  if (!idsResults) { panel.replaceChildren(); return; }
  const parts = [
    h('div', { class: 'cmp-head' }, h('b', { text: t('ids.title') }), h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: t('common.close'), html: ICONS.close, onclick: () => { idsResults = null; renderIds(); projects.touch?.(); } })),
    h('div', { class: 'muted small', text: idsName }),
  ];
  for (const entry of idsResults) {
    const { model, report } = entry;
    const passed = report.specs.filter((s) => s.status).length;
    parts.push(h('div', { class: `ids-model ${report.status ? 'ok' : 'bad'}` },
      h('b', { text: model.name }),
      h('span', { text: t('ids.modelSummary', { pass: passed, total: report.specs.length }) })));
    // which version of the model was checked: when, and its file size
    if (idsMeta.at) parts.push(h('div', { class: 'muted small', text: t('ids.checked', { date: new Date(idsMeta.at).toLocaleString(), size: fmtBytes(entry.fileSize || 0) }) }));
    if (entry.stale) parts.push(h('div', { class: 'bad small', text: t('ids.stale') }));
    report.specs.forEach((sp, i) => {
      const key = `${model.uid}:${i}`;
      const open = idsOpen.has(key);
      // not applicable: skipped, or no elements where none are required (a "required" or
      // "prohibited" specification with no elements has a result of its own)
      const na = sp.skipped || (!sp.applicable && sp.cardinality !== 'required' && sp.cardinality !== 'prohibited');
      const head = h('button', { class: 'cmp-group-head ids-spec-head', 'aria-expanded': String(open) },
        h('span', { class: `ids-icon ${na ? 'na' : sp.status ? 'ok' : 'bad'}`, text: na ? '–' : sp.status ? '✓' : '✗' }),
        h('span', { class: 'ids-spec-name', text: sp.name || `#${i + 1}` }),
        h('span', { class: 'muted small', text: specSummary(sp) }),
        h('span', { class: 'caret', text: open ? '▾' : '▸' }));
      head.addEventListener('click', () => { open ? idsOpen.delete(key) : idsOpen.add(key); renderIds(); });
      let body = null;
      if (open) {
        if (!idsViews.has(key)) idsViews.set(key, { req: null, q: '', sort: null, dir: 1, page: 0 });
        const view = idsViews.get(key);
        const box = h('div', { class: 'ids-table-box' });
        // a requirement filters the table to its failing elements, selects and colours them; again shows all
        const reqItem = (r, ri) => h('li', { class: `${r.status ? 'ok' : 'bad'}${view.req === ri ? ' on' : ''}` },
          r.fail ? h('button', { class: 'link ids-req', title: t('ids.reqHint'), 'aria-pressed': String(view.req === ri), onclick: () => {
            view.req = view.req === ri ? null : ri; view.page = 0;
            const failed = failedOf(sp, view.req);
            idsSelect(model, failed.map((f) => f.id));
            colorIdsResult(entry, i, view.req);
            renderIds();
          } }, h('span', { text: '✗ ' }), h('span', { text: r.description }), h('b', { text: ` (${fmtNum(r.fail)})` }))
            : h('span', { text: `${r.status ? '✓' : '✗'} ${r.description}` }));
        const search = h('input', { type: 'search', class: 'ids-search', placeholder: t('ids.search'), 'aria-label': t('ids.search'), value: view.q });
        search.addEventListener('input', () => { view.q = search.value; view.page = 0; idsTable(entry, i, view, box); });
        body = h('div', { class: 'cmp-group-body' },
          sp.description ? h('div', { class: 'small', text: sp.description }) : null,
          sp.instructions ? h('div', { class: 'muted small', text: sp.instructions }) : null,
          h('ul', { class: 'ids-reqs' }, sp.requirements.map(reqItem)),
          h('div', { class: 'flt-btns' },
            sp.failed.length ? h('button', { class: 'btn sm', text: t('ids.selectFailed', { n: fmtNum(failedOf(sp, view.req).length) }), onclick: () => idsSelect(model, failedOf(sp, view.req).map((f) => f.id)) }) : null,
            h('button', { class: 'btn sm', text: t('ids.colorSpec'), onclick: () => colorIdsResult(entry, i, view.req) }),
            view.req !== null ? h('button', { class: 'btn sm', text: t('ids.reqAll'), onclick: () => { view.req = null; view.page = 0; renderIds(); } }) : null),
          sp.failed.length ? [search, box] : null);
        if (sp.failed.length) idsTable(entry, i, view, box);
      }
      parts.push(h('div', { class: 'cmp-group' }, head, body));
    });
  }
  const file = `ids-${idsName.replace(/\.(ids|xml)$/i, '')}`;
  parts.push(h('div', { class: 'cmp-foot' },
    h('button', { class: 'link', text: t('ids.colorAll'), onclick: () => { for (const e of idsResults) colorIdsResult(e); } }),
    h('button', { class: 'link', text: t('flt.resetColors'), onclick: () => { for (const e of idsResults) e.model.resetElementColors(); } }),
    h('button', { class: 'link', text: t('ids.exportCsv'), onclick: () => download(`${file}.csv`, idsCsv(idsResults), 'text/csv;charset=utf-8') }),
    h('button', { class: 'link', text: t('ids.exportHtml'), onclick: () => download(`${file}.html`, idsHtml(idsResults, { name: idsName, facets: idsMeta.facets, logo: reportLogo(), lang: document.documentElement.lang, at: idsMeta.at ? new Date(idsMeta.at) : new Date() }), 'text/html;charset=utf-8') }),
    h('button', { class: 'link', text: t('ids.issues'), onclick: idsIssues })));
  panel.replaceChildren(...parts);
}

// ------------------------------------------------------------------ saved in the project (#376)
export function idsProjectState() {
  if (!idsResults) return undefined;
  return { name: idsName, at: idsMeta.at, text: idsMeta.text.length < 2e6 ? idsMeta.text : '',
    results: idsResults.map((e) => ({ model: e.model.name, fileSize: e.fileSize, report: e.report })) };
}

/** Results of a saved project: matched to the open models by name; a model whose file size changed is marked. */
export function restoreIdsResults(st) {
  idsResults = null; idsOpen.clear(); idsViews.clear();
  const list = Array.isArray(st?.results) ? st.results.filter((r) => r?.report && Array.isArray(r.report.specs)) : [];
  const res = list.map((r) => {
    const model = viewer.models.find((m) => m.name === r.model);
    return model && { model, report: r.report, fileSize: +r.fileSize || 0, stale: !!r.fileSize && r.fileSize !== model.fileSize };
  }).filter(Boolean);
  if (res.length) {
    idsResults = res;
    idsName = String(st.name || '');
    const text = typeof st.text === 'string' ? st.text : '';
    idsMeta = { at: typeof st.at === 'string' ? st.at : null, text, facets: text ? readFacets(text) : null };
  }
  renderIds();
}

// ====================================================================== compare
export let comparison = null;
const cmpOpen = { added: true, removed: true, changed: true };

export function openCompareDialog() {
  if (viewer.models.length < 2) return toast(t('cmp.needTwo'));
  const opts = viewer.models.map((m, i) => [String(m.uid), `${i + 1}. ${modelTitle(m)}`]);
  $('#cmp-old').replaceChildren(...opts.map(([v, l], i) => h('option', { value: v, text: l, selected: i === 0 })));
  $('#cmp-new').replaceChildren(...opts.map(([v, l], i) => h('option', { value: v, text: l, selected: i === opts.length - 1 })));
  // property names to pick from, from the indexes already built
  const keys = new Set(viewer.models.flatMap((m) => [...(m._pindex?.keys.keys() || [])]).filter((k) => !/^(calc:|attr:Model$)/.test(k)).map((k) => k.replace(/^(attr|pset):/, '')));
  $('#cmp-prop-list').replaceChildren(...[...keys].sort().slice(0, 500).map((k) => h('option', { value: k })));
  $('#compare-dialog').showModal();
}

export async function runCompare() {
  const oldM = viewer.models.find((m) => String(m.uid) === $('#cmp-old').value);
  const newM = viewer.models.find((m) => String(m.uid) === $('#cmp-new').value);
  if (!oldM || !newM || oldM === newM) return toast(t('cmp.pickTwo'));
  const by = MATCH_KEYS.filter((k) => $(`#cmp-by-${k}`).checked);
  const name = $('#cmp-prop').value.trim();
  // "Pset_X.Y" is a property, a plain word an attribute (Name, ObjectType …)
  const prop = /^(attr|pset):/.test(name) ? name : name.includes('.') ? `pset:${name}` : `attr:${name}`;
  if (!by.length) return toast(t('cmp.noKey'));
  if (by.includes('prop') && !name) return toast(t('cmp.noProp'));
  $('#compare-dialog').close();
  if (comparison) clearComparison(comparison);
  try {
    comparison = await withLoading(async (progress) => {
      for (const m of [oldM, newM]) {
        if (!m._pindex || m._pindex.version !== m.version) await m.buildPropertyIndex((f) => progress(t('flt.building', { name: m.name }), f * 0.6), { lang: document.documentElement.lang });
      }
      progress(t('cmp.running'), 0.6);
      return compareModels(oldM, newM, (f) => progress(t('cmp.running'), 0.6 + 0.4 * f), { by, prop });
    });
  } catch (e) {
    console.error(e);
    return toast(t('cmp.failed', { error: e.message || e }));
  }
  comparison.showUnchanged = $('#cmp-unchanged').checked;
  for (const m of viewer.models) if (m !== oldM && m !== newM) m.setVisible(false);
  showComparison(comparison, { showUnchanged: comparison.showUnchanged });
  renderComparison();
  refreshVisibilityUi();
  renderModels();
}

export function endComparison() {
  if (!comparison) return;
  clearComparison(comparison);
  comparison = null;
  renderComparison();
  refreshVisibilityUi();
}

export function renderComparison() {
  const panel = $('#cmp-panel');
  panel.hidden = !comparison;
  if (!comparison) { panel.replaceChildren(); return; }
  const c = comparison;
  const dot = (k) => h('span', { class: 'cmp-dot', style: `background:#${CMP_COLORS[k].toString(16).padStart(6, '0')}` });
  const row = (model, id, extra = null, kind = '') => {
    const r = h('div', { class: `cmp-row ${kind}` },
      h('div', { class: 'cmp-row-head' }, h('span', { class: 'lbl', text: model.label(id) }), h('span', { class: 'cls', text: model.typeName(id) })),
      extra);
    r.addEventListener('click', () => {
      select(model, [id], { activeId: id });
      const b = model.getBox([id]);
      if (!b.isEmpty()) viewer.fitBox(b);
    });
    return r;
  };
  const LIMIT = 300;
  const group = (key, items, make) => {
    const head = h('button', { class: 'cmp-group-head' }, dot(key), h('span', { text: t(`cmp.${key}`) }), h('b', { text: fmtNum(items.length) }), h('span', { class: 'caret', text: cmpOpen[key] ? '▾' : '▸' }));
    head.addEventListener('click', () => { cmpOpen[key] = !cmpOpen[key]; renderComparison(); });
    const body = cmpOpen[key] ? h('div', { class: 'cmp-group-body' }, items.slice(0, LIMIT).map(make),
      items.length > LIMIT ? h('div', { class: 'muted small', text: t('cmp.more', { n: fmtNum(items.length - LIMIT) }) }) : null) : null;
    return h('div', { class: 'cmp-group' }, head, body);
  };
  const diffTable = (ch) => {
    const lines = [...ch.diffs.slice(0, 12).map((d) => [keyLabel(d.key), `${fmtCmp(d.a)} → ${fmtCmp(d.b)}`]), ...geomText(ch.geom)];
    if (ch.diffs.length > 12) lines.push(['…', t('cmp.moreDiffs', { n: ch.diffs.length - 12 })]);
    return h('table', { class: 'cmp-diffs' }, lines.map(([k, v]) => h('tr', {}, h('td', { text: k }), h('td', { text: v }))));
  };
  const file = `comparison-${c.newM.name.replace(/\.ifc$/i, '')}`;
  const unchangedToggle = h('input', { type: 'checkbox', checked: c.showUnchanged });
  unchangedToggle.addEventListener('change', () => {
    c.showUnchanged = unchangedToggle.checked;
    clearComparison(c);
    showComparison(c, { showUnchanged: c.showUnchanged });
    refreshVisibilityUi();
  });
  panel.replaceChildren(
    h('div', { class: 'cmp-head' },
      h('b', { text: t('cmp.title') }), h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: t('cmp.end'), html: ICONS.close, onclick: endComparison })),
    h('div', { class: 'muted small', text: `${c.oldM.name} → ${c.newM.name}` }),
    h('div', { class: 'cmp-summary', text: summaryText(c) }),
    h('div', { class: 'muted small cmp-match', text: matchText(c) }),
    h('label', { class: 'chk' }, unchangedToggle, h('span', { text: t('cmp.showUnchanged') })),
    group('added', c.added, (id) => row(c.newM, id, null, 'added')),
    group('removed', c.removed, (id) => row(c.oldM, id, null, 'removed')),
    group('changed', c.changed, (ch) => row(c.newM, ch.b, diffTable(ch), 'changed')),
    h('div', { class: 'cmp-foot' },
      h('button', { class: 'link', text: t('cmp.exportCsv'), onclick: () => download(`${file}.csv`, comparisonCsv(c), 'text/csv;charset=utf-8') }),
      h('button', { class: 'link', text: t('cmp.exportXlsx'), onclick: () => download(`${file}.xlsx`, comparisonXlsx(c), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') }),
      h('button', { class: 'link', text: t('cmp.exportHtml'), onclick: () => download(`${file}.html`, comparisonHtml(c, { snapshot: viewer.screenshot(), lang: document.documentElement.lang }), 'text/html;charset=utf-8') }),
      h('button', { class: 'link', text: t('cmp.end'), onclick: endComparison })),
  );
}

function fmtCmp(v) {
  if (v === undefined) return '—';
  return typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 6 }) : String(v);
}

/** IDS results and a comparison of models that are no longer open are dropped. */
export function dropStaleChecks() {
  if (idsResults && idsResults.some((e) => !viewer.models.includes(e.model))) { idsResults = null; renderIds(); }
  if (comparison && (!viewer.models.includes(comparison.oldM) || !viewer.models.includes(comparison.newM))) { comparison = null; renderComparison(); }
}

