// IFC 4.3 (IFC4X3_ADD2) alignments as STEP text (#174), from the segment lists of landxml-alignment.js
// (already in IFC coordinates, metres, radians). Per alignment: IfcAlignment with nested horizontal and
// vertical and cant layouts (IfcAlignmentSegment + design parameters, each closed by a zero-length
// segment), the geometry as IfcCompositeCurve (FootPrint) and IfcGradientCurve or, with cant,
// IfcSegmentedReferenceCurve (Axis), and IfcReferent with
// Pset_Stationing for the start station and every station equation, and one per design speed change. The curve segments follow
// IfcOpenShell's alignment mapping (ifcopenshell.api.alignment), as scripts/make-sample-alignment.py.
import { walk } from './landxml-alignment.js';

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function guid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  for (let i = 0; i < 22; i++) { s = B64[Number(n & 63n)] + s; n >>= 6n; }
  return s;
}
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;
const real = (x) => {
  const v = Number.isFinite(+x) ? +x : 0;
  const s = String(Math.abs(v) < 1e-12 ? 0 : v).replace(/^(-?\d+)(?=e)/, '$1.').replace('e', 'E');
  return /[.E]/.test(s) ? s : `${s}.`;
};
const pt2 = (p) => `IFCCARTESIANPOINT((${real(p[0])},${real(p[1])}))`;
const curv = (r) => (r ? 1 / r : 0);

/** A station as 12+345.678. */
export function stationName(s) {
  const sign = s < 0 ? '-' : '';
  const a = Math.round(Math.abs(s) * 1000) / 1000;
  return `${sign}${Math.floor(a / 1000)}+${(a % 1000).toFixed(3).padStart(7, '0')}`;
}

/** Length of y = A + Bx + Cx² from 0 to L (IfcOpenShell's _polynomial_length). */
function parabolaLength(B, C, L) {
  if (Math.abs(C) < 1e-15) return L * Math.sqrt(1 + B * B);
  const a = 4 * C * C, b = 4 * B * C, c = B * B + 1;
  const fn = (x) => ((b + 2 * a * x) / (4 * a)) * Math.sqrt(a * x * x + b * x + c)
    + ((4 * a * c - b * b) / (8 * Math.pow(a, 1.5))) * Math.log(Math.abs(2 * a * x + b + 2 * Math.sqrt(a * (a * x * x + b * x + c))));
  return fn(L) - fn(0);
}

/**
 * The IFC file. alignments: from readLandXmlAlignments (after transformAlignments), georef: {map:
 * {crs, eastings, northings, height, a, b, scale, mapScale}} for the IfcMapConversion, or null.
 */
