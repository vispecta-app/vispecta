// Section planes (#63, moved out of main.js): the planes list, cross sections at a station, the
// section marks and the section window.
import * as THREE from 'three';
import { t, fmtNum } from '../i18n.js';
import { SectionViewer } from '../secview.js';
import { SectionMarks, pointAt, heightAt, project, formatStation, parseStation, stationAt, sAtStation, stationMarks } from '../alignment.js';
import { computeSection, planeAxes, layout, toSvg, withTileLines, AXIS_COLOR } from '../drawing.js';
import { $, ICONS, h, markInvalid, toast, viewer } from './core.js';
import { addDim, annotOptions, dimOptions, drawingOpts, editAnnotPoint, removeDim, openDrawingDialog, planeLabel, projOptions, renderAnnotClasses, resetAnnotPoints } from './drawing.js';
import { planeStep } from './profile.js';
import { drawnPaths } from './lines.js';
import { renderStatus } from '../main.js';
import { hasScene, refineClouds } from './clouds.js';
import { planContourMarks } from './terrain.js';
import { today } from '../format.js';
import { openSetOverview, openSetsDialog, setsFor, stepInSet } from './stationsets.js';
import { createWorkArea } from './workarea.js';
import { boxAxes } from '../viewer.js';
import { MAX_TILT, tiltAxes, tiltVector } from '../planetilt.js';
import { DIM_CLICKS, DIM_COLOR, DIM_KINDS, LABEL_TEMPLATE, dimAt, dimMarks } from '../dims.js';

// ====================================================================== sections
export const AXIS_LABEL = { x: 'planes.x', y: 'planes.plan', z: 'planes.y', custom: 'planes.face' };

export function renderPlanes() {
  const panel = $('#planes-panel');
  const list = $('#plane-list');
  list.replaceChildren();
  panel.hidden = viewer.planes.length === 0;
  const badge = $('#section-badge');
  badge.hidden = !viewer.planes.length;
  badge.textContent = String(viewer.planes.length);
  renderStatus();
  if (tiltEdit && !viewer.planes.includes(tiltEdit)) setTiltEdit(null);
  if (!viewer.planes.length) return;
  $('#plane-width').hidden = !viewer.planes.some((p) => p.station); // the width only applies to station sections

  const box = viewer.sectionBoxFrame();
  if (box) list.append(boxRow(box));
  for (const p of viewer.planes) list.append(p.station ? stationRow(p) : axisRow(p));
}

const DEG = 180 / Math.PI;
/** The section box: its angle in plan, typed (the handle on its top face turns it too), and "Work area" (#324). */
function boxRow(box) {
  const angle = h('input', { type: 'number', step: 'any', value: String(Math.round(box.angle * DEG * 100) / 100), title: t('planes.boxAngle'), 'aria-label': t('planes.boxAngle') });
  angle.addEventListener('change', () => {
    if (angle.value === '' || !Number.isFinite(+angle.value)) { markInvalid(angle); return; }
    viewer.setBoxAngle(+angle.value / DEG);
    renderPlanes();
  });
  return h('div', { class: 'plane-box' },
    h('label', {}, h('span', { text: t('planes.boxAngle') }), ' ', angle, ' °'),
    h('button', { class: 'btn xs', text: t('area.fromBox'), title: t('area.fromBoxTitle'), onclick: () => { createWorkArea(); renderPlanes(); } }));
}

// the handle on the top face of the section box: drag it to turn the box in plan (#324)
const boxHandle = h('button', { class: 'box-handle', type: 'button', hidden: true, 'data-i18n-title': 'planes.boxTurn', 'data-i18n-aria-label': 'planes.boxTurn',
  html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4"/></svg>' });
$('#viewport').append(boxHandle);
const handlePoint = (f) => f.center.clone().addScaledVector(boxAxes(f.angle)[0], f.half.x).setY(f.center.y + f.half.y);
viewer.beforeRenderHooks.push(() => {
  const f = viewer.sectionBoxFrame();
  const q = f && viewer.toScreen(handlePoint(f));
  const el = viewer.renderer.domElement;
  boxHandle.hidden = !q || q.x < 0 || q.y < 0 || q.x > el.clientWidth || q.y > el.clientHeight; // off the view: no handle
  if (q) { boxHandle.style.left = `${q.x}px`; boxHandle.style.top = `${q.y}px`; }
});
boxHandle.addEventListener('pointerdown', (e) => {
  const f = viewer.sectionBoxFrame();
  if (!f || e.button !== 0) return;
  e.preventDefault();
  boxHandle.setPointerCapture(e.pointerId);
  const top = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(f.center.y + f.half.y));
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const rc = new THREE.Raycaster();
  // the direction from the box centre to the pointer on the top face's height
  const dirAt = (ev) => {
    rc.setFromCamera(new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), viewer.camera);
    const P = rc.ray.intersectPlane(top, new THREE.Vector3());
    return P && Math.atan2(-(P.z - f.center.z), P.x - f.center.x);
  };
  const phi0 = dirAt(e);
  if (phi0 === null) return;
  const move = (ev) => { const phi = dirAt(ev); if (phi !== null) viewer.setBoxAngle(f.angle + phi - phi0); };
  const up = () => { boxHandle.removeEventListener('pointermove', move); boxHandle.removeEventListener('pointerup', up); boxHandle.removeEventListener('pointercancel', up); renderPlanes(); };
  boxHandle.addEventListener('pointermove', move);
  boxHandle.addEventListener('pointerup', up);
  boxHandle.addEventListener('pointercancel', up);
});

