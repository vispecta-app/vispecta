// Terrain (#63, moved out of main.js): TIN from point clouds, LandXML and GeoTIFF (#45, #92),
// contour lines and cut and fill (#92).
import * as THREE from 'three';
import { loadIfcFile } from '../ifc.js';
import { t, fmtNum, decimalSign } from '../i18n.js';
import { BUILD } from '../version.js';
import { readAlignments, readAnnotationLines, formatStation, parseStation, stationAt, sAtStation } from '../alignment.js';
import { crsName, normalizeCrs, customDefs } from '../crs.js';
import { normalizeHeight } from '../heights.js';
import { contourLines, planLength } from '../contours.js';
import { SurfaceIndex, cutFill, massHaul } from '../volumes.js';
import { $, $$, download, h, markInvalid, state, toast, viewer, withLoading } from './core.js';
import { allAlignments, alnLabel, clipSegment, secViewer } from './sections.js';
import { modelTitle, renderModels } from './browser.js';
import { crsChanged, crsFromRules } from './crs.js';
import { modelMoves } from './move.js';
import { projects } from '../main.js';
import { afterModelsChanged, checkCoordinates, checkUnits } from './files.js';
import { hasScene } from './clouds.js';
import { readLandXmlAlignments, transformAlignments } from '../landxml-alignment.js';
import { writeIfcAlignments } from '../ifc-alignment-writer.js';
import { stationJumpText } from './lines.js';
import { csvField } from '../csv.js';
import { escXml as esc, today } from '../format.js';

// ------------------------------------------------------------- terrain (TIN), #45
// The colour a terrain opens in (#90); *Colour by height* on its card shows the heights instead.
const TERRAIN_GREEN = '#7fa36b';
/** A model that holds only IfcGeographicElement (a terrain from Vispecta or a CAD program). */
function isTerrainModel(m) {
  if (!m.elementIds.size) return false;
  for (const id of m.elementIds) {
    if (!/^IfcGeographicElement$/i.test(m.typeName(id) || '')) return false;
    // only terrain: trees and other geographic elements keep their own colours
    let pdt = null;
    try { pdt = m.api.GetLine(m.modelID, id, false)?.PredefinedType?.value ?? null; } catch { /* unknown */ }
    if (pdt && pdt !== 'TERRAIN') return false;
  }
  return true;
}
// A terrain is built in a worker (terrain-worker.js) and written as an IFC file with an
// IfcGeographicElement (TERRAIN) and an IfcTriangulatedFaceSet, which is then opened like any model:
// it is shown, cut in sections (an open surface: a terrain line, no cut face), drawn in PDF/SVG/DXF
// and profiles, saved in projects and downloaded with *Download IFC*. It is coloured by height.
let terrainCloud = null;
export function runTerrainWorker(msg, label) {
  return withLoading((progress) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('../terrain-worker.js', import.meta.url), { type: 'module' });
    progress(label, 0);
    w.onmessage = ({ data }) => {
      if (data.progress !== undefined) progress(label, data.progress);
      else if (data.error) { w.terminate(); reject(new Error(data.error)); }
      else if (data.done) { w.terminate(); resolve(data.done); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Terrain worker failed')); };
    w.postMessage(msg);
  }));
}

