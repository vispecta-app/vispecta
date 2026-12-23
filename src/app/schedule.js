// 4D schedule (#346): the tasks of the models as a table with Gantt bars, and a date that shows each
// scheduled element as not started (ghosted or hidden), in progress (coloured) or done. Play runs the
// date forward; the date and the mode are part of saved views (views.js asks scheduleState()).
import { t, getLang } from '../i18n.js';
import { DAY, buildSchedule, flatTasks, progressAt, stateAt, taskElements } from '../schedule.js';
import { $, ICONS, h, toast, viewer } from './core.js';

export const ACTIVE = 0xf59e0b, REMOVING = 0xdc2626;
const SPEEDS = [1, 7, 30]; // days per second
const TICK = 200; // ms between frames while playing

let carried = null; // Map(model -> before) from a panel a saved view just closed
let scheds = [], start = 0, finish = 0, at = 0, mode = 'ghost', speed = 7, timer = null, ctx = null;

const fmtDate = (ms) => (ms === null ? '' : new Date(ms).toLocaleDateString(getLang(), { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }));
const pct = (ms) => (finish > start ? ((ms - start) / (finish - start)) * 100 : 0);
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;

/** Whether any open model has tasks: the menu item shows only then. */
export const hasSchedule = () => viewer.models.some((m) => m.hasTasks?.());

// puts back the colour, transparency and visibility the elements had before the panel opened
function reset() {
  for (const { m, touched, before } of scheds) {
    for (const e of touched) {
      const c = before.col.get(e), o = before.op.get(e);
      if (c === undefined) m.elementColor.delete(e); else m.elementColor.set(e, c);
      if (o === undefined) m.elementOpacity.delete(e); else m.elementOpacity.set(e, o);
      m.hidden.delete(e);
    }
    m.hide(before.hid); // (redraws once)
  }
}

function apply() {
  for (const { m, s, touched } of scheds) {
    const by = { todo: [], active: [], done: [], removing: [], removed: [] };
    for (const [e, k] of stateAt(s, at)) by[k].push(e);
    m.setElementColor(touched, null);
    m.setElementColor(by.active, ACTIVE);
    m.setElementColor(by.removing, REMOVING);
    m.setElementOpacity(touched, 1);
    m.show(touched);
    if (mode === 'ghost') m.setElementOpacity(by.todo, 0.15);
    m.hide(mode === 'hide' ? [...by.todo, ...by.removed] : by.removed);
  }
  const dlg = $('#schedule');
  if (!dlg) return;
  $('#sch-date', dlg).value = String(Math.round((at - start) / DAY));
  $('#sch-at', dlg).textContent = fmtDate(at);
  for (const row of dlg.querySelectorAll('tbody tr[data-i]')) {
    const task = row._task, p = progressAt(task, at);
    row.querySelector('.sch-now').style.left = `${pct(at)}%`;
    const fill = row.querySelector('.sch-fill');
    if (fill) fill.style.width = `${(p ?? 0) * 100}%`;
  }
  ctx?.afterVisibility?.();
}

function setAt(ms) { at = Math.min(finish, Math.max(start, ms)); apply(); }

function stop() {
  clearInterval(timer);
  timer = null;
  const b = $('#sch-play');
  if (b) { b.innerHTML = ICONS.play; b.title = t('sch.play'); b.setAttribute('aria-label', b.title); }
}

function play() {
  if (timer) return stop();
  if (at >= finish) at = start;
  timer = setInterval(() => { setAt(at + speed * DAY * (TICK / 1000)); if (at >= finish) stop(); }, TICK);
  const b = $('#sch-play');
  b.innerHTML = ICONS.pause; b.title = t('sch.pause'); b.setAttribute('aria-label', b.title);
}

// at once, not on the dialog's (later) close event: a saved view opens the panel again right after
function closeSchedule() {
  const dlg = $('#schedule');
  if (!dlg) return;
  dlg.remove();
  stop();
  reset();
  scheds = [];
  ctx?.afterVisibility?.();
}

/** The date and mode for a saved view; null while the panel is closed. */
export function scheduleState() {
  return $('#schedule') ? { at: new Date(at).toISOString(), mode } : null;
}

/** Opens the panel at a saved view's date, or closes it (null). */
export function applyScheduleState(s, c) {
  // a view closes the panel first and may open it again right after: the state before 4D carries over
  if (!s) { carried = scheds.length ? new Map(scheds.map((x) => [x.m, x.before])) : null; return closeSchedule(); }
  if (!hasSchedule()) return;
  mode = s.mode === 'hide' ? 'hide' : 'ghost';
  openSchedule(c, Date.parse(s.at), true);
}

