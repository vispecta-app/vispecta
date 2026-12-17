// Coordinate systems in the UI (#107, #63 moved out of main.js): the project's system, the
// system of each model and cloud, and placing everything again when they change.
import { t, fmtNum, getLang } from '../i18n.js';
import { crsOptions, crsName, crsNote, crsKnown, normalizeCrs, defineCrs } from '../crs.js';
import { $, ICONS, h, toast, viewer, withLoading } from './core.js';
import { secViewer } from './sections.js';
import { renderModels } from './browser.js';
import { cloudsChanged } from './clouds.js';
import { HEIGHT_SYSTEMS, heightSystemsIn } from '../heights.js';
import { projects, updateAlignments, measure } from '../main.js';
import { loadRules, saveRules, ruleCrs, rememberCrs } from '../crsrules.js';

// ------------------------------------------------- coordinate systems (#107)
// The project's map coordinate system: chosen by hand, or else the first model's (or cloud's).
// Models, clouds and terrain in another system are converted into it (viewer.applyCrs).
export let projectCrsChosen = false;
export function setProjectCrsChosen(v) { projectCrsChosen = !!v; }
const crsShown = new Set(); // conversions already told about (toast once)

/** After models or clouds came or went, or a system was chosen: place everything again. */
export function crsChanged({ quiet = false } = {}) {
  if (!projectCrsChosen && !viewer.projectCrs) {
    viewer.projectCrs = viewer.referenceModel?.crs || viewer.models.find((m) => m.crs)?.crs || viewer.clouds.find((c) => c.crs)?.crs || null;
  }
  if (!viewer.projectCrs && !viewer.models.some((m) => m.crsT || m.warped)) { for (const c of viewer.clouds) viewer.placeCloud(c); return; }
  const res = viewer.applyCrs();
  updateAlignments();
  if (!quiet) for (const r of res) {
    const key = `${r.model.name}|${r.from}|${r.to}`;
    if (crsShown.has(key)) continue;
    crsShown.add(key);
    toast(t('crs.convertedToast', { name: r.model.alias || r.model.name, from: crsName(r.from), to: crsName(r.to) }), true);
  }
  for (const c of viewer.clouds) {
    if (!c.crs || !viewer.projectCrs || c.crs === viewer.projectCrs) continue;
    const key = `${c.name}|${c.crs}|${viewer.projectCrs}`;
    if (quiet || crsShown.has(key)) continue;
    crsShown.add(key);
    toast(t('crs.convertedToast', { name: c.label, from: crsName(c.crs), to: crsName(viewer.projectCrs) }), true);
  }
  secViewer?.planesChanged?.();
  viewer.invalidate(500);
}

// group names: Denmark, Germany, Europe, worldwide and "added" are texts; other groups are ISO country codes (#219)
const FIXED_GROUPS = { dk: 'crs.grpDk', de: 'crs.grpDe', eu: 'crs.grpEu', world: 'crs.grpWorld', custom: 'crs.grpCustom' };
function groupLabel(g) {
  if (FIXED_GROUPS[g]) return t(FIXED_GROUPS[g]);
  try { return new Intl.DisplayNames([getLang()], { type: 'region' }).of(g.toUpperCase()); } catch { return g.toUpperCase(); }
}

// The country filter: with a country chosen, the lists show its systems and the Europe-wide,
// worldwide and added ones. Kept in this browser.
const COUNTRY_KEY = 'vispecta.crs.country';
const ALWAYS = new Set(['eu', 'world', 'custom']);
let country = '';
try { country = localStorage.getItem(COUNTRY_KEY) || ''; } catch { /* ignore */ }
const shownGroup = (g) => !country || g === country || ALWAYS.has(g);

