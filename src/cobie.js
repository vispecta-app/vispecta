// COBie (#347): the asset data owners ask for at handover – contacts, facility, floors, spaces, zones,
// types, components and systems – as COBie 2.4 sheets, read from the loaded models with web-ifc.
// A column ending in * in COLUMNS is required; an empty required cell is what the dialog marks.
// A cell is filled from the IFC attribute or a standard property (Pset_ManufacturerTypeInformation …)
// and otherwise from a property of the same name as the column (a "COBie" property set).
// shortcut: no Attribute, Coordinate, Connection, Spare, Resource, Job, Impact, Document, Issue or
// Assembly sheets; add them when an owner asks for them.
import { WebIFC } from './webifc.js';
import { rawIndexValue as raw, isSpatialType } from './model.js';
import { escXml as esc } from './format.js';

const EXT = ['ExtSystem', 'ExtObject', 'ExtIdentifier'];
export const COLUMNS = {
  Contact: ['Email*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'Company*', 'Phone*', ...EXT, 'Department', 'OrganizationCode', 'GivenName', 'FamilyName', 'Street', 'PostalBox', 'Town', 'StateRegion', 'PostalCode', 'Country'],
  Facility: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'ProjectName*', 'SiteName*', 'LinearUnits*', 'AreaUnits*', 'VolumeUnits*', 'CurrencyUnit*', 'AreaMeasurement*', 'ExternalSystem', 'ExternalProjectObject', 'ExternalProjectIdentifier', 'ExternalSiteObject', 'ExternalSiteIdentifier', 'ExternalFacilityObject', 'ExternalFacilityIdentifier', 'Description', 'ProjectDescription', 'SiteDescription', 'Phase'],
  Floor: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', ...EXT, 'Description', 'Elevation', 'Height'],
  Space: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'FloorName*', 'Description*', ...EXT, 'RoomTag', 'UsableHeight', 'GrossArea', 'NetArea'],
  Zone: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'SpaceNames*', ...EXT, 'Description'],
  Type: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'Description*', 'AssetType*', 'Manufacturer*', 'ModelNumber*', 'WarrantyGuarantorParts*', 'WarrantyDurationParts*', 'WarrantyGuarantorLabor*', 'WarrantyDurationLabor*', 'WarrantyDurationUnit*', ...EXT, 'ReplacementCost*', 'ExpectedLife*', 'DurationUnit*', 'WarrantyDescription', 'NominalLength', 'NominalWidth', 'NominalHeight', 'ModelReference', 'Shape', 'Size', 'Color', 'Finish', 'Grade', 'Material', 'Constituents', 'Features', 'AccessibilityPerformance', 'CodePerformance', 'SustainabilityPerformance'],
  Component: ['Name*', 'CreatedBy*', 'CreatedOn*', 'TypeName*', 'Space*', 'Description*', ...EXT, 'SerialNumber', 'InstallationDate', 'WarrantyStartDate', 'TagNumber', 'BarCode', 'AssetIdentifier'],
  System: ['Name*', 'CreatedBy*', 'CreatedOn*', 'Category*', 'ComponentNames*', ...EXT, 'Description'],
};

// built elements that are not managed assets (the usual COBie exclusions): not on the Component sheet
const NOT_ASSET = /^Ifc(Wall|WallStandardCase|Slab|Roof|Beam|Column|Member|Plate|Footing|Pile|Covering|CurtainWall|Stair|StairFlight|Ramp|RampFlight|Railing|BuildingElementProxy|BuildingElementPart|ElementAssembly|OpeningElement|VirtualElement|Annotation|Grid|Alignment.*|Referent|Course|Pavement|Kerb|EarthworksFill|EarthworksCut|GeographicElement|Rail|TrackElement|BearingElement|Part|DiscreteAccessory|Fastener|MechanicalFastener|ReinforcingBar|ReinforcingMesh|Tendon.*|DistributionPort|Port)$/;
const SYSTEM = /^Ifc(System|DistributionSystem|DistributionCircuit|BuildingSystem|BuiltSystem)$/;
const FACILITIES = ['IFCBUILDING', 'IFCRAILWAY', 'IFCROAD', 'IFCBRIDGE', 'IFCMARINEFACILITY', 'IFCFACILITY'];
// COBie column <- standard IFC property names (first found wins), before the same-named property
const PROPS = {
  Manufacturer: ['Manufacturer'], ModelNumber: ['ModelLabel', 'ModelNumber'], ModelReference: ['ModelReference'],
  AssetType: ['AssetType', 'AssetAccountingType'], ExpectedLife: ['ExpectedLife', 'ServiceLifeDuration'],
  WarrantyDurationParts: ['WarrantyDurationParts', 'WarrantyPeriod'], Color: ['Color', 'Colour'],
  UsableHeight: ['UsableHeight', 'FinishCeilingHeight'], GrossArea: ['GrossArea', 'GrossFloorArea'], NetArea: ['NetArea', 'NetFloorArea'],
  Height: ['Height', 'GrossHeight'],
};
const QTY = ['NominalValue', 'AreaValue', 'LengthValue', 'VolumeValue', 'CountValue', 'WeightValue', 'TimeValue'];

