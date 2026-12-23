// ifcXML -> IFC (STEP) (#340). IfcOpenShell cannot read ifcXML (0.8.5 "temporarily disabled",
// 0.9 not implemented), so the XML is converted here and opened like any .ifc.
// The schema (attribute order, types, inverse attributes) is read off web-ifc's own line
// constructors, so it follows web-ifc's IFC2X3, IFC4 and IFC4X3 without a table of our own.
// Read: IFC4 / IFC4X3 ifcXML (simple values as XML attributes, entities nested or referenced with
// ref/href, relationships nested under inverse attributes such as IsDecomposedBy) and the
// IFC2X3 ifcXML2 layout (every attribute a child element).
import { WebIFC, loadWebIfc } from './webifc.js';
import { t } from './i18n.js';

const SCHEMAS = [null, 'IFC2X3', 'IFC4', 'IFC4X3'];
const STEP_SCHEMA = [null, 'IFC2X3', 'IFC4', 'IFC4X3_ADD2'];
const LIST_TYPES = { IFCLINEINDEX: 10, IFCARCINDEX: 10, IFCCOMPOUNDPLANEANGLEMEASURE: 10, IFCCOMPLEXNUMBER: 4 };

/** Is this the start of an XML file (after a BOM and white space)? */
export function isXml(bytes) {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < 64 && bytes[i] <= 0x20) i++;
  return bytes[i] === 0x3c; // <
}

const defs = new Map(); // `${schema}:${Name}` -> {code, attrs: [{name, kind}], inv: [[name, type, index, isSet]]}

// The kind of each attribute in STEP order, by calling web-ifc's constructors with marked probe
// values: FromRawLineData gives the named attributes and their types, ToRawLineData their order
// (with a gap where a subtype redeclares an attribute as DERIVE, written as *).
function entityDef(s, name) {
  const key = `${s}:${name}`;
  if (defs.has(key)) return defs.get(key);
  const code = WebIFC[name.toUpperCase()];
  const from = typeof code === 'number' && WebIFC.FromRawLineData[s]?.[code];
  const to = from && WebIFC.ToRawLineData[s]?.[code];
  let def = null;
  if (to && WebIFC[SCHEMAS[s]][name]) {
    const probe = (i, depth) => Object.assign(depth ? [probe(i, depth - 1)] : [], { value: `\u0001${i}` });
    const isProbe = (x) => Array.isArray(x) && typeof x.value === 'string' && x.value[0] === '\u0001';
    const mark = (x) => {
      if (x == null) return null;
      if (typeof x === 'string') return x;
      if (isProbe(x)) return x.value;
      if (Array.isArray(x)) return mark(x[0]);
      return [x.value, x._internalValue].find((m) => typeof m === 'string' && m[0] === '\u0001') ?? null;
    };
    const kind = (x) => {
      if (isProbe(x)) return { k: 'enum' }; // passed through as it is: an enumeration
      if (x instanceof WebIFC.Handle) return { k: 'ref' };
      if (Array.isArray(x)) return { k: 'list', of: x.length ? kind(x[0]) : { k: 'sel' } };
      if (x && typeof x === 'object' && x.name) return { k: 'typed', type: x.type, name: x.name };
      return { k: 'sel' }; // a select type: the value names its type
    };
    try {
      const obj = from(Array.from({ length: 64 }, (_, i) => probe(i, 3)));
      const named = Object.keys(obj).filter((k) => k !== 'expressID' && k !== 'type').map((n) => [mark(obj[n]), n]);
      const raw = to(obj);
      const names = raw.map((x) => (x === undefined ? null : named.find(([m]) => m != null && m === mark(x))?.[1]));
      // a value ToRawLineData rewraps (a select, a boolean) is matched by order with the names left over
      const rest = named.map(([, n]) => n).filter((n) => !names.includes(n));
      const attrs = raw.map((x, i) => {
        const n = x === undefined ? null : names[i] ?? rest.shift();
        return { name: n, kind: n ? kind(obj[n]) : { k: 'derived' } };
      });
      def = { code, attrs, inv: WebIFC.InversePropertyDef[s]?.[code] || [] };
    } catch { def = null; }
  }
  defs.set(key, def);
  return def;
}

