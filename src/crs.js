// Coordinate systems (#107): the project has one map coordinate system (CRS), and models, point
// clouds and terrain in another are converted into it on the fly – point clouds and terrain point
// by point, IFC models with a similarity transform fitted over their extent (and point by point
// where that is not exact enough). Heights are not converted.
//
// Conversion with proj4js (MIT), locally. The common Danish and German systems are built in; any
// other EPSG code is looked up once (epsg.io) and kept in this browser and in the project.
import proj4 from 'proj4';

const GRS80 = '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
// DHDN: the Germany-wide 7-parameter set (about 1–3 m; BeTA2007 is not built in)
const DHDN = '+ellps=bessel +towgs84=598.1,73.7,418.2,0.202,0.045,-2.455,6.7 +units=m +no_defs';
// DB_REF: the Deutsche Bahn reference frame, 7 parameters to ETRS89 (EPSG:5826)
const DBREF = '+ellps=bessel +towgs84=584.9636,107.7175,413.8067,1.1155,0.2824,-3.1384,7.9922 +units=m +no_defs';
// older national datums with their EPSG 7-parameter (or 3-parameter) sets to ETRS89 (#219)
const RD = '+ellps=bessel +towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs';
const BD72 = '+ellps=intl +towgs84=-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs';
const OSGB = '+ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs';
const CH = '+ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs';
const MGI = '+ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs';
const SJTSK = '+ellps=bessel +towgs84=572.213,85.334,461.94,4.9732,1.529,5.2484,3.5378 +units=m +no_defs';
const tm = (lon, k, x0, y0, lat0 = 0) => `+proj=tmerc +lat_0=${lat0} +lon_0=${lon} +k=${k} +x_0=${x0} +y_0=${y0} ${GRS80}`;

