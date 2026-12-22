// Point cloud reader (#27): LAS, LAZ, E57 (#52), XYZ/CSV/TXT/PTS, PTX (#330) and PLY, read locally in a worker and thinned
// to a point budget while reading.
//
// Thinning: a voxel grid (one point per cell) whose cell size is chosen from the extent and the
// budget, so the cloud keeps an even density; if a dense cloud still has more cells than the
// budget, the kept points are replaced at random (reservoir sampling), so the result stays even.
// Coordinates are kept relative to an origin (the first point, in double precision), so large
// map coordinates (UTM / DKS) don't lose precision in the Float32 arrays.
//
// Message in: { file, budget }. Messages out: { progress }, { done: result } or { error }.
import createLazPerf from 'laz-perf/lib/worker/laz-perf.js';
import lazWasm from 'laz-perf/lib/worker/laz-perf.wasm?url';
import { readE57 } from './e57.js';
import { lasCrs } from './lascrs.js';
import { Sink } from './pointsink.js';

self.onmessage = async ({ data }) => {
  try {
    const result = await read(data.file, data.budget || 5e6);
    const t = [result.positions.buffer];
    for (const k of ['colors', 'intensity', 'classes']) if (result[k]) t.push(result[k].buffer);
    self.postMessage({ done: result }, t);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};

const progress = (f) => self.postMessage({ progress: f });

async function read(file, budget) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.las') || name.endsWith('.laz')) return readLas(file, budget);
  if (name.endsWith('.ply')) return readPly(file, budget);
  if (name.endsWith('.ptx')) return readPtx(file, budget);
  if (name.endsWith('.e57')) return readE57(file, (total, bounds, opts) => new Sink(budget, total, bounds, opts), progress);
  return readText(file, budget);
}

// ------------------------------------------------------------------ LAS / LAZ
const RGB_AT = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };

function lasHeader(buf) {
  const v = new DataView(buf);
  const sig = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
  if (sig !== 'LASF') throw new Error('Not a LAS/LAZ file');
  const major = v.getUint8(24), minor = v.getUint8(25);
  const offset = v.getUint32(96, true);
  const fmtRaw = v.getUint8(104);
  const compressed = (fmtRaw & 0x80) !== 0 || (fmtRaw & 0x40) !== 0;
  const fmt = fmtRaw & 0x3f;
  const recLen = v.getUint16(105, true);
  let count = v.getUint32(107, true);
  if (major === 1 && minor >= 4 && v.byteLength >= 255) {
    const c64 = Number(v.getBigUint64(247, true));
    if (c64 > 0) count = c64;
  }
  const f = (o) => v.getFloat64(o, true);
  return {
    major, minor, offset, fmt, recLen, count, compressed,
    scale: [f(131), f(139), f(147)], off: [f(155), f(163), f(171)],
    bounds: [f(187), f(203), f(219), f(179), f(195), f(211)], // min x y z, max x y z
  };
}

/** Reads one point record (DataView at byte o) into the sink. */
function lasPoint(sink, h, v, o) {
  const x = v.getInt32(o, true) * h.scale[0] + h.off[0];
  const y = v.getInt32(o + 4, true) * h.scale[1] + h.off[1];
  const z = v.getInt32(o + 8, true) * h.scale[2] + h.off[2];
  const s = sink.add(x, y, z);
  if (s < 0) return;
  if (sink.int) sink.int[s] = v.getUint16(o + 12, true);
  if (sink.cls) sink.cls[s] = h.fmt >= 6 ? v.getUint8(o + 16) : v.getUint8(o + 15) & 31;
  if (sink.rgb) {
    const r = v.getUint16(o + h.rgbAt, true), g = v.getUint16(o + h.rgbAt + 2, true), b = v.getUint16(o + h.rgbAt + 4, true);
    const m = Math.max(r, g, b);
    if (m > sink.rgbMax) sink.rgbMax = m;
    sink.rgb[s * 3] = r; sink.rgb[s * 3 + 1] = g; sink.rgb[s * 3 + 2] = b; // scaled below
  }
}

