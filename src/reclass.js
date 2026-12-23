// Change of class (#331): e.g. IfcBuildingElementProxy -> IfcSignal, keeping attributes, property
// sets, placement, geometry and every relation. web-ifc cannot change the class of a line in memory
// (it refuses, and a raw write leaves its type index stale), so the STEP text is rewritten (like
// split.js) and the model is opened again: express ids stay the same.
//
// Attributes are taken over by name. The predefined type is kept where the new class knows the value,
// else the chosen one (NOTDEFINED by default). An element whose type object does not fit the new class
// (IfcBuildingElementProxyType on an IfcSignal) is taken out of that type relation: IFC requires the
// type to match the class (CorrectTypeAssigned).
import { encode, records } from './merge.js';
import { splitArgs } from './split.js';

const HEAD_RE = /^#(\d+)\s*=\s*([A-Za-z0-9_]+)\s*\(/;

// abstract subtypes of IfcElement (IfcOpenShell's schemas), and IFC2X3 classes with required
// measures beyond IfcElement's attributes, which a change of class cannot fill in
const NOT_TARGET = {
  IFC2X3: ['IfcBuildingElement', 'IfcBuildingElementComponent', 'IfcEdgeFeature', 'IfcElementComponent', 'IfcFeatureElement', 'IfcFeatureElementAddition', 'IfcFeatureElementSubtraction', 'IfcReinforcingElement',
    'IfcReinforcingBar', 'IfcReinforcingMesh', 'IfcTendon', 'IfcElectricDistributionPoint'],
  IFC4: ['IfcBuildingElement', 'IfcElementComponent', 'IfcFeatureElement', 'IfcFeatureElementAddition', 'IfcFeatureElementSubtraction', 'IfcReinforcingElement'],
  IFC4X3: ['IfcElementComponent', 'IfcFeatureElement', 'IfcFeatureElementAddition', 'IfcFeatureElementSubtraction', 'IfcGeotechnicalAssembly', 'IfcGeotechnicalElement', 'IfcReinforcingElement', 'IfcTransportationDevice'],
};

/** web-ifc's schema namespace of a model: IFC2X3, IFC4 or IFC4X3. */
export const schemaKey = (schema) => (/^IFC4X/i.test(schema) ? 'IFC4X3' : /^IFC4/i.test(schema) ? 'IFC4' : 'IFC2X3');
const schemaIndex = { IFC2X3: 1, IFC4: 2, IFC4X3: 3 };

/** The classes an element can get in a schema, sorted by name: concrete elements, no openings or other features. */
export function targetClasses(W, api, schema) {
  const key = schemaKey(schema);
  const inh = W.InheritanceDef[schemaIndex[key]];
  const features = new Set(inh[W.IFCFEATUREELEMENT] || []);
  const not = new Set(NOT_TARGET[key]);
  return (inh[W.IFCELEMENT] || [])
    .filter((c) => !features.has(c))
    .map((c) => api.GetNameFromTypeCode(c))
    .filter((n) => !not.has(n) && !/(StandardCase|ElementedCase)$/.test(n))
    .sort();
}

/** Whether an element of this type code can change class: an element that is not an opening or other feature. */
export function canChangeClass(W, schema, code) {
  const inh = W.InheritanceDef[schemaIndex[schemaKey(schema)]];
  return (inh[W.IFCELEMENT] || []).includes(code) && !(inh[W.IFCFEATUREELEMENT] || []).includes(code);
}

/** The enumeration attribute (PredefinedType, or ShapeType in IFC2X3) of a class and its values, or null. */
export function predefinedOf(W, schema, cls, attrs) {
  const name = attrs.includes('PredefinedType') ? 'PredefinedType' : attrs.includes('ShapeType') ? 'ShapeType' : null;
  const en = name && W[schemaKey(schema)]?.[`${cls}TypeEnum`];
  return name && en ? { name, values: Object.keys(en) } : null;
}

/**
 * The new record of an element: `rec` is its STEP text, `e` = {type (upper case), from (attribute
 * names of the old class), to (of the new class), pdt: {name, value|null} | null}.
 */
export function rewriteRecord(rec, e) {
  const sp = splitArgs(rec);
  const args = e.to.map((name) => {
    if (e.pdt && name === e.pdt.name) return e.pdt.value ? `.${e.pdt.value}.` : '$';
    const i = e.from.indexOf(name);
    return i >= 0 && i < sp.args.length ? sp.args[i] : '$';
  });
  return `#${HEAD_RE.exec(rec)[1]}=${e.type}(${args.join(',')});`;
}

/**
 * Rewrites a STEP file: `edits` Map id -> e (see rewriteRecord), `untype` Set of ids taken out of
 * IfcRelDefinesByType (a relation left without objects is dropped). Returns a Blob.
 */
export async function reclassIfcBlob(blob, edits, untype = new Set(), onProgress = () => {}) {
  const parts = [];
  let buf = [], size = 0;
  const flush = () => { if (buf.length) { parts.push(encode(buf.join(''))); buf = []; size = 0; } };
  for await (const [rec, f] of records(blob)) {
    const r = rec.trim();
    if (!r) continue;
    let line = r;
    const m = HEAD_RE.exec(r);
    if (m) {
      const e = edits.get(+m[1]);
      if (e) line = rewriteRecord(r, e);
      else if (untype.size && m[2].toUpperCase() === 'IFCRELDEFINESBYTYPE') {
        const sp = splitArgs(r);
        const ids = sp.args[4].replace(/[()\s]/g, '').split(',').filter(Boolean);
        const keep = ids.filter((x) => !untype.has(+x.slice(1)));
        if (!keep.length) continue;
        if (keep.length < ids.length) { sp.args[4] = `(${keep.join(',')})`; line = `${sp.head}${sp.args.join(',')}${sp.tail}`; }
      }
    }
    buf.push(line + '\n');
    size += line.length;
    if (size > 4 * 1024 * 1024) flush();
    onProgress(f);
  }
  flush();
  return new Blob(parts, { type: 'application/x-step' });
}
