// Properties by rule (#331): a CSV (or XLSX) table, one rule per row, with what to match and what to
// write. Matching uses the property index (Model.buildPropertyIndex): class and name, and optionally
// one property or attribute with a value. * and ? are wildcards, case is ignored, an empty cell
// matches anything. Writing: a property in a property set (Model.setPropertyOnElements), or, with the
// property set left empty, an attribute (Name, Description, ObjectType, Tag …). Rows apply in order,
// so a later row wins.

/** The column headers, as in the template. */
export const RULE_COLUMNS = ['Class', 'Name', 'If property', 'If value', 'Property set', 'Property', 'Value', 'Kind'];
export const RULE_KINDS = ['text', 'number', 'integer', 'bool'];
// attributes a rule can write (Model.setAttribute keeps their IFC type)
export const RULE_ATTRS = ['Name', 'Description', 'ObjectType', 'Tag', 'LongName'];

export const RULE_TEMPLATE = [
  RULE_COLUMNS,
  ['IfcSignal', '*', '', '', 'Pset_SignalCommon', 'Status', 'NEW', 'text'],
  ['IfcBuildingElementProxy', 'Mast*', '', '', 'Pset_ElementCommon', 'Reference', 'Mast type A', 'text'],
  ['*', '*', 'Pset_ElementCommon.Status', 'EXISTING', '', 'Description', 'Existing, to be kept', ''],
];

const glob = (p) => new RegExp(`^${p.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
const any = (p) => !p || p.trim() === '' || p.trim() === '*';

/**
 * Rules from the table's rows (the first row is the header; columns are found by name, in any order).
 * Returns {rules, errors}: errors as [{row (1-based, as in a spreadsheet), key, …}] for t('rules.err.'+key).
 */
export function parseRules(rows) {
  const head = (rows[0] || []).map((c) => String(c).trim().toLowerCase());
  const col = Object.fromEntries(RULE_COLUMNS.map((c) => [c, head.indexOf(c.toLowerCase())]));
  const rules = [], errors = [];
  const missing = ['Property', 'Value'].filter((c) => col[c] < 0);
  if (missing.length) return { rules, errors: [{ row: 1, key: 'columns', cols: missing.join(', ') }] };
  for (let r = 1; r < rows.length; r++) {
    const cell = (c) => (col[c] >= 0 ? String(rows[r][col[c]] ?? '').trim() : '');
    if (rows[r].every((v) => String(v ?? '').trim() === '')) continue;
    const rule = {
      row: r + 1, cls: cell('Class'), name: cell('Name'), ifKey: cell('If property'), ifValue: cell('If value'),
      pset: cell('Property set'), prop: cell('Property'), value: cell('Value'), kind: cell('Kind').toLowerCase(), // empty: an existing property keeps its value type, a new one is text
    };
    if (!rule.prop) { errors.push({ row: rule.row, key: 'noProp' }); continue; }
    if (rule.kind && !RULE_KINDS.includes(rule.kind)) { errors.push({ row: rule.row, key: 'kind', kind: rule.kind }); continue; }
    if (!rule.pset && !RULE_ATTRS.includes(rule.prop)) { errors.push({ row: rule.row, key: 'attr', name: rule.prop }); continue; }
    rule.test = matcher(rule);
    rules.push(rule);
  }
  return { rules, errors };
}

/** The index key of an "If property" cell: Pset.Property, or an attribute name. */
export const ifKeyOf = (s) => (s.includes('.') ? `pset:${s}` : `attr:${s}`);

/** A function (index entry) -> whether the rule applies to that element. */
function matcher(rule) {
  const tests = [];
  if (!any(rule.cls)) { const re = glob(rule.cls); tests.push((o) => re.test(String(o['attr:Class'] ?? ''))); }
  if (!any(rule.name)) { const re = glob(rule.name); tests.push((o) => re.test(String(o['attr:Name'] ?? ''))); }
  if (rule.ifKey) {
    const key = ifKeyOf(rule.ifKey);
    // an "If property" without a value: the element has the property
    const re = any(rule.ifValue) ? null : glob(rule.ifValue);
    // a number matches as written with a point or (Excel in most of Europe) a comma: 12.5 or 12,5
    tests.push((o) => { const v = o[key]; return v !== undefined && v !== '' && (!re || re.test(String(v)) || (typeof v === 'number' && re.test(String(v).replace('.', ',')))); });
  }
  return (o) => tests.every((f) => f(o));
}

/** The ids each rule matches in one index ({data: Map id -> entry}): [[rule, ids]]. */
export function matchRules(rules, index, only = null) {
  return rules.map((rule) => {
    const ids = [];
    for (const [id, o] of index.data) if ((!only || only.has(id)) && rule.test(o)) ids.push(id);
    return [rule, ids];
  });
}

/** The template as CSV text (semicolons, as Excel writes them in most of Europe). */
export const templateCsv = () => RULE_TEMPLATE.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(';')).join('\r\n') + '\r\n';