/** Built-in systems: code -> [name, proj4 definition, group, accuracy note key or null]. */
export const CRS_LIST = {
  'EPSG:25832': ['ETRS89 / UTM zone 32N', `+proj=utm +zone=32 ${GRS80}`, 'dk'],
  'EPSG:25833': ['ETRS89 / UTM zone 33N', `+proj=utm +zone=33 ${GRS80}`, 'dk'],
  'EPSG:4093': ['ETRS89 / DKTM1', `+proj=tmerc +lat_0=0 +lon_0=9 +k=0.99998 +x_0=200000 +y_0=-5000000 ${GRS80}`, 'dk'],
  'EPSG:4094': ['ETRS89 / DKTM2', `+proj=tmerc +lat_0=0 +lon_0=10 +k=0.99998 +x_0=400000 +y_0=-5000000 ${GRS80}`, 'dk'],
  'EPSG:4095': ['ETRS89 / DKTM3', `+proj=tmerc +lat_0=0 +lon_0=11.75 +k=0.99998 +x_0=600000 +y_0=-5000000 ${GRS80}`, 'dk'],
  'EPSG:4096': ['ETRS89 / DKTM4', `+proj=tmerc +lat_0=0 +lon_0=15 +k=1 +x_0=800000 +y_0=-5000000 ${GRS80}`, 'dk'],
  'EPSG:2196': ['ETRS89 / Kp2000 Jylland', `+proj=tmerc +lat_0=0 +lon_0=9.5 +k=0.99995 +x_0=200000 +y_0=0 ${GRS80}`, 'dk'],
  'EPSG:2197': ['ETRS89 / Kp2000 Sjælland', `+proj=tmerc +lat_0=0 +lon_0=12 +k=0.99995 +x_0=500000 +y_0=0 ${GRS80}`, 'dk'],
  'EPSG:2198': ['ETRS89 / Kp2000 Bornholm', `+proj=tmerc +lat_0=0 +lon_0=15 +k=1 +x_0=900000 +y_0=0 ${GRS80}`, 'dk'],
  'EPSG:32632': ['WGS 84 / UTM zone 32N', '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs', 'world'],
  'EPSG:32633': ['WGS 84 / UTM zone 33N', '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs', 'world'],
  'EPSG:31466': ['DHDN / Gauss-Krüger zone 2', `+proj=tmerc +lat_0=0 +lon_0=6 +k=1 +x_0=2500000 +y_0=0 ${DHDN}`, 'de', 'dhdn'],
  'EPSG:31467': ['DHDN / Gauss-Krüger zone 3', `+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 ${DHDN}`, 'de', 'dhdn'],
  'EPSG:31468': ['DHDN / Gauss-Krüger zone 4', `+proj=tmerc +lat_0=0 +lon_0=12 +k=1 +x_0=4500000 +y_0=0 ${DHDN}`, 'de', 'dhdn'],
  'EPSG:31469': ['DHDN / Gauss-Krüger zone 5', `+proj=tmerc +lat_0=0 +lon_0=15 +k=1 +x_0=5500000 +y_0=0 ${DHDN}`, 'de', 'dhdn'],
  'EPSG:5682': ['DB_REF / 3-degree Gauss-Krüger zone 2 (E-N)', `+proj=tmerc +lat_0=0 +lon_0=6 +k=1 +x_0=2500000 +y_0=0 ${DBREF}`, 'de', 'dbref'],
  'EPSG:5683': ['DB_REF / 3-degree Gauss-Krüger zone 3 (E-N)', `+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 ${DBREF}`, 'de', 'dbref'],
  'EPSG:5684': ['DB_REF / 3-degree Gauss-Krüger zone 4 (E-N)', `+proj=tmerc +lat_0=0 +lon_0=12 +k=1 +x_0=4500000 +y_0=0 ${DBREF}`, 'de', 'dbref'],
  'EPSG:5685': ['DB_REF / 3-degree Gauss-Krüger zone 5 (E-N)', `+proj=tmerc +lat_0=0 +lon_0=15 +k=1 +x_0=5500000 +y_0=0 ${DBREF}`, 'de', 'dbref'],
  'EPSG:4647': ['ETRS89 / UTM zone 32N (zE-N)', tm(9, 0.9996, 32500000, 0), 'de'],
  'EPSG:5650': ['ETRS89 / UTM zone 33N (zE-N)', tm(15, 0.9996, 33500000, 0), 'de'],
  // Europe-wide (#219) and worldwide: groups with a key of their own; national groups are ISO country codes
  'EPSG:3035': ['ETRS89-extended / LAEA Europe', `+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 ${GRS80}`, 'eu'],
  'EPSG:3034': ['ETRS89-extended / LCC Europe', `+proj=lcc +lat_0=52 +lon_0=10 +lat_1=35 +lat_2=65 +x_0=4000000 +y_0=2800000 ${GRS80}`, 'eu'],
  ...Object.fromEntries([29, 30, 31, 34, 35].map((z) => [`EPSG:258${z}`, [`ETRS89 / UTM zone ${z}N`, `+proj=utm +zone=${z} ${GRS80}`, 'eu']])),
  'EPSG:3006': ['SWEREF99 TM', `+proj=utm +zone=33 ${GRS80}`, 'se'],
  ...Object.fromEntries([[3007, '12 00', 12], [3008, '13 30', 13.5], [3012, '14 15', 14.25], [3009, '15 00', 15], [3013, '15 45', 15.75], [3010, '16 30', 16.5],
    [3014, '17 15', 17.25], [3011, '18 00', 18], [3015, '18 45', 18.75], [3016, '20 15', 20.25], [3017, '21 45', 21.75], [3018, '23 15', 23.25]]
    .map(([c, n, lon]) => [`EPSG:${c}`, [`SWEREF99 ${n}`, tm(lon, 1, 150000, 0), 'se']])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => i + 5).map((z) => [`EPSG:${5100 + z}`, [`ETRS89 / NTM zone ${z}`, tm(z + 0.5, 1, 100000, 1000000, 58), 'no']])),
  'EPSG:3067': ['ETRS89 / TM35FIN(E,N)', `+proj=utm +zone=35 ${GRS80}`, 'fi'],
  'EPSG:28992': ['Amersfoort / RD New', `+proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 ${RD}`, 'nl', 'helmert'],
  'EPSG:3812': ['ETRS89 / Belgian Lambert 2008', `+proj=lcc +lat_0=50.797815 +lon_0=4.35921583333333 +lat_1=49.8333333333333 +lat_2=51.1666666666667 +x_0=649328 +y_0=665262 ${GRS80}`, 'be'],
  'EPSG:31370': ['BD72 / Belgian Lambert 72', `+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 ${BD72}`, 'be', 'helmert'],
  'EPSG:2154': ['RGF93 / Lambert-93', `+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 ${GRS80}`, 'fr'],
  'EPSG:27700': ['OSGB36 / British National Grid', `+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 ${OSGB}`, 'gb', 'helmert'],
  'EPSG:2157': ['IRENET95 / Irish Transverse Mercator', tm(-8, 0.99982, 600000, 750000, 53.5), 'ie'],
  'EPSG:2056': ['CH1903+ / LV95', `+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 ${CH}`, 'ch', 'helmert'],
  'EPSG:21781': ['CH1903 / LV03', `+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=600000 +y_0=200000 ${CH}`, 'ch', 'helmert'],
  'EPSG:31254': ['MGI / Austria GK West', `+proj=tmerc +lat_0=0 +lon_0=10.3333333333333 +k=1 +x_0=0 +y_0=-5000000 ${MGI}`, 'at', 'helmert'],
  'EPSG:31255': ['MGI / Austria GK Central', `+proj=tmerc +lat_0=0 +lon_0=13.3333333333333 +k=1 +x_0=0 +y_0=-5000000 ${MGI}`, 'at', 'helmert'],
  'EPSG:31256': ['MGI / Austria GK East', `+proj=tmerc +lat_0=0 +lon_0=16.3333333333333 +k=1 +x_0=0 +y_0=-5000000 ${MGI}`, 'at', 'helmert'],
  'EPSG:31287': ['MGI / Austria Lambert', `+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 ${MGI}`, 'at', 'helmert'],
  'EPSG:2180': ['ETRS89 / Poland CS92', tm(19, 0.9993, 500000, -5300000), 'pl'],
  'EPSG:5514': ['S-JTSK / Krovak East North', `+proj=krovak +lat_0=49.5 +lon_0=24.8333333333333 +alpha=30.2881397527778 +k=0.9999 +x_0=0 +y_0=0 ${SJTSK}`, 'cz', 'helmert'],
};

