// Dashboard (#372): counts of elements, BCF issues and check results that filter each other, like
// Power BI's cross-filtering. No UI here, so it can be tested in Node.
//
// data = {
//   els: [{dims: {model, cls, …, ids, qc, clash, flag}, q: {volume, area, length}, tps: [topic index]}],
//   tps: [{dims: {status, priority, type, assignee, due}, els: [element index]}],
// }
// filters = {'el:cls': 'IfcWall', 'tp:status': 'Open', …}: one value per dimension.

const split = (filters) => {
  const el = [], tp = [];
  for (const [k, v] of Object.entries(filters)) {
    const [side, dim] = k.split(':');
    (side === 'tp' ? tp : el).push([dim, v]);
  }
  return { el, tp };
};
const own = (row, fs) => fs.every(([d, v]) => row.dims[d] === v);

/**
 * The elements and topics left by the filters: an element must match the element filters and, when a
 * topic is filtered, belong to a topic that matches; a topic likewise the other way round.
 * Returns {els: Set<index>, tps: Set<index>}.
 */
export function crossFilter(data, filters) {
  const f = split(filters);
  const elOk = data.els.map((r) => own(r, f.el));
  const tpOk = data.tps.map((r) => own(r, f.tp));
  const els = new Set(), tps = new Set();
  data.els.forEach((r, i) => { if (elOk[i] && (!f.tp.length || r.tps.some((j) => tpOk[j]))) els.add(i); });
  data.tps.forEach((r, j) => { if (tpOk[j] && (!f.el.length || r.els.some((i) => elOk[i]))) tps.add(j); });
  return { els, tps };
}

/**
 * The bars of one chart, key 'el:cls' or 'tp:status': [{value, n}] largest first. The chart's own
 * filter is left out, so its other bars stay visible (the chosen one is highlighted by the caller).
 * measure: 'count', or a quantity of the elements ('volume', 'area', 'length') summed instead.
 */
export function chartBars(data, filters, key, measure = 'count') {
  const rest = { ...filters };
  delete rest[key];
  const [side, dim] = key.split(':');
  const left = crossFilter(data, rest);
  const rows = side === 'tp' ? data.tps : data.els;
  const sums = new Map();
  for (const i of side === 'tp' ? left.tps : left.els) {
    const r = rows[i], v = r.dims[dim];
    if (v === undefined || v === null || v === '') continue;
    const add = side === 'el' && measure !== 'count' ? r.q?.[measure] || 0 : 1;
    sums.set(v, (sums.get(v) || 0) + add);
  }
  return [...sums].map(([value, n]) => ({ value, n })).filter((b) => b.n > 0).sort((a, b) => b.n - a.n || String(a.value).localeCompare(String(b.value)));
}

/** Click on a bar: chooses that value, or clears the filter when it was already chosen. A new object. */
export function toggleFilter(filters, key, value) {
  const out = { ...filters };
  if (out[key] === value) delete out[key];
  else out[key] = value;
  return out;
}

/** Due-date bucket of a BCF topic: overdue (past and not done), week (within 7 days), later, none. */
export function dueBucket(topic, now = new Date()) {
  if (!topic.dueDate) return 'none';
  const due = Date.parse(topic.dueDate);
  if (Number.isNaN(due)) return 'none';
  if (['Resolved', 'Closed'].includes(topic.status)) return 'done';
  const day = 86400000, today = Math.floor(now.getTime() / day) * day;
  if (due < today) return 'overdue';
  return due < today + 8 * day ? 'week' : 'later';
}

/**
 * BCF issues opened and closed per week or month (#372): rows [{period, opened, closed, open}], open =
 * still open at the end of the period. Weeks start on Monday (UTC); months when the issues span more
 * than half a year. Only the last `max` periods. null without a creation date.
 * shortcut: BCF keeps no closing date, so a resolved or closed issue counts as closed on its last
 * modification (else its last comment, else its creation); exact once the issues keep a status history.
 */
export function issuesOverTime(topics, now = new Date(), max = 24) {
  const day = 86400000, ms = (s) => { const v = Date.parse(s || ''); return Number.isNaN(v) ? null : v; };
  const ev = topics.map((tp) => {
    const o = ms(tp.created);
    const last = Math.max(-Infinity, ...(tp.comments || []).map((c) => ms(c.date) ?? -Infinity));
    const c = ['Resolved', 'Closed'].includes(tp.status) ? (ms(tp.modified) ?? (Number.isFinite(last) ? last : o)) : null;
    return { o, c: c === null ? null : Math.max(c, o ?? c) };
  }).filter((e) => e.o !== null);
  if (!ev.length) return null;
  const end = now.getTime(), first = Math.min(...ev.map((e) => e.o));
  const month = end - first > 182 * day;
  const startOf = (x) => {
    const d = new Date(x);
    if (month) return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const s = Math.floor(x / day) * day;
    return s - ((new Date(s).getUTCDay() + 6) % 7) * day;
  };
  const next = (p) => { if (!month) return p + 7 * day; const d = new Date(p); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
  const rows = [];
  for (let p = startOf(first); p <= end; p = next(p)) {
    const q = next(p), within = (x) => x !== null && x >= p && x < q;
    rows.push({ period: new Date(p).toISOString().slice(0, month ? 7 : 10), opened: ev.filter((e) => within(e.o)).length,
      closed: ev.filter((e) => within(e.c)).length, open: ev.filter((e) => e.o < q && (e.c === null || e.c >= q)).length });
  }
  return rows.length ? { unit: month ? 'month' : 'week', rows: rows.slice(-max) } : null;
}
