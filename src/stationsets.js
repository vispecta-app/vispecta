// Cross-section sets (#218): a named list of stations on one alignment, for a section series at
// masts, km posts, switches … instead of a fixed interval. Logic without UI (testable in Node).
import { csvRow } from './csv.js';

/** The station of one line: the first word, with a "km" in front or a "km" / "m" unit after it. */
function splitStation(words) {
  let n = 1;
  if (/^km$/i.test(words[0])) n = 2;
  else if (/^k?m$/i.test(words[1] || '')) n = 2;
  return [words.slice(0, n).join(' '), words.slice(n).join(' ')];
}

/**
 * Text -> stations. One station per line: "12+345.6  Mast 117" (station, then an optional label),
 * or CSV columns station;label;GlobalId (also tab or comma separated). `parse` is parseStation.
 * Returns {items: [{st, label, guid}], bad: [line numbers]}; a first line "Station…" is a header and skipped, other text lines count as bad.
 */
export function parseStationList(text, parse) {
  const items = [], bad = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    let cols;
    // shortcut: a ';' inside a quoted label splits it; use a real CSV parser if labels need one
    if (/[\t;]/.test(line)) cols = line.split(/\t|;/);
    // "12+345.6,Mast 117" is CSV; "12+345,6 Mast" has a decimal comma
    else if (/,\s*[^\d\s]/.test(line) && parse(line.split(',')[0]) !== null) cols = line.split(',');
    else cols = splitStation(line.split(/\s+/));
    cols = cols.map((c) => c.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
    if (!items.length && !bad.length && /^station$/i.test(cols[0])) return; // the header of stationSetCsv (#252)
    const st = parse(cols[0]);
    if (st === null) { bad.push(i + 1); return; }
    items.push({ st, label: cols[1] || '', guid: cols[2] || '' });
  });
  return { items, bad };
}

/** Round stations from–to: every `step` metres on multiples of step (km posts, hm posts …). */
export function roundStations(from, to, step, max = 500) {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  if (!(step > 0)) return [];
  const out = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + 1e-9 && out.length < max; k++) out.push(Math.round(k * step * 1e6) / 1e6);
  return out;
}

/** A set in the editor: one line per station, tab separated (station, label, GlobalId). */
export function stationListText(items, format) {
  return items.map((it) => [format(it.st), it.label || '', it.guid || ''].join('\t').replace(/\t+$/, '')).join('\n');
}

/** CSV for Excel: station; label; GlobalId. */
export function stationSetCsv(items, format) {
  return [csvRow(['Station', 'Label', 'GlobalId']), ...items.map((it) => csvRow([format(it.st), it.label || '', it.guid || '']))].join('\r\n');
}

/** Index of the next station in the set after distance s (dir +1) or before it (dir -1); -1 if none. */
export function nextInSet(items, s, dir) {
  const eps = 1e-3;
  if (dir > 0) return items.findIndex((it) => it.s > s + eps);
  for (let i = items.length - 1; i >= 0; i--) if (items[i].s < s - eps) return i;
  return -1;
}
