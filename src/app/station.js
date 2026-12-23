// Station panel: one place to go to a station on an alignment. A marker across the alignment that is
// dragged along it in the 3D view (or set by typing a station), with the station and the alignment's
// X, Y, Z – and E, N, H with a map conversion – at that point; a cross section there; and driving
// along the alignment from the marker at eye height.
import * as THREE from 'three';
import { t } from '../i18n.js';
import { pointAt, heightAt, project, formatStation, parseStation, stationAt, sAtStation } from '../alignment.js';
import { OVERLAY_ORDER } from '../cutlines.js';
import { $, ICONS, h, markInvalid, toast, viewer } from './core.js';
import { addStationPlane, allAlignments, alnLabel } from './sections.js';
import { planeStep } from './profile.js';
import { setOrtho, walk } from '../main.js';

// cab: the camera is at the driver's eye (driving, or paused by the button); taking the view leaves the cab
export const tracker = { al: null, s: 0, drag: false, dir: 1, playing: false, cab: false, last: 0, raf: 0, shown: 0 };
const COLOR = 0x1c6dd0;
const group = new THREE.Group();
viewer.scene.add(group);
const label = h('div', { class: 'm-label tracker-label', hidden: true }); // shown by update() while the panel is open
const layer = h('div', { class: 'measure-layer' }, label);
$('#viewport').append(layer);
let ends = null; // the marker in world coordinates: [A, B] across, [P, U] the post

const fmt = (v) => v.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/** The marker's point: {x, y, z (null without a profile), dx, dy} in IFC coordinates. */
function here() {
  const q = pointAt(tracker.al, tracker.s);
  return { ...q, z: heightAt(tracker.al, tracker.s) };
}

export function openTracker({ focus = true } = {}) {
  const list = allAlignments().filter((a) => !a.hidden);
  if (!viewer.models.length) return toast(t('msg.loadFirst'));
  if (!list.length) return toast(t('aln.none'));
  if (!list.includes(tracker.al)) {
    // start at the alignment point nearest to the centre of the view
    const c = viewer.toIfc(viewer.controls.target);
    let best = null;
    for (const al of list) { const r = project(al, c); if (!best || r.dist < best.r.dist) best = { al, r }; }
    tracker.al = best.al; tracker.s = best.r.s;
  }
  $('#station-path').replaceChildren(...list.map((a, i) => h('option', { value: String(i), text: alnLabel(a), selected: a === tracker.al })));
  $('#station-panel').hidden = false;
  update();
  if (focus) $('#station-input').select();
}

export function closeTracker() {
  setDrivePlaying(false);
  tracker.al = null; tracker.cab = false;
  $('#station-panel').hidden = true;
  update();
}

/** Keeps the tracker on an alignment that is still shown; closes it when its alignment is gone. */
export function trackerAlignmentsChanged() {
  if (tracker.al && !allAlignments().filter((a) => !a.hidden).includes(tracker.al)) closeTracker();
  else if (tracker.al) openTracker({ focus: false }); // the list of alignments and the marker's look
}

/** Moves the marker to distance s along the alignment (clamped to its ends). */
export function setTrackerS(s) {
  if (!tracker.al) return;
  tracker.s = Math.min(Math.max(s, 0), tracker.al.length);
  update();
}

function update() {
  for (const o of [...group.children]) { group.remove(o); o.geometry.dispose(); o.material.dispose(); }
  viewer.invalidate();
  ends = null;
  label.hidden = !tracker.al || tracker.cab; // in the cab the marker would sit under the eye
  if (!tracker.al) return;
  const q = here();
  const st = formatStation(stationAt(tracker.al, tracker.s));
  const now = performance.now();
  if (now - tracker.shown > 120 || !tracker.playing) { // while driving the panel needs no redraw every frame
    tracker.shown = now;
    $('#station-input').value = st;
    $('#station-input').removeAttribute('aria-invalid');
    readout(q);
    tracker.onMove?.(); // the profile window's cursor (#291)
  }
  label.textContent = st;
  if (tracker.cab) return;
  // a line across the alignment, and a short post up from it so it reads in a plan view as well
  let z = q.z;
  if (z === null) { const box = viewer.sceneBox(); z = box.isEmpty() ? 0 : viewer.toIfc(box.getCenter(new THREE.Vector3())).z; }
  const half = Math.min(Math.max(viewer.sceneRadius * 0.03, 3), 15);
  const nx = -q.dy, ny = q.dx;
  const A = viewer.fromIfc(q.x + nx * half, q.y + ny * half, z), B = viewer.fromIfc(q.x - nx * half, q.y - ny * half, z);
  const P = viewer.fromIfc(q.x, q.y, z), U = viewer.fromIfc(q.x, q.y, z + half * 0.6);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([A, B, P, U]), new THREE.LineBasicMaterial({ color: COLOR, depthTest: false }));
  const dot = new THREE.Points(new THREE.BufferGeometry().setFromPoints([P]), new THREE.PointsMaterial({ color: COLOR, size: 9, sizeAttenuation: false, depthTest: false }));
  for (const o of [lines, dot]) { o.renderOrder = OVERLAY_ORDER + 30; o.frustumCulled = false; group.add(o); }
  ends = [A, B, U, P];
}

