// Properties by rule (#331): Tools → Properties from a rule table. A CSV or XLSX file with one rule
// per row (src/rules.js) is matched against all models or the selection, shown with the number of
// elements per rule, and applied as one undo step.
import { fmtNum, t } from '../i18n.js';
import { matchRules, parseRules, templateCsv } from '../rules.js';
import { parseCsv, readCsvText } from '../idstable.js';
import { readXlsx } from '../xlsx.js';
import { KIND_TYPES, parseTyped } from '../model.js';
import { $, ICONS, download, h, state, toast, viewer, withLoading } from './core.js';
import { renderModels } from './browser.js';
import { renderTree, searchIndex } from './tree.js';
import { history } from '../main.js';
import { renderProps } from './props.js';

let dialog = null;

const editable = () => viewer.models.filter((m) => m.setPropertyOnElements && m.elementIds?.size);

export function openRules() {
  if (!editable().length) return toast(t('rules.noModels'));
  dialog?.remove();
  const selCount = [...state.selection].reduce((n, [m, s]) => n + (m.setPropertyOnElements ? s.size : 0), 0);
  const file = h('input', { type: 'file', id: 'rules-file', accept: '.csv,.txt,.xlsx' });
  const scope = h('select', { id: 'rules-scope' },
    h('option', { value: 'all', text: t('rules.all') }),
    selCount ? h('option', { value: 'sel', text: t('rules.sel', { n: fmtNum(selCount) }) }) : null);
  const tbody = h('tbody');
  const errs = h('ul', { class: 'warn small', id: 'rules-errors', hidden: true });
  const run = h('button', { class: 'btn primary', id: 'rules-run', text: t('rules.run'), disabled: true });
  let rules = [], plan = []; // plan: [{model, matches: [[rule, ids]]}]

  async function preview() {
    run.disabled = true;
    tbody.replaceChildren();
    const f = file.files[0];
    if (!f) return;
    let rows;
    try {
      rows = /\.xlsx$/i.test(f.name) ? readXlsx(new Uint8Array(await f.arrayBuffer())) : parseCsv(await readCsvText(f));
    } catch (e) { console.error(e); return toast(t('rules.readFailed', { error: e.message || e })); }
    const parsed = parseRules(rows);
    // a value that can't be written as its kind (a number "abc") is named here: at Run it would stop
    // the table half way, with the rows before it written
    rules = parsed.rules.filter((r) => {
      if (!r.pset || r.value === '') return true;
      try { parseTyped(KIND_TYPES[r.kind], r.value); return true; } catch (e) { parsed.errors.push({ row: r.row, text: e.message }); return false; }
    });
    parsed.errors.sort((a, b) => a.row - b.row);
    errs.replaceChildren(...parsed.errors.map((e) => h('li', { text: `${t('rules.row', { n: e.row })}: ${e.text ?? t(`rules.err.${e.key}`, e)}` })));
    errs.hidden = !parsed.errors.length;
    const sel = scope.value === 'sel';
    const models = sel ? editable().filter((m) => state.selection.get(m)?.size) : editable();
    plan = [];
    await withLoading(async (progress) => {
      for (const [i, m] of models.entries()) {
        const index = await m.buildPropertyIndex((x) => progress(t('rules.matching'), (i + x) / models.length));
        plan.push({ model: m, matches: matchRules(rules, index, sel ? state.selection.get(m) : null) });
      }
    });
    const count = (r) => plan.reduce((n, p) => n + p.matches.find(([x]) => x === r)[1].length, 0);
    tbody.replaceChildren(...rules.map((r) => h('tr', {},
      h('td', { class: 'muted', text: String(r.row) }),
      h('td', { text: [r.cls || '*', r.name && r.name !== '*' ? `"${r.name}"` : '', r.ifKey ? `${r.ifKey} = ${r.ifValue || '*'}` : ''].filter(Boolean).join(' · ') }),
      h('td', { text: `${r.pset ? `${r.pset}.` : ''}${r.prop} = ${r.value}` }),
      h('td', { class: 'num', text: fmtNum(count(r)) }))));
    run.disabled = !rules.some((r) => count(r) > 0);
  }

  file.addEventListener('change', preview);
  scope.addEventListener('change', preview);
  run.addEventListener('click', async () => {
    run.disabled = true;
    let applied = 0, elements = 0;
    try {
      // all edits in one go: the history takes one snapshot after them, so one undo takes them all back
      for (const { model, matches } of plan) {
        for (const [r, ids] of matches) {
          if (!ids.length) continue;
          if (r.pset) await model.setPropertyOnElements(ids, r.pset, r.prop, r.value, r.kind);
          else model.setAttributeOnElements(ids, r.prop, r.value);
          applied++;
          elements += ids.length;
        }
        searchIndex.delete(model);
      }
    } catch (e) {
      console.error(e);
      toast(e.message || String(e));
    }
    renderModels();
    renderTree();
    await renderProps({ keepScroll: true });
    history.commit();
    dialog.close();
    toast(t('rules.done', { rules: fmtNum(applied), n: fmtNum(elements) }), true);
  });

  dialog = h('dialog', { id: 'rules-dialog', 'aria-labelledby': 'rules-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'rules-title', text: t('rules.title') }),
    h('p', { class: 'muted small', text: t('rules.help') }),
    h('div', { class: 'batch-grid' },
      h('label', { for: 'rules-file', text: t('rules.file') }), file,
      h('label', { for: 'rules-scope', text: t('rules.scope') }), scope),
    h('button', { class: 'btn sm', id: 'rules-template', text: t('rules.template'), onclick: () => download('vispecta-rules.csv', new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' })) }),
    errs,
    h('table', { class: 'props rules-table' },
      h('thead', {}, h('tr', {}, ...['rules.colRow', 'rules.colMatch', 'rules.colWrite', 'rules.colCount'].map((k) => h('th', { text: t(k) })))),
      tbody),
    h('div', { class: 'dialog-btns' }, run));
  dialog.addEventListener('close', () => dialog?.remove());
  document.body.append(dialog);
  dialog.showModal();
  $('#rules-file', dialog).focus();
}