async function readLas(file, budget) {
  const head = await file.slice(0, 375).arrayBuffer();
  const h = lasHeader(head);
  h.rgbAt = RGB_AT[h.fmt];
  const raw16 = h.rgbAt !== undefined;
  // colours are 16 bit in LAS: collect them as 16 bit first, scale to 8 bit at the end
  const sink = new Sink(budget, h.count, h.bounds, { intensity: true, classes: true });
  if (raw16) sink.rgb = new Uint16Array(sink.budget * 3);
  const lowerName = file.name.toLowerCase();
  if (h.compressed || lowerName.endsWith('.laz')) await readLaz(file, h, sink);
  else {
    const CHUNK = Math.max(1, Math.floor((32 << 20) / h.recLen)); // points per chunk (~32 MB)
    for (let i = 0; i < h.count; i += CHUNK) {
      const n = Math.min(CHUNK, h.count - i);
      const buf = await file.slice(h.offset + i * h.recLen, h.offset + (i + n) * h.recLen).arrayBuffer();
      const v = new DataView(buf);
      for (let k = 0; k < n; k++) lasPoint(sink, h, v, k * h.recLen);
      progress((i + n) / h.count);
    }
  }
  const out = sink.result(h.compressed ? 'LAZ' : 'LAS');
  if (raw16 && sink.rgbMax > 0) {
    const src = sink.rgb, k = sink.rgbMax > 255 ? 1 / 257 : 1, c = new Uint8Array(out.count * 3);
    for (let i = 0; i < c.length; i++) c[i] = Math.min(255, Math.round(src[i] * k));
    out.colors = c;
  }
  out.version = `${h.major}.${h.minor}`;
  // the coordinate system in the file's records (#107)
  try {
    const hv = new DataView(head);
    const hs = hv.getUint16(94, true), nv = hv.getUint32(100, true);
    out.crs = lasCrs(new Uint8Array(await file.slice(0, Math.min(h.offset, 1 << 20)).arrayBuffer()), hs, nv);
  } catch { out.crs = null; }
  out.pointFormat = h.fmt;
  return out;
}

async function readLaz(file, h, sink) {
  const laz = await createLazPerf({ locateFile: (p) => (p.endsWith('.wasm') ? lazWasm : p) });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const filePtr = laz._malloc(bytes.byteLength);
  laz.HEAPU8.set(bytes, filePtr);
  const reader = new laz.LASZip();
  try {
    reader.open(filePtr, bytes.byteLength);
    const count = reader.getCount(), len = reader.getPointLength();
    const ptPtr = laz._malloc(len);
    const step = Math.max(1, Math.floor(count / 100));
    // one view on the point buffer for all points (a new DataView per point is slow); made again
    // only if the WASM memory grows and its buffer changes
    let buf = laz.HEAPU8.buffer, v = new DataView(buf, ptPtr, len);
    for (let i = 0; i < count; i++) {
      reader.getPoint(ptPtr);
      if (laz.HEAPU8.buffer !== buf) { buf = laz.HEAPU8.buffer; v = new DataView(buf, ptPtr, len); }
      lasPoint(sink, h, v, 0);
      if (i % step === 0) progress(i / count);
    }
    laz._free(ptPtr);
  } finally {
    reader.delete();
    laz._free(filePtr);
  }
}

