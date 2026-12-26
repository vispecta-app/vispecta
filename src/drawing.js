// 2D drawings from section planes: the cut through all visible elements is computed from the
// triangles, stitched into outlines and written as SVG, PDF or DXF.
import * as THREE from 'three';
import { stationAt, stationMarks } from './alignment-math.js';
import { dimMarks } from './dims.js';
import { escXml } from './format.js';
import { bucketBox } from './ifc-geometry.js';
import { logoSize, reportLogo } from './logo.js';
import { topAlong } from './profilebands.js';
import { envelope } from './silhouette.js';
import { projectEdges } from './hiddenline.js';
import { LINETYPES, ruleIndex, simplifyLine } from './dxflayers.js';
import { aciColor } from './cadflatten.js';
import { STRATUM, boreholeOf, soilKind } from './geotech.js';

/** Drawing axes for a section plane: we look from the cut-away side towards the kept side. */
export function planeAxes(entry) {
  const n = entry.plane.normal.clone().normalize(); // points to the kept side = viewing direction
  const horizontal = Math.abs(n.y) > 0.9;
  let up = horizontal ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0); // three: -Z = IFC +Y, Y = IFC Z
  up = up.sub(n.clone().multiplyScalar(n.dot(up))).normalize();
  const right = new THREE.Vector3().crossVectors(n, up).normalize();
  // station planes: x in the drawing is the offset from the alignment (right positive, looking ahead)
  const origin = entry.anchor ? entry.plane.projectPoint(entry.anchor, new THREE.Vector3()) : entry.plane.coplanarPoint(new THREE.Vector3());
  return { n, up, right, horizontal, origin };
}

/**
 * Cuts all visible elements with the plane. Returns {layers: Map(class -> {segments, loops, open}), bounds}.
 * Coordinates are 2D in metres: plan sections use real IFC X/Y, vertical sections use
 * (distance along the section, IFC Z).
 */
const box = new THREE.Box3();
const boxCache = new WeakMap(); // bucket -> {version, boxes}

/** Local boxes of a bucket's elements, [minX, minY, minZ, maxX, maxY, maxZ] each; again when its positions change. */
function itemBoxes(b) {
  const version = b.geometry.getAttribute('position')?.version ?? 0;
  const c = boxCache.get(b);
  if (c?.version === version) return c.boxes;
  const P = b.positions, I = b.index, boxes = new Float32Array(b.items.length * 6);
  b.items.forEach((it, n) => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = it.start; k < it.start + it.count; k++) {
      const v = I[k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    boxes.set([x0, y0, z0, x1, y1, z1], n * 6);
  });
  boxCache.set(b, { version, boxes });
  return boxes;
}

/**
 * The 2D cut of a section plane. annot: the break point annotation (#48); dims: the dimensions and labels
 * added by hand (#336), {items(entry) -> [item], fmt: annotation options for the number formats,
 * text(model, id, tpl) -> label text}. proj: the edges seen behind the cut (#335), {depth (m), hidden (dashed too)}.
 */
export function computeSection(viewer, entry, { marks = [], annot = null, dims = null, proj = null } = {}) {
  const ax = planeAxes(entry);
  const plane = entry.plane.clone();
  plane.constant += 1e-7; // avoid vertices exactly on the plane
  // in plans, cross sections at stations are shown as section marks, they do not clip the plan
  // (a plane with its 3D cut turned off, #39, doesn't cut the others either)
  const others = [...viewer.cuttingPlanes().filter((p) => p !== entry && !(ax.horizontal && p.station)).map((p) => p.plane), ...(viewer.areaPlanes || [])]; // and the work area (#324)
  const to2d = (p) => {
    if (ax.horizontal) { const q = viewer.toIfc(p); return [q.x, q.y]; }
    const q = viewer.toIfc(p);
    const d = p.clone().sub(ax.origin);
    return [d.dot(ax.right), q.z];
  };
  const layers = new Map();
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const grow = (p) => {
    if (p[0] < bounds.minX) bounds.minX = p[0]; if (p[0] > bounds.maxX) bounds.maxX = p[0];
    if (p[1] < bounds.minY) bounds.minY = p[1]; if (p[1] > bounds.maxY) bounds.maxY = p[1];
  };
  // cross sections at a station can be limited to a width left/right of the alignment (#66)
  const lim = sectionLimit(viewer, entry);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const pts = [va, vb, vc];
  // the view behind the cut (#335): elements up to `depth` behind the plane give their edges
  const depth = proj?.depth > 0 ? proj.depth : 0;
  const n0 = plane.normal, ctr = new THREE.Vector3(), ext = new THREE.Vector3();
  const reaches = (bx) => {
    if (plane.intersectsBox(bx)) return true;
    if (!depth) return false;
    const c = plane.distanceToPoint(bx.getCenter(ctr)), r = bx.getSize(ext).multiplyScalar(0.5).dot({ x: Math.abs(n0.x), y: Math.abs(n0.y), z: Math.abs(n0.z) });
    return c + r >= 0 && c - r <= depth;
  };
  const projTri = [], projOwn = [], projEls = [], caps = new Map();
  for (const m of viewer.models) {
    if (!m.visible) continue;
    m.group.updateMatrixWorld(true);
    const mw = m.group.matrixWorld;
    const modelCol = m.overrideColor ? `#${m.overrideColor.getHexString()}` : null;
    for (const b of m.buckets) {
      const P = b.positions, I = b.index;
      // only buckets and elements whose box the plane crosses (#226: a series has up to 500 sections)
      if (!reaches(box.copy(bucketBox(b)).applyMatrix4(mw))) continue;
      const boxes = itemBoxes(b);
      const origCol = `#${b.color.getHexString()}`;
      for (let n = 0; n < b.items.length; n++) {
        const it = b.items[n];
        if (m.hidden.has(it.id) || (m.elementOpacity.get(it.id) ?? 1) < 0.1) continue;
        box.min.fromArray(boxes, n * 6); box.max.fromArray(boxes, n * 6 + 3);
        box.applyMatrix4(mw);
        if (!reaches(box)) continue;
        const cls = m.typeName(it.id) || 'IfcElement';
        // colours of the element: as in the IFC file, and as currently shown in the viewer
        const own = m.elementColor.get(it.id);
        const col = { original: origCol, shown: own !== undefined ? `#${own.toString(16).padStart(6, '0')}` : modelCol || origCol };
        const ref = { m, id: it.id }; // the element of each line, for labels pinned to it (#336)
        // its triangles behind the plane, projected (terrain left out: thousands of edges, little to see)
        const pi = depth && !m.terrain ? projEls.length : -1;
        if (pi >= 0) {
          for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
            for (let j = 0; j < 3; j++) { const vi = I[k + j] * 3; pts[j].set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(mw); }
            const d0 = plane.distanceToPoint(va), d1 = plane.distanceToPoint(vb), d2 = plane.distanceToPoint(vc);
            if ((d0 < 0 && d1 < 0 && d2 < 0) || (d0 > depth && d1 > depth && d2 > depth)) continue;
            // shortcut: a triangle only partly beyond another active plane is kept whole; clip it if that shows
            if (others.some((o) => o.distanceToPoint(va) < 0 && o.distanceToPoint(vb) < 0 && o.distanceToPoint(vc) < 0)) continue;
            for (const [p, d] of [[va, d0], [vb, d1], [vc, d2]]) projTri.push(...to2d(p), d);
            projOwn.push(pi);
          }
          projEls.push({ cls, col, ref, cut: false });
        }
        if (!plane.intersectsBox(box)) continue;
        let segs = null;
        for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
          for (let j = 0; j < 3; j++) { const vi = I[k + j] * 3; pts[j].set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(mw); }
          const d0 = plane.distanceToPoint(va), d1 = plane.distanceToPoint(vb), d2 = plane.distanceToPoint(vc);
          if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 < 0 && d1 < 0 && d2 < 0)) continue;
          const cut = [];
          const ds = [d0, d1, d2];
          for (let j = 0; j < 3; j++) {
            const j2 = (j + 1) % 3;
            const da = ds[j], db = ds[j2];
            if ((da > 0) !== (db > 0)) {
              const tt = da / (da - db);
              cut.push(pts[j].clone().lerp(pts[j2], tt));
            }
          }
          if (cut.length !== 2) continue;
          // other active planes clip the drawing too
          if (others.some((o) => o.distanceToPoint(cut[0]) < 0 && o.distanceToPoint(cut[1]) < 0)) continue;
          const a = to2d(cut[0]), c = to2d(cut[1]);
          if (Math.hypot(a[0] - c[0], a[1] - c[1]) < 1e-6) continue;
          (segs ||= []).push([a, c]);
        }
        if (segs) {
          let { loops, open } = stitch(segs);
          if (lim) {
            // cut cleanly at the limits: faces stay closed (the limit becomes their edge)
            loops = loops.map((l) => clipPolygonX(l, lim.lo, lim.hi)).filter((l) => l.length >= 3);
            open = open.flatMap((l) => clipPolylineX(l, lim.lo, lim.hi));
            if (!loops.length && !open.length) continue;
          }
          for (const l of loops) for (const p of l) grow(p);
          for (const l of open) for (const p of l) grow(p);
          if (!layers.has(cls)) layers.set(cls, { elements: 0 });
          const L = layers.get(cls);
          L.elements++;
          if (pi >= 0) { projEls[pi].cut = true; if (loops.length) caps.set(pi, loops); }
          (L.loops ||= []).push(...loops);
          (L.loopCols ||= []).push(...loops.map(() => col));
          (L.open ||= []).push(...open);
          (L.openCols ||= []).push(...open.map(() => col));
          (L.loopRefs ||= []).push(...loops.map(() => ref));
          (L.openRefs ||= []).push(...open.map(() => ref));
        }
      }
    }
  }
  if (projOwn.length) addProjected(layers, projectEdges(new Float64Array(projTri), Int32Array.from(projOwn), { depth, caps }), projEls, !!proj.hidden, lim, grow);
  // a band under the section goes under the lowest line: soil layers reaching far deeper than the rest
  // stop a little below it, so the band stays close to what it annotates
  if (annot && annot.mode !== 'point' && annot.band !== 'over' && !ax.horizontal) cutStrata(layers, bounds);
  // point clouds (#27): the points within ±slab of the plane, as dots (colour as shown, grouped)
  const cloud = cloudSlab(viewer, entry, others, to2d, bounds, lim);
  const annPts = annotationCrossings(viewer, plane, others, to2d, bounds, lim);
  // cross section at a station: the alignment axis (offset 0) is part of the drawing
  // marks may depend on the extent of the cut (e.g. the part of an alignment inside the plan)
  if (typeof marks === 'function') marks = Number.isFinite(bounds.minX) ? marks({ ...bounds }) : [];
  const out = [...marks, ...stratumLabels(layers.get(STRATUM), 0.01 * Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY))];
  if (entry.station && Number.isFinite(bounds.minX)) {
    bounds.minX = Math.min(bounds.minX, 0); bounds.maxX = Math.max(bounds.maxX, 0);
    const pad = 0.06 * (bounds.maxY - bounds.minY || 1);
    out.push({ line: [[0, bounds.minY - pad], [0, bounds.maxY + pad]], color: AXIS_COLOR, dash: 'dashdot', layer: 'ALIGNMENT_AXIS' });
    const crossing = viewer.sectionAxes?.(entry) || [];
    // with more axes in the section, the own one says which alignment it is
    // the own axis says which alignment (track) it is
    const own = entry.station.al?.name ? `${entry.station.al.name} · ${entry.stationLabel || ''}` : entry.stationLabel || '';
    out.push({ text: own, at: [0, bounds.maxY + pad], dx: 1.2, dy: -1, size: 3, color: AXIS_COLOR, layer: 'ALIGNMENT_AXIS' });
    // the axes of the other alignments the section crosses (e.g. the other track), with their name and station
    for (const [i, a] of crossing.entries()) {
      const [x] = to2d(a.p);
      if (lim && (x < lim.lo || x > lim.hi)) continue;
      if (x < bounds.minX - 5 || x > bounds.maxX + 5) continue; // only where the cut is
      bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
      out.push({ line: [[x, bounds.minY - pad], [x, bounds.maxY + pad]], color: AXIS_COLOR, dash: 'dashdot', layer: 'ALIGNMENT_AXIS' });
      // a step higher for each further axis, so names of near axes don't overlap at small scales
      out.push({ text: a.label, at: [x, bounds.maxY + pad], dx: 1.2, dy: -1 - 3.6 * (i + 1), size: 2.6, color: AXIS_COLOR, layer: 'ALIGNMENT_AXIS' });
    }
  }
  // offset lines (#26): vertical lines at the offsets of the corridor, labelled at the top
  if (entry.station && Number.isFinite(bounds.minX)) {
    const offs = viewer.corridor?.sectionOffsets(entry) || [];
    const pad = 0.06 * (bounds.maxY - bounds.minY || 1);
    for (const o of offs) {
      if (lim && (o < lim.lo || o > lim.hi)) continue;
      bounds.minX = Math.min(bounds.minX, o); bounds.maxX = Math.max(bounds.maxX, o);
      out.push({ line: [[o, bounds.minY - pad], [o, bounds.maxY + pad]], color: OFFSET_LINE_COLOR, dash: 'dash', layer: 'OFFSET_LINES' });
      out.push({ text: `${o > 0 ? '+' : ''}${o.toFixed(2)}`, at: [o, bounds.minY - pad], dx: 0, dy: 3, size: 2.5, anchor: 'middle', color: OFFSET_LINE_COLOR, layer: 'OFFSET_LINES' });
    }
  }
  // marks in plans (e.g. section marks) widen the drawing
  if (ax.horizontal && Number.isFinite(bounds.minX)) {
    for (const mk of marks) for (const p of mk.line || (mk.arrow ? [mk.arrow] : [mk.at])) {
      bounds.minX = Math.min(bounds.minX, p[0]); bounds.maxX = Math.max(bounds.maxX, p[0]);
      bounds.minY = Math.min(bounds.minY, p[1]); bounds.maxY = Math.max(bounds.maxY, p[1]);
    }
  }
  const section = { layers, bounds, axes: ax, marks: out, cloud, limit: lim };
  // zero of the offsets (#49): the alignment axis (other sections: the left edge), the left edge,
  // or the axis shifted by a chosen offset (e.g. the track centre); zero of the heights: absolute,
  // the alignment's height at the station, or a chosen level. Plans: map coordinates.
  const A0 = annot || dims?.fmt || {};
  const ref = A0.offsetRef || 'axis';
  const axis0 = entry.station ? 0 : bounds.minX;
  const originX = ax.horizontal ? 0 : ref === 'left' ? bounds.minX : ref === 'custom' ? axis0 + (+A0.offsetZero || 0) : axis0;
  const zeroHeight = ax.horizontal ? 0 : A0.heightZeroFor?.(entry) || 0;
  const items = dims && Number.isFinite(bounds.minX) ? resolveDims(section, dims.items(entry), dims.text) : [];
  if (items.length) {
    for (const it of items) for (const p of it.pts) grow(p);
    const F = annotFormat({ ...A0, originX, zeroHeight });
    section.dims = { items, F, dec: A0.dec || '.', zero: [originX, zeroHeight], ts: A0.textScale || 1 };
    section.marksFor = (lay) => dimMarks(items, { ...section.dims, k: lay ? lay.scale / 1000 : 0.1 });
  }
  if (annot && !ax.horizontal && Number.isFinite(bounds.minX)) {
    let runs = outlinePoints(layers, { outline: annot.outline, classes: annot.classes, angle: annot.angle ?? 10 });
    if (annPts.length && (!annot.classes || annot.classes.has('IfcAnnotation'))) runs = [...runs, annPts];
    section.annot = { ...annot, runs: applyPointEdits(runs, annot.editsFor?.(entry)), originX, zeroHeight, station: !!entry.station };
    const f = annotFormat(section.annot);
    const nRows = (f.rows.offset ? 1 : 0) + (f.rows.height ? 1 : 0) + (f.rows.dist ? 1 : 0);
    // room on paper for the band and the dimension chain (#50)
    const ts = annot.textScale || 1, dims = annot.dims && annot.dims !== 'off' ? 10 * ts : 0;
    const band = annot.mode !== 'point' && nRows ? (nRows * 14 + 6) * ts : 0;
    const pts = annot.mode !== 'band' ? 30 * ts : 0;
    section.padTopMm = (annot.band === 'over' ? band + dims : dims) + pts;
    section.padBottomMm = annot.band === 'over' ? 0 : band;
    section.marksFor = (lay) => [...annotationMarks(section, lay), ...(section.dims ? dimMarks(section.dims.items, { ...section.dims, k: lay ? lay.scale / 1000 : 0.1 }) : [])];
  }
  return section;
}

/**
 * Where the IfcAnnotation curves (e.g. breaklines) cross the plane, as a run of points to annotate,
 * in order along x. web-ifc makes no meshes of curves, so they have no cut of their own. Only
 * crossings within the cut's width (and its limit) count: a long breakline can cross the plane far away.
 */
function annotationCrossings(viewer, plane, others, to2d, bounds, lim) {
  if (!Number.isFinite(bounds.minX)) return [];
  const out = [], a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const m of viewer.models) {
    const L = m.annotationLines;
    if (!m.visible || !L) continue;
    const mw = m.group.matrixWorld;
    for (let k = 0; k + 5 < L.length; k += 6) {
      a.set(L[k], L[k + 1], L[k + 2]).applyMatrix4(mw);
      b.set(L[k + 3], L[k + 4], L[k + 5]).applyMatrix4(mw);
      const d0 = plane.distanceToPoint(a), d1 = plane.distanceToPoint(b);
      if ((d0 > 0) === (d1 > 0)) continue;
      const p = a.lerp(b, d0 / (d0 - d1));
      if (others.some((o) => o.distanceToPoint(p) < 0)) continue;
      const [x, y] = to2d(p);
      if (x < bounds.minX - 0.5 || x > bounds.maxX + 0.5 || (lim && (x < lim.lo || x > lim.hi))) continue;
      out.push({ x, y, sig: 190 });
    }
  }
  return out.sort((p, q) => p.x - q.x);
}

/**
 * The projected edges (#335) into the layers, joined into lines per element: L.vis / L.hid with their
 * colours and elements (visCols, visRefs …), like the cut's loops and open lines.
 */
function addProjected(layers, res, els, hidden, lim, grow) {
  for (const [pi, r] of res) {
    const el = els[pi];
    for (const kind of hidden ? ['vis', 'hid'] : ['vis']) {
      let segs = r[kind];
      if (lim) segs = segs.flatMap((sg) => clipPolylineX(sg, lim.lo, lim.hi)).filter((sg) => sg.length === 2);
      if (!segs.length) continue;
      const { loops, open } = stitch(segs);
      const lines = [...loops.map((l) => [...l, l[0]]), ...open];
      if (!layers.has(el.cls)) layers.set(el.cls, { elements: 0, loops: [], open: [] });
      const L = layers.get(el.cls);
      if (!el.cut && !el.counted) { L.elements++; el.counted = true; }
      for (const l of lines) for (const p of l) grow(p);
      (L[kind] ||= []).push(...lines);
      (L[`${kind}Cols`] ||= []).push(...lines.map(() => el.col));
      (L[`${kind}Refs`] ||= []).push(...lines.map(() => el.ref));
    }
  }
}

