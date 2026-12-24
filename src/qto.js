// Quantity takeoff: a table of counts and summed quantities, grouped by up to two properties.
// Values come from the property index (attributes, property sets, IFC quantity sets and the
// quantities calculated from the 3D geometry).
import { t, fmtNum } from './i18n.js';
import { keyLabel } from './filters.js';
import { csvRow } from './csv.js';
import { parseStation, sAtStation, formatStation, stationAt } from './alignment.js';
import { polygonRegions, stationRegions, makeBoundary, clipSums, clipShares } from './clip.js';
import * as THREE from 'three';
import { boxAxes } from './viewer.js';
import { siScale } from './model.js';

const CALC = [['calc:volume', 'm³'], ['calc:area', 'm²'], ['calc:planArea', 'm²'], ['calc:length', 'm']];
const NONE = '';
const SI_UNIT = { LENGTHUNIT: 'm', AREAUNIT: 'm²', VOLUMEUNIT: 'm³' };

const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : '');

export class QtoTable {
  /**
   * ctx: {viewer, h, toast, download, state, ensureIndex(), setSelection(Map),
   *       alignments() (alignments and drawn lines), alnLabel(al), drawnPaths, drawArea(onDone(path))}
   */
  constructor(ctx, dialog) {
    this.ctx = ctx;
    this.dialog = dialog;
    this.group1 = 'attr:Class';
    this.group2 = NONE;
    this.extra = NONE; // an additional numeric property to sum (e.g. a Qto_ quantity)
    this.scope = 'visible';
    this.only = null; // see open()
    this.sort = { col: 'label', dir: 1 };
    this.result = null;
    this.bnd = new Boundary(ctx);
  }

  /** only(entry, model, id): a test that limits the takeoff (e.g. the geotechnical strata, #374), told by onlyText. */
  async open({ only = null, onlyText = '', group1 } = {}) {
    if (!this.ctx.viewer.models.length) return this.ctx.toast(t('msg.loadFirst'));
    if (this.only && !only) this.group1 = 'attr:Class';
    this.only = only;
    this.onlyText = onlyText;
    if (group1) { this.group1 = group1; this.group2 = NONE; }
    await this.ctx.ensureIndex();
    if (!this.#boundaryScope()) this.scope = this.ctx.state.selection.size ? 'selection' : 'visible';
    else this.bnd.defaults(this.scope);
    this.compute();
    this.render();
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** All index keys of the loaded models: {key, numeric}. */
  #keys() {
    const all = new Map();
    for (const m of this.ctx.viewer.models) {
      for (const [k, info] of m._pindex?.keys || []) {
        const prev = all.get(k);
        all.set(k, { numeric: (prev ? prev.numeric : true) && info.numeric, count: (prev?.count || 0) + info.count });
      }
    }
    return all;
  }

  /** " (m)" after a summed length property (its values are converted from each model's unit), else ''. */
  #unitNote(c) {
    if (c.startsWith('calc:')) return '';
    const u = this.ctx.viewer.models.map((m) => m._pindex?.keys.get(c)?.unit).find(Boolean);
    return u ? ` (${SI_UNIT[u]})` : '';
  }

  #boundaryScope() { return this.scope === 'area' || this.scope === 'station' || this.scope === 'box'; }

