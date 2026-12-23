// Geotechnical strata (#374): the IfcGeotechnicalStratum elements of the loaded models grouped by
// a property (the soil type), with their count and summed volume. No UI here (testable in Node).

export const STRATUM = 'IfcGeotechnicalStratum';
export const BOREHOLE = 'IfcBorehole';

/** The IfcBorehole that id is or is a part of (by aggregation), or null. */
export function boreholeOf(m, id) {
  for (let p = id; p !== undefined; p = m.parent?.get(p)) if (m.typeName?.(p) === BOREHOLE) return p;
  return null;
}

/** A stratum of the ground model: the layers of a borehole log are strata too, but no volume of their own. */
export const isModelStratum = (m, id, d) => d['attr:Class'] === STRATUM && boreholeOf(m, id) === null;

/**
 * The log of a borehole from its parts: {top (m, IFC z of the highest part), layers: [{id, name, from, to}]},
 * from and to in m below the top, top down; null when it has no parts with geometry. zOf(id) -> [zmin, zmax] or null.
 */
export function boreholeLog(m, bh, zOf) {
  const parts = [...m.parent].filter(([, p]) => p === bh).map(([id]) => ({ id, z: zOf(id) })).filter((x) => x.z);
  if (!parts.length) return null;
  const top = Math.max(...parts.map((x) => x.z[1]));
  return { top, layers: parts.map(({ id, z }) => ({ id, name: m.label(id), from: top - z[1], to: top - z[0] })).sort((a, b) => a.from - b.from) };
}

/** The keys of the property index that the strata carry and that can name a soil type (no calculated quantities). */
export function strataKeys(models) {
  const keys = new Set();
  for (const m of models) for (const [id, d] of m._pindex?.data || []) if (isModelStratum(m, id, d)) for (const k of Object.keys(d)) if (!k.startsWith('calc:')) keys.add(k);
  return [...keys].sort();
}

/**
 * The strata grouped by the value of key, sorted by it: [{label, count, volume (m³), ids: Map(model -> [ids])}].
 * A stratum without the value goes in the group label ''; the layers of borehole logs are left out.
 */
export function strataGroups(models, key) {
  const groups = new Map();
  for (const m of models) {
    for (const [id, d] of m._pindex?.data || []) {
      if (!isModelStratum(m, id, d)) continue;
      const label = d[key] === undefined ? '' : String(d[key]);
      let g = groups.get(label);
      if (!g) groups.set(label, (g = { label, count: 0, volume: 0, ids: new Map() }));
      g.count++;
      g.volume += +d['calc:volume'] || 0;
      if (!g.ids.has(m)) g.ids.set(m, []);
      g.ids.get(m).push(id);
    }
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

// The hatch of a soil type in sections and profiles (#374), after the usual symbols of soil logs: rock as
// crossed lines, clay horizontal lines, sand and gravel dots, organic soil vertical lines; anything else
// the plain 45° hatch. From the name, in the app's languages; rock first ("kalk"), then clay ("moræneler").
const SOIL_KINDS = [
  ['rock', /kalk|lime|chalk|rock|fels|bedrock|berggrund|calcaire|craie|caliza|roca|krijt|granit|gneis|sandsten|sandstone|grès|arenisca/i],
  ['clay', /ler\b|clay|\bton\b|lera\b|leire|klei|argile|arcilla|mergel|marl/i],
  ['sand', /sand|grus|gravel|kies|grind|sable|gravier|arena|grava|zand/i],
  ['organic', /tørv|torv|peat|torf|muld|humus|gytj|veen|tourbe|turba|topsoil/i],
];
export const soilKind = (name) => SOIL_KINDS.find(([, re]) => re.test(name || ''))?.[0] || null;
