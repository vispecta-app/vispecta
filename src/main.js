// The app's user interface: start-up, the toolbar and its menus, selection, projects, settings,
// ortho/X-ray/storeys, the status bar and undo. The other areas live in src/app/ (#63, #119):
// core.js (shared helpers and state) and one module per area (files, tree, props, measure, merge,
// python …); they import from each other and from here, so only functions are used across the
// cycle at start-up.
import * as THREE from 'three';
// Typefaces of the visual identity, bundled with the app (no requests to font services);
// Latin and Latin Extended cover the European languages, the rest falls back to system fonts
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-ext-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-ext-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-ext-600.css';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-ext-500.css';
import '@fontsource/space-grotesk/latin-600.css';
import '@fontsource/space-grotesk/latin-ext-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-ext-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-ext-500.css';
// Vispecta – user interface.
import { COLOR_STYLES, colorStyle, OKABE_ITO, RENDER_STYLES } from './model.js';
import { LIGHT_PRESETS } from './viewer.js';
import { t, getLang, setLang, applyStaticTranslations, fmtNum, decimalSign } from './i18n.js';
import { WalkMode } from './walk.js';
import { ViewsPanel } from './views.js';
import { QtoTable } from './qto.js';
import { drawings, openCadFiles, removeDrawing } from './app/cad.js';
import { clearSight, openSightDialog, runSight } from './app/sight.js';
import { openQcDialog, qcCsv, runQc } from './app/qc.js';
import { openSchemaDialog, runSchema, cancelSchema, svCsvDownload, svHtmlDownload, svIssues } from './app/schemacheck.js';
import { clashActions, clashState, restoreClashes } from './app/clash.js';
import { exportTrack, openTrackReport, toggleTrackParams } from './app/track.js';
import { boxSelect, initBoxSelect, setBoxSelect } from './app/boxselect.js';
import { initNotes, notes, notesActions, notesCancel, notesClick } from './app/notes.js';
import { ContextMenu } from './contextmenu.js';
import { openInspector } from './app/inspect.js';
import { renderVersion } from './version.js';
import { ProjectManager } from './projects.js';
import { History } from './history.js';
import { FilterPanel } from './filters.js';
import { IssuesPanel } from './issues.js';
import { AlignmentLayer, stationAt, formatStation, setStationFormat, stationFormat, STATION_FORMATS } from './alignment.js';
import { customDefs, addDefs } from './crs.js';
import { ViewCube } from './viewcube.js';
import { initA11y, treeKeyboard } from './a11y.js';
import { initFloating } from './floating.js';
import { setIdsColors } from './ids.js';
import { showComparison, setCompareColors } from './compare.js';
import { $, $$, ICONS, PALETTE, setCheck, addCloseX, download, h, state, toast, viewer, withLoading } from './app/core.js';
import { chosenIds, comparison, endComparison, idsProjectState, openCompareDialog, openIdsDialog, renderComparison, restoreIdsResults, runCompare, runIds, showIdsOverview } from './app/checks.js';
import { openIdsEditor } from './app/idseditor.js';
import { annotEdits, drawDims, exportDrawing, exportPlanOutline, openDrawingDialog, renderPresetSelect, userPresets } from './app/drawing.js';
import { closeTracker, flipDriveDir, openTracker, sectionAtTracker, setDrivePlaying, tracker } from './app/station.js';
import { exportPlanSheets, openPlanSheets, togglePlanFrames } from './app/plansheets.js';
import { exportSheet, openSheets, setSheets, sheetsToJSON } from './app/sheets.js';
import { exportProfile, openProfileDialog, openProfileViewer, profilePath, profNotes, profNotesFromJSON, profNotesToJSON, showProfile } from './app/profile.js';
import { confirmRemoveLine, drawnPaths, finishLineTool, lineEditor, lineTool, lineToolClick, makePath, pathPoints, removeDrawnPath, startLineTool } from './app/lines.js';
import { addStationPlane, allAlignments, alnLabel, autoSecView, renderPlanes, secViewer } from './app/sections.js';
import { openSetsDialog, setsFromJSON, setsToJSON, stationSets } from './app/stationsets.js';
import { flagSelected, flags, flagsMerge, flagsRestore, flagsToJSON, renderFlags } from './app/flags.js';
import { groupOf, newModelGroup, renderModels } from './app/browser.js';
import { crsChanged, openCrsOverview, projectCrsChosen, setProjectCrsChosen, updateCrsChip } from './app/crs.js';
import { addBasemap, openBasemapDialog } from './app/basemap.js';
import { buildTerrain, openIfcFiles, openTerrainDialog, openVolumeDialog, renderVolumes, runVolumes, setContours, setVolResult, showVolumeMap, volumeCsv } from './app/terrain.js';
import { endMovePick, modelMoves, movePick, movePickClick, movesFromJSON, movesToJSON, setMove } from './app/move.js';
import { cloudSettings, cloudsChanged, hasScene, openCloudFiles, restoreCloudSettings, setEdl } from './app/clouds.js';
import { corridor, findInCorridor, openCorridorDialog, renderCorridorHits, setCorridorHits, showCorridor } from './app/corridor.js';
import { setWorkAreas, workAreasJSON } from './app/workarea.js';
import { openDataExport } from './app/dataexport.js';
import { openMeshExport } from './app/meshexport.js';
import { openDashboard } from './app/dashboard.js';
import { applyScheduleState, openSchedule, scheduleState } from './app/schedule.js';
import { openGeotech } from './app/geotech.js';
import { openSubLayer } from './app/sublayer.js';
import { initShortcuts, openShortcuts, applyKeys, shortcutFor } from './app/shortcuts.js';
import { initPalette } from './app/palette.js';
import { queryMatches } from './scenequery.js';
import { openCobieDialog } from './app/cobie.js';
import { presentClick, renderPresentation } from './app/present.js';
import { clearReportLogo, reportLogo, setReportLogo } from './logo.js';
import { closeMeasure, lastMeasureMode, measure, setMeasureMode } from './app/measure.js';
import { applyTreeSelection, descendantIds, refreshTreeEyes, renderClasses, renderTree, revealInTree, treeRegistry } from './app/tree.js';
import { renderProps } from './app/props.js';
import { python } from './app/python.js';
import { openMergeDialog, openSplitDialog, runMerge, runSplit } from './app/merge.js';
import { openRules } from './app/rules.js';
import { afterModelsChanged, loadBytes, openFiles, openSamples, updateAlignments } from './app/files.js';
import { addFolder, checkFolders, initFolders, openFoldersDialog, updateFromFolders } from './app/folders.js';