const STRATA_BELOW = 2; // m of soil drawn below the lowest other line when the band is under the section

/** Soil layers clipped to STRATA_BELOW under the lowest line of the other classes; bounds follow. */
export function cutStrata(layers, bounds) {
  const S = layers.get(STRATUM);
  if (!S) return;
  let floor = Infinity;
  for (const [cls, L] of layers) {
    if (cls === STRATUM) continue;
    for (const k of ['loops', 'open', 'vis', 'hid']) for (const l of L[k] || []) for (const p of l) if (p[1] < floor) floor = p[1];
  }
  const y0 = floor - STRATA_BELOW;
  if (!Number.isFinite(y0) || bounds.minY >= y0) return;
  // clip in y with the x clippers, on swapped coordinates
  const sw = (l) => l.map((p) => [p[1], p[0]]);
  for (const [k, base, closed] of [['loops', 'loop', true], ['open', 'open'], ['vis', 'vis'], ['hid', 'hid']]) {
    if (!S[k]) continue;
    const lines = [], cols = [], refs = [];
    S[k].forEach((l, j) => {
      const parts = closed ? [sw(clipPolygonX(sw(l), y0, Infinity))].filter((q) => q.length >= 3) : clipPolylineX(sw(l), y0, Infinity).map(sw);
      for (const q of parts) { lines.push(q); cols.push(S[`${base}Cols`]?.[j]); refs.push(S[`${base}Refs`]?.[j]); }
    });
    S[k] = lines;
    if (S[`${base}Cols`]) S[`${base}Cols`] = cols;
    if (S[`${base}Refs`]) S[`${base}Refs`] = refs;
  }
  bounds.minY = y0;
}

const guids = new WeakMap(); // model -> Map(id -> GlobalId)
function guidOf(m, id) {
  let g = guids.get(m);
  if (!g) guids.set(m, (g = new Map()));
  if (!g.has(id)) g.set(id, m.api.GetLine(m.modelID, id, false)?.GlobalId?.value || '');
  return g.get(id);
}

/**
 * The items as drawn in this section (#336): a label goes to its element by GlobalId (so it follows a
 * newer version of the model, and shows in every section of a series that cuts the element), pinned to the
 * element's cut line nearest its point, the text kept at the same distance. Labels of elements not cut are left out.
 */
function resolveDims(section, items, textOf) {
  const lines = new Map(); // guid -> [{pts, ref}]
  if (items.some((it) => it.kind === 'label')) {
    for (const L of section.layers.values()) {
      const add = (list, refs, closed) => (list || []).forEach((l, i) => {
        const ref = refs?.[i];
        const g = ref && guidOf(ref.m, ref.id);
        if (!g) return;
        if (!lines.has(g)) lines.set(g, []);
        lines.get(g).push({ pts: closed ? [...l, l[0]] : l, ref });
      });
      add(L.loops, L.loopRefs, true);
      add(L.open, L.openRefs, false);
    }
  }
  const out = [];
  for (const it of items) {
    if (it.kind !== 'label') { out.push(it); continue; }
    const own = lines.get(it.guid);
    if (!own) continue;
    const [P, T] = it.pts;
    let best = null;
    for (const { pts, ref } of own) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const q = nearestOnSegment(P, pts[i], pts[i + 1]), d = Math.hypot(q[0] - P[0], q[1] - P[1]);
        if (!best || d < best.d) best = { q, d, ref };
      }
    }
    if (!best) continue;
    const pin = best.q;
    out.push({ ...it, src: it, pts: [pin, [pin[0] + T[0] - P[0], pin[1] + T[1] - P[1]]], text: textOf?.(best.ref.m, best.ref.id, it.tpl) || it.text || '' });
  }
  return out;
}

/** The point of segment a–b nearest to p. */
export function nearestOnSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

/**
 * Points of the visible point clouds within ±viewer.cloudSlab (m) of a plane (#27), in drawing
 * coordinates. Returns [{hex, xy: [x0, y0, x1, y1 …]}] grouped by colour (16 tones per channel),
 * or null. Widens `bounds`.
 */
export function cloudSlab(viewer, entry, others, to2d, bounds, lim = null) {
  if (!viewer.clouds?.length) return null;
  const half = viewer.cloudSlab ?? 0.1;
  const groups = new Map();
  const v = new THREE.Vector3();
  for (const c of viewer.clouds) {
    if (!c.visible) continue;
    const col = c.colorAttr.array;
    for (const i of c.slab(entry.plane, half, others)) {
      c.worldPoint(i, v);
      const [x, y] = to2d(v);
      if (lim && (x < lim.lo || x > lim.hi)) continue;
      const q = (k) => Math.min(255, Math.round(col[i * 3 + k] / 17) * 17);
      const hex = `#${((1 << 24) | (q(0) << 16) | (q(1) << 8) | q(2)).toString(16).slice(1)}`;
      let g = groups.get(hex);
      if (!g) groups.set(hex, (g = []));
      g.push(x, y);
      if (x < bounds.minX) bounds.minX = x; if (x > bounds.maxX) bounds.maxX = x;
      if (y < bounds.minY) bounds.minY = y; if (y > bounds.maxY) bounds.maxY = y;
    }
  }
  if (!groups.size) return null;
  return [...groups].map(([hex, xy]) => ({ hex, xy }));
}

// ------------------------------------------------- break points of the top outline
/**
 * The upper outline of the cut (seen from above: the highest line at every x) of the chosen
 * classes, simplified to its real break points. Returns runs (separate where there is no
 * geometry): [[{x, y, sig}]], sig = change of direction in degrees (180 at the ends).
 */
export function breakPoints(layers, { classes = null, angle = 10, facet = 0.25, facetAngle = 35 } = {}) {
  const segs = [];
  for (const [cls, L] of layers) {
    if (classes && !classes.has(cls)) continue;
    const add = (a, b) => { if (Math.abs(a[0] - b[0]) > 1e-9 || Math.abs(a[1] - b[1]) > 1e-9) segs.push(a[0] <= b[0] ? [a, b] : [b, a]); };
    for (const l of L.loops || []) for (let i = 0; i < l.length; i++) add(l[i], l[(i + 1) % l.length]);
    for (const l of L.open || []) for (let i = 1; i < l.length; i++) add(l[i - 1], l[i]);
  }
  if (!segs.length) return [];
  let x0 = Infinity, x1 = -Infinity;
  for (const [a, b] of segs) { x0 = Math.min(x0, a[0]); x1 = Math.max(x1, b[0]); }
  const span = Math.max(x1 - x0, 1e-6), eps = span * 1e-7;
  // bins along x for a fast lookup of the segments over an x
  const NB = Math.min(4096, Math.max(16, Math.round(segs.length / 4)));
  const bins = Array.from({ length: NB }, () => []);
  const bin = (x) => Math.min(NB - 1, Math.max(0, Math.floor(((x - x0) / span) * NB)));
  segs.forEach((sg, i) => { for (let k = bin(sg[0][0]); k <= bin(sg[1][0]); k++) bins[k].push(i); });
  const yAt = (sg, x) => {
    const [a, b] = sg, dx = b[0] - a[0];
    if (dx < eps) return Math.max(a[1], b[1]);
    return a[1] + ((b[1] - a[1]) * (x - a[0])) / dx;
  };
  /** Highest y at x (null where no segment covers x). */
  const top = (x) => {
    let best = null;
    for (const i of bins[bin(x)]) { const sg = segs[i]; if (x < sg[0][0] - eps || x > sg[1][0] + eps) continue; const y = yAt(sg, x); if (best === null || y > best) best = y; }
    return best;
  };
  // the outline changes only at segment ends and where two segments cross
  const xs = [...new Set(segs.flatMap(([a, b]) => [a[0], b[0]]))].sort((p, q) => p - q);
  const ux = [];
  for (const x of xs) if (!ux.length || x - ux[ux.length - 1] > eps * 10) ux.push(x);
  const runs = [];
  let run = null;
  const push = (x, y) => { const l = run[run.length - 1]; if (!l || Math.abs(l.x - x) > eps || Math.abs(l.y - y) > 1e-6) run.push({ x, y }); };
  const d = span * 1e-6;
  for (let i = 0; i < ux.length; i++) {
    const x = ux[i];
    const yl = top(x - d), yr = top(x + d), yc = top(x);
    if (yc === null) { run = null; continue; }
    if (!run) { run = []; runs.push(run); }
    // a step (vertical face): both heights at this x, in the order of walking left to right
    if (yl !== null && yr !== null) { push(x, yl); if (Math.abs(yl - yr) > 1e-4) push(x, yr); }
    else if (yr !== null) push(x, yr); // the outline starts here
    else if (yl !== null) push(x, yl); // … and ends here
    else push(x, yc);
    if (i + 1 >= ux.length) break;
    const xn = ux[i + 1], xm = (x + xn) / 2;
    if (top(xm) === null) { run = null; continue; }
    // crossings inside (x, xn): upper envelope of the straight segments covering the interval
    const lines = [];
    for (const j of bins[bin(xm)]) {
      const sg = segs[j];
      if (sg[0][0] > x + eps || sg[1][0] < xn - eps || sg[1][0] - sg[0][0] < eps) continue;
      const m = (sg[1][1] - sg[0][1]) / (sg[1][0] - sg[0][0]);
      lines.push({ m, c: sg[0][1] - m * sg[0][0] });
    }
    if (lines.length < 2) continue;
    const at = (l, xx) => l.m * xx + l.c;
    let cur = lines.reduce((p, q) => (at(q, x + d) > at(p, x + d) + 1e-9 || (Math.abs(at(q, x + d) - at(p, x + d)) <= 1e-9 && q.m > p.m) ? q : p));
    let xc = x;
    for (let guard = 0; guard < lines.length; guard++) {
      let next = null, nx = xn;
      for (const l of lines) {
        if (l.m <= cur.m + 1e-12) continue;
        const xi = (cur.c - l.c) / (l.m - cur.m);
        if (xi > xc + eps && xi < nx - eps) { nx = xi; next = l; }
      }
      if (!next) break;
      // only a crossing on the outline itself counts: a short segment that doesn't span the whole
      // interval (e.g. a sub-ballast slope) can lie above both lines (#50)
      const yt = top(nx);
      if (yt === null || Math.abs(yt - at(cur, nx)) > 1e-6) break;
      push(nx, at(cur, nx));
      cur = next; xc = nx;
    }
  }
  // keep only real break points (direction changes more than `angle` degrees)
  const out = [];
  for (const r of runs) {
    if (r.length < 2) continue;
    const kept = [{ ...r[0], sig: 180 }];
    for (let i = 1; i < r.length - 1; i++) {
      const p = kept[kept.length - 1], q = r[i], n = r[i + 1];
      const a1 = Math.atan2(q.y - p.y, q.x - p.x), a2 = Math.atan2(n.y - q.y, n.x - q.x);
      let da = Math.abs(((a2 - a1) * 180) / Math.PI) % 360;
      if (da > 180) da = 360 - da;
      // facets of round shapes (pipes, rails, rounded edges): short pieces with a moderate bend
      const short = Math.min(Math.hypot(q.x - p.x, q.y - p.y), Math.hypot(n.x - q.x, n.y - q.y)) < facet;
      if (da >= angle && !(short && da < facetAngle)) kept.push({ ...q, sig: da });
    }
    kept.push({ ...r[r.length - 1], sig: 180 });
    // peaks: the top of a narrow bump (top of rail, a crest) is a point even when the shape is
    // round and all its facets were left out above – the highest point that stands at least
    // 3 cm above the outline 12 cm to either side
    const cand = [];
    for (let i = 1; i < r.length - 1; i++) {
      const q = r[i];
      const yl = top(q.x - 0.12), yr = top(q.x + 0.12);
      if (yl !== null && yr !== null && q.y - Math.max(yl, yr) > 0.03) cand.push(q);
    }
    cand.sort((a, b) => b.y - a.y);
    const peaks = [];
    for (const q of cand) if (!peaks.some((p) => Math.abs(p.x - q.x) < 0.12)) peaks.push(q);
    for (const q of peaks) {
      if (kept.some((p) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3)) continue;
      const at = kept.findIndex((p) => p.x > q.x); // in order along x, steps keep their order
      kept.splice(at < 0 ? kept.length - 1 : at, 0, { ...q, sig: 200, peak: true }); // before corners when points are thinned
    }
    out.push(kept);
  }
  return out;
}

/**
 * The points to annotate (#48): the break points of the top outline (default), of the bottom
 * outline, or of all outlines of the chosen classes. Returns runs like breakPoints.
 */
export function outlinePoints(layers, { outline = 'top', classes = null, angle = 10 } = {}) {
  if (outline === 'bottom') {
    // the bottom outline is the top outline of the mirrored cut
    const flip = new Map();
    const f = (l) => l.map((p) => [p[0], -p[1]]);
    for (const [cls, L] of layers) flip.set(cls, { loops: (L.loops || []).map(f), open: (L.open || []).map(f) });
    return breakPoints(flip, { classes, angle }).map((r) => r.map((p) => ({ ...p, y: -p.y })));
  }
  if (outline === 'all') {
    // every outline on its own, simplified to the corners that bend at least `angle`
    const runs = [];
    const simplify = (l, closed) => {
      const n = l.length, out = [];
      for (let i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1)) { out.push({ x: l[i][0], y: l[i][1], sig: 180 }); continue; }
        const p = l[(i - 1 + n) % n], q = l[i], r = l[(i + 1) % n];
        const a1 = Math.atan2(q[1] - p[1], q[0] - p[0]), a2 = Math.atan2(r[1] - q[1], r[0] - q[0]);
        let da = Math.abs(((a2 - a1) * 180) / Math.PI) % 360;
        if (da > 180) da = 360 - da;
        if (da >= angle) out.push({ x: q[0], y: q[1], sig: da });
      }
      return out;
    };
    for (const [cls, L] of layers) {
      if (classes && !classes.has(cls)) continue;
      for (const l of L.loops || []) { const r = simplify(l, true); if (r.length) runs.push(r); }
      for (const l of L.open || []) { const r = simplify(l, false); if (r.length) runs.push(r); }
    }
    return runs;
  }
  return breakPoints(layers, { classes, angle });
}

/**
 * Applies the points removed and added by hand in the section window (#48): removed points (within
 * 2 cm) are left out, added points are kept always (sig 999, flagged `added`).
 */
export function applyPointEdits(runs, edits) {
  if (!edits || (!edits.removed?.length && !edits.added?.length)) return runs;
  const gone = (p) => edits.removed.some(([x, y]) => Math.abs(x - p.x) < 0.02 && Math.abs(y - p.y) < 0.02);
  const out = runs.map((r) => r.filter((p) => !gone(p))).filter((r) => r.length);
  for (const [x, y] of edits.added || []) out.push([{ x, y, sig: 999, added: true }]);
  return out;
}

/**
 * How the annotation writes its values (#49). A.fmt (all optional):
 *   rows: {offset, height, dist} – which values are written (offset and height by default)
 *   off / height / dist: {dec, unit: 'm' | 'mm', prefix, suffix, plus} – number format per value
 *   slope: {fmt: 'auto' | '%' | '‰' | '1:n', min} – min: no slope below this, in the unit of fmt
 * A.dec is the decimal sign, A.originX the zero of the offsets, A.zeroHeight the zero of the heights.
 */
export function annotFormat(A) {
  const f = A.fmt || {};
  const sep = A.dec || '.';
  const num = (v, o = {}) => {
    const mm = o.unit === 'mm';
    const d = Number.isFinite(o.dec) ? o.dec : mm ? 0 : 3;
    let n = v * (mm ? 1000 : 1);
    if (Math.abs(n) < 0.5 * 10 ** -d) n = 0;
    const sign = n < 0 ? '-' : o.plus && n > 0 ? '+' : '';
    return `${o.prefix || ''}${sign}${Math.abs(n).toFixed(d).replace('.', sep)}${o.suffix || ''}`;
  };
  const sl = f.slope || {};
  return {
    rows: { offset: f.rows?.offset !== false, height: f.rows?.height !== false, dist: !!f.rows?.dist },
    off: (x) => num(x - (A.originX || 0), f.off),
    height: (y) => num(y - (A.zeroHeight || 0), f.height),
    dist: (d) => num(d, f.dist || { ...(f.off || {}), plus: false, prefix: '', suffix: '' }),
    /** The slope dy/dx as text, or null when it is below the threshold. */
    slope: (s) => {
      const pct = Math.abs(s * 100);
      const fmt = sl.fmt || 'auto';
      const min = +sl.min || 0;
      const minPct = fmt === '‰' ? min / 10 : fmt === '1:n' ? (min > 0 ? 100 / min : 0) : min;
      if (minPct && pct < minPct) return null;
      const sg = s > 0 ? '+' : s < 0 ? '-' : '';
      if (fmt === '‰') return `${sg}${(pct * 10).toFixed(1).replace('.', sep)} ‰`;
      if (fmt === '%' || (fmt === 'auto' && pct < 10)) return `${sg}${pct.toFixed(1).replace('.', sep)} %`;
      return `1:${String(+(1 / Math.abs(s)).toFixed(2)).replace('.', sep)}`;
    },
  };
}

export const ANNOT_COLOR = '#0B6F69';

/**
 * Spreads label positions along x so neighbouring labels are at least `gap` apart, keeping them as
 * close to their points as possible (#50): runs of crowded labels are centred on their points.
 * Returns the label x for every x (sorted input).
 */
export function spreadLabels(xs, gap) {
  const groups = xs.map((x) => ({ xs: [x], c: x }));
  const pos = (g) => g.c - ((g.xs.length - 1) * gap) / 2; // first label of a group
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 1; i < groups.length; i++) {
      const a = groups[i - 1], b = groups[i];
      if (pos(b) < pos(a) + a.xs.length * gap - 1e-9) {
        const xsAll = [...a.xs, ...b.xs];
        groups.splice(i - 1, 2, { xs: xsAll, c: xsAll.reduce((u, v) => u + v, 0) / xsAll.length });
        merged = true;
        break;
      }
    }
  }
  return groups.flatMap((g) => g.xs.map((_, j) => pos(g) + j * gap));
}

/**
 * Annotation marks of the break points for a layout (null: DXF at about 1:100):
 * mode 'band' (band of values with the section), 'point' (texts at the points) or 'both';
 * band 'under' (default) or 'over' the section; textScale; slopes; dims 'off' | 'chain' | 'overall'.
 * Labels that would overlap are spread out with kinked leaders (#50). DXF layers: ANNOTATION_BAND,
 * ANNOTATION_POINTS, ANNOTATION_SLOPES, DIMENSIONS.
 */