/**
 * A row of the sections panel. Line 1: on/off, name, actions. Line 2: ‹ slider › position.
 * parts: {name (text or element), slider, posInput, unit, step(dir), cls}
 */
function planeRow(p, { name, slider, posInput, unit, step, cls = '' }) {
  const enabled = h('input', { type: 'checkbox', checked: p.enabled, title: t('planes.active'), 'aria-label': t('planes.active') });
  enabled.addEventListener('change', () => viewer.togglePlane(p, enabled.checked));
  const stepBtn = (dir) => {
    const title = t(dir > 0 ? 'planes.stepFwd' : 'planes.stepBack', { step: fmtNum(planeStep()) });
    return h('button', { class: 'btn xs step', text: dir > 0 ? '›' : '‹', title, 'aria-label': title, onclick: () => step(dir) });
  };
  const act = (text, title, fn) => h('button', { class: 'btn xs', [text.startsWith('<') ? 'html' : 'text']: text, title, 'aria-label': title, onclick: fn });
  return h('div', { class: `plane-row ${cls}` },
    h('div', { class: 'pl-head' },
      enabled,
      typeof name === 'string' ? h('span', { class: 'pl-name', text: name, title: name }) : name,
      act(ICONS.flip, t('planes.flip'), () => { viewer.flipPlane(p); renderPlanes(); }),
      // station sections: cut the 3D view or show the whole model (the section stays, #39)
      p.station ? h('button', { class: `btn xs${p.cut3d !== false ? ' on' : ''}`, html: ICONS.cut, title: t('planes.cut3d'), 'aria-label': t('planes.cut3d'), 'aria-pressed': String(p.cut3d !== false), onclick: () => togglePlaneCut(p) }) : null,
      p.boxPart ? null : act(ICONS.section, t('sv.open'), () => openSecView(p)),
      p.boxPart ? null : act('2D', t('drw.title'), () => openDrawingDialog(p)),
      act(ICONS.close, t('planes.remove'), () => { viewer.removePlane(p); renderPlanes(); })),
    h('div', { class: 'pl-pos' }, stepBtn(-1), slider, stepBtn(1), h('span', { class: 'val' }, posInput, h('span', { text: unit }))));
}

/** Turns the 3D cut of a station section on or off (#39); the section window keeps its cut. */
function togglePlaneCut(p) {
  viewer.setPlaneCut(p, p.cut3d === false);
  renderPlanes();
  secViewer?.renderCut?.();
  toast(t(p.cut3d === false ? 'planes.cut3dOff' : 'planes.cut3dOn'));
}

/** Row of a plan / X / Y / face section or a side of the section box. */
function axisRow(p) {
  const range = viewer.planeRange(p);
  const slider = h('input', { type: 'range', min: String(range.min), max: String(range.max), step: String((range.max - range.min) / 1000), value: String(viewer.getPlanePos(p)), title: t('planes.posTitle'), 'aria-label': t('planes.posTitle') });
  // exact position: type it, or step with the arrow buttons / arrow keys in the field
  const posInput = h('input', { type: 'number', step: 'any', title: t('planes.posTitle') });
  const upd = () => { posInput.value = viewer.getPlanePos(p).toFixed(3); slider.value = String(viewer.getPlanePos(p)); };
  const moveTo = (v) => { viewer.setPlanePos(p, v); upd(); };
  slider.addEventListener('input', () => { viewer.setPlanePos(p, +slider.value); posInput.value = viewer.getPlanePos(p).toFixed(3); });
  posInput.addEventListener('change', () => { if (Number.isFinite(+posInput.value) && posInput.value !== '') moveTo(+posInput.value); else upd(); });
  posInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); moveTo(viewer.getPlanePos(p) + (e.key === 'ArrowUp' ? 1 : -1) * planeStep()); }
  });
  upd();
  const name = p.boxPart ? `${t('planes.boxPart')} ${p.axis === 'y' ? 'Z' : p.axis === 'z' ? 'Y' : 'X'} ${p.boxPart}` : t(AXIS_LABEL[p.axis]);
  const row = planeRow(p, { name, slider, posInput, unit: 'm', step: (dir) => moveTo(viewer.getPlanePos(p) + dir * planeStep()) });
  if (viewer.canTilt(p)) {
    const tilted = viewer.planeTilt(p).some((a) => Math.abs(a) > 1e-9);
    const open = tiltEdit === p;
    const title = t('planes.tiltOpen');
    row.querySelector('.pl-head .pl-name').after(h('button', { class: `btn xs pl-tiltbtn${open || tilted ? ' on' : ''}`, html: ICONS.angle, title, 'aria-label': title, 'aria-expanded': String(open),
      onclick: () => { setTiltEdit(open ? null : p); renderPlanes(); } }));
    if (open) row.append(tiltRow(p));
  }
  return row;
}

// ------------------------------------------------- tilting an X / Y / plan section
let tiltEdit = null; // the plane whose angles are open (its handles show in 3D)
function setTiltEdit(p) { tiltEdit = p; viewer.tiltPlane = p; viewer.setPlaneHighlight(viewer.highlightPlane); } // (redraws the sheets)
const DEG_ROUND = (d, fine) => (fine ? Math.round(d * 10) / 10 : Math.round(d));
const tiltLabels = (p) => (p.axis === 'y' ? ['planes.tiltAboutX', 'planes.tiltAboutY'] : ['planes.turn', 'planes.tilt']);