// view cube (#84): top right corner, can be turned off under View (remembered)
const VIEWCUBE_KEY = 'onlineifc.viewcube';
const viewCube = new ViewCube(viewer, { onHome: () => viewer.setView('iso') });
// floating panels can be moved by their header, and stay clear of the view cube
const floating = initFloating($('#viewport'), { avoid: () => [viewCube.el] });
function setViewCube(on) {
  viewCube.setVisible(on);
  floating.settleAll();
  try { localStorage.setItem(VIEWCUBE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  const c = document.getElementById('settings-viewcube');
  if (c) c.checked = on;
}
export const walk = new WalkMode(viewer);
walk.addEventListener('change', () => {
  $('#viewport').classList.toggle('walking', walk.active);
  if (walk.active) { if (measure.mode) setMeasureMode(null); toast(t('msg.walkHelp'), true); }
  renderStatus();
});
walk.addEventListener('speed', () => renderStatus());
export const alignmentLayer = new AlignmentLayer(viewer, $('#viewport'));
measure.alignments = alignmentLayer;

// ===================================================================== language
$('#lang-select').value = getLang();
$('#lang-select').addEventListener('change', async (e) => {
  // the language is loaded first (a small file); when that fails (offline), the current one stays
  if (!(await setLang(e.target.value))) { e.target.value = getLang(); return; }
  applyStaticTranslations();
  applyKeys();
  python.translate();
  measure.refresh();
  viewCube.relabel();
  renderAll();
  a11y.relabel();
});
for (const d of $$('dialog')) addCloseX(d);
applyStaticTranslations();
initShortcuts();
// roles, keyboard use and names for screen readers (#62)
const a11y = initA11y({ t, canvas: viewer.renderer.domElement, closeMenus: () => closeMenus() });
// Safari on iPhone/iPad clips a fixed pop-up to its sideways-scrolling toolbar, so the menus seemed to open
// behind the 3D view: they live in <body> instead (after initA11y has paired each button with its pop-up).
for (const pop of $$('.toolbar .menu-pop')) document.body.append(pop);
for (const [id, tab] of [['#tree', 'tabbtn-tree'], ['#classes', 'tabbtn-classes']]) treeKeyboard($(id), tab); // keyboard tree (#199)

// ======================================================================== theme
const THEME_KEY = 'onlineifc.theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function currentTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  return saved === 'dark' || saved === 'light' ? saved : saved === 'black' || darkQuery.matches ? 'dark' : 'light';
}
// "black" (OLED) is the dark theme with pure black surfaces, so every dark rule and check still applies
function applyTheme() {
  document.documentElement.dataset.theme = currentTheme();
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  document.documentElement.toggleAttribute('data-black', saved === 'black');
}
darkQuery.addEventListener?.('change', applyTheme);
applyTheme();

// =================================================================== side panels
// On small screens the panels are drawers over the 3D view: closed from the start, one at a time,
// and their state is not remembered.
const narrow = window.matchMedia('(max-width: 900px)');
function setPanelHidden(side, hidden) {
  document.body.classList.toggle(`hide-${side}`, hidden);
  $(`.panel-reopen.${side}`).hidden = !hidden;
  if (narrow.matches) {
    const other = side === 'left' ? 'right' : 'left';
    if (!hidden && !document.body.classList.contains(`hide-${other}`)) setPanelHidden(other, true);
    return;
  }
  try { localStorage.setItem(`onlineifc.hide-${side}`, hidden ? '1' : ''); } catch { /* ignore */ }
}
function restorePanels() {
  for (const side of ['left', 'right']) {
    let v = '';
    try { v = localStorage.getItem(`onlineifc.hide-${side}`) || ''; } catch { /* ignore */ }
    setPanelHidden(side, narrow.matches || v === '1');
  }
}
restorePanels();
narrow.addEventListener?.('change', restorePanels);

// ==================================================================== selection
export function select(model, ids, { activeId = null, additive = false, toggle = false, treeKey = null } = {}) {
  if (!additive) { state.selection.clear(); state.treeKeys.clear(); }
  if (treeKey) {
    if (toggle && state.treeKeys.has(treeKey)) state.treeKeys.delete(treeKey);
    else state.treeKeys.add(treeKey);
  }
  if (model) {
    let set = state.selection.get(model);
    if (!set) { set = new Set(); state.selection.set(model, set); }
    for (const id of ids) {
      if (toggle && set.has(id)) set.delete(id);
      else set.add(id);
    }
    if (!set.size) state.selection.delete(model);
  }
  state.active = activeId !== null ? { model, id: activeId } : null;
  if (state.active && toggle && !state.selection.get(model)?.has(activeId)) state.active = null;
  applySelection();
}

function clearSelection() {
  state.selection.clear();
  state.treeKeys.clear();
  state.active = null;
  applySelection();
}

export function applySelection() {
  for (const m of viewer.models) m.setSelection(state.selection.get(m) || [], viewer.highlightMaterial);
  if (state.xray) for (const m of viewer.models) m.setXray(state.selection.get(m) || []);
  for (const el of $$('.node.selected')) el.classList.remove('selected');
  applyTreeSelection();
  if (state.active) treeRegistry.get(`${state.active.model.uid}:${state.active.id}`)?.row.classList.add('selected');
  renderSelBars();
  renderProps();
  renderStatus();
  viewer.dispatchEvent(new Event('selectionchanged'));
}

/** Selection from tree/class rows: Ctrl/Cmd+click toggles a row, Shift+click selects a range. */
export function rowClick(e, key, entry, activeId = null) {
  const toggle = e.ctrlKey || e.metaKey;
  if (e.shiftKey && state.lastTreeKey) {
    const container = entry.row.closest('.tab-body');
    const rows = $$('.node[data-key]', container);
    const i0 = rows.findIndex((r) => r.dataset.key === state.lastTreeKey);
    const i1 = rows.findIndex((r) => r.dataset.key === key);
    if (i0 >= 0 && i1 >= 0) {
      const [a, b] = i0 < i1 ? [i0, i1] : [i1, i0];
      if (!toggle) { state.selection.clear(); state.treeKeys.clear(); }
      for (const r of rows.slice(a, b + 1)) {
        const en = rowRegistry.get(r.dataset.key);
        if (!en) continue;
        let set = state.selection.get(en.model);
        if (!set) { set = new Set(); state.selection.set(en.model, set); }
        for (const id of en.ids.length ? en.ids : en.selfId != null ? [en.selfId] : []) set.add(id);
        state.treeKeys.add(r.dataset.key);
      }
      state.active = null;
      applySelection();
      return;
    }
  }
  state.lastTreeKey = key;
  const ids = entry.ids.length ? entry.ids : entry.selfId != null ? [entry.selfId] : [];
  select(entry.model, ids, { activeId, additive: toggle, toggle, treeKey: key });
}

/** Rows that can take part in multi-selection (tree and class list). */
export const rowRegistry = new Map();

/** Hides or shows everything selected; used by the eye of a selected row and by the selection bar. */
export function setSelectionVisible(visible) {
  for (const [m, set] of state.selection) visible ? m.show(set) : m.hide(set);
  refreshVisibilityUi();
}

function renderSelBars() {
  const n = selectionCount();
  for (const bar of $$('.sel-bar')) {
    // without a selection: a hint (about clicking rows; the Filters tab says just that nothing is selected)
    bar.querySelector('.sel-count').textContent = n ? t('sel.count', { n: fmtNum(n) }) : t(bar.dataset.hint || 'sel.hint');
    for (const b of $$('button[data-needs-sel]', bar)) b.disabled = !n;
  }
}

export function selectionCount() {
  let n = 0;
  for (const s of state.selection.values()) n += s.size;
  return n;
}

viewer.addEventListener('pick', ({ hit, originalEvent: e }) => {
  if (viewer.pointPick?.(e)) return; // a reference point on a PDF drawing
  if (presentClick(hit)) return; // placing a scale figure (#345)
  if (lineTool.active) { lineToolClick(hit, e); return; }
  if (movePick.model) { movePickClick(hit); return; } // Move model: two points (#326)
  if (measure.mode && !state.pickPlaneMode) {
    // while measuring only a label selects a measurement: a click near its points starts a new one
    const id = measure.current ? null : measure.pickAt(e.clientX, e.clientY, true);
    measure.select(id);
    if (id == null) measure.handleClick(e.clientX, e.clientY);
    return;
  }
  if (notes.mode && !state.pickPlaneMode) { notesClick(e); return; }
  if (state.pickPlaneMode === 'line') { linePlaneClick(hit); return; }
  if (state.pickPlaneMode === 'look') {
    if (hit?.normal) viewer.lookAtFace(hit.point, hit.normal);
    setPickPlaneMode(false);
    return;
  }
  if (state.pickPlaneMode) {
    if (hit?.normal) {
      // Put the plane 2 cm behind the face so the cut becomes visible.
      const n = hit.normal.clone().normalize();
      const p = viewer.addPlane('custom', { normal: n, point: hit.point.clone().addScaledVector(n, -0.02) });
      renderPlanes();
      autoSecView(p);
    }
    setPickPlaneMode(false);
    return;
  }
  const mid = measure.pickAt(e.clientX, e.clientY);
  measure.select(mid);
  if (mid != null) return;
  const additive = e.ctrlKey || e.metaKey || e.shiftKey;
  if (!hit) { if (!additive) clearSelection(); return; }
  select(hit.model, [hit.id], { activeId: hit.id, additive, toggle: additive });
  revealInTree(hit.model, hit.id);
});

// ================================================================= context menu
// Right click (without dragging) in the 3D view or on a row of the Structure / Classes lists.
const contextMenu = new ContextMenu({
  viewer, h, toast, state,
  select: (map, { activeId = null, model = null } = {}) => {
    state.selection.clear();
    state.treeKeys.clear();
    for (const [m, ids] of map) if (ids.length) state.selection.set(m, new Set(ids));
    state.active = activeId !== null && model ? { model, id: activeId } : null;
    applySelection();
    if (state.active) revealInTree(model, activeId);
  },
  refresh: () => { refreshVisibilityUi(); renderStatus(); },
  showAll: () => showAll(),
  clearSelection: () => clearSelection(),
  fitIds: (map) => {
    if (!map) { viewer.fitBox(viewer.sceneBox()); return; }
    const box = new THREE.Box3();
    for (const [m, ids] of map) box.union(m.getBox(ids));
    if (!box.isEmpty()) viewer.fitBox(box);
  },
  setModelVisible: (m, on) => { m.setVisible(on); renderModels(); refreshVisibilityUi(); },
  inspect: (m, id) => openInspector(m, id),
});
// The browser's own menu: the "contextmenu" event can reach our menu (it opens under the cursor when
// the button is released, before the event on Windows) or a panel over the 3D view; never show it there.
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest?.('#viewport, .ctx-menu')) e.preventDefault();
}, true);
viewer.addEventListener('context', ({ hit, originalEvent: e }) => {
  if (measure.mode || state.pickPlaneMode || walk.active) return;
  contextMenu.openForHit(hit, e.clientX, e.clientY);
});
for (const list of [$('#tab-tree'), $('#tab-classes')]) {
  list.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.node[data-key]');
    const entry = row && rowRegistry.get(row.dataset.key);
    if (!entry) return;
    e.preventDefault();
    const ids = entry.ids.length ? entry.ids : entry.selfId != null ? [entry.selfId] : [];
    contextMenu.openForRow({ model: entry.model, ids, selfId: entry.selfId }, row.querySelector('.lbl')?.textContent || '', e.clientX, e.clientY);
  });
}

