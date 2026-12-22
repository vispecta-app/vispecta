// Clash detection (#144): set A against set B, as Navisworks' Clash Detective and Solibri do it.
//   hard      – the elements intersect (or one lies inside the other); clashes whose overlap is
//               under the tolerance are left out (touching, small overlaps that are accepted)
//   clearance – the elements come closer than the buffer (hard clashes included, at distance 0)
// Broad phase: the elements' boxes in a uniform grid; narrow phase: their triangles with a BVH
// (three-mesh-bvh), built once per element while the test runs.
// Results are keyed by the GlobalIds of the pair, so a test run again keeps the status of a clash it
// finds again, and marks those it no longer finds as resolved.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { elementBoxes } from './qc.js';
import { elementTriangles } from './measure.js';
import { guidOf } from './bcf.js';
import { isSpatialType } from './model.js';

export const CLASH_STATUSES = ['new', 'active', 'reviewed', 'approved', 'resolved'];
export const CLASH_EXCLUDE = 'IfcSpace, IfcOpeningElement, IfcVirtualElement, IfcAnnotation, IfcAlignment, IfcReferent, IfcGrid, IfcSite';
const MAX_CANDIDATES = 200000;

/**
 * The elements of a set: {models: Set<model>, classes: Set<upper class> | null (all), exclude: Set,
 * ids: Map<model, Set<id>> | null (a selection)}; hidden elements and models are left out.
 */
export function setElements(viewer, set) {
  const out = [];
  for (const m of viewer.models) {
    if (!m.visible) continue;
    const only = set.ids?.get(m);
    if (set.ids && !only) continue;
    if (!set.ids && !set.models.has(m)) continue;
    for (const id of only || m.elementIds) {
      if (m.hidden.has(id)) continue;
      const cls = String(m.typeName(id) || '').toUpperCase();
      if (set.exclude?.has(cls)) continue;
      if (!set.ids && set.classes && !set.classes.has(cls)) continue;
      out.push({ model: m, id });
    }
  }
  return out;
}

/**
 * Exceptions (#328): pairs never reported. A side is a class or a model name (its alias too), '*' a
 * wildcard, case ignored; a pair matches either way round. Rules: [{a, b}] as typed.
 */
