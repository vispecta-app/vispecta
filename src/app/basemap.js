// Base map (web tiles: Sentinel-2 or OpenStreetMap, with OpenRailwayMap over it): the dialog, the
// picture over the models' area, and the credit line in the view. The picture is an Orthophoto, so it
// gets the card, height, opacity and draping of one. Tiles are fetched only when the user asks.
import * as THREE from 'three';
import { t, fmtNum } from '../i18n.js';
import { BASEMAPS, RAILWAY, RAILWAY_STYLES, tileBlock, drawBlock } from '../basemap.js';
import { Orthophoto, orthoMaxSize } from '../orthophoto.js';
import { converter } from '../crs.js';
import { $, h, toast, viewer, withLoading } from './core.js';
import { drawings } from './cad.js';
import { afterModelsChanged } from './files.js';

export function openBasemapDialog() {
  const style = $('#bm-style');
  const keep = style.value || 'standard'; // labelled again on each opening: the language may have changed
  style.replaceChildren(...RAILWAY_STYLES.map((s) => h('option', { value: s, text: t(`bm.style.${s}`), selected: s === keep })));
  $('#basemap-dialog').showModal();
}

/** The map system of the view and the models' area in it [e0, n0, e1, n1], or a reason it has none. */
function modelArea() {
  const box = viewer.sceneBox({ visibleOnly: false });
  if (box.isEmpty()) return { error: 'bm.noModels' };
  const mm = viewer.mapModel();
  const crs = viewer.projectCrs || mm?.crs || mm?.georef?.map?.crs || null;
  const toIfc = viewer.mapToIfcMatrix();
  if (!crs || !toIfc) return { error: 'bm.noCrs' };
  const toMap = toIfc.clone().invert();
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) {
    const p = viewer.toIfc(new THREE.Vector3(x, box.min.y, z)).applyMatrix4(toMap);
    e0 = Math.min(e0, p.x); n0 = Math.min(n0, p.y); e1 = Math.max(e1, p.x); n1 = Math.max(n1, p.y);
  }
  // a margin round the models, at least 100 m
  const m = Math.max(100, 0.15 * Math.max(e1 - e0, n1 - n0));
  return { crs, area: [e0 - m, n0 - m, e1 + m, n1 + m] };
}

async function getTile(url) {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) return null;
  return createImageBitmap(await r.blob());
}

export async function addBasemap() {
  const base = $('#bm-base').value, rail = $('#bm-rail').checked, style = $('#bm-style').value;
  $('#basemap-dialog').close();
  if (!BASEMAPS[base] && !rail) return;
  const { crs, area, error } = modelArea();
  if (error) return toast(t(error));
  const to3857 = converter(crs, 'EPSG:3857'), back = converter('EPSG:3857', crs);
  if (!to3857) return toast(t('bm.noCrs'));
  const pts = [[area[0], area[1]], [area[2], area[1]], [area[2], area[3]], [area[0], area[3]]].map(([e, n]) => to3857(e, n));
  const merc = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  const used = drawings.reduce((n, d) => n + (d.ortho ? d.data.w * d.data.h : 0), 0);
  const maxPx = orthoMaxSize(used, viewer.renderer?.capabilities?.maxTextureSize || 4096);
  const layers = [...(BASEMAPS[base] ? [BASEMAPS[base]] : []), ...(rail ? [{ ...RAILWAY, style }] : [])];
  const block = tileBlock(merc, { maxZoom: Math.min(...layers.map((l) => l.maxZoom)), maxPx });
  const names = layers.map((l) => l.name).join(' + ');
  try {
    const canvas = document.createElement('canvas');
    canvas.width = block.nx * 256; canvas.height = block.ny * 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const failed = await withLoading((progress) => drawBlock(block, layers, getTile, ctx, (f) => progress(t('bm.loading', { name: names }), f)));
    const n = block.nx * block.ny;
    if (failed.every((f) => f === n)) throw new Error(t('bm.allFailed'));
    failed.forEach((f, i) => { if (f) toast(t('bm.someFailed', { name: layers[i].name, n: fmtNum(f), total: fmtNum(n) })); });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // shortcut: the 4 corners are converted and the picture is stretched linearly between them (under 1 m off over a few km); cut it in strips if larger areas are needed
    const corners = block.corners.map(([x, y]) => back(x, y));
    const cell = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / canvas.width;
    const data = { rgba: img.data, w: canvas.width, h: canvas.height, W: canvas.width, H: canvas.height, corners, cell, crs: viewer.projectCrs ? crs : null, alpha: !BASEMAPS[base] };
    // shortcut: a base map is not kept in saved projects (it has no file); store the choice and fetch again if asked for
    const d = new Orthophoto(viewer, `${t('bm.name')}: ${names}`, data);
    d.basemap = true;
    d.attribution = layers.flatMap((l) => l.attribution);
    const setVisible = d.setVisible.bind(d), dispose = d.dispose.bind(d);
    d.setVisible = (b) => { setVisible(b); updateCredits(); };
    d.dispose = () => { dispose(); setTimeout(updateCredits, 0); };
    drawings.push(d);
    updateCredits();
    toast(t('bm.loaded', { name: names, c: fmtNum(+cell.toFixed(2)), z: block.z }), true);
  } catch (e) {
    console.error(e);
    toast(t('bm.failed', { name: names, error: e.message || e }));
  }
  afterModelsChanged();
}

/** The sources of the base maps shown, in the corner of the view (their licences ask for it). */
function updateCredits() {
  let el = $('#map-credit');
  const lines = [...new Set(drawings.filter((d) => d.basemap && d.visible && drawings.includes(d)).flatMap((d) => d.attribution))];
  if (!lines.length) { el?.remove(); return; }
  if (!el) { el = h('div', { id: 'map-credit', class: 'map-credit' }); $('#viewport').append(el); }
  el.textContent = lines.join(' · ');
}
