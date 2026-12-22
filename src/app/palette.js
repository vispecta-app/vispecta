// Command palette (#319): Ctrl+K / Cmd+K. Finds any toolbar or menu command by name and runs it
// (by clicking its button, so it does exactly what the button does), or runs a scene query such as
// `hide class:IfcBuildingElementProxy` with a live count of the matching elements.
import { $, h } from './core.js';
import { t, fmtNum } from '../i18n.js';
import { isQuery, parseQuery, fuzzyScore } from '../scenequery.js';

const MAX = 50;

/** Every enabled command of the toolbar and its menus, as {el, label, desc, group, kbd}. */
function commands() {
  const seen = new Set(), out = [];
  // the menus' pop-ups live in <body> (main.js moves them out of the scrolling toolbar)
  for (const el of document.querySelectorAll('.toolbar button:not(.menu-btn), .toolbar label.btn, .menu-pop button')) {
    const menuBtn = el.closest('.menu-pop') && $(`.menu-btn[data-menu="${el.closest('.menu-pop').dataset.pop}"]`);
    if (el.disabled || el.hidden || menuBtn?.closest('.menu[hidden]')) continue;
    const label = (el.querySelector('.mi-text b')?.textContent || el.title || el.getAttribute('aria-label') || el.textContent).trim();
    const desc = el.querySelector('.mi-text small')?.textContent.trim() || '';
    const group = menuBtn?.querySelector('[data-i18n]')?.textContent.trim() || '';
    if (!label || seen.has(label + desc)) continue; // the same command in two menus
    seen.add(label + desc);
    out.push({ el, label, desc, group, kbd: el.querySelector('kbd')?.textContent || '' });
  }
  return out;
}

/** ctx: { count(query) -> number of matching elements, run(query) } */
export function initPalette(ctx) {
  const dlg = $('#palette-dialog'), input = $('#palette-input'), list = $('#palette-list'), status = $('#palette-status');
  let items = [], active = 0, timer = 0;

  const setActive = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    const li = list.children[i];
    if (li) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };

  const update = () => {
    clearTimeout(timer);
    const text = input.value.trim();
    if (isQuery(text)) {
      items = [];
      list.replaceChildren();
      const q = parseQuery(text);
      if (q.error !== undefined) status.textContent = t('pal.unknown', { text: q.error });
      else if (q.verb === 'colour' && q.color === null) status.textContent = t('pal.needColour');
      else timer = setTimeout(() => { const n = ctx.count(q); status.textContent = n ? t('pal.matches', { n: fmtNum(n) }) : t('pal.none'); }, 120); // name: needs a look-up per element
    } else {
      items = commands().map((c) => ({ ...c, score: text ? fuzzyScore(`${c.label} ${c.group} ${c.desc}`, text) : 0 }))
        .filter((c) => c.score >= 0).sort((a, b) => b.score - a.score).slice(0, MAX);
      list.replaceChildren(...items.map((c, i) => h('li', { id: `palette-opt-${i}`, role: 'option', onclick: () => run(i), onmousemove: () => active !== i && setActive(i) },
        h('span', { class: 'mi-text' }, h('b', { text: c.label }), c.desc || c.group ? h('small', { text: [c.group, c.desc].filter(Boolean).join(' · ') }) : null),
        c.kbd ? h('kbd', { text: c.kbd }) : null)));
      status.textContent = items.length ? '' : t('pal.none');
    }
    input.setAttribute('aria-expanded', String(items.length > 0));
    setActive(items.length ? 0 : -1);
  };

  const run = (i = active) => {
    const text = input.value.trim();
    if (isQuery(text)) {
      const q = parseQuery(text);
      if (q.error !== undefined || (q.verb === 'colour' && q.color === null) || !ctx.count(q)) return; // zero matches: nothing happens
      dlg.close();
      ctx.run(q);
    } else if (items[i]) {
      dlg.close();
      items[i].el.click();
    }
  };

  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setActive((active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (e.key === 'Enter') { e.preventDefault(); run(); }
  });

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
    if (e.target.closest?.('input, textarea, select, .cm-editor, [contenteditable]')) return;
    e.preventDefault();
    if (dlg.open) return;
    input.value = '';
    dlg.showModal(); // Esc closes it, and the browser gives the focus back
    input.focus();
    update();
  });
}
