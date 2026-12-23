// Change of class (#331): the selected elements get another IFC class (e.g. IfcBuildingElementProxy ->
// IfcSignal). The file is rewritten (src/reclass.js) and opened again in place; undo opens the file
// as it was before (main.js replaceModelFile).
import { fmtNum, t } from '../i18n.js';
import { reclassIfcBlob } from '../reclass.js';
import { $, ICONS, h, state, toast, withLoading } from './core.js';
import { renderModels } from './browser.js';
import { renderTree } from './tree.js';
import { replaceModelFile } from '../main.js';
import { renderProps } from './props.js';

const RECENT = 'vispecta.reclass.recent';
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } };

let dialog = null;

export function openReclass() {
  const sel = [...state.selection].filter(([m, set]) => set.size && m.classChangePlan);
  if (!sel.length) return;
  const count = sel.reduce((n, [, s]) => n + s.size, 0);
  // classes every selected model's schema has; the ones used last first
  let classes = null;
  for (const [m] of sel) { const c = new Set(m.targetClasses()); classes = classes ? classes.filter((x) => c.has(x)) : [...c]; }
  const last = recent().filter((c) => classes.includes(c));
  const from = [...new Set(sel.flatMap(([m, set]) => [...set].slice(0, 200).map((id) => m.typeName(id))))];

  dialog?.remove();
  const cls = h('input', { type: 'text', id: 'rc-class', list: 'rc-classes', placeholder: 'IfcSignal', autocomplete: 'off', value: last[0] || '' });
  const list = h('datalist', { id: 'rc-classes' }, [...last, ...classes.filter((c) => !last.includes(c))].map((c) => h('option', { value: c })));
  const pdt = h('select', { id: 'rc-pdt' });
  const run = h('button', { class: 'btn primary', id: 'rc-run', text: t('edit.applyTo', { n: fmtNum(count) }) });
  const fill = () => {
    const c = cls.value.trim();
    const ok = classes.includes(c);
    cls.setCustomValidity(ok || !c ? '' : t('rc.badClass', { cls: c, schema: sel[0][0].schema }));
    run.disabled = !ok;
    const pd = ok ? sel[0][0].predefinedOf(c) : null;
    pdt.replaceChildren(h('option', { value: '', text: t('rc.keepType') }), ...(pd?.values || []).map((v) => h('option', { value: v, text: v })));
    pdt.disabled = !pd;
  };
  cls.addEventListener('input', fill);
  run.addEventListener('click', async () => {
    const c = cls.value.trim();
    if (!classes.includes(c)) return;
    dialog.close();
    localStorage.setItem(RECENT, JSON.stringify([c, ...recent().filter((x) => x !== c)].slice(0, 8)));
    const total = { n: 0, skipped: 0, untyped: 0 };
    for (const [m, set] of sel) {
      try {
        const plan = m.classChangePlan([...set], c, pdt.value);
        total.skipped += plan.skipped;
        if (!plan.edits.size) continue;
        const bytes = new Blob([await m.getBytes()]);
        const blob = await withLoading((progress) => reclassIfcBlob(bytes, plan.edits, plan.untype, (f) => progress(t('rc.progress'), f)));
        await replaceModelFile(m, blob, t('chg.class', { cls: c, n: plan.edits.size }));
        total.n += plan.edits.size;
        total.untyped += plan.untype.size;
      } catch (e) {
        console.error(e);
        toast(e.message || String(e));
        return;
      }
    }
    renderModels();
    renderTree();
    renderProps({ keepScroll: true });
    toast([t('rc.done', { n: fmtNum(total.n), cls: c }),
      total.skipped ? t('rc.skipped', { n: fmtNum(total.skipped) }) : '',
      total.untyped ? t('rc.untyped', { n: fmtNum(total.untyped) }) : ''].filter(Boolean).join(' '), true);
  });

  dialog = h('dialog', { id: 'reclass-dialog', 'aria-labelledby': 'rc-title' },
    h('form', { method: 'dialog', class: 'dlg-x' }, h('button', { class: 'icon-btn', html: ICONS.close, title: t('common.close'), 'aria-label': t('common.close') })),
    h('h2', { id: 'rc-title', text: t('rc.title') }),
    h('p', { class: 'muted small', text: t('rc.for', { n: fmtNum(count), classes: from.slice(0, 4).join(', ') + (from.length > 4 ? ' …' : '') }) }),
    h('div', { class: 'batch-grid' },
      h('label', { for: 'rc-class', text: t('rc.class') }), cls,
      h('label', { for: 'rc-pdt', text: t('rc.pdt') }), pdt),
    list,
    h('p', { class: 'muted small', text: t('rc.note') }),
    h('div', { class: 'dialog-btns' }, run));
  dialog.addEventListener('close', () => dialog?.remove());
  document.body.append(dialog);
  fill();
  dialog.showModal();
  $('#rc-class', dialog).focus();
}
