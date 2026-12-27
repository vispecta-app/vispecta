// Opening files (#119): IFC, projects, BCF, IDS, LandXML, meshes, point clouds, TIFF and CAD;
// samples, drag and drop, unit and coordinate checks, and what follows a change of models.
import * as THREE from 'three';
import { loadIfcFile } from '../ifc.js';
import { t } from '../i18n.js';
import { CAD_FILE, drawings, drawingsAfterModels, openCadFiles } from './cad.js';
import { renderTrackParams, trackParamsShown } from './track.js';
import { heightAt, pointAt, sAtStation } from '../alignment.js';
import { $, setCheck, state, toast, viewer, withLoading } from './core.js';
import { dropStaleChecks, openIdsDialog } from './checks.js';
import { trackerAlignmentsChanged } from './station.js';
import { lineTool, makePath } from './lines.js';
import { allAlignments } from './sections.js';
import { renderModels } from './browser.js';
import { crsChanged } from './crs.js';
import { alignmentsFromLandXml, openIfcFiles, openMeshFiles, terrainFromGeoTiff, terrainFromLandXml } from './terrain.js';
import { plyHasFaces } from '../mesh.js';
import { CLOUD_FILE, fileHandles, fileId, openCloudFiles } from './clouds.js';
import { applyWorkArea } from './workarea.js';
import { searchIndex } from './tree.js';
import { alignmentLayer, history, issues, projects, renderAll, renderProjectBar, renderRecentProjects, updateStoreyMenu, views } from '../main.js';

// ======================================================================== files

export async function openFiles(files) {
  const all = [...files];
  const list = all.filter((f) => /\.(ifc|ifczip|ifcxml)$/i.test(f.name));
  const workspaces = all.filter((f) => /\.json$/i.test(f.name));
  const bcfs = all.filter((f) => /\.(bcf|bcfzip)$/i.test(f.name));
  // .xml: an IDS file while the IDS dialog is open, else LandXML (surface -> terrain #45, alignments #174)
  const xmls = all.filter((f) => /\.xml$/i.test(f.name) && !$('#ids-dialog').open);
  const landxmls = [];
  for (const f of xmls) { try { if (/<LandXML\b/i.test(await f.slice(0, 4096).text())) landxmls.push(f); } catch { /* not readable */ } }
  const idss = all.filter((f) => /\.ids$/i.test(f.name) || (/\.xml$/i.test(f.name) && $('#ids-dialog').open));
  // meshes (#330): OBJ, and PLY with faces (a PLY without faces is a point cloud), with their MTL files and textures
  const meshes = [];
  for (const f of all) if (/\.obj$/i.test(f.name) || (/\.ply$/i.test(f.name) && plyHasFaces(new Uint8Array(await f.slice(0, 65536).arrayBuffer())))) meshes.push(f);
  const meshParts = meshes.length ? all.filter((f) => /\.(mtl|png|jpe?g|webp|bmp)$/i.test(f.name)) : [];
  const clouds = all.filter((f) => CLOUD_FILE.test(f.name) && !meshes.includes(f)); // point clouds (#27)
  const tiffs = all.filter((f) => /\.tiff?$/i.test(f.name)); // height models (DHM GeoTIFF, #92) or orthophotos
  // world files (.tfw …) go with the TIFF of the same name: the georeference of an orthophoto without GeoTIFF tags
  const worlds = all.filter((f) => /\.(tfw|tifw|tiffw|wld)$/i.test(f.name));
  for (const w of worlds) {
    const base = w.name.replace(/\.[^.]+$/, '').toLowerCase();
    const tif = tiffs.find((f) => f.name.replace(/\.[^.]+$/, '').toLowerCase() === base);
    if (tif) tif.__world = await w.text();
  }
  const cads = all.filter((f) => CAD_FILE.test(f.name)); // DWG / DXF drawings (#135) and PDF drawings
  const rest = all.filter((f) => ![list, workspaces, bcfs, idss, clouds, landxmls, tiffs, worlds, cads, meshes, meshParts].some((g) => g.includes(f)));
  if (rest.length) toast(t('msg.unknownFiles', { names: rest.map((f) => f.name).join(', ') }));
  if (!list.length && !workspaces.length && !bcfs.length && !idss.length && !clouds.length && !landxmls.length && !tiffs.length && !cads.length && !meshes.length) return;
  if (list.length) await openIfcFiles(list);
  if (clouds.length) await openCloudFiles(clouds, { ask: true });
  if (meshes.length) await openMeshFiles(meshes, meshParts);
  if (cads.length) await openCadFiles(cads);
  for (const f of landxmls) {
    // alignments (#174) and/or a surface (terrain, #45): a file with both gives both
    const text = await f.text();
    const hasAlignments = /<Alignments\b/i.test(text), hasSurface = /<Surface\b/i.test(text);
    if (hasAlignments) await alignmentsFromLandXml(f, text);
    if (hasSurface || !hasAlignments) await terrainFromLandXml(f);
  }
  if (tiffs.length) {
    const { isOrthophoto } = await import('../raster.js');
    const orthos = [];
    for (const f of tiffs) { if (await isOrthophoto(f)) orthos.push(f); else await terrainFromGeoTiff(f); }
    if (orthos.length) await openCadFiles(orthos, { offerGroup: true });
  }
  for (const w of workspaces) await views.openWorkspace(w);
  for (const b of bcfs) {
    await issues.importFile(b);
    $('.tab[data-tab="issues"]').click();
  }
  if (idss.length) {
    // put the IDS file into the IDS dialog and open it
    const dt = new DataTransfer();
    dt.items.add(idss[0]);
    if (!$('#ids-dialog').open) openIdsDialog();
    if ($('#ids-dialog').open) $('#ids-file').files = dt.files;
  }
}