/** c: {setSelection(Map), afterVisibility()} */
export function openSchedule(c, date = null, fromView = false) {
  ctx = c;
  if (!hasSchedule()) return toast(t('sch.none'));
  stop();
  // opened again (a saved view): what the elements looked like before the first opening stays the state to go back to
  const prev = scheds.length ? new Map(scheds.map((x) => [x.m, x.before])) : fromView ? carried || new Map() : new Map();
  carried = null;
  reset();
  scheds = viewer.models.filter((m) => m.hasTasks()).map((m) => {
    const s = buildSchedule(m.tasks());
    const touched = new Set();
    for (const task of s.tasks.values()) for (const e of task.elements) touched.add(e);
    const before = prev.get(m) || { col: new Map(), op: new Map(), hid: [] };
    if (!prev.has(m)) for (const e of touched) {
      if (m.elementColor.has(e)) before.col.set(e, m.elementColor.get(e));
      if (m.elementOpacity.has(e)) before.op.set(e, m.elementOpacity.get(e));
      if (m.hidden.has(e)) before.hid.push(e);
    }
    return { m, s, touched: [...touched], before };
  });
  const dated = scheds.filter((x) => x.s.start !== null);
  if (!dated.length) { scheds = []; return toast(t('sch.noDates')); }
  start = Math.min(...dated.map((x) => x.s.start));
  finish = Math.max(...dated.map((x) => x.s.finish));
  at = Number.isFinite(date) ? Math.min(finish, Math.max(start, date)) : (at > start && at < finish ? at : start);
  let dlg = $('#schedule');
  if (!dlg) {
    // not modal: the 3D view stays usable beside it
    dlg = h('dialog', { id: 'schedule', class: 'sch', 'aria-labelledby': 'sch-title', style: `--sch-active:${hex(ACTIVE)};--sch-removing:${hex(REMOVING)}` });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') dlg.close(); });
    dlg.addEventListener('close', () => { if (dlg.isConnected) closeSchedule(); });
    document.body.append(dlg);
    dlg.show();
  }
  render(dlg);
  apply();
}

function render(dlg) {
  const stepBtn = (days, key) => h('button', { class: 'btn sm', type: 'button', 'data-step': String(days), text: t(key), onclick: () => { stop(); setAt(at + days * DAY); } });
  const slider = h('input', { type: 'range', id: 'sch-date', min: '0', max: String(Math.max(1, Math.ceil((finish - start) / DAY))), step: '1', 'aria-label': t('sch.date') });
  slider.addEventListener('input', () => { stop(); setAt(start + slider.value * DAY); });
  const sp = h('select', { class: 'sm', id: 'sch-speed' }, SPEEDS.map((d) => h('option', { value: String(d), text: t(`sch.speed${d}`), selected: d === speed })));
  sp.addEventListener('change', () => { speed = +sp.value; });
  const md = h('select', { class: 'sm', id: 'sch-mode' }, ['ghost', 'hide'].map((k) => h('option', { value: k, text: t(`sch.mode.${k}`), selected: k === mode })));
  md.addEventListener('change', () => { mode = md.value; apply(); });

  const rows = [];
  const multi = scheds.length > 1;
  for (const { m, s } of scheds) {
    if (multi) rows.push(h('tr', { class: 'sch-model' }, h('th', { colspan: '4', scope: 'rowgroup', text: m.name })));
    for (const { task, level } of flatTasks(s)) {
      const ids = taskElements(task);
      const bar = task.start === null ? null
        : task.milestone || task.finish === task.start
          ? h('span', { class: 'sch-ms', style: `left:${pct(task.start)}%` })
          : h('span', { class: `sch-bar${task.removing ? ' rem' : ''}`, style: `left:${pct(task.start)}%;width:${Math.max(0.5, pct(task.finish) - pct(task.start))}%` }, h('span', { class: 'sch-fill' }));
      const name = [task.ident, task.name].filter(Boolean).join(' ') || `#${task.id}`;
      const tr = h('tr', { tabindex: '0', 'data-i': String(rows.length), title: ids.size ? t('sch.rowTitle', { n: ids.size }) : '' },
        h('th', { scope: 'row', style: `padding-left:${(level - 1) * 14 + 6}px`, text: name }),
        h('td', { class: 'num', text: fmtDate(task.start) }),
        h('td', { class: 'num', text: fmtDate(task.finish) }),
        h('td', { class: 'sch-gantt', 'aria-hidden': 'true' }, h('span', { class: 'sch-track' }, bar, h('span', { class: 'sch-now' }))));
      tr._task = task;
      const pick = () => { if (ids.size) ctx?.setSelection(new Map([[m, [...ids]]])); };
      tr.addEventListener('click', pick);
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const all = [...dlg.querySelectorAll('tbody tr[data-i]')], i = all.indexOf(tr) + (e.key === 'ArrowDown' ? 1 : -1);
          all[i]?.focus();
        }
      });
      rows.push(tr);
    }
  }
  const sw = (c, key) => h('span', { class: 'sch-key' }, h('span', { class: 'swatch-dot', style: `background:${hex(c)}` }), ' ', t(key));
  dlg.replaceChildren(
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'sch-title', text: t('sch.title') }),
    h('div', { class: 'sch-controls' },
      h('button', { class: 'icon-btn', id: 'sch-play', type: 'button', html: ICONS.play, title: t('sch.play'), 'aria-label': t('sch.play'), onclick: play }),
      stepBtn(-7, 'sch.weekBack'), stepBtn(-1, 'sch.dayBack'), stepBtn(1, 'sch.dayFwd'), stepBtn(7, 'sch.weekFwd'),
      h('output', { id: 'sch-at', for: 'sch-date' })),
    slider,
    h('div', { class: 'sch-controls' },
      h('label', { class: 'field' }, h('span', { text: t('sch.speed') }), sp),
      h('label', { class: 'field' }, h('span', { text: t('sch.mode') }), md),
      h('span', { class: 'spacer' }),
      sw(ACTIVE, 'sch.active'), sw(REMOVING, 'sch.removing')),
    h('div', { class: 'qto-wrap' }, h('table', { class: 'qto-table sch-table', id: 'sch-table' },
      h('caption', { class: 'visually-hidden', text: t('sch.caption') }),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: t('sch.task') }), h('th', { scope: 'col', class: 'num', text: t('sch.start') }),
        h('th', { scope: 'col', class: 'num', text: t('sch.finish') }), h('th', { scope: 'col', class: 'sch-gantt', 'aria-hidden': 'true' }))),
      h('tbody', {}, rows))));
}
