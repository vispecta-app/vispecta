// Box selection in the 3D view (#323): while the mode is on, dragging draws a rectangle instead of
// turning the view. Dragged to the right it selects what is entirely inside (window, solid frame),
// to the left everything it touches (crossing, dashed frame). Ctrl/Cmd/Shift adds to the selection.
import { t } from '../i18n.js';
import { $, $$, h, toast, viewer, state } from './core.js';
import { applySelection } from '../main.js';

export const boxSelect = { active: false };

export function setBoxSelect(on) {
  if (on && !viewer.models.length) return toast(t('msg.loadFirst'));
  boxSelect.active = on;
  for (const b of $$('[data-action="box-select"]')) b.classList.toggle('on', on);
  $('#viewport').classList.toggle('picking', on);
  const hint = $('#mode-hint');
  hint.hidden = !on;
  hint.textContent = t('box.hint');
}

/** Selects what the rectangle found (Map model -> ids); additive keeps what was selected. */
function apply(found, additive) {
  if (!additive) { state.selection.clear(); state.treeKeys.clear(); }
  for (const [m, ids] of found) {
    const set = state.selection.get(m) || new Set();
    for (const id of ids) set.add(id);
    state.selection.set(m, set);
  }
  state.active = null;
  applySelection();
}

export function initBoxSelect() {
  const vp = $('#viewport'), canvas = viewer.renderer.domElement;
  let drag = null;
  // capture phase on the container: before OrbitControls and the click picking
  viewer.container.addEventListener('pointerdown', (e) => {
    if (!boxSelect.active || e.target !== canvas || e.button !== 0 || drag) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, el: h('div', { class: 'box-rect' }) };
    vp.append(drag.el);
  }, { capture: true });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = vp.getBoundingClientRect();
    Object.assign(drag.el.style, {
      left: `${Math.min(e.clientX, drag.x) - r.left}px`, top: `${Math.min(e.clientY, drag.y) - r.top}px`,
      width: `${Math.abs(e.clientX - drag.x)}px`, height: `${Math.abs(e.clientY - drag.y)}px`,
    });
    drag.el.classList.toggle('crossing', e.clientX < drag.x);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    d.el.remove();
    if (e.type !== 'pointerup' || Math.abs(e.clientX - d.x) < 4 || Math.abs(e.clientY - d.y) < 4) return;
    apply(viewer.pickRect(d.x, d.y, e.clientX, e.clientY, e.clientX >= d.x), e.ctrlKey || e.metaKey || e.shiftKey);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