function readout(q) {
  // the readout: IFC coordinates, and map coordinates with a map conversion (as the track report)
  const ref = viewer.referenceModel;
  const rows = [['X', q.x], ['Y', q.y], ['Z', q.z]];
  if (ref?.georef?.map) {
    const m = new THREE.Vector3(q.x, q.y, q.z ?? 0).applyMatrix4(viewer.ifcToMapOf(ref));
    rows.push(['E', m.x], ['N', m.y], ['H', q.z === null ? null : m.z]);
  }
  const keys = { X: 'measure.x', Y: 'measure.y', Z: 'measure.z', E: 'measure.e', N: 'measure.n', H: 'measure.h' };
  $('#station-xyz').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', { text: t(keys[k]) }), h('dd', { text: v === null ? t('stt.noZ') : fmt(v) })]));
}

viewer.renderHooks.push(() => {
  if (!ends) return;
  const s = viewer.toScreen(ends[2]);
  label.style.display = s ? '' : 'none';
  if (s) label.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -120%)`;
});

// ------------------------------------------------------------------ dragging in the 3D view
const local = (e) => { const r = viewer.renderer.domElement.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
function segDist(p, a, b) {
  const ex = b.x - a.x, ey = b.y - a.y, L2 = ex * ex + ey * ey || 1e-9;
  const u = Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.y - a.y) * ey) / L2));
  return { d: Math.hypot(p.x - a.x - ex * u, p.y - a.y - ey * u), u };
}
/** True when the pointer is on the marker (its cross line or post, within a few pixels). */
function onMarker(e) {
  if (!ends) return false;
  const p = local(e), [A, B, U, P] = ends.map((x) => viewer.toScreen(x));
  return !!(A && B && P && U) && (segDist(p, A, B).d < 8 || segDist(p, P, U).d < 8 || Math.hypot(p.x - P.x, p.y - P.y) < 12);
}
/** Distance along the alignment of the point that lies under the pointer on the screen. */
function sUnder(e) {
  const al = tracker.al, p = local(e);
  let best = null;
  let prev = null;
  for (let k = 0; k < al.poly.length; k++) {
    const z = heightAt(al, al.cum[k]) ?? viewer.toIfc(ends[0]).z;
    const sc = viewer.toScreen(viewer.fromIfc(al.poly[k][0], al.poly[k][1], z));
    if (sc && prev) {
      const r = segDist(p, prev, sc);
      if (!best || r.d < best.d) best = { d: r.d, s: al.cum[k - 1] + r.u * (al.cum[k] - al.cum[k - 1]) };
    }
    prev = sc;
  }
  return best?.s ?? tracker.s;
}
const el = viewer.renderer.domElement;
viewer.container.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target !== el || !onMarker(e)) return;
  e.stopPropagation(); e.preventDefault(); // the view does not orbit, measuring does not pick
  tracker.drag = true;
  el.style.cursor = 'grabbing';
}, { capture: true });
window.addEventListener('pointermove', (e) => {
  if (tracker.drag) setTrackerS(sUnder(e));
  else if (ends && e.target === el) el.style.cursor = onMarker(e) ? 'grab' : '';
});
window.addEventListener('pointerup', () => {
  if (!tracker.drag) return;
  tracker.drag = false;
  el.style.cursor = '';
});

// ------------------------------------------------------------------ the panel
/** Moves the marker to s and brings the view there: in the cab the driver's eye, otherwise the view
 *  is shifted (same angle and distance) so it looks at the marker. */
function goTo(s) {
  setTrackerS(s);
  if (tracker.cab) return drivePose();
  const q = here();
  const P = viewer.fromIfc(q.x, q.y, q.z ?? viewer.toIfc(viewer.controls.target).z);
  const d = P.clone().sub(viewer.controls.target);
  viewer.camera.position.add(d);
  viewer.controls.target.add(d);
  viewer.controls.update?.();
  viewer.invalidate();
}
$('#station-path').addEventListener('change', (e) => {
  const al = allAlignments().filter((a) => !a.hidden)[+e.target.value];
  if (!al) return;
  const near = ends ? viewer.toIfc(ends[0]) : viewer.toIfc(tracker.cab ? viewer.camera.position : viewer.controls.target);
  tracker.al = al;
  goTo(project(al, near).s);
});
$('#station-input').addEventListener('change', (e) => {
  const v = parseStation(e.target.value);
  if (v === null) { markInvalid(e.target); return toast(t('st.bad', { v: e.target.value })); } // the text stays, marked, to be corrected (#223)
  if (!tracker.al) return;
  goTo(sAtStation(tracker.al, v, tracker.s));
});
$('#station-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); goTo(tracker.s + (e.key === 'ArrowUp' ? 1 : -1) * planeStep()); }
});
$('#drive-eye').addEventListener('change', () => { if (tracker.cab) drivePose(); });

/** A cross section at the marker's station. */
export function sectionAtTracker() {
  if (tracker.al) addStationPlane(tracker.al, tracker.s);
}

// ------------------------------------------------------------------ drive along
/** Puts the camera at the driver's eye at the marker, looking ahead along the alignment. */
export function drivePose() {
  const al = tracker.al;
  if (!al) return;
  const eye = +$('#drive-eye').value || 0;
  const zAt = (s) => {
    const z = heightAt(al, s);
    if (z !== null) return z;
    const box = viewer.sceneBox();
    return box.isEmpty() ? 0 : viewer.toIfc(box.getCenter(new THREE.Vector3())).z;
  };
  const q = pointAt(al, tracker.s);
  const P = viewer.fromIfc(q.x, q.y, zAt(tracker.s) + eye);
  // look ahead along the path (follows the curves)
  const speed = (+$('#drive-speed').value || 60) / 3.6;
  const look = Math.max(20, speed * 2.5);
  const sa = Math.min(Math.max(tracker.s + tracker.dir * look, 0), al.length);
  let T;
  if (Math.abs(sa - tracker.s) > 1) { const qa = pointAt(al, sa); T = viewer.fromIfc(qa.x, qa.y, zAt(sa) + eye * 0.85); }
  else T = viewer.fromIfc(q.x + q.dx * tracker.dir * look, q.y + q.dy * tracker.dir * look, zAt(tracker.s) + eye * 0.85);
  viewer.camera.position.copy(P);
  viewer.controls.target.copy(T);
  viewer.camera.lookAt(T);
  viewer.controls.update?.();
  viewer.invalidate();
}

function driveTick(now) {
  if (!tracker.playing) return;
  const dt = Math.min(0.1, (now - tracker.last) / 1000);
  tracker.last = now;
  setTrackerS(tracker.s + tracker.dir * ((+$('#drive-speed').value || 60) / 3.6) * dt);
  drivePose();
  if (tracker.s <= 0 || tracker.s >= tracker.al.length) return setDrivePlaying(false);
  tracker.raf = requestAnimationFrame(driveTick);
}

export function setDrivePlaying(on) {
  if (on && !tracker.al) return;
  if (on) {
    if (walk.active) walk.toggle();
    if (viewer.isOrtho) setOrtho(false);
    // at the end: turn round
    if ((tracker.dir > 0 && tracker.s >= tracker.al.length - 0.01) || (tracker.dir < 0 && tracker.s <= 0.01)) tracker.dir = -tracker.dir;
    tracker.cab = true;
  }
  tracker.playing = on;
  $('#drive-play').innerHTML = on ? ICONS.pause : ICONS.play;
  $('#drive-dir').innerHTML = tracker.dir > 0 ? ICONS.arrowRight : ICONS.arrowLeft;
  cancelAnimationFrame(tracker.raf);
  if (on) { tracker.last = performance.now(); tracker.raf = requestAnimationFrame(driveTick); }
  else if (tracker.al) { setTrackerS(tracker.s); if (tracker.cab) drivePose(); }
}

export function flipDriveDir() {
  tracker.dir = -tracker.dir;
  $('#drive-dir').innerHTML = tracker.dir > 0 ? ICONS.arrowRight : ICONS.arrowLeft;
  if (tracker.cab) drivePose();
}

/** Taking the camera (drag, wheel) stops the drive and leaves the cab: the marker shows again. */
function leaveCab() {
  if (!tracker.cab) return;
  tracker.cab = false;
  if (tracker.playing) setDrivePlaying(false);
  else update();
}
viewer.container.addEventListener('pointerdown', (e) => { if (e.target === el) leaveCab(); }, { capture: true });
viewer.container.addEventListener('wheel', () => leaveCab(), { capture: true, passive: true });
