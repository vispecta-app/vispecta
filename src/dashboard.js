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
