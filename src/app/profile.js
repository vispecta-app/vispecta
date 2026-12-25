// Along a path (#63, moved out of main.js): the longitudinal profile, the cross section series
// and driving along an alignment.
import { t, fmtNum } from '../i18n.js';
import { heightAt, formatStation, parseStation, stationAt, sAtStation, stationMarks, verticalElements } from '../alignment.js';
import { computeSection, computeProfile, setProfileBands, layout, seriesBounds, toSvg, toPdfPages, toDxf, renderBackground, profileSheets, withTileLines } from '../drawing.js';
import { $, $$, download, h, markInvalid, toast, viewer, withLoading } from './core.js';
import { annotOptions, dimOptions, dxfOptions, projOptions } from './drawing.js';
import { paperOf, tileIds, wireTiles } from './tiles.js';
import { allAlignments, alnLabel, renderPlanes, secViewer, sectionLetter, setStationPlane } from './sections.js';
import { hasScene, streamAlong } from './clouds.js';
import { today } from '../format.js';
import { zipSync, strToU8 } from 'fflate';
import { openSetsDialog, setsFor, stationSets } from './stationsets.js';
import { SectionViewer } from '../secview.js';
import { openTracker, tracker } from './station.js';
import { BAND_GROUPS, BAND_KEYS, profileBands } from '../profilebands.js';
import { NOTE_KINDS, noteAt, noteKey, notesFromJSON, profileNoteMarks } from '../profilenotes.js';
import { ANNOT_COLORS } from '../annotations.js';
import { projects } from '../main.js';

// ------------------------------------------------------------------ longitudinal profile
let profileResult = null; // {section, info, opts}

/** Station of a path as text (km+m for alignments, metres along for drawn lines too). */
const fmtSt = (st) => formatStation(st);

export function openProfileDialog(select = null) {
  const list = allAlignments();
  if (!hasScene()) return toast(t('msg.loadFirst'));
  const sel = $('#prof-path');
  const prev = select || list[+sel.value] || null;
  sel.replaceChildren(...list.map((a, i) => h('option', { value: String(i), text: alnLabel(a) })));
  if (!list.length) sel.append(h('option', { value: '', text: t('prof.noPath') }));
  const idx = prev ? list.indexOf(prev) : 0;
  sel.value = String(Math.max(0, idx));
  profilePathChanged();
  $('#profile-dialog').open || $('#profile-dialog').showModal();
}

export function profilePath() { return allAlignments()[+$('#prof-path').value] || null; }

function profilePathChanged() {
  const al = profilePath();
  $('#prof-remove-line').hidden = !al?.drawn;
  if (!al) return;
  $('#prof-from').value = fmtSt(stationAt(al, 0));
  $('#prof-to').value = fmtSt(stationAt(al, al.length));
  // a drawn line usually has no profile of its own worth exaggerating much
  $('#prof-exag').value = al.drawn ? '1' : $('#prof-exag').value;
  $('#prof-preview').replaceChildren(h('p', { class: 'muted small', text: t('prof.previewHint') }));
  profileResult = null;
}
$('#prof-path').addEventListener('change', profilePathChanged);

/** The path, stations from–to and exaggeration of the dialog; null (with a message) when they are not valid. */
function profileRange() {
  const al = profilePath();
  if (!al) { toast(t('prof.noPath')); return null; }
  const from = parseStation($('#prof-from').value), to = parseStation($('#prof-to').value);
  if (from === null || to === null) {
    for (const [v, id] of [[from, '#prof-from'], [to, '#prof-to']]) if (v === null) markInvalid($(id));
    toast(t('st.bad', { v: from === null ? $('#prof-from').value : $('#prof-to').value })); return null;
  }
  const fixed = fixedScale();
  return { al, from, to, exag: fixed ? fixed.h / fixed.v : +$('#prof-exag').value || 1 };
}

// scale, sheets and title block (#294): remembered in this browser
const SHEET_KEY = 'vispecta.profSheet';
const SHEET_IDS = { h: '#prof-hscale', v: '#prof-vscale', overlap: '#prof-overlap', project: '#prof-tb-project', number: '#prof-tb-number', rev: '#prof-tb-rev', drawn: '#prof-tb-drawn',
  paper: '#prof-paper', ...Object.fromEntries(tileIds('prof').map((x) => [x, `#${x}`])) }; // the paper and A4 tiles too (#314)
const fieldVal = (el) => (el.type === 'checkbox' ? el.checked : el.value);
try {
  const o = JSON.parse(localStorage.getItem(SHEET_KEY) || 'null');
  if (o) for (const [k, id] of Object.entries(SHEET_IDS)) if (o[k] != null) { if ($(id).type === 'checkbox') $(id).checked = o[k] === true; else $(id).value = String(o[k]); }
} catch { /* ignore */ }
if (!$('#prof-paper').value) $('#prof-paper').value = 'A3';
wireTiles('prof');
if (!$('#prof-hscale').value) $('#prof-hscale').value = 'fit';
if (!$('#prof-vscale').value) $('#prof-vscale').value = '100';