const glob = (pat) => new RegExp(`^${String(pat).trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
export const compileExceptions = (rules) => (rules || []).filter((r) => r?.a?.trim() && r?.b?.trim()).map((r) => ({ a: glob(r.a), b: glob(r.b) }));
const sideIs = (re, x) => re.test(String(x.model.typeName(x.id) || '')) || re.test(x.model.name || '') || (!!x.model.alias && re.test(x.model.alias));
export const isExcepted = (rules, x, y) => rules.some((r) => (sideIs(r.a, x) && sideIs(r.b, y)) || (sideIs(r.a, y) && sideIs(r.b, x)));

/** "Treat as one solid" (#328): the topmost aggregate an element is a part of (an IfcElementAssembly …), or the element. */
export function rootOf(x) {
  let id = x.id, p = x.model.parent?.get(id);
  while (p !== undefined && !isSpatialType(x.model.typeName(p))) { id = p; p = x.model.parent.get(p); }
  return id === x.id ? x : { model: x.model, id };
}

const boxAround = (p, size) => new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(1, 1, 1).multiplyScalar(Math.max(0.5, size)));

/**
 * How far two intersecting elements go into each other, and where: corners (up to 300 of each) that
 * lie inside the other element, and how deep (their distance to its surface); their middle is the
 * clash's point. Surfaces that only cross (no corner inside, e.g. two beams) get the point where they
 * meet and no depth (null): it is not known.
 */
function penetration(ga, gb, common) {
  let depth = 0, point = null, n = 0;
  const sum = new THREE.Vector3();
  const q = new THREE.Vector3(), target = { point: new THREE.Vector3(), distance: Infinity };
  for (const [g, other] of [[ga, gb], [gb, ga]]) {
    const P = g.getAttribute('position'), step = Math.max(1, Math.floor(P.count / 300));
    for (let i = 0; i < P.count; i += step) {
      q.fromBufferAttribute(P, i);
      if (common && !common.containsPoint(q)) continue;
      if (!inside(other, q)) continue;
      target.distance = Infinity;
      other.boundsTree.closestPointToPoint(q, target);
      if (target.distance > depth) depth = target.distance;
      sum.add(q); n++;
    }
  }
  // the point: the middle of the corners inside (in the overlap, not on a face a section would just touch)
  if (n) point = sum.multiplyScalar(1 / n);
  if (!point) {
    // no corner inside (crossing surfaces, or a surface that is not closed): the depth is not known
    const t1 = { point: new THREE.Vector3(), distance: Infinity }, t2 = { point: new THREE.Vector3(), distance: Infinity };
    ga.boundsTree.closestPointToGeometry(gb, new THREE.Matrix4(), t1, t2);
    point = t1.point.clone();
    depth = null;
  }
  return { depth, point };
}

/** Is point p inside the closed surface of g (ray parity along +X)? */
function inside(g, p) {
  const hits = g.boundsTree.raycast(new THREE.Ray(p, new THREE.Vector3(1, 0.000173, 0.000291).normalize()), THREE.DoubleSide);
  return hits.length % 2 === 1;
}

/**
 * Runs a test. opts: {a, b (sets, see setElements; set.assembly: its aggregates count as one element),
 * mode: 'hard' | 'clearance', tolerance (m, hard), buffer (m, clearance), sameModel (pairs within one
 * model too), exceptions ([{a, b}], see compileExceptions), onProgress}.
 * Returns {clashes: [{key, a: {model, id}, b: {model, id}, aRoot, bRoot (the aggregates, when one solid),
 *          dist (m), overlap (m), point (world), box}], candidates, elements: [nA, nB], capped,
 *          tested: {a: Set<element key>, b: Set<element key>}, excluded: Set<clash key> (by an exception)}.
 */
export async function runClash(viewer, opts) {
  const { mode = 'hard', tolerance = 0, buffer = 0, sameModel = false, onProgress = () => {} } = opts;
  const A = setElements(viewer, opts.a), B = setElements(viewer, opts.b);
  const rules = compileExceptions(opts.exceptions);
  const excluded = new Set();
  const rootA = opts.a.assembly ? rootOf : (x) => x, rootB = opts.b.assembly ? rootOf : (x) => x;
  const boxes = new Map(); // model -> Map(id -> {box, tris})
  const boxOf = (x) => { if (!boxes.has(x.model)) boxes.set(x.model, elementBoxes(x.model)); return boxes.get(x.model).get(x.id)?.box; };
  const grow = mode === 'clearance' ? buffer : 0;
  // grid of B's boxes; the cell size from the typical element size (not the few very large ones)
  const sizes = B.map((x) => boxOf(x)?.getSize(new THREE.Vector3()).length() || 0).filter((s) => s > 0).sort((p, q) => p - q);
  const cell = Math.max(0.5, (sizes[Math.floor(sizes.length / 2)] || 1) * 2, grow * 2);
  const grid = new Map();
  const key3 = (i, j, k) => `${i},${j},${k}`;
  B.forEach((x, bi) => {
    const b = boxOf(x);
    if (!b || b.isEmpty()) return;
    // shortcut: a box larger than 64 cells a side goes in a list of its own instead of the grid
    const n = [0, 1, 2].map((k) => Math.floor(b.max.getComponent(k) / cell) - Math.floor(b.min.getComponent(k) / cell));
    if (n.some((v) => v > 64)) { (grid.get('big') || grid.set('big', []).get('big')).push(bi); return; }
    for (let i = Math.floor(b.min.x / cell); i <= Math.floor(b.max.x / cell); i++)
      for (let j = Math.floor(b.min.y / cell); j <= Math.floor(b.max.y / cell); j++)
        for (let k = Math.floor(b.min.z / cell); k <= Math.floor(b.max.z / cell); k++) {
          const kk = key3(i, j, k);
          (grid.get(kk) || grid.set(kk, []).get(kk)).push(bi);
        }
  });
  // candidate pairs: boxes that overlap (grown by the buffer)
  const pairs = [], seen = new Set();
  let capped = false;
  const eb = new THREE.Box3();
  for (const x of A) {
    const a = boxOf(x);
    if (!a || a.isEmpty()) continue;
    eb.copy(a).expandByScalar(grow);
    const near = new Set(grid.get('big') || []);
    for (let i = Math.floor(eb.min.x / cell); i <= Math.floor(eb.max.x / cell); i++)
      for (let j = Math.floor(eb.min.y / cell); j <= Math.floor(eb.max.y / cell); j++)
        for (let k = Math.floor(eb.min.z / cell); k <= Math.floor(eb.max.z / cell); k++) for (const bi of grid.get(key3(i, j, k)) || []) near.add(bi);
    for (const bi of near) {
      const y = B[bi];
      if (y.model === x.model && (y.id === x.id || !sameModel)) continue;
      const k1 = `${x.model.uid}:${x.id}`, k2 = `${y.model.uid}:${y.id}`;
      const pk = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`; // A and B may share elements: each pair once
      if (seen.has(pk) || !eb.intersectsBox(boxOf(y))) continue;
      seen.add(pk);
      const ra = rootA(x), rb = rootB(y);
      if (ra.model === rb.model && ra.id === rb.id) continue; // two parts of one assembly
      if (rules.length && isExcepted(rules, ra, rb)) { excluded.add(clashKey({ a: ra, b: rb })); continue; }
      pairs.push([x, y]);
      if (pairs.length >= MAX_CANDIDATES) { capped = true; break; }
    }
    if (capped) break;
  }
  // narrow phase
  const geoms = new Map();
  const geomOf = (x) => {
    const k = `${x.model.uid}:${x.id}`;
    if (!geoms.has(k)) {
      const p = elementTriangles(x.model, x.id);
      if (p.length < 9) { geoms.set(k, null); return null; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      g.boundsTree = new MeshBVH(g);
      geoms.set(k, g);
    }
    return geoms.get(k);
  };
  const I = new THREE.Matrix4();
  const clashes = [];
  for (let n = 0; n < pairs.length; n++) {
    const [x, y] = pairs[n];
    const ga = geomOf(x), gb = geomOf(y);
    if (ga && gb) {
      const ba = boxOf(x), bb = boxOf(y);
      let hit = ga.boundsTree.intersectsGeometry(gb, I);
      // one inside the other: no surfaces cross, but a corner of the smaller is inside the larger
      if (!hit) {
        const pa = ga.getAttribute('position'), pb = gb.getAttribute('position');
        if (bb.containsBox(ba)) hit = inside(gb, new THREE.Vector3().fromBufferAttribute(pa, 0));
        else if (ba.containsBox(bb)) hit = inside(ga, new THREE.Vector3().fromBufferAttribute(pb, 0));
      }
      const pen = hit ? penetration(ga, gb, ba.clone().intersect(bb)) : null;
      const overlap = pen ? pen.depth : 0; // null: they intersect, how deep is not known
      if (mode === 'hard') {
        if (hit && (overlap === null || overlap >= tolerance)) clashes.push({ a: x, b: y, dist: 0, overlap, point: pen.point, box: boxAround(pen.point, overlap || 0) });
      } else {
        let dist = 0, point;
        if (hit) point = pen.point;
        else {
          const t1 = { point: new THREE.Vector3(), distance: Infinity }, t2 = { point: new THREE.Vector3(), distance: Infinity };
          ga.boundsTree.closestPointToGeometry(gb, I, t1, t2, 0, buffer);
          dist = t1.distance;
          point = t1.point.clone().add(t2.point).multiplyScalar(0.5);
        }
        if (dist <= buffer) {
          clashes.push({ a: x, b: y, dist, overlap, point, box: boxAround(point, Math.max(dist, overlap || 0)) });
        }
      }
    }
    if (n % 200 === 0) { onProgress(n / pairs.length); await new Promise((r) => setTimeout(r, 0)); }
  }
  for (const g of geoms.values()) g?.dispose();
  clashes.sort((p, q) => p.dist - q.dist || (q.overlap ?? 0) - (p.overlap ?? 0));
  // one clash per pair of aggregates (the worst, first after the sort); without "one solid" every pair is its own
  const byKey = new Map();
  for (const c of clashes) {
    const ra = rootA(c.a), rb = rootB(c.b);
    if (ra !== c.a) c.aRoot = ra;
    if (rb !== c.b) c.bRoot = rb;
    c.key = clashKey({ a: ra, b: rb });
    if (!byKey.has(c.key)) byKey.set(c.key, c);
  }
  onProgress(1);
  // what was tested, by the same element keys as clashKey: a later merge resolves only these pairs (#187)
  // parts and their aggregates both: a clash of the parts from a run without "one solid" is resolved too
  const tested = { a: new Set(A.flatMap((x) => [elementKey(x), elementKey(rootA(x))])), b: new Set(B.flatMap((x) => [elementKey(x), elementKey(rootB(x))])) };
  return { clashes: [...byKey.values()], candidates: pairs.length, elements: [A.length, B.length], capped, tested, excluded };
}

