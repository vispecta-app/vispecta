// IDS as a requirement table (#384): one row per requirement, rows with the same specification and
// applicability become one specification. Read from .xlsx/.csv rows, written back as the same table.
// No UI here: the IDS editor (app/idseditor.js) shows the preview and the row errors.
import { valueText, valueFrom, IFC_VERSIONS } from './idsdoc.js';

/** The table's columns, in template order. Headers are matched case-insensitively. */
export const COLUMNS = ['Specification', 'Description', 'IFC version', 'Class', 'Predefined type', 'Filter property set', 'Filter property', 'Filter value',
  'Property set', 'Property', 'Data type', 'Value', 'Cardinality', 'Instructions'];
const KEYS = ['spec', 'desc', 'ifc', 'cls', 'pdt', 'fPset', 'fProp', 'fVal', 'pset', 'prop', 'dt', 'val', 'card', 'instr'];
const CARDS = ['required', 'optional', 'prohibited'];
const RANGE = /^\s*(-?\d[\d.eE+-]*)?\s*\.\.\s*(-?\d[\d.eE+-]*)?\s*$/;

/** Rows of the downloadable template (header first): checks that hold on the railway sample. */
export const TEMPLATE = [COLUMNS,
  ['Track elements', 'Sleepers and rails have a name and a tag', 'IFC4X3_ADD2', 'IFCTRACKELEMENT', '', '', '', '', '', 'Name', '', '', 'required', 'Name every track element'],
  ['Track elements', 'Sleepers and rails have a name and a tag', 'IFC4X3_ADD2', 'IFCTRACKELEMENT', '', '', '', '', '', 'Tag', '', '/S[12]-[0-9]{4}/', 'optional', 'Tag as S<track>-<number>'],
  ['Track cross-section', '', 'IFC4X3_ADD2', 'IFCTRACKELEMENT', '', 'Vispecta_Track', 'Profile', '', 'Vispecta_Track', 'TrackSpacing_fs', 'IFCREAL', '4..6', 'required', 'Track distance in metres'],
  ['Track cross-section', '', 'IFC4X3_ADD2', 'IFCTRACKELEMENT', '', 'Vispecta_Track', 'Profile', '', 'Vispecta_Track', 'RailInclination', 'IFCLABEL', '1:20 | 1:40', 'required', ''],
  ['Columns and footings', '', 'IFC4X3_ADD2', 'IFCCOLUMN | IFCFOOTING', '', '', '', '', '', 'Description', '', '', 'optional', ''],
];

/** A cell's text as an IDS value: "A | B" one of, "/…/" pattern, "min..max" range, "…" in quotes as is, else the value. */
export function cellToValue(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const q = /^"(.*)"$/s.exec(s);
  if (q) return { simple: q[1] };
  const p = /^\/(.+)\/$/s.exec(s);
  if (p) return valueFrom('pattern', p[1]);
  if (s.includes('|')) return valueFrom('enum', s);
  if (RANGE.test(s) && s !== '..') return valueFrom('range', s);
  return { simple: s };
}

/** The reverse of cellToValue; null for a value a cell cannot hold. */
export function valueToCell(v) {
  if (!v) return '';
  const { mode, text } = valueText(v);
  if (mode === 'eq') return /\||^\/.*\/$|^".*"$/s.test(text) || RANGE.test(text) ? `"${text}"` : text;
  if (mode === 'enum') return v.facets.some((f) => f[1].includes('|')) ? null : text;
  if (mode === 'pattern') return `/${text}/`;
  if (mode === 'range') return text;
  return null;
}

/**
 * Table rows (header first) -> { specs, errors, rows }: errors [{ row, key }] with the 1-based row
 * number and an i18n key; a row with an error is left out whole. Throws 'no-class' without a Class column.
 */
