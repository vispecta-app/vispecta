// IDS editor (#325): write or change an IDS file (specifications with applicability and requirements),
// save it as .ids and run the check on the loaded models straight away. The document model and the
// XML live in ../idsdoc.js.
import { t } from '../i18n.js';
import { readIds, writeIds, emptyIds, newSpec, newFacet, valueText, valueFrom, idsProblems, FACET_PARTS, FACET_TYPES, IFC_VERSIONS, RELATIONS } from '../idsdoc.js';
import { $, $$, download, ICONS, h, toast, viewer, withLoading } from './core.js';
import { runIdsText } from './checks.js';
import { TEMPLATE, tableToSpecs, specsToTable, parseCsv, readCsvText } from '../idstable.js';
import { readXlsx, writeXlsx } from '../xlsx.js';

let doc = null;
const dlg = $('#ids-editor');
dlg.prepend(h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })));

/** Which datalist suggests names for a value part. */
const LISTS = { 'entity.name': 'idse-classes', 'partOf.name': 'idse-classes', 'property.propertySet': 'idse-psets', 'property.baseName': 'idse-props', 'attribute.name': 'idse-attrs' };
const ATTRS = ['Name', 'Description', 'ObjectType', 'Tag', 'LongName', 'PredefinedType', 'GlobalId'];
const APP_CARD = { required: ['1', 'unbounded'], optional: ['0', 'unbounded'], prohibited: ['0', '0'] };

/** Opens the editor with this IDS text, or with the document being edited (a new one if none). */
export async function openIdsEditor(text = null) {
  if (text != null && !load(text)) return;
  doc ||= emptyIds();
  render();
  dlg.showModal();
  await fillPickers();
}

function load(text) {
  try { doc = readIds(new DOMParser().parseFromString(text, 'application/xml')); return true; } catch { toast(t('idse.readFailed')); return false; }
}

/** Names from the loaded models for the class, property set, property and attribute pickers. */
async function fillPickers() {
  const fill = (id, names) => $(`#${id}`).replaceChildren(...[...names].sort().slice(0, 1000).map((v) => h('option', { value: v })));
  fill('idse-classes', new Set(viewer.models.flatMap((m) => [...(m.classes?.keys() || [])].map((c) => c.toUpperCase()))));
  fill('idse-attrs', ATTRS);
  const lang = document.documentElement.lang;
  try {
    await withLoading(async (progress) => {
      const ms = viewer.models.filter((m) => m.buildPropertyIndex);
      for (let i = 0; i < ms.length; i++) await ms[i].buildPropertyIndex((f) => progress(t('flt.building', { name: ms[i].name }), (i + f) / ms.length), { lang });
    });
  } catch (e) { console.warn('IDS editor: property names', e); }
  const psets = new Set(), props = new Set();
  for (const m of viewer.models) for (const k of m._pindex?.keys.keys() || []) {
    const m2 = /^pset:([^.]+)\.(.+)$/.exec(k);
    if (m2) { psets.add(m2[1]); props.add(m2[2]); }
  }
  fill('idse-psets', psets);
  fill('idse-props', props);
}

// ------------------------------------------------------------------ rendering
const field = (label, input) => h('label', { class: 'field' }, h('span', { text: label }), input);
const textIn = (obj, key, props = {}) => h('input', { value: obj[key] ?? '', ...props, oninput: (e) => { obj[key] = e.target.value; props.onchange2?.(e); } });
const options = (items, current) => items.map(([v, label]) => h('option', { value: v, text: label, selected: v === current }));

function render() {
  for (const el of $$('#ids-editor [data-info]')) el.value = doc.info[el.dataset.info] ?? '';
  $('#idse-specs').replaceChildren(...doc.specs.map(specEl));
}