function annotationMarks(section, lay) {
  const A = section.annot;
  if (!A?.runs?.length) return [];
  const k = lay ? lay.scale / 1000 : 0.1; // metres per paper mm
  const ts = A.textScale || 1;
  const b = section.bounds;
  const col = ANNOT_COLOR, grey = '#444444';
  const out = [];
  const txt = (text, at, o = {}) => {
    const size = (o.size ?? 2.3) * ts;
    out.push({ text, at, size, rot: o.rot || 0, anchor: o.anchor || 'start', color: o.color || grey, layer: o.layer || 'ANNOTATION_BAND', dxfH: size * k, bold: o.bold });
  };
  const line = (pts, o = {}) => out.push({ line: pts, color: o.color || grey, w: o.w ?? 0.25, dash: o.dash, layer: o.layer || 'ANNOTATION_BAND' });
  // points with the same x (vertical faces) are one entry with several heights
  const all = [];
  for (const r of A.runs) for (const p of r) {
    const e = all.find((q) => Math.abs(q.x - p.x) < 1e-4);
    if (e) { if (!e.ys.some((y) => Math.abs(y - p.y) < 1e-4)) e.ys.push(p.y); e.sig = Math.max(e.sig, p.sig); }
    else all.push({ x: p.x, ys: [p.y], sig: p.sig });
  }
  // thin out by the chosen minimum distance (#48) and so densely packed points don't all crowd in;
  // labels closer than the text needs are spread out below rather than dropped
  const gap = 3.6 * k * ts;
  const thin = Math.max(gap * 0.35, A.minDist || 0);
  const picked = [];
  for (const e of [...all].sort((p, q) => q.sig - p.sig)) if (!picked.some((q) => Math.abs(q.x - e.x) < thin)) picked.push(e);
  picked.sort((p, q) => p.x - q.x);
  for (const e of picked) e.ys.sort((p, q) => q - p);
  const lx = spreadLabels(picked.map((e) => e.x), gap);
  const mark = (x, y) => {
    const s = 0.9 * k;
    line([[x - s, y - s], [x + s, y + s]], { color: col, layer: 'ANNOTATION_POINTS' });
    line([[x - s, y + s], [x + s, y - s]], { color: col, layer: 'ANNOTATION_POINTS' });
  };
  const F = annotFormat(A);
  const rows = [];
  if (F.rows.offset) rows.push({ label: A.labels?.offset || 'Offset', text: (e) => F.off(e.x) });
  if (F.rows.height) rows.push({ label: A.labels?.height || 'Height', text: (e) => e.ys.map((y) => F.height(y)).join(' / '), small: (e) => e.ys.length > 1 });
  const over = A.band === 'over';
  // dimension chain (#50): between the annotated points, or only overall, on the other side of the band
  const dimY = over ? b.minY - 6 * k * ts : b.maxY + 6 * k * ts;
  if (A.dims && A.dims !== 'off' && picked.length > 1) {
    const xs = A.dims === 'overall' ? [picked[0].x, picked[picked.length - 1].x] : picked.map((e) => e.x);
    const L = 'DIMENSIONS', dc = '#1d3557';
    line([[xs[0], dimY], [xs[xs.length - 1], dimY]], { color: dc, w: 0.18, layer: L });
    for (const x of xs) {
      const e = picked.find((q) => Math.abs(q.x - x) < 1e-9);
      line([[x, dimY + (over ? 1.5 : -1.5) * k], [x, over ? Math.min(...e.ys) - 0.8 * k : e.ys[0] + 0.8 * k]], { color: '#9aa0a6', w: 0.1, layer: L });
      const t = 1.1 * k; // oblique tick, as on construction drawings
      line([[x - t, dimY - t], [x + t, dimY + t]], { color: dc, w: 0.3, layer: L });
    }
    for (let i = 1; i < xs.length; i++) {
      const d = xs[i] - xs[i - 1];
      if (d < 6 * k * ts) continue; // no room for the text between the ticks
      txt(F.dist(d), [(xs[i - 1] + xs[i]) / 2, dimY + 0.9 * k], { anchor: 'middle', size: 2.1, color: dc, layer: L });
    }
  }
  // band: one row per chosen value (#49), under the section (default) or over it
  if (A.mode !== 'point' && rows.length + (F.rows.dist ? 1 : 0)) {
    const row = 14 * k * ts;
    const nRows = rows.length + (F.rows.dist ? 1 : 0);
    // edge of the band towards the section, and the direction away from it
    const near = over ? b.maxY + 10 * k * ts + (A.dims && A.dims !== 'off' ? 8 * k * ts : 0) : b.minY - 4 * k;
    const dir = over ? 1 : -1;
    const yAt = (i) => near + dir * i * row;              // i-th line of the band
    const mid = (i) => near + dir * (i + 0.5) * row;      // middle of row i
    for (let i = 0; i <= nRows; i++) line([[b.minX, yAt(i)], [b.maxX, yAt(i)]]);
    rows.forEach((r, i) => txt(r.label, [b.minX - 2 * k, mid(i) - 0.9 * k], { anchor: 'end', size: 2.5, bold: true }));
    if (F.rows.dist) txt(A.labels?.dist || 'Distance', [b.minX - 2 * k, mid(rows.length) - 0.9 * k], { anchor: 'end', size: 2.5, bold: true });
    const kink = 3 * k * ts; // leaders bend in the first 3 mm of the band to reach a spread label
    picked.forEach((e, j) => {
      const tx = lx[j];
      const yp = over ? Math.max(...e.ys) : Math.min(...e.ys);
      line([[e.x, yp], [e.x, near]], { color: '#9aa0a6', w: 0.12, dash: 'dot', layer: 'ANNOTATION_POINTS' });
      line([[e.x, near], [tx, near + dir * kink], [tx, yAt(rows.length + (F.rows.dist ? 1 : 0))]], { w: 0.12 });
      rows.forEach((r, i) => {
        const sm = r.small?.(e);
        txt(r.text(e), [tx + (sm ? 1.9 : 2.2) * k * ts, mid(i)], { rot: 90, anchor: 'middle', size: sm ? 1.9 : 2.3 });
      });
      mark(e.x, e.ys[0]);
    });
    // distances between neighbouring points, horizontal, between the ticks
    if (F.rows.dist) {
      const yy = mid(rows.length) - 0.9 * k;
      for (let i = 1; i < picked.length; i++) {
        if (lx[i] - lx[i - 1] < 7 * k * ts) continue; // no room for the text
        txt(F.dist(picked[i].x - picked[i - 1].x), [(lx[i - 1] + lx[i]) / 2, yy], { anchor: 'middle', size: 2.1 });
      }
    }
  }
  // texts at the points: a leader up (kinked when the labels are spread), the chosen values upwards
  if (A.mode !== 'band') {
    picked.forEach((e, j) => {
      const y = e.ys[0];
      if (A.mode === 'point') mark(e.x, y);
      const parts = rows.map((r) => r.text(e));
      if (!parts.length) return;
      const tx = lx[j];
      line([[e.x, y + 1.2 * k], [e.x, y + 3 * k], [tx, y + 5 * k]], { color: col, w: 0.18, layer: 'ANNOTATION_POINTS' });
      txt(parts.join(' / '), [tx + 0.85 * k * ts, y + 5.6 * k], { rot: 90, color: col, layer: 'ANNOTATION_POINTS' });
    });
  }
  // slopes between the break points (not for vertical faces, very short pieces, or below the threshold)
  if (A.slopes) {
    // the same slope found twice (along the outline and between the crossings of breaklines on it) is written once
    const written = [];
    for (const r of A.runs) {
      for (let i = 1; i < r.length; i++) {
        const p = r[i - 1], q = r[i];
        const dx = q.x - p.x, dy = q.y - p.y;
        if (Math.abs(dx) < 1e-6 || Math.hypot(dx, dy) < 10 * k * ts || Math.abs(dy / dx) > 6) continue;
        const text = F.slope(dy / dx);
        if (!text) continue;
        const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        if (written.some((w) => w.text === text && Math.hypot(w.x - mx, w.y - my) < 10 * k * ts)) continue;
        written.push({ text, x: mx, y: my });
        const n = [-Math.sin((ang * Math.PI) / 180), Math.cos((ang * Math.PI) / 180)]; // left normal = up for a rising line
        txt(text, [mx + n[0] * 1.4 * k, my + n[1] * 1.4 * k], { rot: ang, anchor: 'middle', size: 2.1, color: '#2d6a2d', layer: 'ANNOTATION_SLOPES' });
      }
    }
  }
  return out;
}

export const AXIS_COLOR = '#C8372D';
const SIL_FILL = '#e4e7ea', SIL_LINE = '#9aa0a6'; // silhouettes in the profile (#296)
export const OFFSET_LINE_COLOR = '#8E44AD'; // offset lines (#26)

// ----------------------------------------------------------- longitudinal profile
const niceStep = (range, maxCount, steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]) =>
  steps.find((x) => range / x <= maxCount) || steps[steps.length - 1];

/**
 * Longitudinal profile along a path (an alignment or a drawn line): the visible elements are cut with
 * the vertical surface that follows the path, and unrolled. Drawing coordinates: x = station,
 * y = height × exag. path: {poly: [[x, y]] (IFC), cum, length, station0, name}; heightOf(s) gives
 * the profile line of the path (or null). opts: {from, to (distance along), exag, fmt(station)}, and
 * vertical: verticalElements(path) with labels {vpi, tp} to label the vertical geometry (#292).
 * zClip: [lo, hi] heights to draw (a sheet at a fixed scale, #294); the cut is clipped to them on paper.
 */
export function computeProfile(viewer, path, heightOf, { from = 0, to = path.length, exag = 1, fmt = (st) => st.toFixed(1), vertical = null, labels = { vpi: 'VPI', tp: 'TP' }, designHeight = true, zClip = null, silhouette = 0 } = {}) {
  const s0 = Math.max(0, Math.min(from, to)), s1 = Math.min(path.length, Math.max(from, to));
  const { poly, cum } = path;
  // segments of the path inside the range
  const segs = [];
  for (let k = 1; k < poly.length; k++) {
    if (cum[k] < s0 || cum[k - 1] > s1) continue;
    const a = poly[k - 1], b = poly[k];
    const L = cum[k] - cum[k - 1];
    if (L < 1e-9) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    segs.push({ a, c0: cum[k - 1], L, ux, uy, nx: -uy, ny: ux, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) });
  }
  // grid of the segments for a fast lookup by the triangles' extent
  let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
  for (const g of segs) { gx0 = Math.min(gx0, g.minX); gy0 = Math.min(gy0, g.minY); gx1 = Math.max(gx1, g.maxX); gy1 = Math.max(gy1, g.maxY); }
  const cell = Math.max(2, Math.hypot(gx1 - gx0, gy1 - gy0) / 400);
  const grid = new Map();
  const ckey = (i, j) => i * 1000003 + j;
  segs.forEach((g, idx) => {
    for (let i = Math.floor((g.minX - gx0) / cell); i <= Math.floor((g.maxX - gx0) / cell); i++) {
      for (let j = Math.floor((g.minY - gy0) / cell); j <= Math.floor((g.maxY - gy0) / cell); j++) {
        const kk = ckey(i, j);
        if (!grid.has(kk)) grid.set(kk, []);
        grid.get(kk).push(idx);
      }
    }
  });
  // whether a plan box (IFC x, y) grown by pad touches a cell with a segment: whole elements away from the
  // path, or outside the range of a sheet, are skipped without looking at their triangles (#297)
  const touches = (x0, y0, x1, y1, pad = 0) => {
    if (x1 < gx0 - pad || x0 > gx1 + pad || y1 < gy0 - pad || y0 > gy1 + pad) return false;
    const i0 = Math.floor((x0 - pad - gx0) / cell), i1 = Math.floor((x1 + pad - gx0) / cell);
    const j0 = Math.floor((y0 - pad - gy0) / cell), j1 = Math.floor((y1 + pad - gy0) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) return true; // a big element (terrain): its triangles decide
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (grid.has(ckey(i, j))) return true;
    return false;
  };
  // the box of a bucket's element n in plan (IFC x, y) under the matrix M (model -> IFC)
  const planBox = (boxes, n, M) => {
    box.min.fromArray(boxes, n * 6); box.max.fromArray(boxes, n * 6 + 3);
    box.applyMatrix4(M);
    return [box.min.x, -box.max.z, box.max.x, -box.min.z]; // three -> IFC
  };

  const layers = new Map();
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const inv = viewer.referenceMatrix ? viewer.referenceMatrix.clone().invert() : new THREE.Matrix4();
  const v = new THREE.Vector3();
  const X = new Float64Array(9);
  const stamp = new Int32Array(segs.length);
  let tri = 0;
  const terrainPieces = []; // the cut of terrain models, for the terrain band (#293)
  for (const m of viewer.models) {
    if (!m.visible || !segs.length) continue;
    m.group.updateMatrixWorld(true);
    const M = inv.clone().multiply(m.group.matrixWorld);
    const modelCol = m.overrideColor ? `#${m.overrideColor.getHexString()}` : null;
    for (const b of m.buckets) {
      const P = b.positions, I = b.index;
      const origCol = `#${b.color.getHexString()}`;
      if (!touches(...planBox([...bucketBox(b).min.toArray(), ...bucketBox(b).max.toArray()], 0, M))) continue;
      const boxes = itemBoxes(b);
      for (let n = 0; n < b.items.length; n++) {
        const it = b.items[n];
        if (m.hidden.has(it.id) || (m.elementOpacity.get(it.id) ?? 1) < 0.1) continue;
        if (!touches(...planBox(boxes, n, M))) continue;
        let pieces = null;
        for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
          for (let j = 0; j < 3; j++) {
            const vi = I[k + j] * 3;
            v.set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(M);
            X[j * 3] = v.x; X[j * 3 + 1] = -v.z; X[j * 3 + 2] = v.y; // three -> IFC
          }
          const tx0 = Math.min(X[0], X[3], X[6]), tx1 = Math.max(X[0], X[3], X[6]);
          const ty0 = Math.min(X[1], X[4], X[7]), ty1 = Math.max(X[1], X[4], X[7]);
          if (tx1 < gx0 || tx0 > gx1 || ty1 < gy0 || ty0 > gy1) continue;
          tri++;
          for (let i = Math.floor((tx0 - gx0) / cell); i <= Math.floor((tx1 - gx0) / cell); i++) {
            for (let j = Math.floor((ty0 - gy0) / cell); j <= Math.floor((ty1 - gy0) / cell); j++) {
              const list = grid.get(ckey(i, j));
              if (!list) continue;
              for (const si of list) {
                if (stamp[si] === tri) continue;
                stamp[si] = tri;
                const g = segs[si];
                const d0 = (X[0] - g.a[0]) * g.nx + (X[1] - g.a[1]) * g.ny + 1e-7, d1 = (X[3] - g.a[0]) * g.nx + (X[4] - g.a[1]) * g.ny + 1e-7;
                const d2 = (X[6] - g.a[0]) * g.nx + (X[7] - g.a[1]) * g.ny + 1e-7;
                if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 < 0 && d1 < 0 && d2 < 0)) continue;
                const d = [d0, d1, d2];
                const cut = [];
                for (let q = 0; q < 3; q++) {
                  const q2 = (q + 1) % 3;
                  if ((d[q] > 0) !== (d[q2] > 0)) {
                    const f = d[q] / (d[q] - d[q2]);
                    const x = X[q * 3] + (X[q2 * 3] - X[q * 3]) * f, y = X[q * 3 + 1] + (X[q2 * 3 + 1] - X[q * 3 + 1]) * f, z = X[q * 3 + 2] + (X[q2 * 3 + 2] - X[q * 3 + 2]) * f;
                    cut.push([(x - g.a[0]) * g.ux + (y - g.a[1]) * g.uy, z]); // [distance along the segment, z]
                  }
                }
                if (cut.length !== 2) continue;
                // keep the part over this segment and inside the range
                let [p, q] = cut[0][0] <= cut[1][0] ? cut : [cut[1], cut[0]];
                const lo = Math.max(0, s0 - g.c0), hi = Math.min(g.L, s1 - g.c0);
                if (q[0] < lo || p[0] > hi) continue;
                const lerp = (A, B, t) => [t, A[1] + ((B[1] - A[1]) * (t - A[0])) / (B[0] - A[0] || 1)];
                if (p[0] < lo) p = lerp(p, q, lo);
                if (q[0] > hi) q = lerp(p, q, hi);
                const A2 = [g.c0 + p[0], p[1] * exag], B2 = [g.c0 + q[0], q[1] * exag];
                if (Math.hypot(A2[0] - B2[0], A2[1] - B2[1]) < 1e-6) continue;
                (pieces ||= []).push([A2, B2]);
                for (const pt of [A2, B2]) {
                  bounds.minX = Math.min(bounds.minX, pt[0]); bounds.maxX = Math.max(bounds.maxX, pt[0]);
                  bounds.minY = Math.min(bounds.minY, pt[1]); bounds.maxY = Math.max(bounds.maxY, pt[1]);
                }
              }
            }
          }
        }
        if (!pieces) continue;
        const cls = m.typeName(it.id) || 'IfcElement';
        if (!layers.has(cls)) layers.set(cls, { elements: 0 });
        const L = layers.get(cls);
        L.elements++;
        const { loops, open } = stitch(pieces);
        const own = m.elementColor.get(it.id);
        const col = { original: origCol, shown: own !== undefined ? `#${own.toString(16).padStart(6, '0')}` : modelCol || origCol };
        (L.loops ||= []).push(...loops);
        (L.loopCols ||= []).push(...loops.map(() => col));
        (L.open ||= []).push(...open);
        (L.openCols ||= []).push(...open.map(() => col));
        const ref = { m, id: it.id };
        (L.loopRefs ||= []).push(...loops.map(() => ref));
        (L.openRefs ||= []).push(...open.map(() => ref)); // lines cut open at a sheet's ends keep their element (layer rules, labels)
        if (m.terrain) for (const pc of pieces) terrainPieces.push(pc); // a loop: push(...x) overflows the stack past ~120k pieces
      }
    }
  }

  // silhouettes (#296): elements (not terrain) with a corner within ±silhouette m of the path, every corner
  // moved to its nearest point on the path, outlined in grey under the cut
  const marks = stratumLabels(layers.get(STRATUM));
  if (silhouette > 0 && segs.length) {
    const W = silhouette, res = Math.max(0.05, (s1 - s0) / 1500);
    const near = (x, y, lim = W) => { // distance along at the nearest point of the path, or null beyond lim
      let best = null, bd = lim;
      const r = Math.ceil(lim / cell);
      const ci = Math.floor((x - gx0) / cell), cj = Math.floor((y - gy0) / cell);
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
        for (const si of grid.get(ckey(i, j)) || []) {
          const g = segs[si], t = Math.max(0, Math.min(g.L, (x - g.a[0]) * g.ux + (y - g.a[1]) * g.uy));
          const d = Math.hypot(x - g.a[0] - g.ux * t, y - g.a[1] - g.uy * t);
          if (d <= bd) { bd = d; best = g.c0 + t; }
        }
      }
      return best;
    };
    for (const m of viewer.models) {
      if (!m.visible || m.terrain) continue;
      const M = inv.clone().multiply(m.group.matrixWorld);
      for (const b of m.buckets) {
        const P = b.positions, I = b.index;
        if (!touches(...planBox([...bucketBox(b).min.toArray(), ...bucketBox(b).max.toArray()], 0, M), W)) continue;
        const boxes = itemBoxes(b);
        for (let n = 0; n < b.items.length; n++) {
          const it = b.items[n];
          if (m.hidden.has(it.id) || (m.elementOpacity.get(it.id) ?? 1) < 0.1) continue;
          if (!touches(...planBox(boxes, n, M), W)) continue;
          const tri = [], memo = new Map(), memo4 = new Map(); // nearest points per vertex: shared by its triangles
          const nearAt = (vi, x, y, lim, cache) => { if (!cache.has(vi)) cache.set(vi, near(x, y, lim)); return cache.get(vi); };
          for (let k = it.start; k + 2 < it.start + it.count; k += 3) {
            for (let j = 0; j < 3; j++) {
              const vi = I[k + j] * 3;
              v.set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(M);
              X[j * 3] = v.x; X[j * 3 + 1] = -v.z; X[j * 3 + 2] = v.y; // three -> IFC
            }
            if (Math.max(X[0], X[3], X[6]) < gx0 - W || Math.min(X[0], X[3], X[6]) > gx1 + W || Math.max(X[1], X[4], X[7]) < gy0 - W || Math.min(X[1], X[4], X[7]) > gy1 + W) continue;
            const ss = [0, 1, 2].map((q) => nearAt(I[k + q], X[q * 3], X[q * 3 + 1], W, memo));
            if (ss.every((q) => q === null)) continue;
            // a corner beyond W (a wide platform): its own nearest point, so the element is not cut off at the edge
            const any = ss.find((q) => q !== null);
            for (let q = 0; q < 3; q++) tri.push(ss[q] ?? nearAt(I[k + q], X[q * 3], X[q * 3 + 1], 4 * W, memo4) ?? any, X[q * 3 + 2]);
          }
          for (const pts of tri.length ? envelope(tri, s0, s1, res) : []) {
            marks.push({ line: pts.map(([s, z]) => [s, z * exag]), closed: true, fill: SIL_FILL, color: SIL_LINE, w: 0.13, under: true, layer: 'PROFILE_SILHOUETTE' });
            for (const p of pts) { bounds.minY = Math.min(bounds.minY, p[1] * exag); bounds.maxY = Math.max(bounds.maxY, p[1] * exag); }
          }
        }
      }
    }
  }

  // point clouds (#27): points within ±viewer.cloudSlab of the path, unrolled by station
  let cloud = null;
  if (viewer.clouds?.length && segs.length) {
    const half = viewer.cloudSlab ?? 0.1, LIMIT = 60000;
    const groups = new Map();
    let hits = [];
    for (const c of viewer.clouds) {
      if (!c.visible) continue;
      c.points.updateMatrixWorld(true);
      const e = inv.clone().multiply(c.points.matrixWorld).elements; // cloud -> viewer axes at the IFC origin
      const P = c.positions, col = c.colorAttr.array;
      for (let i = 0; i < c.count; i++) {
        const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
        const vx = e[0] * px + e[4] * py + e[8] * pz + e[12], vy = e[1] * px + e[5] * py + e[9] * pz + e[13], vz = e[2] * px + e[6] * py + e[10] * pz + e[14];
        const x = vx, y = -vz, z = vy; // three -> IFC
        if (x < gx0 - half || x > gx1 + half || y < gy0 - half || y > gy1 + half) continue;
        const list = grid.get(ckey(Math.floor((x - gx0) / cell), Math.floor((y - gy0) / cell)));
        if (!list || !c.shown(i)) continue;
        for (const si of list) {
          const g = segs[si];
          const t = (x - g.a[0]) * g.ux + (y - g.a[1]) * g.uy;
          if (t < 0 || t > g.L) continue;
          const d = (x - g.a[0]) * g.nx + (y - g.a[1]) * g.ny;
          if (d > half || d < -half) continue;
          const s = g.c0 + t;
          if (s < s0 || s > s1) break;
          hits.push(s, z * exag, (col[i * 3] << 16) | (col[i * 3 + 1] << 8) | col[i * 3 + 2]);
          break;
        }
      }
    }
    const n = hits.length / 3, step = Math.max(1, n / LIMIT);
    for (let k = 0; k < n; k += step) {
      const q = Math.floor(k) * 3, rgb = hits[q + 2];
      const r = Math.min(255, Math.round(((rgb >> 16) & 255) / 17) * 17), gg = Math.min(255, Math.round(((rgb >> 8) & 255) / 17) * 17), bb = Math.min(255, Math.round((rgb & 255) / 17) * 17);
      const hex = `#${((1 << 24) | (r << 16) | (gg << 8) | bb).toString(16).slice(1)}`;
      let arr = groups.get(hex);
      if (!arr) groups.set(hex, (arr = []));
      arr.push(hits[q], hits[q + 1]);
      bounds.minY = Math.min(bounds.minY, hits[q + 1]); bounds.maxY = Math.max(bounds.maxY, hits[q + 1]);
    }
    hits = null;
    if (groups.size) cloud = [...groups].map(([hex, xy]) => ({ hex, xy }));
  }

  // profile line of the path
  const line = [];
  const n = Math.min(2000, Math.max(50, Math.ceil((s1 - s0) / 2)));
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const z = heightOf(s);
    if (z === null || !Number.isFinite(z)) continue;
    line.push([s, z * exag]);
  }
  for (const p of line) { bounds.minY = Math.min(bounds.minY, p[1]); bounds.maxY = Math.max(bounds.maxY, p[1]); }
  // vertical geometry (#292): gradient and length of the straight parts, the tangents of each vertical curve
  // to their intersection (VPI) with its station, height, R and T, and the tangent points; 'live' = also as
  // text in the profile window
  let vText = false;
  if (vertical && line.length > 1) {
    const VC = '#0B6F69', inR = (s) => s >= s0 - 1e-6 && s <= s1 + 1e-6;
    const txt = (text, s, z, o = {}) => marks.push({ text, at: [s, z * exag], size: 2.2, color: VC, layer: 'PROFILE_VERTICAL', live: true, ...o });
    for (const g of vertical.grades) {
      const a = Math.max(g.s0, s0), b = Math.min(g.s1, s1);
      if (b - a < 1e-6) continue;
      const m = (a + b) / 2;
      txt(`${(g.g * 1000).toFixed(2)} ‰ · ${(g.s1 - g.s0).toFixed(2)} m`, m, heightOf(m), { anchor: 'middle', dy: -1.5 });
    }
    for (const p of vertical.vpis) {
      if (!inR(p.s)) continue;
      vText = true;
      if (p.a !== null) {
        marks.push({ line: [[p.a, heightOf(p.a) * exag], [p.s, p.z * exag], [p.b, heightOf(p.b) * exag]], color: VC, w: 0.18, dash: 'dash', layer: 'PROFILE_VERTICAL' });
        bounds.minY = Math.min(bounds.minY, p.z * exag); bounds.maxY = Math.max(bounds.maxY, p.z * exag);
      }
      const parts = [`${labels.vpi} ${fmt(stationAt(path, p.s))}`, p.z.toFixed(3)];
      if (p.R) parts.push(`R ${Math.round(p.R)}`, `T ${p.T.toFixed(2)}`);
      txt(parts.join('  '), p.s, Math.max(p.z, heightOf(p.s)), { rot: 90, dx: 0.8, dy: -2 });
      for (const s of [p.a, p.b]) if (s !== null && inR(s)) txt(`${labels.tp} ${fmt(stationAt(path, s))}`, s, heightOf(s), { rot: 90, dx: 0.7, dy: 2, anchor: 'end', size: 1.8 });
    }
  }
  bounds.minX = Math.min(bounds.minX, s0); bounds.maxX = Math.max(bounds.maxX, s1);
  if (!Number.isFinite(bounds.minY)) { bounds.minY = 0; bounds.maxY = 1; }
  // grid of stations and heights; chosen when the scale on paper is known (marksFor)
  const zLo = zClip ? zClip[0] : bounds.minY / exag, zHi = zClip ? zClip[1] : Math.max(bounds.maxY / exag, zLo + 0.5);
  const yPad = (zHi - zLo) * exag * 0.06;
  const y0 = zLo * exag - yPad, y1 = zHi * exag + yPad;
  const band = (y1 - y0) * 0.06;
  if (line.length > 1) marks.push({ line, color: AXIS_COLOR, w: 0.35, layer: 'PROFILE_LINE' });
  bounds.minY = y0 - band; bounds.maxY = y1;
  const marksFor = (lay) => {
    const GRID = '#9aa0a6', layer = 'PROFILE_GRID', out = [];
    // mm on paper per metre of drawing; without a layout (DXF) about 12 stations and 8 heights
    const mmPerM = lay ? 1000 / lay.scale : null;
    const sStep = mmPerM ? ([0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((x) => x * mmPerM >= 24) || 5000) : niceStep(Math.max(s1 - s0, 1), 12);
    const hStep = mmPerM ? [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100].find((x) => x * exag * mmPerM >= 8) || 100 : niceStep(Math.max(zHi - zLo, 0.5), 8);
    const dec = hStep < 0.1 ? 2 : hStep < 1 ? 1 : 0;
    for (let h = Math.ceil(zLo / hStep - 1e-9) * hStep; h <= zHi + 1e-9; h += hStep) {
      out.push({ line: [[s0, h * exag], [s1, h * exag]], color: GRID, w: 0.12, dash: 'dot', layer });
      out.push({ text: h.toFixed(dec), at: [s0, h * exag], dx: -1.5, dy: 0.9, size: 2.4, anchor: 'end', color: '#555555', layer });
    }
    for (const { s, station: st } of stationMarks(path, s0, s1, sStep)) { // both sides of a jump in the chainage (#160)
      out.push({ line: [[s, y0 - band], [s, y1]], color: GRID, w: 0.12, dash: 'dot', layer });
      out.push({ text: fmt(st), at: [s, y0 - band], dy: 3.2, size: 2.4, anchor: 'middle', color: '#333333', layer });
      const z = designHeight ? heightOf(s) : null;
      if (z !== null && Number.isFinite(z)) out.push({ text: z.toFixed(2), at: [s, y0 - band], dy: 6.4, size: 2.2, anchor: 'middle', color: AXIS_COLOR, layer });
    }
    out.push({ line: [[s0, y0 - band], [s1, y0 - band]], color: '#333333', w: 0.25, layer });
    if (sec.bands?.length) out.push(...bandMarks(sec, path, lay, s0, s1, y0 - band, sStep));
    return out;
  };
  const sec = { layers, bounds, axes: null, marks, marksFor, profile: true, cloud, clip: !!zClip, padTopMm: vText ? 32 : 0, terrainAt: topAlong(terrainPieces, exag, s0, s1) };
  return sec;
}