// "Try it with sample models": the site serves the sample files itself (public/samples) and they are
// opened like local files.
// - scene: buildingSMART's IFC 4.3 sample scene (CC BY 4.0) with Vispecta's alignments Track and
//   Road, grouped into infrastructure and building
// - cbbt: the Chesapeake Bay Bridge-Tunnel test model from buildingSMART's community samples (MIT,
//   synthetic, geometry from OpenStreetMap) – 26 MB, two alignments of 31 km (#41)
// - rail: Vispecta's fictitious double-track railway after Banedanmark norms, one IFC file per
//   discipline and a survey point cloud (LAZ in UTM coordinates), opened at the bridge; 19 is KIT's office
//   building (IAI / KIT, unrestricted use, see the sample's README)
const SAMPLES = {
  scene: {
    dir: 'samples/simple-scene/',
    files: ['Infra-Bridge', 'Infra-Electrical', 'Infra-Landscaping', 'Infra-Plumbing', 'Infra-Rail', 'Infra-Alignment', 'Infra-Road', 'Building-Architecture', 'Building-Hvac', 'Building-Landscaping', 'Building-Structural'],
    groups: [['samples.infra', /^Infra-/], ['samples.building', /^Building-/]],
  },
  cbbt: {
    dir: 'samples/chesapeake/',
    files: ['chesapeake_bay_bridge_tunnel_4x3'],
    // the corridor is 31 km long: start at Island #1 (station 6+083 on the northbound alignment)
    focus: { station: 6083, back: 120, side: 90, up: 70 },
  },
  rail: {
    dir: 'samples/double-track-railway/',
    files: ['01-Alignment', '02-Track', '03-Earthworks', '04-Drainage', '05-Bridge', '06-Overhead-line', '07-Cables', '08-Terrain', '09-Landscape',
      '11-Power-line', '12-Road-bridge', '13-Geotechnics', '14-Utilities', '15-Breaklines', '16-Buildings', '17-Construction-site', '18-Signalling',
      '19-Office-building'],
    clouds: ['10-Survey.laz'],
    groups: [['samples.grpTrack', /^(0[1267]|18)-/], ['samples.grpCivil', /^(0[345]|1[245])-/], ['samples.grpLand', /^(0[89]|1[136]|19)-/], ['samples.grpSite', /^17-/]],
    // the bridge at 12+195–12+215, from the north-west, a little above the line
    focus: { station: 12205, back: 28, side: 30, up: 9 },
  },
};
export async function openSamples(key = 'scene') {
  const set = SAMPLES[key] || SAMPLES.scene;
  let files, clouds;
  try {
    [files, clouds] = await withLoading(async (progress) => {
      let done = 0;
      const names = [...set.files.map((n) => `${n}.ifc`), ...(set.clouds || [])];
      progress(t('samples.loading'), 0);
      const all = await Promise.all(names.map(async (name) => {
        const res = await fetch(`${set.dir}${name}`);
        if (!res.ok) throw new Error(`${name}: ${res.status}`);
        const file = new File([await res.blob()], name, { type: /\.ifc$/i.test(name) ? 'application/x-step' : 'application/octet-stream' });
        progress(t('samples.loading'), ++done / names.length);
        return file;
      }));
      return [all.slice(0, set.files.length), all.slice(set.files.length)];
    });
  } catch (err) { toast(t('samples.failed', { error: err.message || err })); return; }
  const before = new Set(viewer.models);
  await openIfcFiles(files);
  if (clouds.length) await openCloudFiles(clouds);
  const added = viewer.models.filter((m) => !before.has(m));
  for (const [name, re] of set.groups || []) {
    const models = added.filter((m) => re.test(m.name));
    if (!models.length) continue;
    const g = { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: t(name), visible: true, open: true };
    state.modelGroups.push(g);
    for (const m of models) { m.groupId = g.id; m.setGroupHidden(false); }
  }
  afterModelsChanged();
  const al = set.focus && added.flatMap((m) => m.alignments || [])[0];
  if (al) {
    // look at a point of the alignment from behind, to the side and above
    const { station, back, side, up } = set.focus;
    const s = sAtStation(al, station);
    const p = pointAt(al, s);
    const z = heightAt(al, s) ?? 0;
    const at = viewer.fromIfc(p.x, p.y, z);
    const eye = viewer.fromIfc(p.x - p.dx * back - p.dy * side, p.y - p.dy * back + p.dx * side, z + up);
    viewer.flyTo(eye, at); // replaces the zoom to everything that loading started
  }
  projects.touch?.();
}