// ====================================================================== toolbar
document.addEventListener('click', (e) => {
  const menuBtn = e.target.closest('.menu-btn');
  if (menuBtn) { toggleMenu(menuBtn); return; }
  if (!e.target.closest('.menu-pop')) closeMenus();
  const btn = e.target.closest('[data-action],[data-view],[data-plane]');
  if (!btn) return;
  if (btn.closest('.menu-pop')) closeMenus();
  if (btn.dataset.view) return viewer.setView(btn.dataset.view);
  if (btn.dataset.plane) {
    if (!hasScene()) return toast(t('msg.loadFirst'));
    const p = viewer.addPlane(btn.dataset.plane);
    renderPlanes();
    return autoSecView(p);
  }
  const actions = {
    'plane-station': () => addStationPlane(),
    profile: () => openProfileDialog(),
    'prof-show': () => showProfile(),
    plansheets: () => openPlanSheets(),
    sheets: () => openSheets(),
    'sht-pdf': () => exportSheet(),
    'psh-show': () => togglePlanFrames(),
    'psh-export': () => exportPlanSheets(btn.dataset.fmt),
    'prof-window': () => openProfileViewer(),
    'prof-export': () => exportProfile(btn.dataset.fmt),
    'prof-draw': () => { $('#profile-dialog').close(); startLineTool((path) => openProfileDialog(path)); },
    'prof-remove-line': () => { const al = profilePath(); if (al?.drawn && confirmRemoveLine(al)) { removeDrawnPath(al); openProfileDialog(); } },
    'draw-line': () => startLineTool((path) => { if (path) toast(t('line.done', { name: path.name }), true); }),
    station: () => openTracker(),
    'station-close': () => closeTracker(),
    'station-section': () => sectionAtTracker(),
    'drive-play': () => setDrivePlaying(!tracker.playing),
    'drive-dir': () => flipDriveDir(),
    'model-group-new': () => newModelGroup(),
    'ann-all': () => { for (const b of $$('#ann-classes input')) b.checked = true; },
    'ann-none': () => { for (const b of $$('#ann-classes input')) b.checked = false; },
    // only the IfcAnnotation elements and curves (e.g. breaklines), with the annotation turned on
    'ann-only-annot': () => {
      for (const b of $$('#ann-classes input')) b.checked = b.value === 'IfcAnnotation';
      const on = $('#ann-on');
      if (!on.checked) on.checked = true;
      if (secViewer) secViewer.showPoints = true; // the section window shows the points (it follows the change below)
      on.dispatchEvent(new Event('change', { bubbles: true }));
    },
    fit: () => fitSelection(),
    'fit-all': () => viewer.fitAll(),
    'sel-hide': () => hideSelected({ keepSelection: true }),
    'sel-show': () => setSelectionVisible(true),
    'sel-isolate': () => isolateSelected(),
    'sel-clear': () => clearSelection(),
    'sel-transparent': () => {
      if (!state.selection.size) return toast(t('msg.selectFirst'));
      for (const [m, set] of state.selection) m.setElementOpacity(set, 0.25); // same as the right-click menu
      for (const r of $$('[data-sel-opacity]')) r.value = '0.25';
    },
    'sel-opacity-reset': () => {
      if (state.selection.size) for (const [m, set] of state.selection) m.setElementOpacity(set, 1);
      else for (const m of viewer.models) m.resetElementOpacity();
      for (const r of $$('[data-sel-opacity]')) r.value = '1';
    },
    theme: () => {
      try { localStorage.setItem(THEME_KEY, currentTheme() === 'dark' ? 'light' : 'dark'); } catch { /* ignore */ }
      applyTheme();
    },
    settings: () => openSettings(btn.dataset.settings),
    'crs-overview': () => { $('#settings-dialog').close(); openCrsOverview(); }, // also before any file is open (#268)
    projects: () => openProjectsDialog(),
    'project-rename': async () => {
      if (!projects.current) { await projects.saveNow(); if (!projects.current) return toast(t('proj.off')); }
      const n = prompt(t('proj.renamePrompt'), projects.current.name);
      if (n && n.trim()) projects.rename(projects.current.id, n.trim());
    },
    'project-new': async () => {
      if (viewer.models.length && !confirm(t('proj.newConfirm'))) return;
      await projects.close();
      $('#projects-dialog').close();
    },
    folders: () => openFoldersDialog(),
    'folder-add': () => addFolder(),
    'folders-update': () => updateFromFolders(),
    'folders-check': () => checkFolders({ ask: true }),
    'proj-clear-cache': async () => { await projects.clearGeometryCache(); renderProjectsDialog(); toast(t('proj.cacheCleared'), true); },
    about: () => { renderVersion($('#about-version'), h); $('#about-dialog').showModal(); },
    'toggle-left': () => setPanelHidden('left', !document.body.classList.contains('hide-left')),
    'toggle-right': () => setPanelHidden('right', !document.body.classList.contains('hide-right')),
    compare: () => openCompareDialog(),
    ids: () => openIdsDialog(),
    drawing: () => openDrawingDialog(),
    'drawing-run': () => exportDrawing(),
    'plan-outline': () => exportPlanOutline(),
    'ids-run': () => runIds(),
    'ids-overview': () => showIdsOverview(),
    'ids-edit': async () => { const ids = await chosenIds(); if (ids !== false) openIdsEditor(ids?.text ?? null); },
    'compare-run': () => runCompare(),
    'box-select': () => setBoxSelect(!boxSelect.active),
    'plane-face': () => {
      if (!viewer.models.length) return toast(t('msg.loadFirst'));
      setPickPlaneMode(state.pickPlaneMode === 'face' ? false : 'face');
    },
    'plane-line': () => {
      if (!viewer.models.length) return toast(t('msg.loadFirst'));
      setPickPlaneMode(state.pickPlaneMode === 'line' ? false : 'line');
    },
    'look-face': () => {
      if (!viewer.models.length) return toast(t('msg.loadFirst'));
      setPickPlaneMode(state.pickPlaneMode === 'look' ? false : 'look');
    },
    'section-box': () => {
      if (!viewer.models.length) return toast(t('msg.loadFirst'));
      viewer.clearPlanes();
      viewer.addSectionBox(selectionBox() || viewer.sceneBox());
      renderPlanes();
    },
    'clear-planes': () => { viewer.clearPlanes(); renderPlanes(); },
    hide: () => hideSelected(),
    isolate: () => isolateSelected(),
    'show-all': () => showAll(),
    'toggle-spaces': () => toggleSpaces(),
    'ter-build': () => buildTerrain(),
    basemap: () => openBasemapDialog(),
    'bm-add': () => addBasemap(),
    terrain: () => openTerrainDialog(),
    volume: () => openVolumeDialog(),
    'vol-run': () => runVolumes(),
    'vol-csv': () => volumeCsv(),
    'vol-clear': () => { setVolResult(null); showVolumeMap(false); renderVolumes(); },
    'toggle-ortho': () => { if (walk.active) walk.stop(); setOrtho(!viewer.isOrtho); },
    walk: () => walk.toggle(),
    qto: () => qto.open(),
    cobie: () => openCobieDialog(),
    dashboard: () => openDashboard({ ensureIndex: () => filters.ensureIndex(), boundary: qto.bnd }),
    schedule: () => openSchedule(scheduleCtx()),
    sublayer: () => openSubLayer(),
    'mesh-export': () => openMeshExport(),
    geotech: () => openGeotech({ ensureIndex: () => filters.ensureIndex(), setSelection: (map) => qto.ctx.setSelection(map), qto: (opts) => qto.open(opts) }),
    'data-export': () => openDataExport({ ensureIndex: () => filters.ensureIndex(), filterMatches: () => filters.matches() }),
    'toggle-xray': () => setXray(!state.xray),
    'storey-cut': () => { state.storeyCut = !state.storeyCut; renderStoreyItems(); if (state.storey) showStorey(state.storey); },
    'toggle-alignments': () => {
      if (!allAlignments().length) return toast(t('aln.none')); // model alignments or drawn lines
      alignmentLayer.setVisible(!alignmentLayer.visible);
      setCheck($('#alignments-check'), alignmentLayer.visible);
    },
    'toggle-edit': () => setEditMode(!state.editMode),
    merge: () => openMergeDialog(),
    'merge-run': () => runMerge(),
    ...notesActions,
    split: () => openSplitDialog(),
    rules: () => openRules(),
    'split-run': () => runSplit(),
    'toggle-python': () => python.toggle(),
    'toggle-measure': () => setMeasureMode(measure.mode ? null : lastMeasureMode),
    'measure-close': () => closeMeasure(),
    'measure-clear': () => measure.clear(),
    'measure-copy': () => { navigator.clipboard?.writeText(measure.toText()); toast(t('measure.copied'), true); },
    screenshot: () => download(`vispecta-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`, dataUrlToBlob(viewer.screenshot())),
    help: () => $('#help-dialog').showModal(),
    'color-by-model': () => {
      // with the colour-blind friendly style, the models get Okabe–Ito colours
      const pal = colorStyle.name === 'cvd' ? OKABE_ITO.slice(0, 7) : PALETTE;
      viewer.models.forEach((m, i) => m.setColor(pal[i % pal.length]));
      renderModels();
      projects.touch?.();
    },
    // "Original colours" also clears colours given to single elements (IDS, filters, smart views) (#40)
    'reset-colors': () => resetColors(),
    'reset-view': () => resetView(),
    'reset-all': () => resetView({ all: true }),
    'open-samples': () => openSamples(btn.dataset.sample),
    corridor: () => openCorridorDialog(),
    'station-sets': () => openSetsDialog(),
    sight: () => openSightDialog(),
    ...clashActions,
    qc: () => openQcDialog(),
    'qc-run': () => runQc(),
    'qc-csv': () => qcCsv(),
    'schema-check': () => openSchemaDialog(),
    'sv-run': () => runSchema(),
    'sv-cancel': () => cancelSchema(),
    'sv-csv': () => svCsvDownload(),
    'sv-html': () => svHtmlDownload(),
    'sv-bcf': () => svIssues(),
    'toggle-trackparams': () => toggleTrackParams(),
    trackreport: () => openTrackReport(),
    'trk-csv': () => exportTrack('csv'),
    'trk-xlsx': () => exportTrack('xlsx'),
    'trk-pdf': () => exportTrack('pdf'),
    'sight-run': () => runSight(),
    'sight-clear': () => clearSight(),
    'cor-show': () => showCorridor(),
    'cor-find': () => findInCorridor(),
    'cor-clear': () => { corridor.clear(); setCorridorHits(null); renderCorridorHits(); secViewer?.planesChanged?.(); projects.touch?.(); },
  };
  actions[btn.dataset.action]?.();
});