// systems added by the user (EPSG codes looked up, or pasted proj4 definitions): code -> [name, def]
const CUSTOM_KEY = 'vispecta.crs.custom';
// Definitions also come from projects and saved data: only well-formed codes and [name, def] pairs
// are taken, into an object without a prototype (a key such as "__proto__" stays a plain key).
const CODE_RE = /^(EPSG:\d{4,6}|PROJ:[0-9a-z]{1,13})$/;
const validDef = (code, v) => CODE_RE.test(code) && Array.isArray(v) && typeof v[1] === 'string' && v[1].length < 4096;
let custom = Object.create(null);
try {
  const saved = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '{}');
  for (const [code, v] of Object.entries(saved && typeof saved === 'object' ? saved : {})) if (validDef(code, v)) custom[code] = [String(v[0] || code), v[1]];
} catch { /* ignore */ }
const saveCustom = () => { try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(custom)); } catch { /* ignore */ } };

/** All known systems: [{code, name, group, note}]. */
export function crsOptions() {
  const out = Object.entries(CRS_LIST).map(([code, [name, , group, note]]) => ({ code, name, group, note: note || null }));
  for (const [code, [name]] of Object.entries(custom)) if (!CRS_LIST[code]) out.push({ code, name, group: 'custom', note: null });
  return out;
}