// ------------------------------------------------------------- length units
// Some exporters write a length unit that does not match the coordinates (e.g. "millimetre" while
// the coordinates are metres). Such a model is shown 1000× too small and far from the others, and the
// view breaks down when zooming. checkUnits() detects the obvious cases and corrects them.
const UNIT_SCALES = [1, 0.001, 0.01, 0.3048];
export const unitLabel = (sc) => ({ 1: 'm', 0.001: 'mm', 0.01: 'cm', 0.3048: 'ft' })[+sc.toPrecision(6)] || `${+sc.toPrecision(4)} m`;

/** The model's local origin in metres (as it would be with the unit correction f). */
function modelOrigin(m, f = m.unitFix) {
  return new THREE.Vector3().setFromMatrixPosition(m.rawCoordMatrix.clone().invert()).multiplyScalar(f);
}
/** Corrections that turn the declared unit into one of the usual ones. */
function unitCandidates(m) {
  const s = m.declaredLengthScale ?? 1;
  return UNIT_SCALES.filter((r) => Math.abs(r - s) / r > 1e-6).map((r) => r / s);
}

// ------------------------------------------------------------- coordinates far apart (#28)
// Models of one project overlap or touch, even long track models. After loading, the models are
// grouped by the gap between their boxes (not their centres); a group more than `coordWarnM` from
// the main group probably uses another coordinate system or project base point.
let coordWarnM = 1000;
try { const v = +localStorage.getItem('onlineifc.coordWarnM'); if (v > 0) coordWarnM = v; } catch { /* ignore */ }
{
  const inp = $('#coord-warn-m');
  inp.value = String(coordWarnM);
  inp.addEventListener('change', () => {
    const v = +inp.value;
    if (!(v > 0)) { inp.value = String(coordWarnM); return; }
    coordWarnM = v;
    try { localStorage.setItem('onlineifc.coordWarnM', String(v)); } catch { /* ignore */ }
    checkCoordinates();
  });
}

function boxGap(a, b) {
  const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x);
  const dy = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y);
  const dz = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z);
  return Math.hypot(dx, dy, dz);
}

/** Why a model may lie apart from the others (an i18n key), from its georeferencing and the offset. */
function farCause(m, others) {
  const mine = !!m.georef?.map, theirs = others.some((o) => o.georef?.map);
  if (mine && !theirs) return 'coord.causeMapThis';
  if (!mine && theirs) return 'coord.causeMapOthers';
  if (mine && others.every((o) => o.georef?.map)) {
    // all georeferenced: in different map coordinate systems (CRS), or far apart in the same one
    const crs = (x) => x.georef.map.crs || '';
    const theirsCrs = [...new Set(others.map(crs).filter(Boolean))];
    if (crs(m) && theirsCrs.length && !theirsCrs.includes(crs(m))) return { key: 'coord.causeCrs', vars: { mine: crs(m), theirs: theirsCrs.join(', ') } };
    return 'coord.causeMapApart';
  }
  // the offset between the models is about the eastings/northings of a map conversion: one model is
  // in map coordinates, the other in local coordinates
  const c = (x) => viewer.toIfc(x.getBox().getCenter(new THREE.Vector3())); // IFC coordinates, as placed
  const a = c(m), d = Math.hypot(...['x', 'y'].map((k) => a[k] - (others.reduce((s, o) => s + c(o)[k], 0) / others.length)));
  for (const g of [m, ...others].map((x) => x.georef?.map).filter(Boolean)) {
    const en = Math.hypot(g.eastings * g.mapScale, g.northings * g.mapScale);
    if (en > 0 && Math.abs(d - en) < en * 0.02) return 'coord.causeMapLocal';
  }
  return 'coord.causeBase';
}