// Drop-down menus in the toolbar. The pop-ups are positioned 'fixed' because the toolbar scrolls sideways.
function toggleMenu(btn) {
  const pop = $(`.menu-pop[data-pop="${btn.dataset.menu}"]`);
  const open = pop.hidden;
  closeMenus();
  if (!open) return;
  if (pop.dataset.pop === 'appearance') { renderColorStyles(); renderRenderStyles(); renderBackgrounds(); renderLighting(); renderPresentation(); }
  if (pop.dataset.pop === 'storeys') renderStoreyItems();
  const r = btn.getBoundingClientRect();
  pop.hidden = false;
  pop.style.top = `${r.bottom + 4}px`;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8))}px`;
  btn.classList.add('open');
}

function closeMenus() {
  for (const p of $$('.menu-pop')) p.hidden = true;
  for (const b of $$('.menu-btn.open')) b.classList.remove('open');
}
window.addEventListener('resize', closeMenus);
$('.toolbar').addEventListener('scroll', closeMenus);

function dataUrlToBlob(url) {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: head.slice(5, head.indexOf(';')) });
}

/** Picking: 'face' (a section through a face), 'line' (a section through two points, #324), 'look' (look at a face, #322) or false. */
export function setPickPlaneMode(mode) {
  state.pickPlaneMode = mode;
  linePick.a = null;
  $('[data-action="plane-face"]').classList.toggle('on', mode === 'face');
  $('[data-action="plane-line"]').classList.toggle('on', mode === 'line');
  $('[data-action="look-face"]').classList.toggle('on', mode === 'look');
  $('#viewport').classList.toggle('picking', !!mode);
  const hint = $('#mode-hint');
  hint.hidden = !mode;
  hint.textContent = t({ line: 'planes.lineHint', look: 'look.faceHint' }[mode] || 'planes.faceHint');
}

// a vertical section through two points (#324): on the model, or in the air at the height of the last point
const linePick = { a: null, y: null };
function linePlaneClick(hit) {
  let P = hit?.point.clone();
  if (!P) {
    const box = viewer.sceneBox();
    const y = linePick.y ?? (box.isEmpty() ? 0 : box.getCenter(new THREE.Vector3()).y);
    P = viewer.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    if (!P) return;
  }
  linePick.y = P.y;
  if (!linePick.a) { linePick.a = P; $('#mode-hint').textContent = t('planes.lineHint2'); return; }
  const d = P.clone().sub(linePick.a).setY(0);
  if (d.length() < 1e-3) return; // the same point again: wait for another
  // the normal faces the camera, so the side towards the viewer is cut away
  const n = new THREE.Vector3(d.z, 0, -d.x).normalize();
  if (n.dot(viewer.camera.position.clone().sub(linePick.a)) < 0) n.negate();
  const p = viewer.addPlane('custom', { normal: n, point: linePick.a });
  setPickPlaneMode(false);
  renderPlanes();
  autoSecView(p);
}

export function setEditMode(on) {
  state.editMode = on;
  for (const b of $$('[data-action="toggle-edit"]')) b.classList.toggle('on', on);
  document.body.classList.toggle('editing', on);
  renderProps();
}

function selectionBox() {
  if (!state.selection.size) return null;
  let box = null;
  for (const [m, set] of state.selection) {
    const b = m.getBox([...set]);
    if (b.isEmpty()) continue;
    box = box ? box.union(b) : b;
  }
  return box;
}

export function fitSelection() {
  const box = selectionBox();
  if (box && !box.isEmpty()) viewer.fitBox(box);
  else viewer.fitAll();
}

function hideSelected({ keepSelection = false } = {}) {
  if (!state.selection.size) return toast(t('msg.selectFirst'));
  for (const [m, set] of state.selection) m.hide(set);
  if (!keepSelection) clearSelection();
  refreshVisibilityUi();
}

export function isolateSelected() {
  if (!state.selection.size) return toast(t('msg.selectFirst'));
  for (const m of viewer.models) m.isolate(state.selection.get(m) || []);
  refreshVisibilityUi();
}

function showAll() {
  for (const m of viewer.models) m.showAll({ includeSpaces: state.spacesVisible });
  refreshVisibilityUi();
}

/** Original colours: no model colour and no element colours (IDS, filters, smart views, BCF). (#40) */
function resetColors() {
  if (comparison) endComparison();
  filters.resetColors();
  for (const m of viewer.models) { m.setColor(null); m.resetElementColors(); }
  renderModels();
  projects.touch?.();
}

/**
 * Reset view (#40): back to a clean view in one go – original colours, no transparency, X-ray,
 * isolation, storey or selection, everything shown, camera on the whole scene. Models, groups,
 * issues and IDS results stay. With `all`, section planes and measurements are removed too.
 */
function resetView({ all = false } = {}) {
  resetColors();
  for (const m of viewer.models) {
    m.resetElementOpacity();
    m._tonedDown = [];
    if (m.opacity < 1) m.setOpacity(1);
    m.showAll({ includeSpaces: state.spacesVisible });
  }
  if (state.xray) setXray(false);
  if (state.storey) showStorey(null);
  clearSelection();
  if (all) {
    viewer.clearPlanes();
    renderPlanes();
    if (measure.mode) setMeasureMode(null);
    measure.clear();
  }
  renderModels();
  refreshVisibilityUi();
  viewer.fitAll();
  toast(t(all ? 'msg.allReset' : 'msg.viewReset'), true);
}

function toggleSpaces() {
  state.spacesVisible = !state.spacesVisible;
  for (const m of viewer.models) {
    if (state.spacesVisible) m.show(m.spaceIds);
    else m.hide(m.spaceIds);
  }
  updateSpacesUi();
  refreshVisibilityUi();
}

export function updateSpacesUi() {
  setCheck($('#spaces-check'), state.spacesVisible);
}

document.addEventListener('keydown', (e) => {
  if (lineTool.active && !e.target.closest('input, textarea, select')) {
    if (e.key === 'Enter') { e.preventDefault(); finishLineTool(true); return; }
    if (e.key === 'Escape') { e.preventDefault(); finishLineTool(false); return; }
    if (e.key === 'Backspace') { e.preventDefault(); lineTool.pts.pop(); updateAlignments(); return; }
  }
  if (e.key === 'Escape' && movePick.model) { endMovePick(); return; }
  if (e.key === 'Escape' && tracker.playing) { setDrivePlaying(false); return; }
  if (e.target.closest('input, textarea, select, .cm-editor')) return;
  // with Ctrl or Cmd held a letter is the browser's (Ctrl+F find, Ctrl+H history ...): no letter
  // shortcut then, only Ctrl+O to open a file (#155) and keys the user gave an action (#320)
  const action = shortcutFor(e);
  if ((e.ctrlKey || e.metaKey) && /^[a-z]$/i.test(e.key) && e.key.toLowerCase() !== 'o' && !action) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && measure.selected != null && !measure.current) {
    e.preventDefault();
    measure.remove(measure.selected);
    return;
  }
  // single-character shortcuts can be turned off in Settings, for speech input (#205, WCAG 2.1.4);
  // on a focused tree row F, H and I still work
  if (!singleKeyShortcuts() && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('.node')) return;
  if (e.key === 'Escape') {
    if ($$('.menu-pop').some((p) => !p.hidden)) closeMenus();
    else if (state.pickPlaneMode) setPickPlaneMode(false);
    else if (boxSelect.active) setBoxSelect(false);
    else if (measure.cancel()) { /* handled by the measure tool */ }
    else if (notesCancel()) { /* handled by the annotations */ }
    else clearSelection();
  } else if (action) {
    if (e.ctrlKey || e.metaKey || e.altKey) e.preventDefault(); // not the browser's own Ctrl+… then
    runShortcut(action);
  } else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); stepStorey(e.key === 'PageUp' ? 1 : -1); }
  else if ((e.ctrlKey || e.metaKey) && e.key === 'o') { e.preventDefault(); $('#file-input').click(); }
});

// A key runs its action as its button does (#320); G (flags) has no button, and O does nothing while walking.
const KEY_ONLY = { flag: () => flagSelected(), 'toggle-ortho': () => { if (!walk.active) setOrtho(!viewer.isOrtho); } };
function runShortcut(id) {
  if (KEY_ONLY[id]) KEY_ONLY[id]();
  else $(`[data-action="${CSS.escape(id)}"]`)?.click();
}

// ========================================================================= tabs
for (const tab of $$('.tab')) {
  tab.addEventListener('click', () => {
    for (const x of $$('.tab')) x.classList.toggle('active', x === tab);
    for (const b of $$('.tab-body')) b.classList.toggle('active', b.id === `tab-${tab.dataset.tab}`);
    if (tab.dataset.tab === 'filters') filters.render();
    if (tab.dataset.tab === 'issues') { renderFlags(); issues.render(); }
    if (tab.dataset.tab === 'views') views.render();
  });
}

export function renderAll() {
  filters.render();
  renderFlags();
  issues.render();
  views.render();
  renderModels();
  renderTree();
  renderClasses();
  renderPlanes();
  applySelection();
}

export function refreshVisibilityUi() {
  refreshTreeEyes();
  renderClasses();
  renderStatus();
}


initNotes();
initBoxSelect();
// ==================================================================== stationing
// stationing format (#29): one setting for labels, fields, the section window, profiles, series and drawings
function applyStationFormat(fmt, { save = true } = {}) {
  if (save) setStationFormat(fmt); else stationFormat.value = fmt in STATION_FORMATS ? fmt : 'km';
  for (const sel of $$('.station-format')) sel.value = stationFormat.value;
  for (const p of viewer.planes) if (p.station) p.stationLabel = `${t('st.axis')} ${formatStation(stationAt(p.station.al, p.station.s))}`;
  alignmentLayer.rebuild();
  measure.refresh();
  renderPlanes();
  secViewer?.planesChanged?.();
  projects.touch?.();
}
for (const sel of $$('.station-format')) {
  sel.replaceChildren(...Object.entries(STATION_FORMATS).map(([k, ex]) => h('option', { value: k, text: ex })));
  sel.value = stationFormat.value;
  sel.addEventListener('change', (e) => applyStationFormat(e.target.value));
}

// Station marks of alignments: automatic, a fixed interval, or off (only the line)
function applyStationInterval() {
  const sel = $('#station-interval').value;
  $('#station-custom-wrap').hidden = sel !== 'custom';
  let v = sel;
  if (sel === 'custom') { const c = +$('#station-custom').value; v = Number.isFinite(c) && c > 0 ? c : 'auto'; }
  alignmentLayer.interval = v === 'auto' ? 'auto' : Number(v);
  alignmentLayer.rebuild();
  try { localStorage.setItem('onlineifc.stationInterval', JSON.stringify({ sel, custom: $('#station-custom').value })); } catch { /* ignore */ }
}
try {
  const saved = JSON.parse(localStorage.getItem('onlineifc.stationInterval') || 'null');
  if (saved) { $('#station-interval').value = saved.sel; $('#station-custom').value = saved.custom; }
} catch { /* ignore */ }
$('#station-interval').addEventListener('change', applyStationInterval);
$('#station-custom').addEventListener('change', applyStationInterval);
applyStationInterval();
// tangent points: a dumbbell where a straight, curve or transition begins (on by default)
{
  const cb = $('#tangent-marks');
  try { cb.checked = localStorage.getItem('vispecta.tangentMarks') !== '0'; } catch { /* ignore */ }
  alignmentLayer.tangentMarks = cb.checked;
  cb.addEventListener('change', () => {
    alignmentLayer.tangentMarks = cb.checked;
    alignmentLayer.rebuild();
    try { localStorage.setItem('vispecta.tangentMarks', cb.checked ? '1' : '0'); } catch { /* ignore */ }
  });
}
for (const cb of $$('[data-spot-show]')) {
  cb.checked = !!measure.spotShow[cb.dataset.spotShow];
  cb.addEventListener('change', () => measure.setSpotShow(cb.dataset.spotShow, cb.checked));
}

// ===================================================================== settings
// What is set once and kept in this browser: stationing, the look of the cut, measuring, the view.
// Most controls are the app's own (wired up where they belong, above and in app/profile.js); here
// only language, theme, view cube, depth shading and the point budget, which have a button or a
// card of their own too.
const BUDGET_KEY = 'vispecta.pointBudget';
const SINGLE_KEYS_KEY = 'vispecta.singleKeyShortcuts';
function singleKeyShortcuts() {
  try { return localStorage.getItem(SINGLE_KEYS_KEY) !== '0'; } catch { return true; }
}
function openSettings(section = null) {
  $('#settings-lang').value = getLang();
  let theme = null;
  try { theme = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  $('#settings-theme').value = ['dark', 'light', 'black'].includes(theme) ? theme : 'auto';
  $('#settings-viewcube').checked = !viewCube.el.hidden;
  $('#settings-orbit').value = viewer.orbitMode;
  $('#settings-edl').checked = !!viewer.edl;
  $('#settings-ao').checked = !!viewer.lighting.ao;
  $('#settings-shadow').checked = !!viewer.lighting.shadow;
  $('#settings-aa').checked = !!viewer.lighting.antialias;
  $('#settings-single-keys').checked = singleKeyShortcuts();
  let budget = null;
  try { budget = localStorage.getItem(BUDGET_KEY); } catch { /* ignore */ }
  $('#settings-budget').value = [...$('#settings-budget').options].some((o) => o.value === budget) ? budget : 'auto';
  const d = $('#settings-dialog');
  if (!d.open) d.showModal();
  // opened from a panel: its part of the settings
  const part = section && $(`#settings-dialog [data-settings-section="${section}"]`);
  if (part) { part.scrollIntoView({ block: 'start' }); part.querySelector('select, input')?.focus(); }
}
$('#settings-lang').addEventListener('change', (e) => {
  const sel = $('#lang-select');
  sel.value = e.target.value;
  sel.dispatchEvent(new Event('change'));
});
$('#settings-theme').addEventListener('change', (e) => {
  try {
    if (e.target.value === 'auto') localStorage.setItem(THEME_KEY, 'auto'); // follows the system (currentTheme)
    else localStorage.setItem(THEME_KEY, e.target.value);
  } catch { /* ignore */ }
  applyTheme();
});
$('#settings-viewcube').addEventListener('change', (e) => setViewCube(e.target.checked));
const ORBIT_KEY = 'vispecta.orbitMode';
try { viewer.setOrbitMode(localStorage.getItem(ORBIT_KEY)); } catch { /* ignore */ }
$('#settings-orbit').addEventListener('change', (e) => {
  viewer.setOrbitMode(e.target.value);
  try { localStorage.setItem(ORBIT_KEY, viewer.orbitMode); } catch { /* ignore */ }
});
$('#settings-edl').addEventListener('change', (e) => { setEdl(e.target.checked); renderModels(); });
$('#settings-keys').addEventListener('click', () => openShortcuts());
$('#settings-single-keys').addEventListener('change', (e) => {
  try { localStorage.setItem(SINGLE_KEYS_KEY, e.target.checked ? '1' : '0'); } catch { /* ignore */ }
});
// the report logo (#339)
function showReportLogo() {
  const logo = reportLogo();
  $('#report-logo-preview').hidden = !logo;
  if (logo) $('#report-logo-preview').src = logo.dataUrl;
  $('#report-logo-remove').hidden = !logo;
}
showReportLogo();
$('#report-logo-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { await setReportLogo(f); } catch (err) { toast(t('set.logoFailed', { error: err.message || err })); }
  showReportLogo();
});
$('#report-logo-pick').addEventListener('click', () => $('#report-logo-file').click());
$('#report-logo-remove').addEventListener('click', () => { clearReportLogo(); showReportLogo(); });
$('#settings-budget').addEventListener('change', (e) => {
  try { localStorage.setItem(BUDGET_KEY, e.target.value === 'auto' ? '' : e.target.value); } catch { /* ignore */ }
});

// ====================================================================== filters
const filters = new FilterPanel({
  viewer, h, toast, withLoading,
  root: $('#filters'),
  setSelection: (map) => {
    state.selection.clear();
    state.treeKeys.clear();
    for (const [m, ids] of map) if (ids.length) state.selection.set(m, new Set(ids));
    state.active = null;
    applySelection();
  },
  refreshVisibility: () => refreshVisibilityUi(),
});