/** The angles of a plane: two fields with ‹ › (1°), ↑/↓ in a field (Shift: 0.1°), and "Straight" (0°, 0°). */
function tiltRow(p) {
  const inputs = [0, 1].map((k) => {
    const label = t(tiltLabels(p)[k]);
    const inp = h('input', { type: 'number', step: 'any', min: String(-MAX_TILT), max: String(MAX_TILT), title: t('planes.tiltField', { what: label }), 'aria-label': label });
    const set = (deg) => { const a = viewer.planeTilt(p); a[k] = deg / DEG; viewer.setPlaneTilt(p, ...a); refreshTilt(); };
    const cur = () => viewer.planeTilt(p)[k] * DEG;
    inp.addEventListener('change', () => { if (inp.value === '' || !Number.isFinite(+inp.value)) { markInvalid(inp); refreshTilt(); return; } set(+inp.value); });
    inp.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const d = e.shiftKey ? 0.1 : 1;
      set(DEG_ROUND(cur() + (e.key === 'ArrowUp' ? d : -d), e.shiftKey));
    });
    const stepBtn = (dir) => h('button', { class: 'btn xs step', text: dir > 0 ? '›' : '‹', title: t(dir > 0 ? 'planes.tiltUp' : 'planes.tiltDown', { what: label }), 'aria-label': t(dir > 0 ? 'planes.tiltUp' : 'planes.tiltDown', { what: label }),
      onclick: () => set(Math.round(cur() + dir)) });
    return { inp, el: h('span', { class: 'pl-angle' }, h('span', { text: label }), stepBtn(-1), inp, stepBtn(1), h('span', { text: '°' })) };
  });
  const straight = h('button', { class: 'btn xs', text: t('planes.straight'), title: t('planes.straightTitle'), onclick: () => { viewer.setPlaneTilt(p, 0, 0); renderPlanes(); } });
  const el = h('div', { class: 'pl-tilt' }, inputs[0].el, inputs[1].el, straight, h('span', { class: 'small muted pl-tilthint', text: t('planes.tiltHint') }));
  refreshTilt = () => {
    const a = viewer.planeTilt(p);
    inputs.forEach(({ inp }, k) => { inp.value = String(DEG_ROUND(a[k] * DEG, true)); });
    straight.disabled = a.every((x) => Math.abs(x) < 1e-9);
  };
  refreshTilt(); // now: a deferred refresh could overwrite a value typed meanwhile
  return el;
}
let refreshTilt = () => {};

// the handles in 3D: drag one to turn the plane about its axis (k = 0: turn, k = 1: tilt)
const tiltHandles = [0, 1].map((k) => {
  const b = h('button', { class: 'box-handle tilt-handle', type: 'button', hidden: true, 'data-k': String(k),
    html: k ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>' });
  $('#viewport').append(b);
  return b;
});
/** Pivot, the two rotation axes and the handle points of the plane being tilted. */
function tiltFrame(p) {
  const [a1, a2] = viewer.planeTilt(p);
  const P = viewer.planePivot(p);
  const v = tiltVector(p.axisVec, a1, a2);
  const R = tiltAxes(p.axisVec, a1);
  const c = viewer.camera;
  const r = 0.18 * (viewer.isOrtho ? viewer.orthoHeight : c.position.distanceTo(P));
  return { P, R, pts: R.map((u) => P.clone().addScaledVector(new THREE.Vector3().crossVectors(u, v).normalize(), r)) };
}
viewer.beforeRenderHooks.push(() => {
  const p = tiltEdit;
  const on = p && viewer.planes.includes(p) && p.enabled;
  const f = on && tiltFrame(p);
  const el = viewer.renderer.domElement;
  tiltHandles.forEach((b, k) => {
    const q = f && viewer.toScreen(f.pts[k]);
    b.hidden = !q || q.x < 0 || q.y < 0 || q.x > el.clientWidth || q.y > el.clientHeight;
    if (q) { b.style.left = `${q.x}px`; b.style.top = `${q.y}px`; }
    const title = t(tiltLabels(p || { axis: 'x' })[k]);
    if (b.dataset.label !== title) { b.dataset.label = title; b.title = t('planes.tiltDrag', { what: title }); b.setAttribute('aria-label', b.title); }
  });
});
for (const [k, b] of tiltHandles.entries()) b.addEventListener('pointerdown', (e) => {
  const p = tiltEdit;
  if (!p || e.button !== 0) return;
  e.preventDefault();
  b.setPointerCapture(e.pointerId);
  const { P, R } = tiltFrame(p);
  const axis = R[k];
  const drag = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, P);
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const rc = new THREE.Raycaster();
  const dirAt = (ev) => {
    rc.setFromCamera(new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), viewer.camera);
    const Q = rc.ray.intersectPlane(drag, new THREE.Vector3());
    return Q && Q.sub(P).lengthSq() > 1e-12 ? Q : null;
  };
  const d0 = dirAt(e);
  if (!d0) return;
  const a0 = viewer.planeTilt(p);
  const move = (ev) => {
    const d = dirAt(ev);
    if (!d) return;
    const delta = Math.atan2(new THREE.Vector3().crossVectors(d0, d).dot(axis), d0.dot(d));
    const a = [...a0];
    a[k] = DEG_ROUND((a0[k] + delta) * DEG, ev.shiftKey) / DEG; // whole degrees; Shift: 0.1°
    viewer.setPlaneTilt(p, ...a);
    refreshTilt();
  };
  const up = () => { b.removeEventListener('pointermove', move); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); renderPlanes(); };
  b.addEventListener('pointermove', move);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
});
// ------------------------------------------------- cross sections at a station
/** An alignment's name in a list: drawn lines with ✎, hidden ones marked (#89). */
export const alnLabel = (a) => `${a.drawn ? '✎ ' : ''}${a.name}${a.hidden ? ` (${t('aln.hiddenTag')})` : ''}`;
/** All alignments of the visible models. */
export const allAlignments = () => [...viewer.models.filter((m) => m.visible).flatMap((m) => m.alignments || []), ...drawnPaths];

