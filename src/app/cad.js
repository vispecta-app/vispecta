// DWG / DXF drawings as a 2D base (#135): opening, the card in the model browser (layers, unit,
// level, on top), and keeping them in place when models come and go.
import { t, fmtNum } from '../i18n.js';
import { CadDrawing, readCad } from '../cad.js';
import { Orthophoto, orthoMaxSize } from '../orthophoto.js';
import { PT, affineFrom, affineFrom2, affineOf, applyAffine, geoPdfPoints, labelGeoreference, pdfGeoreference, similarityParts } from '../pdfgeo.js';
import { defineCrs, lonLatConverter } from '../crs.js';
import * as THREE from 'three';
import { runTerrainWorker } from './terrain.js';
import { ICONS, h, toast, viewer, withLoading } from './core.js';
import { crsFromRules } from './crs.js';
import { renderModels } from './browser.js';
import { projects } from '../main.js';
import { afterModelsChanged } from './files.js';

export const CAD_FILE = /\.(dwg|dxf|pdf)$/i;
export const drawings = [];
viewer.drawings = drawings;

/** offerGroup: several orthophotos opened together may be put in a group of their own. */
export async function openCadFiles(files, { offerGroup = false } = {}) {
  const before = new Set(drawings);
  for (const file of files) {
    if (/\.tiff?$/i.test(file.name)) { await openOrthophoto(file); continue; }
    if (/\.pdf$/i.test(file.name)) { await openPdf(file); continue; }
    const kind = /\.dxf$/i.test(file.name) ? 'dxf' : 'dwg';
    try {
      const data = await withLoading(async (progress) => {
        progress(t('cad.loading', { name: file.name }), 0.02);
        const bytes = await file.arrayBuffer();
        return readCad(bytes, kind, (f) => progress(t('cad.loading', { name: file.name }), f));
      });
      if (!data.layers.length) { toast(t('cad.empty', { name: file.name })); continue; }
      const d = new CadDrawing(viewer, file.name, data);
      drawings.push(d);
      projects.drawingAdded?.(d, file);
      const b = d.getBox();
      if (!b.isEmpty() && !viewer.models.length) viewer.fitBox(b);
      toast(t('cad.loaded', { name: file.name, n: fmtNum(data.segments), layers: data.layers.length }), true);
      if (data.skipped) toast(t('cad.skipped', { n: fmtNum(data.skipped) }));
    } catch (e) {
      console.error(e);
      toast(t('cad.failed', { name: file.name, error: e.message || e }));
    }
  }
  const orthos = drawings.filter((d) => d.ortho && !before.has(d));
  if (offerGroup && orthos.length > 1 && confirm(t('ortho.groupAsk', { n: orthos.length }))) groupOrthophotos(orthos, newOrthoGroupName());
  afterModelsChanged();
}

// orthophoto groups: a name on each picture; the pictures of a group share height, opacity and draping
const orthoGroupNames = () => [...new Set(drawings.filter((d) => d.ortho && d.groupName).map((d) => d.groupName))];
const orthoGroup = (d) => (d.groupName ? drawings.filter((x) => x.ortho && x.groupName === d.groupName) : [d]);
function newOrthoGroupName() {
  const names = orthoGroupNames();
  let n = 1;
  while (names.includes(t('mg.defaultName', { n }))) n++;
  return t('mg.defaultName', { n });
}
/** Puts the pictures in the group `name` (null: no group); they take the height and opacity of its members. */
export function groupOrthophotos(list, name) {
  const lead = name && (drawings.find((x) => x.ortho && x.groupName === name && !list.includes(x)) || list[0]);
  for (const d of list) {
    d.groupName = name || null;
    if (!lead) continue;
    if (d.level !== lead.level) d.setLevel(lead.level);
    if (d.opacity !== lead.opacity) d.setOpacity(lead.opacity);
    if (d.drape !== lead.drape) d.setDrape(lead.drape);
  }
  renderModels();
  projects.touch?.();
}

/**
 * An orthophoto (a GeoTIFF picture, not heights): read in the terrain worker, at most 4096 px a side and
 * less once the open orthophotos fill the pixel budget (#251), and kept with the drawings. file.__world: the text of its world file (.tfw), if one came with it.
 */