/** The horizontal and vertical scale {h, v} (1:h, 1:v) chosen for the drawing; null = fit to one sheet. */
function fixedScale() {
  const h = +$('#prof-hscale').value, v = +$('#prof-vscale').value;
  return h > 0 && v > 0 ? { h, v } : null;
}
function sheetUi() {
  const fixed = !!fixedScale();
  $('#prof-exag').disabled = fixed; // the exaggeration is h / v then
  $('#prof-vscale').disabled = !fixed;
  $('#prof-overlap').disabled = !fixed;
}
sheetUi();
for (const id of Object.values(SHEET_IDS)) {
  $(id).addEventListener('change', () => {
    profileResult = null;
    sheetUi();
    try { localStorage.setItem(SHEET_KEY, JSON.stringify(Object.fromEntries(Object.entries(SHEET_IDS).map(([k, i]) => [k, fieldVal($(i))])))); } catch { /* ignore */ }
  });
}

/** The filled-in fields of the title block [{label, value}], with the sheet number when there are several. */
function titleFields(i = 0, n = 1) {
  const out = ['project', 'number', 'rev', 'drawn'].map((k) => ({ label: t(`prof.tb.${k}`), value: $(SHEET_IDS[k]).value.trim() })).filter((f) => f.value);
  if (n > 1) out.push({ label: t('prof.tb.sheet'), value: `${i + 1} / ${n}` });
  return out;
}

function profileOpts() {
  const colors = $('#prof-colors').value, fields = titleFields();
  return { paper: paperOf('prof'), scale: 'fit', fill: $('#prof-fill').checked, mono: colors === 'mono', colors, ...(fields.length ? { fields } : {}) };
}

function profileInfo(al, from, to, exag, n) {
  return {
    title: `${t('prof.drawingTitle')} ${fmtSt(Math.min(from, to))} – ${fmtSt(Math.max(from, to))}`,
    subtitle: `${al.name} · ${t('prof.exagText', { n: exag })} · ${t('prof.nElements', { n: fmtNum(n) })} · ${viewer.models.filter((m) => m.visible).map((m) => m.name).join(', ')}`,
    date: today(),
    exag,
  };
}

/** The vertical geometry of an alignment labelled in the profile (#292); nothing for a drawn line. */
const verticalOpts = (al) => (al.vertical?.length ? { vertical: verticalElements(al), labels: { vpi: t('prof.vpi'), tp: t('prof.tp') } } : {});

// what the profile shows (#293, #296): a layer list built from BAND_GROUPS, in groups that switch together,
// with a filter and all / none; each option on or off, remembered in this browser (same key and shape as the
// old checkboxes, so earlier settings still apply; options missing there get their default)
const BANDS_KEY = 'vispecta.profBands';
const bandBox = (k) => $(`#prof-band-${k}`);
{
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(BANDS_KEY) || 'null'); } catch { /* ignore */ }
  const list = $('#prof-layers-list');
  for (const g of BAND_GROUPS) {
    const all = h('input', { type: 'checkbox', class: 'prof-group-box', 'data-group': g.key });
    const items = g.bands.map((b) => h('label', { class: 'chk prof-layer', 'data-key': b.key },
      h('input', { type: 'checkbox', id: `prof-band-${b.key}`, checked: (saved && b.key in saved ? !!saved[b.key] : b.def !== false) || null }), ' ',
      h('span', { 'data-i18n': `prof.band.${b.key}`, text: t(`prof.band.${b.key}`) })));
    list.append(h('fieldset', { class: 'prof-group', 'data-group': g.key },
      h('legend', {}, h('label', { class: 'chk' }, all, ' ', h('span', { 'data-i18n': `prof.group.${g.key}`, text: t(`prof.group.${g.key}`) }))),
      h('div', { class: 'prof-group-items' }, items)));
    all.addEventListener('change', () => setBands(g.bands.map((b) => b.key), all.checked));
  }
}
const bandsOn = () => Object.fromEntries(BAND_KEYS.map((k) => [k, bandBox(k).checked]));
/** The count in the summary and the state of each group box (mixed when only some of its options are on). */
function bandsState() {
  const on = bandsOn();
  $('#prof-layers-count').textContent = `${BAND_KEYS.filter((k) => on[k]).length} / ${BAND_KEYS.length}`;
  for (const g of BAND_GROUPS) {
    const box = $(`.prof-group-box[data-group="${g.key}"]`), n = g.bands.filter((b) => on[b.key]).length;
    box.checked = n === g.bands.length;
    box.indeterminate = n > 0 && n < g.bands.length;
  }
}
function bandsChanged() {
  profileResult = null;
  bandsState();
  try { localStorage.setItem(BANDS_KEY, JSON.stringify(bandsOn())); } catch { /* ignore */ }
  if (profViewer?.isOpen) profViewer.update();
}
function setBands(keys, on) {
  for (const k of keys) bandBox(k).checked = on;
  bandsChanged();
}
for (const k of BAND_KEYS) bandBox(k).addEventListener('change', bandsChanged);
// only the options the filter shows, so filtering and then "All" turns on just what was found
const shownBands = () => BAND_KEYS.filter((k) => !bandBox(k).closest('.prof-layer').hidden && !bandBox(k).closest('.prof-group').hidden);
$('#prof-layers-all').addEventListener('click', () => setBands(shownBands(), true));
$('#prof-layers-none').addEventListener('click', () => setBands(shownBands(), false));
$('#prof-layers-filter').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  for (const g of $$('#prof-layers-list .prof-group')) {
    const groupHit = !q || g.querySelector('legend').textContent.toLowerCase().includes(q);
    let any = false;
    for (const it of g.querySelectorAll('.prof-layer')) { it.hidden = !groupHit && !it.textContent.toLowerCase().includes(q); any ||= !it.hidden; }
    g.hidden = !any;
  }
});
bandsState();