/**
 * The box of a model in the coordinates it claims: map coordinates (easting, northing, height)
 * when it has an IfcMapConversion, else its IFC coordinates. Two georeferenced models with local
 * IFC coordinates around 0,0 can lie far apart on the map; a model without a map conversion next
 * to one with it shows as far apart when it is placed in local coordinates. null: no geometry.
 */
function claimedBox(m) {
  const b = m.getBox();
  if (b.isEmpty()) return null;
  const out = new THREE.Box3();
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
    const q = viewer.toIfc(new THREE.Vector3(x, y, z));
    const mp = m.georef?.map ? m.toMap(q) : null;
    out.expandByPoint(mp ? new THREE.Vector3(mp.e, mp.n, mp.h) : new THREE.Vector3(q.x, q.y, q.z));
  }
  return out;
}

export const causeText = (c) => (typeof c === 'string' ? t(c) : t(c.key, c.vars));

export function checkCoordinates({ announce = true } = {}) {
  const boxes = new Map();
  for (const m of viewer.models) { const b = m.visible ? claimedBox(m) : null; if (b) boxes.set(m, b); }
  const ms = [...boxes.keys()];
  for (const m of viewer.models) if (!boxes.has(m)) m.coordWarning = null;
  // groups: models whose boxes are within coordWarnM of each other (single linkage)
  const groups = [];
  for (const m of ms) {
    const near = groups.filter((g) => g.some((o) => boxGap(boxes.get(m), boxes.get(o)) <= coordWarnM));
    const merged = [m, ...near.flat()];
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  const prev = new Map(viewer.models.map((m) => [m, m.coordWarning]));
  for (const m of ms) m.coordWarning = null;
  if (groups.length > 1) {
    // the main group: the most models, then the largest extent
    const size = (g) => g.reduce((b, m) => b.union(boxes.get(m)), new THREE.Box3()).getSize(new THREE.Vector3()).length();
    groups.sort((a, b) => b.length - a.length || size(b) - size(a));
    const main = groups[0];
    for (const g of groups.slice(1)) {
      for (const m of g) {
        const d = Math.min(...main.map((o) => boxGap(boxes.get(m), boxes.get(o))));
        m.coordWarning = { km: d / 1000, cause: farCause(m, main), dismissed: prev.get(m)?.dismissed || false };
      }
    }
  }
  if (announce) {
    const fresh = ms.filter((m) => m.coordWarning && !prev.get(m));
    for (const m of fresh.slice(0, 3)) toast(`${t('coord.far', { name: m.alias || m.name, km: m.coordWarning.km.toFixed(1) })} ${causeText(m.coordWarning.cause)}`);
  }
  renderModels();
}

export function checkUnits(model) {
  const others = viewer.models.filter((m) => m !== model);
  const near = (a, fa, b, fb) => modelOrigin(a, fa).distanceTo(modelOrigin(b, fb));
  const toMetre = (m, f) => Math.abs((m.declaredLengthScale ?? 1) * f - 1) < 1e-6;
  let fix = null;
  // 1) on its own: a model of a few metres whose origin lies at projected coordinates (≥ 100 km)
  //    once corrected, or a model of thousands of kilometres
  if (model.unitFix === 1) {
    const size = model.getBox().getSize(new THREE.Vector3()).length();
    for (const f of unitCandidates(model)) {
      const o = modelOrigin(model, f);
      const horiz = Math.max(Math.abs(o.x), Math.abs(o.z));
      if (f > 1 && size < 50 && size * f < 50000 && horiz >= 1e5 && horiz < 2e7) { fix = { model, f }; break; }
      if (f < 1 && size > 1e6 && size * f < 1e5) { fix = { model, f }; break; }
    }
  }
  // 2) compared with the models already loaded: one is very far away, and a unit correction (of
  //    this model or of the other one) brings them together. Corrections to metres are preferred.
  if (!fix && others.length) {
    const d0 = Math.min(...others.map((o) => near(model, model.unitFix, o, o.unitFix)));
    if (d0 > 20000) {
      let best = { score: Infinity };
      // both origins must be at projected coordinates (≥ 100 km from 0,0): scaling moves everything
      // towards 0,0, so a model at a local origin would otherwise "attract" any other model
      const far = (m, f) => { const o = modelOrigin(m, f); return Math.hypot(o.x, o.z) >= 1e5; };
      const consider = (d, m, f) => {
        if (!far(m, f) || !others.concat(model).filter((x) => x !== m).some((x) => far(x, x.unitFix))) return;
        const score = d * (toMetre(m, f) ? 1 : 10); if (d < 5000 && d < d0 / 50 && score < best.score) best = { score, model: m, f };
      };
      for (const o of others) {
        for (const f of unitCandidates(model)) consider(near(model, f, o, o.unitFix), model, f);
        for (const g of unitCandidates(o)) consider(near(model, model.unitFix, o, g), o, g);
      }
      if (best.model) fix = best;
    }
  }
  if (!fix) return;
  viewer.setUnitFix(fix.model, fix.f);
  const declared = fix.model.declaredLengthScale ?? 1;
  toast(t('units.fixed', { name: fix.model.name, declared: unitLabel(declared), shown: unitLabel(declared * fix.f) }));
}

/** Loads IFC bytes (e.g. produced by Python) into the viewer, optionally replacing a model. */
export async function loadBytes(name, data, { replace = null } = {}) {
  const blob = data instanceof Blob ? data : new Blob([data]);
  let key = null;
  if (projects.enabled) { try { key = await projects.keyOf(blob); } catch { key = null; } }
  const model = await withLoading((progress) => loadIfcFile({ name, data: blob }, { onProgress: progress, geometryCache: key ? projects.geometryCacheFor(key) : null }));
  if (key) { if (replace) projects.modelReplaced(replace, model, blob, key); else projects.modelAdded(model, blob, key); }
  if (replace) {
    viewer.replaceModel(replace, model);
    // Express IDs survive the round trip through IfcOpenShell, so the selection can be kept
    const prev = state.selection.get(replace);
    state.selection.delete(replace);
    if (prev) {
      const kept = [...prev].filter((id) => model.elementIds.has(id) || model.parent.has(id));
      if (kept.length) state.selection.set(model, new Set(kept));
    }
    if (state.active?.model === replace) state.active = { model, id: state.active.id };
    searchIndex.delete(replace);
    if (model.move) crsChanged({ quiet: true }); // placed again with its move (#326)
  } else {
    viewer.addModel(model);
  }
  if (state.spacesVisible) model.show(model.spaceIds);
  afterModelsChanged();
  return model;
}

export function updateAlignments() {
  const all = allAlignments().filter((a) => !a.hidden); // a drawn line can be hidden (#74)
  // the line being drawn
  if (lineTool.active && lineTool.pts.length >= 2) all.push(makePath('…', lineTool.pts));
  alignmentLayer.set(all);
  setCheck($('#alignments-check'), alignmentLayer.visible);
  setCheck($('#trackparams-check'), trackParamsShown());
  renderTrackParams(); // the track parameters follow the alignments (#137)
  trackerAlignmentsChanged();
}

export function afterModelsChanged() {
  updateAlignments();
  // undo (#67): a model was opened or removed – the history starts from the state as it is now
  setTimeout(() => history.commit(), 0);
  dropStaleChecks();
  drawingsAfterModels();
  $('#welcome').hidden = viewer.models.length + viewer.clouds.length + drawings.length > 0;
  if (!viewer.models.length && !viewer.clouds.length) renderRecentProjects();
  renderProjectBar();
  if (state.storey && !viewer.models.includes(state.storey.model)) state.storey = null;
  updateStoreyMenu();
  applyWorkArea(); // the work area is stored in IFC coordinates: the origin may have changed
  renderAll();
}

for (const input of [$('#file-input'), $('#file-input-2')]) {
  input.addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
}

// Drag and drop: files can be dropped anywhere in the window at any time.
// Capture phase, so editors (Python, CodeMirror) and dialogs do not swallow dropped files.
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
let dragDepth = 0;
const endDrag = () => { dragDepth = 0; document.body.classList.remove('dragging'); };
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('dragging');
}, true);
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0 || !e.relatedTarget) endDrag();
}, true);
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
}, true);
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  endDrag();
  // file handles (Chromium): a large point cloud in a project is then opened from where it is (#52)
  for (const it of e.dataTransfer.items || []) {
    if (it.kind !== 'file' || !it.getAsFileSystemHandle) continue;
    const f = it.getAsFile();
    if (f && CLOUD_FILE.test(f.name)) fileHandles.set(fileId(f), it.getAsFileSystemHandle().catch(() => null));
  }
  if (e.dataTransfer.files.length) openFiles(e.dataTransfer.files);
}, true);
window.addEventListener('blur', endDrag);