async function openOrthophoto(file) {
  try {
    const used = drawings.reduce((n, d) => n + (d.ortho ? d.data.w * d.data.h : 0), 0);
    const maxSize = orthoMaxSize(used, viewer.renderer?.capabilities?.maxTextureSize || 4096);
    const data = await runTerrainWorker({ ortho: file, world: file.__world || null, maxSize }, t('ortho.reading', { name: file.name }));
    if (!data.crs) data.crs = crsFromRules(file.name); // (#228)
    const d = new Orthophoto(viewer, file.name, data);
    d.world = file.__world || null;
    drawings.push(d);
    projects.drawingAdded?.(d, file);
    const b = d.getBox();
    if (!b.isEmpty() && !viewer.models.length) viewer.fitBox(b);
    toast(t(d.drapes.length ? 'ortho.loadedDraped' : 'ortho.loaded', { name: file.name, w: fmtNum(data.w), h: fmtNum(data.h), c: fmtNum(+(data.cell * data.W / data.w).toFixed(3)) }), true); // the resolution shown
  } catch (e) {
    console.error(e);
    toast(t('ortho.failed', { name: file.name, error: e.message || e }));
  }
}

/**
 * A PDF drawing (plan, map): page 1 drawn into a picture and shown like an orthophoto, flat at its level.
 * Placed by its georeference (GeoPDF), else by the coordinate labels in its text, else at the models'
 * centre at 1:1000 for the user to place (scale, rotation, centre or two points, see the card).
 */
async function openPdf(file) {
  try {
    const used = drawings.reduce((n, d) => n + (d.ortho ? d.data.w * d.data.h : 0), 0);
    const maxSize = orthoMaxSize(used, viewer.renderer?.capabilities?.maxTextureSize || 4096);
    const data = await withLoading(async (progress) => {
      progress(t('pdf.reading', { name: file.name }), 0.05);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const geo = pdfGeoreference(bytes);
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }), doc = await task.promise;
      try {
        const page = await doc.getPage(1);
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: maxSize / Math.max(vp1.width, vp1.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        progress(t('pdf.reading', { name: file.name }), 0.3);
        await page.render({ canvas, viewport: vp }).promise;
        const { width: w, height: h } = canvas;
        const rgba = new Uint8ClampedArray(canvas.getContext('2d').getImageData(0, 0, w, h).data.buffer);
        // the picture's corners in PDF user space (upper left, upper right, lower right, lower left)
        const view = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => vp.convertToPdfPoint(x, y));
        let aff = null, how = 'none', crs = null, n = 0;
        if (geo) {
          crs = geo.epsg ? `EPSG:${geo.epsg}` : null;
          if (geo.geographic || !crs) crs = viewer.projectCrs || null; // lat/lon only: into the project's system
          if (crs) { try { await defineCrs(crs); } catch { crs = null; } }
          const ll = crs && lonLatConverter(crs);
          if (ll) {
            aff = affineFrom(geoPdfPoints(geo), geo.gpts.map(([lat, lon]) => ll(lon, lat)));
            if (aff) { how = 'geo'; n = geo.gpts.length; }
          }
        }
        if (!aff) {
          const tc = await page.getTextContent();
          const items = tc.items.filter((it) => it.str?.trim()).map((it) => {
            const [a, b, c, dd, e, f] = it.transform, la = Math.hypot(a, b) || 1, lc = Math.hypot(c, dd) || 1;
            return { str: it.str, x: e + a / la * it.width / 2 + c / lc * it.height * 0.35, y: f + b / la * it.width / 2 + dd / lc * it.height * 0.35 };
          });
          const lab = labelGeoreference(items);
          if (lab) { ({ aff, n } = lab); how = 'labels'; crs = crsFromRules(file.name) || null; }
        }
        if (!aff) aff = affineOf(1000 * PT, 0, centreOf(view), modelsCentre());
        return { rgba, w, h, W: w, H: h, alpha: false, crs, corners: [], cell: 0, pdf: { aff, view, how, n, pages: doc.numPages } };
      } finally { task.destroy(); }
    });
    placePdf(data);
    const d = new Orthophoto(viewer, file.name, data);
    d.pdf = true;
    d.place = (aff, how) => setPdfPlacement(d, aff, how); // (projects)
    d.drape = false; // a drawing lies flat at its level, like a DWG
    d.build();
    drawings.push(d);
    projects.drawingAdded?.(d, file);
    const b = d.getBox();
    if (!b.isEmpty() && !viewer.models.length) viewer.fitBox(b);
    const p = data.pdf;
    toast(t(`pdf.loaded.${p.how}`, { name: file.name, n: p.n }), p.how === 'geo');
    if (p.pages > 1) toast(t('pdf.firstPage', { n: p.pages }), true);
  } catch (e) {
    console.error(e);
    toast(t('pdf.failed', { name: file.name, error: e.message || e }));
  }
}

