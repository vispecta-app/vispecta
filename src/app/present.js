// Presentation aids (#345), in the View menu: exploded view, split view (3D + plan), highlight on
// hover and a 1.8 m scale figure. All of them are display only: nothing goes into the models,
// exports or the project, and each is undone by turning it off.
import * as THREE from 'three';
import { t } from '../i18n.js';
import { $, ICONS, h, toast, viewer } from './core.js';

const HOVER_KEY = 'vispecta.hover';
export const present = { hover: localStorage.getItem(HOVER_KEY) === '1', placing: false, figures: [] };

const hoverMaterial = new THREE.MeshLambertMaterial({
  color: 0x2cc8bc, emissive: 0x0b3e3a, side: THREE.DoubleSide, transparent: true, opacity: 0.55,
  depthTest: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
});
let hovered = null; // { model, id, view }

function setHovered(hit) {
  if (hovered && hit && hovered.model === hit.model && hovered.id === hit.id) return;
  if (hovered?.view) { hovered.view.removeFromParent(); hovered.view.dispose(); }
  hovered = hit ? { model: hit.model, id: hit.id, view: hit.model.elementView(hit.id, hoverMaterial) } : null;
  viewer.invalidate();
}

// one pick per frame at most, and none while a button is held (orbiting, panning, dragging)
const canvas = viewer.renderer.domElement;
let pending = null;
canvas.addEventListener('pointermove', (e) => {
  if (!present.hover || e.buttons || e.pointerType === 'touch') { if (hovered) setHovered(null); return; }
  if (!pending) requestAnimationFrame(() => { const p = pending; pending = null; if (present.hover) setHovered(viewer.pick(p.x, p.y)); });
  pending = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerleave', () => { pending = null; setHovered(null); });

/** A simple person, 1.8 m tall, standing on `point` (viewer coordinates, Y up). */
function figure(point) {
  const mat = new THREE.MeshLambertMaterial({ color: 0x5b6470 });
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.14, 4, 12), mat);
  body.position.y = 0.77; // 0 … 1.54
  body.scale.z = 0.6; // flatter front to back
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), mat);
  head.position.y = 1.68; // top at 1.80
  g.add(body, head);
  g.position.copy(point);
  g.userData.scaleFigure = true;
  return g;
}

/** While placing a figure, a click in the 3D view puts it there; true when the click was used. */
export function presentClick(hit) {
  if (!present.placing) return false;
  if (!hit) { toast(t('pv.figureHint')); return true; }
  const f = figure(hit.point);
  viewer.scene.add(f);
  present.figures.push(f);
  setPlacing(false);
  viewer.invalidate();
  return true;
}

function setPlacing(on) {
  present.placing = on;
  $('#viewport').classList.toggle('picking', on);
  if (on) toast(t('pv.figureHint'));
}

function clearFigures() {
  for (const f of present.figures) {
    f.removeFromParent();
    f.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
  present.figures = [];
  viewer.invalidate();
}

export function renderPresentation() {
  const check = (key, on, onclick, data) => {
    const b = h('button', { class: `menu-item small-item${on ? ' active' : ''}`, ...data },
      h('span', { class: 'mi-icon mi-check', html: on ? ICONS.boxOn : ICONS.boxOff }),
      h('span', { class: 'mi-text' }, h('b', { text: t(key) }), h('small', { text: t(`${key}Desc`) })));
    b.addEventListener('click', (e) => { e.stopPropagation(); onclick(); renderPresentation(); });
    return b;
  };
  const action = (key, icon, onclick, data) => {
    const b = h('button', { class: 'menu-item small-item', ...data },
      h('span', { class: 'mi-icon', html: icon }),
      h('span', { class: 'mi-text' }, h('b', { text: t(key) }), h('small', { text: t(`${key}Desc`) })));
    b.addEventListener('click', onclick); // (closes the menu)
    return b;
  };
  const explode = h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(viewer.explode || 0), 'data-present': 'explode', 'aria-label': t('pv.explode') });
  explode.addEventListener('click', (e) => e.stopPropagation());
  explode.addEventListener('input', () => viewer.setExplode(Number(explode.value)));
  $('#present-items').replaceChildren(...[
    h('div', { class: 'menu-sub' }, h('label', {}, h('span', { text: t('pv.explode') }), explode)),
    check('pv.split', !!viewer.split, () => viewer.setSplit(!viewer.split), { 'data-present': 'split' }),
    check('pv.hover', present.hover, () => {
      present.hover = !present.hover;
      try { localStorage.setItem(HOVER_KEY, present.hover ? '1' : '0'); } catch { /* ignore */ }
      if (!present.hover) setHovered(null);
    }, { 'data-present': 'hover' }),
    action('pv.figure', ICONS.person, () => setPlacing(true), { 'data-present': 'figure' }),
    present.figures.length ? action('pv.figureClear', ICONS.close, clearFigures, { 'data-present': 'figure-clear' }) : null,
  ].filter(Boolean));
}
