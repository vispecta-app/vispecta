// Length units of an IFC file, without UI (used by the model and by the IFC worker).
import { WebIFC } from './webifc.js'; // loaded by the caller first

const SI_FACTOR = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };

/** Metres per unit for an IfcSIUnit or IfcConversionBasedUnit (length). */
export function unitScale(u) {
  if (!u || typeof u !== 'object') return 1;
  if (u.ConversionFactor) {
    const vc = u.ConversionFactor.ValueComponent;
    const f = Number(vc && typeof vc === 'object' ? vc._representationValue ?? vc.value : vc);
    const base = unitScale(u.ConversionFactor.UnitComponent);
    return Number.isFinite(f) ? f * base : 1;
  }
  const prefix = u.Prefix?.value;
  return prefix ? SI_FACTOR[prefix] ?? 1 : 1;
}

/** Metres per length unit as the file declares it (1 without a unit assignment). */
export const readLengthScale = (api, modelID) => readUnitScale(api, modelID, 'LENGTHUNIT');

/**
 * SI units (m, m², m³, kg, s …) per unit of `type` (LENGTHUNIT, AREAUNIT, VOLUMEUNIT …) as the file
 * declares it; 1 without one. An SI prefix counts squared for areas and cubed for volumes (mm² = 1e-6 m²).
 */
export function readUnitScale(api, modelID, type) {
  try {
    const ids = api.GetLineIDsWithType(modelID, WebIFC.IFCUNITASSIGNMENT);
    if (!ids.size()) return 1;
    const ua = api.GetLine(modelID, ids.get(0), true);
    for (const u of ua.Units || []) {
      if (u?.UnitType?.value !== type) continue;
      const f = unitScale(u);
      return u.ConversionFactor ? f : f ** ({ AREAUNIT: 2, VOLUMEUNIT: 3 }[type] || 1);
    }
  } catch { /* optional */ }
  return 1;
}