// silhouettes of the elements near the path (#296): an option of the layer list with its width beside it
// (±4 m by default); the width, and the on/off of browsers from before the layer list, in vispecta.profSil
const SIL_KEY = 'vispecta.profSil';
{
  const row = bandBox('sil').closest('label');
  Object.assign(row.dataset, { i18nTitle: 'prof.silTitle' });
  row.title = t('prof.silTitle');
  row.append(' ± ', h('input', { id: 'prof-sil-w', class: 'prof-sil-w', type: 'number', min: '0.1', step: 'any', value: '4', 'data-i18n-aria-label': 'prof.silWidth', 'aria-label': t('prof.silWidth') }), ' m');
}
try {
  const o = JSON.parse(localStorage.getItem(SIL_KEY) || 'null');
  if (o?.w > 0) $('#prof-sil-w').value = o.w;
  if (o && 'on' in o && !('sil' in (JSON.parse(localStorage.getItem(BANDS_KEY) || 'null') || {}))) { bandBox('sil').checked = !!o.on; bandsState(); }
} catch { /* ignore */ }
const silWidth = () => (bandBox('sil').checked ? Math.abs(+$('#prof-sil-w').value) || 0 : 0);
$('#prof-sil-w').addEventListener('change', () => {
  try { localStorage.setItem(SIL_KEY, JSON.stringify({ w: +$('#prof-sil-w').value })); } catch { /* ignore */ }
  bandsChanged();
});

/** The profile of a path between distances a and b, with its geometry bands; shared by the dialog and the window. */
function profileSection(al, a, b, exag, zClip = null) {
  const on = bandsOn(), s0 = Math.max(0, Math.min(a, b)), s1 = Math.min(al.length, Math.max(a, b));
  const sec = computeProfile(viewer, al, (s) => heightAt(al, s), { from: s0, to: s1, exag, fmt: fmtSt, designHeight: on.height, zClip, silhouette: silWidth(), ...verticalOpts(al) });
  const labels = Object.fromEntries(BAND_KEYS.map((k) => [k, t(`prof.band.${k}`)]));
  return setProfileBands(sec, profileBands(al, s0, s1, on, { labels, terrainAt: sec.terrainAt }));
}

const elementCount = (section) => { let n = 0; for (const L of section.layers.values()) n += L.elements; return n; };

async function computeProfileNow() {
  const r = profileRange();
  if (!r) return null;
  const { al, from, to, exag } = r;
  const opts = profileOpts();
  let section;
  try {
    section = await withLoading(async (progress) => {
      progress(t('prof.cutting'), 0.3);
      await new Promise((r) => setTimeout(r, 30));
      const sFrom = sAtStation(al, from), sTo = sAtStation(al, to);
      await streamAlong(al, sFrom, sTo); // COPC: the points along the path (#52)
      return profileSection(al, sFrom, sTo, exag);
    });
  } catch (e) { console.error(e); toast(t('drw.failed', { error: e.message || e })); return null; }
  const n = elementCount(section);
  const info = profileInfo(al, from, to, exag, n);
  const sf = sAtStation(al, from), stt = sAtStation(al, to);
  profileResult = { section, info, opts, n, al, s0: Math.max(0, Math.min(sf, stt)), s1: Math.min(al.length, Math.max(sf, stt)) };
  return profileResult;
}

const LABEL_MM = 14; // room left of a sheet for the height labels

/**
 * The drawings of the profile of al between distances s0 and s1: one page fitted to the sheet, or at a
 * fixed horizontal / vertical scale split into sheets with overlap (#294). section: the cut already made
 * and its info (fitted only); only(sheets) -> the one sheet wanted. Pages [{section, lay, info, opts, sheet, n}].
 */
function profilePages(al, s0, s1, exag, { section = null, info = null, only = null } = {}) {
  const opts = profileOpts(), fixed = fixedScale();
  if (!fixed) {
    const sec = section || profileSection(al, s0, s1, exag);
    return [{ section: withNotes(sec, al, s0, s1, exag), lay: layout(sec, opts), info: info || profileInfo(al, stationAt(al, s0), stationAt(al, s1), exag, elementCount(sec)), opts }];
  }
  const sheets = profileSheets(s0, s1, { paper: opts.paper === 'auto' ? 'A3' : opts.paper, scale: fixed.h, overlap: Math.abs(+$('#prof-overlap').value) || 0, labelMm: LABEL_MM });
  const pages = [];
  sheets.forEach((sh, i) => {
    if (only !== null && i !== only(sheets)) return;
    const o = { ...opts, paper: opts.paper === 'auto' ? 'A3' : opts.paper, scale: fixed.h };
    const fields = titleFields(i, sheets.length);
    if (fields.length) o.fields = fields; else delete o.fields;
    // every sheet as long as the first, the profile starting at the same place on each
    const widen = (sec) => { sec.bounds = { ...sec.bounds, minX: sh.a - (LABEL_MM * fixed.h) / 1000, maxX: sh.a + sh.len }; return sec; };
    let sec = widen(profileSection(al, sh.a, sh.b, exag));
    const clipped = !layout(sec, o).fits;
    if (clipped) sec = widen(profileSection(al, sh.a, sh.b, exag, sheetHeights(sec, layout(sec, o), exag)));
    const info = profileInfo(al, stationAt(al, sh.a), stationAt(al, sh.b), exag, elementCount(sec));
    pages.push({ section: withNotes(sec, al, sh.a, sh.b, exag), lay: layout(sec, o), info, opts: o, sheet: i, n: sheets.length, clipped });
  });
  return pages;
}