const centreOf = (view) => [(view[0][0] + view[2][0]) / 2, (view[0][1] + view[2][1]) / 2];
/** The plan centre of the models in map coordinates (project system), [0, 0] without models. */
function modelsCentre() {
  const box = viewer.sceneBox({ visibleOnly: false, clouds: false });
  if (box.isEmpty()) return [0, 0];
  const p = viewer.toIfc(box.getCenter(new THREE.Vector3()));
  const m = viewer.mapToIfcMatrix?.();
  if (m) p.applyMatrix4(m.clone().invert());
  return [p.x, p.y];
}
/** The map corners and the cell size of a PDF drawing from its placement (data.pdf.aff). */
function placePdf(data) {
  const { aff, view } = data.pdf;
  data.corners = view.map((p) => applyAffine(aff, p));
  data.cell = similarityParts(aff, view[0]).s * Math.hypot(view[1][0] - view[0][0], view[1][1] - view[0][1]) / data.w;
}
/** Places a PDF drawing anew (aff: PDF points -> map) and shows it there. */
export function setPdfPlacement(d, aff, how = 'manual') {
  if (!aff || !aff.every(Number.isFinite)) return;
  d.data.pdf.aff = aff;
  d.data.pdf.how = how;
  placePdf(d.data);
  d.build();
}

/**
 * Two reference points: the user clicks a point on the drawing in the view and types its map
 * coordinates, twice; the drawing is then scaled, turned and moved onto them (no mirror).
 */
function pdfTwoPoints(d) {
  const el = viewer.renderer.domElement, rc = new THREE.Raycaster(), pts = [];
  const stop = () => { viewer.pointPick = null; window.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { stop(); toast(t('pdf.pickCancelled'), true); } };
  // a click in the view (no drag): main.js passes it here before selecting what is below
  viewer.pointPick = (e) => {
    if (!drawings.includes(d)) { stop(); return false; } // removed meanwhile
    const r = el.getBoundingClientRect();
    rc.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), viewer.camera);
    const hits = [];
    THREE.Mesh.prototype.raycast.call(d.mesh, rc, hits); // (the drawing's own raycast is off, so it never hides models from picking)
    if (!hits[0]?.uv) { toast(t('pdf.pickMiss'), true); return true; }
    const [u, v] = [hits[0].uv.x, hits[0].uv.y], V = d.data.pdf.view;
    const pdfPt = [V[0][0] + u * (V[1][0] - V[0][0]) + v * (V[3][0] - V[0][0]), V[0][1] + u * (V[1][1] - V[0][1]) + v * (V[3][1] - V[0][1])];
    const was = applyAffine(d.data.pdf.aff, pdfPt);
    const txt = prompt(t('pdf.coordPrompt', { n: pts.length + 1 }), `${was[0].toFixed(2)} ${was[1].toFixed(2)}`);
    if (txt === null) { stop(); return true; }
    const m = txt.trim().split(/[\s;]+/).map((x) => +x.replace(',', '.'));
    if (m.length !== 2 || !m.every(Number.isFinite)) { toast(t('pdf.badCoords')); return true; }
    pts.push([pdfPt, m]);
    if (pts.length < 2) { toast(t('pdf.pick', { n: 2 }), true); return true; }
    stop();
    const aff = affineFrom2(pts[0][0], pts[1][0], pts[0][1], pts[1][1]);
    if (!aff) { toast(t('pdf.badCoords')); return true; }
    setPdfPlacement(d, aff);
    renderModels();
    projects.touch?.();
    toast(t('pdf.placed', { s: fmtNum(Math.round(similarityParts(aff, pdfPt).s / PT)) }), true);
    return true;
  };
  window.addEventListener('keydown', onKey, true);
  toast(t('pdf.pick', { n: 1 }), true);
}