const BAND_TOP = 9, BAND_ROW = 7; // mm: the rows start under the station texts

/** Sets the geometry bands of a profile (rows of profileBands) and makes room for them on the sheet (#293). */
export function setProfileBands(section, rows) {
  section.bands = rows;
  section.padBottomMm = rows.length ? BAND_TOP + rows.length * BAND_ROW + 2 : 0;
  return section;
}

/** The band rows as marks under the stationing line yB: a frame, the label left of the start, values / spans / line. */
function bandMarks(section, path, lay, s0, s1, yB, sStep) {
  const b = section.bounds, layer = 'PROFILE_BANDS', out = [];
  const k = lay ? lay.scale / 1000 : Math.max(b.maxX - b.minX, b.maxY - b.minY) / 300; // metres per paper mm
  const size = 2.2, ink = '#333333', thin = '#9aa0a6';
  const txt = (text, s, y, o = {}) => out.push({ text, at: [s, y], size, anchor: 'middle', color: ink, layer, dxfH: size * k, ...o });
  section.bands.forEach((row, i) => {
    const top = yB - (BAND_TOP + i * BAND_ROW) * k, bot = top - BAND_ROW * k, mid = (top + bot) / 2, base = mid - 0.8 * k;
    out.push({ line: [[s0, top], [s1, top]], color: thin, w: 0.15, layer }, { line: [[s0, bot], [s1, bot]], color: thin, w: 0.15, layer });
    // the label inside the row at its start; texts keep clear of it
    txt(row.label, s0 + 1 * k, base, { anchor: 'start', color: '#5f6368', bold: true });
    const free = s0 + (textW(row.label, size, true) + 2.5) * k;
    const clear = (x, str) => Math.max(x, free + (textW(str, size) / 2) * k);
    if (row.value) {
      for (const { s } of stationMarks(path, s0, s1, sStep)) {
        const v = row.value(s);
        if (v !== null && s - (textW(v, size) / 2) * k >= free) txt(v, s, base);
      }
    }
    if (row.line) for (const ln of clipPolylineX(row.line.map(([s, v]) => [s, mid + v * 0.32 * BAND_ROW * k]), free, s1)) out.push({ line: ln, color: AXIS_COLOR, w: 0.3, layer });
    if (row.spans) {
      const edges = new Set();
      for (const x of row.spans) { edges.add(x.a); edges.add(x.b); }
      for (const s of edges) if (s > s0 + 1e-6 && s < s1 - 1e-6) out.push({ line: [[s, top], [s, bot]], color: thin, w: 0.15, layer });
      // texts: in the middle of their span, spread apart where spans are shorter than the texts
      const named = row.spans.filter((x) => x.text);
      const gap = (Math.max(0, ...named.map((x) => textW(x.text, size))) + 1.5) * k;
      const xs = spreadLabels(named.map((x) => (x.a + x.b) / 2), gap);
      // with a line: on the side away from it (side + : the line is up)
      named.forEach((x, j) => txt(x.text, clear(xs[j], x.text), x.side > 0 ? bot + 1 * k : x.side < 0 ? top - 2.6 * k : base));
    }
  });
  return out;
}
const DASH = { dashdot: [6, 1.5, 1, 1.5], dash: [3, 2], dot: [0.6, 1.2] };
const dashOf = (d) => (Array.isArray(d) ? d : DASH[d]) || null;

/**
 * Annotation marks of a drawing, coordinates in drawing metres, sizes in paper mm:
 *   {line: [[x, y], ...], color, w, dash: 'dashdot'|'dash'|'dot'|[mm...], closed, fill, layer}
 *   {arrow: [x, y], dir: [dx, dy], size, color, layer}    stub with an arrowhead, pointing along dir (tip: true = [x, y] is the tip)
 *   {text, at: [x, y], dx, dy, size, color, anchor: 'start'|'middle'|'end', bold, layer}
 */
function arrowShape(lay, mk) {
  let [bx, by] = lay.map(mk.arrow);
  let vx = mk.dir[0], vy = -mk.dir[1];
  const L = Math.hypot(vx, vy) || 1; vx /= L; vy /= L;
  const sz = mk.size ?? 5;
  if (mk.tip) { bx -= vx * sz; by -= vy * sz; } // the point is the tip, not the base (#295)
  const stubEnd = [bx + vx * sz * 0.55, by + vy * sz * 0.55];
  const tip = [bx + vx * sz, by + vy * sz];
  const px = -vy, py = vx, hw = sz * 0.28;
  return { stub: [[bx, by], stubEnd], head: [tip, [stubEnd[0] + px * hw, stubEnd[1] + py * hw], [stubEnd[0] - px * hw, stubEnd[1] - py * hw]] };
}
const textX = (x, mk) => { const w = textW(String(mk.text), mk.size ?? 3, mk.bold); return mk.anchor === 'middle' ? x - w / 2 : mk.anchor === 'end' ? x - w : x; };

const allMarks = (section, lay) => [...(section.marksFor?.(lay) || []), ...(section.marks || [])];

/** under: only the marks drawn under the cut (mk.under, the silhouettes #296), else only the others. */
function marksSvg(section, lay, under = false) {
  const out = [];
  for (const mk of allMarks(section, lay)) {
    if (!!mk.under !== under) continue;
    const col = mk.color || '#000';
    if (mk.line) {
      const pts = mk.line.map((p) => lay.map(p));
      const d = dashOf(mk.dash);
      out.push(`<path d="M${pts.map((p) => p.map(f2).join(' ')).join('L')}${mk.closed ? 'Z' : ''}" fill="${mk.fill || 'none'}" stroke="${col}" stroke-width="${mk.w ?? 0.25}" stroke-linecap="round"${d ? ` stroke-dasharray="${d.join(' ')}"` : ''}/>`);
    } else if (mk.arrow) {
      const a = arrowShape(lay, mk);
      out.push(`<path d="M${a.stub.map((p) => p.map(f2).join(' ')).join('L')}" stroke="${col}" stroke-width="${mk.w ?? 0.7}" fill="none"/><path d="M${a.head.map((p) => p.map(f2).join(' ')).join('L')}Z" fill="${col}" stroke="none"/>`);
    } else if (mk.text !== undefined) {
      const [x0, y0] = lay.map(mk.at);
      const x = x0 + (mk.dx || 0), y = y0 + (mk.dy || 0);
      out.push(`<text x="${f2(x)}" y="${f2(y)}" font-family="Helvetica, Arial, sans-serif" font-size="${mk.size ?? 3}"${mk.bold ? ' font-weight="bold"' : ''} text-anchor="${mk.anchor || 'start'}" fill="${col}"${mk.rot ? ` transform="rotate(${f2(-mk.rot)} ${f2(x)} ${f2(y)})"` : ''}>${escXml(mk.text)}</text>`);
    }
  }
  return out.join('\n');
}