/** The country filter select; a change shows the lists again. */
function countrySelect(id) {
  const countries = [...new Set(crsOptions().map((o) => o.group))].filter((g) => !ALWAYS.has(g))
    .map((g) => [g, groupLabel(g)]).sort((a, b) => a[1].localeCompare(b[1], getLang()));
  if (country && !countries.some(([g]) => g === country)) country = '';
  const sel = h('select', { class: 'crs-country', id, title: t('crs.countryTitle'), 'aria-label': t('crs.country'),
    onchange: () => {
      country = sel.value;
      try { localStorage.setItem(COUNTRY_KEY, country); } catch { /* ignore */ }
      renderModels();
      if (dialog?.open) fillOverview();
    } },
  h('option', { value: '', text: t('crs.countryAll'), selected: !country }),
  countries.map(([g, name]) => h('option', { value: g, text: name, selected: g === country })));
  return sel;
}

/** A select of coordinate systems: none, the built-in ones, the user's own, and "other EPSG code…". */
function crsSelect(value, { none, detected = null, onChange }) {
  const opts = crsOptions().filter((o) => shownGroup(o.group) || o.code === value || o.code === detected); // the current and the file's system stay
  const groups = [...new Set(['dk', 'de', 'eu', ...opts.map((o) => o.group), 'world', 'custom'])].sort((a, b) => (a === 'custom') - (b === 'custom')).map((g) => [g, groupLabel(g)]);
  const label = (o) => `${o.code.startsWith('PROJ:') ? '' : `${o.code} · `}${o.name}${o.code === detected ? ` (${t('crs.fromFile')})` : ''}`;
  const sel = h('select', { class: 'crs-select' },
    h('option', { value: '', text: none, selected: !value }),
    value && !crsKnown(value) ? h('option', { value, text: `${value} – ${t('crs.undefined')}`, selected: true }) : null,
    groups.map(([g, name]) => {
      const list = opts.filter((o) => o.group === g);
      return list.length ? h('optgroup', { label: name }, list.map((o) => h('option', { value: o.code, text: label(o), selected: o.code === value }))) : null;
    }),
    h('option', { value: '__other', text: t('crs.other') }));
  const tip = () => { sel.title = sel.selectedOptions[0]?.text || ''; }; // the whole name when the box cuts it off
  tip();
  sel.addEventListener('change', tip);
  sel.addEventListener('change', async () => {
    let v = sel.value;
    if (v === '__other' || (v && !crsKnown(v))) {
      const input = v === '__other' ? prompt(t('crs.otherPrompt'), '') : v;
      if (!input) { sel.value = value || ''; return; }
      try { v = await withLoading((progress) => { progress(t('crs.lookingUp'), 0.5); return defineCrs(input); }); } catch (e) { toast(t('crs.lookupFailed', { code: input, error: e.message || e })); sel.value = value || ''; return; }
    }
    onChange(v || null);
  });
  return sel;
}

function setProjectCrs(code) {
  viewer.projectCrs = code;
  projectCrsChosen = true;
  crsChanged();
  renderModels();
  updateCrsChip();
  projects.touch?.();
  if (dialog?.open) fillOverview();
}

/** The line under a source's coordinate system: what is done with it. */
function crsNoteText(src) {
  if (!src.crs) return src.fileCrs && !normalizeCrs(src.fileCrs) ? t('crs.fileUnknown') : null;
  if (!crsKnown(src.crs)) return t('crs.needDef');
  if (!viewer.projectCrs) return null;
  if (src.crs === viewer.projectCrs) return t('crs.same');
  const note = crsNote(src.crs) || crsNote(viewer.projectCrs);
  const i = src.crsInfo;
  const how = i ? (i.warped ? t('crs.warped', { mm: fmtNum(+(i.residual * 1000).toFixed(1)) }) : t('crs.similar', { mm: fmtNum(+(i.residual * 1000).toFixed(2)) })) : t('crs.pointwise');
  return `${t('crs.converted', { to: crsName(viewer.projectCrs) })} ${how}${note ? ` ${t(`crs.note.${note}`)}` : ''} ${t('crs.heights')}`;
}

/**
 * A new file that does not state its system: the one remembered for its name, or a rule's (#228).
 * Returns the system, or null.
 */