export function tableToSpecs(table) {
  const head = (table[0] || []).map((h) => String(h ?? '').trim().toLowerCase());
  const at = Object.fromEntries(KEYS.map((k, i) => [k, head.indexOf(COLUMNS[i].toLowerCase())]));
  if (at.cls < 0) throw new Error('no-class');
  const specs = [], byKey = new Map(), errors = [];
  let rows = 0;
  table.slice(1).forEach((cells, i) => {
    const r = Object.fromEntries(KEYS.map((k) => [k, at[k] < 0 ? '' : String(cells[at[k]] ?? '').trim()]));
    if (!Object.values(r).some(Boolean)) return;
    rows++;
    const ifc = (r.ifc || 'IFC4X3_ADD2').toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const err = (key) => errors.push({ row: i + 2, key });
    const cls = cellToValue(r.cls.toUpperCase());
    const clsNames = !cls ? [] : 'simple' in cls ? [cls.simple] : cls.facets.map((f) => f[1]);
    if (!clsNames.length || clsNames.some((c) => !/^IFC[A-Z0-9_]+$/.test(c)) || !('simple' in cls || cls.facets.every((f) => f[0] === 'enumeration'))) return err('idse.te.class');
    if (ifc.some((v) => !IFC_VERSIONS.includes(v))) return err('idse.te.ifc');
    if (!r.fPset !== !r.fProp || (r.fVal && !r.fProp)) return err('idse.te.filter');
    if (!r.prop && (r.pset || r.dt || r.val || r.card || r.instr)) return err('idse.te.prop');
    if (r.dt && (!r.pset || !/^IFC[A-Z0-9_]+$/i.test(r.dt))) return err('idse.te.dataType');
    if (r.card && !CARDS.includes(r.card.toLowerCase())) return err('idse.te.card');

    const key = JSON.stringify([r.spec, ifc, r.cls.toUpperCase(), r.pdt.toUpperCase(), r.fPset, r.fProp, r.fVal]);
    let spec = byKey.get(key);
    if (!spec) {
      const applicability = [{ type: 'entity', attrs: {}, parts: { name: cls, ...(r.pdt && { predefinedType: cellToValue(r.pdt.toUpperCase()) }) } }];
      if (r.fProp) applicability.push({ type: 'property', attrs: {}, parts: { propertySet: cellToValue(r.fPset), baseName: cellToValue(r.fProp), ...(r.fVal && { value: cellToValue(r.fVal) }) } });
      spec = { attrs: { name: r.spec || r.cls.toUpperCase(), ifcVersion: ifc.join(' '), ...(r.desc && { description: r.desc }) },
        applicabilityAttrs: { minOccurs: '0', maxOccurs: 'unbounded' }, applicability, requirementsAttrs: null, requirements: [] };
      byKey.set(key, spec);
      specs.push(spec);
    } else if (r.desc && !spec.attrs.description) spec.attrs.description = r.desc;
    if (!r.prop) return;
    const attrs = { cardinality: (r.card || 'required').toLowerCase(), ...(r.dt && { dataType: r.dt.toUpperCase() }), ...(r.instr && { instructions: r.instr }) };
    const value = cellToValue(r.val);
    spec.requirements.push(r.pset
      ? { type: 'property', attrs, parts: { propertySet: cellToValue(r.pset), baseName: cellToValue(r.prop), ...(value && { value }) } }
      : { type: 'attribute', attrs, parts: { name: cellToValue(r.prop), ...(value && { value }) } });
  });
  return { specs, errors, rows };
}

/** The document as table rows (header first), and the names of specifications with parts the table cannot hold (left out of them). */
export function specsToTable(doc) {
  const rows = [COLUMNS], lost = [];
  for (const s of doc.specs) {
    let ok = !s.attrs.identifier && !s.attrs.instructions && !s.requirementsAttrs && (s.applicabilityAttrs.minOccurs ?? '0') === '0' && (s.applicabilityAttrs.maxOccurs ?? 'unbounded') === 'unbounded';
    const cell = (v) => { const c = valueToCell(v); if (c === null) ok = false; return c ?? ''; };
    const ents = s.applicability.filter((f) => f.type === 'entity'), props = s.applicability.filter((f) => f.type === 'property');
    if (ents.length !== 1 || props.length > 1 || ents.length + props.length !== s.applicability.length || Object.keys(ents[0]?.attrs || {}).length || Object.keys(props[0]?.attrs || {}).length) ok = false;
    const e = ents[0]?.parts || {}, p = props[0]?.parts || {};
    const base = [s.attrs.name || '', s.attrs.description || '', s.attrs.ifcVersion || '', cell(e.name), cell(e.predefinedType), cell(p.propertySet), cell(p.baseName), cell(p.value)];
    const reqs = s.requirements.filter((f) => {
      const fits = ['property', 'attribute'].includes(f.type) && Object.keys(f.attrs).every((k) => ['cardinality', 'dataType', 'instructions'].includes(k));
      if (!fits) ok = false;
      return fits;
    });
    if (!reqs.length) rows.push([...base, '', '', '', '', '', '']);
    for (const f of reqs) {
      const prop = f.type === 'property';
      rows.push([...base, prop ? cell(f.parts.propertySet) : '', cell(prop ? f.parts.baseName : f.parts.name), f.attrs.dataType || '', cell(f.parts.value), f.attrs.cardinality || 'required', f.attrs.instructions || '']);
    }
    if (!ok) lost.push(s.attrs.name || '?');
  }
  return { rows, lost };
}

/** CSV text -> rows. The separator (; , or tab) is the one the header line uses most; a ' that csvField put before = + @ is taken off. */
/**
 * The text of a CSV file: UTF-8, or Windows-1252 when it is not valid UTF-8 (Excel's "CSV
 * (semicolon delimited)" on Danish and other European Windows), so æ ø å are not lost.
 */
export async function readCsvText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const sep = [';', ',', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((v) => v.replace(/^'(?=[=+@])/, '')));
}