/** The section with the notes of the path between s0 and s1 added to its marks (#295). */
function withNotes(sec, al, s0, s1, exag) {
  const m = profileNoteMarks(notesOf(al), s0, s1, exag);
  return m.length ? { ...sec, marks: [...sec.marks, ...m] } : sec;
}

/**
 * The heights [lo, hi] that fit on a sheet at its scale, centred on the profile line (else on the cut): a sheet
 * higher than the paper shows the part around the line, the rest of the cut clipped off (#294).
 */
function sheetHeights(sec, lay, exag) {
  const b = sec.bounds, line = sec.marks.find((m) => m.layer === 'PROFILE_LINE')?.line;
  const ys = line?.length ? line.map((p) => p[1]) : [b.minY, b.maxY];
  const zc = (Math.min(...ys) + Math.max(...ys)) / 2 / exag;
  const availMm = lay.H - 2 * lay.margin - lay.title - (sec.padTopMm || 0) - (sec.padBottomMm || 0);
  // the profile adds 6 % above and below the heights and 6 % for the stationing (computeProfile)
  const range = (availMm * lay.scale) / 1000 / exag / (1.12 * 1.06) - 1e-3;
  return [zc - range / 2, zc + range / 2];
}

/** A warning when a sheet is higher than the paper at the vertical scale (and so clipped). */
function checkFits(pages) {
  const bad = pages.find((p) => p.clipped || !p.lay.fits);
  const fixed = fixedScale();
  if (bad && fixed) toast(t('prof.tooHigh', { v: fixed.v, i: (bad.sheet ?? 0) + 1 }));
  else if (bad) toast(t('drw.tooBig', { scale: bad.lay.scale }));
}

export async function showProfile() {
  const r = await computeProfileNow();
  if (!r) return;
  const [pg] = profilePages(r.al, r.s0, r.s1, r.info.exag, { section: r.section, info: r.info, only: () => 0 });
  // as an image, so the page's styles do not touch the drawing
  const box = $('#prof-preview');
  const url = URL.createObjectURL(new Blob([toSvg(pg.section, pg.lay, pg.info, pg.opts)], { type: 'image/svg+xml' }));
  const img = h('img', { src: url, alt: pg.info.title });
  for (const ev of ['load', 'error']) img.addEventListener(ev, () => URL.revokeObjectURL(url), { once: true });
  box.replaceChildren(img);
  if (pg.n > 1) box.prepend(h('p', { class: 'muted small', text: t('prof.sheetsN', { n: pg.n }) }));
  if (!r.n) box.prepend(h('p', { class: 'muted small', text: t('prof.noElements') }));
}

/** Exports the profile of al from s0 to s1: PDF with a page per sheet, SVG / DXF one file (a zip of one per sheet). */
async function exportRange(al, s0, s1, exag, fmt, cut = {}) {
  let pages;
  try {
    pages = await withLoading(async (progress) => {
      progress(t('prof.cutting'), 0.3);
      await new Promise((r) => setTimeout(r, 30));
      return profilePages(al, s0, s1, exag, cut);
    });
  } catch (e) { console.error(e); toast(t('drw.failed', { error: e.message || e })); return; }
  checkFits(pages);
  const clean = (x) => x.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_');
  const file = clean((cut.info || profileInfo(al, stationAt(al, s0), stationAt(al, s1), exag, 0)).title) || 'profile';
  const dx = fmt === 'dxf' ? await dxfOptions() : null;
  const one = (pg) => (fmt === 'dxf' ? toDxf(pg.section, pg.info, { ...(pg.opts.scale !== 'fit' ? { scale: pg.opts.scale } : {}), ...(pg.opts.fields ? { fields: pg.opts.fields } : {}), ...dx }) : toSvg(pg.section, pg.lay, pg.info, pg.opts));
  if (fmt === 'pdf') download(`${file}.pdf`, toPdfPages(pages), 'application/pdf');
  else if (pages.length === 1) download(`${file}.${fmt}`, one(pages[0]), fmt === 'dxf' ? 'application/dxf' : 'image/svg+xml');
  else {
    // one file per sheet, numbered so they sort along the line
    const files = {}, w = String(pages.length).length;
    pages.forEach((pg, i) => { files[`${String(i + 1).padStart(w, '0')}_${clean(pg.info.title)}.${fmt}`] = strToU8(one(pg)); });
    download(`${file}.zip`, zipSync(files, { level: 6 }), 'application/zip');
  }
  if (pages.length > 1) toast(t('prof.sheetsDone', { n: pages.length }), true);
}

export async function exportProfile(fmt) {
  const r = profileResult || (await computeProfileNow());
  if (r) await exportRange(r.al, r.s0, r.s1, r.info.exag, fmt, { section: r.section, info: r.info });
}
for (const id of ['#prof-from', '#prof-to', '#prof-exag', '#prof-colors', '#prof-paper', '#prof-fill', ...tileIds('prof').map((x) => `#${x}`)]) $(id).addEventListener('change', () => { profileResult = null; });

// ------------------------------------------------------------------ profile window (#291)
// The longitudinal profile live in a window like the section window: stations along, real heights up,
// and a cursor that goes with the station marker in 3D. The dialog chooses what is shown and exports.
let profViewer = null;