/** The placement rows of a PDF drawing's card: scale 1:N, rotation, the map point of the page centre, two points. */
function pdfRows(d) {
  const p = d.data.pdf, c = centreOf(p.view), { s, rot, at } = similarityParts(p.aff, c);
  const num = (v, step, title) => h('input', { type: 'number', step, class: 'num-sm', value: String(v), title });
  const scale = num(Math.round(s / PT), '50', t('pdf.scaleTitle'));
  const turn = num(+(rot * 180 / Math.PI).toFixed(3), '0.1', t('pdf.rotTitle'));
  const e = num(+at[0].toFixed(2), '1', t('pdf.centreTitle')), n = num(+at[1].toFixed(2), '1', t('pdf.centreTitle'));
  for (const [x, ph] of [[e, 'E'], [n, 'N']]) { x.placeholder = ph; x.style.width = '10em'; }
  const apply = () => {
    if (!(+scale.value > 0) || ![turn, e, n].every((x) => x.value !== '' && Number.isFinite(+x.value))) return;
    setPdfPlacement(d, affineOf(+scale.value * PT, +turn.value * Math.PI / 180, c, [+e.value, +n.value]));
    renderModels();
    projects.touch?.();
  };
  for (const x of [scale, turn, e, n]) x.addEventListener('change', apply);
  return [
    h('div', { class: 'card-row' }, h('label', { text: t('pdf.scale') }), h('span', { class: 'muted', text: '1 :' }), scale),
    h('div', { class: 'card-row' }, h('label', { text: t('pdf.rotation') }), turn, h('span', { class: 'muted', text: '°' })),
    h('div', { class: 'card-row' }, h('label', { text: t('pdf.centre') }), e),
    h('div', { class: 'card-row' }, h('label'), n),
    h('div', { class: 'card-btns' }, h('button', { class: 'btn sm', title: t('pdf.twoPointsTitle'), onclick: () => pdfTwoPoints(d), text: t('pdf.twoPoints') })),
  ];
}

export function removeDrawing(d, { quiet = false } = {}) {
  d.dispose();
  drawings.splice(drawings.indexOf(d), 1);
  projects.drawings?.delete(d);
  if (!quiet) { afterModelsChanged(); projects.touch?.(); }
}

// a model opened or removed, a coordinate system chosen: the drawings are placed again
const replace = () => { for (const d of drawings) d.build(); };
viewer.addEventListener('crschanged', replace);
viewer.addEventListener('modelremoved', () => setTimeout(replace, 0));
viewer.addEventListener('modelmoved', (e) => { if (e.model?.terrain) for (const d of drawings) if (d.ortho) d.build(); }); // the drape follows the terrain

let lastModels = 0;
/** Called after models change: a drawing opened before the models is placed again with them. */
export function drawingsAfterModels() {
  if (viewer.models.length !== lastModels) { lastModels = viewer.models.length; replace(); }
}