// ------------------------------------------------------------------ text: XYZ / CSV / TXT / PTS
async function readText(file, budget) {
  // first pass is skipped: the extent is unknown, so the grid is built from the first megabytes
  const firstBytes = await file.slice(0, 4 << 20).text();
  const head = firstBytes.split(/\r?\n/).slice(0, 20000);
  const split = splitterFor(head);
  const probe = parseLines(head, split);
  if (!probe.rows.length) throw new Error('No point coordinates found in the file');
  const cols = probe.cols;
  const estTotal = Math.round(probe.rows.length * (file.size / Math.max(1, firstBytes.length)));
  const b = boundsOf(probe.rows);
  // widen the sampled extent a little, the rest of the file may reach further
  const pad = [(b[3] - b[0]) * 0.5 + 1, (b[4] - b[1]) * 0.5 + 1, (b[5] - b[2]) * 0.5 + 1];
  const bounds = [b[0] - pad[0], b[1] - pad[1], b[2] - pad[2], b[3] + pad[0], b[4] + pad[1], b[5] + pad[2]];
  const sink = new Sink(budget, estTotal, bounds, { rgb: cols.rgb >= 0, intensity: cols.intensity >= 0 });
  const CHUNK = 16 << 20;
  let rest = '';
  for (let off = 0; off < file.size; off += CHUNK) {
    const text = rest + (await file.slice(off, off + CHUNK).text());
    const lines = text.split(/\r?\n/);
    rest = off + CHUNK < file.size ? lines.pop() : '';
    for (const line of lines) addTextRow(sink, line, cols, split);
    progress(Math.min(1, (off + CHUNK) / file.size));
  }
  if (rest) addTextRow(sink, rest, cols, split);
  return sink.result(file.name.split('.').pop().toUpperCase());
}

const SPLIT = /[\s,;]+/;
// A file whose lines are split by ';' is read with ',' as the decimal sign: the CSV that Excel writes in
// Danish, German or Swedish settings ("712345,67;6178901,23;12,5", #189).
function splitterFor(lines) {
  const data = lines.filter((l) => /\d/.test(l)).slice(0, 50);
  const semi = data.length && data.filter((l) => l.includes(';')).length > data.length / 2;
  return semi ? (line) => line.trim().replace(/,/g, '.').split(/[\s;]+/) : (line) => line.trim().split(SPLIT);
}

function parseLines(lines, split) {
  const rows = [];
  let n = 0;
  for (const line of lines) {
    const p = split(line).map(Number);
    if (p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(x))) continue;
    if (p.length === 1) continue;
    rows.push(p); n = Math.max(n, p.length);
  }
  // columns: x y z | x y z i | x y z r g b | x y z i r g b (PTS)
  const cols = { intensity: -1, rgb: -1 };
  if (n >= 7) { cols.intensity = 3; cols.rgb = 4; } else if (n >= 6) cols.rgb = 3; else if (n === 4) cols.intensity = 3;
  return { rows, cols };
}

function addTextRow(sink, line, cols, split) {
  if (!line) return;
  const p = split(line);
  if (p.length < 3) return;
  const x = +p[0], y = +p[1], z = +p[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  const s = sink.add(x, y, z);
  if (s < 0) return;
  if (sink.int && cols.intensity >= 0) sink.int[s] = Math.max(0, Math.min(65535, +p[cols.intensity] || 0));
  if (sink.rgb && cols.rgb >= 0) {
    for (let k = 0; k < 3; k++) { const c = Math.max(0, Math.min(255, +p[cols.rgb + k] || 0)); sink.rgb[s * 3 + k] = c; if (c > sink.rgbMax) sink.rgbMax = c; }
  }
}

function boundsOf(rows) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const r of rows) for (let k = 0; k < 3; k++) { if (r[k] < b[k]) b[k] = r[k]; if (r[k] > b[k + 3]) b[k + 3] = r[k]; }
  return b;
}

