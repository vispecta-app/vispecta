// Writes the 3D PDF (#349) off the main thread: {meta, bin, view, texts} in, the PDF bytes out.
import { pdf3d } from './pdf3d.js';

self.onmessage = ({ data: { meta, bin, view, texts } }) => {
  try {
    const nv = meta.els.reduce((s, e) => s + e.v, 0);
    const out = pdf3d({ els: meta.els, P: new Float32Array(bin, 0, nv * 3), I: new Uint32Array(bin, nv * 12) }, view, texts);
    self.postMessage({ out }, [out.buffer]);
  } catch (e) { self.postMessage({ error: e.message || String(e) }); }
};
