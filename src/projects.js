// Projects: the app remembers what you worked on – the IFC files, saved views, issues and the
// current view (camera, sections, visibility, colours) – locally in this browser (IndexedDB).
// A project is created automatically when the first model is opened and saved automatically.
import { t, fmtNum } from './i18n.js';
import { ICONS } from './icons.js';
import * as store from './store.js';
import { fmtBytes } from './format.js';

const ENABLED_KEY = 'onlineifc.projects.enabled';
const AUTOSAVE_MS = 4000;
// point clouds up to this size are stored in the browser with the project; larger ones by reference (#52)
const CLOUD_STORE_MAX = 300e6;


export function relTime(ts) {
  const d = new Date(ts), now = new Date();
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  const time = d.toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return t('proj.today', { time });
  if (days === 1) return t('proj.yesterday', { time });
  return d.toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export class ProjectManager extends EventTarget {
  /**
   * ctx: {viewer, views, issues, state, h, toast, confirmDiscard(), clearModels(),
   *       openFiles(files, keys) -> Promise, afterRestore()}
   */
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.current = null; // project record (without state) of what is open now
    this.keys = new Map(); // IfcModel -> file key (fingerprint)
    this.clouds = new Map(); // PointCloud -> { name, size, key?, handle? } (#52)
    this.drawings = new Map(); // CadDrawing -> { name, key } (DWG/DXF, stored like the IFC files)
    this.sources = new Map(); // IfcModel -> {folder, path, mtime, size}: loaded from a linked folder
    this.pendingStores = new Set(); // point cloud files being stored
    this.saved = new Map(); // IfcModel -> model.version that is stored
    this.stale = new WeakSet(); // models whose last edits could not be stored (no room)
    this.superseded = new Set(); // file keys replaced by a newer copy: deleted once nothing uses them (#153)
    this.readOnly = false; // the project is open in another tab, which saves it
    this.fpCache = new WeakMap(); // File/Blob -> fingerprint
    this.timer = null;
    this.restoring = false;
    this.lastSaved = null;
    try { this.enabled = localStorage.getItem(ENABLED_KEY) !== '0'; } catch { this.enabled = true; }
    if (!store.available()) this.enabled = false;
    // save when something changes: user interaction, and when the page is hidden or closed
    const mark = () => this.touch();
    for (const ev of ['pointerup', 'wheel', 'keyup']) window.addEventListener(ev, mark, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveNow(); });
    window.addEventListener('pagehide', () => this.saveNow());
    // copies left behind by earlier versions (#153): cleaned up once, when no tab has a project open
    if (this.enabled) setTimeout(() => this.#cleanUpAtStart(), 0);
  }

  setEnabled(on) {
    this.enabled = on && store.available();
    try { localStorage.setItem(ENABLED_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    if (this.enabled && (this.ctx.viewer.models.length || this.ctx.viewer.clouds.length)) this.saveNow();
    this.#emit();
  }

  #emit() { this.dispatchEvent(new Event('change')); }

  async keyOf(blob) {
    let k = this.fpCache.get(blob);
    if (!k) { k = await store.fingerprint(blob); this.fpCache.set(blob, k); }
    return k;
  }

  /** Geometry cache for the loader: {get() -> geometry|null, put(geometry)}. */
  geometryCacheFor(key) {
    if (!this.enabled) return null;
    return {
      get: () => store.getGeometry(key).catch(() => null),
      put: (g) => this.#putGeometry(key, g),
    };
  }

  /** The property index cache for the filters (#61): {get(lang), put(lang, index)}. */
  indexCacheFor(key) {
    if (!this.enabled) return null;
    return {
      get: (lang) => store.getIndex(key, lang).catch(() => null),
      put: (lang, idx) => store.putIndex(key, lang, idx),
    };
  }

  async #putGeometry(key, g) {
    try {
      const est = await store.estimate();
      const bvhBytes = (b) => (b.bvh ? b.bvh.indirect.byteLength + b.bvh.roots.reduce((n, r) => n + r.byteLength, 0) : 0);
      const bytes = g.buckets.reduce((a, b) => a + (b.inst ? Object.values(b.inst).reduce((n, x) => n + x.byteLength, 0) : b.positions.byteLength + b.normals.byteLength + b.index.byteLength + b.items.length * 12 + bvhBytes(b)), 0);
      if (est && est.quota && est.usage + bytes > est.quota * 0.8) return; // not enough room: just skip the cache
      await store.putGeometry(key, g);
      // keep the geometry cache within ~30 % of the available space (oldest caches go first)
      if (est?.quota) await store.trimGeometry(Math.min(est.quota * 0.3, 8e9), new Set(this.keys.values()));
    } catch (e) { console.warn('geometry cache', e); }
  }

  #create(name) {
    const now = Date.now();
    this.current = { id: crypto.randomUUID?.() || `${now}-${Math.random().toString(36).slice(2)}`, name, created: now, modified: now, files: [] };
    this.#own(this.current.id);
  }

  /** Only the tab that opened a project first saves it; else two tabs overwrite each other's work. */
  async #own(id) {
    if (id && this.owned === id && !this.readOnly) return; // already ours
    this.release?.();
    this.release = null;
    this.readOnly = false;
    this.owned = id;
    if (!id || !navigator.locks) return;
    await new Promise((done) => {
      navigator.locks.request(`vispecta.project.${id}`, { ifAvailable: true }, (lock) => {
        this.readOnly = !lock;
        done();
        return lock && new Promise((release) => { this.release = release; }); // held until released or the tab closes
      }).catch(done);
    });
  }

  // ----------------------------------------------------------- model events
  /** A model was opened (file = its File/Blob, key = fingerprint). */
  async modelAdded(model, file, key) {
    this.keys.set(model, key);
    this.saved.set(model, model.version);
    if (file?.__src) this.sources.set(model, file.__src);
    if (!this.enabled || this.restoring) return;
    if (!this.current) this.#create(model.name.replace(/\.ifc$/i, ''));
    await this.#storeFile(key, model.name, file);
    this.touch(true);
  }

  /**
   * A point cloud was opened (#52). Up to CLOUD_STORE_MAX it is stored in the browser like the IFC
   * files; a larger one is kept as a reference: its file handle where the browser gives one (a file
   * dropped in Chromium), else just its name – the project then asks for the file again.
   */
  async cloudAdded(cloud, file, handle = null) {
    const ref = { name: cloud.name, size: file.size, handle: handle || null };
    this.missingClouds = (this.missingClouds || []).filter((m) => m.name !== cloud.name);
    this.clouds.set(cloud, ref);
    if (!this.enabled || this.restoring) { if (this.restoring && file.__key) ref.key = file.__key; return; }
    if (!this.current) this.#create(cloud.name.replace(/\.[^.]+$/, ''));
    if (file.size <= CLOUD_STORE_MAX) {
      // a save that comes while the file is still being stored waits for it (else the project
      // would be saved without the cloud's key, and it would be missing when opened again)
      const job = (async () => {
        const key = await this.keyOf(file);
        await this.#storeFile(key, cloud.name, file);
        ref.key = key;
      })();
      this.pendingStores.add(job);
      try { await job; } finally { this.pendingStores.delete(job); }
    }
    this.touch(true);
  }

  /** A DWG/DXF drawing was opened: its file is stored with the project, like an IFC file. */
  async drawingAdded(d, file) {
    const ref = { name: d.name, key: file.__key || null };
    this.drawings.set(d, ref);
    if (!this.enabled || this.restoring) return;
    if (!this.current) this.#create(d.name.replace(/\.[^.]+$/, ''));
    const job = (async () => { const key = await this.keyOf(file); await this.#storeFile(key, d.name, file); ref.key = key; })();
    this.pendingStores.add(job);
    try { await job; } finally { this.pendingStores.delete(job); }
    this.touch(true);
  }

  cloudRemoved(cloud) {
    if (!this.clouds.delete(cloud)) return;
    if (!this.restoring) this.touch(true);
  }

  modelRemoved(model) {
    this.keys.delete(model);
    this.sources.delete(model);
    this.saved.delete(model);
    if (!this.restoring) this.touch(true);
  }

  /** A model was replaced by a new version (Python script, merge "replace"). */
  async modelReplaced(oldModel, model, file, key) {
    const old = this.keys.get(oldModel);
    if (old && old !== key) this.superseded.add(old);
    if (this.sources.has(oldModel) && !file.__src) this.sources.set(model, this.sources.get(oldModel)); // an edit: still the folder's file
    this.keys.delete(oldModel);
    this.saved.delete(oldModel);
    await this.modelAdded(model, file, key);
  }

  /** True when the file is stored (now or before). */
  async #storeFile(key, name, blob) {
    try {
      const have = await store.get('files', key).catch(() => null);
      if (have) return true;
      const est = await store.estimate();
      if (est?.quota && est.usage + blob.size > est.quota * 0.9) { this.ctx.toast(t('proj.noSpace', { name })); return false; }
      await store.put('files', { key, name, size: blob.size, blob, added: Date.now() });
      store.persist();
      return true;
    } catch (e) {
      console.warn('store file', e);
      this.ctx.toast(t('proj.storeFailed', { error: e.message || e }));
      return false;
    }
  }

  // ------------------------------------------------------------------ saving
  /** Something changed: save soon. */
  touch(force = false) {
    if (!this.enabled || this.restoring) return;
    if (!force && !this.current) return;
    clearTimeout(this.timer);
    // quiet for a moment → save; while the user keeps working, still save every 20 s
    const now = Date.now();
    this.pendingSince ||= now;
    this.timer = setTimeout(() => this.saveNow(), Math.max(0, Math.min(AUTOSAVE_MS, this.pendingSince + 20000 - now)));
  }

  async saveNow() {
    clearTimeout(this.timer);
    this.pendingSince = 0;
    this.timer = null;
    if (!this.enabled || this.restoring || !this.current || this.readOnly) return;
    // a save already running may have read the models before the latest change: wait for it, then
    // save again (returning at once left that change unsaved, e.g. on pagehide)
    while (this.saving) await this.saving;
    this.saving = this.#save();
    await this.saving;
    this.saving = null;
  }

  /** Saves everything, also when a save was already running: before the project is switched or closed. */
  async #flush() {
    while (this.saving) await this.saving;
    await this.saveNow();
  }

  async #save() {
    try {
      if (this.pendingStores.size) await Promise.allSettled([...this.pendingStores]); // point clouds still being stored
      const { viewer, views, issues, state } = this.ctx;
      // edited models: store the edited file as a new version; also when every edit was undone, so
      // the project no longer keeps the edited copy
      for (const m of viewer.models) {
        if (this.saved.get(m) !== m.version) {
          const version = m.version; // an edit made while this one is stored is taken next time
          const blob = new Blob([await m.getBytes()]);
          const key = await this.keyOf(blob);
          const old = this.keys.get(m);
          // not stored: the project keeps the file it has, and it is tried again after the next edit
          if (await this.#storeFile(key, m.name, blob)) {
            this.keys.set(m, key);
            this.stale.delete(m);
            if (old && old !== key) this.superseded.add(old); // the previous copy goes once the project no longer uses it
          } else this.stale.add(m);
          this.saved.set(m, version);
        }
      }
      // the change log that belongs to the stored file
      const log = (m) => (this.stale.has(m) ? this.current.files.find((f) => f.key === this.keys.get(m))?.changes || [] : m.changes.slice(-200));
      const files = viewer.models.filter((m) => this.keys.has(m)).map((m) => ({ key: this.keys.get(m), name: m.name, unitFix: m.unitFix, src: this.sources.get(m) || undefined, changes: log(m).map((c) => ({ time: c.time, description: c.description })) }));
      // a new picture for the project list at most once a minute, and not while the page is hidden or
      // closing: it renders the whole scene once more, which made autosaves of large models stutter
      const fresh = document.visibilityState === 'visible' && (!this.current.thumb || !(this.thumbAt > Date.now() - 60000));
      const current = viewer.models.length || viewer.clouds.length ? views.capture('current', { thumb: fresh }) : null;
      if (current?.thumb) this.thumbAt = Date.now();
      for (const c of [...this.clouds.keys()]) if (!viewer.clouds.includes(c)) this.clouds.delete(c);
      const clouds = viewer.clouds.map((c) => this.clouds.get(c)).filter(Boolean).map(({ name, size, key, handle }) => ({ name, size, key: key || null, handle: handle || null }));
      // drawings: the file and how it is shown (unit, height, on top, layers off)
      const drawings = (viewer.drawings || []).filter((d) => this.drawings.get(d)?.key).map((d) => ({
        name: d.name, key: this.drawings.get(d).key, world: d.world || undefined, visible: d.visible, unit: d.unit, level: d.level, onTop: d.onTop, off: d.layers.filter((l) => !l.on).map((l) => l.name),
        group: d.groupName || undefined, opacity: d.opacity < 1 ? d.opacity : undefined, crs: d.ortho ? d.data.crs || null : undefined, drape: d.ortho && !d.drape ? false : undefined, pdf: d.pdf ? { aff: d.data.pdf.aff, how: d.data.pdf.how } : undefined,
      }));
      // clouds of the project that were not found when it was opened stay in it
      for (const m of this.missingClouds || []) if (!clouds.some((c) => c.name === m.name)) clouds.push(m);
      const rec = {
        ...this.current,
        modified: Date.now(),
        files,
        clouds,
        drawings,
        thumb: current?.thumb || this.current.thumb || null,
        state: {
          current,
          views: views.views,
          issues: (issues.topics || []).map((tp) => ({ ...tp, viewpoints: tp.viewpoints.map(({ _url, ...vp }) => vp) })),
          spacesVisible: !!state.spacesVisible,
          extra: this.ctx.getExtra?.() || null, // e.g. drawn lines
        },
      };
      await store.put('projects', rec);
      const { state: _s, ...meta } = rec;
      this.current = meta;
      this.lastSaved = Date.now();
      this.#emit();
      // only now, with the new copy stored and the project pointing to it, can the old one go
      await this.#dropSuperseded();
    } catch (e) {
      console.warn('save project', e);
    }
  }

  /**
   * Every stored file something may still need: the files, point clouds and drawings of all saved
   * projects, and what is open in this tab (it may not be saved yet).
   */
  async #usedKeys() {
    const used = new Set();
    for (const p of await store.all('projects')) for (const f of [...(p.files || []), ...(p.clouds || []), ...(p.drawings || [])]) if (f.key) used.add(f.key);
    for (const r of [...this.clouds.values(), ...this.drawings.values()]) if (r.key) used.add(r.key);
    for (const k of this.keys.values()) used.add(k);
    return used;
  }

  /** Open in this tab now (checked again right before a file is deleted: a model may open meanwhile). */
  #openNow(key) {
    for (const k of this.keys.values()) if (k === key) return true;
    for (const r of [...this.clouds.values(), ...this.drawings.values()]) if (r.key === key) return true;
    return false;
  }

  /**
   * True when another tab has a project open: it may use a stored file it has not saved in its
   * project yet (it takes the project's lock before it stores a file). Unknown → busy.
   */
  async #otherTabsBusy() {
    if (!navigator.locks?.query) return true;
    try {
      const { held = [], pending = [] } = await navigator.locks.query();
      const mine = this.owned && !this.readOnly ? `vispecta.project.${this.owned}` : null;
      return [...held, ...pending].some((l) => l.name?.startsWith('vispecta.project.') && l.name !== mine);
    } catch { return true; }
  }

  /**
   * Deletes the copies of edited (or replaced) models that a save made obsolete (#153). Autosave
   * stores every edited version as a new file; without this, 20 saves of a 100 MB model took
   * about 2 GB. A copy still used by a project or this tab is kept; when another tab has a project
   * open, the copies wait for a later save.
   */
  async #dropSuperseded() {
    if (!this.superseded.size || await this.#otherTabsBusy()) return;
    try {
      const used = await this.#usedKeys();
      for (const k of [...this.superseded]) {
        this.superseded.delete(k);
        if (!used.has(k) && !this.#openNow(k)) await store.dropFile(k);
      }
    } catch (e) { console.warn('cleanup', e); }
  }

  /** At start: deletes the stored files no project uses (left by earlier versions), when it is clearly safe. */
  async #cleanUpAtStart() {
    try {
      if (await this.#otherTabsBusy()) return;
      if (this.current || this.restoring || this.pendingStores.size || this.keys.size || this.clouds.size || this.drawings.size) return;
      await this.collectGarbage();
    } catch (e) { console.warn('cleanup', e); }
  }

  // ----------------------------------------------------------------- listing
  async list() {
    if (!store.available()) return [];
    try {
      const projects = await store.all('projects');
      return projects.map(({ state, ...p }) => ({ ...p, views: state?.views?.length || 0, issues: state?.issues?.length || 0 }))
        .sort((a, b) => b.modified - a.modified);
    } catch { return []; }
  }

  async usage() {
    const [files, geom, est] = await Promise.all([store.allMeta('files').catch(() => []), store.allMeta('geom').catch(() => []), store.estimate()]);
    return {
      files: files.reduce((a, f) => a + (f.size || 0), 0),
      geom: geom.reduce((a, g) => a + (g.size || 0), 0),
      fileSizes: new Map(files.map((f) => [f.key, f.size || 0])),
      quota: est?.quota || 0,
    };
  }

  // ------------------------------------------------------------ open / close
  async open(id) {
    const { viewer, views, issues, state } = this.ctx;
    if (this.current?.id === id && !this.readOnly && (viewer.models.length || viewer.clouds.length)) return;
    const rec = await store.get('projects', id);
    if (!rec) return;
    await this.#flush(); // keep what is open now
    this.restoring = true;
    try {
      await this.#own(id);
      this.ctx.clearModels();
      this.keys.clear();
      this.saved.clear();
      this.sources.clear();
      this.clouds.clear();
      this.drawings.clear();
      const files = [];
      const keys = [];
      const missing = [];
      for (const f of rec.files) {
        const fr = await store.get('files', f.key).catch(() => null);
        if (!fr) { missing.push(f.name); continue; }
        files.push(new File([fr.blob], f.name, { type: 'application/x-step' }));
        keys.push(f.key);
      }
      if (missing.length) this.ctx.toast(t('proj.missingFiles', { names: missing.join(', ') }));
      const { state: st, ...meta } = rec;
      this.current = meta;
      this.lastSaved = rec.modified;
      views.views = st?.views || [];
      issues.topics = (st?.issues || []).map((tp) => ({ ...tp }));
      state.spacesVisible = !!st?.spacesVisible;
      await this.ctx.openFiles(files, keys);
      // point clouds (#52): stored in the browser, or opened again from their file handle
      const cloudFiles = [], askFor = [];
      for (const c of rec.clouds || []) {
        let f = null;
        if (c.key) { const fr = await store.get('files', c.key).catch(() => null); if (fr) { f = new File([fr.blob], c.name); f.__key = c.key; } }
        if (!f && c.handle) {
          try {
            let perm = await c.handle.queryPermission?.({ mode: 'read' });
            if (perm !== 'granted') perm = await c.handle.requestPermission?.({ mode: 'read' });
            if (perm === 'granted') f = await c.handle.getFile();
          } catch { f = null; }
        }
        if (f) cloudFiles.push({ f, c }); else askFor.push(c.name);
      }
      if (cloudFiles.length) await this.ctx.openClouds?.(cloudFiles.map((x) => x.f));
      // the references stay with the project, also for the clouds that were not found this time
      for (const { f, c } of cloudFiles) {
        const cloud = viewer.clouds.find((q) => q.name === f.name && !this.clouds.get(q)?.restored);
        if (cloud) this.clouds.set(cloud, { name: c.name, size: c.size, key: c.key || null, handle: c.handle || null, restored: true });
      }
      this.missingClouds = (rec.clouds || []).filter((c) => askFor.includes(c.name));
      if (askFor.length) this.ctx.toast(t('proj.openClouds', { names: askFor.join(', ') }));
      // drawings (DWG/DXF): from the browser's store, shown as they were
      const dFiles = [];
      for (const d of rec.drawings || []) {
        const fr = d.key ? await store.get('files', d.key).catch(() => null) : null;
        if (fr) { const f = new File([fr.blob], d.name); f.__key = d.key; if (d.world) f.__world = d.world; dFiles.push(f); }
      }
      if (dFiles.length) await this.ctx.openDrawings?.(dFiles);
      for (const d of viewer.drawings || []) {
        const s = (rec.drawings || []).find((x) => x.name === d.name);
        if (!s) continue;
        d.layers.forEach((l, i) => { if (s.off?.includes(l.name)) d.setLayer(i, false); });
        if (Number.isFinite(s.unit) && s.unit > 0) d.unit = s.unit;
        if (s.level === null || Number.isFinite(s.level)) d.level = s.level;
        d.onTop = s.onTop !== false;
        if (Number.isFinite(s.opacity)) d.setOpacity(s.opacity);
        if (d.ortho) { d.groupName = s.group || null; if ('crs' in s) d.data.crs = s.crs || null; d.drape = s.drape !== false; }
        if (d.pdf && Array.isArray(s.pdf?.aff)) d.place(s.pdf.aff, s.pdf.how);
        d.build();
        if (s.visible === false) d.setVisible(false);
      }
      this.ctx.setExtra?.(st?.extra || null);
      // change logs of edited models
      viewer.models.forEach((m) => {
        const f = rec.files.find((x) => x.key === this.keys.get(m));
        if (f?.src) this.sources.set(m, f.src); // loaded from a linked folder
        if (f?.changes?.length) m.changes = f.changes.map((c) => ({ ...c, time: new Date(c.time) }));
        if (f?.unitFix && f.unitFix !== m.unitFix) viewer.setUnitFix(m, f.unitFix); // a unit chosen by hand
        this.saved.set(m, m.version);
      });
      if (st?.current) views.apply(st.current);
      views.render();
      issues.render();
      this.ctx.afterRestore();
      this.ctx.toast(t('proj.opened', { name: rec.name }), true);
      if (this.readOnly) this.ctx.toast(t('proj.otherTab'));
    } finally {
      this.restoring = false;
      this.#emit();
    }
  }

  /** Closes the current project (it stays saved) and starts with an empty view. */
  async close() {
    await this.#flush();
    this.restoring = true;
    try {
      await this.#own(null);
      this.ctx.clearModels();
      this.ctx.setExtra?.(null); // notes, check results, dimensions … of the closed project go too
      this.keys.clear();
      this.saved.clear();
      this.sources.clear();
      this.current = null;
      this.clouds.clear();
      this.drawings.clear();
      this.missingClouds = [];
      this.ctx.views.views = [];
      this.ctx.issues.topics = [];
      this.ctx.views.render();
      this.ctx.issues.render();
    } finally {
      this.restoring = false;
      this.#emit();
    }
  }

  // ------------------------------------------------------- linked folders
  /** Links a folder (FileSystemDirectoryHandle) to the project; false when it is linked already. */
  async addFolder(handle) {
    if (!this.current) this.#create(handle.name);
    const list = this.current.folders ||= [];
    for (const f of list) if (await f.handle.isSameEntry?.(handle).catch(() => false)) return false;
    list.push({ id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: handle.name, handle });
    this.touch(true);
    this.#emit();
    return true;
  }

  /** Unlinks a folder: its models stay in the project, but are no longer updated from it. */
  removeFolder(id) {
    if (!this.current?.folders) return;
    this.current.folders = this.current.folders.filter((f) => f.id !== id);
    for (const [m, s] of [...this.sources]) if (s.folder === id) this.sources.delete(m);
    this.touch(true);
    this.#emit();
  }

  async rename(id, name) {
    const rec = await store.get('projects', id);
    if (!rec) return;
    rec.name = name;
    await store.put('projects', rec);
    if (this.current?.id === id) this.current.name = name;
    this.#emit();
  }

  async remove(id) {
    await store.del('projects', id).catch(() => {});
    if (this.current?.id === id) this.current = null;
    await this.collectGarbage();
    this.#emit();
  }

  /** Deletes stored files that no project uses any more (and their geometry caches). */
  async collectGarbage() {
    try {
      // the stored files first: a file stored while this runs is not in the list, so it stays
      const files = await store.allMeta('files');
      const used = await this.#usedKeys();
      for (const f of files) if (!used.has(f.key) && !this.#openNow(f.key)) { await store.del('files', f.key); await store.del('geom', f.key).catch(() => {}); }
      await store.trimIndexes(used).catch(() => {});
    } catch (e) { console.warn('cleanup', e); }
  }

  async clearGeometryCache() {
    await store.trimGeometry(0);
    this.#emit();
  }

  // ---------------------------------------------------------------------- UI
  /** Cards of the saved projects (used on the start screen and in the projects dialog). */
  async renderList(root, { limit = 0, compact = false, onOpen = () => {} } = {}) {
    const { h } = this.ctx;
    let list = await this.list();
    if (limit) list = list.slice(0, limit);
    const usage = compact ? null : await this.usage();
    const cards = list.map((p) => {
      const size = usage ? p.files.reduce((a, f) => a + (usage.fileSizes.get(f.key) || 0), 0) : 0;
      const open = async () => { onOpen(); await this.open(p.id); };
      const card = h('div', { class: `proj-card${this.current?.id === p.id ? ' current' : ''}`, title: t('proj.openTitle') },
        p.thumb ? h('img', { src: p.thumb, alt: '' }) : h('div', { class: 'proj-noimg' }),
        h('div', { class: 'proj-meta' },
          h('b', { text: p.name }),
          h('small', { class: 'muted', text: [relTime(p.modified), t('proj.nModels', { n: p.files.length }), p.views ? t('proj.nViews', { n: p.views }) : null, p.issues ? t('proj.nIssues', { n: p.issues }) : null, size ? fmtBytes(size) : null].filter(Boolean).join(' · ') }),
          h('small', { class: 'muted proj-files', text: p.files.map((f) => f.name).join(', ') })),
        compact ? null : h('div', { class: 'proj-btns' },
          h('button', { class: 'btn xs', text: t('views.rename'), onclick: async (e) => { e.stopPropagation(); const n = prompt(t('proj.renamePrompt'), p.name); if (n && n.trim()) { await this.rename(p.id, n.trim()); this.renderList(root, { limit, compact, onOpen }); } } }),
          h('button', { class: 'btn xs danger', html: ICONS.close, title: t('proj.delete'), onclick: async (e) => { e.stopPropagation(); if (confirm(t('proj.deleteConfirm', { name: p.name }))) { await this.remove(p.id); this.renderList(root, { limit, compact, onOpen }); } } })));
      card.addEventListener('click', open);
      return card;
    });
    root.replaceChildren(...cards);
    return list.length;
  }

  statusText() {
    if (!this.enabled) return t('proj.off');
    if (!this.current) return t('proj.none');
    if (this.readOnly) return t('proj.otherTab');
    return this.lastSaved ? t('proj.savedAt', { time: new Date(this.lastSaved).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }) }) : t('proj.notSavedYet');
  }

  fmtBytes(n) { return fmtBytes(n); }
  fmtNum(n) { return fmtNum(n); }
}
