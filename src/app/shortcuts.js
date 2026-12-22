// Keyboard shortcuts dialog (#320), opened from Settings: every command with its key; click the key
// and press a new one. Also writes the keys in use into the menus, tooltips and the help table.
import { $, $$, h, download, toast } from './core.js';
import { t } from '../i18n.js';
import { DEFAULT_KEYS, effectiveKeys, actionFor, conflictOf, comboOf, isCombo, loadKeys, saveKeys, keysToJSON, keysFromJSON } from '../shortcuts.js';

let user = loadKeys();
let capture = null; // { id, label, pending } while waiting for a key press

export const currentKeys = () => effectiveKeys(user);
/** The action a key press runs, or null. */
export const shortcutFor = (e) => { const c = comboOf(e); return c ? actionFor(currentKeys(), c) : null; };

// a key at the end of a translated tooltip, as in 'Zoom to fit (F)'
const KEY_IN_TEXT = / \((?:Ctrl\+|Alt\+|Shift\+)*[^()\s]{1,12}\)$/;
const baseText = (el, i18nKey, now) => {
  const s = i18nKey ? t(i18nKey) : now;
  return DEFAULT_KEYS[el.dataset.action] || (!i18nKey && 'keyed' in el.dataset) ? s.replace(KEY_IN_TEXT, '') : s;
};

/** Every command that has a button (one row per action), as {id, label, group}; and G for flags. */
function commands() {
  const out = new Map();
  for (const el of $$('[data-action]')) {
    const id = el.dataset.action;
    if (out.has(id)) continue;
    const label = (el.querySelector('.mi-text b')?.textContent || el.getAttribute('aria-label') || el.textContent || baseText(el, el.dataset.i18nTitle, el.title || '')).trim();
    if (!label) continue;
    const pop = el.closest('.menu-pop');
    const group = (pop ? $(`.menu-btn[data-menu="${pop.dataset.pop}"] [data-i18n]`)?.textContent : el.closest('dialog')?.querySelector('h2')?.textContent) || '';
    out.set(id, { id, label: label.replace(KEY_IN_TEXT, ''), group: group.trim() });
  }
  out.set('flag', { id: 'flag', label: t('help.g'), group: '' });
  return [...out.values()];
}
const labelOf = (id) => commands().find((c) => c.id === id)?.label ?? id;

/** Writes the keys in use into menu items (kbd), tooltips and the help table. After every translation. */
export function applyKeys() {
  const keys = currentKeys();
  for (const el of $$('[data-action]')) {
    const id = el.dataset.action, k = keys[id] || '';
    if (!(id in keys) && !('keyed' in el.dataset)) continue;
    el.dataset.keyed = ''; // its tooltip may end in a key now
    if (el.title) {
      el.title = baseText(el, el.dataset.i18nTitle, el.title) + (k ? ` (${k})` : '');
      if ('a11yTitle' in el.dataset) el.setAttribute('aria-label', el.title);
    }
    if (el.classList.contains('menu-item')) {
      const small = el.querySelector('.mi-text small[data-i18n]');
      if (small) small.textContent = baseText(el, small.dataset.i18n);
      el.querySelector(':scope > kbd')?.remove();
      if (k) el.append(h('kbd', { text: k.replace('Shift+', '⇧') }));
    }
  }
  for (const td of $$('[data-key-of]')) td.textContent = keys[td.dataset.keyOf] || '–';
}

function put(id, combo) {
  if ((DEFAULT_KEYS[id] ?? '') === combo) delete user[id];
  else user[id] = combo;
}
function saved(msg) {
  saveKeys(user);
  applyKeys();
  capture = null;
  $('#keys-status').textContent = msg;
  render();
}

function render() {
  const q = $('#keys-filter').value.trim().toLowerCase(), keys = currentKeys();
  const rows = commands().filter((c) => !q || `${c.label} ${c.group} ${keys[c.id] || ''}`.toLowerCase().includes(q)).map((c) => {
    const on = capture?.id === c.id;
    return h('tr', {},
      h('td', {}, c.label, c.group ? h('small', { class: 'muted', text: ` · ${c.group}` }) : null),
      h('td', {}, h('button', {
        class: `btn sm${on ? ' on' : ''}`, type: 'button', 'data-key-id': c.id, 'aria-pressed': String(on),
        'aria-label': `${c.label}: ${keys[c.id] || t('keys.none')}`, text: on ? t('keys.press') : keys[c.id] || '–',
        onclick: () => { capture = { id: c.id, label: c.label, pending: null }; $('#keys-status').textContent = t('keys.pressHint'); render(); $(`#keys-table [data-key-id="${c.id}"]`)?.focus(); },
      })));
  });
  $('#keys-table').replaceChildren(...rows);
}

export function openShortcuts() {
  const d = $('#keys-dialog');
  capture = null;
  $('#keys-status').textContent = t('keys.hint');
  render();
  if (!d.open) d.showModal();
}

export function initShortcuts() {
  // before any other key handler (walk, line tool, the app's shortcuts), and before Esc closes the dialog
  window.addEventListener('keydown', (e) => {
    if (!capture || !$('#keys-dialog').open) return;
    const combo = comboOf(e);
    if (!combo) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const { id, label } = capture, status = $('#keys-status');
    if (combo === 'Escape') { capture = null; status.textContent = t('keys.hint'); render(); return; }
    if (combo === 'Backspace' || combo === 'Delete') { put(id, ''); saved(t('keys.removed', { action: label })); return; }
    const other = isCombo(combo) ? conflictOf(currentKeys(), id, combo) : 'reserved';
    if (other === 'reserved') { status.textContent = t('keys.reserved', { key: combo }); return; }
    // flagged before it is saved: the same key once more moves it here
    if (other && capture.pending !== combo) { capture.pending = combo; status.textContent = t('keys.conflict', { key: combo, action: labelOf(other) }); return; }
    if (other) put(other, '');
    put(id, combo);
    saved(t('keys.saved', { key: combo, action: label }));
  }, true);
  $('#keys-dialog').addEventListener('close', () => { capture = null; });
  $('#keys-filter').addEventListener('input', render);
  $('#keys-reset').addEventListener('click', () => { user = {}; saved(t('keys.resetDone')); });
  $('#keys-export').addEventListener('click', () => download('vispecta-shortcuts.json', keysToJSON(user), 'application/json'));
  $('#keys-import').addEventListener('click', () => $('#keys-file').click());
  $('#keys-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      if (f.size > 100000) throw new Error('too big');
      user = keysFromJSON(await f.text(), new Set(commands().map((c) => c.id)));
      saved(t('keys.imported'));
    } catch { toast(t('keys.badFile')); }
  });
  applyKeys();
}
