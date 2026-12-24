// Drawing sheets (#338): the dialog. A sheet holds drawings of sections (linked to the section plane, cut again
// at every export) and 3D views as pictures, laid out on one paper with a title block; saved in the project.
import { t } from '../i18n.js';
import { drawingForm, SCALES } from '../drawing.js';
import { TITLE_BLOCKS, parseTitleBlocks, scalesText, sheetLayout, sheetPdf, titleBlocksJson } from '../sheets.js';
import { $, download, h, toast, viewer, withLoading } from './core.js';
import { cutFor, drawingOpts, editKey, indexFor, planeLabel } from './drawing.js';
import { projects, views } from '../main.js';
import { today } from '../format.js';

const BLOCKS_KEY = 'vispecta.titleBlocks';
export const sheets = [];
export let userBlocks = [];
try { userBlocks = parseTitleBlocks(localStorage.getItem(BLOCKS_KEY) || '[]'); } catch { userBlocks = []; }
let cur = null; // the sheet shown in the dialog
const cache = new Map(); // item -> its section, while the dialog is open

const LABELS = () => ({ project: t('prof.tb.project'), number: t('prof.tb.number'), rev: t('prof.tb.rev'), drawn: t('prof.tb.drawn'),
  title: t('sht.f.title'), date: t('sht.f.date'), scale: t('psh.scale'), checked: t('sht.f.checked') });
const allBlocks = () => [...TITLE_BLOCKS, ...userBlocks];
const blockOf = (s) => allBlocks().find((b) => b.name === s.block) || TITLE_BLOCKS[0];
const touch = () => projects.touch?.();
function saveBlocks() {
  try { localStorage.setItem(BLOCKS_KEY, titleBlocksJson(userBlocks)); } catch { /* ignore */ }
  touch();
}

/** The section plane of an item: the same plane, else (after a reload, or a view that made the planes again) one in the same place. */
function planeOf(it) {
  const p = viewer.planes.find((q) => q.id === it.plane) || viewer.planes.find((q) => editKey(q) === it.key);
  if (p) { it.plane = p.id; it.key = editKey(p); }
  return p || null;
}
function sectionOf(it) {
  if (!cache.has(it)) { const p = planeOf(it); cache.set(it, p ? cutFor(p) : null); }
  return cache.get(it);
}
/** {w, h} in mm on the paper, or null when the section is gone or empty. */
function sizeOf(it) {
  if (it.kind === 'view') return { w: it.w, h: it.w / it.aspect };
  const s = sectionOf(it);
  if (!s?.layers.size) return null;
  const b = s.bounds, pad = 6 + (s.padTopMm || 0) + (s.padBottomMm || 0);
  return { w: ((b.maxX - b.minX) * 1000) / it.scale + 6, h: ((b.maxY - b.minY) * 1000) / it.scale + pad };
}
const caption = (it) => (it.kind === 'section' ? `${it.caption} · 1:${it.scale}` : it.caption);

/** The current 3D view as a JPEG picture (at most 1600 px wide). */
function pictureNow() {
  const src = viewer.renderer.domElement, w = Math.min(1600, src.width), hh = Math.round((src.height / src.width) * w);
  viewer.renderFrame({ still: true });
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const g = c.getContext('2d');
  if (!viewer.paintBackground(g, w, hh)) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, hh); }
  g.drawImage(src, 0, 0, w, hh);
  return { img: c.toDataURL('image/jpeg', 0.85), aspect: w / hh, px: [w, hh] };
}
const jpegOf = (it) => {
  const bin = atob(it.img.split(',')[1]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, width: it.px[0], height: it.px[1] };
};

export function openSheets() {
  cache.clear();
  if (!sheets.length) newSheet();
  cur = sheets.includes(cur) ? cur : sheets[0];
  render();
  $('#sheets-dialog').open || $('#sheets-dialog').showModal();
}

function newSheet() {
  cur = { name: `${t('sht.sheet')} ${sheets.length + 1}`, paper: 'A3', orient: 'landscape', block: TITLE_BLOCKS[0].name, values: {}, items: [] };
  sheets.push(cur);
  touch();
}