export async function openProfileViewer() {
  const r = profileRange();
  if (!r) return;
  const { al, from, to, exag } = r;
  const sf = sAtStation(al, from), st = sAtStation(al, to);
  const pv = { al, s0: Math.max(0, Math.min(sf, st)), s1: Math.min(al.length, Math.max(sf, st)), exag, cursor: tracker.al === al ? tracker.s : null };
  try { await streamAlong(al, pv.s0, pv.s1); } catch (e) { console.warn('points along the path', e); } // COPC (#52)
  $('#profile-dialog').close();
  profViewer ||= new SectionViewer({
    t, h, toast,
    container: $('#viewport'),
    winName: 'vispecta-profile',
    planes: () => [profViewer.plane],
    compute: (p) => {
      const sec = profileSection(p.al, p.s0, p.s1, p.exag);
      for (const m of sec.marks) if (m.layer === 'PROFILE_LINE') m.dash = 'solid';
      return sec;
    },
    title: (p) => `${t('prof.drawingTitle')} ${fmtSt(stationAt(p.al, p.s0))} – ${fmtSt(stationAt(p.al, p.s1))} · ${p.al.name}`,
    station: (p) => (p.cursor === null ? '' : fmtSt(stationAt(p.al, p.cursor))),
    step: (p, dir) => moveCursor(p, (p.cursor ?? p.s0) + dir * planeStep()),
    setStation: (p, text, input) => {
      const v = parseStation(text);
      if (v === null) { markInvalid(input); toast(t('st.bad', { v: text })); return false; }
      moveCursor(p, sAtStation(p.al, v, p.cursor));
      return true;
    },
    getStep: () => planeStep(),
    setStep: (v) => { $('#plane-step').value = String(v); $('#plane-step').dispatchEvent(new Event('change')); },
    colors: () => ({ colors: $('#prof-colors').value, fill: $('#prof-fill').checked }),
    hatch: () => $('#plane-hatch').checked,
    // stationing: the grid along in stations (both sides of a jump), with the height of the profile line
    xTicks: (p, x0, x1, step) => stationMarks(p.al, Math.max(x0, p.s0), Math.min(x1, p.s1), step).map(({ s, station }) => {
      const z = $('#prof-band-height').checked ? heightAt(p.al, s) : null;
      return { x: s, text: fmtSt(station), sub: z === null || !Number.isFinite(z) ? undefined : z.toFixed(2) };
    }),
    yText: (p, y) => `${+(y / p.exag).toFixed(3)}`,
    coordText: (p, x, y) => `${t('prof.coord', { st: fmtSt(stationAt(p.al, Math.min(Math.max(x, 0), p.al.length))), z: (y / p.exag).toFixed(3) })} · ${noteMode ? t(`prof.note.hint.${noteMode}${notePending ? '2' : ''}`) : t('prof.measureHint')}`,
    // Shift+click: two points to measure between (#292); a third starts again
    click: (p, x, y, e) => {
      if (noteMode && !e?.shiftKey) return noteClick(p, x, y);
      if (!e?.shiftKey) return moveCursor(p, x);
      p.measure = p.measure?.length === 1 ? [...p.measure, [x, y]] : [[x, y]];
      profViewer.render();
    },
    marks: (p) => {
      const b = profViewer.section?.bounds;
      const out = p.cursor === null || !b ? [] : [{ line: [[p.cursor, b.minY], [p.cursor, b.maxY]], color: '#1c6dd0', dash: 'dash' }];
      out.push(...profileNoteMarks(notesOf(p.al), p.s0, p.s1, p.exag));
      if (notePending) out.push({ text: '+', at: [notePending[0], notePending[1] * p.exag], size: 4, anchor: 'middle', dy: 1.3, color: ANNOT_COLORS[0], live: true });
      const [A, B] = p.measure || [];
      if (A) out.push({ text: '+', at: A, size: 4, anchor: 'middle', dy: 1.3, color: '#d35400', live: true });
      if (B) {
        const ds = B[0] - A[0], dh = (B[1] - A[1]) / p.exag;
        out.push({ line: [A, B], color: '#d35400', dash: 'solid' }, { text: '+', at: B, size: 4, anchor: 'middle', dy: 1.3, color: '#d35400', live: true },
          { text: t('prof.measure', { d: Math.abs(ds).toFixed(2), dh: dh.toFixed(3), g: ds ? ((dh / ds) * 1000).toFixed(2) : '–' }), at: [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], size: 2.6, dy: -2, anchor: 'middle', color: '#d35400', live: true });
      }
      return out;
    },
    // the sheet as it is exported: fitted, from the cut already made; at a scale, the sheet with the cursor (#294)
    sheetSvg: (p) => {
      const sec = profViewer.section;
      if (!sec) return null;
      const fixed = fixedScale();
      const [pg] = fixed ? profilePages(p.al, p.s0, p.s1, windowExag(p), { only: (sh) => sheetAt(sh, p.cursor) }) : profilePages(p.al, p.s0, p.s1, p.exag, { section: sec });
      return pg ? withTileLines(toSvg(pg.section, pg.lay, pg.info, pg.opts), pg.lay) : null;
    },
    // export from the window (#294): with the scale, sheets and title block of the dialog
    exportItems: (p) => [
      ...['pdf', 'svg', 'dxf'].map((f) => ({ text: f.toUpperCase(), title: t('prof.exportFmt', { f: f.toUpperCase() }), fn: () => exportRange(p.al, p.s0, p.s1, windowExag(p), f, fixedScale() ? {} : { section: profViewer.section }) })),
      { text: t('prof.exportSettings'), title: t('prof.exportSettingsTitle'), fn: () => profViewer.ctx.exportDrawing(p) },
    ],
    exportDrawing: (p) => {
      openProfileDialog(p.al);
      $('#prof-from').value = fmtSt(stationAt(p.al, p.s0));
      $('#prof-to').value = fmtSt(stationAt(p.al, p.s1));
      $('#prof-exag').value = String(p.exag);
    },
  });
  if (!profViewer.el.classList.contains('sv-prof')) {
    profViewer.el.classList.add('sv-prof');
    profViewer.expBtn.parentElement.before(noteSelect());
    profViewer.el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && noteMode && !e.target.closest('input')) { e.stopPropagation(); setNoteMode(''); } });
  }
  profViewer.open(pv);
}

