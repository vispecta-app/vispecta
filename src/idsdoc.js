// IDS 1.0 documents as plain objects (#325): read from a parsed XML Document, write back as XML that
// validates against the buildingSMART XSD. Used by the IDS editor; no UI here.
import { escXml } from './format.js';

export const IDS_NS = 'http://standards.buildingsmart.org/IDS';
export const INFO_FIELDS = ['title', 'copyright', 'version', 'description', 'author', 'date', 'purpose', 'milestone'];
export const IFC_VERSIONS = ['IFC2X3', 'IFC4', 'IFC4X3_ADD2'];
export const RELATIONS = ['IFCRELAGGREGATES', 'IFCRELASSIGNSTOGROUP', 'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCRELNESTS', 'IFCRELVOIDSELEMENT IFCRELFILLSELEMENT'];
/** Facet types in the order the XSD wants them in an applicability, with their value parts in order. */
export const FACET_PARTS = {
  entity: ['name', 'predefinedType'],
  partOf: ['name', 'predefinedType'], // the parts of its nested <entity>
  classification: ['value', 'system'],
  attribute: ['name', 'value'],
  property: ['propertySet', 'baseName', 'value'],
  material: ['value'],
};
export const FACET_TYPES = Object.keys(FACET_PARTS);
/** Parts a facet must have to be valid. */
export const REQUIRED_PARTS = { entity: ['name'], partOf: ['name'], classification: ['system'], attribute: ['name'], property: ['propertySet', 'baseName'], material: [] };

const kids = (el, name) => [...(el?.children || [])].filter((c) => !name || c.localName === name);
const kid = (el, name) => kids(el, name)[0] || null;
const attrsOf = (el) => Object.fromEntries([...el.attributes].filter((a) => !a.name.startsWith('xmlns')).map((a) => [a.name, a.value]));

/** An idsValue element -> { simple } or { base, facets: [[tag, value], …] }. */
function readValue(el) {
  if (!el) return null;
  const s = kid(el, 'simpleValue');
  if (s) return { simple: s.textContent };
  const r = kid(el, 'restriction');
  if (!r) return null;
  return { base: r.getAttribute('base') || 'xs:string', facets: kids(r).filter((c) => c.localName !== 'annotation').map((c) => [c.localName, c.getAttribute('value') ?? '']) };
}

function readFacet(el) {
  const type = el.localName;
  const holder = type === 'partOf' ? kid(el, 'entity') : el;
  const parts = {};
  for (const p of FACET_PARTS[type]) { const v = readValue(kid(holder, p)); if (v) parts[p] = v; }
  return { type, attrs: attrsOf(el), parts };
}

/** Reads a parsed IDS Document (from DOMParser). Throws if it is not an IDS file. */
export function readIds(xml) {
  const root = xml.documentElement;
  if (!root || root.localName !== 'ids' || kid(root, 'parsererror')) throw new Error('not an IDS file');
  const info = {};
  for (const f of INFO_FIELDS) { const e = kid(kid(root, 'info'), f); if (e) info[f] = e.textContent; }
  const specs = kids(kid(root, 'specifications'), 'specification').map((s) => {
    const app = kid(s, 'applicability');
    const req = kid(s, 'requirements');
    return {
      attrs: attrsOf(s),
      applicabilityAttrs: app ? attrsOf(app) : {},
      applicability: kids(app).filter((c) => FACET_PARTS[c.localName]).map(readFacet),
      requirementsAttrs: req ? attrsOf(req) : null,
      requirements: kids(req).filter((c) => FACET_PARTS[c.localName]).map(readFacet),
    };
  });
  return { info, specs };
}

export const emptyIds = () => ({ info: { title: '', version: '1.0' }, specs: [] });
export const newSpec = (n = 1) => ({
  attrs: { name: `Specification ${n}`, ifcVersion: 'IFC4X3_ADD2' }, applicabilityAttrs: { minOccurs: '0', maxOccurs: 'unbounded' },
  applicability: [newFacet('entity')], requirementsAttrs: null, requirements: [],
});
export const newFacet = (type, inRequirements = false) => ({ type, attrs: inRequirements && type !== 'entity' ? { cardinality: 'required' } : {}, parts: {} });

function writeValue(name, v, pad) {
  if (!v) return '';
  if ('simple' in v) return `${pad}<ids:${name}><ids:simpleValue>${escXml(v.simple)}</ids:simpleValue></ids:${name}>\n`;
  const f = v.facets.map(([tag, val]) => `<xs:${tag} value="${escXml(val)}"/>`).join('');
  return `${pad}<ids:${name}><xs:restriction base="${escXml(v.base)}">${f}</xs:restriction></ids:${name}>\n`;
}
const writeAttrs = (a) => Object.entries(a || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => ` ${k}="${escXml(v)}"`).join('');

function writeFacet(f, pad) {
  const inner = (p) => FACET_PARTS[f.type].map((k) => writeValue(k, f.parts[k], p)).join('');
  const open = `${pad}<ids:${f.type}${writeAttrs(f.attrs)}`;
  if (f.type === 'partOf') return `${open}>\n${pad}  <ids:entity>\n${inner(`${pad}    `)}${pad}  </ids:entity>\n${pad}</ids:partOf>\n`;
  const body = inner(`${pad}  `);
  return body ? `${open}>\n${body}${pad}</ids:${f.type}>\n` : `${open}/>\n`;
}