const step = (str) => {
  let out = "'";
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (ch === "'") out += "''";
    else if (ch === '\\') out += '\\\\';
    else if (c >= 32 && c < 127) out += ch;
    else out += c > 0xffff ? `\\X4\\${c.toString(16).toUpperCase().padStart(8, '0')}\\X0\\` : `\\X2\\${c.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`;
  }
  return out + "'";
};
const real = (x) => {
  const n = Number(x);
  if (!Number.isFinite(n)) return '$';
  const s = String(n).toUpperCase();
  return /[.]/.test(s) ? s : /E/.test(s) ? s.replace('E', '.E') : `${s}.`;
};
const bool = (x) => ({ true: '.T.', false: '.F.', unknown: '.U.', t: '.T.', f: '.F.', u: '.U.' })[x.trim().toLowerCase()] || '$';

// A simple value in STEP: type 1 text, 3 boolean/logical, 4 real, 10 integer, 11 binary, 5 a list type
function simple(type, name, text) {
  if (type === 1) return step(text);
  if (type === 3) return bool(text);
  if (type === 4) return real(text);
  if (type === 10) return Number.isFinite(Number(text)) ? String(Math.round(Number(text))) : '$';
  if (type === 11) return `"${text.trim()}"`;
  if (type === 5) return `(${text.trim().split(/\s+/).map((x) => simple(LIST_TYPES[name] ?? 4, '', x)).join(',')})`;
  return step(text);
}

const elements = (el) => [...el.children];
const refOf = (el) => el.getAttribute('ref') ?? el.getAttribute('href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');

/**
 * Converts ifcXML text (or bytes) to IFC STEP bytes. Throws with a message for the user when the
 * file is not ifcXML or of an unknown schema.
 * shortcut: the whole file as a DOM on the main thread (memory about 10x the file); stream it in the worker if large files hurt.
 */
