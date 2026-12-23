// Work areas (#324): named crop boxes made from the section box. The active one crops the whole 3D
// view (also models, clouds, terrain and drawings opened later), draws no cut faces, and is saved in
// the project and the workspace file. Stored in IFC coordinates, so they stay put when the first
// model (the viewer's origin) changes.
import * as THREE from 'three';
import { t } from '../i18n.js';
import { $, h, toast, viewer } from './core.js';
import { boxAxes } from '../viewer.js';
import { projects } from '../main.js';

/** {name, c: centre [x, y, z] (IFC), h: half size along the box's own x, up and z, a: plan angle (radians, IFC)} */
export const workAreas = [];
let active = null;

const toFrame = (w) => {
  const center = viewer.fromIfc(...w.c);
  const ax = viewer.fromIfc(w.c[0] + Math.cos(w.a), w.c[1] + Math.sin(w.a), w.c[2]).sub(center);
  return { center, half: new THREE.Vector3(...w.h), angle: Math.atan2(-ax.z, ax.x) };
};
const fromFrame = (f) => {
  const c = viewer.toIfc(f.center), x = viewer.toIfc(f.center.clone().add(boxAxes(f.angle)[0]));
  return { c: c.toArray(), h: f.half.toArray(), a: Math.atan2(x.y - c.y, x.x - c.x) };
};

/** Crops the view to the active area again (after the first model, and so the origin, changed). */
export function applyWorkArea() { viewer.setWorkArea(active ? toFrame(active) : null); renderAreaChip(); }

function setActive(w) {
  active = w;
  applyWorkArea();
  projects.touch?.();
}

/** A new work area from the section box; the box goes, the area crops instead. */
export function createWorkArea() {
  const f = viewer.sectionBoxFrame();
  if (!f) return toast(t('area.noBox'));
  const name = prompt(t('area.namePrompt'), t('area.default', { n: workAreas.length + 1 }));
  if (!name?.trim()) return;
  const w = { name: name.trim(), ...fromFrame(f) };
  workAreas.push(w);
  for (const p of viewer.planes.filter((x) => x.boxPart)) viewer.removePlane(p);
  setActive(w);
  toast(t('area.created', { name: w.name }));
}

/** As saved in projects, workspace files and undo steps (undefined: none). */
export function workAreasJSON() {
  return workAreas.length ? { list: workAreas.map((w) => ({ name: w.name, c: [...w.c], h: [...w.h], a: w.a })), active: workAreas.indexOf(active) } : undefined;
}

/** Restores work areas from workAreasJSON() – also from a workspace file of someone else: checked first. */
export function setWorkAreas(x) {
  const num3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const list = (Array.isArray(x?.list) ? x.list : [])
    .filter((w) => w && typeof w.name === 'string' && num3(w.c) && num3(w.h) && w.h.every((v) => v > 0) && Number.isFinite(w.a))
    .map((w) => ({ name: w.name.slice(0, 200), c: [...w.c], h: [...w.h], a: w.a }));
  workAreas.length = 0;
  workAreas.push(...list);
  active = workAreas[x?.active] || null;
  applyWorkArea();
}

// status bar: switch areas, or none; rename and delete the active one
const chip = $('#area-chip');
export function renderAreaChip() {
  chip.hidden = !workAreas.length;
  chip.replaceChildren(
    h('option', { value: '', text: t('area.off') }),
    ...workAreas.map((w, i) => h('option', { value: String(i), text: t('area.named', { name: w.name }) })),
    active ? h('optgroup', { label: active.name },
      h('option', { value: 'rename', text: t('area.rename') }),
      h('option', { value: 'delete', text: t('area.delete') })) : null,
  );
  chip.value = active ? String(workAreas.indexOf(active)) : '';
}
chip.addEventListener('change', () => {
  const v = chip.value;
  if (v === 'rename') {
    const n = prompt(t('area.namePrompt'), active.name);
    if (n?.trim()) { active.name = n.trim(); projects.touch?.(); viewer.dispatchEvent(new Event('planeschanged')); } // (an undo step)
    renderAreaChip();
  } else if (v === 'delete') {
    workAreas.splice(workAreas.indexOf(active), 1);
    setActive(null);
  } else setActive(v === '' ? null : workAreas[+v] || null);
});