// ------------------------------------------------------------- contour lines (#92)
// A terrain can show contour lines: thin every interval, thicker every fifth (with its height in
// plan drawings). They are computed from the triangles in IFC heights, shown in 3D, drawn in plans
// (PDF/SVG/DXF layer CONTOURS) and kept in the project. mode: false | 'auto' | interval in m.
export const CONTOUR_INTERVALS = ['off', 'auto', 0.25, 0.5, 1, 2, 5];
const CONTOUR_COLOR = '#7a5a32';
export function terrainTriangles(m) {
  m.group.updateMatrixWorld(true);
  const mw = m.group.matrixWorld, v = new THREE.Vector3();
  let n = 0;
  for (const b of m.buckets) n += b.index.length;
  const out = new Float64Array(n * 3);
  let k = 0;
  for (const b of m.buckets) {
    const P = b.positions, I = b.index;
    for (let i = 0; i < I.length; i++) {
      const j = I[i] * 3;
      const q = viewer.toIfc(v.set(P[j], P[j + 1], P[j + 2]).applyMatrix4(mw));
      out[k++] = q.x; out[k++] = q.y; out[k++] = q.z;
    }
  }
  return out;
}
export function setContours(m, mode) {
  if (m.contourObj) { m.group.remove(m.contourObj); m.contourObj.geometry.dispose(); m.contourObj.material.dispose(); m.contourObj = null; }
  m.contours = mode || false;
  m.contourData = null;
  if (!mode) { viewer.invalidate(); return; }
  const data = contourLines(terrainTriangles(m), mode === 'auto' ? 0 : +mode);
  if (data.tooMany) toast(t('ter.cTooMany'));
  m.contourData = data;
  // 3D: lines a few cm above the surface, in the model's own coordinates
  const inv = m.group.matrixWorld.clone().invert();
  const pos = [], col = [];
  const minor = new THREE.Color(CONTOUR_COLOR), major = new THREE.Color('#3d2a12');
  for (const lv of data.levels) for (const line of lv.lines) for (let i = 1; i < line.length; i++) {
    for (const p of [line[i - 1], line[i]]) {
      const w = viewer.fromIfc(p[0], p[1], p[2] + 0.03).applyMatrix4(inv);
      pos.push(w.x, w.y, w.z);
      const c = lv.major ? major : minor;
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const obj = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
  obj.name = 'contours';
  obj.raycast = () => {}; // not picked
  m.contourObj = obj;
  m.group.add(obj);
  viewer.invalidate();
}
/** Contours of visible terrain models inside a plan drawing, as marks (layer CONTOURS). */
export function planContourMarks(box) {
  const out = [];
  const size = Math.max(box.maxX - box.minX, box.maxY - box.minY, 1);
  for (const m of viewer.models) {
    if (!m.terrain || !m.visible || !m.contourData) continue;
    for (const lv of m.contourData.levels) for (const line of lv.lines) {
      // runs of the polyline inside the drawing
      let run = null;
      const runs = [];
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1], c = line[k];
        const tt = clipSegment(a, c, box);
        if (!tt) { run = null; continue; }
        const at = (f) => [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f];
        if (!run || tt[0] > 1e-9) { run = [at(tt[0])]; runs.push(run); }
        run.push(at(tt[1]));
        if (tt[1] < 1 - 1e-9) run = null;
      }
      for (const r of runs) {
        if (r.length < 2) continue;
        out.push({ line: r, color: CONTOUR_COLOR, w: lv.major ? 0.35 : 0.13, layer: 'CONTOURS' });
        // the height on major contours that are long enough, at the middle of the run
        if (lv.major && planLength(r) > size / 12) {
          const mid = r[Math.floor(r.length / 2)];
          out.push({ text: fmtNum(+lv.z.toFixed(2)), at: mid, dx: 0, dy: -0.6, size: 2, anchor: 'middle', color: CONTOUR_COLOR, layer: 'CONTOURS' });
        }
      }
    }
  }
  return out;
}

// ------------------------------------------------------------- cut and fill (#92)
// The existing terrain against a design surface (the top of the chosen models, e.g. the earthworks),
// sampled on a grid along an alignment: cut and fill per station range, a table, CSV and a
// difference map in 3D (red: cut, blue: fill).
let volResult = null;
export function setVolResult(v) { volResult = v; }
let volMap = null;
let mhFactor = 1; // cut × this is set against fill in the mass haul diagram
// chosen by default: models with an embankment (not the track, whose ballast and sleepers are no earthworks)
function isDesignDefault(m) {
  for (const id of m.elementIds) if (/^IfcEarthworksFill$/i.test(m.typeName(id) || '')) return true;
  return false;
}
export function openVolumeDialog(terrain) {
  const terrains = viewer.models.filter((m) => m.terrain);
  if (!terrains.length) return toast(t('vol.noTerrain'));
  const list = allAlignments();
  if (!list.length) return toast(t('aln.none'));
  $('#vol-existing').replaceChildren(...terrains.map((m) => h('option', { value: String(m.uid), text: modelTitle(m), selected: m === terrain })));
  const others = viewer.models.filter((m) => !m.terrain && m.elementIds.size);
  const picked = volResult?.designUids;
  $('#vol-design').replaceChildren(...others.map((m) => h('label', { class: 'chk' },
    h('input', { type: 'checkbox', value: String(m.uid), checked: picked ? picked.includes(m.uid) : isDesignDefault(m) }), h('span', { text: modelTitle(m) }))));
  const sel = $('#vol-path');
  const cur = volResult?.al || list.find((a) => !a.hidden) || list[0];
  sel.replaceChildren(...list.map((a, i) => h('option', { value: String(i), text: alnLabel(a), selected: a === cur })));
  if (!volResult) volRange();
  renderVolumes();
  $('#volume-dialog').showModal();
}
function volRange() {
  const al = allAlignments()[+$('#vol-path').value];
  if (al) { $('#vol-from').value = formatStation(stationAt(al, 0)); $('#vol-to').value = formatStation(stationAt(al, al.length)); }
}
$('#vol-path').addEventListener('change', volRange);

