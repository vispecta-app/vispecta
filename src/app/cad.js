// DWG / DXF drawings as a 2D base (#135): opening, the card in the model browser (layers, unit,
// level, on top), and keeping them in place when models come and go.
import { t, fmtNum } from '../i18n.js';
import { CadDrawing, readCad } from '../cad.js';
import { Orthophoto, orthoMaxSize } from '../orthophoto.js';
import { runTerrainWorker } from './terrain.js';
import { ICONS, h, toast, viewer, withLoading } from './core.js';
import { crsFromRules } from './crs.js';
import { renderModels } from './browser.js';
import { projects } from '../main.js';
import { afterModelsChanged } from './files.js';

export const CAD_FILE = /\.(dwg|dxf)$/i;
export const drawings = [];
viewer.drawings = drawings;

/** offerGroup: several orthophotos opened together may be put in a group of their own. */
export async function openCadFiles(files, { offerGroup = false } = {}) {
  const before = new Set(drawings);
  for (const file of files) {
    if (/\.tiff?$/i.test(file.name)) { await openOrthophoto(file); continue; }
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
        h('span', { class: 'card-file muted', text: t('ortho.meta', { w: fmtNum(d.data.W), h: fmtNum(d.data.H), c: fmtNum(+d.data.cell.toFixed(3)) }) + (d.groupName ? ` · ${d.groupName}` : '') }))),
    open ? h('div', { class: 'card-body' },
      h('div', { class: 'card-meta', text: t(`cad.place.${d.placement}`) }),
      h('div', { class: 'card-row' }, h('label', { text: t('mg.group') }), groupSel),
      h('label', { class: 'card-row check', title: t('ortho.drapeTitle') }, drape, h('span', { text: t('ortho.drape') })),
      d.drapes.length ? null : h('div', { class: 'card-row' }, h('label', { text: t('cad.level') }), level, h('span', { class: 'muted', text: 'm' })),
      h('div', { class: 'card-row' }, h('label', { text: t('models.transparency') }), opacity, opVal),
      h('div', { class: 'card-btns' },
        h('button', { class: 'btn sm', onclick: () => { const b = d.getBox(); if (!b.isEmpty()) viewer.fitBox(b); }, text: t('models.zoom') }),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm(t('cad.removeConfirm', { name: d.name }))) removeDrawing(d); }, text: t('models.remove') }))) : null);
}
