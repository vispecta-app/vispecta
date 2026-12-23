// Heights along an alignment that web-ifc gets wrong (#406). web-ifc 0.0.78 (and 0.0.81) evaluates the
// vertical profile of an IfcGradientCurve wrongly after the first gradient: an element on an
// IfcLinearPlacement can be metres too high or too low, while its position in plan is right.
// Vispecta computes the profile itself (alignment-math.js), so the height of each such placement is
// worked out here and the element is lifted by the difference before its geometry is merged
// (ifc-geometry.js). Solids swept along the curve cannot be corrected that way: they are only counted,
// for a warning. No UI here (runs in the IFC worker too).
import { WebIFC } from './webifc.js'; // loaded by the caller first
import { heightAt } from './alignment-math.js';
import { readLengthScale } from './units.js';

const num = (v) => {
  if (v === null || v === undefined) return null;
  const x = typeof v === 'object' ? v._representationValue ?? v.value : v;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};

/** One IfcAlignmentSegment of a vertical layout as {s0, L, h0, g0, g1, type, R}, or null (lengths × scale). */
export function verticalSegment(api, mid, sid, scale) {
  const seg = api.GetLine(mid, sid, false);
  const dp = seg?.DesignParameters?.value ? api.GetLine(mid, seg.DesignParameters.value, false) : null;
  if (!dp) return null;
  const vs = {
    s0: num(dp.StartDistAlong) * scale, L: num(dp.HorizontalLength) * scale, h0: num(dp.StartHeight) * scale,
    g0: num(dp.StartGradient) ?? 0, g1: num(dp.EndGradient) ?? num(dp.StartGradient) ?? 0,
    type: dp.PredefinedType?.value || 'CONSTANTGRADIENT',
  };
  // radius of a rounding (vertical) curve: given, or from the change of gradient over its length
  const rv = Math.abs(num(dp.RadiusOfCurvature) || 0) * scale;
  vs.R = vs.type === 'CONSTANTGRADIENT' ? 0 : rv || (Math.abs(vs.g1 - vs.g0) > 1e-9 ? vs.L / Math.abs(vs.g1 - vs.g0) : 0);
  return vs;
}

// solids along a directrix, and the curves that carry a vertical profile
const SWEPT = ['IFCFIXEDREFERENCESWEPTAREASOLID', 'IFCDIRECTRIXCURVESWEPTAREASOLID', 'IFCSURFACECURVESWEPTAREASOLID', 'IFCSECTIONEDSOLIDHORIZONTAL', 'IFCSECTIONEDSOLID', 'IFCSECTIONEDSURFACE'];
const WITH_PROFILE = ['IFCGRADIENTCURVE', 'IFCSEGMENTEDREFERENCECURVE'];

const ids = (api, mid, ty) => {
  const code = WebIFC[ty];
  if (!code) return [];
  const v = api.GetLineIDsWithType(mid, code);
  const out = [];
  for (let i = 0; i < v.size(); i++) out.push(v.get(i));
  return out;
};

/** IfcGradientCurve id -> {vertical (file units), z0} of the alignment that has it as its representation. */
function gradientCurves(api, mid) {
  const typeName = (id) => String(api.GetNameFromTypeCode(api.GetLineType(mid, id))).toUpperCase();
  const nests = new Map();
  for (const r of ids(api, mid, 'IFCRELNESTS')) {
    const rel = api.GetLine(mid, r, false);
    const p = rel.RelatingObject?.value;
    if (p) nests.set(p, [...(nests.get(p) || []), ...(rel.RelatedObjects || []).map((x) => x.value)]);
  }
  const out = new Map();
  for (const aid of ids(api, mid, 'IFCALIGNMENT')) {
    const al = api.GetLine(mid, aid, false);
    const vertical = [];
    for (const child of nests.get(aid) || []) {
      if (typeName(child) !== 'IFCALIGNMENTVERTICAL') continue;
      for (const sid of nests.get(child) || []) { const vs = verticalSegment(api, mid, sid, 1); if (vs) vertical.push(vs); }
    }
    if (!vertical.length) continue;
    vertical.sort((a, b) => a.s0 - b.s0);
    // as alignment.js: the alignment's own placement lifts its profile
    const z0 = al.ObjectPlacement?.value ? api.GetWorldTransformMatrix(mid, al.ObjectPlacement.value)[14] || 0 : 0;
    const shape = al.Representation?.value ? api.GetLine(mid, al.Representation.value, false) : null;
    for (const r of shape?.Representations || []) {
      const rep = api.GetLine(mid, r.value, false);
      for (const it of rep?.Items || []) if (typeName(it.value) === 'IFCGRADIENTCURVE') out.set(it.value, { vertical, z0 });
    }
  }
  return out;
}

/**
 * The corrections for a model: lifts (product expressID -> metres to add to its height, in the model's
 * geometry) and sweeps (the number of solids swept along a curve with a vertical profile, which may
 * be drawn at a wrong height or not at all). productIds: the products whose geometry is built.
 */
export function heightFixes(api, mid, productIds) {
  const out = { lifts: new Map(), sweeps: 0 };
  const typeName = (id) => String(api.GetNameFromTypeCode(api.GetLineType(mid, id))).toUpperCase();
  for (const ty of SWEPT) {
    for (const id of ids(api, mid, ty)) {
      const d = api.GetLine(mid, id, false).Directrix?.value;
      if (d && WITH_PROFILE.includes(typeName(d))) out.sweeps++;
    }
  }
  const lps = ids(api, mid, 'IFCLINEARPLACEMENT');
  if (!lps.length) return out;
  const curves = gradientCurves(api, mid);
  if (!curves.size) return out;
  const scale = readLengthScale(api, mid);
  const fix = new Map(); // linear placement -> height difference (file units)
  for (const lp of lps) {
    const l = api.GetLine(mid, lp, false);
    if (l.PlacementRelTo?.value) continue; // shortcut: only placements directly on the curve, extend when a file needs it
    const rp = l.RelativePlacement?.value ? api.GetLine(mid, l.RelativePlacement.value, false) : null;
    const loc = rp?.Location?.value ? api.GetLine(mid, rp.Location.value, false) : null;
    const c = curves.get(loc?.BasisCurve?.value);
    const s = num(loc?.DistanceAlong);
    if (!c || s === null) continue;
    const z = heightAt(c, s + (num(loc.OffsetLongitudinal) ?? 0)) + (num(loc.OffsetVertical) ?? 0) + c.z0;
    const dz = z - api.GetWorldTransformMatrix(mid, lp)[14];
    if (Number.isFinite(dz) && Math.abs(dz * scale) > 0.001) fix.set(lp, dz);
  }
  if (!fix.size) return out;
  // an element can also be placed relative to a linear placement (IfcLocalPlacement chain)
  const memo = new Map();
  const dzOf = (pid, depth = 0) => {
    if (!pid || depth > 32) return 0;
    if (fix.has(pid)) return fix.get(pid);
    if (memo.has(pid)) return memo.get(pid);
    const pl = api.GetLine(mid, pid, false);
    const d = typeName(pid) === 'IFCLOCALPLACEMENT' ? dzOf(pl.PlacementRelTo?.value, depth + 1) : 0;
    memo.set(pid, d);
    return d;
  };
  for (const id of productIds) {
    const d = dzOf(api.GetLine(mid, id, false).ObjectPlacement?.value);
    if (d) out.lifts.set(id, d * scale);
  }
  return out;
}
