// Move model … (#326): put a model that was exported in the wrong place right, by numbers or by
// two points. Display only (viewer.applyCrs places the model with model.move); kept per file name
// in the project, so a newer export with the same fault lands right too.
import * as THREE from 'three';
import { t, fmtNum } from '../i18n.js';
import { cleanMove } from '../move.js';
import { $, ICONS, h, toast, viewer } from './core.js';
import { crsChanged } from './crs.js';
import { renderModels } from './browser.js';
import { projects } from '../main.js';

/** file name -> move, kept in the project; applied to a file of that name when it is loaded. */
export const modelMoves = new Map();
export const movesToJSON = () => (modelMoves.size ? Object.fromEntries(modelMoves) : undefined);
export function movesFromJSON(x) {
  modelMoves.clear();
  for (const [k, v] of Object.entries(x && typeof x === 'object' ? x : {})) { const mv = cleanMove(v); if (mv) modelMoves.set(k, mv); }
}

/** Sets (or with null removes) the move of a model and places it again. */
export function setMove(m, mv, { remember = true } = {}) {
  m.move = cleanMove(mv);
  if (remember) { if (m.move) modelMoves.set(m.name, m.move); else modelMoves.delete(m.name); }
  crsChanged({ quiet: true });
  renderModels();
  projects.touch?.();
}

const r3 = (x) => fmtNum(Math.round(x * 1000) / 1000);
export const moveText = (mv) => t('move.by', { dx: r3(mv.dx), dy: r3(mv.dy), dz: r3(mv.dz), rot: r3(mv.rot) });

/** The pivot of a rotation: the model's centre as it lies without its move (IFC coordinates). */
function pivot(m) {
  if (m.move) return { px: m.move.px, py: m.move.py };
  const c = viewer.toIfc(m.getBox().getCenter(new THREE.Vector3()));
  return { px: c.x, py: c.y };
}

// ------------------------------------------------------------- two points
export const movePick = { model: null, from: null };
const hint = (text) => { const el = $('#tool-hint'); el.textContent = text || ''; el.hidden = !text; };
export function endMovePick() { movePick.model = null; movePick.from = null; hint(''); }

/** A click in the view while picking: first the point on the model, then where it belongs. */
export function movePickClick(hit) {
  if (!hit?.point) return;
  const q = viewer.toIfc(hit.point);
  if (!movePick.from) {
    if (hit.model !== movePick.model) return; // the first point lies on the model being moved
    movePick.from = q; hint(t('move.pickTo')); return;
  }
  const m = movePick.model, d = q.sub(movePick.from), mv = m.move || { dx: 0, dy: 0, dz: 0, rot: 0 };
  endMovePick();
  setMove(m, { ...mv, ...pivot(m), dx: mv.dx + d.x, dy: mv.dy + d.y, dz: mv.dz + d.z });
  if (m.move) toast(t('move.done', { name: m.alias || m.name, by: moveText(m.move) }), true);
}

// ------------------------------------------------------------- the dialog
let dialog = null;
export function openMoveDialog(m) {
  dialog?.remove();
  const mv = m.move || {};
  const num = (id, v) => h('input', { type: 'number', step: 'any', id, value: String(Math.round((v || 0) * 1e4) / 1e4) });
  const fields = { dx: num('mv-dx', mv.dx), dy: num('mv-dy', mv.dy), dz: num('mv-dz', mv.dz), rot: num('mv-rot', mv.rot) };
  const field = (k, key) => h('label', { class: 'field' }, h('span', { text: t(key) }), fields[k]);
  const apply = () => {
    setMove(m, { ...pivot(m), ...Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, +el.value || 0])) });
    dialog.close();
  };
  dialog = h('dialog', { id: 'move-dialog', 'aria-labelledby': 'move-dialog-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'move-dialog-title', text: `${t('move.title')}: ${m.alias || m.name}` }),
    h('p', { class: 'muted small', text: t('move.intro') }),
    h('div', { class: 'grid2' }, field('dx', 'move.dx'), field('dy', 'move.dy'), field('dz', 'move.dz'), field('rot', 'move.rot')),
    h('div', { class: 'dialog-btns' },
      h('button', { class: 'btn', id: 'mv-reset', text: t('move.reset'), disabled: !m.move, onclick: () => { setMove(m, null); dialog.close(); } }),
      h('button', { class: 'btn', id: 'mv-pick', text: t('move.twoPoints'), onclick: () => { dialog.close(); movePick.model = m; movePick.from = null; hint(t('move.pickFrom')); } }),
      h('button', { class: 'btn primary', id: 'mv-apply', text: t('move.apply'), onclick: apply })));
  dialog.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); apply(); } });
  dialog.addEventListener('close', () => dialog?.remove());
  document.body.append(dialog);
  dialog.showModal();
  fields.dx.focus();
}