const qto = new QtoTable({
  viewer, h, toast, download, state, addCloseX,
  ensureIndex: () => filters.ensureIndex(),
  setSelection: (map) => filters.ctx.setSelection(new Map([...map].map(([m, ids]) => [m, ids]))),
  alignments: () => allAlignments(), alnLabel, drawnPaths,
  drawArea: (onDone) => { viewer.setView('top'); startLineTool(onDone); },
}, $('#qto-dialog'));

// ======================================================================= issues
export const issues = new IssuesPanel({
  viewer, h, toast, download, state,
  root: $('#issues'),
  setSelection: (map) => {
    state.selection.clear();
    state.treeKeys.clear();
    for (const [m, ids] of map) if (ids.length) state.selection.set(m, new Set(ids));
    state.active = null;
    applySelection();
  },
  setSpacesVisible: (v) => { state.spacesVisible = v; updateSpacesUi(); },
  afterVisibility: () => { refreshVisibilityUi(); renderPlanes(); },
  // the issue report (#133): where an issue is, on the nearest alignment
  locate: (p) => (alignmentLayer.alignments?.length ? alignmentLayer.locate(p) : null),
  formatStation,
});

// 4D schedule (#346): selection from a task row, the visibility panel after a date change
const scheduleCtx = () => ({ setSelection: (map) => qto.ctx.setSelection(map), afterVisibility: () => refreshVisibilityUi() });

export const views = new ViewsPanel({
  // the 4D schedule date of a view (#346)
  schedule: () => scheduleState(), applySchedule: (s) => applyScheduleState(s, scheduleCtx()),
  viewer, h, toast, download, state, issues,
  // review flags in the workspace file (#334)
  flags: () => flagsToJSON() || [], mergeFlags: (list) => flagsMerge(list),
  // point clouds in the workspace file: names and settings (#52)
  cloudSettings: () => viewer.clouds.map(cloudSettings),
  restoreClouds: (list, opts) => { restoreCloudSettings(list, opts); renderModels(); cloudsChanged(); },
  workAreas: () => workAreasJSON(),
  restoreWorkAreas: (x) => setWorkAreas(x),
  root: $('#views'),
  setSelection: (map) => issues.ctx.setSelection(map),
  setSpacesVisible: (v) => issues.ctx.setSpacesVisible(v),
  afterVisibility: () => { refreshVisibilityUi(); renderPlanes(); renderModels(); },
  setXray: (on) => setXray(on),
});

/** Per model: alias, group, colour, alignments, coordinate system … as saved with the project. */
export function modelInfo() {
  return viewer.models.map((m) => ({ key: projects.keys.get(m) || null, name: m.name, alias: m.alias || null, group: m.groupId || null, color: m.overrideColor ? `#${m.overrideColor.getHexString()}` : null,
    // alignments: alias and visibility per alignment (#89); terrain: height colours on or off (#90)
    alignments: (m.alignments || []).some((a) => a.alias || a.hidden) ? m.alignments.map((a) => ({ alias: a.alias || null, hidden: !!a.hidden })) : undefined,
    crs: m.crs !== m.crsDetected ? m.crs || null : undefined, // a coordinate system chosen by hand (#107)
    heightSys: m.heightSys !== m.heightSysDetected ? m.heightSys || null : undefined, // a height system chosen by hand (#230)
    heightColors: m.terrain ? m.heightColors || false : undefined, contours: m.terrain ? m.contours || false : undefined,
    layer: m.layerDef || undefined })); // a soil layer from an offset: how to build it again (#375)
}

/** Applies modelInfo() again, to the models it names (by file key, else by name). */
export function restoreModelInfo(list) {
  for (const m of viewer.models) {
    const info = (list || []).find((i) => (i.key && i.key === projects.keys.get(m)) || i.name === m.name);
    m.alias = info?.alias || null;
    m.groupId = info?.group || null;
    (m.alignments || []).forEach((a, i) => {
      const ai = info?.alignments?.[i];
      a.hidden = !!ai?.hidden; a.alias = ai?.alias || null; a.name = a.alias || a.ifcName || a.name;
    });
    if (m.terrain && info && 'heightColors' in info) m.setHeightColors(info.heightColors || false);
    if (m.terrain && info && 'contours' in info && (info.contours || false) !== (m.contours || false)) setContours(m, info.contours || false);
    if (info && 'color' in info) m.setColor(info.color || null);
    if (info?.layer) m.layerDef = info.layer;
    if (info && info.crs !== undefined) m.crs = info.crs || null; // chosen by hand; else as the file says
    if (info && info.heightSys !== undefined) m.heightSys = info.heightSys || null;
    const g = groupOf(m);
    m.setGroupHidden(g ? !g.visible : false);
  }
}

// ===================================================================== projects
export const projects = new ProjectManager({
  viewer, views, issues, state, h, toast,
  clearModels: () => {
    lineEditor.end(false);
    drawnPaths.length = 0;
    stationSets.length = 0;
    flagsRestore([]);
    state.modelGroups = [];
    for (const m of [...viewer.models]) viewer.removeModel(m);
    for (const c of [...viewer.clouds]) viewer.removeCloud(c); // a project holds its point clouds too (#52)
    for (const d of [...drawings]) removeDrawing(d, { quiet: true }); // and its drawings
    viewer.projectCrs = null; viewer.displayCrs = []; viewer.exportCrs = null; setProjectCrsChosen(false); // and its coordinate system (#107)
    setWorkAreas(null); // and its work areas (#324)
    movesFromJSON(null); // and its models moved by hand (#326)
    state.selection.clear();
    state.treeKeys.clear();
    state.active = null;
    afterModelsChanged();
  },
  openFiles: (files, keys) => openIfcFiles(files, keys),
  openClouds: (files) => openCloudFiles(files),
  openDrawings: (files) => openCadFiles(files),
  afterRestore: () => { updateSpacesUi(); afterModelsChanged(); },
  getExtra: () => ({
    lines: drawnPaths.map((p) => ({ name: p.name, pts: pathPoints(p), ...(p.hidden ? { hidden: true } : {}) })),
    groups: state.modelGroups.map(({ id, name, visible, open }) => ({ id, name, visible, open })),
    models: modelInfo(),
    stationFormat: stationFormat.value, // the client's stationing format stays with the project (#29)
    annotEdits: annotEdits.size ? [...annotEdits] : undefined, // points chosen by hand (#48)
    drawDims: drawDims.size ? [...drawDims] : undefined, // dimensions and labels (#336)
    drawingPresets: userPresets.length ? userPresets : undefined, // drawing presets (#51)
    clouds: viewer.clouds.length ? viewer.clouds.map(cloudSettings) : undefined, // point cloud settings (#52)
    cloudSlab: viewer.cloudSlab,
    // the project's coordinate system and the definitions of the user's own systems (#107)
    projectCrs: viewer.projectCrs || null, projectCrsChosen,
    displayCrs: viewer.displayCrs.length ? viewer.displayCrs : undefined, // extra display systems (#229)
    exportCrs: viewer.exportCrs || undefined, // the system map coordinates are exported in (#229)
    crsDefs: customDefs([viewer.projectCrs, ...viewer.displayCrs, viewer.exportCrs, ...viewer.models.map((m) => m.crs), ...viewer.clouds.map((c) => c.crs), ...(viewer.drawings || []).map((d) => d.ortho && d.data.crs)].filter(Boolean)),
    corridor: corridor.def ? { path: corridor.def.al.name, drawn: !!corridor.def.al.drawn, offsets: corridor.def.offsets, from: corridor.def.from, to: corridor.def.to } : null, // (#26)
    annotations: notes.items.length ? notes.toJSON() : undefined, // notes and arrows in the view (#130)
    clash: clashState(), // clash results with their status (#144)
    ids: idsProjectState(), // the latest IDS check (#376)
    stationSets: stationSets.length ? setsToJSON() : undefined, // cross-section sets (#218)
    profileNotes: profNotes.length ? profNotesToJSON() : undefined, // texts, arrows and clouds in the profile (#295)
    workAreas: workAreasJSON(), // (#324)
    flags: flagsToJSON(), // review flags (#334)
    modelMoves: movesToJSON(), // models moved by hand, per file name (#326)
    sheets: sheetsToJSON(), // drawing sheets and own title blocks (#338)
  }),
  setExtra: (x) => {
    setWorkAreas(x?.workAreas);
    setSheets(x?.sheets);
    // drawing presets of the project join the ones in this browser (#51)
    for (const pr of x?.drawingPresets || []) if (pr?.name && !userPresets.some((q) => q.name === pr.name)) userPresets.push(pr);
    renderPresetSelect();
    annotEdits.clear();
    for (const [k, e] of x?.annotEdits || []) annotEdits.set(k, { removed: e.removed || [], added: e.added || [] });
    drawDims.clear();
    for (const [k, list] of x?.drawDims || []) if (Array.isArray(list)) drawDims.set(k, list.filter((it) => it?.kind && Array.isArray(it.pts)));
    drawnPaths.length = 0;
    for (const l of x?.lines || []) drawnPaths.push(Object.assign(makePath(l.name, l.pts), l.hidden ? { hidden: true } : {}));
    state.modelGroups = (x?.groups || []).map((g) => ({ ...g }));
    restoreModelInfo(x?.models);
    if (x?.stationFormat) applyStationFormat(x.stationFormat);
    addDefs(x?.crsDefs);
    if (x && 'projectCrs' in x) { viewer.projectCrs = x.projectCrs || null; setProjectCrsChosen(x.projectCrsChosen); }
    viewer.displayCrs = Array.isArray(x?.displayCrs) ? x.displayCrs.filter((c) => typeof c === 'string').slice(0, 2) : [];
    viewer.exportCrs = typeof x?.exportCrs === 'string' ? x.exportCrs : null;
    restoreCloudSettings(x?.clouds || [], { slab: x?.cloudSlab });
    movesFromJSON(x?.modelMoves);
    for (const m of viewer.models) m.move = modelMoves.get(m.name) || null; // (#326)
    crsChanged({ quiet: true });
    updateAlignments();
    const cd = x?.corridor, cal = cd && allAlignments().find((a) => a.name === cd.path && !!a.drawn === cd.drawn);
    if (cal) corridor.set({ al: cal, offsets: cd.offsets, from: cd.from, to: cd.to }); else corridor.clear();
    setsFromJSON(x?.stationSets);
    flagsRestore(x?.flags);
    notes.fromJSON(x?.annotations || []);
    profNotesFromJSON(x?.profileNotes);
    restoreClashes(x?.clash || null);
    restoreIdsResults(x?.ids || null);
    renderModels();
  },
});
// saved views: in the open project when project storage is on, else in one list for this browser (#148)
views.useBrowserList(!projects.enabled, { load: true });
viewer.addEventListener('modelremoved', ({ model }) => projects.modelRemoved(model));
projects.addEventListener('change', () => { renderProjectBar(); if (!viewer.models.length) renderRecentProjects(); if ($('#projects-dialog').open) renderProjectsDialog(); });

/** Recent projects on the start screen. */
export async function renderRecentProjects() {
  const box = $('#recent-projects');
  if (!projects.enabled) { box.hidden = true; return; }
  const n = await projects.renderList($('#recent-list'), { limit: 4 });
  box.hidden = n === 0;
}

