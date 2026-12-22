// Geotechnical strata (#374): the IfcGeotechnicalStratum elements of the loaded models grouped by
// a property (the soil type), with their count and summed volume. No UI here (testable in Node).

export const STRATUM = 'IfcGeotechnicalStratum';

/** The keys of the property index that the strata carry and that can name a soil type (no calculated quantities). */
export function strataKeys(models) {
  const keys = new Set();
  for (const m of models) for (const d of m._pindex?.data.values() || []) if (d['attr:Class'] === STRATUM) for (const k of Object.keys(d)) if (!k.startsWith('calc:')) keys.add(k);
  return [...keys].sort();
}

/**
 * The strata grouped by the value of key, sorted by it: [{label, count, volume (m³), ids: Map(model -> [ids])}].
 * A stratum without the value goes in the group label ''.
 */
export function strataGroups(models, key) {
  const groups = new Map();
  for (const m of models) {
    for (const [id, d] of m._pindex?.data || []) {
      if (d['attr:Class'] !== STRATUM) continue;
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