// ------------------------------------------------------------------ notes in the profile (#295)
// Texts, arrows and revision clouds at (distance along, real height), per path; saved in the project.
export const profNotes = [];
const notesOf = (al) => { const k = noteKey(al); return profNotes.filter((n) => n.key === k); };
let noteMode = ''; // '' | 'text' | 'arrow' | 'cloud' | 'delete'
let notePending = null; // arrow / cloud: the first point [s, z]
let noteSel = null; // the tool picker in the window's header, made with the window (texts in the language then)
const noteSelect = () => (noteSel = h('select', { class: 'sv-notes', title: t('prof.note.title'), 'aria-label': t('prof.note.title'), onchange: () => setNoteMode(noteSel.value) },
  ...['', ...NOTE_KINDS, 'delete'].map((k) => h('option', { value: k, text: t(`prof.note.${k || 'off'}`) }))));

function setNoteMode(mode) {
  noteMode = mode;
  notePending = null;
  if (noteSel) noteSel.value = mode;
  profViewer?.el.classList.toggle('noting', !!mode);
  profViewer?.render();
}

function notesChanged() {
  projects.touch?.();
  if (!profViewer?.isOpen) return;
  if (profViewer.sheet) profViewer.update(); else profViewer.render();
}

function noteClick(p, x, y) {
  const m = profViewer.svg.getScreenCTM?.(), px = m?.a ? 1 / m.a : profViewer.view.w / (profViewer.body.clientWidth || 1);
  const pt = [Math.min(Math.max(x, p.s0), p.s1), y / p.exag], hit = noteAt(notesOf(p.al), x, y, p.exag, px);
  if (noteMode === 'delete') {
    if (hit) { profNotes.splice(profNotes.indexOf(hit), 1); notesChanged(); }
    return;
  }
  if (noteMode === 'text') {
    if (hit) return editNote(p, hit);
    const it = { key: noteKey(p.al), kind: 'text', pts: [pt], text: '', color: ANNOT_COLORS[0] };
    profNotes.push(it);
    return editNote(p, it);
  }
  // arrow (tail, then head) and cloud (two corners): the text is optional
  if (!notePending) { notePending = pt; profViewer.render(); return; }
  const it = { key: noteKey(p.al), kind: noteMode, pts: [notePending, pt], text: '', color: ANNOT_COLORS[0] };
  notePending = null;
  profNotes.push(it);
  notesChanged();
  editNote(p, it);
}

/** A text box over the window at the note's text: Enter or leaving it keeps the text, Esc drops the change. */
function editNote(p, it) {
  profViewer.body.querySelector('.sv-note-input')?.remove();
  const P = it.kind === 'cloud' ? [Math.min(it.pts[0][0], it.pts[1][0]), Math.max(it.pts[0][1], it.pts[1][1])] : it.pts[0];
  const m = profViewer.svg.getScreenCTM(), r = profViewer.body.getBoundingClientRect();
  const q = new DOMPoint(P[0], -P[1] * p.exag).matrixTransform(m);
  const input = h('input', { type: 'text', class: 'sv-note-input', value: it.text, placeholder: t('prof.note.placeholder'), 'aria-label': t('prof.note.placeholder'), maxlength: '500' });
  Object.assign(input.style, { left: `${q.x - r.left}px`, top: `${q.y - r.top - 26}px` });
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    input.remove();
    if (keep) it.text = input.value.trim();
    if (it.kind === 'text' && !it.text) profNotes.splice(profNotes.indexOf(it), 1);
    notesChanged();
  };
  input.addEventListener('pointerdown', (e) => e.stopPropagation()); // no pan, no click in the profile
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  profViewer.body.append(input);
  notesChanged();
  input.focus();
}

export const profNotesToJSON = () => profNotes.map(({ key, kind, pts, text, color }) => ({ key, kind, pts, text, color }));
export function profNotesFromJSON(list) {
  profNotes.splice(0, profNotes.length, ...notesFromJSON(list));
  if (profViewer?.isOpen) profViewer.render();
}

/** The exaggeration of an export from the window: h / v at a fixed scale, else the window's own. */
const windowExag = (p) => { const f = fixedScale(); return f ? f.h / f.v : p.exag; };
/** The sheet with distance s on it (the later one where two overlap: the first). */
const sheetAt = (sheets, s) => Math.max(0, sheets.findLastIndex((sh) => s !== null && sh.a <= s + 1e-9));

