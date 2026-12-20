// LandXML 1.2 alignments (#174): <Alignments> with <CoordGeom> (Line, Curve, Spiral), <Profile>
// (PVI, ParaCurve, UnsymParaCurve, CircCurve) and <StaEquation>, read into plain segment lists in map
// coordinates (easting, northing, metres) for the IFC 4.3 writer (ifc-alignment-writer.js).
// No DOM and no IFC here: usable in Node (smoke test) and in the browser.
//
// Exporters differ in angle units, direction conventions, `rot` and `INF` radii, so the geometry is
// taken from the coordinates (Start, Center, PI, End) wherever the file has them; the `dir` attributes
// are only used when a segment has no coordinates to take its direction from.
// Unsupported content is never dropped silently: it is listed in `warnings` as {code, alignment, ...}.

const LINEAR = { meter: 1, metre: 1, kilometer: 1000, centimeter: 0.01, millimeter: 0.001, foot: 0.3048, ussurveyfoot: 1200 / 3937, inch: 0.0254, mile: 1609.344 };
const TOL = 0.001; // 1 mm: gaps, kinks (as offset over 10 m) and end mismatches above this are reported

/** A minimal XML reader: elements with attributes, children and text (namespace prefixes dropped). */
export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const src = text.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, s) => s.replace(/</g, '&lt;'));
  const re = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.text += m[5]; continue; }
    const name = m[2].replace(/^.*:/, '');
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const attrs = {};
    for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].replace(/^.*:/, '')] = unescape(a[2] ?? a[3]);
    const el = { name, attrs, children: [], text: '' };
    top.children.push(el);
    if (!m[4]) stack.push(el);
  }
  return root;
}
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const kids = (n, name) => (n?.children || []).filter((c) => c.name === name);
const kid = (n, name) => kids(n, name)[0] || null;
function find(n, name) {
  for (const c of n.children) { if (c.name === name) return c; const f = find(c, name); if (f) return f; }
  return null;
}
const nums = (s) => String(s || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
/** A radius attribute: INF, 0, missing or huge mean a straight (curvature 0). */
function radius(v, f) {
  const r = Math.abs(Number(v));
  return Number.isFinite(r) && r > 0 && r < 1e8 ? r * f : 0;
}

/** Angle of a value in the file's unit, in radians. */
function toRad(v, unit) {
  const x = Number(v);
  if (!Number.isFinite(x)) return null;
  const u = String(unit || 'radians').toLowerCase();
  if (u.startsWith('grad')) return (x * Math.PI) / 200;
  if (u.includes('dd.mm.ss')) {
    const s = Math.sign(x), a = Math.abs(x), d = Math.floor(a), mm = Math.floor((a - d) * 100 + 1e-9), ss = ((a - d) * 100 - mm) * 100;
    return (s * (d + mm / 60 + ss / 3600) * Math.PI) / 180;
  }
  if (u.includes('degree')) return (x * Math.PI) / 180;
  return x;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const normAng = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Walks a horizontal segment {start, dir, L, k0, k1} (curvature linear, + left) and returns its end
 * point and direction. Lines and arcs are exact; spirals integrated in steps of at most 0.1 m.
 */
export function walk(sg) {
  const { start, dir, L, k0, k1 } = sg;
  if (!k0 && !k1) return { end: [start[0] + L * Math.cos(dir), start[1] + L * Math.sin(dir)], dir };
  if (Math.abs(k1 - k0) < 1e-15) {
    const d = dir + k0 * L;
    return { end: [start[0] + (Math.sin(d) - Math.sin(dir)) / k0, start[1] - (Math.cos(d) - Math.cos(dir)) / k0], dir: d };
  }
  const n = Math.max(20, Math.ceil(L / 0.1)), ds = L / n;
  let x = start[0], y = start[1];
  for (let i = 0; i < n; i++) {
    const sm = (i + 0.5) * ds;
    const th = dir + k0 * sm + ((k1 - k0) * sm * sm) / (2 * L);
    x += ds * Math.cos(th); y += ds * Math.sin(th);
  }
  return { end: [x, y], dir: dir + k0 * L + ((k1 - k0) * L) / 2 };
}

/**
 * Reads all alignments of a LandXML file. Returns
 * {crs: 'EPSG:n' | null, alignments: [{name, desc, staStart, length, horizontal: [{type, start: [E, N],
 * dir (rad from east, ccw), L, r0, r1 (signed, + left, 0 = straight), staStart}], vertical: [{type, s0, L,
 * h0, g0, g1, R (+ sag, - crest)}], equations: [{along, staBack, staAhead}], cant: {railHead, segs: [{type,
 * s0, L, cl0, cl1, cr0, cr1}]} | null, speeds: [{s, v (km/h)}]}], warnings: [{code, alignment, ...}]}
 */
export function readLandXmlAlignments(text) {
  const root = parseXml(text);
  const lx = find(root, 'LandXML') || root;
  const units = kid(kid(lx, 'Units'), 'Metric') || kid(kid(lx, 'Units'), 'Imperial');
  const f = LINEAR[String(units?.attrs.linearUnit || 'meter').toLowerCase().replace(/[^a-z]/g, '')] ?? 1;
  const dirUnit = units?.attrs.directionUnit || units?.attrs.angularUnit || 'radians';
  const epsg = kid(lx, 'CoordinateSystem')?.attrs.epsgCode;
  const crs = epsg && /^\d+$/.test(epsg.trim()) ? `EPSG:${epsg.trim()}` : null;
  const warnings = [];
  const alignments = [];
  for (const group of kids(lx, 'Alignments')) {
    for (const a of kids(group, 'Alignment')) {
      const name = a.attrs.name || `Alignment ${alignments.length + 1}`;
      const warn = (code, extra = {}) => warnings.push({ code, alignment: name, ...extra });
      const staStart = (Number(a.attrs.staStart) || 0) * f;
      const cg = kid(a, 'CoordGeom');
      if (!cg) { warn(kid(a, 'AlignPIs') ? 'piOnly' : 'noGeometry'); continue; }
      const horizontal = readHorizontal(cg, f, dirUnit, staStart, warn);
      if (!horizontal.length) { warn('noGeometry'); continue; }
      const length = horizontal.reduce((s, x) => s + x.L, 0);
      const equations = readEquations(a, f, staStart);
      const vertical = readProfile(a, f, staStart, warn);
      const cant = readCant(a, f, units?.name === 'Imperial', staStart, horizontal, length, warn);
      const speeds = readSpeeds(a, f, staStart, length, velocityFactor(units));
      // road superelevation (cross slopes per side) is not rail cant: no IFC mapping here yet
      if (kids(a, 'Superelevation').length) warn('superelevation');
      alignments.push({ name, desc: a.attrs.desc || '', staStart, length, horizontal, vertical, equations, cant, speeds });
    }
  }
  return { crs, alignments, warnings };
}

function readHorizontal(cg, f, dirUnit, staStart, warn) {
  const out = [];
  let prevEnd = null, prevDir = null, along = 0;
  const pt = (el, name) => {
    const v = nums(kid(el, name)?.text);
    return v.length >= 2 && v.every(Number.isFinite) ? [v[1] * f, v[0] * f] : null; // LandXML: northing easting
  };
  // LandXML directions are measured from north, counterclockwise (only used without coordinates)
  const dirAttr = (v) => { const r = toRad(v, dirUnit); return r === null ? null : r + Math.PI / 2; };
  for (const el of cg.children) {
    const station = staStart + along;
    if (!['Line', 'Curve', 'Spiral'].includes(el.name)) { warn('element', { element: el.name, station }); continue; }
    const s = pt(el, 'Start') || prevEnd;
    const e = pt(el, 'End');
    if (!s) { warn('element', { element: el.name, station }); continue; }
    let sg;
    if (el.name === 'Line') {
      const L = e ? dist(s, e) : (Number(el.attrs.length) || 0) * f;
      const dir = e && L > 1e-9 ? Math.atan2(e[1] - s[1], e[0] - s[0]) : dirAttr(el.attrs.dir) ?? prevDir ?? 0;
      sg = { type: 'LINE', start: s, dir, L, r0: 0, r1: 0 };
    } else if (el.name === 'Curve') {
      const c = pt(el, 'Center'), pi = pt(el, 'PI');
      if (el.attrs.crvType && el.attrs.crvType !== 'arc') warn('curveType', { type: el.attrs.crvType, station });
      let sense = el.attrs.rot === 'cw' ? -1 : el.attrs.rot === 'ccw' ? 1 : 0;
      if (!sense && c && e) sense = Math.sign((s[0] - c[0]) * (e[1] - c[1]) - (s[1] - c[1]) * (e[0] - c[0])) || 1;
      if (!sense && pi && e) sense = Math.sign((pi[0] - s[0]) * (e[1] - pi[1]) - (pi[1] - s[1]) * (e[0] - pi[0])) || 1;
      sense ||= 1;
      const Ra = radius(el.attrs.radius, f), Rc = c ? dist(s, c) : 0;
      const R = Rc && Math.abs(Rc - Ra) > TOL ? Rc : Ra || Rc; // the stated radius unless the centre says otherwise
      if (!R) { warn('element', { element: el.name, station }); continue; }
      let dir;
      if (c) dir = Math.atan2(s[1] - c[1], s[0] - c[0]) + (sense * Math.PI) / 2;
      else if (pi) dir = Math.atan2(pi[1] - s[1], pi[0] - s[0]);
      else dir = dirAttr(el.attrs.dirStart) ?? prevDir ?? 0;
      let L = (Number(el.attrs.length) || 0) * f;
      if (c && e) {
        // the length from the coordinates: the sweep from start to end in the curve's sense
        let sweep = sense * (Math.atan2(e[1] - c[1], e[0] - c[0]) - Math.atan2(s[1] - c[1], s[0] - c[0]));
        while (sweep < 0) sweep += 2 * Math.PI;
        if (!L || Math.abs(sweep * R - L) > TOL) L = sweep * R;
      }
      sg = { type: 'CIRCULARARC', start: s, dir, L, r0: sense * R, r1: sense * R };
    } else {
      const pi = pt(el, 'PI');
      const type = String(el.attrs.spiType || 'clothoid').toLowerCase();
      if (type !== 'clothoid') warn('spiral', { type: el.attrs.spiType, station });
      const dir = pi ? Math.atan2(pi[1] - s[1], pi[0] - s[0]) : dirAttr(el.attrs.dirStart) ?? prevDir ?? 0;
      let sense = el.attrs.rot === 'cw' ? -1 : el.attrs.rot === 'ccw' ? 1 : 0;
      if (!sense && pi && e) sense = Math.sign((pi[0] - s[0]) * (e[1] - pi[1]) - (pi[1] - s[1]) * (e[0] - pi[0])) || 1;
      sense ||= 1;
      const L = (Number(el.attrs.length) || 0) * f;
      const R0 = radius(el.attrs.radiusStart, f), R1 = radius(el.attrs.radiusEnd, f);
      sg = { type: R0 || R1 ? 'CLOTHOID' : 'LINE', start: s, dir, L, r0: sense * R0, r1: sense * R1 };
    }
    if (!(sg.L > 0)) { warn('element', { element: el.name, station }); continue; }
    sg.staStart = station;
    // joins: a gap or a kink against the previous segment, and the end against the file's End
    if (prevEnd && dist(s, prevEnd) > TOL) warn('gap', { station, gap: dist(s, prevEnd) });
    else if (prevDir !== null && Math.abs(normAng(sg.dir - prevDir)) * 10 > TOL) warn('kink', { station, angle: Math.abs(normAng(sg.dir - prevDir)) });
    const w = walk({ ...sg, k0: sg.r0 ? 1 / sg.r0 : 0, k1: sg.r1 ? 1 / sg.r1 : 0 });
    if (e && dist(w.end, e) > TOL) warn('end', { station: station + sg.L, gap: dist(w.end, e) });
    out.push(sg);
    prevEnd = e || w.end;
    prevDir = w.dir;
    along += sg.L;
  }
  return out;
}

/** Station equations: the distance along the alignment where the stationing jumps. */
/** km/h per unit of the file's velocityUnit (Metric: km/h by default, Imperial: mph). */
function velocityFactor(units) {
  const u = String(units?.attrs.velocityUnit || '').toLowerCase();
  if (/met(er|re).*sec/.test(u)) return 3.6;
  if (/(feet|foot).*sec/.test(u)) return 1.09728;
  if (/mile/.test(u) || (!u && units?.name === 'Imperial')) return 1.609344;
  return 1;
}

/**
 * Design speeds (<Speeds> with <DesignSpeed staStart speed>, LandXML 1.2; PostedSpeed when there is no
 * DesignSpeed) as [{s (along), v (km/h)}], each valid until the next one. Same shortcut as the profile:
 * stations taken as continuous from staStart.
 */
function readSpeeds(a, f, staStart, length, kmh) {
  const sp = kids(a, 'Speeds');
  let els = sp.flatMap((x) => kids(x, 'DesignSpeed'));
  if (!els.length) els = sp.flatMap((x) => kids(x, 'PostedSpeed'));
  return els.map((el) => ({ s: (Number(el.attrs.staStart ?? staStart / f) * f) - staStart, v: Number(el.attrs.speed) * kmh }))
    .filter((x) => Number.isFinite(x.s) && Number.isFinite(x.v) && x.v > 0 && x.s < length - 1e-9)
    .map((x) => ({ s: Math.max(0, x.s), v: x.v }))
    .sort((x, y) => x.s - y.s);
}

function readEquations(a, f, staStart) {
  const out = [];
  let regionAlong = 0, regionSta = staStart;
  for (const q of kids(a, 'StaEquation')) {
    const back = Number(q.attrs.staBack) * f, ahead = Number(q.attrs.staAhead) * f, internal = Number(q.attrs.staInternal) * f;
    if (!Number.isFinite(back) || !Number.isFinite(ahead)) continue;
    const along = Number.isFinite(internal) && q.attrs.staInternal !== undefined ? internal - staStart : regionAlong + (back - regionSta);
    out.push({ along, staBack: back, staAhead: ahead, desc: q.attrs.desc || '' });
    regionAlong = along; regionSta = ahead;
  }
  return out;
}

/**
 * The vertical profile (first <ProfAlign>) as IFC vertical segments: constant gradients between the
 * PVIs, parabolic (symmetric or unsymmetric) and circular rounding curves around them.
 * shortcut: profile stations are taken as continuous (internal) stations from staStart; with station
 * equations a profile given in the jumped stationing lands off by the jumps – map them when a real file needs it.
 */
function readProfile(a, f, staStart, warn) {
  const profiles = kids(kid(a, 'Profile'), 'ProfAlign');
  if (!profiles.length) return [];
  if (profiles.length > 1) warn('profiles', { n: profiles.length, used: profiles[0].attrs.name || '' });
  const nodes = [];
  for (const el of profiles[0].children) {
    const v = nums(el.text);
    if (v.length < 2 || !v.every(Number.isFinite)) continue;
    const n = { kind: el.name, s: v[0] * f - staStart, z: v[1] * f };
    if (el.name === 'ParaCurve') n.L = (Number(el.attrs.length) || 0) * f;
    else if (el.name === 'UnsymParaCurve') { n.Lin = (Number(el.attrs.lengthIn) || 0) * f; n.Lout = (Number(el.attrs.lengthOut) || 0) * f; }
    else if (el.name === 'CircCurve') { n.L = (Number(el.attrs.length) || 0) * f; n.R = radius(el.attrs.radius, f); }
    else if (el.name !== 'PVI') { warn('profileElement', { element: el.name }); continue; }
    nodes.push(n);
  }
  if (nodes.length < 2) return [];
  const out = [];
  let s = nodes[0].s, z = nodes[0].z;
  const grade = (i) => (nodes[i + 1].z - nodes[i].z) / (nodes[i + 1].s - nodes[i].s);
  const push = (type, L, g0, g1, R = 0) => {
    if (L > 1e-9) out.push({ type, s0: s, L, h0: z, g0, g1, R });
    z += type === 'CONSTANTGRADIENT' ? g0 * L : ((g0 + g1) / 2) * L;
    s += L;
  };
  for (let i = 1; i < nodes.length - 1; i++) {
    const n = nodes[i], gin = grade(i - 1), gout = grade(i);
    let before = 0, after = 0;
    if (n.kind === 'ParaCurve') before = after = n.L / 2;
    else if (n.kind === 'UnsymParaCurve') { before = n.Lin; after = n.Lout; }
    else if (n.kind === 'CircCurve') {
      const t0 = Math.atan(gin), t1 = Math.atan(gout), d = Math.abs(t1 - t0);
      const R = n.R || (d > 1e-12 ? n.L / d : 0);
      const T = R * Math.tan(d / 2);
      before = T * Math.cos(t0); after = T * Math.cos(t1);
    }
    if (n.s - before < s - TOL) warn('profileOverlap', { station: staStart + n.s });
    push('CONSTANTGRADIENT', n.s - before - s, gin, gin);
    z = n.z - gin * before; // on the tangent: exact at the tangent point
    if (!(before + after > 0) || Math.abs(gout - gin) < 1e-12) continue;
    const sign = gout > gin ? 1 : -1;
    if (n.kind === 'CircCurve') push('CIRCULARARC', before + after, gin, gout, sign * (n.R || (before + after) / Math.abs(gout - gin)));
    else if (n.kind === 'UnsymParaCurve') {
      const gm = (gin * before + gout * after) / (before + after);
      push('PARABOLICARC', before, gin, gm, sign * (before / Math.abs(gm - gin || 1e-12)));
      push('PARABOLICARC', after, gm, gout, sign * (after / Math.abs(gout - gm || 1e-12)));
    } else push('PARABOLICARC', before + after, gin, gout, sign * ((before + after) / Math.abs(gout - gin)));
  }
  const last = nodes[nodes.length - 1];
  push('CONSTANTGRADIENT', last.s - s, grade(nodes.length - 2), grade(nodes.length - 2));
  return out;
}

const CANT_LINEAR = ['', 'linear', 'clothoid'];

/**
 * Rail cant (<Cant> with <CantStation>, LandXML 1.2) as IFC cant segments: the heights of the left and
 * right rail above the profile, constant between equal stations and linear in between.
 * - appliedCant: mm (Metric) or inches (Imperial) per LandXML 1.2; metric values all at or below 1 are
 *   taken as metres, as some exporters write them.
 * - the raised rail: `curvature` cw lifts the left rail, ccw the right one; without it, the outer rail
 *   of the horizontal curve there. A negative appliedCant or adverse="true" lifts the other rail.
 * - rotationPoint: insideRail (default), outsideRail, center, leftRail, rightRail.
 * - transition types other than linear/clothoid are written as linear transitions (reported).
 * shortcut: stations taken as continuous from staStart like the profile; RailHeadDistance = gauge +
 * 65 mm (1.500 m for standard gauge) – read a rail head distance when a file carries one.
 */
function readCant(a, f, imperial, staStart, horizontal, length, warn) {
  const cants = kids(a, 'Cant');
  if (!cants.length) return null;
  if (cants.length > 1) warn('cants', { n: cants.length, used: cants[0].attrs.name || '' });
  const c = cants[0];
  const gauge = Number(c.attrs.gauge) * f || 1.435; // the default is in metres already
  const rot = String(c.attrs.rotationPoint || 'insideRail');
  if (!['insideRail', 'outsideRail', 'center', 'leftRail', 'rightRail'].includes(rot)) warn('cantRotation', { rotation: rot });
  const raw = kids(c, 'CantStation').map((el) => ({ el, sta: Number(el.attrs.station), d: Number(el.attrs.appliedCant) }))
    .filter((x) => Number.isFinite(x.sta) && Number.isFinite(x.d));
  if (!raw.length) return null;
  const unit = imperial ? 0.0254 : raw.some((x) => Math.abs(x.d) > 1) ? 0.001 : 1;
  // the turn of the horizontal alignment at a distance: + left, - right, 0 straight
  const turn = (s) => {
    let at = 0;
    for (const h of horizontal) {
      if (s >= at - 1e-9 && s <= at + h.L + 1e-9) {
        const k0 = h.r0 ? 1 / h.r0 : 0, k1 = h.r1 ? 1 / h.r1 : 0;
        const k = k0 + ((k1 - k0) * Math.min(1, Math.max(0, (s - at) / h.L)));
        if (k) return Math.sign(k);
      }
      at += h.L;
    }
    return 0;
  };
  const pts = raw.map(({ el, sta, d }) => {
    const along = sta * f - staStart;
    const D = Math.abs(d * unit);
    // outer (raised) rail: +1 right, -1 left
    let outer = el.attrs.curvature === 'cw' ? -1 : el.attrs.curvature === 'ccw' ? 1 : turn(along) || 1;
    if (d < 0 || el.attrs.adverse === 'true') outer = -outer;
    let up = D, down = 0; // outer and inner rail above the axis
    if (rot === 'outsideRail') { up = 0; down = -D; } else if (rot === 'center') { up = D / 2; down = -D / 2; } else if (rot === 'leftRail' || rot === 'rightRail') {
      const fixedOuter = (rot === 'rightRail') === (outer === 1);
      if (fixedOuter) { up = 0; down = -D; }
    }
    return { along, sta, cl: outer === 1 ? down : up, cr: outer === 1 ? up : down, type: String(el.attrs.transitionType || c.attrs.transitionType || '').toLowerCase() };
  }).sort((x, y) => x.along - y.along);
  const segs = [];
  const push = (type, s0, L, p, q) => { if (L > 1e-9) segs.push({ type, s0, L, cl0: p.cl, cl1: q.cl, cr0: p.cr, cr1: q.cr }); };
  if (pts[0].along > 1e-9) push('CONSTANTCANT', 0, Math.min(pts[0].along, length), pts[0], pts[0]);
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    const s0 = Math.max(0, p.along), s1 = Math.min(length, q.along);
    if (s1 <= s0) continue;
    const same = Math.abs(p.cl - q.cl) < 1e-9 && Math.abs(p.cr - q.cr) < 1e-9;
    const tt = q.type || p.type;
    if (!same && !CANT_LINEAR.includes(tt)) warn('cantTransition', { type: tt, station: staStart + s0 });
    push(same ? 'CONSTANTCANT' : 'LINEARTRANSITION', s0, s1 - s0, p, q);
  }
  const last = pts[pts.length - 1];
  if (last.along < length - 1e-9) push('CONSTANTCANT', Math.max(0, last.along), length - Math.max(0, last.along), last, last);
  return segs.length ? { railHead: gauge + 0.065, segs } : null;
}

/**
 * Moves alignments from map coordinates into IFC coordinates with a map -> IFC matrix (column-major
 * 4×4, as three.js Matrix4.elements): points through the matrix, directions turned by its rotation,
 * lengths and radii scaled by its scale, heights moved by its height offset.
 */
export function transformAlignments(alignments, m) {
  if (!m) return alignments;
  const k = Math.hypot(m[0], m[1]) || 1, rot = Math.atan2(m[1], m[0]), kz = m[10] || 1;
  const xy = ([e, n]) => [m[0] * e + m[4] * n + m[12], m[1] * e + m[5] * n + m[13]];
  return alignments.map((a) => ({
    ...a,
    length: a.length * k,
    horizontal: a.horizontal.map((h) => ({ ...h, start: xy(h.start), dir: h.dir + rot, L: h.L * k, r0: h.r0 * k, r1: h.r1 * k })),
    vertical: a.vertical.map((v) => ({ ...v, s0: v.s0 * k, L: v.L * k, h0: v.h0 * kz + m[14], g0: (v.g0 * kz) / k, g1: (v.g1 * kz) / k, R: v.R * k })),
    equations: a.equations.map((q) => ({ ...q, along: q.along * k })),
    cant: a.cant && { ...a.cant, segs: a.cant.segs.map((c) => ({ ...c, s0: c.s0 * k, L: c.L * k })) },
    speeds: (a.speeds || []).map((x) => ({ ...x, s: x.s * k })),
  }));
}