function specEl(s, i) {
  const summary = h('summary', { text: s.attrs.name || `#${i + 1}` });
  const versions = new Set((s.attrs.ifcVersion || '').split(/\s+/).filter(Boolean));
  const card = Object.entries(APP_CARD).find(([, [a, b]]) => s.applicabilityAttrs.minOccurs === a && (s.applicabilityAttrs.maxOccurs ?? 'unbounded') === b)?.[0] || 'optional';
  return h('details', { class: 'idse-spec', open: true },
    summary,
    h('div', { class: 'grid2' },
      field(t('idse.s.name'), textIn(s.attrs, 'name', { onchange2: (e) => { summary.textContent = e.target.value || `#${i + 1}`; } })),
      field(t('idse.s.identifier'), textIn(s.attrs, 'identifier'))),
    field(t('idse.s.description'), textIn(s.attrs, 'description')),
    field(t('idse.s.instructions'), textIn(s.attrs, 'instructions')),
    h('div', { class: 'idse-row' },
      h('fieldset', { class: 'idse-ifc' }, h('legend', { text: t('idse.s.ifc') }), IFC_VERSIONS.map((v) => h('label', { class: 'chk' },
        h('input', { type: 'checkbox', checked: versions.has(v), onchange: (e) => {
          e.target.checked ? versions.add(v) : versions.delete(v);
          s.attrs.ifcVersion = IFC_VERSIONS.filter((x) => versions.has(x)).concat([...versions].filter((x) => !IFC_VERSIONS.includes(x))).join(' ');
        } }), h('span', { text: v })))),
      field(t('idse.appCard'), h('select', { onchange: (e) => { [s.applicabilityAttrs.minOccurs, s.applicabilityAttrs.maxOccurs] = APP_CARD[e.target.value]; } },
        options(Object.keys(APP_CARD).map((k) => [k, t(`idse.ac.${k}`)]), card)))),
    facetList(s, 'applicability', t('idse.applic')),
    facetList(s, 'requirements', t('idse.reqs')),
    h('div', { class: 'idse-row' },
      h('button', { class: 'btn sm', type: 'button', text: t('idse.removeSpec'), onclick: () => { doc.specs.splice(i, 1); render(); } })));
}

function facetList(s, which, title) {
  const list = s[which];
  const inReq = which === 'requirements';
  const add = h('select', { 'aria-label': `${title}: ${t('idse.addFacet')}`, onchange: (e) => {
    if (!e.target.value) return;
    list.push(newFacet(e.target.value, inReq));
    render();
  } }, h('option', { value: '', text: t('idse.addFacet') }), FACET_TYPES.map((x) => h('option', { value: x, text: t(`idse.t.${x}`) })));
  return h('div', { class: 'idse-facets' }, h('h3', { text: title }), list.map((f, j) => facetEl(f, inReq, () => { list.splice(j, 1); render(); })), add);
}

function facetEl(f, inReq, remove) {
  const head = [h('b', { text: t(`idse.t.${f.type}`) })];
  if (inReq && f.type !== 'entity') {
    const cards = f.type === 'partOf' ? ['required', 'prohibited'] : ['required', 'optional', 'prohibited'];
    head.push(h('select', { 'aria-label': t('idse.card'), onchange: (e) => { f.attrs.cardinality = e.target.value; } },
      options(cards.map((c) => [c, t(`idse.c.${c}`)]), f.attrs.cardinality || 'required')));
  }
  if (f.type === 'partOf') {
    head.push(h('select', { 'aria-label': t('idse.relation'), onchange: (e) => { f.attrs.relation = e.target.value; } },
      options([['', t('idse.relAny')], ...RELATIONS.map((r) => [r, r])], f.attrs.relation || '')));
  }
  if (f.type === 'property') head.push(textIn(f.attrs, 'dataType', { placeholder: t('idse.dataType'), 'aria-label': t('idse.dataType'), list: 'idse-types', class: 'idse-dt' }));
  if (inReq) head.push(textIn(f.attrs, 'instructions', { placeholder: t('idse.s.instructions'), 'aria-label': t('idse.s.instructions') }));
  head.push(h('button', { class: 'icon-btn', type: 'button', html: ICONS.close, title: t('idse.remove'), 'aria-label': t('idse.remove'), onclick: remove }));
  return h('div', { class: 'idse-facet' }, h('div', { class: 'idse-row' }, head), FACET_PARTS[f.type].map((p) => valueEl(f, p)));
}

