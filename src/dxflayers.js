// Office layer standards for the DXF export (#337): a JSON file maps a key of an element (its IFC class,
// any property, or its CAD layer) to a DXF layer with colour and linetype, for the cut lines and the
// hatching, and maps the annotation layers. No logic with the page here, so it is testable in Node.
import { aciColor } from './cadflatten.js';

/**
 * Linetypes every mapping can name, as dashes in mm on paper (+ line, − gap, 0 dot). A file can add its own
 * under "linetypes". CONTINUOUS is a solid line.
 */
export const LINETYPES = { CONTINUOUS: [], DASHED: [5, -2.5], HIDDEN: [2.5, -1.25], CENTER: [12, -2.5, 2.5, -2.5], DASHDOT: [6, -2, 0, -2], DOT: [0, -2] };

/** A DXF R12 symbol name: letters, digits, $ _ -, upper case, at most 31 characters. */
export const dxfName = (s) => String(s).replace(/[^A-Za-z0-9_$-]/g, '_').toUpperCase().slice(0, 31) || '_';

/** ACI index (1–255) of a colour: an ACI number, or '#rrggbb' as the nearest ACI (R12 has no true colour). */
export function aciOf(c, fallback = 7) {
  if (Number.isInteger(c) && c >= 1 && c <= 255) return c;
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c ?? ''));
  if (!m) return fallback;
  const v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
  let best = fallback, bd = Infinity;
  for (let i = 1; i <= 255; i++) {
    const a = aciColor(i), d = (r - (a >> 16)) ** 2 + (g - ((a >> 8) & 255)) ** 2 + (b - (a & 255)) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

const str = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');

/**
 * The mapping from a parsed JSON file (an untrusted file: everything is checked and bounded):
 * {name, linetypes: {NAME: [mm …]}, rules: [{key, value, test, cut: style, fill: style, visible: style, hidden: style}], annotations: {LAYER: style}},
 * style = {layer, aci, ltype, weight (mm, optional)}; a rule's "fill": false draws its cut faces unfilled. Throws when the file is not a layer mapping.
 */
export function parseLayerMap(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.rules)) throw new Error('no "rules" list');
  const linetypes = { ...LINETYPES };
  for (const [k, v] of Object.entries(data.linetypes && typeof data.linetypes === 'object' ? data.linetypes : {}).slice(0, 50)) {
    if (Array.isArray(v) && v.length <= 12 && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1000)) linetypes[dxfName(k)] = v;
  }
  const style = (s, fallbackAci) => {
    if (!s || typeof s !== 'object' || !str(s.layer)) return null;
    const lt = dxfName(s.linetype || 'CONTINUOUS');
    if (!linetypes[lt]) throw new Error(`unknown linetype ${lt}`);
    // weight: mm on paper, for SVG/PDF only (R12 has no lineweight) (#335)
    const w = +s.weight;
    return { layer: dxfName(s.layer), aci: aciOf(s.color, fallbackAci), ltype: lt, ...(w > 0 && w <= 5 ? { weight: w } : {}) };
  };
  const rules = data.rules.slice(0, 2000).map((r, i) => {
    if (!r || typeof r !== 'object' || !str(r.key)) throw new Error(`rule ${i + 1}: no "key"`);
    const cut = style(r.cut || r, 7);
    if (!cut) throw new Error(`rule ${i + 1}: no layer`);
    const value = r.value === undefined || r.value === null ? null : str(r.value);
    // the edges seen behind the cut and the hidden ones (#335), optional: else <cut layer>_VISIBLE / _HIDDEN
    const visible = style(r.visible, cut.aci), hidden = r.hidden ? style({ linetype: 'HIDDEN', ...r.hidden }, cut.aci) : null;
    return { key: str(r.key), value, test: valueTest(value), cut, fill: style(r.fill, 8) || { layer: dxfName(`${cut.layer}_HATCH`), aci: 8, ltype: 'CONTINUOUS' }, visible, hidden, noFill: r.fill === false };
  });
  const annotations = {};
  for (const [k, v] of Object.entries(data.annotations && typeof data.annotations === 'object' ? data.annotations : {}).slice(0, 100)) {
    const s = style(v, 7);
    if (s) annotations[k === '*' ? '*' : dxfName(k)] = s;
  }
  return { name: str(data.name, 80), linetypes, rules, annotations };
}

/** value null: any value; else equal ignoring case, * matches any characters. */
function valueTest(value) {
  if (value === null) return (v) => v !== undefined && v !== null && v !== '';
  const re = new RegExp(`^${value.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return (v) => v !== undefined && v !== null && re.test(String(v));
}

/**
 * The value of a rule's key for an element: 'Class' the IFC class, 'Pset.Property' a property, else an
 * attribute (Name, Tag, ObjectType, Material, Layer – the CAD layer …). data: the element's row of the property index.
 */
export function keyValue(key, cls, data) {
  if (/^class$/i.test(key)) return cls;
  return data?.[key.includes('.') ? `pset:${key}` : `attr:${key}`];
}

/** Index of the first rule that takes the element, -1 if none. */
export function ruleIndex(map, cls, data) {
  return map.rules.findIndex((r) => r.test(keyValue(r.key, cls, data)));
}

/** Whether the rules need the property index (any key other than the class). */
export const needsIndex = (map) => map.rules.some((r) => !/^class$/i.test(r.key));

/** Douglas–Peucker: the points of a line within tol of it (closed: a loop, the first point kept). */
export function simplifyLine(pts, tol, closed = false) {
  if (!(tol > 0) || pts.length < 3) return pts;
  const line = closed ? [...pts, pts[0]] : pts;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = line[a], dx = line[b][0] - ax, dy = line[b][1] - ay, L = Math.hypot(dx, dy);
    let far = -1, fd = tol;
    for (let i = a + 1; i < b; i++) {
      const px = line[i][0] - ax, py = line[i][1] - ay;
      const d = L ? Math.abs(px * dy - py * dx) / L : Math.hypot(px, py);
      if (d > fd) { fd = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out = line.filter((_, i) => keep[i]);
  if (closed) out.pop();
  // a loop that collapses to a line keeps its corners
  return closed && out.length < 3 ? pts : out;
}
