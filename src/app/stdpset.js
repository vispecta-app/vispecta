// Add a standard property or quantity set (#343): buildingSMART's Pset_* and Qto_* templates for IFC4
// and IFC4X3 that apply to every selected element (class and predefined type), with each property's IFC
// value type. Tick properties, fill values and add the set to the whole selection (IfcModel.addPropertySet,
// undoable). A quantity left empty gets each element's calculated value (IfcModel.addQuantitySet, qtoCalc).
// The templates come from IfcOpenShell (scripts/make-pset-templates.py) and are bundled: no network.
import { fmtNum, t } from '../i18n.js';
import { fmtValue } from '../ifc.js';
import { qtoCalc } from '../model.js';
import { $, ICONS, h, state, toast } from './core.js';

let templates = null;
const load = () => (templates ||= import('../psettemplates.json').then((m) => m.default));

/** The template schema of a model: IFC4X3 for IFC4X3*, IFC4 for IFC4 (ADD2 …), else null (IFC2X3). */
export const templateSchema = (schema) => (/^IFC4X3/i.test(schema) ? 'IFC4X3' : /^IFC4/i.test(schema) ? 'IFC4' : null);

/**
 * The indexes of the sets in `tpl` (one schema of psettemplates.json) that apply to all `keys`:
 * [class, predefined type] of each selected element. Common and base quantity sets of the class first.
 */
export function applicableSets(tpl, keys) {
  let common = null;
  for (const [cls, pdt] of keys) {
    const s = new Set([...(tpl.cls[cls] || []), ...(pdt ? tpl.cls[`${cls}/${pdt}`] || [] : [])]);
    common = common ? new Set([...common].filter((i) => s.has(i))) : s;
    if (!common.size) break;
  }
  const name = (i) => tpl.psets[i].n;
  const first = (i) => /(Common|BaseQuantities)$/.test(name(i));
  return [...(common || [])].sort((a, b) => (first(b) - first(a)) || name(a).localeCompare(name(b)));
}

let dialog = null;

