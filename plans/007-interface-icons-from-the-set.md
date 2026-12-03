# 007 — Interface icons from the SVG set, not emoji and text glyphs

**Blocking status:** `REQUIRES-APPROVAL` (which icon source; see Decision). `TOUCHES-DS` (new icon constants in `src/app/core.js`, next to `EYE`/`EYE_OFF`).

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`). Rules: ST-11 (hard, judgement), ST-1 (hard, judgement) and KR-11 (hard, judgement). These are manual findings; no detector rule covers them.

## Decision (owner, before Step 1)

The app already has its own icon set: inline 24×24 SVGs with stroke from the base rule `svg { … stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }` (`src/style.css:78`), about 63 of them in `index.html`, plus `EYE` and `EYE_OFF` in `src/app/core.js:42-43`. Beside them, controls use emoji and Unicode glyphs whose weight and drawing differ from the set and per platform font.

- **Route A (recommended): extend the own set.** Draw the missing icons on the same 24 grid with the paths given below. There is no new dependency, which fits CONTRIBUTING's "add dependencies only when they clearly pay off".
- **Route B: vendor a published set.** Lucide (ISC licence) matches the existing drawing (24 grid, round caps, stroke). Copy only the needed SVG strings into `core.js` with a licence comment. You get consistent shapes without drawing, but it adds licence attribution for each copied icon.

Both routes use the same steps. Only the path strings differ.

## Problem (what renders today)

Emoji used as controls or status (ST-11):
- `src/secview.js:52` `this.sheetBtn = btn('📄', t('sv.sheet'), () => {`
- `src/issues.js:200` `h('span', { text: \`💬 ${tp.comments.length}\` }),`
- `src/issues.js:234` `c.viewpoint ? h('button', { class: 'link small', text: \` 👁 ${t('bcf.showView')}\`, …`

Text glyphs used as icons, mixed with the SVG set on the same screens (ST-1/KR-11):
- The section window toolbar, `src/secview.js:37,47-60`: `⧉ ⤢ ⟳ ✂ ⌖ ↺ 📄 ▦ ✕` via `const btn = (text, title, fn, cls = '') => h('button', { class: \`btn xs ${cls}\`, text, title, onclick: fn });`
- The context menu, `src/contextmenu.js:172` `const ICON = { hide: '◌', isolate: '◎', show: '●', select: '▣', zoom: '⌕', copy: '⧉', transparent: '◐', clear: '✕' };`, and the check glyphs `☑`/`☐` at 161 and 178.
- Close buttons with `✕`. The list comes from `grep -rn "'✕'\|>✕<\|textContent = '✕'" src index.html` (21 places), including `addCloseX` at `src/app/core.js:18`.
- Menu checkmarks `☑`/`☐` in `.mi-check`: `src/main.js:436,437,748,929,1776,1783` and `index.html` (`id="ortho-check"` etc.).

## Target

A small icon map in `src/app/core.js`, exported next to `EYE`:

```js
const ic = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  close: ic('<path d="M6 6l12 12M18 6L6 18"/>'),
  check: ic('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  boxOn: ic('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l3 3 5-6"/>'),
  boxOff: ic('<rect x="4" y="4" width="16" height="16" rx="3"/>'),
  fit: ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  refresh: ic('<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/>'),
  reset: ic('<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5"/>'),
  cut: ic('<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L20 17M8 15.5L20 7"/>'),
  points: ic('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>'),
  sheet: ic('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  keyPlan: ic('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>'),
  popOut: ic('<path d="M14 4h6v6M20 4l-8 8M18 14v6H4V6h6"/>'),
  comment: ic('<path d="M4 5h16v11H9l-5 4z"/>'),
  isolate: ic('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
  select: ic('<rect x="5" y="5" width="14" height="14" rx="2" stroke-dasharray="3 2.5"/>'),
  zoom: ic('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  copy: ic('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>'),
  transparent: ic('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>'),
};
```
`hide` uses the existing `EYE_OFF`, `show` uses `EYE`, and `clear` uses `ICONS.close`. Under Route B, replace the path strings with the Lucide equivalents (`x`, `check`, `square-check`, `square`, `maximize`, `refresh-cw`, `rotate-ccw`, `scissors`, `crosshair`, `file`, `grid-2x2`, `external-link`, `message-square`, `target`, `square-dashed`, `search`, `copy`, `contrast`).

## Repo conventions

`h()` in `core.js` creates elements. SVG strings are inserted with `innerHTML`. For an example, see how `EYE` is used in `src/main.js` (imported at line 52). Buttons with an icon only keep `title`, and `src/a11y.js:109` adds `aria-label` from the title for symbol-only buttons.

## Steps

1. Add `ic` and `ICONS` to `src/app/core.js` directly below `EYE_OFF` (line 43).
2. **Section window** (`src/secview.js:36`): change the helper to `const btn = (icon, title, fn, cls = '') => { const b = h('button', { class: \`btn xs ${cls}\`, title, 'aria-label': title, onclick: fn }); b.innerHTML = icon; return b; };`. Replace the glyph arguments in lines 37 and 47–60:
   - `⧉` → `ICONS.popOut`
   - `⤢` → `ICONS.fit`
   - `⟳` → `ICONS.refresh`
   - `✂` → `ICONS.cut`
   - `⌖` → `ICONS.points`
   - `↺` → `ICONS.reset`
   - `📄` → `ICONS.sheet`
   - `▦` → `ICONS.keyPlan`
   - `✕` → `ICONS.close`

   Import `ICONS` from `./app/core.js`. Search `secview.js` for any code that later sets `textContent` on these buttons (e.g. `popBtn` when docking). Replace it with `innerHTML = ICONS.…`.
3. **BCF** (`src/issues.js:200`): replace the span with `h('span', { class: 'bcf-count', title: t('bcf.comments') }, …)`. Its content is an `<svg>` from `ICONS.comment`, followed by the number. Build it as `const s = h('span', { class: 'bcf-count' }); s.innerHTML = \`${ICONS.comment}<span>${tp.comments.length}</span>\`;`. If `bcf.comments` is missing from `src/i18n.js`, add `'bcf.comments': 'Comments'` (EN) beside the other `bcf.` keys. Line 234: replace the text `` ` 👁 ${t('bcf.showView')}` `` with an element whose innerHTML is `` `${EYE} ${t('bcf.showView')}` ``. Add `.bcf-count, .bcf-comment .link { display: inline-flex; align-items: center; gap: 4px; }` and `.bcf-count svg, .bcf-comment .link svg { width: 12px; height: 12px; }` to `src/style.css` near line 386.
4. **Context menu** (`src/contextmenu.js:172`): change `ICON` to `{ hide: EYE_OFF, isolate: ICONS.isolate, show: EYE, select: ICONS.select, zoom: ICONS.zoom, copy: ICONS.copy, transparent: ICONS.transparent, clear: ICONS.close }`. Where line 178 sets `text:` on `.ctx-icon`, set the icon via `innerHTML` instead. Use `ICONS.boxOn`/`ICONS.boxOff` for check items. On line 161, replace `textContent = shown > 0 ? '☑' : '☐'` with `innerHTML = shown > 0 ? ICONS.boxOn : ICONS.boxOff`. Set `.ctx-icon { display: inline-flex; justify-content: center; }`, and set `.ctx-icon svg` to `width: 14px; height: 14px;`.
5. **Close buttons**: for each hit of the grep in Problem, replace the `✕` text with the `ICONS.close` SVG. In `index.html`, paste the `close` SVG markup. In JS, set `innerHTML`. Keep every existing `title`/`data-i18n-title`.
6. **Menu checkmarks**: in `src/main.js` lines 436, 437, 748, 929, 1776 and 1783, replace `.textContent = X ? '☑' : '☐'` with `.innerHTML = X ? ICONS.boxOn : ICONS.boxOff`. Do the same for the initial `☐` in `index.html` `.mi-check` spans (paste the `boxOff` SVG).
7. **Keep a11y working**: `src/a11y.js:21` detects checked state with `/[☑✓✔]/.test(check.textContent)`. Change the menu code in step 6 to also set `el.dataset.on = X ? '1' : ''` on the `.mi-check` span, and change a11y.js to `String(check.dataset.on === '1')`. Do the same in step 4 for context-menu check items.
8. Run `npm run lint && npm run test`.

## Scope bounds

Leave these as they are:
- glyphs inside running text or i18n prose (e.g. `'props.editHint': '✎ Edit properties…'`, `'clr.regionHint'` mentioning ⚙). Those are a copy question; list them in the PR;
- `▸` disclosure markers (plan 008);
- `'＋ '` in `details.batch` (plan 008);
- the `✓ ${t('line.editDone')}` primary button label in `src/lineedit.js:47`. Replacing it is allowed but optional; if changed, use `ICONS.check`.

Do not add a dependency under Route A.

## Verification

- Inventory: `grep -rnP '[\x{1F300}-\x{1FAFF}]' src index.html` returns nothing. Run `grep -rn "'✕'\|>✕<\|'☑'\|'☐'" src index.html`; every remaining hit is listed in the PR as a deliberate exception.
- Behaviour: in the section window, every toolbar button still works: fit, refresh, cut 3D, points, reset points, sheet, key plan, pop out and dock, close. In the context menu, hide/isolate/show/select/zoom/copy/transparent/clear all work, and the check items toggle. In the View menu, ortho, X-ray, alignments, track parameters and spaces toggle, and a screen reader announces `aria-checked` correctly (check `aria-checked` on the element in DevTools after each toggle).
- Visual: on one screen, the section window toolbar icons share one stroke weight with the main toolbar. Check at 1× and 2× DPR in light and dark.