export async function ifcXmlToStep(input, fileName = 'model.ifc') {
  await loadWebIfc();
  const text = typeof input === 'string' ? input : new TextDecoder().decode(input);
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror') || !doc.documentElement) throw new Error(t('err.ifcXmlBad'));
  const root = doc.documentElement;
  const ns = [root, ...elements(root).slice(0, 3)].flatMap((e) => [e.namespaceURI, ...[...e.attributes].map((a) => a.value)]).join(' ');
  const s = /IFC4X[123]|IFC4_3/i.test(ns) ? 3 : /IFC4/i.test(ns) ? 2 : /IFC2X3/i.test(ns) ? 1 : 0;
  if (!s) throw new Error(t('err.ifcXmlBad'));
  const schemaName = SCHEMAS[s];

  const ids = new Map(); // xml id -> STEP id
  const records = new Map(); // STEP id -> {name, def, values}
  const done = new Set(); // elements already read
  const back = []; // [target STEP id, attribute index, value]: from relationships nested under inverse attributes
  let next = 1;
  const idOf = (xmlId) => { if (!ids.has(xmlId)) ids.set(xmlId, next++); return ids.get(xmlId); };

  const isEntity = (el) => !!entityDef(s, el.localName);
  const typeOf = (el) => {
    const xt = el.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance', 'type');
    return xt && entityDef(s, xt.replace(/^.*:/, '')) ? xt.replace(/^.*:/, '') : null;
  };

  // one element as an item of the given kind
  const item = (kind, el) => {
    const r = refOf(el);
    if (r != null && kind.k !== 'list') return idOf(r);
    if (isEntity(el)) return entity(el, el.localName);
    if (kind.k === 'list') {
      const kids = elements(el);
      return kids.length ? kids.map((c) => item(kind.of, c)) : listFromText(kind.of, el.textContent);
    }
    if (kind.k === 'sel') { // a typed value such as <IfcLabel-wrapper>x</IfcLabel-wrapper>
      const name = el.localName.replace(/-wrapper$/, '');
      const C = WebIFC[schemaName][name];
      let w = null;
      try { w = C && new C('x'); } catch { w = null; }
      return `${name.toUpperCase()}(${simple(w?.type ?? 1, name.toUpperCase(), el.textContent)})`;
    }
    const kids = elements(el);
    return kids.length ? item(kind, kids[0]) : fromText(kind, el.textContent);
  };
  const fromText = (kind, txt) => {
    if (kind.k === 'enum') return txt.trim() ? `.${txt.trim().toUpperCase()}.` : '$';
    if (kind.k === 'typed') return simple(kind.type, kind.name, txt);
    if (kind.k === 'list') return listFromText(kind.of, txt);
    return '$'; // a reference or select cannot be text
  };
  const listFromText = (kind, txt) => {
    const parts = txt.trim() ? txt.trim().split(/\s+/) : [];
    return kind.k === 'typed' && kind.type === 1 ? [step(txt)] : parts.map((x) => fromText(kind, x)); // shortcut: a list of texts in one string is read as one text
  };

  // the value of one attribute of an entity element
  const attribute = (el, a) => {
    const kind = a.kind;
    const xa = [...el.attributes].find((x) => x.localName === a.name && !x.prefix);
    if (xa) return fromText(kind, xa.value);
    const ch = elements(el).find((c) => c.localName === a.name);
    if (!ch) return '$';
    const r = refOf(ch);
    if (r != null) return idOf(r); // <OwnerHistory ref="i2" xsi:nil="true"/>
    const xt = typeOf(ch);
    if (xt) return entity(ch, xt); // <RelatingObject xsi:type="IfcProject" id="i1" …>
    const kids = elements(ch);
    if (kind.k === 'list') return kids.length ? kids.map((c) => item(kind.of, c)) : listFromText(kind.of, ch.textContent);
    return kids.length ? item(kind, kids[0]) : fromText(kind, ch.textContent);
  };

  function entity(el, name) {
    const r = refOf(el);
    if (r != null && !el.getAttribute('id')) return idOf(r);
    const id = el.getAttribute('id') != null ? idOf(el.getAttribute('id')) : next++;
    if (done.has(el)) return id;
    done.add(el);
    const def = entityDef(s, name);
    const values = def.attrs.map((a) => (a.kind.k === 'derived' ? '*' : attribute(el, a)));
    if (!records.has(id)) records.set(id, { name, def, values });
    // relationships nested under an inverse attribute point back at this entity
    for (const [inv, , index] of def.inv) {
      const ch = elements(el).find((c) => c.localName === inv);
      if (!ch) continue;
      for (const c of elements(ch)) {
        const xt = isEntity(c) ? c.localName : typeOf(c);
        const target = xt ? entity(c, xt) : refOf(c) != null ? idOf(refOf(c)) : null;
        if (target != null) back.push([target, index, id]);
      }
    }
    return id;
  }

  for (const el of elements(root)) if (isEntity(el)) entity(el, el.localName);
  for (const el of elements(root)) if (/^uos$/i.test(el.localName)) for (const c of elements(el)) if (isEntity(c)) entity(c, c.localName); // IFC2X3 ifcXML2
  for (const el of root.querySelectorAll('[id]')) if (!done.has(el) && isEntity(el)) entity(el, el.localName); // nested where no attribute of ours leads
  if (!records.size) throw new Error(t('err.ifcXmlBad'));

  for (const [target, index, value] of back) {
    const rec = records.get(target);
    if (!rec || index >= rec.values.length) continue;
    const old = rec.values[index];
    if (rec.def.attrs[index].kind.k === 'list') rec.values[index] = Array.isArray(old) ? (old.includes(value) ? old : [...old, value]) : [value];
    else if (old === '$') rec.values[index] = value;
  }

  const out = (v) => (Array.isArray(v) ? `(${v.map(out).join(',')})` : typeof v === 'number' ? (records.has(v) ? `#${v}` : '$') : v);
  const head = elements(root).find((c) => /header$/i.test(c.localName));
  const h = (n) => step(head ? elements(head).find((c) => c.localName === n)?.textContent ?? '' : '');
  const lines = [
    'ISO-10303-21;', 'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]','Converted from ifcXML by Vispecta'),'2;1');",
    `FILE_NAME(${step(fileName)},${h('time_stamp')},(${h('author')}),(${h('organization')}),${h('preprocessor_version')},${h('originating_system')},${h('authorization')});`,
    `FILE_SCHEMA(('${STEP_SCHEMA[s]}'));`, 'ENDSEC;', 'DATA;',
  ];
  for (const [id, rec] of [...records].sort((a, b) => a[0] - b[0])) lines.push(`#${id}=${rec.name.toUpperCase()}(${rec.values.map(out).join(',')});`);
  lines.push('ENDSEC;', 'END-ISO-10303-21;', '');
  return new TextEncoder().encode(lines.join('\n'));
}
