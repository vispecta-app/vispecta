// Along a path (#63, moved out of main.js): the longitudinal profile, the cross section series
// and driving along an alignment.
import { t, fmtNum } from '../i18n.js';
import { heightAt, formatStation, parseStation, stationAt, sAtStation, stationMarks, verticalElements } from '../alignment.js';
import { computeSection, computeProfile, setProfileBands, layout, seriesBounds, toSvg, toPdf, toPdfPages, toDxf, renderBackground } from '../drawing.js';
import { $, $$, download, h, markInvalid, toast, viewer, withLoading } from './core.js';
import { annotOptions } from './drawing.js';
import { allAlignments, alnLabel, renderPlanes, secViewer, sectionLetter, setStationPlane } from './sections.js';
import { hasScene, streamAlong } from './clouds.js';
import { today } from '../format.js';
import { zipSync, strToU8 } from 'fflate';
import { openSetsDialog, setsFor, stationSets } from './stationsets.js';
import { SectionViewer } from '../secview.js';
import { openTracker, tracker } from './station.js';
import { BAND_KEYS, profileBands } from '../profilebands.js';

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
  return { al, from, to, exag: +$('#prof-exag').value || 1 };
}

function profileOpts() {
  const colors = $('#prof-colors').value;
  return { paper: $('#prof-paper').value, scale: 'fit', fill: $('#prof-fill').checked, mono: colors === 'mono', colors };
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

// geometry bands under the stationing (#293): each on or off, remembered in this browser
const BANDS_KEY = 'vispecta.profBands';
try { const on = JSON.parse(localStorage.getItem(BANDS_KEY) || 'null'); if (on) for (const k of BAND_KEYS) if (k in on) $(`#prof-band-${k}`).checked = !!on[k]; } catch { /* ignore */ }
const bandsOn = () => Object.fromEntries(BAND_KEYS.map((k) => [k, $(`#prof-band-${k}`).checked]));
for (const k of BAND_KEYS) {
  $(`#prof-band-${k}`).addEventListener('change', () => {
    profileResult = null;
    try { localStorage.setItem(BANDS_KEY, JSON.stringify(bandsOn())); } catch { /* ignore */ }
    if (profViewer?.isOpen) profViewer.update();
  });
}

/** The profile of a path between distances a and b, with its geometry bands; shared by the dialog and the window. */
function profileSection(al, a, b, exag) {
  const on = bandsOn(), s0 = Math.max(0, Math.min(a, b)), s1 = Math.min(al.length, Math.max(a, b));
  const sec = computeProfile(viewer, al, (s) => heightAt(al, s), { from: s0, to: s1, exag, fmt: fmtSt, designHeight: on.height, ...verticalOpts(al) });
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
  profileResult = { section, info, opts, n };
  return profileResult;
}

export async function showProfile() {
  const r = await computeProfileNow();
  if (!r) return;
  const lay = layout(r.section, r.opts);
  // as an image, so the page's styles do not touch the drawing
  const box = $('#prof-preview');
  const url = URL.createObjectURL(new Blob([toSvg(r.section, lay, r.info, r.opts)], { type: 'image/svg+xml' }));
  const img = h('img', { src: url, alt: r.info.title });
  for (const ev of ['load', 'error']) img.addEventListener(ev, () => URL.revokeObjectURL(url), { once: true });
  box.replaceChildren(img);
  if (!r.n) box.prepend(h('p', { class: 'muted small', text: t('prof.noElements') }));
}

export async function exportProfile(fmt) {
  const r = profileResult || (await computeProfileNow());
  if (!r) return;
  const file = r.info.title.replace(/[^\w\-æøåÆØÅäöüÄÖÜß+ ]+/g, '').trim().replace(/\s+/g, '_') || 'profile';
  if (fmt === 'dxf') return download(`${file}.dxf`, toDxf(r.section, r.info), 'application/dxf');
  const lay = layout(r.section, r.opts);
  if (fmt === 'svg') download(`${file}.svg`, toSvg(r.section, lay, r.info, r.opts), 'image/svg+xml');
  else download(`${file}.pdf`, toPdf(r.section, lay, r.info, r.opts), 'application/pdf');
}
for (const id of ['#prof-from', '#prof-to', '#prof-exag', '#prof-colors', '#prof-paper', '#prof-fill']) $(id).addEventListener('change', () => { profileResult = null; });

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
    coordText: (p, x, y) => `${t('prof.coord', { st: fmtSt(stationAt(p.al, Math.min(Math.max(x, 0), p.al.length))), z: (y / p.exag).toFixed(3) })} · ${t('prof.measureHint')}`,
    // Shift+click: two points to measure between (#292); a third starts again
    click: (p, x, y, e) => {
      if (!e?.shiftKey) return moveCursor(p, x);
      p.measure = p.measure?.length === 1 ? [...p.measure, [x, y]] : [[x, y]];
      profViewer.render();
    },
    marks: (p) => {
      const b = profViewer.section?.bounds;
      const out = p.cursor === null || !b ? [] : [{ line: [[p.cursor, b.minY], [p.cursor, b.maxY]], color: '#1c6dd0', dash: 'dash' }];
      const [A, B] = p.measure || [];
      if (A) out.push({ text: '+', at: A, size: 4, anchor: 'middle', dy: 1.3, color: '#d35400', live: true });
      if (B) {
        const ds = B[0] - A[0], dh = (B[1] - A[1]) / p.exag;
        out.push({ line: [A, B], color: '#d35400', dash: 'solid' }, { text: '+', at: B, size: 4, anchor: 'middle', dy: 1.3, color: '#d35400', live: true },
          { text: t('prof.measure', { d: Math.abs(ds).toFixed(2), dh: dh.toFixed(3), g: ds ? ((dh / ds) * 1000).toFixed(2) : '–' }), at: [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], size: 2.6, dy: -2, anchor: 'middle', color: '#d35400', live: true });
      }
      return out;
    },
    // the sheet as the dialog exports it, from the cut already made
    sheetSvg: (p) => {
      const sec = profViewer.section;
      if (!sec) return null;
      const opts = profileOpts();
      return toSvg(sec, layout(sec, opts), profileInfo(p.al, stationAt(p.al, p.s0), stationAt(p.al, p.s1), p.exag, elementCount(sec)), opts);
    },
    exportDrawing: (p) => {
      openProfileDialog(p.al);
      $('#prof-from').value = fmtSt(stationAt(p.al, p.s0));
      $('#prof-to').value = fmtSt(stationAt(p.al, p.s1));
      $('#prof-exag').value = String(p.exag);
    },
  });
  profViewer.el.classList.add('sv-prof');
  profViewer.open(pv);
}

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
  const annot = annotOptions();
  const items = [];
  try {
    await withLoading(async (progress) => {
      for (let i = 0; i < stations.length; i++) {
        progress(t('ser.progress', { i: i + 1, n: stations.length, st: fmtSt(stations[i].st) }), i / stations.length);
        await new Promise((r) => setTimeout(r, 0));
        setStationPlane(entry, al, stations[i].s);
        entry.stationLabel = `${t('st.axis')} ${fmtSt(stations[i].st)}`;
        items.push({ st: stations[i].st, s: stations[i].s, label: stations[i].label, section: computeSection(viewer, entry, { annot }) });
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
        // one file per station, named by its number, station and label, so they sort along the line
        const files = {}, w = String(pages.length).length;
        pages.forEach((pg, i) => {
          const it = items[i], name = `${String(i + 1).padStart(w, '0')}_${fmtSt(it.st)}${it.label ? `_${it.label}` : ''}`.replace(/[^\w\-+.æøåÆØÅäöüÄÖÜß]+/g, '_');
          files[`${name}.${format}`] = strToU8(format === 'dxf' ? toDxf(pg.section, pg.info, { scale: first.scale, hatch: opts.hatch }) : toSvg(pg.section, pg.lay, pg.info, pg.opts));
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

