// Keyboard shortcuts (#320): the default keys, the user's own (kept in this browser, shareable as a
// small JSON file) and the name of a key press ("F", "Shift+H", "Ctrl+Alt+P"). No DOM here.

/** Action (data-action of its button) -> key. 'flag' has no button: G flags the selection (#334). */
export const DEFAULT_KEYS = {
  fit: 'F', hide: 'H', 'show-all': 'Shift+H', 'reset-view': 'Shift+R', 'box-select': 'B', isolate: 'I',
  'toggle-edit': 'E', 'toggle-measure': 'M', notes: 'N', 'toggle-ortho': 'O', walk: 'W', 'toggle-xray': 'X',
  qto: 'Q', flag: 'G',
};

/** Keys the app keeps for itself (Esc, undo, the palette, measuring, storeys, opening a file …). */
export const RESERVED = new Set(['Escape', 'Enter', 'Backspace', 'Delete', 'Tab', 'Space', 'PageUp', 'PageDown',
  'Ctrl+K', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+O', 'Ctrl+Enter']);

const STORE_KEY = 'vispecta.shortcuts';
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Unidentified', 'Process']);
const COMBO = /^(Ctrl\+)?(Alt\+)?(Shift\+)?[^+\s]{1,12}$/;

/** Whether a key name can be stored (the + key cannot, it joins the parts). */
export const isCombo = (c) => COMBO.test(c);

/** The name of a key press; null for a modifier on its own. Cmd on a Mac counts as Ctrl. */
export function comboOf(e) {
  if (!e.key || MODIFIERS.has(e.key)) return null;
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

/** The keys in use: the defaults with the user's changes on top ('' = no key). */
export const effectiveKeys = (user) => ({ ...DEFAULT_KEYS, ...user });

/** The action a key press runs, or null. Shift+letter falls back to the letter (Shift+F zooms too). */
export function actionFor(keys, combo) {
  const find = (c) => Object.keys(keys).find((id) => keys[id] === c) ?? null;
  return find(combo) ?? (/^Shift\+[^+]$/.test(combo) && /\p{L}/u.test(combo.slice(-1)) ? find(combo.slice(6)) : null);
}

/** Why a key cannot go to an action: 'reserved', the action that has it already, or null. */
export function conflictOf(keys, id, combo) {
  if (RESERVED.has(combo)) return 'reserved';
  return Object.keys(keys).find((o) => o !== id && keys[o] === combo) ?? null;
}

export function loadKeys(storage = globalThis.localStorage) {
  try { return keysFromJSON(storage.getItem(STORE_KEY) || '{}'); } catch { return {}; }
}
export function saveKeys(user, storage = globalThis.localStorage) {
  try {
    if (Object.keys(user).length) storage.setItem(STORE_KEY, JSON.stringify(user));
    else storage.removeItem(STORE_KEY);
  } catch { /* private mode: kept until reload */ }
}

/** The file to share: every action that has a key, and '' for a default that was removed. */
export const keysToJSON = (user) => JSON.stringify({ type: 'vispecta-shortcuts', version: 1, keys: effectiveKeys(user) }, null, 2);

/**
 * Reads a shortcut file (or the stored set). Keeps only well-formed, non-reserved keys, each key on one
 * action at most (the first). Throws on anything that is not such a file. `ids`: the known actions.
 */
export function keysFromJSON(text, ids = null) {
  const data = JSON.parse(text);
  const keys = data && typeof data === 'object' && !Array.isArray(data) ? (data.type === 'vispecta-shortcuts' ? data.keys : data) : null;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw new Error('not a shortcut file');
  const out = {}, used = new Map(); // key -> action
  for (const [id, combo] of Object.entries(keys)) {
    if (typeof combo !== 'string' || (ids && !ids.has(id)) || id === '__proto__') continue;
    if (combo && (!COMBO.test(combo) || RESERVED.has(combo) || used.has(combo))) continue;
    if (combo) used.set(combo, id);
    if (DEFAULT_KEYS[id] !== combo) out[id] = combo; // only what differs from the defaults is kept
  }
  // a default key now used by another action: the default's action loses it
  for (const [id, combo] of Object.entries(DEFAULT_KEYS)) if (!(id in out) && used.has(combo) && used.get(combo) !== id) out[id] = '';
  return out;
}
