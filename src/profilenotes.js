// Annotations in the longitudinal profile (#295): texts, arrows and revision clouds placed at
// (distance along the path, real height). The heights are kept unexaggerated, so the notes stay on
// the same spot when the exaggeration or the scale changes. Drawn as marks (see drawing.js), so the
// profile window, PDF, SVG and DXF all show them.
//
// item: {key (noteKey of the path), kind: 'text' | 'arrow' | 'cloud', pts: [[s, z], …] (text: 1, arrow: tail
//        and head, cloud: two opposite corners), text, color '#rrggbb'}
import { ANNOT_COLORS, shapeOutline } from './annotations.js';

export const NOTE_KINDS = ['text', 'arrow', 'cloud'];
export const NOTE_SIZE = 2.5; // mm on paper
const PX_PER_MM = 4.5; // as the live texts of the profile window (secview.js)

/** The path a note belongs to: alignments and drawn lines by name (as cross-section sets, #218). */
export const noteKey = (al) => `${al.drawn ? 'line' : 'alignment'}:${al.name}`;

const inRange = (it, s0, s1) => it.pts.some(([s]) => s >= s0 - 1e-6 && s <= s1 + 1e-6);
const textAt = (it, P) => (it.kind === 'cloud' ? [Math.min(P[0][0], P[1][0]), Math.max(P[0][1], P[1][1])] : P[0]);

/** The marks (as section.marks) of the notes with a point between s0 and s1, heights times exag. */
export function profileNoteMarks(items, s0, s1, exag) {
  const out = [];
  for (const it of items) {
    if (!inRange(it, s0, s1)) continue;
    const P = it.pts.map(([s, z]) => [s, z * exag]);
    const base = { color: it.color, layer: 'PROFILE_NOTES' };
    let at = textAt(it, P);
    if (it.kind === 'arrow') {
      out.push({ ...base, line: P, w: 0.3, dash: 'solid' },
        { ...base, arrow: P[1], tip: true, dir: [P[1][0] - P[0][0], P[1][1] - P[0][1]], size: 3, live: true });
    } else if (it.kind === 'cloud') {
      const line = shapeOutline('cloud', P[0][0], P[0][1], P[1][0], P[1][1]);
      out.push({ ...base, line, w: 0.3, dash: 'solid' });
      at = [at[0], Math.max(...line.map((q) => q[1]))]; // the text over the arcs

    }
    if (it.text) out.push({ ...base, text: it.text, at, dy: it.kind === 'text' ? 0 : -1.2, size: NOTE_SIZE, live: true });
  }
  return out;
}

const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/**
 * The note under drawing point (x, y) (y exaggerated) in the profile window, px metres per pixel:
 * on its text, arrow or cloud, within 8 px. The one on top (last) wins; null when none.
 */
export function noteAt(items, x, y, exag, px) {
  const tol = 8 * px, q = [x, y];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i], P = it.pts.map(([s, z]) => [s, z * exag]);
    if (P.some((a) => Math.hypot(a[0] - x, a[1] - y) < tol)) return it;
    if (it.kind === 'arrow' && segDist(q, P[0], P[1]) < tol) return it;
    if (it.kind === 'cloud') {
      const [a, b] = P, lo = [Math.min(a[0], b[0]) - tol, Math.min(a[1], b[1]) - tol], hi = [Math.max(a[0], b[0]) + tol, Math.max(a[1], b[1]) + tol];
      if (x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1]) return it;
    }
    if (it.text) {
      const [tx, ty] = textAt(it, P), fs = NOTE_SIZE * PX_PER_MM * px, dy = it.kind === 'text' ? 0 : 1.2 * PX_PER_MM * px;
      if (x >= tx - tol && x <= tx + it.text.length * fs * 0.6 + tol && y >= ty + dy - tol && y <= ty + dy + fs + tol) return it;
    }
  }
  return null;
}

/** Notes read from a project file: only well-formed ones, texts cut to 500 characters. */
export function notesFromJSON(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const n = x?.kind === 'text' ? 1 : 2;
    if (typeof x?.key !== 'string' || !NOTE_KINDS.includes(x.kind) || !Array.isArray(x.pts) || x.pts.length !== n) continue;
    const pts = x.pts.map((p) => (Array.isArray(p) ? [+p[0], +p[1]] : [NaN, NaN]));
    if (!pts.every((p) => p.every(Number.isFinite))) continue;
    out.push({ key: x.key, kind: x.kind, pts, text: typeof x.text === 'string' ? x.text.slice(0, 500) : '', color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : ANNOT_COLORS[0] });
  }
  return out;
}