function marksPdf(section, lay, P, k, rgb, under = false) {
  const c = [];
  for (const mk of allMarks(section, lay)) {
    if (!!mk.under !== under) continue;
    const col = rgb(mk.color || '#000000');
    if (mk.line) {
      const pts = mk.line.map((p) => lay.map(p));
      const d = dashOf(mk.dash);
      c.push(`q ${col} RG ${mk.fill ? `${rgb(mk.fill)} rg ` : ''}${((mk.w ?? 0.25) * k).toFixed(3)} w ${d ? `[${d.map((v) => (v * k).toFixed(2)).join(' ')}] 0 d ` : ''}${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')}${mk.closed ? ' h' : ''} ${mk.fill ? 'B' : 'S'} Q`);
    } else if (mk.arrow) {
      const a = arrowShape(lay, mk);
      c.push(`q ${col} RG ${col} rg ${((mk.w ?? 0.7) * k).toFixed(3)} w ${P(...a.stub[0])} m ${P(...a.stub[1])} l S ${P(...a.head[0])} m ${P(...a.head[1])} l ${P(...a.head[2])} l h f Q`);
    } else if (mk.text !== undefined) {
      const [x0, y0] = lay.map(mk.at);
      const x = x0 + (mk.dx || 0), y = y0 + (mk.dy || 0);
      const font = `/${mk.bold ? 'F2' : 'F1'} ${((mk.size ?? 3) * k).toFixed(2)} Tf`;
      if (mk.rot) {
        // rotated: text matrix; the anchor moves the start back along the text direction
        const a = (mk.rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
        const w = textW(String(mk.text), mk.size ?? 3, mk.bold) * (mk.anchor === 'middle' ? 0.5 : mk.anchor === 'end' ? 1 : 0);
        c.push(`q ${col} rg BT ${font} ${cs.toFixed(4)} ${sn.toFixed(4)} ${(-sn).toFixed(4)} ${cs.toFixed(4)} ${P(x - cs * w, y + sn * w)} Tm (${pdfStr(mk.text)}) Tj ET Q`);
      } else c.push(`q ${col} rg BT ${font} ${P(textX(x, mk), y)} Td (${pdfStr(mk.text)}) Tj ET Q`);
    }
  }
  return c;
}

/**
 * Hatch lines of cut faces (#50): parallel lines `spacing` apart at `angle` degrees, clipped to the
 * loops of one layer (even-odd, so holes stay open). Returns [[a, b], …] in drawing coordinates.
 */
export function hatchSegments(loops, spacing, angle = 45) {
  if (!loops?.length || !(spacing > 0)) return [];
  const a = (angle * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  // rotate so the hatch runs along x: u = x·c + y·s (along), v = −x·s + y·c (across)
  const rot = (p) => [p[0] * c + p[1] * sn, -p[0] * sn + p[1] * c];
  const back = (u, v) => [u * c - v * sn, u * sn + v * c];
  const edges = [];
  let v0 = Infinity, v1 = -Infinity;
  for (const l of loops) {
    const r = l.map(rot);
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      edges.push([p, q]);
      v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]);
    }
  }
  const out = [];
  if (!(v1 > v0) || (v1 - v0) / spacing > 20000) return out;
  for (let v = Math.ceil(v0 / spacing) * spacing; v <= v1; v += spacing) {
    const us = [];
    for (const [p, q] of edges) {
      if ((p[1] > v) === (q[1] > v)) continue;
      us.push(p[0] + ((v - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
    }
    us.sort((x, y) => x - y);
    for (let i = 0; i + 1 < us.length; i += 2) if (us[i + 1] - us[i] > 1e-9) out.push([back(us[i], v), back(us[i + 1], v)]);
  }
  return out;
}

/** Dots every sp along the hatch line a-b (sand), staggered by half a step from row to row. */
function dotsAlong(a, b, sp) {
  const off = Math.abs(Math.round(a[1] / sp)) % 2 ? sp / 2 : 0, out = [];
  for (let x = Math.ceil((a[0] - off) / sp) * sp + off; x <= b[0]; x += sp) out.push([[x, a[1]], [x + sp * 0.12, a[1]]]);
  return out;
}

/** The hatch of the cut faces of a class: 45° lines; geotechnical strata (#374) by their soil type (refs: each loop's element). */
export function hatchOf(cls, loops, refs, sp) {
  if (cls !== STRATUM) return hatchSegments(loops, sp);
  const by = new Map();
  (loops || []).forEach((l, k) => {
    const r = refs?.[k], kind = r ? soilKind(r.m.nameOf(r.id)) : null;
    if (!by.has(kind)) by.set(kind, []);
    by.get(kind).push(l);
  });
  return [...by].flatMap(([kind, ls]) => kind === 'clay' ? hatchSegments(ls, sp, 0)
    : kind === 'organic' ? hatchSegments(ls, sp, 90)
    : kind === 'rock' ? [...hatchSegments(ls, sp, 0), ...hatchSegments(ls, sp * 2, 90)] // shortcut: crossed lines, not a staggered brick bond
    : kind === 'sand' ? hatchSegments(ls, sp, 0).flatMap(([a, b]) => dotsAlong(a, b, sp))
    : hatchSegments(ls, sp));
}

/**
 * The name of each stratum (#374) amid its cut face, on the longest vertical chord through the middle; not for borehole layers,
 * nor for faces whose chord is shorter than minChord (m): slivers, as where a plan cuts thin strata in a slope, would pile up their names.
 */
export function stratumLabels(L, minChord = 0) {
  const out = [];
  (L?.loops || []).forEach((l, k) => {
    const r = L.loopRefs?.[k];
    if (!r || boreholeOf(r.m, r.id) !== null) return;
    let x0 = Infinity, x1 = -Infinity;
    for (const p of l) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); }
    const x = (x0 + x1) / 2, ys = [];
    for (let i = 0; i < l.length; i++) {
      const p = l[i], q = l[(i + 1) % l.length];
      if ((p[0] > x) !== (q[0] > x)) ys.push(p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1]));
    }
    ys.sort((a, b) => a - b);
    let best = null;
    for (let i = 0; i + 1 < ys.length; i += 2) if (!best || ys[i + 1] - ys[i] > best[1] - best[0]) best = [ys[i], ys[i + 1]];
    if (best && best[1] - best[0] >= minChord) out.push({ text: r.m.nameOf(r.id), at: [x, (best[0] + best[1]) / 2], dy: 0.9, size: 2.5, anchor: 'middle', color: '#222222', layer: 'SOIL_LABELS', live: true });
  });
  return out;
}
const HATCH_MM = 2.0; // hatch spacing on paper
const HATCH_W = 0.13; // hatch line weight (mm)

/** Joins segments into closed loops and open polylines (endpoints matched within 0.1 mm). */
/**
 * The mark of the app (a cross section and the point that looks at it) after the last line of the
 * title block: {line: [[x, y]…], dot: [cx, cy, r], w} in paper mm (y down).
 */
function titleMark(info, lay, opts) {
  const lines = titleLines(info, lay, opts);
  const l = lines[lines.length - 1];
  const ty = lay.H - lay.margin / 2 - lay.title;
  const size = 4.2, k = size / 64;
  const x0 = lay.margin + textW(l.text, l.size) * 0.92 + 1, y0 = ty + l.y - size * 0.72; // textW is generous
  const P = (x, y) => [x0 + x * k, y0 + y * k];
  return { line: [P(6, 30), P(19, 30), P(28, 48), P(36, 48), P(45, 30), P(58, 30)], dot: [...P(32, 14), 6 * k], w: 4.8 * k };
}

/**
 * Width of a cross section at a station (#66): {lo, hi} offsets from the alignment (right +), from
 * viewer.sectionWidth = {left, right} in metres (null or 0 on a side: no limit there). Null for other
 * planes or when no width is set.
 */
export function sectionLimit(viewer, entry) {
  const w = viewer.sectionWidth;
  if (!entry.station || !w || !(w.left > 0 || w.right > 0)) return null;
  return { lo: w.left > 0 ? -w.left : -Infinity, hi: w.right > 0 ? w.right : Infinity };
}

/** A closed outline clipped to lo ≤ x ≤ hi (Sutherland–Hodgman, one side at a time). */
export function clipPolygonX(poly, lo, hi) {
  const side = (pts, inside, cut) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cut(a, b));
    }
    return out;
  };
  const at = (X) => (a, b) => [X, a[1] + (b[1] - a[1]) * ((X - a[0]) / (b[0] - a[0]))];
  let out = poly;
  if (lo > -Infinity) out = side(out, (p) => p[0] >= lo, at(lo));
  if (hi < Infinity && out.length) out = side(out, (p) => p[0] <= hi, at(hi));
  return out;
}

/** An open line clipped to lo ≤ x ≤ hi; returns the pieces inside. */
export function clipPolylineX(line, lo, hi) {
  const pieces = [];
  const atX = (a, b, X) => [X, a[1] + (b[1] - a[1]) * ((X - a[0]) / (b[0] - a[0]))];
  const clamp = (p, a, b) => (p[0] < lo ? atX(a, b, lo) : p[0] > hi ? atX(a, b, hi) : p);
  let cur = null;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    if ((a[0] < lo && b[0] < lo) || (a[0] > hi && b[0] > hi)) { cur = null; continue; }
    const p = clamp(a, a, b), q = clamp(b, a, b);
    if (cur && p === a) cur.push(q); else { cur = [p, q]; pieces.push(cur); }
    if (q !== b) cur = null;
  }
  return pieces;
}

export function stitch(segs) {
  const key = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  const adj = new Map();
  segs.forEach((s, i) => {
    for (const e of [0, 1]) {
      const k = key(s[e]);
      if (!adj.has(k)) adj.set(k, []);
      adj.get(k).push([i, e]);
    }
  });
  const used = new Uint8Array(segs.length);
  const loops = [], open = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [segs[i][0], segs[i][1]];
    // extend forward, then backward
    for (const dir of [1, -1]) {
      for (;;) {
        const end = dir === 1 ? line[line.length - 1] : line[0];
        const next = (adj.get(key(end)) || []).find(([j]) => !used[j]);
        if (!next) break;
        const [j, e] = next;
        used[j] = 1;
        const p = segs[j][1 - e];
        if (dir === 1) line.push(p); else line.unshift(p);
      }
    }
    const closed = line.length > 3 && key(line[0]) === key(line[line.length - 1]);
    (closed ? loops : open).push(closed ? line.slice(0, -1) : line);
  }
  return { loops, open };
}

// --------------------------------------------------------------- layout
export const PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
export const SCALES = [10, 20, 50, 100, 200, 500, 1000, 2000];

/**
 * A virtual paper made of a grid of A4 sheets (#311): spec {cols, rows, orient: 'landscape'|'portrait', overlap, margin} in mm,
 * up to 3 x 8 either way round. Neighbouring sheets share `overlap` mm (glue strip); each prints only inside `margin` mm
 * from its edges (the printer's margin), which overlap / 2 at most, so every point is printed on some sheet.
 * -> {W, H, tw, th, margin, tiles: [{col, row, x, y}]} with x, y the top-left of each A4 sheet on the virtual paper (y down).
 */
export function tileGrid({ cols = 1, rows = 1, orient = 'landscape', overlap = 10, margin = 5 } = {}) {
  cols = Math.round(cols); rows = Math.round(rows);
  if (!(cols >= 1 && rows >= 1 && Math.max(cols, rows) <= 8 && Math.min(cols, rows) <= 3)) throw new RangeError(`tiles ${cols}x${rows}: at most 3 x 8`);
  const [tw, th] = orient === 'portrait' ? [PAPERS.A4[1], PAPERS.A4[0]] : PAPERS.A4;
  overlap = Math.max(0, Math.min(overlap, tw / 2, th / 2));
  margin = Math.max(0, Math.min(margin, overlap / 2));
  const tiles = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) tiles.push({ col, row, x: col * (tw - overlap), y: row * (th - overlap) });
  return { W: cols * (tw - overlap) + overlap, H: rows * (th - overlap) + overlap, tw, th, overlap, margin, tiles };
}
const FIELDS_H = 8; // mm: the row of title block fields

/**
 * A long profile at a fixed scale split into sheets (#294): [{a, b}] distances along from s0 to s1, each
 * as long as fits on the paper beside the height labels (labelMm), each starting overlap metres before
 * the end of the one before it.
 */
export function profileSheets(s0, s1, { paper = 'A3', scale = 1000, overlap = 0, labelMm = 14 } = {}) {
  // paper: a size name, or a tile spec (#314) whose assembled width makes one sheet
  const W = paper && typeof paper === 'object' ? tileGrid(paper).W : (PAPERS[paper] || PAPERS.A3)[0];
  const len = ((W - 2 * 15 - labelMm) * scale) / 1000;
  const ov = Math.min(Math.max(overlap || 0, 0), len / 2);
  const out = [];
  for (let a = s0; ; a += len - ov) {
    const b = Math.min(a + len, s1);
    out.push({ a, b, len });
    if (b >= s1 - 1e-6 || out.length >= 500) break;
  }
  return out;
}

/** [x, y, w, h] paper mm of the drawing area of a section to clip its cut to, or null when it is not clipped. */
function clipBox(section, lay) {
  if (!section.clip) return null;
  const b = section.bounds, [x0, y0] = lay.map([b.minX, b.maxY]), [x1, y1] = lay.map([b.maxX, b.minY]);
  return [x0, y0, x1 - x0, y1 - y0];
}

/** The title block fields [{label, value}] as cells side by side over the width of the sheet (paper mm). */
function fieldCells(lay, fields) {
  const m = lay.margin, x0 = m / 2, w = (lay.W - m) / fields.length, y = lay.H - m / 2 - lay.fieldsH;
  return fields.map((f, i) => ({ x: x0 + i * w, y, w, label: fit(String(f.label), 1.9, w - 3), value: fit(String(f.value ?? ''), 3, w - 3, true) }));
}

/**
 * Bounds of the pages of a cross-section series: the same width (axis at the same place) and height on
 * every page, the height centred on each page's own cut, so a rising or falling alignment does not
 * push sections to the bottom edge or off the sheet. Pages without a cut get the middle of the rest.
 */
export function seriesBounds(list) {
  const ok = list.filter((b) => Number.isFinite(b.minX));
  const minX = Math.min(...ok.map((b) => b.minX)), maxX = Math.max(...ok.map((b) => b.maxX));
  const h = Math.max(...ok.map((b) => b.maxY - b.minY));
  const mid = (Math.min(...ok.map((b) => b.minY)) + Math.max(...ok.map((b) => b.maxY))) / 2;
  return list.map((b) => {
    const cy = Number.isFinite(b.minY) ? (b.minY + b.maxY) / 2 : mid;
    return { minX, maxX, minY: cy - h / 2, maxY: cy + h / 2 };
  });
}

/** Chooses scale/paper: opts {paper: 'A3'|'auto'|tile spec (see tileGrid), scale: number|'fit'} -> {W, H, scale, ...} in mm. */
export function layout(section, opts) {
  const b = section.bounds;
  const wM = Math.max(b.maxX - b.minX, 0.01), hM = Math.max(b.maxY - b.minY, 0.01);
  // the title block, with a row of fields (project, drawing no., sheet …) under it when there are any
  const margin = 15, fieldsH = opts.fields?.length ? FIELDS_H : 0, title = 22 + fieldsH;
  // room for annotations above / below the drawing (e.g. the band of offsets and heights)
  const padT = section.padTopMm || 0, padB = section.padBottomMm || 0;
  const grid = opts.paper && typeof opts.paper === 'object' ? tileGrid(opts.paper) : null;
  let [W, H] = grid ? [grid.W, grid.H] : opts.paper === 'auto' ? [0, 0] : PAPERS[opts.paper] || PAPERS.A3;
  let scale = opts.scale;
  if (scale === 'fit') {
    if (!W) [W, H] = PAPERS.A3;
    const s = Math.max((wM * 1000) / (W - 2 * margin), (hM * 1000) / Math.max(20, H - 2 * margin - title - padT - padB));
    scale = SCALES.find((x) => x >= s) || Math.ceil(s / 1000) * 1000;
  }
  const dw = (wM * 1000) / scale, dh = (hM * 1000) / scale;
  if (!W) { W = Math.ceil(dw + 2 * margin); H = Math.ceil(dh + 2 * margin + title + padT + padB); }
  const ox = (W - dw) / 2, oy = margin + padT + (H - 2 * margin - title - padT - padB - dh) / 2;
  // on tiles the title block sits on the bottom-right sheet only, right of its left trim line, so no joint cuts it (#312)
  const titleX = grid && grid.tiles.some((t) => t.col) ? Math.max(...grid.tiles.map((t) => t.x)) + grid.overlap / 2 + 2 - margin / 2 : 0;
  // the key plan (#313) shows every sheet, those left out greyed, so it keeps the full list
  if (grid) Object.assign(grid, { all: grid.tiles, key: opts.paper.keyPlan || null });
  if (grid && opts.paper.skipEmpty) {
    // shortcut: a sheet counts as empty when it misses the drawing's box and the title block; frame lines alone do not keep it
    const boxes = [[ox, oy - padT, dw, dh + padT + padB], [titleX + margin / 2, H - margin / 2 - title, W - titleX - margin, title]];
    grid.tiles = grid.tiles.filter((t) => boxes.some(([x, y, w, h]) => x < t.x + grid.tw && x + w > t.x && y < t.y + grid.th && y + h > t.y));
  }
  return {
    W, H, scale, margin, title, fieldsH, ...(grid && { grid, titleX }),
    // metres -> paper mm (y down)
    map: (p) => [ox + ((p[0] - b.minX) * 1000) / scale, oy + ((b.maxY - p[1]) * 1000) / scale],
    fits: dw <= W - 2 * margin + 0.01 && dh <= H - 2 * margin - title - padT - padB + 0.01,
  };
}

// --------------------------------------------------------------- colours
const CLASS_COLORS = {
  IfcWall: '#c0392b', IfcWallStandardCase: '#c0392b', IfcSlab: '#2c3e50', IfcRoof: '#7f4f24', IfcBeam: '#1f6feb', IfcColumn: '#1f6feb',
  IfcMember: '#8e44ad', IfcDoor: '#d35400', IfcWindow: '#16a085', IfcStair: '#6c5ce7', IfcStairFlight: '#6c5ce7', IfcRailing: '#7f8c8d',
  IfcFooting: '#5d4037', IfcPile: '#5d4037', IfcSpace: '#95a5a6', IfcPlate: '#2980b9', IfcCovering: '#b7950b', IfcFurnishingElement: '#a1887f',
  IfcBuildingElementProxy: '#636e72', IfcCourse: '#8d6e63', IfcPavement: '#424242', IfcRail: '#e17055', IfcSite: '#558b2f', IfcEarthworksFill: '#795548',
};
const PALETTE = ['#c0392b', '#2c3e50', '#1f6feb', '#8e44ad', '#d35400', '#16a085', '#6c5ce7', '#b7950b', '#00838f', '#ad1457'];
export function classColor(cls, i) { return CLASS_COLORS[cls] || PALETTE[i % PALETTE.length]; }
const tint = (hex, f) => {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (c) => Math.round(c + (255 - c) * f);
  return `#${[mix(r), mix(g), mix(b)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};

/** opts.colors: 'class' (a colour per IFC class), 'original' (IFC file), 'shown' (as in the viewer), 'mono' */
const isModelColors = (opts) => !opts.mono && (opts.colors === 'original' || opts.colors === 'shown' || !!opts.rules); // no class legend

/** Loops and open lines of a layer grouped by element colour. */
function groupByColor(L, which) {
  const groups = new Map();
  const get = (hex) => { let g = groups.get(hex); if (!g) { g = { loops: [], open: [] }; groups.set(hex, g); } return g; };
  L.loops.forEach((l, j) => get(L.loopCols?.[j]?.[which] || '#c8c8c8').loops.push(l));
  L.open.forEach((l, j) => get(L.openCols?.[j]?.[which] || '#c8c8c8').open.push(l));
  return groups;
}

/** A darker shade of a colour for the outline (black for very dark colours). */
function outline(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = 0.45;
  return `#${[r, g, b].map((x) => Math.round(x * f).toString(16).padStart(2, '0')).join('')}`;
}

const HIDDEN_DASH = [1.5, 1]; // mm on paper

/**
 * The projected edges (#335) as line groups for the writers, drawn under the cut: [{color, w, dash, lines}].
 * Colours as the cut's (class, model or black), thinner: seen lines half the cut's weight, hidden ones dashed.
 */
export function projGroups(section, opts) {
  if (opts.rules) return [...ruleStyles(section, opts).values()].flat().filter((g) => g.kind !== 'cut').map((g) => ({ color: g.stroke, w: g.w, dash: g.dash, lines: g.open }));
  const groups = new Map(), lw = opts.lw ?? 0.35;
  let i = 0;
  for (const [cls, L] of section.layers) {
    const col = isModelColors(opts) ? null : opts.mono ? '#000000' : classColor(cls, i++);
    for (const kind of ['vis', 'hid']) (L[kind] || []).forEach((l, j) => {
      const c = col || outline(L[`${kind}Cols`]?.[j]?.[opts.colors] || '#c8c8c8');
      const k = `${kind}|${c}`;
      if (!groups.has(k)) groups.set(k, { color: c, w: kind === 'vis' ? lw * 0.5 : lw * 0.35, dash: kind === 'hid' ? HIDDEN_DASH : null, lines: [] });
      groups.get(k).lines.push(l);
    });
  }
  return [...groups.values()];
}

const ruleCache = new WeakMap(); // section -> {opts, res}

/**
 * Line rules (#335): opts.rules = {map, dataOf}, the layer standard of the DXF export (src/dxflayers.js), styles
 * each element's lines in SVG, PDF and the section window by the first rule that takes it: colour (nearest ACI),
 * weight (mm, else the dialog's), linetype and fill ("fill": false = none). Elements no rule takes keep their
 * class colour. Returns Map(cls -> [{kind: 'cut' | 'vis' | 'hid', stroke, fill, w, dash, loops, open}]).
 */
