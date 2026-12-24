// The core of the app (#63): DOM helpers, the viewer, the shared selection state, toasts, the
// loading bar and downloads. Every other part of the app may import from here; this module imports
// nothing of the app itself, so it can be loaded first.
import { Viewer } from '../viewer.js';
import { t } from '../i18n.js';
import { ICONS } from '../icons.js';

export { EYE, EYE_OFF, ICONS, setCheck } from '../icons.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/**
 * Every dialog closes with ✕ in its top right corner (no Cancel / Close buttons). Esc closes too.
 * Called for all dialogs at start and by dialogs that rebuild their content (quantities).
 */
export function addCloseX(d) {
  if (d.querySelector(':scope > .dlg-x')) return;
  const b = document.createElement('button');
  b.className = 'icon-btn';
  b.innerHTML = ICONS.close;
  b.dataset.i18nTitle = 'common.close';
  b.title = typeof t === 'function' ? t('common.close') : 'Close';
  b.setAttribute('aria-label', b.title);
  const f = document.createElement('form');
  f.method = 'dialog';
  f.className = 'dlg-x';
  f.append(b);
  d.prepend(f);
}
export const h = (tag, props = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v; // only our own icon constants
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
};

export const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#59a14f', '#b07aa1', '#edc948', '#76b7b2', '#ff9da7', '#9c755f', '#bab0ac'];

// anti-aliasing is fixed when the renderer is made: read before the viewer (#344)
let antialias = true;
try { antialias = JSON.parse(localStorage.getItem('onlineifc.lighting') || '{}')?.antialias !== false; } catch { /* ignore */ }
export const viewer = new Viewer($('#viewport'), { antialias });

export const state = {
  selection: new Map(), // model -> Set(expressID)
  active: null, // {model, id}
  pickPlaneMode: false,
  spacesVisible: false,
  editMode: false,
  xray: false,
  storey: null, // {model, id} of the storey shown alone
  storeyCut: true, // plan section 1.2 m above the floor of that storey
  treeKeys: new Set(), // tree/class rows selected by the user (for highlighting group rows)
  lastTreeKey: null, // anchor for Shift+click range selection
};

/** Runs fn(progress, job) behind the loading box; with {stoppable}, a Cancel button sets job.stopped. */
export async function withLoading(fn, { stoppable = false } = {}) {
  const loading = $('#loading'), stop = $('#loading-stop');
  const job = { stopped: false };
  loading.hidden = false;
  stop.hidden = !stoppable;
  stop.onclick = () => { job.stopped = true; stop.disabled = true; };
  try { return await fn((msg, frac) => {
    $('#loading-text').textContent = msg;
    $('#loading-bar').style.width = `${Math.round(frac * 100)}%`;
  }, job); } finally { loading.hidden = true; stop.hidden = true; stop.disabled = false; stop.onclick = null; viewer.invalidate(600); }
}

export function download(name, data, type = 'application/octet-stream') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}


/** A message in the corner. It goes into a live region (#202): errors are announced at once, the rest
 * politely; it stays while the pointer is on it, so it can be read to the end. */
export function toast(msg, ok = false) {
  const el = h('div', { class: `toast${ok ? ' ok' : ''}`, text: msg });
  ($(ok ? '#toasts-status' : '#toasts-alert') ?? document.body).append(el);
  let timer = setTimeout(() => dropToast(el), 6000);
  // a mouse over it keeps it for reading; a tap must not (a touch screen sends no leave, so it stayed for good over the menus)
  el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') clearTimeout(timer); });
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') timer = setTimeout(() => dropToast(el), 3000); });
}

/** Takes a toast away: it fades and folds its height first, so the stack does not jump (#223). */
export function dropToast(el) {
  if (!el?.isConnected || el.classList.contains('out')) return;
  el.style.height = `${el.offsetHeight}px`;
  void el.offsetHeight; // start the fold from the measured height
  el.classList.add('out');
  setTimeout(() => el.remove(), 200);
}

/** Marks a field whose value could not be read: aria-invalid, a red border and one short shake,
 * until the next input (#223). The caller still shows the message. */
export function markInvalid(input) {
  if (!input) return;
  input.setAttribute('aria-invalid', 'true');
  input.classList.remove('shake');
  void input.offsetWidth; // restart the shake
  input.classList.add('shake');
  input.addEventListener('animationend', () => input.classList.remove('shake'), { once: true });
  input.addEventListener('input', () => input.removeAttribute('aria-invalid'), { once: true });
}