/** The key of an element in a clash key: its GlobalId, or model name and id. */
const elementKey = (x) => guidOf(x.model, x.id) || `${x.model.name}#${x.id}`;

/** The key of a clash: the GlobalIds of its pair, in order. */
export function clashKey(c) {
  const ga = elementKey(c.a), gb = elementKey(c.b);
  return ga < gb ? `${ga}|${gb}` : `${gb}|${ga}`;
}

/** Whether the new run tested the pair of a clash key: one element in set A, the other in set B. */
function wasTested(key, tested) {
  // shortcut: splits at the first '|'; a model name with '|' (no GlobalId) counts as not tested, kept as it was
  const i = key.indexOf('|'), p = key.slice(0, i), q = key.slice(i + 1);
  return (tested.a.has(p) && tested.b.has(q)) || (tested.a.has(q) && tested.b.has(p));
}

/**
 * A new run against the last one: a clash found again keeps its status ('new' becomes 'active') and
 * its note; one found for the first time is 'new'; one not found any more is 'resolved' (kept), but
 * only when the new run tested its pair (tested from runClash); the others stay as they were.
 */
export function mergeRuns(prev, next, tested = null) {
  const old = new Map((prev || []).map((c) => [c.key, c]));
  const out = next.map((c) => {
    const p = old.get(c.key);
    old.delete(c.key);
    return { ...c, status: !p ? 'new' : p.status === 'new' || p.status === 'resolved' ? 'active' : p.status, note: p?.note || '', found: p?.found || new Date().toISOString(), group: p?.group || '', assignee: p?.assignee || '' };
  });
  for (const p of old.values()) out.push(!tested || wasTested(p.key, tested) ? { ...p, status: 'resolved', gone: true } : p);
  return out;
}

