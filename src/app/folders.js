// Linked folders (one project per model section): every IFC file in the project's folders is
// loaded; while the project is open the folders are checked for new, changed and deleted files,
// and Update loads just those, keeping the view (visibility, colours, sections, camera).
import { t } from '../i18n.js';
import { diffFolder, folderAccess, foldersSupported, listFolder, srcOf } from '../folders.js';
import { $, h, ICONS, state, toast, viewer } from './core.js';
import { afterModelsChanged } from './files.js';
import { openIfcFiles } from './terrain.js';
import { modelInfo, projects, restoreModelInfo, views } from '../main.js';

const CHECK_MS = 30000;
const FOLDER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5V19h18V8.5h-9l-2-2z"/></svg>';
let pending = null; // {added: [{folder, path, handle}], changed: [{folder, model, path, handle}], removed: [model], noAccess: [folder], gone: [folder], at}
let checking = null;
let busy = false;
let checkedProject = null;

const folders = () => projects.current?.folders || [];
const count = (p) => (p ? p.added.length + p.changed.length + p.removed.length : 0);

/** Looks at every linked folder; ask: may ask the browser for access again (needs a click). */
export function checkFolders({ ask = false } = {}) {
  if (checking) return checking;
  checking = (async () => {
    const p = { added: [], changed: [], removed: [], noAccess: [], gone: [], unreadable: [], at: Date.now() };
    const loaded = viewer.models.filter((m) => projects.sources.has(m)).map((model) => ({ model, src: projects.sources.get(model) }));
    for (const f of folders()) {
      let files;
      try {
        if (await folderAccess(f.handle, ask) !== 'granted') { p.noAccess.push(f); continue; }
        files = await listFolder(f.handle);
      } catch { p.gone.push(f); continue; }
      const d = diffFolder(f.id, loaded, files);
      p.added.push(...d.added.map((x) => ({ ...x, folder: f })));
      p.changed.push(...d.changed.map((x) => ({ ...x, folder: f })));
      p.removed.push(...d.removed);
      p.unreadable.push(...files.filter((x) => !x.file).map((x) => x.path));
    }
    pending = p;
    renderFolderBar();
    return p;
  })().finally(() => { checking = null; });
  return checking;
}

/** Loads what changed in the folders: new and changed files, and removes the models of deleted ones. */
export async function updateFromFolders() {
  if (busy) return;
  busy = true;
  try {
    const p = await checkFolders({ ask: true });
    if (!count(p)) { if (!p.noAccess.length) toast(t('fold.nothing'), true); return; }
    const hadModels = viewer.models.length > 0;
    const view = hadModels ? views.capture('current', { thumb: false }) : null;
    const info = modelInfo();
    for (const m of [...p.changed.map((c) => c.model), ...p.removed]) {
      state.selection.delete(m);
      if (state.active?.model === m) state.active = null;
      viewer.removeModel(m);
    }
    const list = [], unreadable = [...p.unreadable];
    for (const x of [...p.added, ...p.changed]) {
      try {
        const f = await x.handle.getFile(); // read now: the file may have changed again since the check
        f.__src = srcOf(x.folder.id, x.path, f);
        list.push(f);
      } catch { unreadable.push(x.path); }
    }
    if (list.length) await openIfcFiles(list, null, { fit: !hadModels });
    else afterModelsChanged();
    restoreModelInfo(info); // alias, group, colour of a model that came back under the same name
    if (view) views.apply(view);
    toast(t('fold.updated', { added: p.added.length, changed: p.changed.length, removed: p.removed.length }), true);
    if (unreadable.length) toast(t('fold.unreadable', { n: unreadable.length, names: unreadable.slice(0, 5).join(', ') }));
    projects.touch(true);
  } finally {
    busy = false;
    pending = null;
    await checkFolders();
  }
}

/** Picks a folder, links it to the open project (a new one when none is open) and loads its files. */
export async function addFolder() {
  let handle;
  try { handle = await window.showDirectoryPicker({ id: 'vispecta-folder', mode: 'read' }); } catch { return; } // cancelled
  if (!projects.enabled) return toast(t('proj.off'));
  if (!await projects.addFolder(handle)) return toast(t('fold.same', { name: handle.name }));
  renderFoldersDialog();
  await updateFromFolders();
}

export function renderFolderBar() {
  const bar = $('#folder-bar');
  if (!bar) return;
  const list = folders();
  bar.hidden = !list.length || !foldersSupported();
  if (bar.hidden) return;
  const p = pending;
  let text;
  if (checking && !p) text = t('fold.checking');
  else if (p?.noAccess.length) text = t('fold.askAccess', { n: p.noAccess.length });
  else if (count(p)) text = t('fold.changes', { added: p.added.length, changed: p.changed.length, removed: p.removed.length });
  else if (p) text = t('fold.upToDate', { n: list.length, time: new Date(p.at).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }) });
  else text = t('fold.nFolders', { n: list.length });
  $('#folder-status').textContent = text;
  const btn = $('#folder-update');
  btn.hidden = !(count(p) || p?.noAccess.length);
  btn.textContent = p?.noAccess.length && !count(p) ? t('fold.allow') : t('fold.update');
  bar.classList.toggle('has-changes', !btn.hidden);
  if ($('#folders-dialog')?.open) renderFoldersDialog();
}

export function renderFoldersDialog() {
  const root = $('#folders-list');
  const list = folders();
  $('#folders-empty').hidden = list.length > 0;
  root.replaceChildren(...list.map((f) => {
    const n = [...projects.sources.values()].filter((s) => s.folder === f.id).length;
    const status = pending?.noAccess.includes(f) ? t('fold.noAccess') : pending?.gone.includes(f) ? t('fold.gone') : t('proj.nModels', { n });
    return h('div', { class: 'folder-row' },
      h('span', { class: 'proj-ico', html: FOLDER_SVG }),
      h('span', { class: 'folder-text' }, h('b', { text: f.name }), h('small', { class: 'muted', text: status })),
      h('button', { class: 'btn xs danger', html: ICONS.close, title: t('fold.remove'), 'aria-label': t('fold.remove'),
        onclick: () => { if (confirm(t('fold.removeConfirm', { name: f.name }))) { projects.removeFolder(f.id); pending = null; renderFoldersDialog(); checkFolders(); } } }));
  }));
}

export function openFoldersDialog() {
  renderFoldersDialog();
  $('#folders-dialog').showModal();
}

export function initFolders() {
  const on = foldersSupported();
  for (const el of document.querySelectorAll('.needs-folders')) el.hidden = !on;
  if (!on) return;
  // a project opened (or closed): check its folders now; while it is open, every 30 s
  projects.addEventListener('change', () => {
    const id = projects.current?.id || null;
    if (id === checkedProject) return renderFolderBar();
    checkedProject = id;
    pending = null;
    if (folders().length && !projects.restoring) checkFolders(); else renderFolderBar();
  });
  const tick = () => { if (!busy && !projects.restoring && folders().length && document.visibilityState === 'visible') checkFolders(); };
  setInterval(tick, CHECK_MS);
  document.addEventListener('visibilitychange', tick);
}