  #elements() {
    const { viewer, state } = this.ctx;
    const out = [];
    for (const m of viewer.models) {
      if (this.scope === 'selection') {
        for (const id of state.selection.get(m) || []) out.push([m, id]);
      } else {
        if (!m.visible) continue; // visible, or the visible elements touching a boundary
        for (const id of m.elementIds) if (!m.hidden.has(id)) out.push([m, id]);
      }
    }
    return out;
  }

  compute() {
    const groups = new Map();
    const cols = [...CALC.map(([k]) => k), ...(this.extra ? [this.extra] : [])];
    const blank = () => ({ count: 0, sums: Object.fromEntries(cols.map((c) => [c, 0])), has: Object.fromEntries(cols.map((c) => [c, false])), ids: new Map() });
    const total = blank();
    const label = (v) => (v === undefined || v === '' ? t('qto.unset') : String(v));
    // a boundary: every element is clipped to it; geometry quantities by their own share inside,
    // everything else (Qto_ values, the extra column, length) prorated by the share of the volume
    const bound = this.#boundaryScope() ? this.bnd.resolve(this.scope) : null;
    if (bound?.error) { this.result = { cols, rows: [], total, error: bound.error }; return; }
    const shareOf = bound && this.bnd.sharer(bound);
    let clipped = 0;
    // a length, area or volume property is in its model's unit (mm in many files): summed in m, m², m³
    const scales = new Map();
    const scaleOf = (m) => {
      if (!scales.has(m)) scales.set(m, Object.fromEntries(cols.map((c) => [c, siScale(m.units?.[m._pindex?.keys.get(c)?.unit]) || 1])));
      return scales.get(m);
    };
    for (const [m, id] of this.#elements()) {
      const d0 = m._pindex?.data.get(id);
      if (!d0 || (this.only && !this.only(d0, m, id))) continue;
      let d = d0;
      if (bound) {
        const sh = shareOf(m, id);
        if (!sh) continue;
        if (!(sh.area > 1e-9)) continue; // nothing inside
        if (sh.area < 1 - 1e-6) clipped++;
        const share = { 'calc:volume': sh.volume, 'calc:area': sh.area, 'calc:planArea': sh.planArea };
        d = {};
        for (const c of [this.group1, this.group2].filter(Boolean)) d[c] = d0[c];
        for (const c of cols) { const v = d0[c]; if (typeof v === 'number') d[c] = v * (share[c] ?? sh.prorate); }
      }
      const g1 = label(d[this.group1]);
      const g2 = this.group2 ? label(d[this.group2]) : null;
      const key = g2 === null ? g1 : `${g1}\u0000${g2}`;
      let g = groups.get(key);
      if (!g) { g = { ...blank(), g1, g2 }; groups.set(key, g); }
      const sc = scaleOf(m);
      for (const tgt of [g, total]) {
        tgt.count++;
        for (const c of cols) {
          const v = d[c];
          if (typeof v === 'number') { tgt.sums[c] += v * sc[c]; tgt.has[c] = true; }
        }
        if (!tgt.ids.has(m)) tgt.ids.set(m, []);
        tgt.ids.get(m).push(id);
      }
    }
    this.result = { cols, rows: [...groups.values()], total, bound: bound?.info || null, clipped };
  }

  #sorted() {
    const { col, dir } = this.sort;
    const rows = [...this.result.rows];
    const val = (r) => (col === 'label' ? null : col === 'count' ? r.count : r.sums[col]);
    rows.sort((a, b) => {
      if (col === 'label') return dir * (a.g1.localeCompare(b.g1, undefined, { numeric: true }) || (a.g2 || '').localeCompare(b.g2 || '', undefined, { numeric: true }));
      return dir * (val(a) - val(b));
    });
    return rows;
  }

  #keySelect(value, onChange, { numeric = false, allowNone = false } = {}) {
    const { h } = this.ctx;
    const keys = [...this.#keys()].filter(([k, info]) => (numeric ? info.numeric && !k.startsWith('calc:') : !k.startsWith('calc:')));
    const groups = { attr: [], pset: [] };
    for (const [k] of keys) (groups[k.split(':')[0]] || groups.pset).push(k);
    groups.pset.sort();
    const sel = h('select', { class: 'sm' },
      allowNone ? h('option', { value: NONE, text: t('qto.none'), selected: value === NONE }) : null,
      ...Object.entries(groups).filter(([, ks]) => ks.length).map(([g, ks]) => h('optgroup', { label: t(g === 'attr' ? 'flt.groupAttr' : 'qto.groupPset') },
        ks.map((k) => h('option', { value: k, text: keyLabel(k), selected: k === value })))));
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }

  render() {
    const { h } = this.ctx;
    const r = this.result;
    const recompute = () => { this.compute(); this.render(); };
    const scope = h('select', { class: 'sm' },
      h('option', { value: 'visible', text: t('qto.scopeVisible'), selected: this.scope === 'visible' }),
      h('option', { value: 'selection', text: t('qto.scopeSelection'), selected: this.scope === 'selection' }),
      h('option', { value: 'area', text: t('qto.scopeArea'), selected: this.scope === 'area' }),
      h('option', { value: 'station', text: t('qto.scopeStation'), selected: this.scope === 'station' }),
      h('option', { value: 'box', text: t('qto.scopeBox'), selected: this.scope === 'box' }));
    scope.addEventListener('change', () => { this.scope = scope.value; this.bnd.defaults(this.scope); recompute(); });
    const controls = h('div', { class: 'qto-controls' },
      h('label', { class: 'field' }, h('span', { text: t('qto.scope') }), scope),
      h('label', { class: 'field' }, h('span', { text: t('qto.group1') }), this.#keySelect(this.group1, (v) => { this.group1 = v; recompute(); })),
      h('label', { class: 'field' }, h('span', { text: t('qto.group2') }), this.#keySelect(this.group2, (v) => { this.group2 = v; recompute(); }, { allowNone: true })),
      h('label', { class: 'field' }, h('span', { text: t('qto.extra') }), this.#keySelect(this.extra, (v) => { this.extra = v; recompute(); }, { numeric: true, allowNone: true })));

    const bound = this.scope === 'area' || this.scope === 'station'
      ? this.bnd.controls(this.scope, recompute, { before: () => this.dialog.close(), after: () => { this.scope = 'area'; this.compute(); this.render(); this.dialog.showModal(); } })
      // sections cut the view, not the takeoff (#266)
      : this.scope !== 'box' && this.ctx.viewer.planes.some((p) => p.enabled) ? h('p', { class: 'muted small qto-planes-note', text: t('qto.planesNote') }) : null;
    const prorated = (c) => !!r.bound && !['calc:volume', 'calc:area', 'calc:planArea'].includes(c);
    const head = (col, text, num = true) => {
      const arrow = this.sort.col === col ? (this.sort.dir > 0 ? ' ▲' : ' ▼') : '';
      return h('th', { class: num ? 'num' : '', text: text + arrow, onclick: () => { this.sort = { col, dir: this.sort.col === col ? -this.sort.dir : (col === 'label' ? 1 : -1) }; this.render(); } });
    };
    const colTitle = (c) => keyLabel(c) + this.#unitNote(c);
    const thead = h('thead', {}, h('tr', {},
      head('label', keyLabel(this.group1), false),
      this.group2 ? h('th', { text: keyLabel(this.group2) }) : null,
      head('count', t('qto.count')),
      r.cols.map((c) => {
        const th = head(c, colTitle(c) + (prorated(c) ? ' ≈' : ''));
        if (prorated(c)) th.title = t('qto.prorated');
        return th;
      })));
    const cell = (g, c) => h('td', { class: 'num', text: g.has[c] ? fmt(g.sums[c]) : '' });
    const tbody = h('tbody', {}, this.#sorted().map((g) => {
      const tr = h('tr', { title: t('qto.rowTitle') },
        h('td', { text: g.g1 }), this.group2 ? h('td', { text: g.g2 }) : null,
        h('td', { class: 'num', text: fmtNum(g.count) }), r.cols.map((c) => cell(g, c)));
      tr.addEventListener('click', () => this.ctx.setSelection(g.ids));
      return tr;
    }));
    const tfoot = h('tfoot', {}, h('tr', {},
      h('td', { text: t('qto.total') }), this.group2 ? h('td') : null,
      h('td', { class: 'num', text: fmtNum(r.total.count) }), r.cols.map((c) => cell(r.total, c))));
    const table = r.rows.length
      ? h('div', { class: 'qto-wrap' }, h('table', { class: 'qto-table' }, thead, tbody, tfoot))
      : h('div', { class: 'empty-hint', text: r.error || t('qto.empty') });
    const focus = this.dialog.contains(document.activeElement) ? document.activeElement.dataset.qto : null;
    this.dialog.replaceChildren(
      h('h2', { id: 'qto-dialog-title', text: t('qto.title') }),
      h('p', { class: 'muted small', text: t('qto.intro') }),
      this.only ? h('p', { class: 'small qto-only', text: this.onlyText }) : '',
      controls, bound || '',
      r.bound ? h('p', { class: 'small qto-bound-info', text: `${this.bnd.text(r.bound)} ${t('qto.clipped', { n: fmtNum(r.total.count), clipped: fmtNum(r.clipped) })}` }) : '',
      table,
      h('div', { class: 'dialog-btns' },
        h('button', { class: 'btn', text: t('qto.csv'), onclick: () => this.ctx.download('quantities.csv', this.csv(), 'text/csv;charset=utf-8') }),
      ));
    this.ctx.addCloseX?.(this.dialog);
    if (focus) this.dialog.querySelector(`[data-qto="${focus}"]`)?.focus(); // typing on in the next field after a change
  }

  csv() {
    const r = this.result;
    const dec = (1.5).toLocaleString().charAt(1); // decimal separator of the user's locale (Excel reads it that way)
    const num = (g, c) => (g.has[c] ? String(Math.round(g.sums[c] * 1000) / 1000).replace('.', dec) : '');
    const mark = (c) => (r.bound && !['calc:volume', 'calc:area', 'calc:planArea'].includes(c) ? ` (${t('qto.proratedShort')})` : '');
    const header = [keyLabel(this.group1), ...(this.group2 ? [keyLabel(this.group2)] : []), t('qto.count'), ...r.cols.map((c) => keyLabel(c) + this.#unitNote(c) + mark(c))];
    const lines = [...(r.bound ? [[`${this.bnd.text(r.bound)} ${t('qto.csvClipped')}`]] : []), header, ...this.#sorted().map((g) => [g.g1, ...(this.group2 ? [g.g2] : []), g.count, ...r.cols.map((c) => num(g, c))]),
      [t('qto.total'), ...(this.group2 ? [''] : []), r.total.count, ...r.cols.map((c) => num(r.total, c))]];
    return '﻿' + lines.map((l) => csvRow(l)).join('\r\n');
  }
}

/**
 * A plan boundary (#195) for the quantity takeoff and the dashboard (#372): a drawn line taken as a
 * closed polygon ('area'), a range along an alignment ('station') or the section box in plan ('box').
 * ctx: as QtoTable's.
 */
export class Boundary {
  constructor(ctx) {
    this.ctx = ctx;
    this.area = null; // the drawn line
    this.station = { al: null, from: '', to: '', left: '', right: '' };
    this.cache = new WeakMap(); // model -> {key, buckets, shares: Map(id -> clipShares)} (#249)
  }

  /** The boundary of a scope ('box', 'area', 'station'), shifted to a local origin: {boundary, origin, info}, or {error}. */
  resolve(kind) {
    // the section box as a plan rectangle (#266); top and bottom are left out: the volume share needs a closed prism
    if (kind === 'box') {
      const f = this.ctx.viewer.sectionBoxFrame();
      if (!f) return { error: t('qto.noBox') };
      // the four plan corners, also of a box turned in plan (#324)
      const [ax, , az] = boxAxes(f.angle);
      const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
        .map(([i, k]) => { const q = this.ctx.viewer.toIfc(f.center.clone().addScaledVector(ax, i * f.half.x).addScaledVector(az, k * f.half.z)); return [q.x, q.y]; });
      const o = pts[0];
      const b = makeBoundary(polygonRegions(pts.map((q) => [q[0] - o[0], q[1] - o[1]])));
      return { boundary: b, origin: o, info: { kind: 'box', area: b.area } };
    }
    if (kind === 'area') {
      const p = this.area && this.ctx.drawnPaths.includes(this.area) ? this.area : null;
      if (!p || p.poly.length < 3) return { error: t('qto.noArea') };
      const o = p.poly[0];
      const b = makeBoundary(polygonRegions(p.poly.map((q) => [q[0] - o[0], q[1] - o[1]])));
      if (!b.regions.length) return { error: t('qto.badArea') };
      return { boundary: b, origin: o, info: { kind: 'area', name: p.name, n: p.poly.length, area: b.area } };
    }
    const st = this.station, al = st.al;
    if (!al || !this.ctx.alignments().includes(al)) return { error: t('aln.none') };
    const a = parseStation(st.from), b = parseStation(st.to);
    if (a === null || b === null) return { error: t('st.bad', { v: a === null ? st.from : st.to }) };
    const off = (v, sign) => (String(v).trim() === '' ? null : sign * Math.abs(+String(v).replace(',', '.')));
    const lo = off(st.left, -1), hi = off(st.right, 1);
    if ((lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi))) return { error: t('qto.badOffset') };
    const s0 = Math.max(0, Math.min(sAtStation(al, a), sAtStation(al, b))), s1 = Math.min(al.length, Math.max(sAtStation(al, a), sAtStation(al, b)));
    if (!(s1 > s0)) return { error: t('qto.emptyRange') };
    const o = al.poly[0];
    const bd = makeBoundary(stationRegions({ poly: al.poly.map((q) => [q[0] - o[0], q[1] - o[1]]), cum: al.cum }, s0, s1, lo, hi));
    return { boundary: bd, origin: o, info: { kind: 'station', name: al.name, from: formatStation(stationAt(al, s0)), to: formatStation(stationAt(al, s1)), length: s1 - s0, lo, hi, area: lo !== null && hi !== null ? bd.area : null } };
  }

  /** The triangles of the elements of a model (IFC, shifted by origin), as flat arrays per id. */
  #triangles(m, origin) {
    const v = this.ctx.viewer;
    m.group.updateMatrixWorld(true);
    const M = (v.referenceMatrix ? v.referenceMatrix.clone().invert() : new THREE.Matrix4()).multiply(m.group.matrixWorld);
    const q = new THREE.Vector3(), out = new Map();
    for (const b of m.buckets) {
      const P = b.positions, I = b.index;
      for (const it of b.items) {
        if (m.hidden.has(it.id)) continue;
        let a = out.get(it.id);
        if (!a) out.set(it.id, (a = []));
        for (let k = it.start; k < it.start + it.count; k++) {
          const vi = I[k] * 3;
          q.set(P[vi], P[vi + 1], P[vi + 2]).applyMatrix4(M);
          a.push(q.x - origin[0], -q.z - origin[1], q.y); // viewer -> IFC
        }
      }
    }
    return out;
  }

  /** Sensible defaults for a boundary scope: the last drawn line with 3+ points, the first alignment over its length. */
  defaults(kind) {
    const lines = this.ctx.drawnPaths.filter((p) => p.poly.length >= 3);
    if (kind === 'area' && !lines.includes(this.area)) this.area = lines[lines.length - 1] || null;
    const list = this.ctx.alignments();
    if (kind === 'station' && !list.includes(this.station.al)) this.setAlignment(list[0] || null);
  }

  setAlignment(al) {
    this.station.al = al;
    if (al) { this.station.from = formatStation(stationAt(al, 0)); this.station.to = formatStation(stationAt(al, al.length)); }
  }

  /**
   * The controls of the area or station range scope. draw: {before(), after()} around drawing a new
   * area (the dialog steps aside), action: data-action of the draw button.
   */
  controls(kind, recompute, draw, action = 'qto-draw-area') {
    const { h } = this.ctx;
    if (kind === 'area') {
      const lines = this.ctx.drawnPaths.filter((p) => p.poly.length >= 3);
      const sel = h('select', { class: 'sm' },
        lines.length ? null : h('option', { value: '', text: t('qto.noLines') }),
        lines.map((p, i) => h('option', { value: String(i), text: p.name, selected: p === this.area })));
      sel.addEventListener('change', () => { this.area = lines[+sel.value] || null; recompute(); });
      const btn = h('button', { class: 'btn sm', text: t('qto.drawArea'), 'data-action': action });
      btn.addEventListener('click', () => {
        draw.before();
        this.ctx.drawArea((path) => { if (path) this.area = path; draw.after(); });
      });
      return h('div', {},
        h('div', { class: 'qto-controls qto-bound' }, h('label', { class: 'field' }, h('span', { text: t('qto.areaLine') }), sel), btn),
        h('p', { class: 'muted small', text: t('qto.areaHint') }));
    }
    const st = this.station, list = this.ctx.alignments();
    const al = h('select', { class: 'sm' }, list.map((a, i) => h('option', { value: String(i), text: this.ctx.alnLabel(a), selected: a === st.al })));
    al.addEventListener('change', () => { this.setAlignment(list[+al.value]); recompute(); });
    const input = (key, label, placeholder = '') => {
      const el = h('input', { type: 'text', class: 'sm', value: st[key], placeholder, 'data-qto': key });
      el.addEventListener('change', () => { st[key] = el.value; recompute(); });
      return h('label', { class: 'field' }, h('span', { text: label }), el);
    };
    return h('div', { class: 'qto-controls qto-bound' },
      h('label', { class: 'field' }, h('span', { text: t('qto.alignment') }), al),
      input('from', t('qto.from')), input('to', t('qto.to')),
      input('left', t('qto.left'), t('qto.unlimited')), input('right', t('qto.right'), t('qto.unlimited')));
  }

  /** The boundary in words (dialog and CSV). */
  text(b) {
    const area = (a) => fmt(a, 1);
    if (b.kind === 'box') return t('qto.boundBox', { area: area(b.area) });
    if (b.kind === 'area') return t('qto.boundArea', { name: b.name, n: fmtNum(b.n), area: area(b.area) });
    const off = (v) => (v === null ? t('qto.unlimited') : fmt(Math.abs(v), 2));
    return t('qto.boundStation', { name: b.name, from: b.from, to: b.to, length: fmt(b.length, 3), left: off(b.lo), right: off(b.hi) })
      + (b.area !== null ? ` ${t('qto.boundStationArea', { area: area(b.area) })}` : '');
  }

  /**
   * The shares inside a resolved boundary, per element: (model, id) => clipShares, or null for a hidden
   * element or one without geometry. Kept while the boundary, model placement and geometry stay (#249).
   */
  sharer(bound) {
    const key0 = JSON.stringify([bound.origin, bound.boundary.regions.map((x) => x.r)]);
    const tris = new Map(), caches = new Map();
    const sharesOf = (m) => {
      if (caches.has(m)) return caches.get(m);
      m.group.updateMatrixWorld(true);
      const key = key0 + m.group.matrixWorld.elements.join() + (this.ctx.viewer.referenceMatrix?.elements.join() || '');
      let c = this.cache.get(m);
      if (!c || c.key !== key || c.buckets !== m.buckets) this.cache.set(m, (c = { key, buckets: m.buckets, shares: new Map() }));
      caches.set(m, c.shares);
      return c.shares;
    };
    return (m, id) => {
      if (m.hidden.has(id)) return null;
      const cache = sharesOf(m);
      let sh = cache.get(id);
      if (!sh) {
        if (!tris.has(m)) tris.set(m, this.#triangles(m, bound.origin));
        const P = tris.get(m).get(id);
        if (!P) return null;
        cache.set(id, (sh = clipShares(clipSums(P, bound.boundary))));
      }
      return sh;
    };
  }
}