function ruleStyles(section, opts) {
  const c = ruleCache.get(section);
  if (c && c.rules === opts.rules && c.lw === opts.lw && c.fill === opts.fill) return c.res;
  const { map, dataOf } = opts.rules, lw = opts.lw ?? 0.35, res = new Map();
  const hexOf = (aci) => `#${aciColor(aci).toString(16).padStart(6, '0')}`;
  const dashOfLt = (lt) => (map.linetypes[lt]?.length ? map.linetypes[lt].map((x) => Math.abs(x) || 0.2) : null); // a dot (0) as 0.2 mm
  const FACTOR = { cut: 1, vis: 0.5, hid: 0.35 };
  let i = 0;
  for (const [cls, L] of section.layers) {
    const own = classColor(cls, i++), groups = new Map(), picked = new Map();
    const ruleOf = (ref) => {
      const k = ref ? `${ref.m.modelID}|${ref.id}` : '';
      if (!picked.has(k)) picked.set(k, map.rules[ruleIndex(map, cls, ref ? dataOf(ref) : null)] || null);
      return picked.get(k);
    };
    for (const [list, refs, kind, closed] of [[L.loops, L.loopRefs, 'cut', true], [L.open, L.openRefs, 'cut'], [L.vis, L.visRefs, 'vis'], [L.hid, L.hidRefs, 'hid']]) {
      (list || []).forEach((l, j) => {
        const r = ruleOf(refs?.[j]), st = r && { cut: r.cut, vis: r.visible, hid: r.hidden }[kind];
        const stroke = r ? hexOf((st || r.cut).aci) : own;
        const w = st?.weight ?? (r?.cut.weight ?? lw) * FACTOR[kind];
        const dash = st ? dashOfLt(st.ltype) : kind === 'hid' ? HIDDEN_DASH : null;
        const fill = kind === 'cut' && opts.fill && !r?.noFill ? tint(stroke, 0.75) : 'none';
        const key = `${kind}|${stroke}|${w}|${dash}|${fill}`;
        if (!groups.has(key)) groups.set(key, { kind, stroke, fill, w, dash, loops: [], open: [] });
        groups.get(key)[closed ? 'loops' : 'open'].push(l);
      });
    }
    res.set(cls, [...groups.values()]);
  }
  ruleCache.set(section, { rules: opts.rules, lw: opts.lw, fill: opts.fill, res });
  return res;
}

// --------------------------------------------------------------- writers
const f2 = (x) => (Math.round(x * 100) / 100).toString();