export function crsFromRules(name) {
  const code = ruleCrs(name);
  if (code) toast(t('crs.ruleApplied', { name, crs: crsName(code) }), true);
  return code;
}

/** The coordinate system row on a model's or cloud's card. */
export function crsRow(src, onChange) {
  const detected = normalizeCrs(src.crsDetected ?? src.fileCrs);
  const sel = crsSelect(src.crs, { none: t('crs.unknown'), detected, onChange: (v) => { rememberCrs(src.name, v, detected); onChange(v); } });
  const note = crsNoteText(src);
  return [h('div', { class: 'card-row' }, h('label', { text: t('crs.label'), title: t('crs.labelTitle') }), sel),
    note ? h('div', { class: 'card-meta crs-note', text: note }) : null];
}

/** The project's coordinate system, at the top of the model browser. */
export function projectCrsBar() {
  const sel = crsSelect(viewer.projectCrs, { none: t('crs.projectNone'), onChange: setProjectCrs });
  sel.id = 'project-crs';
  return h('div', { class: 'crs-bar' }, h('label', { for: 'project-crs', text: t('crs.project'), title: t('crs.projectTitle') }), sel, countrySelect('crs-country'),
    h('button', { class: 'btn xs', id: 'crs-overview-btn', text: t('crs.overview'), title: t('crs.overviewHint'), onclick: openCrsOverview }));
}

// ------------------------------------------------- overview and quick switch (#219)
/** The status bar button: the project's system, always in sight; a click opens the overview. */
export function updateCrsChip() {
  const chip = $('#crs-chip');
  if (!chip) return;
  chip.hidden = !(viewer.models.length || viewer.clouds.length || orthos().length);
  chip.textContent = viewer.projectCrs ? crsName(viewer.projectCrs) : t('crs.projectNone');
  chip.title = `${t('crs.chipTitle')}${viewer.projectCrs ? ` (${viewer.projectCrs})` : ''}`;
}

$('#crs-chip')?.addEventListener('click', () => openCrsOverview());

const orthos = () => (viewer.drawings || []).filter((d) => d.ortho);

/** Every source with a map coordinate system: models (terrain among them), clouds and orthophotos. */
function crsSources() {
  return [
    ...viewer.models.map((m) => ({ obj: m, name: m.displayName, kind: m.terrain ? 'terrain' : 'model', info: m, set: (v) => { m.crs = v; } })),
    ...viewer.clouds.map((c) => ({ obj: c, name: c.label, kind: 'cloud', info: c, set: (v) => { c.crs = v; } })),
    ...orthos().map((o) => ({ obj: o, name: o.name, kind: 'ortho', info: { crs: o.data.crs || null }, set: (v) => { o.data.crs = v; } })),
  ];
}

/** Distance (km) from a source to the nearest other one, when far enough to suggest a wrong system. */
const boxGap = (a, b) => Math.hypot(...['x', 'y', 'z'].map((k) => Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k])));
function farKm(s, all) {
  const box = (x) => { const b = x.kind !== 'ortho' && x.obj.getBox ? x.obj.getBox() : null; return b && !b.isEmpty() ? b : null; };
  const b = box(s);
  if (!b) return null;
  let d = Infinity;
  for (const o of all) { const ob = o === s ? null : box(o); if (ob) d = Math.min(d, boxGap(b, ob)); }
  return Number.isFinite(d) && d > 5000 ? d / 1000 : null;
}

/** Sets the system of some sources and places everything again. */
function setSourcesCrs(list, code) {
  for (const s of list) { s.set(code); rememberCrs(s.obj.name, code, normalizeCrs(s.obj.crsDetected ?? s.obj.fileCrs)); } // remembered for the next time (#228)
  crsChanged();
  for (const o of orthos()) o.build();
  renderModels();
  cloudsChanged();
  updateCrsChip();
  projects.touch?.();
  fillOverview();
}

