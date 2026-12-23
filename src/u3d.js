// U3D (ECMA-363) writer for the 3D PDF export (#349): one node per element under a group per class,
// a CLOD mesh with only a base mesh (no progressive levels), flat normals, one shader and material
// per colour. Lights and the view come from the PDF's 3D view, so the file holds none.

const STATIC_FULL = 0x400, MAX_RANGE = STATIC_FULL + 0x3fff, ELEPHANT = 0x1fff;
const HALF = 0x8000, QUARTER = 0x4000;
const SWAP8 = new Uint8Array(256).map((_, i) => { let r = 0; for (let b = 0; b < 8; b++) if (i & (1 << b)) r |= 1 << (7 - b); return r; });
const f32 = new DataView(new ArrayBuffer(4));
const utf8 = new TextEncoder();

/** The ECMA-363 bit stream with its arithmetic coder (section 10). Before the first compressed value
 *  the output equals plain little-endian bytes; afterwards every value goes through the coder. */
export class BitWriter {
  constructor() {
    this.words = new Uint32Array(256); this.pos = 0; this.bit = 0; this.cur = 0;
    this.low = 0; this.high = 0xffff; this.under = 0; this.compressed = false;
    this.hist = new Map(); // dynamic context -> {count: Uint32Array, total}
  }
  writeBit(b) {
    if (b) this.cur |= 1 << this.bit;
    if (++this.bit === 32) this.nextWord();
  }
  nextWord() {
    if (this.pos >= this.words.length) { const w = new Uint32Array(this.words.length * 2); w.set(this.words); this.words = w; }
    this.words[this.pos++] = this.cur; this.cur = 0; this.bit = 0;
  }
  // the dynamic histogram of the reference encoder: symbol 0 is the escape, counts halve at ELEPHANT
  freq(ctx, sym) {
    if (ctx === 0) return [256, sym - 1, 1];
    if (ctx >= STATIC_FULL) return [ctx - STATIC_FULL, sym - 1, 1];
    const h = this.hist.get(ctx);
    if (!h) return [1, 0, sym === 0 ? 1 : 0];
    let cum = 0;
    for (let i = 0; i < sym && i < h.count.length; i++) cum += h.count[i];
    return [h.total, cum, sym < h.count.length ? h.count[sym] : 0];
  }
  add(ctx, sym) {
    if (ctx === 0 || ctx >= STATIC_FULL || sym >= 0xffff) return;
    let h = this.hist.get(ctx);
    if (!h) { h = { count: new Uint32Array(sym + 32), total: 1 }; h.count[0] = 1; this.hist.set(ctx, h); }
    if (h.count.length <= sym) { const c = new Uint32Array(sym + 32); c.set(h.count); h.count = c; }
    if (h.total >= ELEPHANT) {
      h.total = 0;
      for (let i = 0; i < h.count.length; i++) { h.count[i] >>= 1; h.total += h.count[i]; }
      h.count[0]++; h.total++;
    }
    h.count[sym]++; h.total++;
  }
  symbol(ctx, sym) { // returns true when the escape was written
    sym++;
    let [total, cum, f] = this.freq(ctx, sym);
    if (f === 0) { sym = 0; [total, cum, f] = this.freq(ctx, 0); }
    const range = this.high + 1 - this.low;
    this.high = this.low - 1 + Math.floor(range * (cum + f) / total);
    this.low = this.low + Math.floor(range * cum / total);
    this.add(ctx, sym);
    while ((this.high & HALF) === (this.low & HALF)) {
      const b = this.low >> 15;
      this.high = ((this.high & ~HALF) << 1) | 1;
      this.writeBit(b);
      for (; this.under > 0; this.under--) this.writeBit(b ^ 1);
      this.low = (this.low & ~HALF) << 1;
    }
    while (!(this.high & QUARTER) && (this.low & QUARTER)) {
      this.high = (((this.high & ~HALF) << 1) | HALF | 1) & 0xffff;
      this.low = ((this.low << 1) & ~HALF) & 0xffff;
      this.under++;
    }
    return sym === 0;
  }
  u8(v) { this.symbol(0, SWAP8[v & 0xff]); }
  u16(v) { this.u8(v); this.u8(v >>> 8); }
  u32(v) { this.u16(v & 0xffff); this.u16(v >>> 16); }
  f32(v) { f32.setFloat32(0, v, true); this.u32(f32.getUint32(0, true)); }
  str(s) { const b = utf8.encode(s); this.u16(b.length); for (const x of b) this.u8(x); }
  cu32(ctx, v) {
    this.compressed = true;
    if (ctx !== 0 && ctx < MAX_RANGE) {
      if (this.symbol(ctx, v)) { this.u32(v); this.add(ctx, v + 1); }
    } else this.u32(v);
  }
  align4() { if (this.bit > 0) this.nextWord(); }
  /** The block: type, data size, metadata size 0, data padded to 4 bytes. */
  block(type) {
    if (this.compressed) this.u32(0); // flush the coder
    const bits = this.pos * 32 + this.bit, bytes = Math.ceil(bits / 8);
    const words = new Uint32Array(Math.ceil(bytes / 4) + 3);
    words.set([type >>> 0, bytes, 0]);
    words.set(this.words.subarray(0, this.pos), 3);
    if (this.bit) words[3 + this.pos] = this.cur;
    return new Uint8Array(words.buffer);
  }
  raw(bytes) { for (const b of bytes) this.u8(b); } // a nested block: its bytes go through the stream
}

