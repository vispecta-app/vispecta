// Timing of computeProfile on a synthetic 10 km line (#297): node tests/bench-profile.mjs
import * as THREE from 'three';
import { computeProfile, profileSheets, sectionPaths } from '../src/drawing.js';

const LEN = 10000;
// a gently curved path, 1 m segments (IFC x, y)
const poly = [], cum = [];
for (let s = 0; s <= LEN; s++) { const a = s / 4000; poly.push([4000 * Math.sin(a), 4000 * (1 - Math.cos(a))]); cum.push(s); }
const path = { poly, cum, length: LEN, station0: 0, name: 'bench' };
const at = (s, off) => { const k = Math.min(LEN - 1, Math.floor(s)), a = poly[k], b = poly[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L; return [a[0] + ux * (s - k) - uy * off, a[1] + uy * (s - k) + ux * off]; };

function model(name, boxes, terrain = false) {
  const pos = [], idx = [], items = [];
  const add = (x, y, z) => { pos.push(x, z, -y); return pos.length / 3 - 1; }; // IFC -> three
  boxes.forEach((bx, id) => {
    const start = idx.length;
    if (bx.tri) { for (const t of bx.tri) idx.push(...t.map((p) => add(...p))); }
    else {
      const [cx, cy, z0, w, d, h] = bx, v = [];
      for (const dz of [0, h]) for (const [dx, dy] of [[-w, -d], [w, -d], [w, d], [-w, d]]) v.push(add(cx + dx, cy + dy, z0 + dz));
      for (const f of [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]]) idx.push(...f.map((q) => v[q]));
    }
    items.push({ id, start, count: idx.length - start });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  const b = { positions: geometry.getAttribute('position').array, index: Uint32Array.from(idx), color: new THREE.Color(0x888888), items, geometry };
  return { name, visible: true, terrain, group: new THREE.Group(), overrideColor: null, buckets: [b], hidden: new Set(), elementOpacity: new Map(), elementColor: new Map(), typeName: () => (terrain ? 'IfcGeographicElement' : 'IfcBuildingElementProxy') };
}

const sleepers = [], masts = [], far = [];
for (let s = 0.3; s < LEN; s += 0.6) { const [x, y] = at(s, 0); sleepers.push([x, y, 0, 1.3, 0.13, 0.22]); }
for (let s = 30; s < LEN; s += 60) { const [x, y] = at(s, 3.2); masts.push([x, y, 0, 0.15, 0.15, 8]); }
for (let i = 0; i < 40000; i++) far.push([20000 + (i % 200) * 5, 20000 + Math.floor(i / 200) * 5, 0, 1, 1, 3]); // a town away from the line
// terrain: 2 m grid ±20 m along the line, one element per 100 m
const terr = [];
for (let s0 = 0; s0 < LEN; s0 += 100) {
  const tri = [];
  for (let s = s0; s < s0 + 100; s += 2) for (let o = -20; o < 20; o += 2) {
    const z = (q, r) => [...at(q, r), -0.5 + Math.sin(q / 50) * 0.3];
    tri.push([z(s, o), z(s + 2, o), z(s + 2, o + 2)], [z(s, o), z(s + 2, o + 2), z(s, o + 2)]);
  }
  terr.push({ tri });
}
const viewer = { models: [model('track', sleepers), model('masts', masts), model('town', far), model('terrain', terr, true)], clouds: [] };
const heightOf = () => 0.3;
const time = (label, fn) => { const t0 = performance.now(); const r = fn(); console.log(`${label}: ${(performance.now() - t0).toFixed(0)} ms`); return r; };

time('whole 10 km, no silhouettes', () => computeProfile(viewer, path, heightOf, {}));
const full = time('whole 10 km, silhouettes ± 4 m', () => computeProfile(viewer, path, heightOf, { silhouette: 4 }));
const sheets = profileSheets(0, LEN, { paper: 'A3', scale: 1000, overlap: 20, labelMm: 14 });
time(`${sheets.length} A3 sheets at 1:1000`, () => sheets.forEach((sh) => computeProfile(viewer, path, heightOf, { from: sh.a, to: sh.b, silhouette: 4 })));
time('500 m piece', () => computeProfile(viewer, path, heightOf, { from: 5000, to: 5500, silhouette: 4 }));
let n = 0; for (const L of full.layers.values()) n += L.elements;
console.log(`elements cut: ${n}, silhouettes: ${full.marks.filter((m) => m.layer === 'PROFILE_SILHOUETTE').length}`);
time('sectionPaths (each render of the window)', () => sectionPaths(full, { colors: 'shown', fill: true }));