export const GROUP_RULES = ['a', 'b', 'classes', 'models', 'station', 'distance', 'property'];

/**
 * Groups clashes by a rule (#328): {by (GROUP_RULES), step (m, station), radius (m, distance)}. A group
 * set by hand (c.group) wins over the rule. info(c): {ids: [A, B], cls: [A, B], models: [A, B],
 * station (m, on the chosen alignment) | null, value (the property)}. Returns [{key, label, clashes,
 * from, to (stations, by station)}] in the order of their first clash; labels as found, '' when none.
 */
export function groupClashes(list, rule, info) {
  const groups = new Map(), seeds = [];
  const add = (key, label, c) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label, clashes: [] }));
    g.clashes.push(c);
    return g;
  };
  const step = Math.max(1, rule.step || 100), radius = Math.max(0, rule.radius || 0);
  for (const c of list) {
    if (c.group) { add(`m:${c.group}`, c.group, c); continue; }
    const i = info(c);
    if (rule.by === 'b') add(`b:${i.ids[1]}`, c.names?.[1] || '', c);
    else if (rule.by === 'classes') add(`c:${i.cls.join('|')}`, i.cls.join(' × '), c);
    else if (rule.by === 'models') add(`o:${i.models.join('|')}`, i.models.join(' × '), c);
    else if (rule.by === 'property') add(`p:${i.value ?? ''}`, String(i.value ?? ''), c);
    else if (rule.by === 'station') {
      if (!Number.isFinite(i.station)) { add('s:', '', c); continue; }
      const g = add(`s:${Math.floor(i.station / step)}`, '', c);
      g.from = Math.min(g.from ?? Infinity, i.station);
      g.to = Math.max(g.to ?? -Infinity, i.station);
    } else if (rule.by === 'distance') {
      // greedy: a clash joins the first group whose first clash is within the radius
      const near = c.point && seeds.find((s) => s.p.distanceTo(c.point) <= radius);
      if (near) near.g.clashes.push(c);
      else {
        const g = add(`d:${c.key}`, c.names?.[0] || '', c);
        if (c.point) seeds.push({ p: c.point, g });
      }
    } else add(`a:${i.ids[0]}`, c.names?.[0] || '', c);
  }
  return [...groups.values()];
}
