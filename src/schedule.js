// 4D (#346): the construction schedule of a model (IfcTask with IfcTaskTime, nested by IfcRelNests,
// linked to elements by IfcRelAssignsToProcess) and the state of each element at a date. No UI here.

export const DAY = 86400000;
// demolition-like tasks take their elements away: shown before, gone after
const REMOVING = new Set(['DEMOLITION', 'DISMANTLE', 'REMOVAL']);

/** IfcDateTime / IfcDate ('2027-03-01T08:00:00', '2027-03-01') to ms, read as UTC; null if not a date. */
export function parseDate(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?)?/.exec(s || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) : null;
}

/** ISO 8601 duration (IfcDuration, 'P4D', 'PT36H', 'P1W') to ms; months count 30 days, years 365. */
export function parseDuration(s) {
  const m = /^P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s || '');
  if (!m || s === 'P' || s === 'PT') return null;
  const [y, mo, w, d, h, mi, se] = m.slice(1).map((x) => +(x || 0));
  return ((y * 365 + mo * 30 + w * 7 + d) * 24 + h) * 3600000 + mi * 60000 + se * 1000;
}

/**
 * Tasks as read from the file: [{ id, name, ident, type, milestone, start, finish, duration, children:[id], elements:[id] }]
 * (dates as strings) → a tree with dates in ms, a summary task spanning its children when it has
 * no time of its own. Returns { roots, tasks: Map(id -> task), start, finish }.
 */
export function buildSchedule(raw) {
  const tasks = new Map(raw.map((r) => {
    let start = parseDate(r.start), finish = parseDate(r.finish);
    const dur = parseDuration(r.duration);
    if (finish === null && start !== null && dur !== null) finish = start + dur;
    if (start === null && finish !== null && dur !== null) start = finish - dur;
    return [r.id, { ...r, start, finish, children: [], removing: REMOVING.has(r.type) }];
  }));
  const child = new Set();
  for (const r of raw) for (const c of r.children || []) {
    const t = tasks.get(c);
    if (t && c !== r.id && !child.has(c)) { child.add(c); tasks.get(r.id).children.push(t); }
  }
  const seen = new Set();
  const span = (t) => {
    if (seen.has(t.id)) return; // a cycle in a broken file
    seen.add(t.id);
    for (const c of t.children) span(c);
    if (t.start !== null || t.finish !== null) return; // its own time wins
    const s = t.children.map((c) => c.start).filter((x) => x !== null), f = t.children.map((c) => c.finish).filter((x) => x !== null);
    if (s.length) t.start = Math.min(...s);
    if (f.length) t.finish = Math.max(...f);
  };
  const roots = [...tasks.values()].filter((t) => !child.has(t.id));
  for (const t of roots) span(t);
  const byStart = (a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || String(a.ident || '').localeCompare(String(b.ident || ''), undefined, { numeric: true });
  for (const t of tasks.values()) t.children.sort(byStart);
  roots.sort(byStart);
  let start = Infinity, finish = -Infinity;
  for (const t of tasks.values()) {
    if (t.start !== null) start = Math.min(start, t.start);
    if (t.finish !== null) finish = Math.max(finish, t.finish);
  }
  if (start === Infinity) start = finish = null;
  else if (finish < start) finish = start;
  return { roots, tasks, start, finish };
}

/** All tasks depth first with their level (1 = root), for the table. */
export function flatTasks(schedule) {
  const out = [], seen = new Set();
  const walk = (t, level) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    out.push({ task: t, level });
    for (const c of t.children) walk(c, level + 1);
  };
  for (const r of schedule.roots) walk(r, 1);
  return out;
}

/** The elements of a task and of all its subtasks. */
export function taskElements(task, out = new Set(), seen = new Set()) {
  if (seen.has(task.id)) return out;
  seen.add(task.id);
  for (const e of task.elements || []) out.add(e);
  for (const c of task.children) taskElements(c, out, seen);
  return out;
}

/**
 * State of every scheduled element at date `at` (ms): Map(element -> 'todo' | 'active' | 'done' |
 * 'removing' | 'removed'). An element in several tasks is built from the first start to the last
 * finish of its building tasks; a removing task wins once it has started.
 */
export function stateAt(schedule, at) {
  const build = new Map(), rem = new Map();
  for (const t of schedule.tasks.values()) {
    if (t.start === null && t.finish === null) continue;
    const s = t.start ?? t.finish, f = t.finish ?? t.start;
    for (const e of t.elements || []) {
      const m = t.removing ? rem : build, o = m.get(e);
      m.set(e, o ? [Math.min(o[0], s), Math.max(o[1], f)] : [s, f]);
    }
  }
  const out = new Map();
  for (const [e, [s, f]] of build) out.set(e, at < s ? 'todo' : at < f ? 'active' : 'done');
  for (const [e, [s, f]] of rem) if (at >= s || !out.has(e)) out.set(e, at < s ? 'done' : at < f ? 'removing' : 'removed');
  return out;
}

/** Progress of a task at a date: 0..1 (null without dates). */
export function progressAt(task, at) {
  if (task.start === null || task.finish === null) return null;
  if (task.finish <= task.start) return at >= task.start ? 1 : 0;
  return Math.min(1, Math.max(0, (at - task.start) / (task.finish - task.start)));
}