/** The project line at the top of the Models tab. */
export function renderProjectBar() {
  const bar = $('#project-bar');
  bar.hidden = !viewer.models.length;
  if (bar.hidden) return;
  $('#project-name').textContent = projects.current?.name || t('proj.unsaved');
  $('#project-status').textContent = projects.statusText();
}

async function renderProjectsDialog() {
  $('#proj-enabled').checked = projects.enabled;
  const n = await projects.renderList($('#proj-list'), { onOpen: () => $('#projects-dialog').close() });
  $('#proj-empty').hidden = n > 0;
  const u = await projects.usage();
  $('#proj-usage').textContent = t('proj.usage', { files: projects.fmtBytes(u.files), geom: projects.fmtBytes(u.geom), free: u.quota ? projects.fmtBytes(u.quota) : '?' });
}

function openProjectsDialog() {
  renderProjectsDialog();
  $('#projects-dialog').showModal();
}
$('#proj-enabled').addEventListener('change', (e) => {
  if (!e.target.checked && !confirm(t('proj.disableConfirm'))) { e.target.checked = true; return; }
  projects.setEnabled(e.target.checked);
  views.useBrowserList(!projects.enabled); // the views follow the project storage (#148)
});
renderRecentProjects();
initFolders();
{ let on = true; try { on = localStorage.getItem(VIEWCUBE_KEY) !== '0'; } catch { /* ignore */ } setViewCube(on); }

// ================================================== ortho, X-ray and storeys
export function setOrtho(on) {
  viewer.setOrthographic(on);
  if (!$('#ortho-check')) return;
  setCheck($('#ortho-check'), on);
  renderStatus();
}

function setXray(on) {
  state.xray = on;
  for (const m of viewer.models) m.setXray(on ? state.selection.get(m) || [] : null);
  setCheck($('#xray-check'), on);
  if (on && !state.selection.size) toast(t('msg.xrayHint'), true);
  renderStatus();
}

/** All storeys of all models, sorted by elevation: [{model, id, name, elevation}] */
function allStoreys() {
  const out = [];
  for (const m of viewer.models) {
    const walk = (n) => {
      if (m.typeName(n.expressID) === 'IfcBuildingStorey') {
        const line = m.api.GetLine(m.modelID, n.expressID, false);
        const ev = line?.Elevation;
        const v = ev && typeof ev === 'object' ? Number(ev._representationValue ?? ev.value) : NaN;
        out.push({ model: m, id: n.expressID, node: n, name: m.label(n.expressID), elevation: Number.isFinite(v) ? v * (m.lengthScale || 1) : null });
      }
      for (const c of n.children || []) walk(c);
    };
    if (m.tree) walk(m.tree);
  }
  return out.sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0));
}

/**
 * The storey menu: one list per model (the model's name as heading when several models have
 * storeys), highest storey first, the elevation to the right. Above it: show all, step up / down
 * and the plan cut switch.
 */
function renderStoreyItems() {
  const box = $('#storey-items');
  const list = allStoreys().filter((st) => st.model.visible);
  const isActive = (st) => state.storey?.id === st.id && state.storey?.model === st.model;
  const elev = (v) => (v === null ? '–' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', decimalSign())}`);
  const row = (st) => {
    const b = h('button', { class: `sto-row${isActive(st) ? ' active' : ''}`, title: `${st.name}${st.elevation !== null ? ` · ${elev(st.elevation)} m` : ''}` },
      h('span', { class: 'sto-dot' }), h('span', { class: 'sto-name', text: st.name }), h('span', { class: 'sto-elev', text: elev(st.elevation) }));
    b.addEventListener('click', () => { closeMenus(); showStorey(st); });
    return b;
  };
  if (!list.length) { box.replaceChildren(h('div', { class: 'menu-empty', text: t('mi.noStoreys') })); return; }

  const stepBtn = (icon, title, dir) => h('button', { class: 'btn xs', html: icon, title, onclick: (e) => { e.stopPropagation(); stepStorey(dir); renderStoreyItems(); } });
  const cut = h('label', { class: 'sto-cut', title: t('mi.storeyCutDesc') },
    h('input', { type: 'checkbox', checked: state.storeyCut, onchange: (e) => { state.storeyCut = e.target.checked; if (state.storey) showStorey(state.storey); } }),
    h('span', { text: t('mi.storeyCut') }));
  const head = h('div', { class: 'sto-head' },
    h('button', { class: `btn xs${state.storey ? '' : ' active'}`, text: t('mi.allStoreys'), onclick: () => { closeMenus(); showStorey(null); } }),
    h('span', { class: 'spacer' }),
    stepBtn(ICONS.chevronUp, t('sto.up'), 1), stepBtn(ICONS.chevronDown, t('sto.down'), -1), cut);

  const byModel = new Map();
  for (const st of list) { if (!byModel.has(st.model)) byModel.set(st.model, []); byModel.get(st.model).push(st); }
  const multi = byModel.size > 1;
  const groups = [...byModel].map(([m, sts]) => h('div', { class: 'sto-group' },
    multi ? h('div', { class: 'sto-model', title: m.name }, h('span', { text: m.displayName }), h('small', { text: String(sts.length) })) : null,
    [...sts].reverse().map(row)));
  box.replaceChildren(head, h('div', { class: 'sto-list' }, groups), h('div', { class: 'sto-foot', text: t('sto.hint') }));
}

/** The storey menu is shown when the visible models have storeys; its badge names the shown storey. */
export function updateStoreyMenu() {
  const any = viewer.models.some((m) => m.visible) && allStoreys().some((st) => st.model.visible);
  $('#storey-menu').hidden = !any;
  const badge = $('#storey-badge');
  badge.hidden = !state.storey;
  if (state.storey) badge.textContent = state.storey.model.label(state.storey.id);
}

/** Colour styles for the original colours (View menu). */
function renderColorStyles() {
  const box = $('#color-style-items');
  box.replaceChildren(...Object.keys(COLOR_STYLES).map((name) => {
    const on = colorStyle.name === name;
    const b = h('button', { class: `menu-item small-item${on ? ' active' : ''}`, title: t(`cs.${name}Desc`) },
      h('span', { class: `mi-icon cs-swatch cs-${name}` }),
      h('span', { class: 'mi-text' }, h('b', { text: t(`cs.${name}`) }), h('small', { text: t(`cs.${name}Desc`) })),
      on ? h('span', { class: 'mi-tick', html: ICONS.check }) : null);
    b.addEventListener('click', (e) => { e.stopPropagation(); setColorStyle(name); renderColorStyles(); });
    return b;
  }));
}
function setColorStyle(name) {
  colorStyle.name = COLOR_STYLES[name] !== undefined ? name : 'original';
  applyCvdColors();
  for (const m of viewer.models) m.refreshColors();
  if (comparison) { showComparison(comparison, { showUnchanged: comparison.showUnchanged }); renderComparison(); }
  viewer.invalidate?.();
  try { localStorage.setItem('onlineifc.colorStyle', colorStyle.name); } catch { /* ignore */ }
}
try { const v = localStorage.getItem('onlineifc.colorStyle'); if (v && v in COLOR_STYLES) colorStyle.name = v; } catch { /* ignore */ }
// Render styles (#321): small cube icons, the surface and which lines
const RS_ICONS = {
  shaded: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" fill="currentColor" opacity=".55" stroke="none"/>',
  edges: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" fill="currentColor" opacity=".3"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  triangles: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" fill="currentColor" opacity=".3"/><path d="M4 7.5 12 12l8-4.5M12 12v9M4 7.5l8 13.5M12 3l8 13.5M4 16.5 20 7.5"/>',
  wireframe: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5 12 12l8-4.5M12 12v9"/>',
};
function renderRenderStyles() {
  $('#render-style-items').replaceChildren(...Object.keys(RENDER_STYLES).map((name) => {
    const on = viewer.renderStyle === name;
    const b = h('button', { class: `menu-item small-item${on ? ' active' : ''}`, 'data-render-style': name, title: t(`rs.${name}Desc`) },
      h('span', { class: 'mi-icon', html: `<svg viewBox="0 0 24 24" aria-hidden="true">${RS_ICONS[name]}</svg>` }),
      h('span', { class: 'mi-text' }, h('b', { text: t(`rs.${name}`) }), h('small', { text: t(`rs.${name}Desc`) })),
      on ? h('span', { class: 'mi-tick', html: ICONS.check }) : null);
    b.addEventListener('click', (e) => { e.stopPropagation(); viewer.setRenderStyle(name); renderRenderStyles(); });
    return b;
  }));
}

// Background of the 3D view (#321): the theme's, one colour or a vertical gradient; remembered in the browser
const BG_KEY = 'onlineifc.background';
const isHex = (x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
const bgChoice = { kind: 'theme', solid: '#ffffff', top: '#dfe6ee', bottom: '#ffffff' };
try { const v = JSON.parse(localStorage.getItem(BG_KEY) || 'null'); if (v && ['theme', 'solid', 'gradient'].includes(v.kind)) for (const k of ['solid', 'top', 'bottom']) if (isHex(v[k])) bgChoice[k] = v[k]; if (v) bgChoice.kind = ['theme', 'solid', 'gradient'].includes(v.kind) ? v.kind : 'theme'; } catch { /* ignore */ }
function applyBackground() {
  const c = bgChoice;
  viewer.setBackground(c.kind === 'solid' ? { top: c.solid, bottom: c.solid } : c.kind === 'gradient' ? { top: c.top, bottom: c.bottom } : null);
  try { localStorage.setItem(BG_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}
applyBackground();
function renderBackgrounds() {
  const pick = (key, label) => {
    const inp = h('input', { type: 'color', value: bgChoice[key] });
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('input', () => { bgChoice[key] = inp.value; bgChoice.kind = key === 'solid' ? 'solid' : 'gradient'; applyBackground(); });
    inp.addEventListener('change', () => renderBackgrounds());
    return h('label', {}, inp, h('span', { text: t(label) }));
  };
  const swatch = { theme: 'var(--viewport)', solid: bgChoice.solid, gradient: `linear-gradient(180deg, ${bgChoice.top}, ${bgChoice.bottom})` };
  const item = (kind) => {
    const on = bgChoice.kind === kind;
    const b = h('button', { class: `menu-item small-item${on ? ' active' : ''}`, 'data-background': kind, title: t(`bgc.${kind}Desc`) },
      h('span', { class: 'mi-icon', style: `background: ${swatch[kind]}` }),
      h('span', { class: 'mi-text' }, h('b', { text: t(`bgc.${kind}`) }), h('small', { text: t(`bgc.${kind}Desc`) })),
      on ? h('span', { class: 'mi-tick', html: ICONS.check }) : null);
    b.addEventListener('click', (e) => { e.stopPropagation(); bgChoice.kind = kind; applyBackground(); renderBackgrounds(); });
    return b;
  };
  $('#background-items').replaceChildren(...[item('theme'), item('solid'),
    bgChoice.kind === 'solid' && h('div', { class: 'menu-sub' }, pick('solid', 'bgc.colour')),
    item('gradient'),
    bgChoice.kind === 'gradient' && h('div', { class: 'menu-sub' }, pick('top', 'bgc.top'), pick('bottom', 'bgc.bottom'))].filter(Boolean));
}

// Lighting (#344): presets, light and ambient level, ambient occlusion, ground shadow, anti-aliasing; remembered in the browser
const LIGHT_KEY = 'onlineifc.lighting';
try {
  const v = JSON.parse(localStorage.getItem(LIGHT_KEY) || 'null');
  if (v) viewer.setLighting({ preset: v.preset, intensity: clampNum(v.intensity, 0.2, 2, 1), ambient: clampNum(v.ambient, 0, 2, 1), ao: !!v.ao, shadow: !!v.shadow });
} catch { /* ignore */ }
function clampNum(x, lo, hi, def) { return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def; }
function setLighting(patch) {
  viewer.setLighting(patch);
  try { localStorage.setItem(LIGHT_KEY, JSON.stringify(viewer.lighting)); } catch { /* ignore */ }
}
function renderLighting() {
  const L = viewer.lighting;
  const slider = (key, label, min, max) => {
    const inp = h('input', { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(L[key]), 'data-lighting': key, 'aria-label': t(label) });
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('input', () => setLighting({ [key]: Number(inp.value) }));
    return h('label', {}, h('span', { text: t(label) }), inp);
  };
  const preset = (name) => {
    const on = L.preset === name;
    const b = h('button', { class: `menu-item small-item${on ? ' active' : ''}`, 'data-light-preset': name, title: t(`lt.${name}Desc`) },
      h('span', { class: 'mi-icon', html: ICONS.sun }),
      h('span', { class: 'mi-text' }, h('b', { text: t(`lt.${name}`) }), h('small', { text: t(`lt.${name}Desc`) })),
      on ? h('span', { class: 'mi-tick', html: ICONS.check }) : null);
    b.addEventListener('click', (e) => { e.stopPropagation(); setLighting({ preset: name }); renderLighting(); });
    return b;
  };
  $('#lighting-items').replaceChildren(...Object.keys(LIGHT_PRESETS).map(preset),
    h('div', { class: 'menu-sub' }, slider('intensity', 'lt.intensity', 0.2, 2), slider('ambient', 'lt.ambient', 0, 2)));
}
// ambient occlusion, ground shadow and anti-aliasing are set once, so they live in Settings → View
$('#settings-ao').addEventListener('change', (e) => setLighting({ ao: e.target.checked }));
$('#settings-shadow').addEventListener('change', (e) => setLighting({ shadow: e.target.checked }));
$('#settings-aa').addEventListener('change', (e) => { setLighting({ antialias: e.target.checked }); toast(t('lt.aaReload')); });

/** The colour-blind friendly style also changes the comparison and IDS colours (3D and panels). */
function applyCvdColors() {
  const cvd = colorStyle.name === 'cvd';
  setCompareColors(cvd);
  setIdsColors(cvd);
  document.documentElement.toggleAttribute('data-cvd', cvd);
}
applyCvdColors();

let storeyPlane = null;
function showStorey(st) {
  if (storeyPlane) { viewer.removePlane(storeyPlane); storeyPlane = null; }
  state.storey = st ? { model: st.model, id: st.id } : null;
  if (!st) {
    showAll();
    renderPlanes();
    updateStoreyMenu();
    return;
  }
  const ids = descendantIds(st.model, st.node);
  for (const m of viewer.models) m.isolate(m === st.model ? ids : []);
  if (state.storeyCut && st.elevation !== null) {
    storeyPlane = viewer.addPlane('y');
    const y = viewer.fromIfc(0, 0, st.elevation + 1.2).y;
    viewer.setPlanePos(storeyPlane, y);
  }
  refreshVisibilityUi();
  renderPlanes();
  updateStoreyMenu();
  const b = st.model.getBox(ids);
  if (!b.isEmpty()) viewer.fitBox(b);
  toast(t('msg.storeyShown', { name: st.name }), true);
}

function stepStorey(dir) {
  const list = allStoreys();
  if (!list.length) return;
  let i = state.storey ? list.findIndex((x) => x.id === state.storey.id && x.model === state.storey.model) : -1;
  i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, i + dir));
  showStorey(list[i]);
}

// ===================================================================== opacity
for (const r of $$('[data-sel-opacity]')) {
  r.addEventListener('input', () => {
    for (const other of $$('[data-sel-opacity]')) if (other !== r) other.value = r.value;
    for (const [m, set] of state.selection) m.setElementOpacity(set, +r.value);
  });
}
$('#measure-lock-xy').addEventListener('change', (e) => { measure.lockXY = e.target.checked; });

// ======================================================================= status
export function renderStatus() {
  viewer.invalidate(); // the status changes with almost every change of the scene
  updateCrsChip();
  const models = viewer.models.length;
  const cloudPts = viewer.clouds.reduce((n, c) => n + c.count, 0);
  if (!models && !cloudPts) { $('#statusbar').textContent = t('status.ready'); return; }
  if (!models) { $('#statusbar').textContent = t('status.clouds', { n: viewer.clouds.length, pts: fmtNum(cloudPts) }); return; }
  let elements = 0, hidden = 0;
  for (const m of viewer.models) { elements += m.elementIds.size; hidden += m.hidden.size; }
  const sel = selectionCount();
  $('#statusbar').textContent = [
    t('status.models', { n: models }),
    t('status.elements', { n: fmtNum(elements) }),
    cloudPts ? t('status.clouds', { n: viewer.clouds.length, pts: fmtNum(cloudPts) }) : null,
    hidden ? t('status.hidden', { n: fmtNum(hidden) }) : null,
    sel ? t('status.selected', { n: fmtNum(sel) }) : null,
    viewer.planes.length ? t('status.sections', { n: viewer.planes.length }) : null,
    state.editMode ? t('status.editMode') : null,
    viewer.isOrtho ? t('status.ortho') : null,
    walk.active ? t('status.walk', { speed: walk.speed.toFixed(1) }) : null,
    state.xray ? t('status.xray') : null,
    state.storey ? t('status.storey', { name: state.storey.model.label(state.storey.id) }) : null,
    measure.mode ? t(`measure.${measure.mode}`) : null,
  ].filter(Boolean).join('  ·  ');
}

// ====================================================================== helpers

window.addEventListener('beforeunload', (e) => {
  if (viewer.models.some((m) => m.changes.length) || issues.dirty) { e.preventDefault(); e.returnValue = ''; }
});

renderAll();

// For debugging in the console
// ================================================================ installable app
// Files opened with the installed app (file handler in the manifest)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((fh) => fh.getFile()));
    openFiles(files);
  });
}
// Service worker: offline use and fast start (only in the built app, not in the dev server)
if (import.meta.env.PROD && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('service worker', e)));
}