export const crsName = (code) => (code ? CRS_LIST[code]?.[0] || custom[code]?.[0] || code : '');
export const crsNote = (code) => CRS_LIST[code]?.[3] || null;
export const crsKnown = (code) => !!(code && (CRS_LIST[code] || custom[code]));
// systems used inside the app only (web map tiles, #basemap), not offered in the lists
const INTERNAL = {
  'EPSG:4326': '+proj=longlat +datum=WGS84 +no_defs',
  'EPSG:3857': '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs',
};
const defOf = (code) => CRS_LIST[code]?.[1] || custom[code]?.[1] || INTERNAL[code] || null;

/** Custom definitions to keep with a project. */
export function customDefs(codes) {
  const out = {};
  for (const c of codes) if (custom[c] && !CRS_LIST[c]) out[c] = custom[c];
  return out;
}
/** Adds definitions (from a project). */
export function addDefs(defs) {
  let n = 0;
  for (const [code, v] of Object.entries(defs || {})) {
    if (CRS_LIST[code] || !validDef(code, v)) continue;
    custom[code] = [String(v[0] || code), v[1]]; n++;
  }
  if (n) saveCustom();
}

/**
 * Looks up an EPSG code (epsg.io, once), or takes a proj4 definition that is pasted. Returns the code.
 * Throws when the code is unknown or not a projected system in metres.
 */
export async function defineCrs(input) {
  const s = String(input || '').trim();
  if (s.startsWith('+proj=')) {
    if (s.length >= 4096) throw new Error('definition too long');
    proj4(s); // throws if it cannot be read
    const code = `PROJ:${hashText(s)}`;
    custom[code] = [s.replace(/\s+\+no_defs.*$/, '').slice(0, 60), s];
    saveCustom();
    return code;
  }
  const code = normalizeCrs(s);
  if (!code) throw new Error('not an EPSG code');
  if (crsKnown(code)) return code;
  const n = code.split(':')[1];
  const [def, name] = await Promise.all([
    fetch(`https://epsg.io/${n}.proj4`).then((r) => { if (!r.ok) throw new Error(`EPSG:${n} not found`); return r.text(); }),
    fetch(`https://epsg.io/${n}.wkt`).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
  ]);
  if (!/\+proj=/.test(def)) throw new Error(`EPSG:${n} not found`);
  if (/\+proj=longlat/.test(def)) throw new Error(`EPSG:${n} is geographic (degrees), not a map projection`);
  proj4(def);
  custom[code] = [/^\w+\["([^"]+)"/.exec(name)?.[1] || code, def.trim()];
  saveCustom();
  return code;
}

function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * An EPSG code from what files write: "EPSG:25832", "urn:ogc:def:crs:EPSG::25832", "25832",
 * a WKT with AUTHORITY["EPSG","25832"] / ID["EPSG",25832], or a name such as "ETRS89 / UTM zone 32N",
 * "ETRS89_UTM32", "UTM32", "DKTM1", "Kp2000 Jylland", "DB_REF GK3". null when it cannot be told.
 */
export function normalizeCrs(text) {
  if (text === null || text === undefined) return null;
  const s = String(text).trim();
  if (!s) return null;
  if (/^PROJ:/.test(s)) return s;
  // the outermost authority of a WKT is the last one
  const auth = [...s.matchAll(/(?:AUTHORITY|ID)\[\s*"EPSG"\s*,\s*"?(\d{4,6})"?\s*\]/gi)];
  if (auth.length) return `EPSG:${auth.at(-1)[1]}`;
  let m = /EPSG\D{0,3}(\d{4,6})/i.exec(s) || /^(\d{4,6})$/.exec(s);
  if (m) return `EPSG:${m[1]}`;
  const u = s.toUpperCase().replace(/[\s_/-]+/g, ' ');
  const named = Object.keys(CRS_LIST).find((c) => nameKey(CRS_LIST[c][0]) === nameKey(s)); // a built-in name as written (#219)
  if (named) return named;
  m = /UTM (?:ZONE )?(29|3[0-5])\s*N?\b/.exec(u) || /UTM(29|3[0-5])(?!\d)/.exec(u.replace(/ /g, ''));
  if (m) return /WGS ?84/.test(u) ? `EPSG:326${m[1]}` : `EPSG:258${m[1]}`;
  m = /DKTM ?([1-4])/.exec(u);
  if (m) return `EPSG:${4092 + +m[1]}`;
  if (/KP ?2000/.test(u)) {
    if (/JYL|JUT/.test(u)) return 'EPSG:2196';
    if (/SJ|ZEAL/.test(u)) return 'EPSG:2197';
    if (/BORN/.test(u)) return 'EPSG:2198';
  }
  m = /DB ?REF.*?(?:ZONE|GK) ?([2-5])/.exec(u);
  if (m) return `EPSG:${5680 + +m[1]}`;
  m = /(?:DHDN|GAUSS ?KR[UÜ]GER|\bGK\b).*?(?:ZONE|GK) ?([2-5])/.exec(u);
  if (m) return `EPSG:${31464 + +m[1]}`;
  return null;
}