const col = (c) => c.replace(/\*$/, '');
const text = (v) => { const x = raw(v); return x === undefined ? '' : x; };
const isoDate = (s) => (Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString().slice(0, 19) : '');

function ids(api, mid, name) {
  const code = WebIFC[name];
  if (code === undefined) return [];
  try { const v = api.GetLineIDsWithType(mid, code); const out = []; for (let i = 0; i < v.size(); i++) out.push(v.get(i)); return out; } catch { return []; }
}

const unitWord = (u) => {
  if (!u) return '';
  const n = u.Name?.value ?? u.Name ?? '';
  const p = { MILLI: 'milli', CENTI: 'centi', DECI: 'deci', KILO: 'kilo' }[u.Prefix?.value] || '';
  return { METRE: `${p}meters`, SQUARE_METRE: `square ${p}meters`, CUBIC_METRE: `cubic ${p}meters` }[n] ?? String(n).toLowerCase();
};

/** What one model gives each sheet: {sheet: [{column: value}]}. */
function readModel(m) {
  const api = m.api, mid = m.modelID;
  const L = (id) => { try { return api.GetLine(mid, id, false); } catch { return null; } };
  const ref = (x) => (x && typeof x === 'object' ? x.value : x);
  const ext = m.header?.['hdr.originatingSystem'] || '';

  // contacts: one per person and organization, the e-mail is the key the other sheets use
  const contact = new Map(); // IfcPersonAndOrganization id -> row
  const email = (addrs) => {
    for (const a of addrs || []) { const l = L(ref(a)); const e = text(l?.ElectronicMailAddresses?.[0]); if (e) return e; }
    return '';
  };
  const phone = (addrs) => {
    for (const a of addrs || []) { const l = L(ref(a)); const p = text(l?.TelephoneNumbers?.[0]); if (p) return p; }
    return '';
  };
  const postal = (addrs) => (addrs || []).map((a) => L(ref(a))).find((l) => l && 'Town' in l) || {};
  for (const id of ids(api, mid, 'IFCPERSONANDORGANIZATION')) {
    const po = L(id), p = L(ref(po?.ThePerson)) || {}, o = L(ref(po?.TheOrganization)) || {};
    const addrs = [...(p.Addresses || []), ...(o.Addresses || [])];
    const a = postal(addrs);
    contact.set(id, {
      Email: email(addrs), Company: text(o.Name), Phone: phone(addrs), ExtSystem: ext, ExtObject: 'IfcPersonAndOrganization',
      ExtIdentifier: text(p.Identification ?? p.Id), Department: text(a.InternalLocation), OrganizationCode: text(o.Identification ?? o.Id),
      GivenName: text(p.GivenName), FamilyName: text(p.FamilyName), Street: text(a.AddressLines?.[0]), PostalBox: text(a.PostalBox),
      Town: text(a.Town), StateRegion: text(a.Region), PostalCode: text(a.PostalCode), Country: text(a.Country),
      Category: '', _key: id,
    });
  }
  const owners = new Map();
  const owner = (line) => {
    const oh = ref(line?.OwnerHistory);
    if (!owners.has(oh)) {
      const h = L(oh);
      owners.set(oh, { CreatedBy: contact.get(ref(h?.OwningUser))?.Email || '', CreatedOn: isoDate(raw(h?.CreationDate)) });
    }
    return owners.get(oh);
  };
  const histories = ids(api, mid, 'IFCOWNERHISTORY').map(L);
  for (const c of contact.values()) {
    const h = histories.find((x) => ref(x?.OwningUser) === c._key);
    Object.assign(c, { CreatedBy: c.Email, CreatedOn: isoDate(raw(h?.CreationDate)) });
  }

  // classification ("code:name"), property sets and groups, each read once
  const category = new Map();
  for (const id of ids(api, mid, 'IFCRELASSOCIATESCLASSIFICATION')) {
    const rel = L(id), c = L(ref(rel?.RelatingClassification));
    const code = text(c?.Identification ?? c?.ItemReference), name = text(c?.Name);
    const v = code && name ? `${code}:${name}` : code || name;
    if (v) for (const o of rel.RelatedObjects || []) if (!category.has(ref(o))) category.set(ref(o), v);
  }
  const psetCache = new Map();
  const psetProps = (pid) => {
    if (!psetCache.has(pid)) {
      const ps = L(pid), out = new Map();
      for (const h of ps?.HasProperties || ps?.Quantities || []) {
        const p = L(ref(h));
        const k = p && QTY.find((q) => q in p);
        // an enumerated property (e.g. AssetAccountingType) holds its values in a list
        const v = k ? raw(p[k]) : Array.isArray(p?.EnumerationValues) ? p.EnumerationValues.map(text).filter(Boolean).join(', ') : undefined;
        if (v !== undefined && v !== '') out.set(text(p.Name), v);
      }
      psetCache.set(pid, out);
    }
    return psetCache.get(pid);
  };
  const props = new Map(); // object id -> Map(name -> value), instance before type
  const addProps = (oid, pid) => { let m2 = props.get(oid); if (!m2) props.set(oid, (m2 = new Map())); for (const [k, v] of psetProps(pid)) if (!m2.has(k)) m2.set(k, v); };
  for (const id of ids(api, mid, 'IFCRELDEFINESBYPROPERTIES')) {
    const rel = L(id), def = rel?.RelatingPropertyDefinition;
    for (const d of Array.isArray(def) ? def : [def]) if (ref(d)) for (const o of rel.RelatedObjects || []) addProps(ref(o), ref(d));
  }
  const typeOf = new Map();
  for (const id of ids(api, mid, 'IFCRELDEFINESBYTYPE')) {
    const rel = L(id), tid = ref(rel?.RelatingType);
    if (tid) for (const o of rel.RelatedObjects || []) typeOf.set(ref(o), tid);
  }
  const typeRead = new Set();
  const typeProps = (tid) => {
    if (typeRead.has(tid)) return;
    typeRead.add(tid);
    for (const h of L(tid)?.HasPropertySets || []) addProps(tid, ref(h));
  };
  const prop = (id, c) => {
    const p = props.get(id);
    for (const n of [...(PROPS[c] || []), c]) if (p?.has(n)) return p.get(n);
    return '';
  };
  // name of the nearest spatial parent of a class
  const up = (id, cls) => { for (let p = m.parent?.get(id); p !== undefined; p = m.parent.get(p)) if (m.typeName(p) === cls) return text(L(p)?.Name); return ''; };
  const base = (id, line, cols) => {
    const row = { Name: text(line?.Name), ...owner(line), Category: category.get(id) || '', Description: text(line?.Description), ExtSystem: ext, ExtObject: m.typeName(id), ExtIdentifier: text(line?.GlobalId) };
    for (const c of cols) if (row[c] === undefined || row[c] === '') { const v = prop(id, c); if (v !== '') row[c] = v; }
    return row;
  };
  const cols = (s) => COLUMNS[s].map(col);

  const out = { Contact: [...contact.values()], Facility: [], Floor: [], Space: [], Zone: [], Type: [], Component: [], System: [] };

  const project = L(ids(api, mid, 'IFCPROJECT')[0]);
  const site = L(ids(api, mid, 'IFCSITE')[0]);
  const ua = L(ids(api, mid, 'IFCUNITASSIGNMENT')[0]);
  const units = new Map((ua?.Units || []).map((u) => L(ref(u))).filter(Boolean).map((u) => [u.UnitType?.value || (u.Currency !== undefined ? 'CURRENCY' : ''), u]));
  for (const id of FACILITIES.flatMap((k) => ids(api, mid, k))) {
    const f = L(id);
    const r = base(id, f, cols('Facility'));
    Object.assign(r, {
      ProjectName: text(project?.Name), SiteName: up(id, 'IfcSite') || text(site?.Name),
      LinearUnits: unitWord(units.get('LENGTHUNIT')), AreaUnits: unitWord(units.get('AREAUNIT')), VolumeUnits: unitWord(units.get('VOLUMEUNIT')),
      CurrencyUnit: text(units.get('CURRENCY')?.Currency), ExternalSystem: ext,
      ExternalProjectObject: 'IfcProject', ExternalProjectIdentifier: text(project?.GlobalId),
      ExternalSiteObject: 'IfcSite', ExternalSiteIdentifier: text(site?.GlobalId),
      ExternalFacilityObject: m.typeName(id), ExternalFacilityIdentifier: text(f?.GlobalId),
      ProjectDescription: text(project?.Description), SiteDescription: text(site?.Description), Phase: text(project?.Phase),
    });
    r.AreaMeasurement ||= prop(id, 'AreaMeasurement');
    out.Facility.push(r);
  }
  for (const id of ids(api, mid, 'IFCBUILDINGSTOREY')) {
    const l = L(id);
    out.Floor.push({ ...base(id, l, cols('Floor')), Elevation: raw(l?.Elevation) ?? '' });
  }
  for (const id of ids(api, mid, 'IFCSPACE')) {
    const l = L(id);
    const r = base(id, l, cols('Space'));
    r.Description ||= text(l?.LongName);
    out.Space.push({ ...r, FloorName: up(id, 'IfcBuildingStorey') });
  }
  const members = new Map(); // zone or system id -> member names (a group can have several relations)
  for (const id of ids(api, mid, 'IFCRELASSIGNSTOGROUP')) {
    const rel = L(id), g = ref(rel?.RelatingGroup), cls = m.typeName(g);
    if (cls !== 'IfcZone' && !SYSTEM.test(cls)) continue;
    if (!members.has(g)) members.set(g, []);
    members.get(g).push(...(rel.RelatedObjects || []).map((o) => text(L(ref(o))?.Name)).filter(Boolean));
  }
  for (const [g, names] of members) {
    const zone = m.typeName(g) === 'IfcZone', gl = L(g);
    const r = base(g, gl, cols(zone ? 'Zone' : 'System'));
    r.Category ||= text(gl?.ObjectType) || text(gl?.PredefinedType);
    r[zone ? 'SpaceNames' : 'ComponentNames'] = names.join(',');
    out[zone ? 'Zone' : 'System'].push(r);
  }
  const types = new Set();
  for (const id of m.elementIds) {
    const cls = m.typeName(id);
    if (NOT_ASSET.test(cls) || isSpatialType(cls) || m.spaceIds?.has(id)) continue;
    const l = L(id), tid = typeOf.get(id);
    if (tid) { types.add(tid); typeProps(tid); }
    const r = base(id, l, cols('Component'));
    out.Component.push({ ...r, TypeName: tid ? text(L(tid)?.Name) : '', Space: up(id, 'IfcSpace'), TagNumber: text(l?.Tag) || r.TagNumber || '' });
  }
  for (const tid of types) {
    const l = L(tid);
    out.Type.push(base(tid, l, cols('Type')));
  }
  return out;
}