/** Point (world) on the alignment and direction of increasing station at distance s. */
function stationFrame(al, s) {
  const q = pointAt(al, s);
  let z = heightAt(al, s);
  if (z === null) { const box = viewer.sceneBox(); z = box.isEmpty() ? 0 : viewer.toIfc(box.getCenter(new THREE.Vector3())).z; }
  const P = viewer.fromIfc(q.x, q.y, z);
  const T = viewer.fromIfc(q.x + q.dx, q.y + q.dy, z).sub(P).normalize();
  return { P, T };
}

/**
 * Makes `entry` the cross section of `al` at distance s (station: stationAt(al, s)). sign: +1 keeps
 * what lies ahead (higher stations), -1 what lies behind; by default the plane keeps its side.
 */
export function setStationPlane(entry, al, s, sign = null) {
  s = Math.min(Math.max(s, 0), al.length);
  const { P, T } = stationFrame(al, s);
  if (sign === null) sign = entry.station ? (entry.plane.normal.dot(entry.station.T) >= 0 ? 1 : -1) : 1;
  entry.plane.setFromNormalAndCoplanarPoint(T.clone().multiplyScalar(sign), P);
  entry.axisVec = T.clone();
  entry.anchor = P.clone();
  entry.station = { al, s, T };
  viewer.updatePlane(entry);
}

/** A cross section at distance s along al; without them at the alignment point nearest to the centre of the view. */
export function addStationPlane(al = null, s = 0) {
  if (!hasScene()) return toast(t('msg.loadFirst'));
  const list = allAlignments();
  if (!list.length) return toast(t('aln.none'));
  let best = al && { al, r: { s } };
  const c = viewer.toIfc(viewer.controls.target);
  if (!best) for (const a of list) { const r = project(a, c); if (!best || r.dist < best.r.dist) best = { al: a, r }; }
  const { P, T } = stationFrame(best.al, best.r.s);
  const entry = viewer.addPlane('custom', { normal: T.clone().negate(), point: P });
  setStationPlane(entry, best.al, best.r.s, 1);
  renderPlanes();
  autoSecView(entry);
  setTimeout(() => $('.plane-row.station:last-child .val input')?.select(), 0);
}

// a free plane restored from a view / viewpoint that is a cross section of an alignment
viewer.stationResolver = (entry) => {
  const n = entry.plane.normal;
  if (Math.abs(n.y) > 1e-3) return;
  for (const al of allAlignments()) {
    const { poly, cum } = al;
    const dist = (k) => { const q = viewer.fromIfc(poly[k][0], poly[k][1], 0); q.y = 0; const pl = entry.plane; return n.x * q.x + n.z * q.z + pl.constant; };
    let d0 = dist(0);
    for (let k = 1; k < poly.length; k++) {
      const d1 = dist(k);
      if ((d0 <= 0) !== (d1 <= 0)) {
        const s = cum[k - 1] + (cum[k] - cum[k - 1]) * (d0 / (d0 - d1));
        const { T } = stationFrame(al, s);
        if (Math.abs(T.dot(n)) > 0.9999) { setStationPlane(entry, al, s, T.dot(n) > 0 ? 1 : -1); return; }
      }
      d0 = d1;
    }
  }
};