const nameKey = (n) => String(n).toUpperCase().replace(/[^0-9A-Z]+/g, '');

/** A converter between two systems: (x, y) -> [x, y]; null when either is unknown, identity when the same. */
export function converter(from, to) {
  if (!from || !to) return null;
  if (from === to) return (x, y) => [x, y];
  const a = defOf(from), b = defOf(to);
  if (!a || !b) return null;
  const p = proj4(a, b);
  return (x, y) => p.forward([x, y]);
}

/** Longitude, latitude (ETRS89/WGS84, degrees) into the system `to`, null when it is not known. */
export function lonLatConverter(to) {
  const b = defOf(to);
  if (!b) return null;
  const p = proj4(`+proj=longlat ${GRS80}`, b);
  return (lon, lat) => p.forward([lon, lat]);
}

/**
 * Map coordinates (e, n) in the system `from` in the extra display systems (#229): [{code, e, n}];
 * a system that cannot be converted into is left out.
 */
export function inDisplaySystems(codes, from, e, n) {
  const out = [];
  for (const code of codes || []) {
    if (!code || code === from) continue;
    const f = converter(from, code);
    if (!f) continue;
    const [x, y] = f(e, n);
    if (Number.isFinite(x) && Number.isFinite(y)) out.push({ code, e: x, n: y });
  }
  return out;
}

/**
 * The 2D similarity transform (x' = a·x − b·y + tx, y' = b·x + a·y + ty) closest to `fn` over a
 * box [x0, y0, x1, y1] (least squares on a 7 × 7 grid), and its largest deviation from `fn` there (m).
 * Coordinates are taken relative to the box centre, so large map coordinates keep their precision.
 */
export function fitSimilarity(fn, [x0, y0, x1, y1]) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const [qx, qy] = fn(cx, cy);
  const N = 7, pts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = x0 + ((x1 - x0) * i) / (N - 1), y = y0 + ((y1 - y0) * j) / (N - 1);
    const [u, v] = fn(x, y);
    pts.push([x - cx, y - cy, u - qx, v - qy]);
  }
  // normal equations for a, b (the centre is the centroid of the grid, so tx, ty follow)
  let sxx = 0, sa = 0, sb = 0;
  for (const [x, y, u, v] of pts) { sxx += x * x + y * y; sa += x * u + y * v; sb += x * v - y * u; }
  const a = sxx ? sa / sxx : 1, b = sxx ? sb / sxx : 0;
  let mu = 0, mv = 0;
  for (const [x, y, u, v] of pts) { mu += u - (a * x - b * y); mv += v - (b * x + a * y); }
  mu /= pts.length; mv /= pts.length;
  let res = 0;
  for (const [x, y, u, v] of pts) res = Math.max(res, Math.hypot(a * x - b * y + mu - u, b * x + a * y + mv - v));
  // back to absolute coordinates: x' = a(x − cx) − b(y − cy) + qx + mu
  return { a, b, tx: qx + mu - a * cx + b * cy, ty: qy + mv - b * cx - a * cy, residual: res };
}