function render() {
  $('#sht-sel').replaceChildren(...sheets.map((s, i) => h('option', { value: String(i), text: s.name })));
  $('#sht-sel').value = String(sheets.indexOf(cur));
  $('#sht-name').value = cur.name;
  $('#sht-paper').value = cur.paper;
  $('#sht-orient').value = cur.orient;
  $('#sht-block').replaceChildren(...allBlocks().map((b) => h('option', { value: b.name, text: b.name })));
  $('#sht-block').value = blockOf(cur).name;
  const labels = LABELS();
  $('#sht-fields').replaceChildren(...blockOf(cur).cells.filter((c) => c.field && c.field !== 'scale' && c.field !== 'title').map((c) =>
    h('label', { class: 'field' }, h('span', { text: c.label ?? labels[c.field] ?? c.field }),
      h('input', { type: 'text', value: cur.values[c.field] || '', placeholder: c.field === 'date' ? today() : null, 'data-field': c.field,
        onchange: (e) => { cur.values[c.field] = e.target.value; touch(); } }))));
  // the planes to add, and the views
  const planes = viewer.planes.filter((p) => p.enabled);
  $('#sht-add-plane').replaceChildren(...planes.map((p, i) => h('option', { value: String(p.id), text: planeLabel(p, i) })));
  $('#sht-add-section').disabled = !planes.length;
  $('#sht-add-view').replaceChildren(h('option', { value: '', text: t('sht.viewNow') }), ...views.views.map((v) => h('option', { value: v.id, text: v.name })));
  renderItems();
}

function renderItems() {
  const scaleSel = (it) => {
    const s = h('select', { 'aria-label': t('psh.scale'), onchange: (e) => { it.scale = +e.target.value; touch(); renderPreview(); } }, ...SCALES.map((sc) => h('option', { value: String(sc), text: `1:${sc}` })));
    s.value = String(it.scale);
    return s;
  };
  const rows = cur.items.map((it, i) => {
    const gone = it.kind === 'section' && !planeOf(it);
    return h('tr', {},
      h('td', { text: it.kind === 'section' ? t('sht.kindSection') : t('sht.kindView') }),
      h('td', {}, h('input', { type: 'text', value: it.caption, 'aria-label': t('sht.caption'), onchange: (e) => { it.caption = e.target.value; touch(); } })),
      h('td', {}, it.kind === 'section' ? scaleSel(it)
        : h('input', { type: 'number', min: '20', max: '1000', step: '5', value: String(it.w), 'aria-label': t('sht.width'), onchange: (e) => { it.w = Math.min(1000, Math.max(20, +e.target.value || 120)); touch(); renderPreview(); } })),
      h('td', { class: gone ? 'warn' : 'muted small', text: gone ? t('sht.gone') : '' }),
      h('td', {}, h('button', { type: 'button', class: 'btn sm', text: '✕', title: t('sht.remove'), 'aria-label': t('sht.remove'), onclick: () => { cur.items.splice(i, 1); touch(); renderItems(); } })));
  });
  $('#sht-items').replaceChildren(h('tr', {}, ...['sht.kind', 'sht.caption', 'sht.size', '', ''].map((k) => h('th', { text: k ? t(k) : '' }))), ...rows);
  renderPreview();
}

/** The sheet's layout as a small picture: the paper, the frames of the items and the title block. */
function renderPreview() {
  const block = blockOf(cur), sized = cur.items.map(sizeOf).filter(Boolean);
  const lay = sheetLayout(cur, sized, block), NS = 'http://www.w3.org/2000/svg';
  const svg = $('#sht-preview');
  svg.setAttribute('viewBox', `0 0 ${lay.W} ${lay.H}`);
  const el = (tag, a) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
  svg.replaceChildren(el('rect', { x: 0, y: 0, width: lay.W, height: lay.H, fill: '#fff' }),
    el('rect', { x: lay.frame[0], y: lay.frame[1], width: lay.frame[2], height: lay.frame[3], fill: 'none', stroke: '#000', 'stroke-width': 1 }),
    el('rect', { x: lay.block[0], y: lay.block[1], width: block.w, height: block.h, fill: '#eef2f6', stroke: '#000', 'stroke-width': 0.8 }),
    ...sized.map((s, i) => el('rect', { x: lay.items[i].x, y: lay.items[i].y, width: s.w, height: s.h, fill: '#dbe8f7', stroke: '#1f6feb', 'stroke-width': 0.8 })));
  $('#sht-fit').hidden = lay.fits;
}

