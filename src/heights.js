// Height systems per source (#230): named, and a warning when the sources differ. Heights are
// not converted (that needs geoid grids); the name only makes a mismatch visible.

/** Code -> name. 'ELL': ellipsoidal heights (GNSS, many point clouds). */
export const HEIGHT_SYSTEMS = {
  DVR90: 'DVR90 (DK)', DHHN2016: 'DHHN2016 (DE)', DHHN92: 'DHHN92 (DE)', NN2000: 'NN2000 (NO)', NN1954: 'NN1954 (NO)',
  RH2000: 'RH2000 (SE)', N2000: 'N2000 (FI)', NAP: 'NAP (NL)', TAW: 'TAW/DNG (BE)', IGN69: 'NGF-IGN69 (FR)', ODN: 'ODN (GB)',
  EVRF2007: 'EVRF2007', EVRF2019: 'EVRF2019', ELL: 'Ellipsoidal',
};

// how the systems are written in files (IfcProjectedCRS.VerticalDatum, WKT VERT_CS / VERTCRS, EPSG names)
const PATTERNS = [
  ['DVR90', /DVR\s*-?\s*90|EPSG:5799\b/i], ['DHHN2016', /DHHN\s*-?\s*2016|EPSG:7837\b/i], ['DHHN92', /DHHN\s*-?\s*92|EPSG:5783\b/i],
  ['NN2000', /NN\s*2000|EPSG:5941\b/i], ['NN1954', /NN\s*1954|EPSG:5776\b/i], ['RH2000', /RH\s*2000|EPSG:5613\b/i],
  ['N2000', /(^|[^A-Z])N\s*2000|EPSG:3900\b/i], ['NAP', /\bNAP\b|Amsterdam|EPSG:5709\b/i], ['TAW', /\bTAW\b|\bDNG\b|Ostend|EPSG:5710\b/i],
  ['IGN69', /IGN\s*69|EPSG:5720\b/i], ['ODN', /\bODN\b|Newlyn|EPSG:5701\b/i],
  ['EVRF2019', /EVRF\s*2019/i], ['EVRF2007', /EVRF\s*2007|EPSG:5730\b/i], ['ELL', /ellipsoidal/i],
];

/** The height system named in a text (a datum name, a WKT, an EPSG code), or null. */
export function normalizeHeight(text) {
  if (!text || typeof text !== 'string') return null;
  if (HEIGHT_SYSTEMS[text]) return text;
  for (const [code, re] of PATTERNS) if (re.test(text)) return code;
  return null;
}

/** The different height systems among sources ([code | null]); unknown ones do not count. */
export const heightSystemsIn = (codes) => [...new Set(codes.filter(Boolean))];