/**
 * The COBie sheets of the models: [{name, header, required: [bool], rows: [[cell]], missing}], one
 * row per object (an object in several models – the same GlobalId – once), missing = empty
 * required cells.
 */
export function buildCobie(models) {
  const per = models.map(readModel);
  return Object.entries(COLUMNS).map(([name, cs]) => {
    const header = cs.map(col), required = cs.map((c) => c.endsWith('*'));
    const seen = new Set(), rows = [];
    for (const o of per) {
      for (const r of o[name]) {
        const key = name === 'Contact' ? r.Email || `${r.GivenName} ${r.FamilyName} ${r.Company}` : r.ExtIdentifier || r.ExternalFacilityIdentifier || r.Name;
        if (key && seen.has(key)) continue;
        seen.add(key);
        rows.push(header.map((h) => (r[h] === undefined || r[h] === null ? '' : r[h])));
      }
    }
    const missing = rows.reduce((n, r) => n + r.filter((v, i) => required[i] && v === '').length, 0);
    return { name, header, required, rows, missing };
  });
}

/** The sheets as one self-contained HTML page, empty required cells marked. */
export function cobieHtml(sheets, { title = 'COBie', note = '' } = {}) {
  const cell = (v, req) => (v === '' && req ? '<td class="miss"></td>' : `<td>${esc(v)}</td>`);
  const body = sheets.map((s) => `<h2 id="${esc(s.name)}">${esc(s.name)} <small>(${s.rows.length})</small></h2>
<table><thead><tr>${s.header.map((c, i) => `<th${s.required[i] ? ' class="req"' : ''}>${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${s.rows.map((r) => `<tr>${r.map((v, i) => cell(v, s.required[i])).join('')}</tr>`).join('\n')}</tbody></table>`).join('\n');
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:13px system-ui,sans-serif;margin:24px;color:#1c222d}table{border-collapse:collapse;margin-bottom:28px}th,td{border:1px solid #ccd;padding:3px 6px;text-align:left;white-space:nowrap}th{background:#e8ebf0}th.req{background:#ffff99}td.miss{background:#ffc7ce}nav a{margin-right:12px}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(note)}</p><nav>${sheets.map((s) => `<a href="#${esc(s.name)}">${esc(s.name)}</a>`).join('')}</nav>
${body}
</body></html>
`;
}