// ======================================================================= undo / redo (#67)
// Snapshots of what the user changes (see history.js): visibility and colours of elements and models,
// model groups, section planes, measurements, drawn lines and the corridor.
const modelUid = new WeakMap();
let modelSeq = 0;
const uidOf = (m) => { if (!modelUid.has(m)) modelUid.set(m, ++modelSeq); return modelUid.get(m); };

// Per model, the last hidden/colour/transparency lists and a number for each: a snapshot shares the lists
// that did not change, and its key holds the numbers. On a model with 150k coloured elements every
// snapshot held its own copies (about 9 MB each, 50 kept) and every click stringified them.
const looksOf = new WeakMap();
let looksSeq = 0;
function looks(m) {
  let c = looksOf.get(m);
  if (c && c.looks === m.looks) return c;
  const part = (old, arr) => {
    const json = JSON.stringify(arr);
    return old && old.json === json ? old : { arr, json, id: ++looksSeq };
  };
  c = { looks: m.looks, hidden: part(c?.hidden, [...m.hidden]), colors: part(c?.colors, [...m.elementColor]), opac: part(c?.opac, [...m.elementOpacity]) };
  looksOf.set(m, c);
  return c;
}

function captureState() {
  const st = {
    models: viewer.models.map((m) => ({
      m, ...((c) => ({ hidden: c.hidden.arr, colors: c.colors.arr, opac: c.opac.arr, looksKey: [c.hidden.id, c.colors.id, c.opac.id] }))(looks(m)),
      vis: m.ownVisible !== false, color: m.overrideColor ? m.overrideColor.getHex() : null, opacity: m.opacity, group: m.groupId || null,
      move: m.move || null, // (#326)
      edit: m.editPos ?? 0, // IFC edits in effect (#343)
    })),
    groups: state.modelGroups.map((g) => ({ ...g })),
    planes: viewer.planes.map((p) => ({
      axis: p.axis, axisVec: p.axisVec.toArray(), n: p.plane.normal.toArray(), c: p.plane.constant,
      enabled: p.enabled, cut3d: p.cut3d !== false, boxPart: p.boxPart || null,
      station: p.station ? { al: p.station.al, s: p.station.s, T: p.station.T.toArray() } : null,
      anchor: p.anchor ? p.anchor.toArray() : null,
    })),
    measures: [...measure.items],
    lines: drawnPaths.map((p) => ({ p, name: p.name, hidden: !!p.hidden, pts: pathPoints(p) })),
    alignments: viewer.models.flatMap((m) => (m.alignments || []).map((a) => ({ a, hidden: !!a.hidden, alias: a.alias || null }))), // (#89)
    corridor: corridor.def ? { ...corridor.def, offsets: [...corridor.def.offsets] } : null,
    areas: workAreasJSON() || null, // work areas (#324)
    // annotated points removed / added by hand in the section window (#48)
    points: [...annotEdits].map(([k, e]) => [k, { removed: e.removed.map((q) => [...q]), added: e.added.map((q) => [...q]) }]),
    flags: flags.map((f) => ({ ...f })), // review flags (#334)
    dims: [...drawDims].map(([k, l]) => [k, l]), // dimensions and labels (#336): items are replaced, never changed
  };
  const r = (x) => Math.round(x * 1e4) / 1e4;
  const key = JSON.stringify({
    models: st.models.map((x) => [uidOf(x.m), x.looksKey, x.vis, x.color, x.opacity, x.group, x.move, x.edit, fileOf.get(x.m)?.n || 0]),
    groups: st.groups.map((g) => [g.id, g.name, g.visible]),
    planes: st.planes.map((p) => [p.axis, p.n.map(r), r(p.c), p.enabled, p.cut3d, p.boxPart, p.station ? [p.station.al.id || p.station.al.name, r(p.station.s)] : null]),
    measures: st.measures.map((m) => m.id),
    lines: st.lines.map((l) => [l.p.id, l.name, l.hidden, l.pts.map((q) => q.map(r))]),
    alignments: st.alignments.map((x) => [x.hidden, x.alias]),
    corridor: st.corridor ? [st.corridor.al.id || st.corridor.al.name, st.corridor.offsets, r(st.corridor.from), r(st.corridor.to)] : null,
    points: st.points,
    areas: st.areas,
    flags: st.flags.map((f) => [f.guid, f.color, f.note]),
    dims: st.dims,
  });
  return { key, models: viewer.models.map(uidOf).join(','), state: st };
}

// A model whose file was rewritten and opened again (a change of class, #331) keeps its place in the
// history (same uid). fileOf: model -> {blob, edit}: its file, equal to the model at that editPos.
// Undo or redo across the rewrite opens the other file again; snapshots of that model at another
// editPos are dropped then, as the new model has no journal of them.
const fileOf = new WeakMap();
let fileSeq = 0;

