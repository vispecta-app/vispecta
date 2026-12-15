// GeoTIFF rasters: is a file a picture (an orthophoto) or a height model, where does it lie, and the
// picture itself, made small enough for a texture. Without UI, used by main.js and terrain-worker.js.
import { fromBlob } from 'geotiff';

/**
 * A picture rather than heights: colour (RGB, palette, CMYK, YCbCr, Lab), three or more bands, or one
 * band of 8 bits or less. Heights are one band of floats or 16/32-bit integers (e.g. DHM/Terræn).
 * tags: {samples, bits, format (1 uint, 2 int, 3 float), photometric}.
 */
export function isImageRaster({ samples = 1, bits = 8, format = 1, photometric = 1 }) {
  if (format === 3) return false;
  if ([2, 3, 5, 6, 8].includes(photometric)) return true;
  return samples >= 3 || bits <= 8;
}

/** The tags isImageRaster needs, from a geotiff.js image. */
export function rasterTags(img) {
  const fd = img.fileDirectory;
  return { samples: img.getSamplesPerPixel(), bits: img.getBitsPerSample(0), format: img.getSampleFormat(0), photometric: fd.getValue('PhotometricInterpretation') };
}

/** Whether a TIFF file is an orthophoto (reads only its header); false when it cannot be read. */
export async function isOrthophoto(file) {
  try { return isImageRaster(rasterTags(await (await fromBlob(file)).getImage())); } catch { return false; }
}

/**
 * A world file (.tfw/.wld: A D B E C F, C/F the centre of the upper left pixel) as the affine
 * [a, b, c, d, e, f] from a pixel corner (x right, y down) to map: E = a x + b y + c, N = d x + e y + f.
 */
export function parseWorldFile(text) {
  const v = String(text).trim().split(/\s+/).map(Number);
  if (v.length < 6 || v.slice(0, 6).some((x) => !Number.isFinite(x)) || (v[0] === 0 && v[2] === 0)) return null;
  const [A, D, B, E, C, F] = v;
  return [A, B, C - A / 2 - B / 2, D, E, F - D / 2 - E / 2];
}

/** The affine of a GeoTIFF (ModelTransformation, or tie point and pixel scale), null without one. */
export function geoAffine(img) {
  const mt = img.fileDirectory.getValue('ModelTransformation');
  if (mt?.length >= 8) return [mt[0], mt[1], mt[3], mt[4], mt[5], mt[7]];
  try {
    const [oe, on] = img.getOrigin(), [re, rn] = img.getResolution();
    return [re, 0, oe, 0, rn, on];
  } catch { return null; }
}

/**
 * An orthophoto, read for a texture: RGBA at most maxSize px a side, the map position of its four
 * corners (upper left, upper right, lower right, lower left) and the EPSG code it names.
 * world: the text of a world file, used when the TIFF has no georeference of its own.
 */
export async function readOrthophoto(img, { world = null, maxSize = 4096 } = {}) {
  const W = img.getWidth(), H = img.getHeight();
  const aff = geoAffine(img) || (world && parseWorldFile(world));
  if (!aff) throw new Error('no georeference (GeoTIFF tags or a world file .tfw)');
  let keys = null;
  try { keys = img.getGeoKeys(); } catch { keys = null; }
  const code = keys?.ProjectedCSTypeGeoKey && keys.ProjectedCSTypeGeoKey !== 32767 ? `EPSG:${keys.ProjectedCSTypeGeoKey}` : null;
  const k = Math.min(1, maxSize / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const px = await img.readRGB({ width: w, height: h, resampleMethod: 'bilinear', interleave: true, enableAlpha: true });
  const ch = px.length / (w * h);
  const tags = rasterTags(img);
  // RGB keeps its own bit depth; the other kinds come as 0–255 already
  const s = tags.photometric === 2 && tags.bits > 8 ? 255 / (2 ** tags.bits - 1) : 1;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++, j += ch) {
    rgba[i * 4] = px[j] * s; rgba[i * 4 + 1] = px[j + 1] * s; rgba[i * 4 + 2] = px[j + 2] * s;
    rgba[i * 4 + 3] = ch > 3 ? px[j + 3] * s : 255;
  }
  const at = (x, y) => [aff[0] * x + aff[1] * y + aff[2], aff[3] * x + aff[4] * y + aff[5]];
  return { rgba, w, h, W, H, corners: [at(0, 0), at(W, 0), at(W, H), at(0, H)], cell: Math.hypot(aff[0], aff[3]), crs: code, alpha: ch > 3 };
}