/** Writes the document as IDS 1.0 XML. */
export function writeIds(doc) {
  const info = INFO_FIELDS.filter((f) => doc.info[f] != null && (f === 'title' || doc.info[f] !== ''))
    .map((f) => `    <ids:${f}>${escXml(doc.info[f])}</ids:${f}>\n`).join('');
  const specs = doc.specs.map((s) => {
    // the XSD wants applicability facets in type order; requirements may come in any order
    const app = [...s.applicability].sort((a, b) => FACET_TYPES.indexOf(a.type) - FACET_TYPES.indexOf(b.type));
    const req = s.requirements.length || s.requirementsAttrs
      ? `      <ids:requirements${writeAttrs(s.requirementsAttrs)}>\n${s.requirements.map((f) => writeFacet(f, '        ')).join('')}      </ids:requirements>\n` : '';
    return `    <ids:specification${writeAttrs(s.attrs)}>\n      <ids:applicability${writeAttrs(s.applicabilityAttrs)}>\n${app.map((f) => writeFacet(f, '        ')).join('')}      </ids:applicability>\n${req}    </ids:specification>\n`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<ids:ids xmlns:ids="${IDS_NS}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${IDS_NS} http://standards.buildingsmart.org/IDS/1.0/ids.xsd">
  <ids:info>
${info}  </ids:info>
  <ids:specifications>
${specs}  </ids:specifications>
</ids:ids>
`;
}

// ------------------------------------------------------------------ values as editable text
// A value is shown as a mode and one line of text: "=" a single value, "enum" values separated by |,
// "pattern" a regular expression, "range" min..max (inclusive, either side may be empty). Other
// restrictions (exclusive bounds, lengths…) are shown as "kept" and written back unchanged.
const RANGE_TAGS = ['minInclusive', 'maxInclusive'];
export function valueText(v) {
  if (!v) return { mode: 'eq', text: '' };
  if ('simple' in v) return { mode: 'eq', text: v.simple };
  const tags = v.facets.map((f) => f[0]);
  if (tags.length && tags.every((x) => x === 'enumeration')) return { mode: 'enum', text: v.facets.map((f) => f[1]).join(' | ') };
  if (tags.length === 1 && tags[0] === 'pattern') return { mode: 'pattern', text: v.facets[0][1] };
  if (tags.length && tags.length <= 2 && new Set(tags).size === tags.length && tags.every((x) => RANGE_TAGS.includes(x))) {
    const get = (x) => v.facets.find((f) => f[0] === x)?.[1] ?? '';
    return { mode: 'range', text: `${get('minInclusive')}..${get('maxInclusive')}` };
  }
  return { mode: 'kept', text: v.facets.map(([k, x]) => `${k} ${x}`).join(', ') };
}

/** Mode + text back to a value (null when empty). `prev` keeps the base type and a "kept" restriction. */
export function valueFrom(mode, text, prev = null) {
  const s = String(text ?? '').trim();
  if (mode === 'kept') return prev;
  if (!s) return null;
  const base = prev && !('simple' in prev) ? prev.base : null;
  if (mode === 'enum') return { base: base || 'xs:string', facets: s.split('|').map((x) => x.trim()).filter(Boolean).map((x) => ['enumeration', x]) };
  if (mode === 'pattern') return { base: 'xs:string', facets: [['pattern', s]] };
  if (mode === 'range') {
    const [lo = '', hi = ''] = s.split('..').map((x) => x.trim());
    const facets = [lo && ['minInclusive', lo], hi && ['maxInclusive', hi]].filter(Boolean);
    return facets.length ? { base: base && base !== 'xs:string' ? base : 'xs:double', facets } : null;
  }
  return { simple: s };
}

/** What stops the document from being a valid IDS: [[i18n key, params], …] (empty when fine). */
export function idsProblems(doc) {
  const out = [];
  if (!doc.info.title?.trim()) out.push(['idse.pTitle', {}]);
  if (doc.info.author && !/^[^@]+@[^.]+\..+$/.test(doc.info.author)) out.push(['idse.pAuthor', {}]);
  if (doc.info.date && !/^\d{4}-\d\d-\d\d$/.test(doc.info.date)) out.push(['idse.pDate', {}]);
  if (!doc.specs.length) out.push(['idse.pNoSpec', {}]);
  doc.specs.forEach((s, i) => {
    const name = s.attrs.name || `#${i + 1}`;
    if (!s.attrs.name?.trim()) out.push(['idse.pSpecName', { n: i + 1 }]);
    if (!(s.attrs.ifcVersion || '').split(/\s+/).some((v) => IFC_VERSIONS.includes(v))) out.push(['idse.pIfc', { name }]);
    if (!s.applicability.length) out.push(['idse.pApplic', { name }]);
    if (s.applicability.filter((f) => f.type === 'entity').length > 1) out.push(['idse.pTwoEntities', { name }]);
    for (const f of [...s.applicability, ...s.requirements]) {
      if (REQUIRED_PARTS[f.type].some((p) => !f.parts[p])) out.push(['idse.pFacet', { name, facet: f.type }]);
    }
  });
  return out;
}