async function swapFile(cur, file, changes) {
  const nm = await loadBytes(cur.name, file.blob, { replace: cur });
  modelUid.set(nm, uidOf(cur));
  fileOf.set(nm, file);
  nm.changes = changes;
  return nm;
}

/** Replaces a model by a rewritten file of it (undoable). Returns the new model. */
export async function replaceModelFile(old, blob, description) {
  history.commit();
  const before = history.current;
  fileOf.set(old, { blob: new Blob([await old.getBytes()]), edit: old.editPos ?? 0, n: ++fileSeq });
  const nm = await swapFile(old, { blob, edit: 0, n: ++fileSeq }, [...old.changes, { time: new Date(), description }]);
  nm.version = (old.version || 0) + 1;
  // hidden elements, colours … carry over to the new model; the state before stays on the undo stack
  restoreState({ ...before.state, models: before.state.models.map((x) => (x.m === old ? { ...x, m: nm, edit: 0 } : x)) });
  history.commit();
  return nm;
}

function restoreState(st) {
  // a model to open again from its other file first (#331); the rest follows once it is open
  for (const x of st.models) {
    if (viewer.models.includes(x.m) || !fileOf.has(x.m)) continue;
    const cur = viewer.models.find((v) => uidOf(v) === uidOf(x.m));
    if (!cur) continue;
    const gone = x.m, file = fileOf.get(gone);
    swapFile(cur, file, gone.changes).then((nm) => {
      history.rewrite((snap) => {
        const y = snap.state.models.find((q) => q.m === gone);
        if (!y) return true;
        y.m = nm;
        if (y.edit !== file.edit) return false;
        y.edit = 0;
        return true;
      });
      for (const y of st.models) if (y.m === gone) { y.m = nm; y.edit = 0; } // also when it is no longer a snapshot
      history.restoring = true;
      try { restoreState(st); } finally { history.restoring = false; }
      history.settled();
    }, (e) => { console.error(e); toast(e.message || String(e)); });
    return;
  }
  let ifcEdited = false;
  // models: colours, transparency and hidden elements, own visibility, colour, opacity, group
  for (const x of st.models) {
    const m = x.m;
    if (!viewer.models.includes(m)) continue;
    m.elementOpacity = new Map(x.opac);
    m.setElementColors(new Map(x.colors));
    m.hidden.clear();
    m.hide(x.hidden);
    m.setVisible(x.vis);
    m.setColor(x.color);
    m.setOpacity(x.opacity);
    m.groupId = x.group;
    if (JSON.stringify(m.move || null) !== JSON.stringify(x.move)) setMove(m, x.move); // (#326)
    if (x.edit !== undefined && m.editPos !== x.edit) { m.rewindEdits(x.edit); ifcEdited = true; }
  }
  if (ifcEdited) { renderTree(); renderProps({ keepScroll: true }); }
  state.modelGroups = st.groups.map((g) => ({ ...g }));
  for (const m of viewer.models) { const g = state.modelGroups.find((x) => x.id === m.groupId); m.setGroupHidden(g ? !g.visible : false); }
  for (const x of st.alignments || []) { x.a.hidden = x.hidden; x.a.alias = x.alias; x.a.name = x.alias || x.a.ifcName || x.a.name; } // (#89)
  // drawn lines first: station planes and the corridor may lie on them
  drawnPaths.length = 0;
  for (const l of st.lines) {
    const g = makePath(l.name, l.pts);
    Object.assign(l.p, { name: l.name, hidden: l.hidden, poly: g.poly, cum: g.cum, length: g.length, zs: g.zs });
    drawnPaths.push(l.p);
  }
  if (st.corridor) corridor.set({ ...st.corridor, offsets: [...st.corridor.offsets] }); else corridor.clear();
  setCorridorHits(null);
  // section planes – only rebuilt when they differ (rebuilding replaces the plane objects, and the
  // section window would lose its plane); the section window stays on the plane at the same place
  const planeSig = (list) => JSON.stringify(list.map((p) => [p.axis, p.n.map((v) => v.toFixed(6)), p.c.toFixed(5), p.enabled, p.cut3d, p.boxPart, p.station ? [p.station.al.id || p.station.al.name, p.station.s.toFixed(4)] : null]));
  const nowPlanes = captureState().state.planes;
  const svIndex = secViewer?.isOpen ? viewer.planes.indexOf(secViewer.plane) : -1;
  if (planeSig(nowPlanes) !== planeSig(st.planes)) viewer.clearPlanes();
  for (const s of planeSig(nowPlanes) !== planeSig(st.planes) ? st.planes : []) {
    const e = viewer.addPlane(s.axis === 'custom' ? 'x' : s.axis);
    e.axis = s.axis;
    e.axisVec.fromArray(s.axisVec);
    e.plane.normal.fromArray(s.n);
    e.plane.constant = s.c;
    e.enabled = s.enabled;
    if (!s.cut3d) e.cut3d = false;
    if (s.boxPart) e.boxPart = s.boxPart;
    if (s.station) e.station = { al: s.station.al, s: s.station.s, T: new THREE.Vector3().fromArray(s.station.T) };
    if (s.anchor) e.anchor = new THREE.Vector3().fromArray(s.anchor);
    viewer.updatePlane(e);
  }
  if (svIndex >= 0 && viewer.planes[svIndex] && secViewer.plane !== viewer.planes[svIndex]) secViewer.open(viewer.planes[svIndex]);
  if (JSON.stringify(workAreasJSON() || null) !== JSON.stringify(st.areas)) setWorkAreas(st.areas);
  measure.restore(st.measures);
  flagsRestore(st.flags);
  annotEdits.clear();
  for (const [k, e] of st.points || []) annotEdits.set(k, { removed: e.removed.map((q) => [...q]), added: e.added.map((q) => [...q]) });
  drawDims.clear();
  for (const [k, l] of st.dims || []) drawDims.set(k, [...l]);
  afterModelsChanged();
  refreshVisibilityUi();
  renderPlanes();
  renderModels();
  secViewer?.planesChanged?.();
  if (secViewer?.isOpen) secViewer.update(); // the hand-picked points may have changed (#48)
  projects.touch?.();
}

/** What changed between two snapshots, in words (for "Undid: …"). */
function describeChange(a, b) {
  const A = a.state, B = b.state, out = [];
  for (const x of A.models) if (B.models.some((y) => y.m !== x.m && uidOf(y.m) === uidOf(x.m))) out.push(t('rc.undo', { name: x.m.name })); // (#331)
  for (const x of A.models) { const y = B.models.find((q) => q.m === x.m); if (y && x.edit !== y.edit) out.push(...x.m.editsBetween(x.edit, y.edit)); } // IFC edits (#343)
  const hid = (s) => s.models.reduce((n, x) => n + x.hidden.length, 0);
  const dh = hid(B) - hid(A);
  if (dh > 0) out.push(t('undo.hide', { n: fmtNum(dh) }));
  else if (dh < 0) out.push(t('undo.show', { n: fmtNum(-dh) }));
  const k = (s, f) => JSON.stringify(s.models.map(f));
  if (k(A, (x) => [x.colors, x.opac]) !== k(B, (x) => [x.colors, x.opac])) out.push(t('undo.colours'));
  if (k(A, (x) => [x.vis, x.color, x.opacity, x.group, x.move]) !== k(B, (x) => [x.vis, x.color, x.opacity, x.group, x.move]) || JSON.stringify(A.groups) !== JSON.stringify(B.groups)) out.push(t('undo.models'));
  if (A.planes.length < B.planes.length) out.push(t('undo.addSection'));
  else if (A.planes.length > B.planes.length) out.push(t('undo.removeSection'));
  else if (JSON.stringify(A.planes.map((p) => [p.n, p.c, p.enabled, p.cut3d])) !== JSON.stringify(B.planes.map((p) => [p.n, p.c, p.enabled, p.cut3d]))) out.push(t('undo.moveSection'));
  if (A.measures.length !== B.measures.length) out.push(t('undo.measure'));
  if (JSON.stringify(A.lines.map((l) => [l.p.id, l.name, l.hidden, l.pts])) !== JSON.stringify(B.lines.map((l) => [l.p.id, l.name, l.hidden, l.pts]))) out.push(t('undo.line'));
  if (JSON.stringify(A.corridor && [A.corridor.offsets, A.corridor.from, A.corridor.to]) !== JSON.stringify(B.corridor && [B.corridor.offsets, B.corridor.from, B.corridor.to])) out.push(t('undo.corridor'));
  if (JSON.stringify(A.points) !== JSON.stringify(B.points)) out.push(t('undo.points'));
  if (JSON.stringify(A.dims) !== JSON.stringify(B.dims)) out.push(t('undo.dims'));
  if (JSON.stringify(A.areas) !== JSON.stringify(B.areas)) out.push(t('undo.area'));
  if (JSON.stringify(A.flags) !== JSON.stringify(B.flags)) out.push(t('undo.flags'));
  return out.join(', ') || t('undo.change');
}

export const history = new History({
  capture: captureState,
  restore: restoreState,
  describe: describeChange,
  onChange: (canUndo, canRedo) => {
    $('#undo-btn').disabled = !canUndo;
    $('#redo-btn').disabled = !canRedo;
  },
});
// command palette (#319): scene queries change visibility, colours or the selection; the history
// takes its snapshot as after any other action (the selection is not part of it, as elsewhere)
initPalette({
  count: (q) => [...queryMatches(viewer.models, q.crit).values()].reduce((n, ids) => n + ids.length, 0),
  run: (q) => {
    const sel = queryMatches(viewer.models, q.crit);
    if (q.verb === 'select') return filters.ctx.setSelection(sel);
    if (q.verb === 'isolate') for (const m of viewer.models) m.isolate?.(sel.get(m) || []);
    else for (const [m, ids] of sel) ({ hide: () => m.hide(ids), show: () => m.show(ids), colour: () => m.setElementColor(ids, q.color) })[q.verb]();
    refreshVisibilityUi();
    projects.touch?.();
    history.touch();
  },
});
function doUndo() { const what = history.undo(); toast(what ? t('undo.undid', { what }) : t('undo.nothing')); }
function doRedo() { const what = history.redo(); toast(what ? t('undo.redid', { what }) : t('undo.nothingRedo')); }
$('#undo-btn').addEventListener('click', doUndo);
$('#redo-btn').addEventListener('click', doRedo);
// an action has (probably) happened: the history takes a snapshot once things have settled
for (const ev of ['pointerup', 'keyup', 'change', 'click']) document.addEventListener(ev, () => history.touch(), true);
viewer.addEventListener('planeschanged', () => history.touch());
measure.addEventListener?.('change', () => history.touch());
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (e.target.closest?.('input, textarea, select, .cm-editor, [contenteditable]')) return; // the field's own undo
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); } else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); doRedo(); }
});
history.commit();

// installed as an app (standalone window): the window and the taskbar say just "Vispecta"; the long
// title stays for search engines and browser tabs
const standalone = window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)');
const appTitle = () => { if (standalone?.matches || navigator.standalone) document.title = 'Vispecta'; };
appTitle();
standalone?.addEventListener?.('change', appTitle);
window.onlineIfc = { viewer, state, openFiles, python, measure, notes, issues, views, flags, walk, drawnPaths, projects, history, get secViewer() { return secViewer; } };