function valueEl(f, part) {
  const cur = valueText(f.parts[part]);
  let kept = f.parts[part];
  const label = t(`idse.p.${part}`);
  const modes = ['eq', 'enum', 'pattern', 'range', ...(cur.mode === 'kept' ? ['kept'] : [])];
  const input = h('input', { value: cur.text, 'aria-label': label, list: LISTS[`${f.type}.${part}`], readonly: cur.mode === 'kept',
    placeholder: t(`idse.ph.${cur.mode}`) });
  const mode = h('select', { 'aria-label': `${label}: ${t('idse.mode')}` }, options(modes.map((m) => [m, t(`idse.m.${m}`)]), cur.mode));
  const update = () => {
    const v = valueFrom(mode.value, input.value, kept);
    if (v) f.parts[part] = v; else delete f.parts[part];
  };
  mode.addEventListener('change', () => {
    if (input.readOnly) { input.readOnly = false; input.value = ''; kept = null; } // leaving "kept": start over
    input.placeholder = t(`idse.ph.${mode.value}`);
    update();
  });
  input.addEventListener('input', update);
  return h('div', { class: 'idse-val' }, h('span', { text: label }), mode, input);
}

// ------------------------------------------------------------------ actions
for (const el of $$('#ids-editor [data-info]')) el.addEventListener('input', () => { doc.info[el.dataset.info] = el.value; });
$('#idse-new').addEventListener('click', () => { doc = emptyIds(); render(); });
$('#idse-open').addEventListener('click', () => $('#idse-file').click());
$('#idse-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file && load(await file.text())) render();
});
$('#idse-add-spec').addEventListener('click', () => { doc.specs.push(newSpec(doc.specs.length + 1)); render(); });

/** The document as IDS text, or null (with a message) when it would not be valid. */
function idsText() {
  const problems = idsProblems(doc);
  if (problems.length) {
    toast(problems.slice(0, 3).map(([k, p]) => t(k, { ...p, facet: p.facet && t(`idse.t.${p.facet}`) })).join(' · '));
    return null;
  }
  return writeIds(doc);
}
const fileName = () => `${(doc.info.title || 'requirements').replace(/[\\/:*?"<>|]+/g, '_').trim()}.ids`;

$('#idse-save').addEventListener('click', () => {
  const text = idsText();
  if (text) download(fileName(), text, 'application/xml');
});
$('#idse-run').addEventListener('click', () => {
  const text = idsText();
  if (!text) return;
  dlg.close();
  runIdsText(text, fileName());
});


// ------------------------------------------------------------------ requirement table (#384)
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const xlsxOf = (rows) => writeXlsx([{ name: 'Requirements', rows }], { title: doc.info.title || 'IDS' });
let pending = null;
const tbl = $('#idse-tbl');

$('#idse-tbl-template').addEventListener('click', () => download('ids-requirements-template.xlsx', xlsxOf(TEMPLATE), XLSX));
$('#idse-tbl-export').addEventListener('click', () => {
  const { rows, lost } = specsToTable(doc);
  if (lost.length) toast(t('idse.tbl.lost', { n: lost.length, names: lost.slice(0, 3).join(', ') }));
  download(fileName().replace(/\.ids$/, '.xlsx'), xlsxOf(rows), XLSX);
});
$('#idse-tbl-import').addEventListener('click', () => $('#idse-tbl-file').click());
$('#idse-tbl-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const rows = /\.xlsx$/i.test(file.name) ? readXlsx(new Uint8Array(await file.arrayBuffer())) : parseCsv(await readCsvText(file));
    pending = tableToSpecs(rows);
  } catch (err) {
    toast(t(err.message === 'no-class' ? 'idse.tbl.noClass' : 'idse.tbl.readFailed'));
    return;
  }
  // nothing is taken over before Replace/Append: bad rows are listed with their row number and left out
  $('#idse-tbl-sum').textContent = t('idse.tbl.sum', { rows: pending.rows, specs: pending.specs.length, errors: pending.errors.length });
  $('#idse-tbl-errors').replaceChildren(...pending.errors.map((x) => h('li', { text: t('idse.tbl.row', { row: x.row, reason: t(x.key) }) })));
  $('#idse-tbl-replace').disabled = $('#idse-tbl-append').disabled = !pending.specs.length;
  tbl.hidden = false;
});
const takeTable = (replace) => {
  if (replace) doc.specs = [];
  doc.specs.push(...pending.specs);
  pending = null;
  tbl.hidden = true;
  render();
};
$('#idse-tbl-replace').addEventListener('click', () => takeTable(true));
$('#idse-tbl-append').addEventListener('click', () => takeTable(false));
$('#idse-tbl-cancel').addEventListener('click', () => { pending = null; tbl.hidden = true; });