// ------------------------------------------------------------------ PTX (Leica / Faro, #330)
// One or more scans, each: columns, rows, the scanner's position and axes (4 lines), a 4×4 transform
// (rows; the last one is the translation) and columns × rows lines "x y z intensity [r g b]" in the
// scanner's frame. 0 0 0 marks a missing point.
function ptxReader(onPoint) {
  let head = [], left = 0, M = null;
  const st = { scans: 0 };
  st.line = (line) => {
    const s = line.trim();
    if (!s) return;
    if (left > 0) {
      left--;
      const p = s.split(SPLIT);
      const x = +p[0], y = +p[1], z = +p[2];
      if ((x === 0 && y === 0 && z === 0) || !Number.isFinite(x + y + z)) return;
      onPoint(x * M[0] + y * M[4] + z * M[8] + M[12], x * M[1] + y * M[5] + z * M[9] + M[13], x * M[2] + y * M[6] + z * M[10] + M[14], p);
      return;
    }
    head.push(s);
    if (head.length < 10) return;
    M = head.slice(6, 10).flatMap((l) => l.split(SPLIT).slice(0, 4).map(Number));
    left = (+head[0]) * (+head[1]);
    head = [];
    st.scans++;
  };
  return st;
}

async function readPtx(file, budget) {
  // the extent from the first megabytes, like a text file
  const firstBytes = await file.slice(0, 4 << 20).text();
  const rows = [];
  let n = 0;
  const probe = ptxReader((x, y, z, p) => { rows.push([x, y, z]); n = Math.max(n, p.length); });
  for (const l of firstBytes.split(/\r?\n/).slice(0, -1)) probe.line(l);
  if (!rows.length) throw new Error('No point coordinates found in the file');
  const b = boundsOf(rows), pad = [(b[3] - b[0]) * 0.5 + 1, (b[4] - b[1]) * 0.5 + 1, (b[5] - b[2]) * 0.5 + 1];
  const estTotal = Math.round(rows.length * (file.size / Math.max(1, firstBytes.length)));
  const sink = new Sink(budget, estTotal, [b[0] - pad[0], b[1] - pad[1], b[2] - pad[2], b[3] + pad[0], b[4] + pad[1], b[5] + pad[2]], { rgb: n >= 7, intensity: n >= 4 });
  const rd = ptxReader((x, y, z, p) => {
    const s = sink.add(x, y, z);
    if (s < 0) return;
    if (sink.int) { const v = +p[3] || 0; sink.int[s] = Math.max(0, Math.min(65535, v <= 1 ? v * 65535 : v)); } // 0–1 in most files
    if (sink.rgb) for (let k = 0; k < 3; k++) { const c = Math.max(0, Math.min(255, +p[4 + k] || 0)); sink.rgb[s * 3 + k] = c; if (c > sink.rgbMax) sink.rgbMax = c; }
  });
  const CHUNK = 16 << 20;
  let rest = '';
  for (let off = 0; off < file.size; off += CHUNK) {
    const lines = (rest + (await file.slice(off, off + CHUNK).text())).split(/\r?\n/);
    rest = off + CHUNK < file.size ? lines.pop() : '';
    for (const line of lines) rd.line(line);
    progress(Math.min(1, (off + CHUNK) / file.size));
  }
  if (rest) rd.line(rest);
  return { ...sink.result('PTX'), scans: rd.scans };
}

