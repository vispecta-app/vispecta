// Thinning of point clouds to a point budget: a voxel grid, then a reservoir. Shared by the point
// cloud worker's readers; kept apart from the worker so it can be tested in Node.

export class Sink {
  /** total: expected number of points (or 0 if unknown); bounds: [minX, minY, minZ, maxX, maxY, maxZ] or null */
  constructor(budget, total, bounds, { rgb = false, intensity = false, classes = false } = {}) {
    this.budget = Math.max(1000, Math.floor(budget));
    this.total = total;
    this.seen = 0;
    this.n = 0;
    this.pos = new Float32Array(this.budget * 3);
    this.rgb = rgb ? new Uint8Array(this.budget * 3) : null;
    this.int = intensity ? new Uint16Array(this.budget) : null;
    this.cls = classes ? new Uint8Array(this.budget) : null;
    this.origin = null;
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
    this.rgbMax = 0;
    // voxel grid only when thinning is needed
    this.cell = 0;
    if (total > this.budget && bounds) {
      const [x0, y0, z0, x1, y1] = bounds;
      const area = Math.max((x1 - x0) * (y1 - y0), 1e-6);
      // a survey is mostly a surface: cells ≈ area / cell², a bit finer to fill the budget
      this.cell = Math.sqrt(area / this.budget) * 0.85;
      if (!(this.cell > 0)) this.cell = 0;
      this.gx0 = x0; this.gy0 = y0; this.gz0 = z0;
      this.nx = Math.ceil((x1 - x0) / this.cell) + 1;
      this.ny = Math.ceil((y1 - y0) / this.cell) + 1;
      let cap = 1; while (cap < this.budget * 4) cap *= 2;
      this.keys = new Float64Array(cap).fill(-1);
      this.mask = cap - 1;
      // the table is never filled past half: the probe always meets an empty slot, and stays short.
      // A tall cloud (forest, city, terrestrial scan) can have more voxels than that; new voxels
      // then pass on to the reservoir without being stored.
      this.used = 0;
      this.maxUsed = cap >>> 1;
    }
    this.random = mulberry32(12345);
  }

  /** Returns the slot to write the point to, or -1 to skip it. */
  add(x, y, z) {
    this.seen++;
    if (this.cell) {
      const ix = Math.floor((x - this.gx0) / this.cell);
      const iy = Math.floor((y - this.gy0) / this.cell);
      const iz = Math.floor((z - this.gz0) / this.cell);
      // outside the extent (text/PLY estimate it from a sample, #186): no cell, straight to the reservoir.
      // Clamping into the edge cells dropped nearly every point there.
      const key = ix >= 0 && ix < this.nx && iy >= 0 && iy < this.ny && iz >= 0 ? ix + iy * this.nx + iz * this.nx * this.ny : -1;
      for (let h = hash(key) & this.mask; key >= 0; h = (h + 1) & this.mask) {
        const k = this.keys[h];
        if (k === key) return -1; // the cell already has a point
        if (k === -1) { if (this.used < this.maxUsed) { this.keys[h] = key; this.used++; } break; }
      }
    }
    let slot;
    if (this.n < this.budget) slot = this.n++;
    else {
      // reservoir: keep the budget, chosen evenly from everything that passed the grid
      this.cellsSeen = (this.cellsSeen || this.budget) + 1;
      const r = Math.floor(this.random() * this.cellsSeen);
      if (r >= this.budget) return -1;
      slot = r;
    }
    if (!this.origin) this.origin = [x, y, z];
    const o = this.origin;
    this.pos[slot * 3] = x - o[0]; this.pos[slot * 3 + 1] = y - o[1]; this.pos[slot * 3 + 2] = z - o[2];
    if (x < this.min[0]) this.min[0] = x; if (y < this.min[1]) this.min[1] = y; if (z < this.min[2]) this.min[2] = z;
    if (x > this.max[0]) this.max[0] = x; if (y > this.max[1]) this.max[1] = y; if (z > this.max[2]) this.max[2] = z;
    return slot;
  }

  /**
   * Puts the kept points in random order (Fisher–Yates over all attributes), so the first k points
   * are an even sample of the whole cloud: the viewer can then draw fewer points while the camera
   * moves, or at a lower density, just by drawing the first k.
   */
  shuffle() {
    const n = this.n, P = this.pos, C = this.rgb, I = this.int, K = this.cls;
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      for (let k = 0; k < 3; k++) { const t = P[i * 3 + k]; P[i * 3 + k] = P[j * 3 + k]; P[j * 3 + k] = t; }
      if (C) for (let k = 0; k < 3; k++) { const t = C[i * 3 + k]; C[i * 3 + k] = C[j * 3 + k]; C[j * 3 + k] = t; }
      if (I) { const t = I[i]; I[i] = I[j]; I[j] = t; }
      if (K) { const t = K[i]; K[i] = K[j]; K[j] = t; }
    }
  }

  result(format) {
    this.shuffle();
    const n = this.n;
    const out = {
      format,
      total: this.seen,
      count: n,
      origin: this.origin || [0, 0, 0],
      min: this.min, max: this.max,
      positions: this.pos.slice(0, n * 3),
      colors: null, intensity: null, classes: null,
    };
    if (this.rgb && this.rgbMax > 0) out.colors = this.rgb.slice(0, n * 3);
    if (this.int) out.intensity = this.int.slice(0, n);
    if (this.cls) out.classes = this.cls.slice(0, n);
    return out;
  }
}

function hash(k) {
  // mix a (possibly large) integer into 32 bits
  const lo = k % 4294967296, hi = Math.floor(k / 4294967296);
  let h = Math.imul(lo ^ (lo >>> 16), 0x45d9f3b) ^ Math.imul(hi + 0x9e3779b9, 0x119de1f3);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

