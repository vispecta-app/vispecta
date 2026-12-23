// The report logo (#339): an image kept in this browser (Settings → Reports), placed in the header of
// every PDF, SVG and HTML report. Stored as a JPEG on white, so the PDF writer can embed it as is.
const KEY = 'vispecta.reportLogo';
let cache = { s: undefined, v: null };

/** {dataUrl, width, height, jpeg: {bytes, width, height}} or null when there is none. */
export function reportLogo() {
  let s = null;
  try { s = globalThis.localStorage?.getItem(KEY) || null; } catch { /* ignore */ }
  if (s === cache.s) return cache.v;
  let v = null;
  try {
    const o = s && JSON.parse(s);
    if (o?.dataUrl && o.width > 0 && o.height > 0) {
      const bytes = Uint8Array.from(atob(o.dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
      v = { ...o, jpeg: { bytes, width: o.width, height: o.height } };
    }
  } catch { /* a broken entry: no logo */ }
  cache = { s, v };
  return v;
}

/** Reads an image file (PNG, JPEG, SVG …) and keeps it as the logo: a JPEG on white, at most 800 px. */
export async function setReportLogo(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('no size');
    const sc = Math.min(1, 800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * sc));
    c.height = Math.max(1, Math.round(img.naturalHeight * sc));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    localStorage.setItem(KEY, JSON.stringify({ dataUrl: c.toDataURL('image/jpeg', 0.9), width: c.width, height: c.height }));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function clearReportLogo() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/** [w, h] of the logo inside maxW × maxH, keeping its aspect. */
export function logoSize(logo, maxW, maxH) {
  const a = logo.width / logo.height;
  return maxH * a > maxW ? [maxW, maxW / a] : [maxH * a, maxH];
}