/** The height system of a source (#230): named by hand or as its file says; not converted. */
function heightSelect(s) {
  const sel = h('select', { class: 'crs-height', 'aria-label': `${t('crs.colHeight')} – ${s.name}`,
    onchange: () => { s.obj.heightSys = sel.value || null; projects.touch?.(); fillOverview(); } },
  h('option', { value: '', text: t('crs.heightUnknown'), selected: !s.obj.heightSys }),
  Object.entries(HEIGHT_SYSTEMS).map(([code, name]) => h('option', { value: code, text: code === 'ELL' ? t('crs.heightEll') : name, selected: code === s.obj.heightSys })));
  return sel;
}

let dialog = null;
const picked = new Set(); // sources ticked in the overview

function fillOverview() {
  const all = crsSources();
  for (const o of [...picked]) if (!all.some((s) => s.obj === o)) picked.delete(o);
  const proj = crsSelect(viewer.projectCrs, { none: t('crs.projectNone'), onChange: setProjectCrs });
  proj.id = 'crs-ov-project';
  const allBox = h('input', { type: 'checkbox', 'aria-label': t('crs.selectAll') });
  let bulkCode = null;
  const bulk = crsSelect(null, { none: t('crs.unknown'), onChange: (v) => { bulkCode = v; } });
  bulk.id = 'crs-ov-bulk';
  const chosen = () => all.filter((s) => picked.has(s.obj));
  const apply = h('button', { class: 'btn primary', id: 'crs-ov-apply', onclick: () => setSourcesCrs(chosen(), bulkCode) });
  const boxes = [];
  const sync = () => {
    const n = chosen().length;
    apply.textContent = t('crs.applySel', { n });
    apply.disabled = !n;
    allBox.checked = n > 0 && n === all.length;
    allBox.indeterminate = n > 0 && n < all.length;
    boxes.forEach(([b, s]) => { b.checked = picked.has(s.obj); });
  };
  allBox.addEventListener('change', () => { for (const s of all) allBox.checked ? picked.add(s.obj) : picked.delete(s.obj); sync(); });
  const rows = all.map((s) => {
    const box = h('input', { type: 'checkbox', 'aria-label': s.name });
    boxes.push([box, s]);
    box.addEventListener('change', () => { box.checked ? picked.add(s.obj) : picked.delete(s.obj); sync(); });
    const far = farKm(s, all);
    const note = crsNoteText(s.info) || (s.info.crs ? '' : t('crs.unknown'));
    const sys = crsSelect(s.info.crs, { none: t('crs.unknown'), detected: normalizeCrs(s.obj.crsDetected ?? s.obj.fileCrs), onChange: (v) => setSourcesCrs([s], v) });
    sys.setAttribute('aria-label', `${t('crs.colSystem')} – ${s.name}`);
    return h('tr', { 'data-kind': s.kind },
      h('td', {}, box),
      h('td', {}, h('div', { text: s.name }), h('div', { class: 'muted small', text: t(`crs.kind.${s.kind}`) })),
      h('td', { class: 'crs-ov-sys' }, sys),
      h('td', {}, s.kind === 'ortho' ? null : heightSelect(s)),
      h('td', { class: 'small crs-ov-note' }, note, far ? h('div', { class: 'warn', text: t('crs.far', { km: fmtNum(+far.toFixed(1)) }) }) : null));
  });
  // heights are not converted (#230): say so when the sources name different height systems
  const hs = heightSystemsIn(all.filter((s) => s.kind !== 'ortho').map((s) => s.obj.heightSys));
  sync();
  // up to two more systems coordinates are also shown and exported in (#229), saved with the project
  const shown = [0, 1].map((i) => {
    const sel = crsSelect(viewer.displayCrs[i] || null, { none: t('crs.displayNone'), onChange: (v) => {
      const list = [viewer.displayCrs[0] || null, viewer.displayCrs[1] || null];
      list[i] = v;
      viewer.displayCrs = [...new Set(list.filter(Boolean))];
      measure.refresh();
      projects.touch?.();
      fillOverview();
    } });
    sel.id = `crs-ov-display${i}`;
    sel.setAttribute('aria-label', t('crs.display'));
    return sel;
  });
  // the system map coordinates are exported in (#229), saved with the project
  const exportSel = crsSelect(viewer.exportCrs, { none: t('crs.exportAsIs'), onChange: (v) => { viewer.exportCrs = v; projects.touch?.(); } });
  exportSel.id = 'crs-ov-export';
  // rules for new files by name (#228), kept in this browser
  const rules = loadRules();
  const saveAll = () => saveRules(rules);
  const ruleRows = rules.rules.map((r, i) => h('div', { class: 'crs-bar crs-rule' },
    h('input', { type: 'text', class: 'crs-rule-pattern', value: r.pattern, placeholder: '*_DKTM2*', 'aria-label': t('crs.rulePattern'), onchange: (e) => { r.pattern = e.target.value; saveAll(); } }),
    crsSelect(r.code || null, { none: t('crs.unknown'), onChange: (v) => { r.code = v; saveAll(); } }),
    h('button', { class: 'icon-btn', html: ICONS.close, title: t('crs.ruleRemove'), 'aria-label': t('crs.ruleRemove'), onclick: () => { rules.rules.splice(i, 1); saveAll(); fillOverview(); } })));
  const rulesBox = h('details', { class: 'crs-rules', open: rules.rules.length > 0 },
    h('summary', { text: t('crs.rules') }),
    h('p', { class: 'muted small', text: t('crs.rulesHint', { n: Object.keys(rules.names).length }) }),
    ruleRows,
    h('button', { class: 'btn xs', id: 'crs-rule-add', text: t('crs.ruleAdd'), onclick: () => { rules.rules.push({ pattern: '', code: null }); saveAll(); fillOverview(); } }));
  $('.crs-ov-body', dialog).replaceChildren(
    h('div', { class: 'crs-bar' }, h('label', { for: 'crs-ov-project', text: t('crs.project'), title: t('crs.projectTitle') }), proj, countrySelect('crs-ov-country')),
    hs.length > 1 ? h('div', { class: 'warn small', id: 'crs-ov-heights', role: 'status', text: t('crs.heightsDiffer', { list: hs.map((c) => (c === 'ELL' ? t('crs.heightEll') : HEIGHT_SYSTEMS[c])).join(', ') }) }) : '', // replaceChildren would show a null as text
    h('div', { class: 'crs-bar' }, h('label', { for: 'crs-ov-display0', text: t('crs.display'), title: t('crs.displayTitle') }), shown),
    h('div', { class: 'crs-bar' }, h('label', { for: 'crs-ov-export', text: t('crs.export'), title: t('crs.exportTitle') }), exportSel),
    h('table', { class: 'crs-ov-table' },
      h('thead', {}, h('tr', {}, h('th', {}, allBox), h('th', { text: t('crs.colSource') }), h('th', { text: t('crs.colSystem') }), h('th', { text: t('crs.colHeight') }), h('th', { text: t('crs.colStatus') }))),
      h('tbody', {}, rows)),
    h('div', { class: 'dialog-btns' }, h('label', { for: 'crs-ov-bulk', text: t('crs.bulkLabel') }), bulk, apply),
    rulesBox);
}

/** The overview of all sources and their systems; change one or several at once, or the project's. */
export function openCrsOverview() {
  dialog?.remove();
  dialog = h('dialog', { id: 'crs-dialog', 'aria-labelledby': 'crs-dialog-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'crs-dialog-title', text: t('crs.overviewTitle') }),
    h('p', { class: 'muted small', text: t('crs.overviewHint') }),
    h('div', { class: 'crs-ov-body' }));
  dialog.addEventListener('close', () => { dialog?.remove(); dialog = null; });
  document.body.append(dialog);
  fillOverview();
  dialog.showModal();
}

