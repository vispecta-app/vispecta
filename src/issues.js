// Issues tab: BCF topics with viewpoints and comments, created from the current view.
import * as THREE from 'three';
import { t, fmtNum } from './i18n.js';
import { EYE, ICONS } from './icons.js';
import { buildReport } from './report.js';
import { TOPIC_TYPES, TOPIC_STATUSES, PRIORITIES, uuid, captureViewpoint, applyViewpoint, exportBcf, importBcf, dataUrlBytes, snapshotExt } from './bcf.js';
import { fmtValue } from './ifc.js';
import { today } from './format.js';

const AUTHOR_KEY = 'onlineifc.bcfAuthor';

export class IssuesPanel {
  #topics = [];
  /** ctx: {viewer, h, toast, download, root, state, setSelection(Map), setSpacesVisible(bool), afterVisibility()} */
  constructor(ctx) {
    this.ctx = ctx;
    this.openGuid = null;
    this.showNew = false;
    this.dirty = false;
    this.version = '2.1';
    this.filter = 'all';
    try { this.author = localStorage.getItem(AUTHOR_KEY) || ''; } catch { this.author = ''; }
  }

  #now() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }

  #snapshot() {
    // Scaled screenshot (max 1280 px wide) as PNG bytes
    const src = this.ctx.viewer.renderer.domElement;
    const scale = Math.min(1, 1280 / src.width);
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * scale);
    c.height = Math.round(src.height * scale);
    this.ctx.viewer.renderFrame({ still: true });
    const g = c.getContext('2d');
    this.ctx.viewer.paintBackground(g, c.width, c.height);
    g.drawImage(src, 0, 0, c.width, c.height);
    return dataUrlBytes(c.toDataURL('image/png'));
  }

  #viewpoint() {
    const vp = captureViewpoint({ viewer: this.ctx.viewer, selection: this.ctx.state.selection, spacesVisible: this.ctx.state.spacesVisible });
    vp.snapshot = this.#snapshot();
    return vp;
  }

  get topics() { return this.#topics; }
  /** Topics that are dropped (deleted, another project) give back the object URLs of their snapshots. */
  set topics(list) {
    const keep = new Set(list);
    for (const tp of this.#topics) {
      if (keep.has(tp)) continue;
      for (const vp of tp.viewpoints || []) if (vp._url) { URL.revokeObjectURL(vp._url); vp._url = null; }
    }
    this.#topics = list;
  }

  #thumb(vp) {
    if (!vp?.snapshot) return null;
    if (!vp._url) vp._url = URL.createObjectURL(new Blob([vp.snapshot], { type: `image/${snapshotExt(vp.snapshot) === 'jpg' ? 'jpeg' : 'png'}` }));
    return vp._url;
  }

  #setAuthor(v) {
    this.author = v;
    try { localStorage.setItem(AUTHOR_KEY, v); } catch { /* ignore */ }
  }

  /**
   * Where a new issue is, as a line of text: station and offset on the nearest alignment, from `at` (an IFC point),
   * else the middle of the selection, else the point the camera orbits. None when the selection is spread out (a list of
   * elements along the line) or nothing is within 200 m of an alignment.
   */
  #where(at) {
    const { viewer, state, locate, formatStation } = this.ctx;
    if (!locate || !formatStation) return '';
    const box = new THREE.Box3();
    for (const [m, ids] of state.selection) if (ids.size) box.union(m.getBox([...ids]));
    if (!at && !box.isEmpty() && Math.max(box.max.x - box.min.x, box.max.z - box.min.z) > 200) return '';
    const p = at || viewer.toIfc(box.isEmpty() ? viewer.controls.target.clone() : box.getCenter(new THREE.Vector3()));
    const loc = locate({ x: p.x, y: p.y, z: p.z });
    if (!loc || !Number.isFinite(loc.station) || Math.abs(loc.offset) > 200) return '';
    return t('rep.locationText', { alignment: loc.alignment?.name || '', station: formatStation(loc.station), offset: fmtNum(Math.round(loc.offset * 100) / 100) });
  }

  /** A new issue from the current view, not added to the list (the flags' report uses it, #334). */
  draft({ title, description, type, priority, assignedTo, labels = [], at = null }) {
    // the station goes in the text, so it travels with the BCF to other programs
    const where = this.#where(at);
    return {
      guid: uuid(), title, description: [description, where].filter(Boolean).join('\n'), type, status: 'Open', priority, assignedTo, labels: [...labels],
      created: this.#now(), author: this.author || 'Vispecta', comments: [], viewpoints: [this.#viewpoint()],
    };
  }

  create(fields) {
    const topic = this.draft(fields);
    this.topics.unshift(topic);
    this.openGuid = topic.guid;
    this.dirty = true;
  }

  show(topic, vp = topic.viewpoints[0]) {
    if (!vp) return;
    const missing = applyViewpoint(vp, this.ctx);
    if (missing) this.ctx.toast(t('bcf.missing', { n: fmtNum(missing) }));
  }

  #touch(topic) {
    topic.modified = this.#now();
    topic.modifiedAuthor = this.author || 'Vispecta';
    this.dirty = true;
  }

  /** A known issue that comes back: its new comments and views, and its fields when they were changed later. */
  #mergeTopic(have, tp) {
    let changed = false;
    // a comment without a Guid gets a new one on every import: then the same date, author and text
    const same = (k, x, y) => y.guid === x.guid || (k === 'comments' && y.date === x.date && y.author === x.author && y.text === x.text);
    for (const k of ['comments', 'viewpoints']) {
      const fresh = tp[k].filter((x) => !have[k].some((y) => same(k, x, y)));
      if (fresh.length) { have[k].push(...fresh); changed = true; }
    }
    if (Date.parse(tp.modified) > Date.parse(have.modified || have.created)) {
      const { guid, comments, viewpoints, created, author, ...fields } = tp;
      Object.assign(have, fields);
      changed = true;
    }
    return changed;
  }

  async importFile(file) {
    try {
      const { version, topics } = importBcf(new Uint8Array(await file.arrayBuffer()));
      const known = new Map(this.topics.map((x) => [x.guid, x]));
      let added = 0, updated = 0;
      for (const tp of topics) {
        const have = known.get(tp.guid);
        if (!have) { this.topics.push(tp); added++; } else if (this.#mergeTopic(have, tp)) updated++;
      }
      this.ctx.toast(t('bcf.imported', { n: added, version }) + (updated ? ` ${t('bcf.updated', { n: updated })}` : ''), true);
      this.render();
    } catch (e) {
      console.error(e);
      this.ctx.toast(t('bcf.importFailed', { error: e.message || e }));
    }
  }

  export() {
    if (!this.topics.length) return this.ctx.toast(t('bcf.nothing'));
    const files = this.ctx.viewer.models.map((m) => ({
      name: m.name,
      project: fmtValue(m.api.GetLine(m.modelID, m.tree.expressID, false)?.GlobalId) || '',
    }));
    let zip;
    try {
      zip = exportBcf(this.topics, files, this.version, this.ctx.viewer.models[0]?.name || 'Vispecta', { kindName: (k) => t(`notes.${k}`) });
    } catch (e) {
      console.error(e);
      return this.ctx.toast(t('msg.exportFailed', { error: e.message || e }));
    }
    const stamp = today();
    this.ctx.download(`issues-${stamp}.bcfzip`, zip, 'application/octet-stream');
    this.dirty = false;
  }

  /**
   * The issues shown (the filter) as a report: report.md and report.html with the snapshots, in a zip (#133).
   * Other topics (the flags, #334) can be given with their own title and file name.
   */
  report(list = this.topics.filter((tp) => this.filter === 'all' || (this.filter === 'closed') === ['Closed', 'Resolved'].includes(tp.status)), { title = t('rep.title'), file = 'issues-report' } = {}) {
    if (!list.length) return this.ctx.toast(t('rep.noIssues'));
    const m = this.ctx.viewer.models[0];
    const res = buildReport(list, {
      viewer: this.ctx.viewer, t, fmtNum, formatStation: this.ctx.formatStation || ((s) => s.toFixed(3)), locate: this.ctx.locate,
      title: `${title}${m ? ` – ${m.alias || m.name}` : ''}`, author: this.author,
    });
    const stamp = today();
    this.ctx.download(`${file}-${stamp}.zip`, res.zip, 'application/zip');
    this.ctx.toast(t('rep.done', { n: list.length }), true);
    return res;
  }

  // ------------------------------------------------------------------- render
  render() {
    const { h } = this.ctx;
    const root = this.ctx.root;
    const author = h('input', { type: 'text', value: this.author, placeholder: t('bcf.authorPh') });
    author.addEventListener('change', () => this.#setAuthor(author.value.trim()));
    const fileInput = h('input', { type: 'file', accept: '.bcf,.bcfzip,.zip', hidden: true });
    fileInput.addEventListener('change', () => { if (fileInput.files[0]) this.importFile(fileInput.files[0]); fileInput.value = ''; });
    const ver = h('select', { class: 'sm', title: t('bcf.versionTitle') }, ['2.1', '3.0'].map((v) => h('option', { value: v, text: `BCF ${v}`, selected: v === this.version })));
    ver.addEventListener('change', () => { this.version = ver.value; });
    const filter = h('select', { class: 'sm', 'aria-label': t('bcf.statusLabel') },
      h('option', { value: 'all', text: t('bcf.filterAll'), selected: this.filter === 'all' }),
      h('option', { value: 'open', text: t('bcf.filterOpen'), selected: this.filter === 'open' }),
      h('option', { value: 'closed', text: t('bcf.filterClosed'), selected: this.filter === 'closed' }));
    filter.addEventListener('change', () => { this.filter = filter.value; this.render(); });

    const parts = [
      h('div', { class: 'bcf-top' },
        h('label', { class: 'field' }, h('span', { text: t('bcf.author') }), author),
        h('div', { class: 'flt-btns' },
          h('button', { class: 'btn primary sm', text: `＋ ${t('bcf.new')}`, onclick: () => { if (!this.ctx.viewer.models.length) return this.ctx.toast(t('msg.loadFirst')); this.showNew = !this.showNew; this.render(); } }),
          h('button', { class: 'btn sm', text: t('bcf.import'), onclick: () => fileInput.click() }),
          h('span', { class: 'color-action' }, ver, h('button', { class: 'btn sm', text: t('bcf.export'), onclick: () => this.export() })),
          h('button', { class: 'btn sm', text: t('rep.button'), title: t('rep.buttonTitle'), onclick: () => this.report() }),
          fileInput)),
    ];
    if (this.showNew) parts.push(this.#newForm());
    const visible = this.topics.filter((tp) => this.filter === 'all' || (this.filter === 'closed') === ['Closed', 'Resolved'].includes(tp.status));
    parts.push(h('div', { class: 'bcf-listhead' }, h('span', { class: 'muted small', text: t('bcf.count', { n: this.topics.length }) }), filter));
    if (!this.topics.length) parts.push(h('div', { class: 'empty-hint', text: t('bcf.empty') }));
    for (const tp of visible) parts.push(this.#card(tp));
    root.replaceChildren(...parts);
  }

  #newForm() {
    const { h } = this.ctx;
    const title = h('input', { type: 'text', placeholder: t('bcf.titlePh') });
    const desc = h('textarea', { rows: 3, placeholder: t('bcf.descPh') });
    const type = h('select', {}, TOPIC_TYPES.map((x) => h('option', { value: x, text: t(`bcf.type.${x}`) })));
    const prio = h('select', {}, PRIORITIES.map((x) => h('option', { value: x, text: t(`bcf.prio.${x}`), selected: x === 'Normal' })));
    const assigned = h('input', { type: 'text', placeholder: t('bcf.assignedPh') });
    const create = () => {
      if (!title.value.trim()) { title.focus(); return this.ctx.toast(t('bcf.titleRequired')); }
      this.create({ title: title.value.trim(), description: desc.value.trim(), type: type.value, priority: prio.value, assignedTo: assigned.value.trim() });
      this.showNew = false;
      this.render();
      this.ctx.toast(t('bcf.created'), true);
    };
    setTimeout(() => title.focus(), 0);
    return h('div', { class: 'flt-section bcf-new' },
      h('h2', { text: t('bcf.newTitle') }),
      h('p', { class: 'muted small', text: t('bcf.newHint') }),
      title, desc,
      h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', { text: t('bcf.typeLabel') }), type), h('label', { class: 'field' }, h('span', { text: t('bcf.priority') }), prio)),
      h('label', { class: 'field' }, h('span', { text: t('bcf.assigned') }), assigned),
      h('div', { class: 'flt-btns' },
        h('button', { class: 'btn primary sm', text: t('bcf.create'), onclick: create }),
        h('button', { class: 'btn sm', text: t('common.cancel'), onclick: () => { this.showNew = false; this.render(); } })));
  }

  #card(tp) {
    const { h } = this.ctx;
    const open = this.openGuid === tp.guid;
    const thumb = this.#thumb(tp.viewpoints[0]);
    const statusClass = { Open: 'open', 'In Progress': 'progress', Resolved: 'resolved', Closed: 'closed' }[tp.status] || 'open';
    const head = h('div', { class: 'bcf-head' },
      thumb ? h('img', { class: 'bcf-thumb', src: thumb, alt: '' }) : h('div', { class: 'bcf-thumb empty' }),
      h('div', { class: 'bcf-headtext' },
        h('div', { class: 'bcf-title', text: tp.title || t('bcf.untitled') }),
        h('div', { class: 'bcf-meta' },
          h('span', { class: `bcf-status ${statusClass}`, text: t(`bcf.status.${tp.status}`) === `bcf.status.${tp.status}` ? tp.status : t(`bcf.status.${tp.status}`) }),
          tp.priority ? h('span', { text: t(`bcf.prio.${tp.priority}`) === `bcf.prio.${tp.priority}` ? tp.priority : t(`bcf.prio.${tp.priority}`) }) : null,
          h('span', { class: 'bcf-count', html: `${ICONS.comment}<span>${tp.comments.length}</span>`, title: t('bcf.commentsTitle') }),
          h('span', { class: 'muted', text: (tp.created || '').slice(0, 10) }))));
    head.addEventListener('click', () => {
      this.openGuid = open ? null : tp.guid;
      if (!open) this.show(tp);
      this.render();
    });
    const card = h('div', { class: `bcf-card${open ? ' open' : ''}` }, head);
    if (!open) return card;

    const status = h('select', {}, [...new Set([...TOPIC_STATUSES, tp.status])].map((x) => h('option', { value: x, text: t(`bcf.status.${x}`) === `bcf.status.${x}` ? x : t(`bcf.status.${x}`), selected: x === tp.status })));
    status.addEventListener('change', () => { tp.status = status.value; this.#touch(tp); this.render(); });
    const prio = h('select', {}, [...new Set([...PRIORITIES, tp.priority].filter(Boolean))].map((x) => h('option', { value: x, text: t(`bcf.prio.${x}`) === `bcf.prio.${x}` ? x : t(`bcf.prio.${x}`), selected: x === tp.priority })));
    prio.addEventListener('change', () => { tp.priority = prio.value; this.#touch(tp); });
    const assigned = h('input', { type: 'text', value: tp.assignedTo || '', placeholder: t('bcf.assignedPh') });
    assigned.addEventListener('change', () => { tp.assignedTo = assigned.value.trim(); this.#touch(tp); });
    const field = (key, input) => h('label', { class: 'field' }, h('span', { text: t(key) }), input);
    const title = h('input', { type: 'text', value: tp.title || '' });
    title.addEventListener('change', () => {
      if (!title.value.trim()) { title.value = tp.title || ''; return this.ctx.toast(t('bcf.titleRequired')); }
      tp.title = title.value.trim(); this.#touch(tp); this.render();
    });
    const desc = h('textarea', { rows: 3, value: tp.description || '' });
    desc.addEventListener('change', () => { tp.description = desc.value.trim(); this.#touch(tp); });
    const labels = h('input', { type: 'text', value: (tp.labels || []).join(', '), placeholder: t('bcf.labelsPh') });
    labels.addEventListener('change', () => { tp.labels = [...new Set(labels.value.split(',').map((x) => x.trim()).filter(Boolean))]; this.#touch(tp); });
    // BCF's DueDate is a date and time: a day chosen here is stored as midnight UTC
    const due = h('input', { type: 'date', value: (tp.dueDate || '').slice(0, 10) });
    due.addEventListener('change', () => { tp.dueDate = due.value ? `${due.value}T00:00:00Z` : ''; this.#touch(tp); });
    const commentBox = h('textarea', { rows: 2, placeholder: t('bcf.commentPh') });
    const withView = h('input', { type: 'checkbox' });
    const addComment = () => {
      const text = commentBox.value.trim();
      if (!text) return;
      let vpGuid = null;
      if (withView.checked) { const vp = this.#viewpoint(); tp.viewpoints.push(vp); vpGuid = vp.guid; }
      tp.comments.push({ guid: uuid(), date: this.#now(), author: this.author || 'Vispecta', text, viewpoint: vpGuid });
      this.#touch(tp);
      this.render();
    };
    card.append(h('div', { class: 'bcf-body' },
      h('div', { class: 'small muted', text: `${t(`bcf.type.${tp.type}`) === `bcf.type.${tp.type}` ? tp.type : t(`bcf.type.${tp.type}`)} · ${tp.author || ''}` }),
      field('bcf.titlePh', title), field('bcf.descPh', desc),
      h('div', { class: 'grid2' }, field('bcf.statusLabel', status), field('bcf.priority', prio)),
      field('bcf.assigned', assigned),
      h('div', { class: 'grid2' }, field('bcf.labels', labels), field('bcf.due', due)),
      h('div', { class: 'small muted', text: t('bcf.views', { n: tp.viewpoints.length }) }),
      h('div', { class: 'bcf-views' }, tp.viewpoints.map((v, i) => {
        const src = this.#thumb(v);
        return h('button', { class: 'bcf-view', title: t('bcf.viewN', { n: i + 1 }), 'aria-label': t('bcf.viewN', { n: i + 1 }), onclick: () => this.show(tp, v) },
          src ? h('img', { class: 'bcf-thumb', src, alt: '' }) : h('span', { text: String(i + 1) }));
      })),
      h('div', { class: 'bcf-comments' }, tp.comments.map((c) => h('div', { class: 'bcf-comment' },
        h('div', { class: 'small muted' }, h('b', { text: c.author || '' }), ` · ${(c.date || '').replace('T', ' ').slice(0, 16)}`,
          c.viewpoint ? h('button', { class: 'link small', html: `${EYE} <span>${t('bcf.showView')}</span>`, onclick: () => this.show(tp, tp.viewpoints.find((v) => v.guid === c.viewpoint)) }) : null),
        h('div', { text: c.text })))),
      commentBox,
      h('div', { class: 'flt-btns' },
        h('label', { class: 'chk' }, withView, h('span', { text: t('bcf.withView') })),
        h('button', { class: 'btn primary sm', text: t('bcf.addComment'), onclick: addComment })),
      h('div', { class: 'flt-btns bcf-actions' },
        h('button', { class: 'btn sm', text: t('bcf.showView'), onclick: () => this.show(tp) }),
        h('button', { class: 'btn sm', text: t('bcf.addView'), onclick: () => { tp.viewpoints.push(this.#viewpoint()); this.#touch(tp); this.render(); } }),
        h('button', { class: 'btn sm', text: t('bcf.updateView'), onclick: () => { tp.viewpoints[0] = { ...this.#viewpoint(), guid: tp.viewpoints[0]?.guid || uuid() }; this.#touch(tp); this.render(); } }),
        h('button', { class: 'btn sm danger', text: t('bcf.delete'), onclick: () => { if (confirm(t('bcf.deleteConfirm', { title: tp.title }))) { this.topics = this.topics.filter((x) => x !== tp); this.dirty = true; this.render(); } } })),
    ));
    return card;
  }
}