export function writeIfcAlignments({ alignments, name = 'Alignments', georef = null, source = 'LandXML' }) {
  const L = [];
  let id = 0;
  const e = (s) => { L.push(`#${++id}=${s};`); return `#${id}`; };
  const units = e(`IFCUNITASSIGNMENT((${e('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')},${e('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')}))`);
  const origin = e('IFCCARTESIANPOINT((0.,0.,0.))');
  const wcs = e(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${wcs},$)`);
  const axisCtx = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Axis','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const project = e(`IFCPROJECT(${str(guid())},$,${str(name)},${str(`Alignments converted from ${source} with Vispecta`)},$,$,$,(${ctx}),${units})`);
  const m = georef?.map;
  if (m) {
    const ms = m.mapScale || 1;
    const crs = e(`IFCPROJECTEDCRS(${str(m.crs || 'Map')},$,$,$,$,$,$)`);
    e(`IFCMAPCONVERSION(${ctx},${crs},${real(m.eastings * ms)},${real(m.northings * ms)},${real((m.height || 0) * ms)},${real(m.a ?? 1)},${real(m.b ?? 0)},${real((m.scale ?? 1) * ms)},$,$)`);
  }
  const sitePl = e(`IFCLOCALPLACEMENT($,${wcs})`);
  const site = e(`IFCSITE(${str(guid())},$,${str('Site')},$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  e(`IFCRELAGGREGATES(${str(guid())},$,$,$,${project},(${site}))`);
  const dir2 = (th) => e(`IFCDIRECTION((${real(Math.cos(th))},${real(Math.sin(th))}))`);
  const place2 = (p, th) => e(`IFCAXIS2PLACEMENT2D(${e(pt2(p))},${dir2(th)})`);
  const unitLine = () => e(`IFCLINE(${e('IFCCARTESIANPOINT((0.,0.))')},${e(`IFCVECTOR(${e('IFCDIRECTION((1.,0.))')},1.)`)})`);
  const seg = (trans, pl, start, len, parent) => e(`IFCCURVESEGMENT(.${trans}.,${pl},IFCLENGTHMEASURE(${real(start)}),IFCLENGTHMEASURE(${real(len)}),${parent})`);
  const aligned = [];

  for (const al of alignments) {
    const hs = al.horizontal;
    // --- horizontal: design parameters and curve segments
    const ends = hs.map((h) => walk({ ...h, k0: curv(h.r0), k1: curv(h.r1) }));
    const hParams = [], hCurve = [];
    hs.forEach((h, i) => {
      const next = hs[i + 1];
      const end = ends[i];
      let trans = 'CONTSAMEGRADIENT';
      if (next) {
        const gap = Math.hypot(next.start[0] - end.end[0], next.start[1] - end.end[1]);
        const kink = Math.abs(Math.atan2(Math.sin(next.dir - end.dir), Math.cos(next.dir - end.dir)));
        if (gap > 0.001) trans = 'DISCONTINUOUS';
        else if (kink > 1e-4) trans = 'CONTINUOUS';
        else if (Math.abs(curv(h.r1) - curv(next.r0)) < 1e-9) trans = 'CONTSAMEGRADIENTSAMECURVATURE';
      }
      const start = e(pt2(h.start));
      hParams.push(e(`IFCALIGNMENTHORIZONTALSEGMENT($,$,${start},${real(h.dir)},${real(h.r0)},${real(h.r1)},${real(h.L)},$,.${h.type}.)`));
      const pl = e(`IFCAXIS2PLACEMENT2D(${start},${dir2(h.dir)})`);
      if (h.type === 'LINE') hCurve.push(seg(trans, pl, 0, h.L, unitLine()));
      else if (h.type === 'CIRCULARARC') {
        const circle = e(`IFCCIRCLE(${e(`IFCAXIS2PLACEMENT2D(${e('IFCCARTESIANPOINT((0.,0.))')},${e('IFCDIRECTION((1.,0.))')})`)},${real(Math.abs(h.r0))})`);
        hCurve.push(seg(trans, pl, 0, h.L * Math.sign(h.r0), circle));
      } else {
        const r0 = h.r0, r1 = h.r1;
        const f = curv(r1) * h.L - curv(r0) * h.L;
        const A = (h.L / Math.sqrt(Math.abs(f))) * Math.sign(f);
        const offset = (Math.abs(r0) < Math.abs(r1) && r0 !== 0) || r1 === 0
          ? -h.L - (r1 !== 0 ? (h.L * r0) / (r1 - r0) : 0)
          : r0 !== 0 ? (h.L * r1) / (r0 - r1) : 0;
        const clothoid = e(`IFCCLOTHOID(${e(`IFCAXIS2PLACEMENT2D(${e('IFCCARTESIANPOINT((0.,0.))')},${e('IFCDIRECTION((1.,0.))')})`)},${real(A)})`);
        hCurve.push(seg(trans, pl, offset, h.L, clothoid));
      }
    });
    // IFC 4.3: a layout ends with a zero-length segment at its end point
    const last = ends[ends.length - 1];
    hParams.push(e(`IFCALIGNMENTHORIZONTALSEGMENT($,$,${e(pt2(last.end))},${real(last.dir)},0.,0.,0.,$,.LINE.)`));
    hCurve.push(seg('DISCONTINUOUS', place2(last.end, last.dir), 0, 0, unitLine()));
    const composite = e(`IFCCOMPOSITECURVE((${hCurve.join(',')}),.F.)`);

    // --- vertical
    const vs = al.vertical || [];
    const vParams = [], vCurve = [];
    vs.forEach((v, i) => {
      const next = vs[i + 1];
      const h1 = v.type === 'CONSTANTGRADIENT' ? v.h0 + v.g0 * v.L : v.h0 + ((v.g0 + v.g1) / 2) * v.L;
      let trans = 'CONTSAMEGRADIENT';
      if (next && (Math.abs(next.s0 - (v.s0 + v.L)) > 0.001 || Math.abs(next.h0 - h1) > 0.001)) trans = 'DISCONTINUOUS';
      else if (next && Math.abs(next.g0 - v.g1) > 1e-6) trans = 'CONTINUOUS';
      const R = v.type === 'CONSTANTGRADIENT' ? '$' : real(v.R);
      vParams.push(e(`IFCALIGNMENTVERTICALSEGMENT($,$,${real(v.s0)},${real(v.L)},${real(v.h0)},${real(v.g0)},${real(v.g1)},${R},.${v.type}.)`));
      const t0 = Math.atan(v.g0);
      const pl = place2([v.s0, v.h0], t0);
      if (v.type === 'CONSTANTGRADIENT') vCurve.push(seg(trans, pl, 0, v.L / Math.cos(t0), unitLine()));
      else if (v.type === 'PARABOLICARC') {
        const C = (v.g1 - v.g0) / (2 * v.L);
        const poly = e(`IFCPOLYNOMIALCURVE(${e(`IFCAXIS2PLACEMENT2D(${e('IFCCARTESIANPOINT((0.,0.))')},${e('IFCDIRECTION((1.,0.))')})`)},(0.,1.),(${real(v.h0)},${real(v.g0)},${real(C)}),$)`);
        vCurve.push(seg(trans, pl, 0, parabolaLength(v.g0, C, v.L), poly));
      } else {
        let a0 = t0, a1 = Math.atan(v.g1), r, x, y;
        if (a0 < a1) {
          r = v.L / (Math.sin(a1) - Math.sin(a0)); x = -r * Math.sin(a0); y = r * Math.cos(a0);
          a0 += (3 * Math.PI) / 2; a1 += (3 * Math.PI) / 2;
        } else {
          r = v.L / (Math.sin(a0) - Math.sin(a1)); x = r * Math.sin(a0); y = -r * Math.cos(a0);
          a0 += Math.PI / 2; a1 += Math.PI / 2;
        }
        const circle = e(`IFCCIRCLE(${e(`IFCAXIS2PLACEMENT2D(${e(pt2([x, y]))},${e('IFCDIRECTION((1.,0.))')})`)},${real(r)})`);
        vCurve.push(seg(trans, pl, r * a0, r * (a1 - a0), circle));
      }
    });
    let gradient = null;
    if (vs.length) {
      const v = vs[vs.length - 1];
      const s1 = v.s0 + v.L, h1 = v.type === 'CONSTANTGRADIENT' ? v.h0 + v.g0 * v.L : v.h0 + ((v.g0 + v.g1) / 2) * v.L;
      vParams.push(e(`IFCALIGNMENTVERTICALSEGMENT($,$,${real(s1)},0.,${real(h1)},${real(v.g1)},${real(v.g1)},$,.CONSTANTGRADIENT.)`));
      vCurve.push(seg('DISCONTINUOUS', place2([s1, h1], Math.atan(v.g1)), 0, 0, unitLine()));
      gradient = e(`IFCGRADIENTCURVE((${vCurve.join(',')}),.F.,${composite},$)`);
    }

    // --- cant: heights of the left and right rail; geometry as IfcSegmentedReferenceCurve on the gradient curve
    const cs = al.cant?.segs || [];
    const cParams = [], cCurve = [];
    let reference = null;
    if (cs.length) {
      const rh = al.cant.railHead;
      const axis = (ds) => { const dy = 2 * ds, dz = Math.sqrt(Math.max(0, rh * rh - dy * dy)); return e(`IFCDIRECTION((0.,${real(dy / rh)},${real(dz / rh)}))`); };
      const place3 = (p, ds, th) => e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((${real(p[0])},${real(p[1])},0.))`)},${axis(ds)},${e(`IFCDIRECTION((${real(Math.cos(th))},${real(Math.sin(th))},0.))`)})`);
      for (const c of cs) {
        cParams.push(e(`IFCALIGNMENTCANTSEGMENT($,$,${real(c.s0)},${real(c.L)},${real(c.cl0)},${real(c.cl1)},${real(c.cr0)},${real(c.cr1)},.${c.type}.)`));
        const Ds = (c.cl0 + c.cr0) / 2, De = (c.cl1 + c.cr1) / 2, tilt = (c.cr0 - c.cl0) / 2;
        if (c.type === 'CONSTANTCANT' || Math.abs(De - Ds) < 1e-12) { cCurve.push(seg('CONTINUOUS', place3([c.s0, Ds], tilt, 0), 0, c.L, unitLine())); continue; }
        // linear transition as in IfcOpenShell: a clothoid parent curve with the cant as its "curvature"
        const fd = De - Ds;
        const A0 = Ds ? (c.L * c.L) / Ds : 0;
        const A1 = (Math.pow(c.L, 1.5) / Math.sqrt(Math.abs(fd))) * Math.sign(fd);
        const clothoid = e(`IFCCLOTHOID(${e(`IFCAXIS2PLACEMENT2D(${e('IFCCARTESIANPOINT((0.,0.))')},${e('IFCDIRECTION((1.,0.))')})`)},${real(A1)})`);
        cCurve.push(seg('CONTINUOUS', place3([c.s0, A0 ? (c.L * c.L) / A0 : 0], tilt, Math.atan((A1 * c.L * c.L) / Math.abs(A1 ** 3))), 0, c.L, clothoid));
      }
      const c = cs[cs.length - 1], s1 = c.s0 + c.L;
      cParams.push(e(`IFCALIGNMENTCANTSEGMENT($,$,${real(s1)},0.,${real(c.cl1)},${real(c.cl1)},${real(c.cr1)},${real(c.cr1)},.CONSTANTCANT.)`));
      if (gradient) {
        cCurve.push(seg('DISCONTINUOUS', place3([s1, (c.cl1 + c.cr1) / 2], (c.cr1 - c.cl1) / 2, 0), 0, 0, unitLine()));
        reference = e(`IFCSEGMENTEDREFERENCECURVE((${cCurve.join(',')}),.F.,${gradient},$)`);
      }
    }

    // --- product, layouts, referents
    const reps = [e(`IFCSHAPEREPRESENTATION(${axisCtx},'FootPrint','Curve2D',(${composite}))`)];
    if (gradient) reps.push(e(`IFCSHAPEREPRESENTATION(${axisCtx},'Axis','Curve3D',(${reference || gradient}))`));
    const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${reps.join(',')}))`);
    const apl = e(`IFCLOCALPLACEMENT(${sitePl},${wcs})`);
    const aln = e(`IFCALIGNMENT(${str(guid())},$,${str(al.name)},${al.desc ? str(al.desc) : '$'},$,${apl},${shape},.NOTDEFINED.)`);
    aligned.push(aln);
    const layout = (cls, params, extra = '') => {
      const lay = e(`${cls}(${str(guid())},$,$,$,$,${apl},$${extra})`);
      const segs = params.map((p) => e(`IFCALIGNMENTSEGMENT(${str(guid())},$,$,$,$,${apl},$,${p})`));
      e(`IFCRELNESTS(${str(guid())},$,$,$,${lay},(${segs.join(',')}))`);
      return lay;
    };
    const layouts = [layout('IFCALIGNMENTHORIZONTAL', hParams)];
    if (vParams.length) layouts.push(layout('IFCALIGNMENTVERTICAL', vParams));
    if (cParams.length) layouts.push(layout('IFCALIGNMENTCANT', cParams, `,${real(al.cant.railHead)}`));
    const referent = (along, station, incoming, desc) => {
      const p = pointAlong(hs, ends, along);
      const cart = e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((${real(p[0])},${real(p[1])},0.))`)},$,$)`);
      const lin = e(`IFCLINEARPLACEMENT($,${e(`IFCAXIS2PLACEMENTLINEAR(${e(`IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(${real(along)}),$,$,$,${composite})`)},$,$)`)},${cart})`);
      const ref = e(`IFCREFERENT(${str(guid())},$,${str(stationName(station))},${desc ? str(desc) : '$'},$,${lin},$,.STATION.)`);
      const props = [e(`IFCPROPERTYSINGLEVALUE('Station',$,IFCLENGTHMEASURE(${real(station)}),$)`)];
      if (incoming !== null) props.push(e(`IFCPROPERTYSINGLEVALUE('IncomingStation',$,IFCLENGTHMEASURE(${real(incoming)}),$)`));
      const ps = e(`IFCPROPERTYSET(${str(guid())},$,'Pset_Stationing',$,(${props.join(',')}))`);
      e(`IFCRELDEFINESBYPROPERTIES(${str(guid())},$,$,$,(${ref}),${ps})`);
      return ref;
    };
    // design speeds: IFC 4.3 has no property for them, so a user-defined referent 'SPEED' per change with
    // Vispecta_Speed.DesignSpeed (m/s); read back in alignment.js
    const speedRef = (x) => {
      const p = pointAlong(hs, ends, x.s);
      const cart = e(`IFCAXIS2PLACEMENT3D(${e(`IFCCARTESIANPOINT((${real(p[0])},${real(p[1])},0.))`)},$,$)`);
      const lin = e(`IFCLINEARPLACEMENT($,${e(`IFCAXIS2PLACEMENTLINEAR(${e(`IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(${real(x.s)}),$,$,$,${composite})`)},$,$)`)},${cart})`);
      const ref = e(`IFCREFERENT(${str(guid())},$,${str(`V ${Math.round(x.v * 10) / 10} km/h`)},$,'SPEED',${lin},$,.USERDEFINED.)`);
      const ps = e(`IFCPROPERTYSET(${str(guid())},$,'Vispecta_Speed',$,(${e(`IFCPROPERTYSINGLEVALUE('DesignSpeed',$,IFCLINEARVELOCITYMEASURE(${real(x.v / 3.6)}),$)`)}))`);
      e(`IFCRELDEFINESBYPROPERTIES(${str(guid())},$,$,$,(${ref}),${ps})`);
      return ref;
    };
    const refs = [referent(0, al.staStart, null, null), ...(al.equations || []).map((q) => referent(q.along, q.staAhead, q.staBack, q.desc)), ...(al.speeds || []).map(speedRef)];
    e(`IFCRELNESTS(${str(guid())},$,$,$,${aln},(${[...refs, ...layouts].join(',')}))`);
  }
  if (aligned.length) e(`IFCRELAGGREGATES(${str(guid())},$,$,$,${project},(${aligned.join(',')}))`);
  const now = new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [Alignment-basedReferenceView]'),'2;1');
FILE_NAME(${str(`${name}.ifc`)},'${now}',('Vispecta'),('Vispecta'),'Vispecta LandXML import','Vispecta','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
${L.join('\n')}
ENDSEC;
END-ISO-10303-21;
`;
}

/** The plan point at distance along the horizontal segments (for a referent's Cartesian position). */
function pointAlong(hs, ends, along) {
  let s = 0;
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (along <= s + h.L + 1e-9 || i === hs.length - 1) {
      const d = Math.max(0, Math.min(h.L, along - s));
      if (d >= h.L) return ends[i].end;
      // the segment cut at d: curvature still linear, its end curvature interpolated
      const k0 = curv(h.r0), k1 = curv(h.r1);
      return walk({ start: h.start, dir: h.dir, L: d, k0, k1: k0 + ((k1 - k0) * d) / h.L }).end;
    }
    s += h.L;
  }
  return hs[0].start;
}
