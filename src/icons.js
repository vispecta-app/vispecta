// Interface icons: inline 24x24 SVGs in the stroke style of the toolbar (the base `svg` rule in style.css
// sets stroke, width and caps). No imports, so every module and Node tests can use them.
export const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
export const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1"/></svg>';
const ic = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  close: ic('<path d="M6 6l12 12M18 6L6 18"/>'),
  sun: ic('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  boxOn: ic('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l3 3 5-6"/>'),
  boxOff: ic('<rect x="4" y="4" width="16" height="16" rx="3"/>'),
  fit: ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  refresh: ic('<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/>'),
  reset: ic('<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5"/>'),
  cut: ic('<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L20 17M8 15.5L20 7"/>'),
  points: ic('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  sheet: ic('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  grid: ic('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'),
  keyPlan: ic('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>'),
  popOut: ic('<path d="M14 4h6v6M20 4l-8 8M18 14v6H4V6h6"/>'),
  dock: ic('<path d="M10 4v6H4M10 10L3 3M14 20v-6h6M14 14l7 7"/>'),
  comment: ic('<path d="M4 5h16v11H9l-5 4z"/>'),
  isolate: ic('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
  select: ic('<rect x="5" y="5" width="14" height="14" rx="2" stroke-dasharray="3 2.5"/>'),
  zoom: ic('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  copy: ic('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>'),
  transparent: ic('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>'),
  check: ic('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  edit: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>'),
  warn: ic('<path d="M12 4L2.5 20h19z"/><path d="M12 10v4.5M12 17.5h.01"/>'),
  info: ic('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.5h.01"/>'),
  error: ic('<circle cx="12" cy="12" r="8.5"/><path d="M9 9l6 6M15 9l-6 6"/>'),
  home: ic('<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/>'),
  play: ic('<path d="M8 5v14l11-7z"/>'),
  pause: ic('<path d="M8 5v14M16 5v14"/>'),
  arrowLeft: ic('<path d="M20 12H4M10 6l-6 6 6 6"/>'),
  arrowRight: ic('<path d="M4 12h16M14 6l6 6-6 6"/>'),
  arrowUp: ic('<path d="M12 20V4M6 10l6-6 6 6"/>'),
  chevronUp: ic('<path d="M6 15l6-6 6 6"/>'),
  chevronDown: ic('<path d="M6 9l6 6 6-6"/>'),
  flip: ic('<path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>'),
  section: ic('<path d="M3 14h18M6 14V6h12v8M6 18h12"/>'),
  cloud: ic('<path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6.2 11.6 3.3 3.3 0 0 0 7 18z"/>'),
  vertices: ic('<path d="M5 18l5-10 9 4"/><circle cx="5" cy="18" r="2"/><circle cx="10" cy="8" r="2"/><circle cx="19" cy="12" r="2"/>'),
  drawing: ic('<path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>'),
  pointCloud: ic('<path d="M6 7h.01M12 5h.01M18 8h.01M8 12h.01M14 11h.01M5 17h.01M11 17h.01M17 15h.01M19 19h.01" stroke-width="3"/>'),
  project: ic('<path d="M3 6.5V19h18V8.5h-9l-2-2z"/>'),
};
// a menu check box: the icon plus data-on, which the menu's aria-checked reads (a11y.js)
export const setCheck = (el, on) => { el.innerHTML = on ? ICONS.boxOn : ICONS.boxOff; el.dataset.on = on ? '1' : ''; };