const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const chain = (name, type, blocks) => {
  const w = new BitWriter();
  w.str(name); w.u32(type); w.u32(0); // node (0) or model resource (1) chain, no bounds
  w.align4();
  w.u32(blocks.length);
  for (const b of blocks) w.raw(b);
  return w.block(0xffffff14);
};
const parentOf = (w, parent) => {
  if (!parent) return w.u32(0);
  w.u32(1); w.str(parent); for (const x of I4) w.f32(x);
};

/**
 * U3D bytes for {els, P, I}: els as packGroup's meta.els (n name, c class, rgba, v vertices, i indices),
 * P all positions (Float32, Z up), I all indices (per element, from 0). Names in the tree are made unique.
 */
export function writeU3D({ els, P, I }) {
  const decl = [], cont = [];
  const used = new Set();
  const unique = (s) => { let n = s || '–', k = 2; while (used.has(n)) n = `${s} (${k++})`; used.add(n); return n; };
  // the class groups
  const classes = [...new Set(els.map((e) => e.c || 'IfcProduct'))].sort();
  const gname = new Map(classes.map((c) => [c, unique(c)]));
  for (const c of classes) { const w = new BitWriter(); w.str(gname.get(c)); parentOf(w, null); decl.push(chain(gname.get(c), 0, [w.block(0xffffff21)])); }
  // shaders and materials, one per colour
  const looks = new Map();
  for (const e of els) {
    const key = e.rgba.join(',');
    if (looks.has(key)) continue;
    const name = `c${looks.size}`;
    looks.set(key, name);
    let w = new BitWriter();
    w.str(name); w.u32(1); // lighting enabled
    w.f32(0); w.u32(0x617); w.u32(0x606); // alpha test always, alpha blend
    w.u32(1); w.u32(0); w.u32(0); w.str(name);
    decl.push(w.block(0xffffff53));
    w = new BitWriter();
    const [r, g, b, a] = e.rgba.map((x) => x / 255);
    w.str(name); w.u32(0x3f); // all colours, reflectivity and opacity
    for (const x of [0.15 * r, 0.15 * g, 0.15 * b, r, g, b, 0.2, 0.2, 0.2, 0, 0, 0, 0.1, a]) w.f32(x);
    decl.push(w.block(0xffffff54));
  }
  let v0 = 0, i0 = 0;
  els.forEach((e, k) => {
    const node = unique(e.n), res = `r${k}`, shader = looks.get(e.rgba.join(','));
    const faces = e.i / 3;
    if (!faces) { v0 += e.v; return; }
    let w = new BitWriter();
    w.str(node); parentOf(w, gname.get(e.c || 'IfcProduct')); w.str(res); w.u32(3); // front and back visible
    const nodeBlock = w.block(0xffffff22);
    w = new BitWriter();
    w.str(node); w.u32(1); w.u32(15); w.u32(1); w.u32(1); w.str(shader);
    decl.push(chain(node, 0, [nodeBlock, w.block(0xffffff45)]));
    // the mesh declaration: base mesh only, one normal per face
    w = new BitWriter();
    w.str(res); w.u32(0); w.u32(0); // chain index, normals present
    w.u32(faces); w.u32(e.v); w.u32(faces); w.u32(0); w.u32(0); w.u32(0); // faces, positions, normals, colours, tex
    w.u32(1); w.u32(0); w.u32(0); w.u32(0); // one shading, no vertex colours, no texture layers, shader 0
    w.u32(e.v); w.u32(e.v); w.u32(1000); w.u32(1000); w.u32(1000); // resolution min/max, quality
    for (const x of [0.001, 0.001, 0.001, 0.001, 0.001, 0.9, 0.5, 0.985]) w.f32(x);
    w.u32(0); // bones
    decl.push(chain(res, 1, [w.block(0xffffff31)]));
    // the base mesh
    w = new BitWriter();
    w.str(res); w.u32(0); w.u32(faces); w.u32(e.v); w.u32(faces); w.u32(0); w.u32(0); w.u32(0);
    for (let j = v0 * 3; j < (v0 + e.v) * 3; j++) w.f32(P[j]);
    for (let f = 0; f < faces; f++) {
      const a = I[i0 + 3 * f] + v0, b = I[i0 + 3 * f + 1] + v0, c = I[i0 + 3 * f + 2] + v0;
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
      const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      w.f32(nx / l); w.f32(ny / l); w.f32(nz / l);
    }
    for (let f = 0; f < faces; f++) {
      w.cu32(1, 0); // shading id, dynamic context 1
      for (let j = 0; j < 3; j++) { w.cu32(STATIC_FULL + e.v, I[i0 + 3 * f + j]); w.cu32(STATIC_FULL + faces, f); }
    }
    cont.push(w.block(0xffffff3b));
    v0 += e.v; i0 += e.i;
  });
  const size = (list) => list.reduce((s, b) => s + b.length, 0);
  const ds = size(decl), cs = size(cont);
  const h = new BitWriter();
  h.u16(256); h.u16(0); h.u32(0); h.u32(36 + ds); h.u32(36 + ds + cs); h.u32(0); h.u32(106); // version, profile, sizes (U64), UTF-8
  const out = new Uint8Array(36 + ds + cs);
  let o = 0;
  for (const b of [h.block(0x00443355), ...decl, ...cont]) { out.set(b, o); o += b.length; }
  return out;
}
