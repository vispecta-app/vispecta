// Measuring (#63, #119): the measure tool, its panel and its toolbar settings.
import { t } from '../i18n.js';
import { MeasureTool } from '../measure.js';
import { closeNotes } from './notes.js';
import { $, $$, ICONS, h, state, toast, viewer } from './core.js';
import { hasScene } from './clouds.js';
import { renderStatus, setPickPlaneMode } from '../main.js';

// ====================================================================== measure
export const measure = new MeasureTool(viewer, $('#viewport'));
export let lastMeasureMode = 'distance';
let measurePanelClosed = false;
const measureOpen = new Set(); // ids of measurements whose detail lines are shown; collapsed by default

export function setMeasureMode(mode) {
  if (mode && !hasScene()) return toast(t('msg.loadFirst'));
  if (mode) { lastMeasureMode = mode; measurePanelClosed = false; }
  if (mode && state.pickPlaneMode) setPickPlaneMode(false);
  if (mode) closeNotes();
  measure.setMode(mode);
}
export function closeMeasure() { setMeasureMode(null); measurePanelClosed = true; renderMeasure(); }

function renderMeasure() {
  const panel = $('#measure-panel');
  const rows = measure.rows();
  panel.hidden = measurePanelClosed || (!measure.mode && !rows.length);
  for (const b of $$('.toolbar [data-action="toggle-measure"]')) b.classList.toggle('on', !!measure.mode);
  for (const b of $$('#measure-modes [data-measure]')) b.classList.toggle('on', b.dataset.measure === measure.mode);
  $('#measure-hint').textContent = measure.mode ? t(measure.mode === 'objects' && measure.waitingForSecond ? 'measure.hint.objects2' : `measure.hint.${measure.mode}`) : t('measure.hint.off');
  $('#measure-foot').hidden = !rows.length;
  $('.lock-opts').hidden = measure.mode !== 'distance';
  const list = $('#measure-list');
  list.replaceChildren(...rows.map((r) => { const open = measureOpen.has(r.m.id); return h('div', { class: `m-item ${r.m.type}${r.m.id === measure.selected ? ' sel' : ''}` },
    h('div', { class: 'm-item-head' },
      r.lines.length ? h('button', { class: `mg-caret${open ? ' open' : ''}`, 'aria-expanded': String(open), 'aria-label': t('models.details'), title: t('models.details'),
        onclick: () => { if (open) measureOpen.delete(r.m.id); else measureOpen.add(r.m.id); renderMeasure(); } }) : null,
      h('span', { class: 'm-swatch' }),
      h('a', { class: 'm-title', text: r.title, title: t('measure.zoomTo'), onclick: () => { measure.select(r.m.id); measure.focus(r.m.id); } }),
      h('b', { class: 'm-value', text: r.value }),
      open ? h('button', { class: 'icon-btn', title: t('measure.copyOne'), 'aria-label': t('measure.copyOne'), html: ICONS.copy,
        onclick: () => { navigator.clipboard?.writeText(measure.toText(r.m.id)); toast(t('measure.copied'), true); } }) : null,
      h('button', { class: 'icon-btn', title: t('measure.remove'), html: ICONS.close, onclick: () => measure.remove(r.m.id) })),
    open && r.lines.length ? h('table', { class: 'm-lines' }, r.lines.map(([k, v]) => h('tr', {}, h('td', { text: k }), h('td', { text: v })))) : null,
  ); }));
  renderStatus();
}
measure.addEventListener('change', renderMeasure);

for (const b of $$('#measure-modes [data-measure]')) b.addEventListener('click', () => setMeasureMode(measure.mode === b.dataset.measure ? null : b.dataset.measure));
$('#measure-snap').addEventListener('change', (e) => { measure.snapOn = e.target.checked; });
$('#measure-unit').value = measure.unit;
$('#measure-unit').addEventListener('change', (e) => measure.setUnit(e.target.value));