export function cadCard(d) {
  if (d.ortho) return orthoCard(d);
  const open = d.cardOpen ?? true;
  const vis = h('input', { type: 'checkbox', title: t('models.visible'), checked: d.visible });
  vis.addEventListener('change', () => { d.setVisible(vis.checked); renderModels(); projects.touch?.(); });
  const unit = h('select', { title: t('cad.unitTitle') }, [['1', 'm'], ['0.001', 'mm'], ['0.01', 'cm'], ['0.3048', 'ft']].map(([v, l]) => h('option', { value: v, text: l, selected: Math.abs(+v - d.unit) < 1e-9 })));
  unit.addEventListener('change', () => { d.setUnit(+unit.value); renderModels(); projects.touch?.(); });
  const top = h('input', { type: 'checkbox', checked: d.onTop });
  top.addEventListener('change', () => { d.setOnTop(top.checked); projects.touch?.(); });
  const opacity = h('input', { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(d.opacity), title: t('models.transparency') });
  const opVal = h('span', { class: 'muted', text: `${Math.round(d.opacity * 100)} %` });
  opacity.addEventListener('input', () => { d.setOpacity(+opacity.value); opVal.textContent = `${Math.round(+opacity.value * 100)} %`; });
  opacity.addEventListener('change', () => projects.touch?.());
  const level = h('input', { type: 'number', step: '0.1', class: 'num-sm', value: d.levelShown !== null && d.levelShown !== undefined ? String(Math.round(d.levelShown * 100) / 100) : '', title: t('cad.levelTitle') });
  level.addEventListener('change', () => { d.setLevel(level.value === '' ? null : +level.value); projects.touch?.(); });
  const layers = h('div', { class: 'pc-classes cad-layers' }, d.layers.map((l, i) => {
    const cb = h('input', { type: 'checkbox', checked: l.on });
    cb.addEventListener('change', () => { d.setLayer(i, cb.checked); projects.touch?.(); });
    const sw = h('span', { class: 'pc-swatch' }); sw.style.background = `#${l.color.toString(16).padStart(6, '0')}`;
    return h('label', { class: 'pc-class', title: l.name }, cb, sw, h('span', { text: l.name }), h('span', { class: 'muted', text: fmtNum(l.n + l.texts) }));
  }));
  const allLayers = (on) => { d.layers.forEach((_, i) => d.setLayer(i, on)); renderModels(); projects.touch?.(); };
  return h('div', { class: `card model-card cad-card${open ? ' open' : ''}${d.visible ? '' : ' off'}`, 'data-uid': String(d.uid) },
    h('div', { class: 'card-head' },
      h('button', { class: `mg-caret${open ? ' open' : ''}`, 'aria-expanded': String(open), 'aria-label': t('models.details'), onclick: () => { d.cardOpen = !open; renderModels(); } }),
      vis, h('span', { class: 'pc-icon', 'aria-hidden': 'true', html: ICONS.drawing }),
      h('span', { class: 'card-title' }, h('span', { class: 'card-name', title: d.name, text: d.name }),
        h('span', { class: 'card-file muted', text: t('cad.meta', { n: fmtNum(d.data.segments), layers: d.layers.length }) }))),
    open ? h('div', { class: 'card-body' },
      h('div', { class: 'card-meta', text: t(`cad.place.${d.placement}`) }),
      d.data.texts.length > d.textsShown ? h('div', { class: 'card-meta', text: t('cad.textsCut', { n: fmtNum(d.textsShown), total: fmtNum(d.data.texts.length) }) }) : null,
      h('div', { class: 'card-row' }, h('label', { text: t('cad.unit') }), unit),
      d.flat ? h('div', { class: 'card-row' }, h('label', { text: t('cad.level') }), level, h('span', { class: 'muted', text: 'm' })) : null,
      h('label', { class: 'card-row check', title: t('cad.onTopTitle') }, top, h('span', { text: t('cad.onTop') })),
      h('div', { class: 'card-row cad-opacity' }, h('label', { text: t('models.transparency') }), opacity, opVal),
      h('div', { class: 'card-row' }, h('label', { text: t('cad.layers') }),
        h('button', { class: 'link', text: t('cad.allOn'), onclick: () => allLayers(true) }), h('button', { class: 'link', text: t('cad.allOff'), onclick: () => allLayers(false) })),
      layers,
      h('div', { class: 'card-btns' },
        h('button', { class: 'btn sm', onclick: () => { const b = d.getBox(); if (!b.isEmpty()) viewer.fitBox(b); }, text: t('models.zoom') }),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm(t('cad.removeConfirm', { name: d.name }))) removeDrawing(d); }, text: t('models.remove') }))) : null);
}