/** commit(model, fn): runs an edit and refreshes the panel (props.js). */
export async function openStdPset(commit) {
  const sel = [...state.selection].filter(([, set]) => set.size);
  if (!sel.length) return;
  const schemas = new Set(sel.map(([m]) => templateSchema(m.schema)));
  if (schemas.has(null)) return toast(t('sp.noSchema', { schema: sel.find(([m]) => !templateSchema(m.schema))[0].schema }));
  if (schemas.size > 1) return toast(t('sp.mixed'));
  const tpl = (await load())[[...schemas][0]];

  // class and predefined type of the selected elements (USERDEFINED/NOTDEFINED: the class only)
  const keys = new Map();
  for (const [m, set] of sel) for (const id of set) {
    const cls = m.typeName(id);
    let pdt = '';
    try { pdt = fmtValue(m.api.GetLine(m.modelID, id, false)?.PredefinedType) || ''; } catch { /* no line */ }
    if (/^(USERDEFINED|NOTDEFINED)$/.test(pdt)) pdt = '';
    keys.set(`${cls}/${pdt}`, [cls, pdt]);
  }
  const sets = applicableSets(tpl, keys.values());
  const count = sel.reduce((n, [, s]) => n + s.size, 0);
  const classes = [...new Set([...keys.values()].map(([c]) => c))];

  dialog?.remove();
  const search = h('input', { type: 'search', id: 'sp-search', placeholder: t('sp.search') });
  const list = h('select', { id: 'sp-set', size: 8 });
  const desc = h('p', { class: 'muted small sp-desc' });
  const note = h('p', { class: 'muted small' });
  const tbody = h('tbody');
  const run = h('button', { class: 'btn primary', id: 'sp-run', text: t('edit.applyTo', { n: fmtNum(count) }), disabled: true });
  let rows = [];
  // a length is typed in the model's unit (mm in many models): shown when all selected models agree
  const unit = (type) => { const u = new Set(sel.map(([m]) => m.unitOf?.(type) || '')); return u.size === 1 ? [...u][0] : ''; };

  function fillList() {
    const q = search.value.trim().toLowerCase();
    const shown = sets.filter((i) => !q || tpl.psets[i].n.toLowerCase().includes(q));
    list.replaceChildren(...shown.map((i) => h('option', { value: String(i), text: tpl.psets[i].n, title: tpl.psets[i].d })));
    if (shown.length && !shown.includes(+list.value)) { list.value = String(shown[0]); showSet(); }
  }

  function showSet() {
    const ps = tpl.psets[+list.value];
    desc.textContent = ps?.d || '';
    note.textContent = t(ps?.q ? 'sp.qNote' : 'sp.note');
    rows = (ps?.p || []).map(([name, type, values, d]) => {
      const calc = ps.q ? qtoCalc(name) : null;
      const tick = h('input', { type: 'checkbox', 'aria-label': name, checked: !!calc });
      const bool = /^Ifc(Boolean|Logical)$/.test(type);
      const input = values || bool
        ? h('select', {}, h('option', { value: '', text: '—' }), (values || ['true', 'false']).map((v) => h('option', { value: v, text: bool ? t(`val.${v}`) : v })))
        : h('input', { type: 'text', placeholder: calc ? t('sp.calc') : type.replace(/^Ifc|Measure$/g, '') + (unit(type) ? ` (${unit(type)})` : '') });
      // a value ticks its property; an emptied one stays ticked (it is added without a value)
      input.addEventListener(values || bool ? 'change' : 'input', () => { if (input.value) tick.checked = true; check(); });
      tick.addEventListener('change', check);
      return { name, type, calc, enum: !!values, tick, input, tr: h('tr', { title: d }, h('td', {}, tick), h('td', { text: name }), h('td', {}, input), h('td', { class: 'muted small', text: values ? t('sp.enum') : type })) };
    });
    tbody.replaceChildren(...rows.map((r) => r.tr));
    check();
  }

  // a quantity needs a value: typed, or calculated
  const unfilled = (r) => tpl.psets[+list.value]?.q && r.tick.checked && !r.calc && !r.input.value.trim();
  function check() { run.disabled = !rows.some((r) => r.tick.checked) || rows.some(unfilled); }

  search.addEventListener('input', fillList);
  list.addEventListener('change', showSet);
  run.addEventListener('click', async () => {
    const { n: psetName, q: isQto } = tpl.psets[+list.value];
    const props = rows.filter((r) => r.tick.checked).map((r) => ({ name: r.name, type: r.type.toUpperCase(), value: r.input.value.trim(), enum: r.enum, calc: r.calc }));
    if (isQto) {
      const total = { created: 0, edited: 0, added: 0, missing: 0, shared: 0 };
      for (const [m, set] of sel) {
        const r = await commit(m, () => m.addQuantitySet([...set], psetName, props));
        if (!r) return;
        for (const k of Object.keys(total)) total[k] += r[k];
      }
      dialog.close();
      return toast([t('sp.qDone', total), total.missing && t('sp.qMissing', { n: total.missing }), total.shared && t('sp.qShared', { n: total.shared })].filter(Boolean).join(' '), true);
    }
    const total = { edited: 0, added: 0, created: 0, others: 0 };
    for (const [m, set] of sel) {
      const r = await commit(m, () => m.addPropertySet([...set], psetName, props));
      if (!r) return;
      for (const k of Object.keys(total)) total[k] += r[k];
    }
    dialog.close();
    toast(t('edit.batchDone', total) + (total.others ? ` ${t('edit.batchOthers', { n: total.others })}` : ''), true);
  });

  dialog = h('dialog', { id: 'std-pset-dialog', 'aria-labelledby': 'std-pset-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'std-pset-title', text: t('sp.title') }),
    h('p', { class: 'muted small', text: t('sp.for', { n: fmtNum(count), classes: classes.slice(0, 4).join(', ') + (classes.length > 4 ? ' …' : '') }) }),
    sets.length
      ? h('div', {}, search, list, desc,
        h('table', { class: 'props sp-props' }, tbody),
        note,
        h('div', { class: 'dialog-btns' }, run))
      : h('p', { class: 'empty-hint', text: t('sp.none') }));
  dialog.addEventListener('close', () => dialog?.remove());
  document.body.append(dialog);
  fillList();
  dialog.showModal();
  (sets.length ? $('#sp-set', dialog) : dialog).focus();
}