// Approximate Helvetica widths (em) – a little generous, so text never runs into the scale bar
const charW = (ch, bold) => {
  if (/[ilI.,:;!|'`]/.test(ch)) return 0.28;
  if (/[fjrt()\[\]\-/ ]/.test(ch)) return 0.36;
  if (/[mwMW]/.test(ch)) return bold ? 0.92 : 0.86;
  if (/[A-Z]/.test(ch)) return bold ? 0.74 : 0.70;
  return bold ? 0.6 : 0.56;
};
export const textW = (str, size, bold = false) => { let w = 0; for (const ch of str) w += charW(ch, bold); return w * size; };

/** Cuts text to a width, ending with '...'. */
export function fit(str, size, maxW, bold = false) {
  if (textW(str, size, bold) <= maxW) return str;
  let out = '';
  for (const ch of str) {
    if (textW(`${out}${ch}...`, size, bold) > maxW) break;
    out += ch;
  }
  return `${out}...`;
}

/** Wraps text into at most maxLines lines; breaks after ', ', ' ', '_' or '-'. */
function wrap(str, size, maxW, maxLines) {
  const tokens = str.split(/(?<=, |\s|_|-)/);
  const lines = [];
  let cur = '';
  for (const tk of tokens) {
    if (cur && textW(cur + tk, size) > maxW) {
      lines.push(cur.trimEnd());
      cur = '';
      if (lines.length === maxLines) break;
    }
    cur += tk;
  }
  if (lines.length < maxLines && cur) lines.push(cur.trimEnd());
  const used = lines.join('').replace(/\s/g, '').length;
  if (used < str.replace(/\s/g, '').length) lines[lines.length - 1] = fit(`${lines[lines.length - 1]} ...`, size, maxW);
  return lines.map((l) => fit(l, size, maxW));
}

const scaleText = (info, lay) => (info.exag && info.exag !== 1 ? `1:${lay.scale} / 1:${+(lay.scale / info.exag).toFixed(2)} (${info.exag}×)` : `1:${lay.scale}`);

/**
 * Text lines of the title block, fitted into the space left of the legend / scale bar:
 * [{text, size, bold, y}] with y relative to the top of the title block.
 */
function titleLines(info, lay, opts = {}) {
  const m = lay.margin;
  const step = niceBar(lay);
  const barLeft = lay.W - m - 4 * ((step * 1000) / lay.scale) - 10 - logoShift(lay);
  const legend = !opts.mono && !isModelColors(opts) && opts.legend !== false;
  const right = Math.min(barLeft, legend ? lay.W / 2 - 22 : barLeft) - 4;
  const maxW = Math.max(40, right - m);
  const sub = wrap(String(info.subtitle ?? ''), 3.2, maxW, 2);
  const lines = [{ text: fit(String(info.title ?? ''), 5, maxW, true), size: 5, bold: true, y: 7 }];
  sub.forEach((t, i) => lines.push({ text: t, size: 3.2, y: 11.8 + i * 3.8 }));
  lines.push({ text: fit(`${scaleText(info, lay)}  ·  ${info.date}  ·  Vispecta`, 3, maxW), size: 3, y: sub.length > 1 ? 20.2 : 18.5 });
  return lines;
}

/** SVG drawing (sizes in mm). opts: {fill, mono, background: {dataUrl}} */
export function toSvg(section, lay, info, opts) {
  const out = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${lay.W}mm" height="${lay.H}mm" viewBox="0 0 ${lay.W} ${lay.H}">`);
  out.push(`<rect x="0" y="0" width="${lay.W}" height="${lay.H}" fill="#fff"/>`);
  if (opts.background) {
    const bb = opts.background.box; // [x, y, w, h] in mm
    out.push(`<image x="${f2(bb[0])}" y="${f2(bb[1])}" width="${f2(bb[2])}" height="${f2(bb[3])}" opacity="0.55" preserveAspectRatio="none" xlink:href="${opts.background.dataUrl}"/>`);
  }
  let i = 0;
  const path = (poly, close) => `M${poly.map((p) => lay.map(p).map(f2).join(' ')).join('L')}${close ? 'Z' : ''}`;
  // a profile sheet at a fixed scale: the cut only inside the drawing area (#294)
  const clip = clipBox(section, lay);
  if (clip) out.push(`<clipPath id="drawing-area"><rect x="${f2(clip[0])}" y="${f2(clip[1])}" width="${f2(clip[2])}" height="${f2(clip[3])}"/></clipPath><g clip-path="url(#drawing-area)">`);
  out.push(marksSvg(section, lay, true));
  for (const g of projGroups(section, opts)) out.push(`<path class="projected" d="${g.lines.map((l) => path(l, false)).join('')}" fill="none" stroke="${g.color}" stroke-width="${f2(g.w)}" stroke-linecap="round"${g.dash ? ` stroke-dasharray="${g.dash.join(' ')}"` : ''}/>`);
  for (const [cls, L] of section.layers) {
    if (opts.rules) {
      // line rules (#335): one path per style
      out.push(`<g id="${escXml(cls)}" stroke-linejoin="round" stroke-linecap="round">`);
      for (const g of ruleStyles(section, opts).get(cls)) {
        if (g.kind !== 'cut') continue;
        const st = `stroke="${g.stroke}" stroke-width="${f2(g.w)}"${g.dash ? ` stroke-dasharray="${g.dash.join(' ')}"` : ''}`;
        if (g.loops.length) out.push(`<path d="${g.loops.map((l) => path(l, true)).join('')}" ${st} fill="${g.fill}" fill-rule="evenodd"/>`);
        if (g.open.length) out.push(`<path d="${g.open.map((l) => path(l, false)).join('')}" ${st} fill="none"/>`);
      }
      out.push('</g>');
      continue;
    }
    if (isModelColors(opts)) {
      // model colours: one path per colour, filled with the element colour and a darker outline
      out.push(`<g id="${escXml(cls)}" stroke-width="${opts.lw ?? 0.35}" stroke-linejoin="round" stroke-linecap="round">`);
      for (const [hex, g] of groupByColor(L, opts.colors)) {
        if (g.loops.length) out.push(`<path d="${g.loops.map((l) => path(l, true)).join('')}" stroke="${outline(hex)}" fill="${opts.fill ? hex : 'none'}" fill-rule="evenodd"/>`);
        if (g.open.length) out.push(`<path d="${g.open.map((l) => path(l, false)).join('')}" stroke="${outline(hex)}" fill="none"/>`);
      }
      out.push('</g>');
      continue;
    }
    const col = opts.mono ? '#000' : classColor(cls, i++);
    out.push(`<g id="${escXml(cls)}" stroke="${col}" stroke-width="${opts.lw ?? 0.35}" stroke-linejoin="round" stroke-linecap="round">`);
    if (L.loops.length) out.push(`<path d="${L.loops.map((l) => path(l, true)).join('')}" fill="${opts.fill ? (opts.mono ? '#d0d0d0' : tint(col, 0.75)) : 'none'}" fill-rule="evenodd"/>`);
    if (L.open.length) out.push(`<path d="${L.open.map((l) => path(l, false)).join('')}" fill="none"/>`);
    out.push('</g>');
  }
  // hatching of the cut faces (#50), one group per class
  if (opts.hatch) {
    const sp = (HATCH_MM * lay.scale) / 1000;
    for (const [cls, L] of section.layers) {
      const segs = hatchOf(cls, L.loops, L.loopRefs, sp);
      if (segs.length) out.push(`<path id="${escXml(cls)}_HATCH" d="${segs.map(([a, b]) => `M${lay.map(a).map(f2).join(' ')}L${lay.map(b).map(f2).join(' ')}`).join('')}" stroke="#333" stroke-width="${HATCH_W}" fill="none"/>`);
    }
  }
  if (section.cloud) {
    // point cloud dots (#27): small squares, 0.3 mm
    const d = 0.3;
    out.push('<g id="POINTCLOUD" stroke="none">');
    for (const g of section.cloud) {
      const parts = [];
      for (let k = 0; k < g.xy.length; k += 2) { const [x, y] = lay.map([g.xy[k], g.xy[k + 1]]); parts.push(`M${f2(x - d / 2)} ${f2(y - d / 2)}h${d}v${d}h-${d}z`); }
      out.push(`<path fill="${opts.mono ? '#000' : g.hex}" d="${parts.join('')}"/>`);
    }
    out.push('</g>');
  }
  if (clip) out.push('</g>');
  out.push(marksSvg(section, lay));
  // frame, title and scale bar
  const m = lay.margin;
  out.push(`<rect x="${m / 2}" y="${m / 2}" width="${lay.W - m}" height="${lay.H - m}" fill="none" stroke="#000" stroke-width="0.5"/>`);
  if (lay.titleX) out.push(`<g transform="translate(${f2(lay.titleX)} 0)">`);
  out.push(...titleSvg(section, lay.titleX ? { ...lay, W: lay.W - lay.titleX } : lay, info, opts));
  if (lay.titleX) out.push('</g>');
  out.push('</svg>');
  return out.join('\n');
}

// the title block of an SVG sheet; lay.W is the width it spans (less than the sheet's on tiles)
function titleSvg(section, lay, info, opts) {
  const m = lay.margin, out = [];
  const ty = lay.H - m / 2 - lay.title;
  out.push(`<line x1="${m / 2}" y1="${ty}" x2="${lay.W - m / 2}" y2="${ty}" stroke="#000" stroke-width="0.35"/>`);
  out.push(`<g font-family="Helvetica, Arial, sans-serif" fill="#000">${titleLines(info, lay, opts).map((l) => `<text x="${m}" y="${f2(ty + l.y)}" font-size="${l.size}"${l.bold ? ' font-weight="bold"' : ''}>${escXml(l.text)}</text>`).join('')}</g>`);
  const tm = titleMark(info, lay, opts);
  out.push(`<g><path d="M${tm.line.map((p) => p.map(f2).join(' ')).join('L')}" fill="none" stroke="#0C2A30" stroke-width="${f2(tm.w)}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${f2(tm.dot[0])}" cy="${f2(tm.dot[1])}" r="${f2(tm.dot[2])}" fill="#0A7A73"/></g>`);
  out.push(scaleBarSvg(lay, ty));
  out.push(legendSvg(section, lay, ty, opts));
  const lg = logoBox(lay);
  if (lg) out.push(`<image x="${f2(lg.box[0])}" y="${f2(lg.box[1])}" width="${f2(lg.box[2])}" height="${f2(lg.box[3])}" xlink:href="${lg.logo.dataUrl}"/>`);
  if (lay.fieldsH && opts.fields?.length) {
    const cells = fieldCells(lay, opts.fields);
    out.push(`<g font-family="Helvetica, Arial, sans-serif"><line x1="${m / 2}" y1="${f2(cells[0].y)}" x2="${lay.W - m / 2}" y2="${f2(cells[0].y)}" stroke="#000" stroke-width="0.25"/>${cells.map((c, i) => `${i ? `<line x1="${f2(c.x)}" y1="${f2(c.y)}" x2="${f2(c.x)}" y2="${f2(c.y + lay.fieldsH)}" stroke="#000" stroke-width="0.25"/>` : ''}<text x="${f2(c.x + 1.5)}" y="${f2(c.y + 2.6)}" font-size="1.9" fill="#555">${escXml(c.label)}</text><text x="${f2(c.x + 1.5)}" y="${f2(c.y + 6.6)}" font-size="3" font-weight="bold">${escXml(c.value)}</text>`).join('')}</g>`);
  }
  return out;
}

// the report logo (#339) at the right end of the title block; the scale bar and legend move left of it
function logoBox(lay) {
  const logo = reportLogo();
  if (!logo) return null;
  const free = lay.title - (lay.fieldsH || 0);
  const [w, hh] = logoSize(logo, 50, Math.min(14, free - 6));
  return { logo, box: [lay.W - lay.margin / 2 - 3 - w, lay.H - lay.margin / 2 - lay.title + (free - hh) / 2, w, hh] };
}
const logoShift = (lay) => { const l = logoBox(lay); return l ? l.box[2] + 2 : 0; };

function niceBar(lay) {
  const target = (60 * lay.scale) / 1000; // metres for ~60 mm on paper
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  return steps.find((s) => s * 4 >= target) || 1000;
}

function scaleBarSvg(lay, ty) {
  const step = niceBar(lay);
  const segMm = (step * 1000) / lay.scale;
  const x0 = lay.W - lay.margin - 4 * segMm - 10 - logoShift(lay), y = ty + 9;
  let s = '<g font-family="Helvetica, Arial, sans-serif" font-size="2.5">';
  for (let k = 0; k < 4; k++) s += `<rect x="${f2(x0 + k * segMm)}" y="${y}" width="${f2(segMm)}" height="2" fill="${k % 2 ? '#fff' : '#000'}" stroke="#000" stroke-width="0.2"/>`;
  for (let k = 0; k <= 4; k++) s += `<text x="${f2(x0 + k * segMm)}" y="${y + 6}" text-anchor="middle">${+(k * step).toFixed(2)}</text>`;
  s += `<text x="${f2(x0 + 4 * segMm + 3)}" y="${y + 2}">m</text></g>`;
  return s;
}

function legendSvg(section, lay, ty, opts) {
  if (opts.mono || isModelColors(opts)) return '';
  let s = '<g font-family="Helvetica, Arial, sans-serif" font-size="2.6">';
  let x = lay.W / 2 - 20, y = ty + 5;
  let i = 0;
  for (const [cls] of section.layers) {
    const col = classColor(cls, i++);
    s += `<rect x="${f2(x)}" y="${f2(y - 2)}" width="3" height="2.2" fill="${tint(col, 0.6)}" stroke="${col}" stroke-width="0.3"/><text x="${f2(x + 4.5)}" y="${f2(y)}">${escXml(cls)}</text>`;
    y += 3.6;
    if (y > ty + lay.title - (lay.fieldsH || 0) - 2) { y = ty + 5; x += 42; }
    if (x > lay.W - 110 - logoShift(lay)) break;
  }
  return `${s}</g>`;
}

/** Minimal PDF 1.4 with vector paths, Helvetica text and an optional JPEG background. */
/** An SVG sheet with the A4 tiles of its layout (#314) drawn over it as thin dashed lines, for the sheet view only. */
export function withTileLines(svg, lay) {
  if (!svg || !lay?.grid) return svg;
  const g = lay.grid, r = g.tiles.map((t) => `<rect x="${t.x}" y="${t.y}" width="${g.tw}" height="${g.th}"/>`).join('');
  return svg.replace(/<\/svg>\s*$/, `<g class="sv-tiles" fill="none" stroke="#1f6feb" stroke-width="0.3" stroke-dasharray="4 2">${r}</g></svg>`);
}

export function toPdf(section, lay, info, opts) {
  return toPdfPages([{ section, lay, info, opts }]);
}

/** Several drawings in one PDF, one page each: pages [{section, lay, info, opts}]. */
export function toPdfPages(pages) {
  const objs = [];
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(null); // pages, filled in below
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const pg of pages) {
    const { content, W, Hpt, img, logo } = pdfPage(pg.section, pg.lay, pg.info, pg.opts);
    if (pg.lay.grid) { tilePages(objs, kids, pg.lay.grid, content, Hpt, img, logo, `${pg.info?.title ?? ''}  ·  ${scaleText(pg.info || {}, pg.lay)}`); continue; }
    const pageNo = objs.length + 1;
    kids.push(`${pageNo} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${Hpt.toFixed(2)}] /Resources << ${pdfRes(img, logo, pageNo + 2)} >> /Contents ${pageNo + 1} 0 R >>`);
    objs.push({ dict: `<< /Length ${latin1Length(content)} >>`, stream: content });
    pushImages(objs, img, logo);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  return pdfBytes(objs, pages[0]?.info?.title);
}

// A tiled page (#311): the big page drawn once as a Form XObject, placed on every A4 sheet shifted and clipped to its print area,
// so the file does not grow with the number of sheets.
function tilePages(objs, kids, grid, content, Hpt, img, logo, label) {
  const k = 72 / 25.4;
  const formNo = objs.length + 1;
  const W = grid.W * k;
  objs.push({ dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 ${W.toFixed(2)} ${Hpt.toFixed(2)}] /Resources << ${pdfRes(img, logo, formNo + 1)} >> /Length ${latin1Length(content)} >>`, stream: content });
  pushImages(objs, img, logo);
  const m = grid.margin * k, tw = grid.tw * k, th = grid.th * k;
  if (grid.key) {
    const pageNo = objs.length + 1, [pw, ph] = grid.W >= grid.H ? PAPERS.A4 : [PAPERS.A4[1], PAPERS.A4[0]];
    kids.push(`${pageNo} 0 R`);
    const kp = keyPlan(grid, Hpt / k, label);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(pw * k).toFixed(2)} ${(ph * k).toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Fm1 ${formNo} 0 R >> >> /Contents ${pageNo + 1} 0 R >>`);
    objs.push({ dict: `<< /Length ${latin1Length(kp)} >>`, stream: kp });
  }
  for (const [i, t] of grid.tiles.entries()) {
    const pageNo = objs.length + 1;
    kids.push(`${pageNo} 0 R`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${tw.toFixed(2)} ${th.toFixed(2)}] /Resources << /Font << /F2 4 0 R >> /XObject << /Fm1 ${formNo} 0 R >> >> /Contents ${pageNo + 1} 0 R >>`);
    const tile = `q ${m.toFixed(2)} ${m.toFixed(2)} ${(tw - 2 * m).toFixed(2)} ${(th - 2 * m).toFixed(2)} re W n 1 0 0 1 ${(-t.x * k).toFixed(2)} ${(-(Hpt - (t.y + grid.th) * k)).toFixed(2)} cm /Fm1 Do Q\n${tileMarks(grid, t, i, label)}`;
    objs.push({ dict: `<< /Length ${latin1Length(tile)} >>`, stream: tile });
  }
}

/**
 * The key plan (#313): an A4 page (landscape for a wide grid) with the whole drawing (Fm1, H mm high) scaled to fit and
 * the grid on top, each cell between the trim lines named like its sheet with its number; sheets left out are grey.
 * grid.key {grid, note, empty}: texts, `{n}` in grid is the number of sheets printed.
 */
function keyPlan(grid, H, label) {
  const k = 72 / 25.4, [pw, ph] = grid.W >= grid.H ? PAPERS.A4 : [PAPERS.A4[1], PAPERS.A4[0]], m = 12, top = 36;
  const s = Math.min((pw - 2 * m) / grid.W, (ph - m - top) / H), ox = (pw - grid.W * s) / 2, oy = top;
  const P = (x, y) => `${(x * k).toFixed(2)} ${((ph - y) * k).toFixed(2)}`;
  const text = (x, y, size, str, bold = false) => `BT /${bold ? 'F2' : 'F1'} ${(size * k).toFixed(2)} Tf ${P(x, y)} Td (${pdfStr(str)}) Tj ET`;
  const { tw, th, overlap: ov, key } = grid, cols = Math.max(...grid.all.map((t) => t.col)), rows = Math.max(...grid.all.map((t) => t.row));
  const no = new Map(grid.tiles.map((t, i) => [t, i + 1])), w = pw - 2 * m;
  const c = [`q ${s.toFixed(4)} 0 0 ${s.toFixed(4)} ${(ox * k).toFixed(2)} ${((ph - oy - H * s) * k).toFixed(2)} cm /Fm1 Do Q`, `q ${(0.35 * k).toFixed(3)} w 0.122 0.435 0.922 RG`];
  for (const t of grid.all) {
    // the cell between the trim lines in the middle of the overlaps, so the cells meet without overlapping
    const x0 = t.x + (t.col ? ov / 2 : 0), x1 = t.x + tw - (t.col < cols ? ov / 2 : 0), y0 = t.y + (t.row ? ov / 2 : 0), y1 = t.y + th - (t.row < rows ? ov / 2 : 0);
    const [a, b, cw, ch] = [ox + x0 * s, oy + y0 * s, (x1 - x0) * s, (y1 - y0) * s], n = no.get(t);
    c.push(`${n ? '' : '0.85 g '}${P(a, b + ch)} ${(cw * k).toFixed(2)} ${(ch * k).toFixed(2)} re ${n ? 'S' : 'B'}`);
    const fs = Math.min(6, ch / 4, cw / 5), name = tileRef(t), sub = n ? `${n} / ${grid.tiles.length}` : '–';
    c.push(n ? '0.122 0.435 0.922 rg' : '0.5 g', text(a + (cw - textW(name, fs, true)) / 2, b + ch / 2, fs, name, true),
      text(a + (cw - textW(sub, fs * 0.6)) / 2, b + ch / 2 + fs * 0.9, fs * 0.6, sub));
  }
  const lines = [[label, 5, true], [key.grid.replace('{n}', grid.tiles.length), 3.2], [key.note, 3.2]];
  if (grid.tiles.length < grid.all.length) lines.push([key.empty, 3.2]);
  c.push('Q 0 0 0 rg', ...lines.map(([str, size, bold], i) => text(m, m + 2 + i * 5.5, size, fit(String(str ?? ''), size, w, bold), bold)));
  return c.join('\n');
}

/** A4 sheet name: column letter and row number, e.g. B3. */
export const tileRef = (t) => `${String.fromCharCode(65 + t.col)}${t.row + 1}`;

/**
 * The marks of one A4 sheet (#312), PDF operators in pt, all in its printer margin outside the drawing: on every edge that
 * joins a printed neighbour a trim line (in the middle of the overlap) with registration circles that land on the same
 * spot of both sheets, and the neighbour's name with an arrow; along the bottom the sheet's name, "n / total" and the label.
 */
function tileMarks(grid, t, i, label) {
  const k = 72 / 25.4, { tw, th, margin: m, overlap: ov } = grid;
  if (m < 2) return ''; // no printer margin to put them in
  const P = (x, y) => `${(x * k).toFixed(2)} ${((th - y) * k).toFixed(2)}`;
  const by = new Map(grid.tiles.map((q) => [`${q.col},${q.row}`, q]));
  const r = Math.min(1.5, m / 2 - 0.5), q = 0.5523 * r, fs = Math.min(2.2, m * 0.45);
  const circle = (cx, cy) => `${P(cx + r, cy)} m ${P(cx + r, cy - q)} ${P(cx + q, cy - r)} ${P(cx, cy - r)} c ${P(cx - q, cy - r)} ${P(cx - r, cy - q)} ${P(cx - r, cy)} c ${P(cx - r, cy + q)} ${P(cx - q, cy + r)} ${P(cx, cy + r)} c ${P(cx + q, cy + r)} ${P(cx + r, cy + q)} ${P(cx + r, cy)} c S`;
  const text = (x, y, s, rot = false) => `BT /F2 ${(fs * k).toFixed(2)} Tf ${rot ? '0 1 -1 0' : '1 0 0 1'} ${P(x, y)} Tm (${pdfStr(s)}) Tj ET`;
  const c = [`q 0 0 0 RG 0 0 0 rg ${(0.18 * k).toFixed(3)} w 0 J`];
  // [dx, dy] towards the neighbour; the trim line, its two registration points and where the neighbour's name goes
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const n = by.get(`${t.col + dx},${t.row + dy}`);
    if (!n) continue;
    const name = tileRef(n), w = textW(name, fs, true), a = 0.9; // arrow half size
    if (dx) {
      const x = dx < 0 ? ov / 2 : tw - ov / 2, ex = dx < 0 ? m / 2 : tw - m / 2, cy = th / 2;
      c.push(`${P(x, 0)} m ${P(x, m)} l ${P(x, th - m)} m ${P(x, th)} l S`, circle(x, m / 2), circle(x, th - m / 2));
      c.push(`${P(ex + dx * a, cy - w / 2 - 2)} m ${P(ex - dx * a, cy - w / 2 - 2 - a)} l ${P(ex - dx * a, cy - w / 2 - 2 + a)} l f`, text(ex + fs * 0.35, cy + w / 2, name, true));
    } else {
      const y = dy < 0 ? ov / 2 : th - ov / 2, ey = dy < 0 ? m / 2 : th - m / 2, cx = tw / 2;
      c.push(`${P(0, y)} m ${P(m, y)} l ${P(tw - m, y)} m ${P(tw, y)} l S`, circle(m / 2, y), circle(tw - m / 2, y));
      c.push(`${P(cx - w / 2 - 2, ey + dy * a)} m ${P(cx - w / 2 - 2 - a, ey - dy * a)} l ${P(cx - w / 2 - 2 + a, ey - dy * a)} l f`, text(cx - w / 2, ey + fs * 0.35, name));
    }
  }
  const x0 = Math.max(m, ov / 2) + 3;
  c.push(text(x0, th - m / 2 + fs * 0.35, fit(`${tileRef(t)}  ·  ${i + 1} / ${grid.tiles.length}  ·  ${label}`, fs, tw / 2 - 8 - x0, true)), 'Q');
  return c.join('\n');
}

// the resources of a page or form: the fonts, the background (Im1) and the logo (Im2), whose objects follow from number `at` on
function pdfRes(img, logo, at) {
  const xo = [img && `/Im1 ${at} 0 R`, logo && `/Im2 ${at + (img ? 1 : 0)} 0 R`].filter(Boolean);
  return `/Font << /F1 3 0 R /F2 4 0 R >>${xo.length ? ` /XObject << ${xo.join(' ')} >>` : ''}${img ? ' /ExtGState << /GS1 << /ca 0.55 >> >>' : ''}`;
}
export const jpegObj = (img) => ({ dict: `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>`, bin: img.bytes });
function pushImages(objs, img, logo) {
  if (img) objs.push(jpegObj(img));
  if (logo) objs.push(jpegObj(logo));
}

function pdfPage(section, lay, info, opts) {
  const k = 72 / 25.4; // mm -> pt
  const Hpt = lay.H * k;
  const P = (x, y) => `${(x * k).toFixed(2)} ${(Hpt - y * k).toFixed(2)}`;
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `${(((n >> 16) & 255) / 255).toFixed(3)} ${(((n >> 8) & 255) / 255).toFixed(3)} ${((n & 255) / 255).toFixed(3)}`; };
  const c = [];
  c.push('1 J 1 j');
  if (opts.background?.jpeg) {
    const [bx, by, bw, bh] = opts.background.box;
    c.push(`q /GS1 gs ${(bw * k).toFixed(2)} 0 0 ${(bh * k).toFixed(2)} ${(bx * k).toFixed(2)} ${(Hpt - (by + bh) * k).toFixed(2)} cm /Im1 Do Q`);
  }
  let i = 0;
  const clip = clipBox(section, lay);
  if (clip) c.push(`q ${P(clip[0], clip[1] + clip[3])} ${(clip[2] * k).toFixed(2)} ${(clip[3] * k).toFixed(2)} re W n`);
  for (const x of marksPdf(section, lay, P, k, rgb, true)) c.push(x); // silhouettes: one per element, can pass the ~120k of push(...x)
  for (const g of projGroups(section, opts)) {
    c.push(`q ${rgb(g.color)} RG ${(g.w * k).toFixed(3)} w ${g.dash ? `[${g.dash.map((v) => (v * k).toFixed(2)).join(' ')}] 0 d` : ''}`);
    for (const l of g.lines) { const pts = l.map((p) => lay.map(p)); c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} S`); }
    c.push('Q');
  }
  for (const [cls, L] of section.layers) {
    if (opts.rules) {
      // line rules (#335): fill and stroke per style
      for (const g of ruleStyles(section, opts).get(cls)) {
        if (g.kind !== 'cut') continue;
        c.push(`q ${rgb(g.stroke)} RG ${g.fill !== 'none' ? `${rgb(g.fill)} rg ` : ''}${(g.w * k).toFixed(3)} w ${g.dash ? `[${g.dash.map((v) => (v * k).toFixed(2)).join(' ')}] 0 d` : ''}`);
        for (const l of g.loops) { const pts = l.map((p) => lay.map(p)); c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} h ${g.fill !== 'none' ? 'B*' : 'S'}`); }
        for (const l of g.open) { const pts = l.map((p) => lay.map(p)); c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} S`); }
        c.push('Q');
      }
      continue;
    }
    if (isModelColors(opts)) {
      c.push(`${((opts.lw ?? 0.35) * k).toFixed(3)} w`);
      for (const [hex, g] of groupByColor(L, opts.colors)) {
        c.push(`${rgb(outline(hex))} RG ${rgb(hex)} rg`);
        for (const l of g.loops) {
          const pts = l.map((p) => lay.map(p));
          c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} h ${opts.fill ? 'B*' : 'S'}`);
        }
        for (const l of g.open) {
          const pts = l.map((p) => lay.map(p));
          c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} S`);
        }
      }
      continue;
    }
    const col = opts.mono ? '#000000' : classColor(cls, i++);
    const fillCol = opts.mono ? '#d0d0d0' : tint(col, 0.75);
    c.push(`${rgb(col)} RG ${rgb(fillCol)} rg ${((opts.lw ?? 0.35) * k).toFixed(3)} w`);
    for (const l of L.loops) {
      const pts = l.map((p) => lay.map(p));
      c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} h ${opts.fill ? 'B*' : 'S'}`);
    }
    for (const l of L.open) {
      const pts = l.map((p) => lay.map(p));
      c.push(`${P(...pts[0])} m ${pts.slice(1).map((p) => `${P(...p)} l`).join(' ')} S`);
    }
  }
  // hatching of the cut faces (#50)
  if (opts.hatch) {
    const sp = (HATCH_MM * lay.scale) / 1000;
    c.push(`q 0.2 0.2 0.2 RG ${(HATCH_W * k).toFixed(3)} w`);
    for (const [cls, L] of section.layers) {
      for (const [a, b] of hatchOf(cls, L.loops, L.loopRefs, sp)) c.push(`${P(...lay.map(a))} m ${P(...lay.map(b))} l S`);
    }
    c.push('Q');
  }
  if (section.cloud) {
    // point cloud dots (#27): small filled squares, 0.3 mm
    const d = 0.3 * k;
    for (const g of section.cloud) {
      const parts = [`${rgb(opts.mono ? '#000000' : g.hex)} rg`];
      for (let q = 0; q < g.xy.length; q += 2) { const [x, y] = lay.map([g.xy[q], g.xy[q + 1]]); parts.push(`${(x * k - d / 2).toFixed(2)} ${(Hpt - y * k - d / 2).toFixed(2)} ${d.toFixed(2)} ${d.toFixed(2)} re`); }
      parts.push('f');
      c.push(parts.join(' '));
    }
  }
  if (clip) c.push('Q');
  for (const x of marksPdf(section, lay, P, k, rgb)) c.push(x);
  // a drawing placed on a sheet (#338): no frame and no title block of its own
  if (opts.bare) return { content: c.join('\n'), W: (lay.W * k).toFixed(2), Hpt, img: null, logo: null };
  const m = lay.margin;
  c.push(`0 0 0 RG ${(0.5 * k).toFixed(3)} w ${P(m / 2, lay.H - m / 2)} ${((lay.W - m) * k).toFixed(2)} ${((lay.H - m) * k).toFixed(2)} re S`);
  // the title block, on tiles moved right onto the bottom-right sheet (#312) and as wide as the rest of the sheet
  const tl = lay.titleX ? { ...lay, W: lay.W - lay.titleX } : lay;
  const ty = lay.H - m / 2 - lay.title;
  if (lay.titleX) c.push(`q 1 0 0 1 ${(lay.titleX * k).toFixed(2)} 0 cm`);
  c.push(`${(0.35 * k).toFixed(3)} w ${P(m / 2, ty)} m ${P(tl.W - m / 2, ty)} l S`);
  const text = (x, y, size, s, bold = false) => `BT /${bold ? 'F2' : 'F1'} ${(size * k).toFixed(2)} Tf ${P(x, y)} Td (${pdfStr(s)}) Tj ET`;
  // the PDF has no class legend, so the title may use the space up to the scale bar
  c.push('0 0 0 rg', ...titleLines(info, tl, { ...opts, legend: false }).map((l) => text(m, ty + l.y, l.size, l.text, l.bold)));
  // the mark after the last title line: the profile and its point (circle from four Béziers)
  const tm = titleMark(info, tl, { ...opts, legend: false });
  c.push(`q 0.047 0.165 0.188 RG ${(tm.w * k).toFixed(3)} w 1 J 1 j ${P(...tm.line[0])} m ${tm.line.slice(1).map((q) => `${P(...q)} l`).join(' ')} S Q`);
  {
    const [cx, cy, r] = tm.dot, q = 0.5523 * r;
    c.push(`q 0.055 0.549 0.518 rg ${P(cx + r, cy)} m ${P(cx + r, cy - q)} ${P(cx + q, cy - r)} ${P(cx, cy - r)} c ${P(cx - q, cy - r)} ${P(cx - r, cy - q)} ${P(cx - r, cy)} c ${P(cx - r, cy + q)} ${P(cx - q, cy + r)} ${P(cx, cy + r)} c ${P(cx + q, cy + r)} ${P(cx + r, cy + q)} ${P(cx + r, cy)} c f Q`);
  }
  // scale bar
  const step = niceBar(tl);
  const segMm = (step * 1000) / tl.scale;
  const x0 = tl.W - tl.margin - 4 * segMm - 10 - logoShift(tl), y = ty + 9;
  for (let q = 0; q < 4; q++) c.push(`${q % 2 ? '1 1 1' : '0 0 0'} rg ${(0.2 * k).toFixed(3)} w ${P(x0 + q * segMm, y + 2)} ${(segMm * k).toFixed(2)} ${(2 * k).toFixed(2)} re B`);
  c.push('0 0 0 rg');
  for (let q = 0; q <= 4; q++) c.push(text(x0 + q * segMm - 1, y + 6, 2.5, `${+(q * step).toFixed(2)}`));
  c.push(text(x0 + 4 * segMm + 3, y + 2, 2.5, 'm'));
  if (tl.fieldsH && opts.fields?.length) {
    const cells = fieldCells(tl, opts.fields);
    c.push(`0 0 0 RG ${(0.25 * k).toFixed(3)} w ${P(m / 2, cells[0].y)} m ${P(tl.W - m / 2, cells[0].y)} l S`);
    for (const [i, cl] of cells.entries()) {
      if (i) c.push(`${P(cl.x, cl.y)} m ${P(cl.x, cl.y + tl.fieldsH)} l S`);
      c.push('0.333 0.333 0.333 rg', text(cl.x + 1.5, cl.y + 2.6, 1.9, cl.label), '0 0 0 rg', text(cl.x + 1.5, cl.y + 6.6, 3, cl.value, true));
    }
  }
  const lg = logoBox(tl);
  if (lg) { const [lx, ly, lw, lh] = lg.box; c.push(`q ${(lw * k).toFixed(2)} 0 0 ${(lh * k).toFixed(2)} ${(lx * k).toFixed(2)} ${(Hpt - (ly + lh) * k).toFixed(2)} cm /Im2 Do Q`); }
  if (lay.titleX) c.push('Q');
  const content = c.join('\n');
  return { content, W: (lay.W * k).toFixed(2), Hpt, img: opts.background?.jpeg || null, logo: lg?.logo.jpeg || null };
}

/**
 * A drawing for a sheet (#338): the section at a fixed scale with 3 mm around it and room for its annotation band,
 * as PDF operators in its own box. -> {w, h} in mm and content in pt with (0, 0) at the box's bottom left.
 */
export function drawingForm(section, scale, opts) {
  const b = section.bounds, pad = 3, padT = section.padTopMm || 0, padB = section.padBottomMm || 0;
  const dw = (Math.max(b.maxX - b.minX, 0.01) * 1000) / scale, dh = (Math.max(b.maxY - b.minY, 0.01) * 1000) / scale;
  const lay = { W: dw + 2 * pad, H: dh + 2 * pad + padT + padB, scale, margin: 0, title: 0, fieldsH: 0, fits: true,
    map: (p) => [pad + ((p[0] - b.minX) * 1000) / scale, pad + padT + ((b.maxY - p[1]) * 1000) / scale] };
  return { w: lay.W, h: lay.H, content: pdfPage(section, lay, {}, { ...opts, background: null, bare: true }).content };
}

export function pdfBytes(objs, title, version = '1.4') {
  const parts = [];
  let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? latin1(x) : x; parts.push(b); len += b.length; };
  push(`%PDF-${version}\n%\xE2\xE3\xCF\xD3\n`);
  const offsets = [];
  objs.forEach((o, idx) => {
    offsets.push(len);
    if (typeof o === 'string') push(`${idx + 1} 0 obj\n${o}\nendobj\n`);
    else {
      push(`${idx + 1} 0 obj\n${o.dict}\nstream\n`);
      push(o.bin || o.stream);
      push('\nendstream\nendobj\n');
    }
  });
  const xref = len;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Producer (Vispecta) /Title (${pdfStr(String(title ?? '').replace(/[–—]/g, '-').replace(/[^\x20-\xff]/g, '?'))}) >> >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const WIN = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
export function pdfStr(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    let code = WIN[ch] ?? ch.charCodeAt(0);
    if (code > 255) code = 63; // '?'
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return out;
}
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; }
const latin1Length = (s) => s.length;

/**
 * DXF (R12, ASCII) with one layer per IFC class. Coordinates in metres.
 * opts (#337): layerMap (parseLayerMap) with dataOf(ref) -> the element's property row, puts elements and
 * annotation on the office's layers; blocks: one block per element, inserted on its layer; simplify: tolerance (m).
 */
export function toDxf(section, info, opts = {}) {
  const L = [];
  const g = (code, val) => { L.push(String(code), String(val)); };
  const layerName = (cls) => cls.replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase();
  const aci = [1, 5, 3, 6, 30, 4, 140, 40, 160, 210];
  const map = opts.layerMap || null, tol = opts.simplify > 0 ? opts.simplify : 0;
  // annotation sized for the chosen scale (as on paper), else about 1:100 (#50)
  const dxfMarks = allMarks(section, opts.scale ? { scale: opts.scale, map: (p) => p } : null);
  const hatchSp = opts.hatch ? (HATCH_MM * (opts.scale || 100)) / 1000 : 0;
  // layer colours (AutoCAD colour index): band 7, points 4, slopes 3, dimensions 5, axis/marks 1, hatch 8
  const MARK_ACI = { PROFILE_SILHOUETTE: 8, ANNOTATION_BAND: 7, ANNOTATION_POINTS: 4, ANNOTATION_SLOPES: 3, DIMENSIONS: 5, LABELS: 7, ALIGNMENT_AXIS: 1, OFFSET_LINES: 6, SECTION_MARKS: 1, CONTOURS: 32, SOIL_LABELS: 7 };
  const layerDefs = new Map(); // name -> [aci, linetype], in the order of the LAYER table
  const def = (name, c, lt = 'CONTINUOUS') => { if (!layerDefs.has(name)) layerDefs.set(name, [c, lt]); return name; };
  const markStyle = (ml) => map?.annotations[ml] || map?.annotations['*'];
  const ML = (ml) => markStyle(ml)?.layer || ml;
  // the elements' lines: one group per class, or with a mapping or blocks one per element (its rule decides the layers)
  const groups = [];
  const byKey = new Map();
  [...section.layers].forEach(([cls, Lr], ci) => {
    const cut = { layer: layerName(cls), aci: aci[ci % aci.length], ltype: 'CONTINUOUS' }, fill = { layer: `${layerName(cls)}_HATCH`, aci: 8, ltype: 'CONTINUOUS' };
    const add = (list, refs, kind) => (list || []).forEach((l, k) => {
      const ref = (map || opts.blocks) ? refs?.[k] : null;
      const key = ref ? `${ref.m.modelID}|${ref.id}` : cls;
      if (!byKey.has(key)) {
        const r = map ? ruleIndex(map, cls, ref && opts.dataOf ? opts.dataOf(ref) : null) : -1;
        const c = r >= 0 ? map.rules[r].cut : cut;
        // the edges behind the cut (#335) on layers of their own, seen and hidden
        const gr = { cls, ref, loops: [], open: [], vis: [], hid: [], cut: c, fill: r >= 0 ? map.rules[r].fill : fill,
          visL: (r >= 0 && map.rules[r].visible) || { layer: `${c.layer}_VISIBLE`.slice(0, 31), aci: c.aci, ltype: 'CONTINUOUS' },
          hidL: (r >= 0 && map.rules[r].hidden) || { layer: `${c.layer}_HIDDEN`.slice(0, 31), aci: c.aci, ltype: 'HIDDEN' } };
        byKey.set(key, gr); groups.push(gr);
      }
      byKey.get(key)[kind].push(tol ? simplifyLine(l, tol, kind === 'loops') : l);
      if (kind === 'loops') (byKey.get(key).loopRefs ||= []).push(refs?.[k]);
    });
    add(Lr.loops, Lr.loopRefs, 'loops');
    add(Lr.open, Lr.openRefs, 'open');
    add(Lr.vis, Lr.visRefs, 'vis');
    add(Lr.hid, Lr.hidRefs, 'hid');
  });
  for (const gr of groups) gr.hatch = hatchSp ? hatchOf(gr.cls, gr.loops, gr.loopRefs, hatchSp) : [];
  const markLayers = [...new Set(dxfMarks.map((mk) => mk.layer || 'ANNOTATION'))];
  if (section.cloud) def('POINTCLOUD', 8);
  def('0', 7);
  for (const ml of markLayers) { const s = markStyle(ml); def(ML(ml), s ? s.aci : MARK_ACI[ml] ?? 1, s?.ltype); }
  for (const gr of groups) if (gr.hatch.length) def(gr.fill.layer, gr.fill.aci, gr.fill.ltype);
  for (const gr of groups) if (gr.loops.length || gr.open.length || (opts.blocks && gr.ref)) def(gr.cut.layer, gr.cut.aci, gr.cut.ltype);
  for (const gr of groups) if (gr.vis.length) def(gr.visL.layer, gr.visL.aci, gr.visL.ltype);
  for (const gr of groups) if (gr.hid.length) def(gr.hidL.layer, gr.hidL.aci, gr.hidL.ltype);
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$EXTMIN'); g(10, section.bounds.minX); g(20, section.bounds.minY);
  g(9, '$EXTMAX'); g(10, section.bounds.maxX); g(20, section.bounds.maxY);
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  const lts = map?.linetypes || LINETYPES;
  if (map || groups.some((gr) => gr.hid.length)) {
    // the linetypes the layers use, their dashes scaled from mm on paper to metres
    const used = [...new Set(['CONTINUOUS', ...[...layerDefs.values()].map(([, lt]) => lt)])];
    const k = (opts.scale || 100) / 1000;
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, used.length);
    for (const lt of used) {
      const d = lts[lt] || [];
      g(0, 'LTYPE'); g(2, lt); g(70, 0); g(3, lt === 'CONTINUOUS' ? 'Solid line' : lt); g(72, 65); g(73, d.length);
      g(40, (d.reduce((s, x) => s + Math.abs(x), 0) * k).toFixed(5));
      for (const x of d) g(49, (x * k).toFixed(5));
    }
    g(0, 'ENDTAB');
  }
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layerDefs.size);
  for (const [name, [c, lt]] of layerDefs) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, c); g(6, lt); }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  const poly = (layer, pts, closed) => {
    g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(70, closed ? 1 : 0);
    for (const p of pts) { g(0, 'VERTEX'); g(8, layer); g(10, p[0].toFixed(5)); g(20, p[1].toFixed(5)); g(30, 0); }
    g(0, 'SEQEND'); g(8, layer);
  };
  // DXF text is ASCII; other characters (‰, æøå, ·) are written as \U+XXXX, which CAD programs read
  const ascii = (x) => String(x).replace(/[–—]/g, '-').replace(/[^\x20-\x7E]/gu, (c) => `\\U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
  // metres per paper mm: the chosen scale, else about 1/300 of the drawing's size
  const bb = section.bounds, kmm = opts.scale ? opts.scale / 1000 : Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) / 300;
  const writeMark = (mk) => {
    const ln = ML(mk.layer || 'ANNOTATION');
    if (mk.line) poly(ln, mk.line, !!mk.closed);
    else if (mk.arrow) {
      const sz = (mk.size ?? 5) * kmm;
      const [vx, vy] = mk.dir, L = Math.hypot(vx, vy) || 1, ux = vx / L, uy = vy / L;
      const a0 = mk.tip ? [mk.arrow[0] - ux * sz, mk.arrow[1] - uy * sz] : mk.arrow;
      const tip = [a0[0] + ux * sz, a0[1] + uy * sz], base = [a0[0] + ux * sz * 0.55, a0[1] + uy * sz * 0.55];
      poly(ln, [a0, base], false);
      poly(ln, [tip, [base[0] - uy * sz * 0.28, base[1] + ux * sz * 0.28], [base[0] + uy * sz * 0.28, base[1] - ux * sz * 0.28]], true);
    } else if (mk.text !== undefined) {
      const h = mk.dxfH ?? (mk.size ?? 3) * kmm;
      // dx / dy are paper mm (y down) as on the sheets, so texts at one point (station and height) don't overlap
      const x = mk.at[0] + (mk.dx || 0) * kmm, y = mk.at[1] - (mk.dy || 0) * kmm;
      g(0, 'TEXT'); g(8, ln); g(10, x); g(20, y); g(40, h.toFixed(4));
      if (mk.rot) g(50, mk.rot.toFixed(2));
      if (mk.anchor === 'middle' || mk.anchor === 'end') { g(72, mk.anchor === 'middle' ? 1 : 2); g(11, x); g(21, y); }
      g(1, ascii(mk.text));
    }
  };
  // an element's lines; in a block on layer 0, so they take the layer of the INSERT
  const hatchLines = (ln, segs) => { for (const [a, b] of segs) { g(0, 'LINE'); g(8, ln); g(10, a[0].toFixed(5)); g(20, a[1].toFixed(5)); g(30, 0); g(11, b[0].toFixed(5)); g(21, b[1].toFixed(5)); g(31, 0); } };
  const elementLines = (gr, ln) => { for (const l of gr.loops) poly(ln, l, true); for (const l of gr.open) poly(ln, l, false); };
  const projLines = (gr) => { for (const l of gr.vis) poly(gr.visL.layer, l, false); for (const l of gr.hid) poly(gr.hidL.layer, l, false); };
  const blocks = opts.blocks ? groups.filter((gr) => gr.ref) : [];
  // dimensions added by hand (#336): DIMENSION entities, each drawn by an anonymous block of its lines and text
  const dimGroups = new Map(); // dimId -> {dxf, marks}
  for (const mk of dxfMarks) {
    if (mk.dimId === undefined) continue;
    if (!dimGroups.has(mk.dimId)) dimGroups.set(mk.dimId, { dxf: null, marks: [] });
    if (mk.dxf) dimGroups.get(mk.dimId).dxf = mk.dxf; else dimGroups.get(mk.dimId).marks.push(mk);
  }
  const dims = [...dimGroups.values()].filter((d) => d.dxf);
  const DL = ML('DIMENSIONS');
  g(0, 'SECTION'); g(2, 'BLOCKS');
  dims.forEach((d, i) => {
    d.name = `*D${i + 1}`;
    g(0, 'BLOCK'); g(8, DL); g(2, d.name); g(70, 1); g(10, 0); g(20, 0); g(30, 0); g(3, d.name);
    for (const mk of d.marks) writeMark(mk);
    g(0, 'ENDBLK'); g(8, DL);
  });
  // one block per element (#337), named by its class and a number
  blocks.forEach((gr, i) => {
    gr.block = `${layerName(gr.cls).slice(0, 22)}_${i + 1}`;
    g(0, 'BLOCK'); g(8, '0'); g(2, gr.block); g(70, 0); g(10, 0); g(20, 0); g(30, 0); g(3, gr.block);
    elementLines(gr, '0');
    hatchLines(gr.fill.layer, gr.hatch);
    projLines(gr);
    g(0, 'ENDBLK'); g(8, '0');
  });
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const gr of groups) {
    if (gr.block) { g(0, 'INSERT'); g(8, gr.cut.layer); g(2, gr.block); g(10, 0); g(20, 0); g(30, 0); } else elementLines(gr, gr.cut.layer);
  }
  // hatching (#50): lines on a layer of its own per class, so it can be switched off
  for (const gr of groups) if (!gr.block) { hatchLines(gr.fill.layer, gr.hatch); projLines(gr); }
  // point cloud dots (#27)
  for (const pg of section.cloud || []) for (let q = 0; q < pg.xy.length; q += 2) { g(0, 'POINT'); g(8, 'POINTCLOUD'); g(10, pg.xy[q].toFixed(4)); g(20, pg.xy[q + 1].toFixed(4)); g(30, 0); }
  for (const mk of dxfMarks) if (!dimGroups.get(mk.dimId)?.dxf) writeMark(mk);
  const xy = (c, p) => { g(c, p[0].toFixed(5)); g(c + 10, p[1].toFixed(5)); g(c + 20, 0); };
  for (const d of dims) {
    const x = d.dxf, txt = d.marks.find((mk) => mk.text !== undefined)?.text;
    // types: 0 rotated (horizontal / vertical), 1 aligned, 4 radius, 5 angular 3-point, 6 ordinate (y)
    const type = { aligned: 1, horizontal: 0, vertical: 0, radius: 4, angle: 5, level: 6 }[x.type];
    g(0, 'DIMENSION'); g(8, DL); g(2, d.name);
    xy(10, x.def); xy(11, x.mid); g(70, type);
    if (txt) g(1, ascii(txt));
    if (type <= 1 || type >= 5) { xy(13, x.p1); xy(14, x.p2); }
    if (type === 0) g(50, x.rot);
    if (type === 4) { xy(15, x.p1); g(40, 0); }
    if (type === 5) xy(15, x.vertex);
  }
  g(0, 'TEXT'); g(8, '0'); g(10, section.bounds.minX); g(20, section.bounds.minY - 1); g(40, 0.25); g(1, ascii(`${info.title} - ${info.subtitle}`));
  if (opts.fields?.length) { g(0, 'TEXT'); g(8, '0'); g(10, section.bounds.minX); g(20, section.bounds.minY - 1.5); g(40, 0.25); g(1, ascii(opts.fields.map((f) => `${f.label}: ${f.value}`).join('  |  '))); }
  g(0, 'ENDSEC'); g(0, 'EOF');
  return L.join('\r\n');
}