export async function runVolumes() {
  const al = allAlignments()[+$('#vol-path').value];
  const existing = viewer.models.find((m) => m.uid === +$('#vol-existing').value);
  const design = $$('#vol-design input:checked').map((i) => viewer.models.find((m) => m.uid === +i.value)).filter(Boolean);
  if (!al || !existing) return;
  if (!design.length) return toast(t('vol.noDesign'));
  const from = parseStation($('#vol-from').value), to = parseStation($('#vol-to').value);
  if (from === null || to === null) {
    for (const [v, id] of [[from, '#vol-from'], [to, '#vol-to']]) if (v === null) markInvalid($(id));
    return toast(t('st.bad', { v: from === null ? $('#vol-from').value : $('#vol-to').value }));
  }
  const num = (id, d) => { const v = +String($(id).value).replace(',', '.'); return Number.isFinite(v) && v >= 0 ? v : d; };
  const grid = Math.max(0.1, num('#vol-grid', 0.5)), bin = Math.max(1, num('#vol-bin', 20));
  const sf = sAtStation(al, from), stt = sAtStation(al, to);
  const s0 = Math.max(0, Math.min(sf, stt)), s1 = Math.min(al.length, Math.max(sf, stt));
  if (!(s1 > s0)) return toast(t('vol.empty'));
  const res = await withLoading(async (progress) => {
    progress(t('vol.running'), 0.2); await new Promise((r) => setTimeout(r, 30));
    const ex = new SurfaceIndex(terrainTriangles(existing));
    const tris = design.map((m) => terrainTriangles(m));
    const all = new Float64Array(tris.reduce((n, a) => n + a.length, 0));
    let k = 0;
    for (const a of tris) { all.set(a, k); k += a.length; }
    progress(t('vol.running'), 0.5); await new Promise((r) => setTimeout(r, 0));
    return cutFill({ al, s0, s1, left: num('#vol-left', 25), right: num('#vol-right', 25), ds: grid, dOff: grid, bin, existing: ex, design: new SurfaceIndex(all) });
  });
  volResult = { ...res, al, existing: modelTitle(existing), design: design.map(modelTitle), designUids: design.map((m) => m.uid), grid };
  showVolumeMap($('#vol-map').checked);
  renderVolumes();
}