/** Letter of a cross section (A, B, …) in the order the station planes were added. */
export function sectionLetter(p) {
  const i = viewer.planes.filter((x) => x.station).indexOf(p);
  return i < 0 ? '' : i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`;
}
export const stationText = (p) => formatStation(stationAt(p.station.al, p.station.s));

/** Section mark of a station plane in IFC coordinates (line across the alignment, viewing direction). */
function stationMark(p) {
  const { al, s } = p.station;
  const q = pointAt(al, s);
  const sign = p.plane.normal.dot(p.station.T) >= 0 ? 1 : -1;
  const z = heightAt(al, s) ?? viewer.toIfc(p.anchor).z;
  const half = Math.min(Math.max(viewer.sceneRadius * 0.04, 5), 25);
  // with a section width (#66) the mark spans exactly that width
  const w = viewer.sectionWidth;
  // (left | right as seen in the section: looking backwards, the alignment's left is on the right)
  let left = w?.left > 0 ? w.left : half, right = w?.right > 0 ? w.right : half;
  if (sign < 0) [left, right] = [right, left];
  const L = [-q.dy, q.dx]; // left of the alignment
  return {
    A: [q.x + L[0] * left, q.y + L[1] * left], B: [q.x - L[0] * right, q.y - L[1] * right],
    v: [q.dx * sign, q.dy * sign], mid: [q.x, q.y], z, half, letter: sectionLetter(p), label: `${t('st.label')} ${stationText(p)}`,
  };
}

const sectionMarks = new SectionMarks(viewer, $('#viewport'));
viewer.addEventListener('planeschanged', () => {
  sectionMarks.set(viewer.planes.filter((p) => p.station && p.enabled).map(stationMark));
  secViewer?.planesChanged();
});

// window with the live cut of one plane, to step through the sections next to the 3D view
export let secViewer = null;
function openSecView(p, { popOut = false } = {}) {
  secViewer ||= new SectionViewer({
    t, h, toast,
    container: $('#viewport'),
    planes: () => viewer.planes,
    compute: (pl, withPoints) => {
      if (pl.station) pl.stationLabel = `${t('st.axis')} ${stationText(pl)}`;
      const plan = planeAxes(pl).horizontal;
      // the section window uses the classes chosen in the drawing dialog; it shows points, no band
      if (withPoints && !plan && !$('#ann-classes').children.length) renderAnnotClasses();
      return computeSection(viewer, pl, { marks: plan ? planMarks : [], annot: withPoints && !plan ? { ...annotOptions({ force: true }), mode: 'point' } : null, dims: dimOptions(), proj: projOptions() });
    },
    // with the set it steps through and the label of its station, e.g. the mast (#267)
    title: (pl) => [planeLabel(pl, viewer.planes.indexOf(pl)), pl.stepSet?.name, setItem(pl)?.label].filter(Boolean).join(' · '),
    sets: (pl) => {
      const sets = pl.station ? setsFor(pl.station.al) : [];
      return sets.length ? [{ value: '', text: t('sset.interval', { step: fmtNum(planeStep()) }) },
        ...sets.map((x, i) => ({ value: String(i), text: x.name, selected: x === pl.stepSet }))] : [];
    },
    setOverview: (pl) => pl.stepSet && openSetOverview(pl.stepSet),
    exportDrawing: (pl) => openDrawingDialog(pl),
    setStepSet: (pl, v) => { pl.stepSet = (v !== '' && setsFor(pl.station.al)[+v]) || null; if (pl.stepSet) stepStation(pl, 0); renderPlanes(); },
    station: (pl) => (pl.station ? stationText(pl) : viewer.getPlanePos(pl).toFixed(3)),
    step: (pl, dir) => {
      if (pl.station) stepStation(pl, dir);
      else viewer.setPlanePos(pl, viewer.getPlanePos(pl) + dir * planeStep());
      renderPlanes();
    },
    setStation: (pl, text, input) => {
      const v = pl.station ? parseStation(text) : (String(text).trim() !== '' && Number.isFinite(+String(text).replace(',', '.')) ? +String(text).replace(',', '.') : null);
      if (v === null) { markInvalid(input); toast(t('st.bad', { v: text })); return false; }
      if (pl.station) setStationPlane(pl, pl.station.al, sAtStation(pl.station.al, v, pl.station.s));
      else viewer.setPlanePos(pl, v);
      renderPlanes();
      return true;
    },
    getStep: () => planeStep(),
    setStep: (v) => { $('#plane-step').value = String(v); $('#plane-step').dispatchEvent(new Event('change')); },
    colors: () => ({ colors: 'shown', fill: true }),
    keyPlan: (pl) => keyPlan(pl),
    hatch: () => $('#plane-hatch').checked,
    cut3d: (pl) => (pl.station ? pl.cut3d !== false : null),
    editPoint: (pl, op, x, y) => editAnnotPoint(pl, op, x, y),
    // the sheet as the drawing export would write it (#51): same section, options and layout
    sheetSvg: (pl) => {
      const plan = planeAxes(pl).horizontal;
      if (pl.station) pl.stationLabel = `${t('st.axis')} ${stationText(pl)}`;
      const section = computeSection(viewer, pl, { marks: plan ? planMarks : [], annot: plan ? null : annotOptions(), dims: dimOptions(), proj: projOptions() });
      if (!section.layers.size) return null;
      const opts = drawingOpts();
      const lay = layout(section, opts);
      const name = viewer.models[0]?.name.replace(/\.ifc$/i, '') || 'Model';
      const info = { title: `${name} – ${planeLabel(pl, viewer.planes.indexOf(pl))}`, subtitle: viewer.models.filter((m) => m.visible).map((m) => m.name).join(', '), date: today() };
      return withTileLines(toSvg(section, lay, info, opts), lay);
    },
    resetPoints: (pl) => resetAnnotPoints(pl),
    toggleCut: (pl) => togglePlaneCut(pl),
    onClose: () => viewer.setPlaneHighlight(null),
    onPlane: (pl) => { viewer.setPlaneHighlight(pl); setDimTool(dimTool); if (viewer.clouds.some((c) => c.stream)) setTimeout(refineClouds, 0); },
    // dimensions and labels (#336)
    tool: () => dimTool,
    toolKey: (key) => { if (key === 'Enter' && dimTool === 'chain' && dimPending.length >= 2) finishDim(secViewer.plane); else setDimTool(key === 'Escape' && !dimPending.length ? '' : dimTool); },
    click: (pl, x, y) => dimClick(pl, x, y),
    marks: () => dimLiveMarks(),
    coordText: (pl, x, y) => [t('sv.coord', { x: x.toFixed(3), z: y.toFixed(3) }), dimTool && t(`dim.hint.${dimTool === 'delete' ? 'delete' : dimTool === 'label' && dimPending.length ? 'label2' : placing() ? 'place' : dimTool === 'chain' && dimPending.length >= 2 ? 'chain' : 'point'}`)].filter(Boolean).join(' · '),
  });
  if (!secViewer.el.querySelector('.sv-dims')) {
    dimSel = h('select', { class: 'sv-dims', title: t('dim.title'), 'aria-label': t('dim.title'), onchange: () => setDimTool(dimSel.value) },
      ...['', ...DIM_KINDS, 'delete'].map((k) => h('option', { value: k, text: t(`dim.${k || 'off'}`) })));
    dimTpl = h('input', { type: 'text', class: 'sv-dim-tpl', value: LABEL_TEMPLATE, title: t('dim.tplTitle'), 'aria-label': t('dim.tplTitle'), hidden: true });
    secViewer.expBtn.parentElement.before(dimSel, dimTpl);
  }
  secViewer.open(p);
  if (popOut && !secViewer.win) secViewer.popOut();
  viewer.setPlaneHighlight(p);
}

// ------------------------------------------------- dimensions and labels in the section window (#336)
let dimTool = ''; // '' | a kind of DIM_KINDS | 'delete'
let dimPending = []; // the points clicked so far
let dimSel = null, dimTpl = null;
function setDimTool(kind) {
  dimTool = kind;
  dimPending = [];
  if (dimSel) dimSel.value = kind;
  if (dimTpl) dimTpl.hidden = kind !== 'label';
  secViewer?.el.classList.toggle('noting', !!kind);
  secViewer?.render();
}
const dimsChanged = () => secViewer.update();
/** The next click places the dimension line or the label's text (not snapped). */
const placing = () => (['aligned', 'horizontal', 'vertical'].includes(dimTool) && dimPending.length === 2) || (dimTool === 'label' && dimPending.length === 1);
function finishDim(pl) {
  const it = { kind: dimTool, pts: dimPending.map((q) => q.p) };
  if (dimTool === 'label') {
    const ref = dimPending[0].ref;
    it.guid = ref.m.api.GetLine(ref.m.modelID, ref.id, false)?.GlobalId?.value;
    it.tpl = dimTpl.value.trim() || LABEL_TEMPLATE;
    if (!it.guid) { toast(t('dim.noGuid')); dimPending = []; return secViewer.render(); }
    // a property in the template needs the property index; drawn again once it is built
    if (it.tpl.includes('.') && !ref.m._pindex) ref.m.buildPropertyIndex().then(dimsChanged, (e) => console.warn(e));
  }
  dimPending = [];
  addDim(pl, it);
  dimsChanged();
}
function dimClick(pl, x, y) {
  if (!dimTool) return;
  const px = secViewer.pxSize();
  if (dimTool === 'delete') {
    const hit = dimAt(secViewer.section?.dims?.items || [], [x, y], 8 * px);
    if (hit) { removeDim(pl, hit.src || hit); dimsChanged(); }
    return;
  }
  // points snap to the cut lines; a placement (dimension line, label text) goes where it is clicked
  const sn = placing() ? null : secViewer.snap(x, y);
  if (dimTool === 'label' && !dimPending.length && !sn?.ref) return toast(t('dim.noElement'));
  const last = dimPending[dimPending.length - 1]?.p;
  const p = sn ? [sn.x, sn.y] : [x, y];
  if (dimTool === 'chain' && last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 8 * px) return dimPending.length >= 2 ? finishDim(pl) : undefined;
  dimPending.push({ p, ref: sn?.ref });
  if (dimPending.length >= DIM_CLICKS[dimTool]) finishDim(pl); else secViewer.render();
}
function dimLiveMarks() {
  const sec = secViewer?.section;
  if (!sec) return [];
  const k = 4.5 * secViewer.pxSize(); // as the live texts of the window: 4.5 px per paper mm
  const out = sec.dims ? dimMarks(sec.dims.items, { ...sec.dims, ts: 1, k }) : [];
  for (const { p } of dimPending) out.push({ text: '+', at: p, size: 4, anchor: 'middle', dy: 1.3, color: DIM_COLOR, live: true });
  return out;
}

/**
 * Key plan of a section plane, in IFC plan coordinates (metres): the visible models seen from above
 * (an image; their outlines where there is none), the alignments and the cut line with the view
 * direction.
 */
function keyPlan(pl) {
  const boxes = [];
  for (const m of viewer.models.filter((x) => x.visible)) {
    const b = m.getBox();
    if (b.isEmpty()) continue;
    const xs = [], ys = [];
    for (const x of [b.min.x, b.max.x]) for (const z of [b.min.z, b.max.z]) { const q = viewer.toIfc(new THREE.Vector3(x, b.min.y, z)); xs.push(q.x); ys.push(q.y); }
    boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  const lines = allAlignments().filter((al) => !al.hidden).map((al) => al.poly.map((q) => [q[0], q[1]])); // hidden ones (#89) as in 3D
  // size of the key plan: the cut line is drawn in proportion to it
  const xs = [], ys = [];
  for (const b of boxes) xs.push(b[0], b[2]), ys.push(b[1], b[3]);
  for (const l of lines) for (const q of l) xs.push(q[0]), ys.push(q[1]);
  const D = xs.length ? Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 20;
  let cut = null, note = null;
  if (pl.station) {
    const mk = stationMark(pl);
    const half = Math.max(mk.half, 0.12 * D);
    const dx = (mk.A[0] - mk.mid[0]) / mk.half, dy = (mk.A[1] - mk.mid[1]) / mk.half;
    cut = { A: [mk.mid[0] + dx * half, mk.mid[1] + dy * half], B: [mk.mid[0] - dx * half, mk.mid[1] - dy * half], v: mk.v, letter: mk.letter };
  } else if (Math.abs(pl.plane.normal.y) > 0.9) {
    note = `${t('mi.plan')} ${viewer.getPlanePos(pl).toFixed(2)} m`;
  } else {
    const box = viewer.sceneBox();
    const c = box.getCenter(new THREE.Vector3());
    const P = pl.plane.projectPoint(c, new THREE.Vector3());
    const P0 = viewer.toIfc(P), P1 = viewer.toIfc(P.clone().add(pl.plane.normal));
    let nx = P1.x - P0.x, ny = P1.y - P0.y;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    const half = 0.6 * D;
    cut = { A: [P0.x + ny * half, P0.y - nx * half], B: [P0.x - ny * half, P0.y + nx * half], v: [nx, ny], letter: '' };
  }
  // the models themselves seen from above (instead of their outlines). The first time it is drawn
  // (the whole model, also what the view never showed): just after, so the window opens at once.
  const image = viewer.planImage(640, { cachedOnly: true });
  if (!image) planSoon();
  return { boxes, lines, cut, note, image };
}
let planTimer = 0;
function planSoon() {
  if (planTimer) return;
  planTimer = setTimeout(() => {
    planTimer = 0;
    try { if (viewer.planImage()) secViewer?.renderKey?.(); } catch (e) { console.warn('key plan image', e); }
  }, 60);
}

/**
 * A new cross section at a station opens the section window in the app (docked, not as a browser
 * window of its own – ⧉ in the window pops it out). Plan, X/Y and face sections just cut the model.
 */
export function autoSecView(p) { if (p?.station) openSecView(p); }
// the former setting "Sections in a window of their own" is gone
try { localStorage.removeItem('onlineifc.svAuto'); } catch { /* ignore */ }

/** Drawing marks of the station planes for a plan drawing (classic section marks A–A). */
function planSectionMarks() {
  const out = [];
  for (const p of viewer.planes.filter((x) => x.station && x.enabled)) {
    const mk = stationMark(p);
    const layer = 'SECTION_MARKS';
    out.push({ line: [mk.A, mk.B], color: AXIS_COLOR, w: 0.35, dash: 'dashdot', layer });
    for (const E of [mk.A, mk.B]) {
      out.push({ arrow: E, dir: mk.v, size: 6, color: AXIS_COLOR, layer });
      out.push({ text: mk.letter, at: E, dx: mk.v[0] * 9, dy: -mk.v[1] * 9 + 1.6, size: 4.5, bold: true, anchor: 'middle', color: AXIS_COLOR, layer });
    }
    out.push({ text: stationText(p), at: mk.B, dx: -mk.v[0] * 4 + (mk.B[0] - mk.A[0]) / mk.half * 2, dy: mk.v[1] * 4 - (mk.B[1] - mk.A[1]) / mk.half * 2 + 1, size: 2.6, anchor: 'middle', color: AXIS_COLOR, layer });
  }
  return out;
}

/** Clips the segment a–b to a box (Liang–Barsky); returns [t0, t1] or null. */
export function clipSegment(a, b, box) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - box.minX], [dx, box.maxX - a[0]], [-dy, a[1] - box.minY], [dy, box.maxY - a[1]]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [t0, t1];
}

/** The alignments inside a plan drawing (box in IFC X/Y): dash-dot axis with station ticks. */
function planAlignmentMarks(box) {
  const out = [];
  const w = box.maxX - box.minX, hgt = box.maxY - box.minY;
  const pad = 0.1 * Math.max(w, hgt, 1);
  const b = { minX: box.minX - pad, maxX: box.maxX + pad, minY: box.minY - pad, maxY: box.maxY + pad };
  for (const al of allAlignments()) {
    if (al.hidden) continue; // hidden in 3D (#89): not drawn either, as on plan sheets
    // runs of the polyline inside the box, as [point, distance along]
    const runs = [];
    let run = null;
    for (let k = 1; k < al.poly.length; k++) {
      const a = al.poly[k - 1], c = al.poly[k];
      const tt = clipSegment(a, c, b);
      if (!tt) { run = null; continue; }
      const at = (t) => [[a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t], al.cum[k - 1] + (al.cum[k] - al.cum[k - 1]) * t];
      if (!run || tt[0] > 1e-9) { run = [at(tt[0])]; runs.push(run); }
      run.push(at(tt[1]));
      if (tt[1] < 1 - 1e-9) run = null;
    }
    for (const r of runs) {
      if (r.length < 2) continue;
      out.push({ line: r.map((x) => x[0]), color: AXIS_COLOR, w: 0.25, dash: 'dashdot', layer: 'ALIGNMENT_AXIS' });
      const s0 = r[0][1], s1 = r[r.length - 1][1];
      // about 12 ticks along the run, but not closer than 1/40 of the drawing (a short road crossing a long plan)
      const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000].find((x) => (s1 - s0) / x <= 12 && x >= Math.max(w, hgt) / 40) || 5000;
      const tick = Math.max(w, hgt, 1) / 100;
      for (const { s, station: st } of stationMarks(al, s0, s1, step)) {
        const q = pointAt(al, s);
        const L = [-q.dy, q.dx];
        out.push({ line: [[q.x + L[0] * tick, q.y + L[1] * tick], [q.x - L[0] * tick, q.y - L[1] * tick]], color: AXIS_COLOR, w: 0.25, layer: 'ALIGNMENT_AXIS' });
        out.push({ text: formatStation(st), at: [q.x + L[0] * tick, q.y + L[1] * tick], dx: L[0] * 2, dy: -L[1] * 2 + 0.8, size: 2.4, anchor: 'middle', color: AXIS_COLOR, layer: 'ALIGNMENT_AXIS' });
      }
    }
  }
  return out;
}

/** Plan marks: the section marks, then the alignments inside the drawing including the marks. */
export function planMarks(bounds) {
  const sec = planSectionMarks();
  const box = { ...bounds };
  for (const mk of sec) for (const p of mk.line || []) {
    box.minX = Math.min(box.minX, p[0]); box.maxX = Math.max(box.maxX, p[0]);
    box.minY = Math.min(box.minY, p[1]); box.maxY = Math.max(box.maxY, p[1]);
  }
  return [...planContourMarks({ ...bounds }), ...planAlignmentMarks(box), ...sec];
}

/** Row of a cross section at a station: alignment, ‹ slider › station. */
function stationRow(p) {
  const al = p.station.al;
  const slider = h('input', { type: 'range', min: '0', max: String(al.length), step: String(Math.max(0.01, al.length / 4000)), value: String(p.station.s), title: t('st.title'), 'aria-label': t('st.title') });
  const posInput = h('input', { type: 'text', inputmode: 'decimal', title: t('st.title'), 'aria-label': t('st.title'), class: 'station-input' });
  const upd = () => { posInput.value = formatStation(stationAt(al, p.station.s)); posInput.removeAttribute('aria-invalid'); slider.value = String(p.station.s); };
  const moveTo = (s2) => { setStationPlane(p, p.station.al, s2); upd(); };
  slider.addEventListener('input', () => moveTo(+slider.value));
  posInput.addEventListener('change', () => {
    const v = parseStation(posInput.value);
    if (v === null) { markInvalid(posInput); return toast(t('st.bad', { v: posInput.value })); } // the text stays, marked (#223)
    const s2 = sAtStation(al, v, p.station.s);
    if (s2 < -0.001 || s2 > al.length + 0.001) toast(t('st.outside', { from: formatStation(stationAt(al, 0)), to: formatStation(stationAt(al, al.length)) }));
    moveTo(s2);
  });
  posInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); moveTo(p.station.s + (e.key === 'ArrowUp' ? 1 : -1) * planeStep()); }
  });
  // several alignments: choose which one the section follows
  const list = allAlignments();
  const letter = sectionLetter(p);
  const label = `${t('st.section')} ${letter}–${letter}`;
  // the alignment gets its own full-width line so long names stay readable
  const aln = list.length > 1
    ? h('select', { class: 'pl-aln', title: alnLabel(al), 'aria-label': t('st.alignment'), onchange: (e) => { const a = list[+e.target.value]; const r = project(a, viewer.toIfc(p.anchor)); setStationPlane(p, a, r.s); renderPlanes(); } },
      list.map((a, i2) => h('option', { value: String(i2), text: alnLabel(a), selected: a === al })))
    : h('div', { class: 'pl-aln muted small', text: al.name, title: al.name });
  upd();
  const row = planeRow(p, { name: label, slider, posInput, unit: 'km', step: (dir) => { stepStation(p, dir); upd(); }, cls: 'station' });
  row.children[0].after(aln);
  // step through a cross-section set instead of the interval (#218)
  const sets = setsFor(al);
  if (p.stepSet && !sets.includes(p.stepSet)) p.stepSet = null;
  if (sets.length) row.append(h('div', { class: 'pl-set' },
    h('label', { class: 'pl-setpick' }, h('span', { text: t('sset.stepBy') }),
      h('select', { title: t('sset.stepByTitle'), onchange: (e) => { p.stepSet = sets[+e.target.value] || null; if (p.stepSet) stepStation(p, 0); renderPlanes(); } },
        h('option', { value: '', text: t('sset.interval', { step: fmtNum(planeStep()) }) }),
        sets.map((x, i) => h('option', { value: String(i), text: x.name, selected: x === p.stepSet })))),
    p.stepSet ? h('span', { class: 'muted small pl-setlabel', text: setLabel(p), title: setLabel(p) }) : null,
    h('button', { class: 'btn xs', html: ICONS.edit, title: t('sset.edit'), 'aria-label': t('sset.edit'), onclick: () => openSetsDialog(al) })));
  return row;
}

/** Label of the set station the plane is at ('' between them). */
function setLabel(p) {
  const it = setItem(p);
  return it ? `${formatStation(it.st)}${it.label ? ` · ${it.label}` : ''}` : '';
}
/** The set station the plane is at, if any. */
function setItem(p) { return p.stepSet?.items.find((x) => Math.abs(x.s - p.station.s) < 1e-3); }

/** Steps a station plane by the interval, or to the next / previous station of its set (dir 0: the nearest). */
export function stepStation(p, dir) {
  const set = p.stepSet;
  if (!set) return setStationPlane(p, p.station.al, p.station.s + dir * planeStep());
  if (!set.items.length) return;
  const it = dir ? stepInSet(set, p.station.s, dir)
    : set.items.reduce((a, b) => (Math.abs(b.s - p.station.s) < Math.abs(a.s - p.station.s) ? b : a));
  if (!it) return toast(t(dir > 0 ? 'sset.last' : 'sset.first'));
  setStationPlane(p, p.station.al, it.s);
  renderPlanes();
}
$('#sset-dialog').addEventListener('close', () => { renderPlanes(); secViewer?.planesChanged?.(); });