/**
 * Renders the view behind the cut as an image for the drawing background.
 * Returns {dataUrl, jpeg: {bytes, width, height}, box: [x, y, w, h] mm} or null.
 */
export function renderBackground(viewer, section, lay) {
  const ax = section.axes;
  const b = section.bounds;
  if (!Number.isFinite(b.minX)) return null;
  // corners of the drawing area in world coordinates
  const pxPerMm = 6;
  const [x0, y0] = lay.map([b.minX, b.maxY]);
  const [x1, y1] = lay.map([b.maxX, b.minY]);
  const wMm = x1 - x0, hMm = y1 - y0;
  const w = Math.min(4096, Math.max(64, Math.round(wMm * pxPerMm))), hgt = Math.min(4096, Math.max(64, Math.round(hMm * pxPerMm)));
  const wM = b.maxX - b.minX, hM = b.maxY - b.minY;
  // centre of the drawing in world coordinates
  let center;
  if (ax.horizontal) {
    const c2 = viewer.fromIfc((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, 0);
    center = ax.origin.clone().add(c2.clone().sub(ax.origin).projectOnPlane(ax.n));
  } else {
    const ref = viewer.fromIfc(0, 0, (b.minY + b.maxY) / 2);
    center = ax.origin.clone().addScaledVector(ax.right, (b.minX + b.maxX) / 2);
    center.add(ax.up.clone().multiplyScalar(ref.clone().sub(center).dot(ax.up)));
  }
  const cam = new THREE.OrthographicCamera(-wM / 2, wM / 2, hM / 2, -hM / 2, 0.01, viewer.sceneRadius * 8 + 100);
  cam.position.copy(center).addScaledVector(ax.n, -0.001);
  cam.up.copy(ax.up);
  cam.lookAt(center.clone().add(ax.n));
  cam.updateMatrixWorld();
  const r = viewer.renderer;
  const target = new THREE.WebGLRenderTarget(w, hgt, { samples: 4 });
  const prevClear = r.getClearAlpha();
  const prevColor = r.getClearColor(new THREE.Color());
  r.setClearColor(0xffffff, 1);
  r.setRenderTarget(target);
  r.render(viewer.scene, cam);
  const px = new Uint8Array(w * hgt * 4);
  r.readRenderTargetPixels(target, 0, 0, w, hgt, px);
  r.setRenderTarget(null);
  r.setClearColor(prevColor, prevClear);
  target.dispose();
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = hgt;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(w, hgt);
  for (let yy = 0; yy < hgt; yy++) imgData.data.set(px.subarray((hgt - 1 - yy) * w * 4, (hgt - yy) * w * 4), yy * w * 4);
  ctx.putImageData(imgData, 0, 0);
  const jpgUrl = canvas.toDataURL('image/jpeg', 0.85);
  const bin = atob(jpgUrl.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let q = 0; q < bin.length; q++) bytes[q] = bin.charCodeAt(q);
  return { dataUrl: canvas.toDataURL('image/png'), jpeg: { bytes, width: w, height: hgt }, box: [x0, y0, wMm, hMm] };
}

/**
 * Paths of a section for a live view, in drawing metres with y up (the caller flips y):
 * [{d, fill, stroke}] grouped by colour. opts like the writers ({colors, fill, mono}).
 */
export function sectionPaths(section, opts = { colors: 'shown', fill: true }) {
  const path = (poly, close) => `M${poly.map((p) => `${p[0].toFixed(4)} ${(-p[1]).toFixed(4)}`).join('L')}${close ? 'Z' : ''}`;
  // the projected edges (#335) first, so the cut is drawn over them
  const out = projGroups(section, opts).map((g) => ({ d: g.lines.map((l) => path(l, false)).join(''), fill: 'none', stroke: g.color, proj: g.dash ? 'hid' : 'vis' }));
  let i = 0;
  for (const [cls, L] of section.layers) {
    if (opts.rules) {
      for (const g of ruleStyles(section, opts).get(cls)) {
        if (g.kind !== 'cut') continue;
        if (g.loops.length) out.push({ d: g.loops.map((l) => path(l, true)).join(''), fill: g.fill, stroke: g.stroke, cls });
        if (g.open.length) out.push({ d: g.open.map((l) => path(l, false)).join(''), fill: 'none', stroke: g.stroke });
      }
      continue;
    }
    if (isModelColors(opts)) {
      for (const [hex, g] of groupByColor(L, opts.colors)) {
        if (g.loops.length) out.push({ d: g.loops.map((l) => path(l, true)).join(''), fill: opts.fill ? hex : 'none', stroke: outline(hex), cls });
        if (g.open.length) out.push({ d: g.open.map((l) => path(l, false)).join(''), fill: 'none', stroke: outline(hex) });
      }
      continue;
    }
    const col = opts.mono ? '#000000' : classColor(cls, i++);
    if (L.loops?.length) out.push({ d: L.loops.map((l) => path(l, true)).join(''), fill: opts.fill ? (opts.mono ? '#d0d0d0' : tint(col, 0.75)) : 'none', stroke: col, cls });
    if (L.open?.length) out.push({ d: L.open.map((l) => path(l, false)).join(''), fill: 'none', stroke: col });
  }
  return out;
}
