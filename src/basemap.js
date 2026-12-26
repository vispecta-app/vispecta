// Base maps from open web tile servers (XYZ tiles in Web Mercator): the tiles over an area are fetched
// once, stitched into one picture and shown like an orthophoto (orthophoto.js), so it lies flat under
// the models or draped on a terrain. Only on the user's request: no tiles are fetched otherwise.
// No UI here (testable in Node): app/basemap.js has the dialog.

/** Background pictures. attribution: the lines shown in the view while the map is on, as each licence asks (the same line once). */
export const BASEMAPS = {
  // Sentinel-2 cloudless 2016 is the year EOX gives under CC BY 4.0 (later years are CC BY-NC-SA 4.0)
  s2: {
    name: 'Sentinel-2 cloudless 2016 (EOX)',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    maxZoom: 14,
    attribution: ['Sentinel-2 cloudless – https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017), CC BY 4.0'],
  },
  osm: {
    name: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    attribution: ['© OpenStreetMap contributors'],
  },
};

/** OpenRailwayMap: a transparent layer over the picture. */
export const RAILWAY_STYLES = ['standard', 'maxspeed', 'signals', 'electrification', 'gauge'];
export const RAILWAY = {
  name: 'OpenRailwayMap',
  url: 'https://tiles.openrailwaymap.org/{style}/{z}/{x}/{y}.png',
  maxZoom: 19,
  attribution: ['© OpenStreetMap contributors', 'style: OpenRailwayMap (CC BY-SA 2.0)'],
};

const TILE = 256, R = 6378137;

/** WGS 84 (lon, lat in degrees) -> Web Mercator EPSG:3857 (m). */
export const toMercator = (lon, lat) => [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
/** Web Mercator (m) -> tile coordinates at zoom z (fractional; y grows to the south). */
const toTile = (x, y, z) => { const n = 2 ** z, w = 2 * Math.PI * R; return [(x / w + 0.5) * n, (0.5 - y / w) * n]; };
/** Tile coordinates at zoom z -> Web Mercator (m). */
const fromTile = (tx, ty, z) => { const n = 2 ** z, w = 2 * Math.PI * R; return [(tx / n - 0.5) * w, (0.5 - ty / n) * w]; };

/**
 * The tiles covering a Web Mercator box [x0, y0, x1, y1]: the highest zoom up to maxZoom where the picture
 * stays at most maxPx a side. {z, x0, y0, nx, ny, corners}: corners of the tile block in EPSG:3857
 * (upper left, upper right, lower right, lower left), as readOrthophoto gives them.
 */
export function tileBlock([x0, y0, x1, y1], { maxZoom = 19, maxPx = 4096 } = {}) {
  for (let z = maxZoom; z >= 0; z--) {
    const [a, b] = toTile(x0, y1, z), [c, d] = toTile(x1, y0, z);
    const tx0 = Math.floor(a), ty0 = Math.floor(b), nx = Math.floor(c) - tx0 + 1, ny = Math.floor(d) - ty0 + 1;
    if ((nx > 1 || ny > 1) && Math.max(nx, ny) * TILE > maxPx && z > 0) continue;
    const at = (i, j) => fromTile(tx0 + i, ty0 + j, z);
    return { z, x0: tx0, y0: ty0, nx, ny, corners: [at(0, 0), at(nx, 0), at(nx, ny), at(0, ny)] };
  }
  return null;
}

export const tileUrl = (tpl, z, x, y, style = '') => tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{style}', style);

/**
 * Fetches and stitches the tiles of a block into RGBA, layer by layer (the first one at the bottom).
 * layers: [{url, style}]; getTile(url) -> an ImageBitmap-like source (or null when it failed);
 * ctx: a 2D canvas context nx·256 × ny·256. Returns how many tiles of each layer failed.
 */
export async function drawBlock(block, layers, getTile, ctx, onProgress = () => {}) {
  const jobs = [];
  layers.forEach((l, li) => {
    for (let j = 0; j < block.ny; j++) for (let i = 0; i < block.nx; i++) jobs.push({ li, i, j, url: tileUrl(l.url, block.z, block.x0 + i, block.y0 + j, l.style) });
  });
  const tiles = new Array(jobs.length), failed = layers.map(() => 0);
  let next = 0, done = 0;
  // a few at a time, as a map page in a browser fetches them
  const worker = async () => {
    while (next < jobs.length) {
      const k = next++;
      tiles[k] = await getTile(jobs[k].url).catch(() => null);
      if (!tiles[k]) failed[jobs[k].li]++;
      onProgress(++done / jobs.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, worker));
  jobs.forEach((jb, k) => { if (tiles[k]) ctx.drawImage(tiles[k], jb.i * TILE, jb.j * TILE, TILE, TILE); });
  for (const t of tiles) t?.close?.();
  return failed;
}
