// Watched folders: a project can be linked to folders on the computer (File System Access API,
// Chromium only). Every IFC file in them, also in subfolders, belongs to the project; new, changed
// and deleted files are found by comparing the folder with what was loaded from it.
// No DOM here: the UI is in app/folders.js.

export const FOLDER_FILE = /\.(ifc|ifczip|ifcxml)$/i;

export const foldersSupported = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

/**
 * Read permission of a folder handle: 'granted', 'prompt' or 'denied'. Without ask it reads the
 * folder instead of calling queryPermission(): on a handle restored from IndexedDB that call took
 * the whole browser down in CI (Chromium 153; also reported for Opera).
 */
export async function folderAccess(handle, ask = false) {
  try {
    await handle.entries().next();
    return 'granted';
  } catch (e) {
    if (e?.name === 'NotFoundError') throw e; // the folder is gone
    if (!ask) return 'prompt';
  }
  try { return await handle.requestPermission({ mode: 'read' }); } catch { return 'denied'; }
}

/**
 * Every IFC file under a folder: [{path, handle, file}], path with '/' and relative to the folder. Hidden
 * entries are skipped. A file that cannot be read (e.g. a cloud placeholder not on this computer
 * yet) has file: null; it is neither new nor deleted.
 */
export async function listFolder(dir, prefix = '', depth = 0) {
  const out = [];
  for await (const [name, h] of dir.entries()) {
    if (name.startsWith('.')) continue;
    const path = prefix ? `${prefix}/${name}` : name;
    if (h.kind === 'directory') { if (depth < 8) out.push(...await listFolder(h, path, depth + 1).catch(() => [])); } else if (FOLDER_FILE.test(name)) out.push({ path, handle: h, file: await h.getFile().catch(() => null) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * What changed in one folder. loaded: [{model, src: {folder, path, mtime, size}}] of all loaded
 * models with a source; files: listFolder() of the folder with id folderId.
 * → {added: [{path, handle, file}], changed: [{model, path, handle, file}], removed: [model]}
 */
export function diffFolder(folderId, loaded, files) {
  const mine = loaded.filter((x) => x.src?.folder === folderId);
  const byPath = new Map(mine.map((x) => [x.src.path, x]));
  const seen = new Set(files.map((f) => f.path));
  const added = [], changed = [];
  for (const f of files) {
    const x = byPath.get(f.path);
    if (!f.file) continue;
    if (!x) added.push(f);
    else if (x.src.mtime !== f.file.lastModified || x.src.size !== f.file.size) changed.push({ model: x.model, path: f.path, handle: f.handle, file: f.file });
  }
  const removed = mine.filter((x) => !seen.has(x.src.path)).map((x) => x.model);
  return { added, changed, removed };
}

export const srcOf = (folderId, path, file) => ({ folder: folderId, path, mtime: file.lastModified, size: file.size });