$('#sht-sel').addEventListener('change', (e) => { cur = sheets[+e.target.value] || cur; render(); });
$('#sht-name').addEventListener('change', (e) => { cur.name = e.target.value.trim() || cur.name; touch(); render(); });
for (const [id, k] of [['#sht-paper', 'paper'], ['#sht-orient', 'orient'], ['#sht-block', 'block']]) {
  $(id).addEventListener('change', (e) => { cur[k] = e.target.value; touch(); render(); });
}
$('#sht-new').addEventListener('click', () => { newSheet(); render(); });
$('#sht-delete').addEventListener('click', () => {
  sheets.splice(sheets.indexOf(cur), 1);
  if (!sheets.length) newSheet();
  cur = sheets[0];
  touch();
  render();
});
$('#sht-add-section').addEventListener('click', () => {
  const p = viewer.planes.find((q) => String(q.id) === $('#sht-add-plane').value);
  if (!p) return;
  const scale = +$('#drw-scale').value || 100;
  cur.items.push({ kind: 'section', plane: p.id, key: editKey(p), scale, caption: planeLabel(p, viewer.planes.indexOf(p)) });
  touch();
  renderItems();
});
$('#sht-add-view-btn').addEventListener('click', () => {
  const v = views.views.find((q) => q.id === $('#sht-add-view').value);
  if (v) { views.apply(v); cache.clear(); } // the saved view is shown, as a click on it in the views panel does
  cur.items.push({ kind: 'view', view: v?.id || null, caption: v?.name || t('sht.view3d'), w: 120, ...pictureNow() });
  touch();
  render();
});

// the title block library (JSON)
$('#sht-blocks-export').addEventListener('click', () => download('title-blocks.vispecta.json', titleBlocksJson(allBlocks()), 'application/json'));
$('#sht-blocks-import').addEventListener('click', () => $('#sht-blocks-file').click());
$('#sht-blocks-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const list = parseTitleBlocks(await file.text());
    // the same name replaces your own block; a built-in one keeps its name, the imported one gets a number
    for (const b of list) {
      if (TITLE_BLOCKS.some((q) => q.name === b.name)) b.name = `${b.name} (2)`;
      const i = userBlocks.findIndex((q) => q.name === b.name);
      if (i >= 0) userBlocks[i] = b; else userBlocks.push(b);
    }
    saveBlocks();
    render();
    toast(t('sht.blocksImported', { n: list.length }), true);
  } catch (err) { toast(t('sht.blocksBad', { error: err.message || err })); }
});

export async function exportSheet() {
  const block = blockOf(cur), opts = drawingOpts();
  if (opts.rules) await indexFor(opts.rules.map);
  let items;
  try {
    items = await withLoading(async (progress) => {
      progress(t('drw.cutting'), 0.3);
      await new Promise((r) => setTimeout(r, 30));
      cache.clear(); // cut again: the drawings follow their sections
      return cur.items.map((it) => {
        if (it.kind === 'view') return { w: it.w, h: it.w / it.aspect, caption: it.caption, jpeg: jpegOf(it) };
        const s = sectionOf(it);
        return s?.layers.size ? { ...drawingForm(s, it.scale, opts), caption: caption(it) } : null;
      }).filter(Boolean);
    });
  } catch (e) { console.error(e); return toast(t('drw.failed', { error: e.message || e })); }
  if (items.length < cur.items.length) toast(t('sht.skipped', { n: cur.items.length - items.length }));
  if (!items.length) return;
  const values = { ...cur.values, title: cur.name, date: cur.values.date || today(), scale: scalesText(cur.items.filter((it) => it.kind === 'section').map((it) => it.scale)) };
  const { bytes, fits } = sheetPdf({ ...cur, title: cur.name }, items, block, values, LABELS());
  if (!fits) toast(t('sht.tooBig'));
  download(`${cur.name.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_') || 'sheet'}.pdf`, bytes, 'application/pdf');
  renderItems();
}

/** For the project file: the sheets, and your own title blocks. */
export const sheetsToJSON = () => (sheets.some((s) => s.items.length) || userBlocks.length ? { sheets, blocks: userBlocks } : undefined);
export function setSheets(x) {
  sheets.length = 0;
  cur = null;
  for (const s of Array.isArray(x?.sheets) ? x.sheets : []) {
    if (!s || typeof s.name !== 'string' || !Array.isArray(s.items)) continue;
    const items = s.items.filter((it) => (it?.kind === 'section' && SCALES.includes(it.scale)) || (it?.kind === 'view' && /^data:image\/jpeg;base64,/.test(it.img) && it.aspect > 0 && it.w > 0 && it.px?.[0] > 0 && it.px?.[1] > 0));
    sheets.push({ name: s.name, paper: s.paper || 'A3', orient: s.orient === 'portrait' ? 'portrait' : 'landscape', block: String(s.block || ''), values: { ...s.values }, items: items.map((it) => ({ ...it, caption: String(it.caption ?? '') })) });
  }
  // the project's title blocks join the ones in this browser
  try {
    for (const b of x?.blocks?.length ? parseTitleBlocks(JSON.stringify(x.blocks)) : []) if (!userBlocks.some((q) => q.name === b.name)) userBlocks.push(b);
  } catch { /* none usable */ }
}