/** Puts the cursor of the profile window at distance s (in view) and the station marker in 3D there. */
function moveCursor(p, s) {
  p.cursor = Math.min(Math.max(s, 0), p.al.length);
  const v = profViewer.view;
  if (v && (p.cursor < v.x || p.cursor > v.x + v.w)) profViewer.view = { ...v, x: p.cursor - v.w / 2 };
  profViewer.stationIn.value = fmtSt(stationAt(p.al, p.cursor));
  profViewer.render();
  if (!p.al.hidden) { tracker.al = p.al; tracker.s = p.cursor; openTracker({ focus: false }); }
}

// the marker moved in 3D (dragged, typed, driving): the cursor follows
tracker.onMove = () => {
  const p = profViewer?.isOpen ? profViewer.plane : null;
  if (!p || tracker.al !== p.al || tracker.s === p.cursor) return;
  p.cursor = tracker.s;
  profViewer.stationIn.value = fmtSt(stationAt(p.al, p.cursor));
  profViewer.render();
};

// ------------------------------------------------------------- cross section series
/** Shows the series options when the chosen plane is a cross section at a station. */
export function updateSeriesUi() {
  const entry = viewer.planes.find((p) => String(p.id) === $('#drw-plane').value);
  const box = $('#drw-series');
  box.hidden = !entry?.station;
  if (!entry?.station) { $('#ser-on').checked = false; return; }
  const st = stationAt(entry.station.al, entry.station.s);
  const step = +$('#ser-step').value || 25;
  if (!$('#ser-from').value || box.dataset.forPlane !== String(entry.id)) {
    $('#ser-from').value = fmtSt(st);
    $('#ser-to').value = fmtSt(stationAt(entry.station.al, Math.min(entry.station.s + 10 * step, entry.station.al.length)));
  }
  box.dataset.forPlane = String(entry.id);
  // the stations: every interval from–to, or a cross-section set of this alignment (#218)
  const pick = $('#ser-set'), was = stationSets[+pick.value];
  pick.replaceChildren(h('option', { value: '', text: t('ser.interval') }),
    ...setsFor(entry.station.al).map((x) => h('option', { value: String(stationSets.indexOf(x)), text: `${x.name} (${x.items.length})`, selected: x === was })));
  $('#ser-range').hidden = !!pick.value;
}
$('#drw-plane').addEventListener('change', updateSeriesUi);
$('#ser-set').addEventListener('change', () => { $('#ser-range').hidden = !!$('#ser-set').value; });
$('#ser-sets').addEventListener('click', () => {
  const entry = viewer.planes.find((p) => String(p.id) === $('#drw-plane').value);
  openSetsDialog(entry?.station?.al);
});
$('#sset-dialog').addEventListener('close', () => { if ($('#drawing-dialog').open) updateSeriesUi(); });

/**
 * One PDF page per station from–to with the given interval (or of a set, #218), all at the same scale;
 * DXF or SVG: one file per station in a zip (#265).
 */
export async function exportSeries(entry, opts, baseName, file, withBackground, format = 'pdf') {
  const al = entry.station.al;
  const sOrig = entry.station.s;
  const set = stationSets[+$('#ser-set').value];
  const stations = [];
  if (set && $('#ser-set').value) {
    for (const it of set.items) if (stations.length < 500) stations.push({ s: it.s, st: it.st, label: it.label });
  } else {
    const from = parseStation($('#ser-from').value), to = parseStation($('#ser-to').value);
    const step = Math.abs(+$('#ser-step').value);
    if (from === null || to === null || !(step > 0)) return toast(t('ser.bad'));
    // every step along the alignment from the first station; stations right on both sides of a jump (#160)
    const sf = sAtStation(al, from), stt = sAtStation(al, to);
    const lo = Math.max(Math.min(sf, stt), 0), hi = Math.min(Math.max(sf, stt), al.length);
    for (let s = lo; s <= hi + 1e-6 && stations.length < 500; s += step) stations.push({ s, st: stationAt(al, s) });
  }
  if (!stations.length) return toast(set ? t('sset.empty') : t('st.outside', { from: fmtSt(stationAt(al, 0)), to: fmtSt(stationAt(al, al.length)) }));
  const letter = sectionLetter(entry);
  const annot = annotOptions(), dims = dimOptions(), proj = projOptions();
  const items = [];
  try {
    await withLoading(async (progress) => {
      for (let i = 0; i < stations.length; i++) {
        progress(t('ser.progress', { i: i + 1, n: stations.length, st: fmtSt(stations[i].st) }), i / stations.length);
        await new Promise((r) => setTimeout(r, 0));
        setStationPlane(entry, al, stations[i].s);
        entry.stationLabel = `${t('st.axis')} ${fmtSt(stations[i].st)}`;
        items.push({ st: stations[i].st, s: stations[i].s, label: stations[i].label, section: computeSection(viewer, entry, { annot, dims, proj }) });
      }
      if (!items.some((it) => Number.isFinite(it.section.bounds.minX))) throw new Error(t('drw.empty'));
      const pads = { padTopMm: items[0]?.section.padTopMm || 0, padBottomMm: items[0]?.section.padBottomMm || 0 };
      seriesBounds(items.map((it) => it.section.bounds)).forEach((b, i) => { items[i].section.bounds = b; });
      const first = layout({ bounds: items[0].section.bounds, ...pads }, opts);
      if (!first.fits) toast(t('drw.tooBig', { scale: first.scale }));
      const pages = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const lay = layout({ bounds: it.section.bounds, ...pads }, { ...opts, scale: first.scale });
        let background = null;
        if (withBackground && format !== 'dxf') {
          progress(t('ser.background', { i: i + 1, n: items.length }), i / items.length);
          await new Promise((r) => setTimeout(r, 0));
          setStationPlane(entry, al, it.s);
          try { background = renderBackground(viewer, it.section, lay); } catch (e) { console.warn('background', e); }
        }
        pages.push({
          section: it.section, lay,
          info: { title: `${baseName} – ${t('st.section')} ${letter}–${letter} ${fmtSt(it.st)}${it.label ? ` – ${it.label}` : ''}`, subtitle: `${t('ser.page', { i: i + 1, n: items.length })} · ${al.name} · ${viewer.models.filter((m) => m.visible).map((m) => m.name).join(', ')}`, date: today() },
          opts: { ...opts, background },
        });
      }
      if (format === 'pdf') download(`${file}.pdf`, toPdfPages(pages), 'application/pdf');
      else {
        const dx = format === 'dxf' ? await dxfOptions() : null;
        // one file per station, named by its number, station and label, so they sort along the line
        const files = {}, w = String(pages.length).length;
        pages.forEach((pg, i) => {
          const it = items[i], name = `${String(i + 1).padStart(w, '0')}_${fmtSt(it.st)}${it.label ? `_${it.label}` : ''}`.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß]+/g, '_');
          files[`${name}.${format}`] = strToU8(format === 'dxf' ? toDxf(pg.section, pg.info, { scale: first.scale, hatch: opts.hatch, ...dx }) : toSvg(pg.section, pg.lay, pg.info, pg.opts));
        });
        download(`${file}.zip`, zipSync(files, { level: 6 }), 'application/zip');
      }
    });
    toast(t('ser.done', { n: items.length }), true);
  } catch (e) {
    console.error(e);
    toast(t('drw.failed', { error: e.message || e }));
  } finally {
    setStationPlane(entry, al, sOrig);
    renderPlanes();
  }
}