function orthoCard(d) {
  const open = d.cardOpen ?? true;
  const vis = h('input', { type: 'checkbox', title: t('models.visible'), checked: d.visible });
  vis.addEventListener('change', () => { d.setVisible(vis.checked); renderModels(); projects.touch?.(); });
  const level = h('input', { type: 'number', step: '0.1', class: 'num-sm', value: Number.isFinite(d.levelShown) ? String(Math.round(d.levelShown * 100) / 100) : '', title: t(d.groupName ? 'ortho.levelGroupTitle' : 'ortho.levelTitle') });
  level.addEventListener('change', () => { for (const x of orthoGroup(d)) x.setLevel(level.value === '' ? null : +level.value); renderModels(); projects.touch?.(); });
  const opacity = h('input', { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(d.opacity), title: t(d.groupName ? 'ortho.opacityGroupTitle' : 'models.transparency') });
  const opVal = h('span', { class: 'muted', text: `${Math.round(d.opacity * 100)} %` });
  opacity.addEventListener('input', () => { for (const x of orthoGroup(d)) x.setOpacity(+opacity.value); opVal.textContent = `${Math.round(+opacity.value * 100)} %`; });
  opacity.addEventListener('change', () => { renderModels(); projects.touch?.(); });
  const groupSel = h('select', { title: t('mg.group') },
    h('option', { value: '', text: t('mg.none') }),
    orthoGroupNames().map((g) => h('option', { value: g, text: g, selected: g === d.groupName })),
    h('option', { value: '__new', text: t('mg.newOption') }));
  groupSel.addEventListener('change', () => groupOrthophotos([d], groupSel.value === '__new' ? newOrthoGroupName() : groupSel.value || null));
  const drape = h('input', { type: 'checkbox', checked: d.drape });
  drape.addEventListener('change', () => { for (const x of orthoGroup(d)) x.setDrape(drape.checked); renderModels(); projects.touch?.(); });
  return h('div', { class: `card model-card cad-card ortho-card${open ? ' open' : ''}${d.visible ? '' : ' off'}`, 'data-uid': String(d.uid) },
    h('div', { class: 'card-head' },
      h('button', { class: `mg-caret${open ? ' open' : ''}`, 'aria-expanded': String(open), 'aria-label': t('models.details'), onclick: () => { d.cardOpen = !open; renderModels(); } }),
      vis, h('span', { class: 'pc-icon', 'aria-hidden': 'true', html: ICONS.drawing }),
      h('span', { class: 'card-title' }, h('span', { class: 'card-name', title: d.name, text: d.name }),
        h('span', { class: 'card-file muted', text: (d.pdf ? t('pdf.meta', { w: fmtNum(d.data.W), h: fmtNum(d.data.H), s: fmtNum(Math.round(similarityParts(d.data.pdf.aff, [0, 0]).s / PT)) }) : t('ortho.meta', { w: fmtNum(d.data.W), h: fmtNum(d.data.H), c: fmtNum(+d.data.cell.toFixed(3)) })) + (d.groupName ? ` · ${d.groupName}` : '') }))),
    open ? h('div', { class: 'card-body' },
      h('div', { class: 'card-meta', text: d.pdf ? t(`pdf.how.${d.data.pdf.how}`, { n: d.data.pdf.n }) : t(`cad.place.${d.placement}`) }),
      d.pdf ? pdfRows(d) : null,
      h('div', { class: 'card-row' }, h('label', { text: t('mg.group') }), groupSel),
      h('label', { class: 'card-row check', title: t('ortho.drapeTitle') }, drape, h('span', { text: t('ortho.drape') })),
      d.drapes.length ? null : h('div', { class: 'card-row' }, h('label', { text: t('cad.level') }), level, h('span', { class: 'muted', text: 'm' })),
      h('div', { class: 'card-row' }, h('label', { text: t('models.transparency') }), opacity, opVal),
      h('div', { class: 'card-btns' },
        h('button', { class: 'btn sm', onclick: () => { const b = d.getBox(); if (!b.isEmpty()) viewer.fitBox(b); }, text: t('models.zoom') }),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm(t('cad.removeConfirm', { name: d.name }))) removeDrawing(d); }, text: t('models.remove') }))) : null);
}