export function showVolumeMap(on) {
  if (volMap) { viewer.scene.remove(volMap); volMap.geometry.dispose(); volMap.material.dispose(); volMap = null; }
  if (on && volResult?.samples.length) {
    const S = volResult.samples;
    const pos = new Float32Array(S.length * 3), col = new Float32Array(S.length * 3);
    const c = new THREE.Color(), cutC = new THREE.Color('#d1495b'), fillC = new THREE.Color('#2e86de'), zero = new THREE.Color('#e9ecef');
    S.forEach((p, i) => {
      const w = viewer.fromIfc(p.x, p.y, p.z + 0.05);
      pos[3 * i] = w.x; pos[3 * i + 1] = w.y; pos[3 * i + 2] = w.z;
      c.copy(zero).lerp(p.d > 0 ? fillC : cutC, Math.min(1, Math.abs(p.d) / 1.5) * 0.85 + 0.15);
      col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    volMap = new THREE.Points(g, new THREE.PointsMaterial({ size: volResult.grid * 1.4, vertexColors: true, sizeAttenuation: true }));
    volMap.name = 'cut-fill';
    volMap.raycast = () => {};
    viewer.scene.add(volMap);
  }
  viewer.invalidate();
}

export function renderVolumes() {
  const box = $('#vol-results');
  const r = volResult;
  if (!r) { box.replaceChildren(h('p', { class: 'muted small vol-hint', text: t('vol.hint') })); return; }
  if (!r.area) { box.replaceChildren(h('p', { class: 'muted small vol-hint', text: t('vol.none') })); return; }
  const m3 = (v) => fmtNum(Math.round(v));
  const tile = (cls, label, value, unit) => h('div', { class: `vol-tile ${cls}` }, h('small', { text: label }), h('b', { text: `${value} ${unit}`, title: `${value} ${unit}` }));
  let cc = 0, cf = 0;
  box.replaceChildren(
    h('div', { class: 'vol-tiles', title: t('vol.summary', { cut: m3(r.cut), fill: m3(r.fill), net: m3(r.fill - r.cut), area: m3(r.area) }) },
      tile('cut', t('vol.tCut'), m3(r.cut), 'm³'), tile('fill', t('vol.tFill'), m3(r.fill), 'm³'),
      Object.assign(tile('net', t('vol.tNet'), m3(r.fill - r.cut), 'm³'), { title: t('vol.netTitle') }), tile('area', t('vol.tArea'), m3(r.area), 'm²')),
    massHaulView(r),
    h('div', { class: 'vol-scroll' }, h('table', { class: 'cor-table' },
      h('thead', {}, h('tr', {}, ...[t('vol.colFrom'), t('vol.colTo'), t('vol.colCut'), t('vol.colFill'), t('vol.colNet'), t('vol.colCumCut'), t('vol.colCumFill')].map((x) => h('th', { text: x })))),
      h('tbody', {},
        r.bins.map((b) => {
          cc += b.cut; cf += b.fill;
          return h('tr', {},
            h('td', { text: formatStation(stationAt(r.al, b.from)) }), h('td', { text: formatStation(stationAt(r.al, b.to)) }),
            h('td', { text: m3(b.cut) }), h('td', { text: m3(b.fill) }), h('td', { text: m3(b.fill - b.cut) }), h('td', { text: m3(cc) }), h('td', { text: m3(cf) }));
        }),
        h('tr', { class: 'vol-total' }, h('td', { text: t('vol.total') }), h('td', { text: '' }),
          h('td', { text: m3(r.cut) }), h('td', { text: m3(r.fill) }), h('td', { text: m3(r.fill - r.cut) }), h('td', { text: '' }), h('td', { text: '' }))))),
    h('p', { class: 'muted small', text: t('vol.note', { ex: r.existing, de: r.design.join(', '), g: fmtNum(r.grid) }) }));
}

export function volumeCsv() {
  const r = volResult;
  if (!r) return toast(t('vol.hint'));
  const q = (v) => (typeof v === 'number' ? v.toFixed(3).replace('.', decimalSign()) : csvField(v));
  const rows = [['station_from', 'station_to', 'area_m2', 'cut_m3', 'fill_m3', 'net_m3', 'cum_cut_m3', 'cum_fill_m3', 'mass_haul_m3']];
  const mh = massHaul(r.bins, mhFactor).pts;
  let cc = 0, cf = 0;
  r.bins.forEach((b, i) => { cc += b.cut; cf += b.fill; rows.push([formatStation(stationAt(r.al, b.from)), formatStation(stationAt(r.al, b.to)), b.area, b.cut, b.fill, b.fill - b.cut, cc, cf, mh[i + 1].m]); });
  rows.push(['total', '', r.area, r.cut, r.fill, r.fill - r.cut, r.cut, r.fill, mh[mh.length - 1]?.m ?? 0]);
  download(`cut-fill-${r.al.name}.csv`, rows.map((x) => x.map(q).join(';')).join('\n'), 'text/csv');
}

/** The mass haul diagram of the result: Σ (cut × factor − fill) over the station, balance points dashed. */
function massHaulView(r) {
  const mh = massHaul(r.bins, mhFactor);
  const W = 600, H = 180, L = 64, R = 8, T = 8, B = 22;
  const s0 = mh.pts[0].s, s1 = mh.pts[mh.pts.length - 1].s;
  let lo = Math.min(0, ...mh.pts.map((p) => p.m)), hi = Math.max(0, ...mh.pts.map((p) => p.m));
  if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
  const x = (s) => L + ((s - s0) / (s1 - s0 || 1)) * (W - L - R), y = (m) => T + ((hi - m) / (hi - lo)) * (H - T - B);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, a, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };
  const line = mh.pts.map((p) => `${x(p.s).toFixed(1)},${y(p.m).toFixed(1)}`).join(' ');
  const area = `${x(s0).toFixed(1)},${y(0).toFixed(1)} ${line} ${x(s1).toFixed(1)},${y(0).toFixed(1)}`;
  const st = (s) => formatStation(stationAt(r.al, s));
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mh-svg', role: 'img', 'aria-label': t('vol.mhTitle') });
  svg.append(
    el('clipPath', { id: 'mh-up' }), el('clipPath', { id: 'mh-down' }),
    el('polygon', { points: area, class: 'mh-cut', 'clip-path': 'url(#mh-up)' }), el('polygon', { points: area, class: 'mh-fill', 'clip-path': 'url(#mh-down)' }),
    el('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), class: 'mh-zero' }),
    el('polyline', { points: line, class: 'mh-line' }));
  svg.querySelector('#mh-up').append(el('rect', { x: 0, y: 0, width: W, height: y(0) }));
  svg.querySelector('#mh-down').append(el('rect', { x: 0, y: y(0), width: W, height: H }));
  for (const [m, a] of [[hi, 'hanging'], [0, 'middle'], [lo, 'auto']]) if (m === 0 ? a === 'middle' : Math.abs(m) >= 1) svg.append(el('text', { x: L - 6, y: y(m), 'text-anchor': 'end', 'dominant-baseline': a }, fmtNum(Math.round(m))));
  svg.append(el('text', { x: L, y: H - 4 }, st(s0)), el('text', { x: W - R, y: H - 4, 'text-anchor': 'end' }, st(s1)));
  for (const s of mh.balance) {
    const g = el('g', { class: 'mh-bal' });
    g.append(el('title', {}, `${t('vol.mhBalance')} ${st(s)}`), el('line', { x1: x(s), x2: x(s), y1: T, y2: H - B }), el('circle', { cx: x(s), cy: y(0), r: 3 }));
    svg.append(g);
  }
  const factor = h('input', { type: 'number', min: '0', max: '2', step: '0.05', value: String(mhFactor), id: 'vol-mh-factor', title: t('vol.mhFactorTitle'),
    onchange: (e) => { const v = +String(e.target.value).replace(',', '.'); if (Number.isFinite(v) && v >= 0) { mhFactor = v; renderVolumes(); $('#vol-mh-factor')?.focus(); } } });
  return h('div', { class: 'vol-mh', 'data-balance': mh.balance.map((s) => s.toFixed(1)).join(' '), 'data-end': String(Math.round(mh.end)) },
    h('div', { class: 'vol-mh-head' }, h('b', { text: t('vol.mhTitle') }),
      h('label', { title: t('vol.mhFactorTitle') }, h('span', { text: t('vol.mhFactor') }), factor)),
    h('div', { class: 'muted small', text: t('vol.mhAxis') }), svg,
    h('p', { class: 'muted small', text: t('vol.mhNote', { n: String(mh.balance.length), net: fmtNum(Math.round(mh.end)) }) }));
}

/** The project's coordinate system for the terrain worker: GeoTIFF and LandXML are converted into it (#107). */
function workerCrs() {
  return viewer.projectCrs ? { to: viewer.projectCrs, defs: customDefs([viewer.projectCrs]) } : null;
}

/** The georeference written into the terrain file: the map conversion the models use. */
export function terrainGeoref() {
  const mm = viewer.mapModel();
  return mm?.georef?.map && (mm.lengthScale || 1) === 1 ? { map: mm.georef.map } : null;
}

async function openTerrain(res, name) {
  const file = new File([res.ifc], `${name}.ifc`, { type: 'application/x-step' });
  const before = new Set(viewer.models);
  await openIfcFiles([file], null, { fit: hasScene() ? false : true });
  const m = viewer.models.find((x) => !before.has(x));
  if (!m) return;
  m.terrain = true;
  renderModels();
  secViewer?.planesChanged?.();
  toast(t('ter.done', { name, n: fmtNum(res.triangles), p: fmtNum(res.points) }), true);
}

/**
 * OBJ and PLY meshes (#330), converted to IFC in the terrain worker and opened as models. files: the
 * meshes with the MTL files and textures dropped with them. Placed like a point cloud: in map
 * coordinates through the models' map conversion when that lands nearer them.
 */
export async function openMeshFiles(meshes, others = []) {
  const toIfc = viewer.mapToIfcMatrix();
  const box = viewer.sceneBox({ visibleOnly: false, clouds: true });
  const c = box.isEmpty() ? null : viewer.toIfc(box.getCenter(new THREE.Vector3()));
  const images = others.filter((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f.name));
  for (const file of meshes) {
    const name = file.name.replace(/\.[^.]+$/, '');
    const mtl = others.find((f) => /\.mtl$/i.test(f.name) && f.name.replace(/\.mtl$/i, '').toLowerCase() === name.toLowerCase()) || others.find((f) => /\.mtl$/i.test(f.name)) || null;
    try {
      const res = await runTerrainWorker({ mesh: file, mtl, images, toIfc: toIfc?.elements || null, near: c && [c.x, c.y], name, georef: terrainGeoref() },
        t('mesh.reading', { name: file.name }));
      await openIfcFiles([new File([res.ifc], `${name}.ifc`, { type: 'application/x-step' })], null, { fit: !hasScene() });
      toast(t('mesh.done', { name: file.name, n: fmtNum(res.triangles), p: fmtNum(res.points) }), true);
    } catch (err) {
      console.error(err);
      toast(t('mesh.failed', { name: file.name, error: err.message || err }));
    }
  }
}

/** From a cloud card, or from the Tools menu without a cloud: then the first one, with a picker when there are several. */
export function openTerrainDialog(cloud = viewer.clouds[0]) {
  if (!cloud) return toast(t('ter.noCloud'));
  terrainCloud = cloud;
  const ground = cloud.classCounts.get(2) || 0;
  const label = (c) => `${c.label} · ${t('pc.points', { n: fmtNum(c.count) })}`;
  $('#ter-cloud').replaceChildren(viewer.clouds.length > 1
    ? h('select', { 'aria-label': t('ter.cloud'), onchange: (e) => openTerrainDialog(viewer.clouds[+e.target.value]) },
      ...viewer.clouds.map((c, i) => h('option', { value: String(i), text: label(c), selected: c === cloud })))
    : label(cloud));
  const srcSel = $('#ter-source');
  srcSel.options[0].disabled = !ground;
  srcSel.options[0].textContent = `${t('ter.srcGround')}${ground ? ` · ${fmtNum(ground)}` : ` – ${t('ter.noGround')}`}`;
  srcSel.value = ground ? 'ground' : 'filter';
  updateTerrainEstimate();
  if (!$('#terrain-dialog').open) $('#terrain-dialog').showModal();
}
function updateTerrainEstimate() {
  const c = terrainCloud;
  if (!c) return;
  const g = Math.max(0.05, +$('#ter-grid').value || 1);
  const b = c.getBox().getSize(new THREE.Vector3());
  const cells = Math.round((b.x * b.z) / (g * g)); // viewer x and z are the plan
  $('#ter-estimate').textContent = t('ter.estimate', { n: fmtNum(Math.min(cells, $('#ter-source').value === 'ground' ? c.classCounts.get(2) || 0 : c.count)) });
}
for (const id of ['#ter-grid', '#ter-source']) $(id).addEventListener('input', updateTerrainEstimate);

export async function buildTerrain() {
  const c = terrainCloud;
  if (!c) return;
  const grid = +$('#ter-grid').value || 1, maxEdge = +$('#ter-maxedge').value || 0;
  $('#terrain-dialog').close();
  const name = `${c.label.replace(/\.[^.]+$/, '')} – ${t('ter.suffix')}`;
  try {
    // a COPC cloud: an even sample of all of it (the view may show only a part, #52)
    const pts = c.stream ? await withLoading((progress) => c.stream.sample(c.stream.budget, (f) => progress(t('pc.loading', { name: c.label }), f))) : c;
    const res = await runTerrainWorker({
      cloud: { positions: pts.positions, classes: pts.classes, hidden: [...c.hiddenClasses], toIfc: c.toIfcMatrix.elements },
      grid, maxEdge, source: $('#ter-source').value, name, georef: terrainGeoref(),
    }, t('ter.building', { name: c.label }));
    await openTerrain(res, name);
  } catch (err) {
    console.error(err);
    toast(t('ter.failed', { name: c.label, error: err.message || err }));
  }
}

/**
 * LandXML is in map coordinates (N E H) or in the IFC coordinates of the models: like a point
 * cloud, the one that lands nearer the models is used. Returns the map -> IFC matrix or null (as is).
 * first: [N, E, H] to decide by instead of the first surface point.
 */
function landXmlPlacement(text, first = null) {
  const toIfc = viewer.mapToIfcMatrix();
  // a file that names its coordinate system, with a project system: map coordinates, converted (#107)
  if (toIfc && viewer.projectCrs && normalizeCrs(/<CoordinateSystem\b[^>]*>/i.exec(text)?.[0]?.replace(/^.*?epsgCode="(\d+)".*$/s, 'EPSG:$1'))) return toIfc;
  // the first point (N E H): of the surface, or given (an alignment's start, #174)
  const m = /<P\b[^>]*>\s*([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)/.exec(text);
  const p = first || (m && [+m[1], +m[2], +m[3]]);
  const box = viewer.sceneBox({ visibleOnly: false, clouds: true });
  if (!toIfc || !p || box.isEmpty()) return toIfc;
  const c = viewer.toIfc(box.getCenter(new THREE.Vector3()));
  const raw = new THREE.Vector3(p[1], p[0], p[2]);
  const map = raw.clone().applyMatrix4(toIfc);
  return Math.hypot(map.x - c.x, map.y - c.y) < Math.hypot(raw.x - c.x, raw.y - c.y) ? toIfc : null;
}

export async function terrainFromLandXml(file) {
  const name = file.name.replace(/\.xml$/i, '');
  try {
    const text = await file.text();
    const res = await runTerrainWorker({
      landxml: text, toIfc: landXmlPlacement(text)?.elements || null, maxEdge: 0, name, georef: terrainGeoref(), crs: workerCrs(),
    }, t('ter.reading', { name: file.name }));
    await openTerrain(res, name);
  } catch (err) {
    console.error(err);
    toast(t('ter.failed', { name: file.name, error: err.message || err }));
  }
}

/**
 * LandXML alignments (#174) converted to an IFC 4.3 file with IfcAlignment and opened as a model
 * (downloadable as .ifc like any other). Placed like a LandXML surface: through the map conversion of
 * the models, or as is when it lies nearer them that way; without georeferenced models the file gets
 * its own map conversion (with the LandXML's EPSG code). What is not imported is listed in a toast.
 */
export async function alignmentsFromLandXml(file, text) {
  const name = file.name.replace(/\.xml$/i, '');
  try {
    const res = readLandXmlAlignments(text);
    const notes = res.warnings.map((w) => t(`lxa.w.${w.code}`, {
      ...w, station: w.station === undefined ? '' : formatStation(w.station),
      gap: w.gap === undefined ? '' : fmtNum(+(w.gap * 1000).toFixed(1)), angle: w.angle === undefined ? '' : fmtNum(+(w.angle * 1000).toFixed(2)),
    }));
    if (notes.length) console.warn(`LandXML ${file.name}:\n${notes.join('\n')}`);
    if (!res.alignments.length) {
      toast(t('lxa.none', { name: file.name }));
      if (notes.length) toast(t('lxa.notes', { n: notes.length, list: notes.slice(0, 4).join(' · ') }));
      return;
    }
    const [e0, n0] = res.alignments[0].horizontal[0].start;
    let toIfc = null, georef = null;
    if (viewer.mapToIfcMatrix()) {
      toIfc = landXmlPlacement(text, [n0, e0, 0]);
      georef = terrainGeoref();
      if (toIfc && res.crs && viewer.projectCrs && normalizeCrs(res.crs) !== normalizeCrs(viewer.projectCrs)) toast(t('lxa.crs', { from: crsName(res.crs), to: crsName(viewer.projectCrs) }));
    } else if (Math.abs(e0) > 1e5 || Math.abs(n0) > 1e5) {
      // map coordinates and nothing to place them by: an own map conversion, small numbers in the file
      const oe = Math.round(e0 / 1000) * 1000, on = Math.round(n0 / 1000) * 1000;
      toIfc = new THREE.Matrix4().makeTranslation(-oe, -on, 0);
      georef = { map: { crs: res.crs || 'Map', eastings: oe, northings: on, height: 0, a: 1, b: 0, scale: 1, mapScale: 1 } };
    }
    const ifc = writeIfcAlignments({ alignments: transformAlignments(res.alignments, toIfc?.elements || null), name, georef });
    const before = new Set(viewer.models);
    await openIfcFiles([new File([ifc], `${name}.ifc`, { type: 'application/x-step' })], null, { fit: !hasScene() });
    if (!viewer.models.some((x) => !before.has(x))) return;
    toast(t('lxa.done', { name: file.name, n: res.alignments.length }), true);
    if (notes.length) toast(t('lxa.notes', { n: notes.length, list: notes.slice(0, 4).join(' · ') + (notes.length > 4 ? ' …' : '') }));
  } catch (err) {
    console.error(err);
    toast(t('lxa.failed', { name: file.name, error: err.message || err }));
  }
}

/**
 * A height model as GeoTIFF (e.g. the Danish DHM/Terræn from Dataforsyningen, #92): read in the
 * worker, cut to the models with 50 m around them when the raster covers them, resampled to at most
 * 1.5 million cells, and opened as a terrain like a TIN from a point cloud.
 */
export async function terrainFromGeoTiff(file) {
  const name = file.name.replace(/\.tiff?$/i, '');
  try {
    const buf = await file.arrayBuffer();
    const toIfc = viewer.mapToIfcMatrix();
    let clip = null;
    const box = viewer.sceneBox({ visibleOnly: false, clouds: true });
    if (toIfc && !box.isEmpty()) {
      const inv = toIfc.clone().invert();
      const a = viewer.toIfc(box.min).applyMatrix4(inv), b = viewer.toIfc(box.max).applyMatrix4(inv);
      clip = [Math.min(a.x, b.x) - 50, Math.min(a.y, b.y) - 50, Math.max(a.x, b.x) + 50, Math.max(a.y, b.y) + 50];
    }
    const res = await runTerrainWorker({ geotiff: buf, toIfc: toIfc?.elements || null, clip, maxCells: 1500000, name, georef: terrainGeoref(), crs: workerCrs() },
      t('ter.reading', { name: file.name }));
    await openTerrain(res, name);
    if (res.converted) toast(t('crs.convertedToast', { name: file.name, from: crsName(res.crs), to: crsName(viewer.projectCrs) }), true);
    toast(t('ter.rasterInfo', { w: fmtNum(res.raster[0]), h: fmtNum(res.raster[1]), c: fmtNum(+res.cell.toFixed(2)) }), true);
  } catch (err) {
    console.error(err);
    toast(t('ter.failed', { name: file.name, error: err.message || err }));
  }
}

/**
 * A terrain model as LandXML 1.2 (#92): its triangles as a TIN surface, in map coordinates (N E H)
 * when the models are georeferenced, else in IFC coordinates.
 */
export function terrainLandXml(m, tris = terrainTriangles(m)) { // tris: another surface of m, e.g. a soil layer's offset surface (#375)
  const fromIfc = viewer.mapToIfcMatrix()?.invert() || null;
  const exp = viewer.exportConverter(); // in the chosen export system (#229)
  const v = new THREE.Vector3();
  const ids = new Map(), pts = [], faces = [];
  const r3 = (x) => (Math.round(x * 1000) / 1000).toFixed(3);
  for (let i = 0; i < tris.length; i += 9) {
    const f = [];
    for (let k = 0; k < 3; k++) {
      v.set(tris[i + 3 * k], tris[i + 3 * k + 1], tris[i + 3 * k + 2]);
      if (fromIfc) v.applyMatrix4(fromIfc);
      if (fromIfc && exp.f) { const [e, n] = exp.f(v.x, v.y); v.x = e; v.y = n; }
      const key = `${r3(v.y)} ${r3(v.x)} ${r3(v.z)}`; // LandXML: northing easting elevation
      let id = ids.get(key);
      if (id === undefined) { id = pts.length + 1; ids.set(key, id); pts.push(key); }
      f.push(id);
    }
    if (f[0] !== f[1] && f[1] !== f[2] && f[0] !== f[2]) faces.push(f.join(' '));
  }
  const nm = esc(m.alias || m.name.replace(/\.ifc$/i, ''));
  const crs = exp.f ? exp.crs : viewer.projectCrs || viewer.mapModel()?.georef?.map?.crs;
  const epsg = /^EPSG:(\d+)$/.exec(exp.f ? exp.crs : viewer.projectCrs || '')?.[1];
  const now = new Date();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="${today(now)}" time="${now.toTimeString().slice(0, 8)}">
  <Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter" angularUnit="decimal degrees" directionUnit="decimal degrees"/></Units>
${crs && fromIfc ? `  <CoordinateSystem name="${esc(crsName(crs) || crs)}"${epsg ? ` epsgCode="${epsg}"` : ''}/>\n` : ''}  <Application name="Vispecta" manufacturer="Vispecta" version="${esc(BUILD.version || '')}"/>
  <Surfaces>
    <Surface name="${nm}">
      <Definition surfType="TIN">
        <Pnts>
${pts.map((p, i) => `          <P id="${i + 1}">${p}</P>`).join('\n')}
        </Pnts>
        <Faces>
${faces.map((f) => `          <F>${f}</F>`).join('\n')}
        </Faces>
      </Definition>
    </Surface>
  </Surfaces>
</LandXML>
`;
  download(`${m.name.replace(/\.ifc$/i, '')}.xml`, xml, 'application/xml');
  toast(t('ter.lxDone', { p: fmtNum(pts.length), f: fmtNum(faces.length), crs: fromIfc ? t('ter.lxMap') : t('ter.lxIfc') }), true);
}

export async function openIfcFiles(list, keys = null, { fit = true } = {}) {
  const before = viewer.models.length;
  await withLoading(async (progress) => {
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      const prefix = list.length > 1 ? `(${i + 1}/${list.length}) ` : '';
      try {
        // the file's fingerprint finds its stored geometry and links it to the current project
        let key = keys?.[i] || null;
        if (!key && projects.enabled) { try { key = await projects.keyOf(file); } catch { key = null; } }
        const model = await loadIfcFile(file, { onProgress: (msg, frac) => progress(prefix + msg, (i + frac) / list.length), geometryCache: key ? projects.geometryCacheFor(key) : null });
        model.indexCache = key ? projects.indexCacheFor(key) : null; // the filter index, kept per file (#61)
        model.crs = model.crsDetected = normalizeCrs(model.georef?.map?.crs); // its map coordinate system (#107)
        model.heightSys = model.heightSysDetected = normalizeHeight(model.georef?.map?.vdatum); // and its height system (#230)
        if (!model.crs && !keys) model.crs = crsFromRules(file.name); // not when a project opens it (#228)
        model.move = modelMoves.get(file.name) || null; // moved by hand before, under this file name (#326)
        viewer.addModel(model);
        if (/\.ifcxml$/i.test(file.name)) toast(t('msg.ifcXml', { names: file.name })); // converted to IFC on loading (#340)
        checkUnits(model);
        if (key) projects.modelAdded(model, file, key);
        try { model.alignments = await readAlignments(model); } catch (e) { console.warn('alignments', e); model.alignments = []; }
        for (const a of model.alignments) a.ifcName = a.name; // the name in the file; an alias replaces `name` (#89)
        try { model.annotationLines = readAnnotationLines(model); } catch (e) { console.warn('annotation lines', e); }
        if (model.annotationLines) { // e.g. breaklines: drawn with the model, not pickable
          const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(model.annotationLines, 3));
          const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xc2185b }));
          lines.raycast = () => {};
          lines.userData.annotation = true;
          model.group.add(lines);
        }
        // a jump in the chainage: say so, the stations are not unique (#151, #160)
        for (const a of model.alignments) { const jump = stationJumpText(a); if (jump) toast(jump); }
        // tell when the file is cut off or has nothing to show, instead of silently showing less
        if (model.truncated) toast(t('msg.truncated', { name: file.name, n: fmtNum(model.elementIds.size) }));
        else if (!model.elementIds.size && !model.alignments.length && !model.annotationLines) toast(t('msg.noGeometry', { name: file.name }));
        // heights along an alignment that web-ifc gets wrong (#406): what was corrected, and what could not be
        if (model.heights?.lifted) toast(t('msg.heightsLifted', { name: file.name, n: fmtNum(model.heights.lifted) }), true);
        if (model.heights?.sweeps) toast(t('msg.sweptHeights', { name: file.name, n: fmtNum(model.heights.sweeps) }));
        // Build the picking index (BVH) in the background so the first click is instant
        // (not for a model that was closed again in the meantime: that would cost seconds for nothing)
        setTimeout(() => { if (!viewer.models.includes(model)) return; try { model.pickTargets(); } catch { /* built on first pick instead */ } }, 300);
        if (state.spacesVisible) model.show(model.spaceIds);
        if (isTerrainModel(model)) { model.terrain = true; model.setBaseColor(TERRAIN_GREEN); } // natural green; height colours on the card (#90)
      } catch (err) {
        console.error(err);
        toast(t('msg.loadFailed', { name: file.name, error: err.message || err }));
      }
    }
  });
  crsChanged();
  afterModelsChanged();
  if (fit) viewer.fitBox(viewer.sceneBox(), { keepDirection: before > 0 });
  checkCoordinates();
}

