// DWG / DXF drawings as a 2D base (#135), read with LibreDWG (GPL-3.0, compiled to WebAssembly,
// @mlightcad/libredwg-web) in a worker: the page stays responsive, and the 8 MB wasm is only fetched
// when a drawing is opened.
//
// Out: the model space as line segments per layer (Float64Array x, y, z pairs, in drawing units),
// texts, the layers with their colours and on/off state, the drawing's units and extent. Arcs,
// circles, ellipses, bulges and splines become polylines; blocks (INSERT, also of dimensions) are
// placed with their insertion point, scale and rotation, up to 8 levels deep.
import { LibreDwg, Dwg_File_Type, createModule } from '@mlightcad/libredwg-web';
// the package exports only its JavaScript: the wasm by its path (copied to the build with a hash)
import wasmUrl from '../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url';
import { flatten } from './cadflatten.js';

let lib = null;
async function libredwg() {
  if (!lib) lib = LibreDwg.createByWasmInstance(await createModule({ locateFile: () => wasmUrl }));
  return lib;
}

self.onmessage = async ({ data }) => {
  const { id, bytes, kind } = data;
  try {
    self.postMessage({ id, progress: 0.1 });
    const L = await libredwg();
    self.postMessage({ id, progress: 0.3 });
    const ptr = L.dwg_read_data(bytes, kind === 'dxf' ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
    if (!ptr) throw new Error('not a readable DWG/DXF file');
    let db;
    try { db = L.convert(ptr); } finally { try { L.dwg_free(ptr); } catch { /* ignore */ } }
    self.postMessage({ id, progress: 0.7 });
    const res = flatten(db);
    self.postMessage({ id, result: res }, res.layers.map((l) => l.segs.buffer));
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
