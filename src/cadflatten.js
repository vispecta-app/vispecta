// A DWG/DXF database from LibreDWG as line segments and texts per layer (#135); run in cad-worker.js,
// kept apart from the worker (and its wasm) so it can be tested in Node.

const MAX_SEGMENTS = 3_000_000;
const MAX_TEXTS = 5000;
const MAX_DEPTH = 8;
// entities visited in all, block copies included: nested MINSERT arrays can multiply to 10^8 and more
const MAX_VISITS = 20_000_000;

// AutoCAD colour index -> RGB: the first 9 and the greys exactly, the rest from the hue wheel
const ACI = { 1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0xffffff, 8: 0x808080, 9: 0xc0c0c0 };
export function aciColor(i) {
  i = Math.abs(i | 0);
  if (ACI[i] !== undefined) return ACI[i];
  if (i >= 250 && i <= 255) { const g = Math.round(51 + (i - 250) * 40.8); return (g << 16) | (g << 8) | g; }
  if (i < 10 || i > 249) return 0xffffff;
  const hue = (Math.floor((i - 10) / 10) * 15) / 360, shade = (i % 10) >> 1, light = [0.5, 0.4, 0.3, 0.22, 0.15][shade] ?? 0.5;
  const sat = i % 2 ? 0.5 : 1;
  const f = (n) => { const k = (n + hue * 12) % 12, a = sat * Math.min(light, 1 - light); return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

/**
 * The drawing as segments. db: the DwgDatabase of LibreDWG (plain objects, so testable in Node).
 */
const TAU = Math.PI * 2;

export function flatten(db) {
  const layerIdx = new Map(), layers = [];
  for (const l of db.tables?.LAYER?.entries || []) {
    if (layerIdx.has(l.name)) continue;
    layerIdx.set(l.name, layers.length);
    layers.push({ name: l.name, color: aciColor(l.colorIndex ?? 7), on: !(l.off || l.frozen || (l.colorIndex ?? 0) < 0), segs: [], n: 0, texts: 0 });
  }
  const layerOf = (name) => {
    if (!layerIdx.has(name)) { layerIdx.set(name, layers.length); layers.push({ name, color: 0xffffff, on: true, segs: [], n: 0, texts: 0 }); }
    return layers[layerIdx.get(name)];
  };
  const blocks = new Map();
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) blocks.set(b.name, b);
  const texts = [];
  let total = 0, skipped = 0, visits = 0;
  // the walk stops once no more can be stored, or the visit budget is spent (skipped is then a lower bound)
  let done = false;
  const types = {};

  // an affine transform [m00, m01, m02, m10, m11, m12, m20, m21, m22, tx, ty, tz]: p' = M p + t
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const mul = (T, U) => { // T after U
    const R = new Array(12);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) R[r * 3 + c] = T[r * 3] * U[c] + T[r * 3 + 1] * U[3 + c] + T[r * 3 + 2] * U[6 + c];
      R[9 + r] = T[r * 3] * U[9] + T[r * 3 + 1] * U[10] + T[r * 3 + 2] * U[11] + T[9 + r];
    }
    return R;
  };
  const P = (T, x, y, z = 0) => {
    z = z || 0;
    return [T[0] * x + T[1] * y + T[2] * z + T[9], T[3] * x + T[4] * y + T[5] * z + T[10], T[6] * x + T[7] * y + T[8] * z + T[11]];
  };
  // OCS -> WCS of an entity (#188): ARC, CIRCLE, 2D polylines, TEXT, SOLID, INSERT … are stored in the
  // coordinate system of their extrusion direction, e.g. (0, 0, -1) after MIRROR. DXF's arbitrary axis algorithm.
  const ocs = (e) => {
    const n = e.extrusionDirection, len = n ? Math.hypot(n.x, n.y, n.z) : 0;
    if (!(len > 0) || (Math.abs(n.x) < 1e-12 && Math.abs(n.y) < 1e-12 && n.z > 0)) return I;
    const N = [n.x / len, n.y / len, n.z / len];
    const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const unit = (v) => { const l = Math.hypot(...v); return v.map((k) => k / l); };
    const Ax = unit(Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64 ? cross([0, 1, 0], N) : cross([0, 0, 1], N));
    const Ay = unit(cross(N, Ax));
    return [Ax[0], Ay[0], N[0], Ax[1], Ay[1], N[1], Ax[2], Ay[2], N[2], 0, 0, 0];
  };

  const seg = (L, p, q) => {
    if (total >= MAX_SEGMENTS) { skipped++; done = true; return; }
    if (![...p, ...q].every(Number.isFinite)) return;
    L.segs.push(p[0], p[1], p[2], q[0], q[1], q[2]);
    L.n++; total++;
  };
  const poly = (L, T, pts, closed = false) => {
    const w = pts.map((q) => P(T, q[0], q[1], q[2]));
    for (let i = 0; i + 1 < w.length; i++) seg(L, w[i], w[i + 1]);
    if (closed && w.length > 2) seg(L, w[w.length - 1], w[0]);
  };
  const arcPts = (cx, cy, z, r, a0, a1, ccw = true) => {
    if (!Number.isFinite(a0) || !Number.isFinite(a1)) return [];
    // modulo, not a loop: adding 2π to a huge span changes nothing in floating point (#196)
    let span = a1 - a0;
    if (ccw) { if (span <= 0) span = (span % TAU) + TAU; } else if (span >= 0) span = (span % TAU) - TAU;
    const n = Math.max(4, Math.min(256, Math.ceil(Math.abs(span) / (Math.PI / 36))));
    const out = [];
    for (let i = 0; i <= n; i++) { const t = a0 + (span * i) / n; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t), z]); }
    return out;
  };
  // a polyline with bulges (arcs between vertices)
  const bulgePts = (verts, closed, z = 0) => {
    const out = [];
    const n = verts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = verts[i], b = verts[(i + 1) % n];
      const za = a.z ?? z, zb = b.z ?? z;
      if (!out.length) out.push([a.x, a.y, za]);
      const bu = a.bulge || 0;
      if (Math.abs(bu) > 1e-9) {
        const dx = b.x - a.x, dy = b.y - a.y, c = Math.hypot(dx, dy);
        if (c > 1e-12) {
          const th = 4 * Math.atan(bu), r = c / (2 * Math.sin(th / 2));
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, h = r * Math.cos(th / 2);
          const cx = mx - (h * dy) / c, cy = my + (h * dx) / c;
          const a0 = Math.atan2(a.y - cy, a.x - cx), a1 = a0 + th;
          const arc = arcPts(cx, cy, za, Math.abs(r), a0, a1, th > 0);
          for (let k = 1; k < arc.length; k++) out.push(arc[k]);
          out[out.length - 1] = [b.x, b.y, zb];
          continue;
        }
      }
      out.push([b.x, b.y, zb]);
    }
    if (n === 1) out.push([verts[0].x, verts[0].y, verts[0].z ?? z]);
    return out;
  };
  const text = (L, T, x, y, z, h, rot, s) => {
    if (!s || texts.length >= MAX_TEXTS) return;
    const [px, py, pz] = P(T, x, y, z);
    // the baseline direction through the transform: size and angle in plan
    const cr = Math.cos(rot || 0), sr = Math.sin(rot || 0), dx = T[0] * cr + T[1] * sr, dy = T[3] * cr + T[4] * sr;
    const sc = Math.hypot(dx, dy) || 1;
    const ang = Math.atan2(dy, dx);
    // MTEXT formatting codes out: \P (new line), {\fArial|b0;...}, \H2.5x; etc.
    const clean = String(s).replace(/\\P/g, '\n').replace(/\\[A-Za-z][^;\\{}]*;/g, '').replace(/[{}]/g, '').replace(/\\~/g, ' ').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').slice(0, 300);
    if (!clean.trim()) return;
    texts.push({ layer: layerIdx.get(L.name), x: px, y: py, z: pz, h: (h || 1) * sc, rot: ang, s: clean });
    L.texts++;
  };

  const walk = (entities, T, depth, blockLayer) => {
    for (const e of entities || []) {
      if (done) return;
      if (++visits > MAX_VISITS) { done = true; skipped++; return; }
      if (e.isVisible === false) continue;
      types[e.type] = (types[e.type] || 0) + 1;
      // entities on layer 0 in a block take the layer of the block reference
      const L = layerOf(e.layer === '0' && blockLayer ? blockLayer : e.layer || '0');
      const z0 = e.elevation || 0;
      // in the entity's OCS (a no-op for the usual extrusion (0, 0, 1)); the 3D types are in WCS
      const O = ['ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'SOLID', 'TRACE', 'TEXT', 'ATTRIB', 'INSERT'].includes(e.type) || (e.type === 'POLYLINE' && !(e.flag & 88)) ? mul(T, ocs(e)) : T;
      switch (e.type) {
        case 'LINE': seg(L, P(T, e.startPoint.x, e.startPoint.y, e.startPoint.z), P(T, e.endPoint.x, e.endPoint.y, e.endPoint.z)); break;
        case 'LWPOLYLINE': if (e.vertices?.length) poly(L, O, bulgePts(e.vertices, !!(e.flag & 1), z0)); break;
        case 'POLYLINE2D': case 'POLYLINE3D': case 'POLYLINE':
          if (e.vertices?.length) poly(L, O, bulgePts(e.vertices.filter((v) => !(v.flag & 16)), !!(e.flag & 1), z0)); break;
        case 'ARC': poly(L, O, arcPts(e.center.x, e.center.y, e.center.z || 0, e.radius, e.startAngle, e.endAngle)); break;
        case 'CIRCLE': poly(L, O, arcPts(e.center.x, e.center.y, e.center.z || 0, e.radius, 0, Math.PI * 2)); break;
        case 'ELLIPSE': {
          const mx = e.majorAxisEndPoint.x, my = e.majorAxisEndPoint.y, R = Math.hypot(mx, my), rr = R * e.axisRatio, rot = Math.atan2(my, mx);
          let a0 = e.startAngle || 0, a1 = e.endAngle ?? Math.PI * 2;
          if (!Number.isFinite(a0) || !Number.isFinite(a1)) break;
          if (a1 <= a0) a1 = a0 + ((a1 - a0) % TAU) + TAU;
          const n = Math.max(8, Math.ceil((a1 - a0) / (Math.PI / 36))), pts = [];
          for (let i = 0; i <= n; i++) {
            const t = a0 + ((a1 - a0) * i) / n, x = R * Math.cos(t), y = rr * Math.sin(t);
            pts.push([e.center.x + x * Math.cos(rot) - y * Math.sin(rot), e.center.y + x * Math.sin(rot) + y * Math.cos(rot), e.center.z || 0]);
          }
          poly(L, T, pts);
          break;
        }
        case 'SPLINE': {
          // through the fit points when there are, else along the control polygon (a coarse but safe shape)
          const pts = (e.fitPoints?.length > 1 ? e.fitPoints : e.controlPoints || []).map((q) => [q.x, q.y, q.z || 0]);
          if (pts.length > 1) poly(L, T, pts, !!(e.flag & 1));
          break;
        }
        case 'SOLID': case 'TRACE': {
          const c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean).map((q) => [q.x, q.y, q.z || z0]);
          poly(L, O, c, true);
          break;
        }
        case '3DFACE': poly(L, T, [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map((q) => [q.x, q.y, q.z || 0]), true); break;
        case 'POINT': { const q = e.position || e.point || e.location; if (q) { const d = 0.1; seg(L, P(T, q.x - d, q.y, q.z), P(T, q.x + d, q.y, q.z)); seg(L, P(T, q.x, q.y - d, q.z), P(T, q.x, q.y + d, q.z)); } break; }
        case 'TEXT': case 'ATTRIB': {
          const p = (e.halign || e.valign) && e.endPoint && (e.endPoint.x || e.endPoint.y) ? e.endPoint : e.startPoint;
          if (p) text(L, O, p.x, p.y, e.elevation || p.z || 0, e.textHeight, e.rotation, e.text);
          break;
        }
        case 'MTEXT': if (e.insertionPoint) text(L, T, e.insertionPoint.x, e.insertionPoint.y, e.insertionPoint.z || 0, e.textHeight, e.rotation || Math.atan2(e.direction?.y || 0, e.direction?.x || 1), e.text); break;
        case 'INSERT': case 'DIMENSION': {
          const b = blocks.get(e.name);
          if (!b || depth >= MAX_DEPTH) break;
          const ip = e.type === 'INSERT' ? e.insertionPoint : { x: 0, y: 0, z: 0 };
          const sx = e.xScale ?? 1, sy = e.yScale ?? 1, sz = e.zScale ?? 1, r = e.rotation || 0;
          const bp = b.basePoint || { x: 0, y: 0, z: 0 };
          const cols = Math.max(1, Math.min(100, e.columnCount || 1)), rows = Math.max(1, Math.min(100, e.rowCount || 1));
          for (let ci = 0; ci < cols && !done; ci++) {
            for (let ri = 0; ri < rows && !done; ri++) {
              const ox = ci * (e.columnSpacing || 0), oy = ri * (e.rowSpacing || 0);
              const cos = Math.cos(r), sin = Math.sin(r);
              // block -> insert (OCS): translate(-base), scale, rotate, translate(insertion + array offset)
              const B = [cos * sx, -sin * sy, 0, sin * sx, cos * sy, 0, 0, 0, sz, 0, 0, 0];
              B[9] = ip.x + cos * ox - sin * oy - (B[0] * bp.x + B[1] * bp.y);
              B[10] = ip.y + sin * ox + cos * oy - (B[3] * bp.x + B[4] * bp.y);
              B[11] = (ip.z || 0) - sz * (bp.z || 0);
              walk(b.entities, mul(O, B), depth + 1, e.layer === '0' ? blockLayer : e.layer);
            }
          }
          if (e.type === 'INSERT') for (const a of e.attribs || []) walk([a], T, depth + 1, blockLayer);
          break;
        }
        default: break; // HATCH, IMAGE, WIPEOUT, VIEWPORT, 3DSOLID …: not drawn
      }
    }
  };
  walk(db.entities, I, 0, null);

  const out = layers.filter((l) => l.n || l.texts).map((l) => ({ name: l.name, color: l.color, on: l.on, segs: Float64Array.from(l.segs), n: l.n, texts: l.texts }));
  // text layer indices to the kept layers
  const keep = new Map(out.map((l, i) => [layerIdx.get(l.name), i]));
  for (const tx of texts) tx.layer = keep.get(tx.layer) ?? 0;
  const ins = db.header?.INSUNITS;
  return { layers: out, texts, units: Number.isFinite(ins) ? ins : null, segments: total, skipped, types };
}