/** Step length (m) for the ‹ › buttons of the section planes; remembered in the browser. */
export function planeStep() {
  const v = +$('#plane-step').value;
  return Number.isFinite(v) && v > 0 ? v : 1;
}
try { const v = localStorage.getItem('onlineifc.planeStep'); if (v) $('#plane-step').value = v; } catch { /* ignore */ }
$('#plane-step').addEventListener('change', () => {
  try { localStorage.setItem('onlineifc.planeStep', String(planeStep())); } catch { /* ignore */ }
  // only the tooltips change: redrawing the rows here would swallow a click on ‹ › that blurs this field
  for (const b of $$('.plane-row .step')) b.title = t(b.textContent === '›' ? 'planes.stepFwd' : 'planes.stepBack', { step: fmtNum(planeStep()) });
});
// width of cross sections at a station, left | right of the alignment (#66); empty = no limit; remembered
function readSectionWidth() {
  const v = (id) => { const x = +$(id).value; return $(id).value !== '' && Number.isFinite(x) && x > 0 ? x : 0; };
  const w = { left: v('#plane-wl'), right: v('#plane-wr') };
  return w.left || w.right ? w : null;
}
try {
  const w = JSON.parse(localStorage.getItem('onlineifc.secWidth') || 'null');
  if (w) { $('#plane-wl').value = w.left || ''; $('#plane-wr').value = w.right || ''; }
} catch { /* ignore */ }
viewer.setSectionWidth(readSectionWidth());
for (const id of ['#plane-wl', '#plane-wr']) {
  $(id).addEventListener('change', () => {
    const w = readSectionWidth();
    viewer.setSectionWidth(w);
    try { localStorage.setItem('onlineifc.secWidth', JSON.stringify(w)); } catch { /* ignore */ }
    if (secViewer?.isOpen) { secViewer.view = null; secViewer.update(); }
  });
}
// the planes as see-through sheets in 3D: off by default, remembered in this browser
try { $('#plane-helpers').checked = localStorage.getItem('onlineifc.planeHelpers') === '1'; } catch { /* ignore */ }
viewer.setHelpersVisible($('#plane-helpers').checked);
$('#plane-helpers').addEventListener('change', (e) => {
  viewer.setHelpersVisible(e.target.checked);
  try { localStorage.setItem('onlineifc.planeHelpers', e.target.checked ? '1' : '0'); } catch { /* ignore */ }
});
// outline along the cut faces in 3D (#68): yellow by default, remembered
try { const v = localStorage.getItem('onlineifc.cutOutline'); if (v) $('#plane-outline').value = v; } catch { /* ignore */ }
if (!$('#plane-outline').value) $('#plane-outline').value = 'yellow';
viewer.cutlines.setStyle($('#plane-outline').value);
$('#plane-outline').addEventListener('change', (e) => {
  viewer.cutlines.setStyle(e.target.value);
  try { localStorage.setItem('onlineifc.cutOutline', e.target.value); } catch { /* ignore */ }
});
// hatching of the cut faces: on by default, remembered
try { if (localStorage.getItem('onlineifc.hatch') === '0') $('#plane-hatch').checked = false; } catch { /* ignore */ }
viewer.setSectionHatch($('#plane-hatch').checked);
$('#plane-hatch').addEventListener('change', (e) => {
  viewer.setSectionHatch(e.target.checked);
  secViewer?.render();
  try { localStorage.setItem('onlineifc.hatch', e.target.checked ? '1' : '0'); } catch { /* ignore */ }
});