// ------------------------------------------------------------------ PLY
async function readPly(file, budget) {
  const headText = await file.slice(0, 64 << 10).text();
  const end = headText.indexOf('end_header');
  if (!headText.startsWith('ply') || end < 0) throw new Error('Not a PLY file');
  const headerLen = new TextEncoder().encode(headText.slice(0, end + 'end_header'.length)).length + (headText[end + 10] === '\r' ? 2 : 1);
  const lines = headText.slice(0, end).split(/\r?\n/);
  const format = (lines.find((l) => l.startsWith('format')) || '').split(/\s+/)[1];
  let count = 0, props = [], inVertex = false;
  for (const l of lines) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'element') { inVertex = p[1] === 'vertex'; if (inVertex) count = +p[2]; }
    else if (p[0] === 'property' && inVertex) props.push({ type: p[1], name: p[2] });
  }
  const idx = (names) => props.findIndex((q) => names.includes(q.name));
  const ix = idx(['x']), iy = idx(['y']), iz = idx(['z']);
  if (ix < 0 || iy < 0 || iz < 0) throw new Error('PLY without x/y/z');
  const ir = idx(['red', 'r']), ig = idx(['green', 'g']), ib = idx(['blue', 'b']);
  const ii = idx(['intensity', 'scalar_intensity', 'scalar_Intensity']);
  const ic = idx(['classification', 'class', 'scalar_classification', 'scalar_Classification']);
  // float colours are 0–1 (#193)
  const isFloat = props.map((q) => /^(float|double)/.test(q.type));
  const rgbOf = (v, j) => Math.max(0, Math.min(255, isFloat[j] ? Math.round(v * 255) : v));
  if (format === 'ascii') {
    const text = (await file.text()).slice(headerLen);
    const rows = text.split(/\r?\n/).slice(0, count).map((l) => l.trim().split(/\s+/).map(Number));
    const b = boundsOf(rows.map((r) => [r[ix], r[iy], r[iz]]));
    const sink = new Sink(budget, count, b, { rgb: ir >= 0, intensity: ii >= 0, classes: ic >= 0 });
    for (const r of rows) {
      const s = sink.add(r[ix], r[iy], r[iz]); if (s < 0) continue;
      if (sink.rgb) for (const [k, j] of [[0, ir], [1, ig], [2, ib]]) { const c = rgbOf(r[j] || 0, j); sink.rgb[s * 3 + k] = c; if (c > sink.rgbMax) sink.rgbMax = c; }
      if (sink.int) sink.int[s] = r[ii] || 0;
      if (sink.cls) sink.cls[s] = r[ic] || 0;
    }
    return sink.result('PLY');
  }
  if (format !== 'binary_little_endian') throw new Error(`PLY format "${format}" is not supported`);
  const SIZE = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const READ = {
    char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16',
    int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64',
  };
  let stride = 0;
  const offs = props.map((q) => { const o = stride; stride += SIZE[q.type] || 4; return o; });
  const get = (v, o, j) => v[READ[props[j].type]](o + offs[j], true);
  // the extent: a quick sample of the file
  const sampleN = Math.min(count, 20000);
  const sv = new DataView(await file.slice(headerLen, headerLen + sampleN * stride).arrayBuffer());
  const rows = [];
  for (let k = 0; k < sampleN; k++) rows.push([get(sv, k * stride, ix), get(sv, k * stride, iy), get(sv, k * stride, iz)]);
  const b = boundsOf(rows), pad = [(b[3] - b[0]) * 0.5 + 1, (b[4] - b[1]) * 0.5 + 1, (b[5] - b[2]) * 0.5 + 1];
  const sink = new Sink(budget, count, [b[0] - pad[0], b[1] - pad[1], b[2] - pad[2], b[3] + pad[0], b[4] + pad[1], b[5] + pad[2]], { rgb: ir >= 0, intensity: ii >= 0, classes: ic >= 0 });
  const CHUNK = Math.max(1, Math.floor((32 << 20) / stride));
  for (let i = 0; i < count; i += CHUNK) {
    const n = Math.min(CHUNK, count - i);
    const v = new DataView(await file.slice(headerLen + i * stride, headerLen + (i + n) * stride).arrayBuffer());
    for (let k = 0; k < n; k++) {
      const o = k * stride;
      const s = sink.add(get(v, o, ix), get(v, o, iy), get(v, o, iz)); if (s < 0) continue;
      if (sink.rgb) for (const [c, j] of [[0, ir], [1, ig], [2, ib]]) { const val = rgbOf(get(v, o, j), j); sink.rgb[s * 3 + c] = val; if (val > sink.rgbMax) sink.rgbMax = val; }
      if (sink.int) sink.int[s] = get(v, o, ii);
      if (sink.cls) sink.cls[s] = get(v, o, ic);
    }
    progress((i + n) / count);
  }
  return sink.result('PLY');
}
