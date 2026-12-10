# 014 — Left panel tabs: the last tab is cut off in five languages

**Blocking status:** none.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), ST-3 / US-003 (hard, judgement); no detector binding. Found in a rendered pass (headless Chromium, light theme, `dist/` built from `efff501`), not by the detector. Evidence: `.tabs` has `scrollWidth > clientWidth` on the start screen at 1280, 1440 and 1920 px in da (341>339), de (356), nl (408), fr (373) and es (368). English, sv, nb and hi fit.

## Problem

`src/style.css` (`.tabs`, `.tab`):
```css
.tabs { display: flex; border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; }
.tab { flex: 1 0 auto; min-width: 0; padding: 9px 5px; … white-space: nowrap; }
.tabs .panel-collapse { order: 9; position: sticky; right: 0; background: var(--panel); flex: none; }
```
The strip scrolls sideways with the scrollbar hidden and no fade. The sticky collapse button covers the last tab, so in German "Ansichten" reads "Ansichte‹" on the first screen a new user sees. Nothing says the strip scrolls. The panel is fixed at ~340 px, so a wider window does not help.

## Target

Reuse the pattern this file already has for the toolbar (`header.toolbar::before/::after` with `.more-left` / `.more-right`, `src/style.css` ~996-1006, plus the scroll listener in `src/main.js` that toggles those classes; find it with `grep -n "more-right" src/main.js src/app/*.js`):

1. Tighten first: `.tab { padding: 9px 4px; }` (from 5px). Measure again. Dutch (408 vs 339) will still not fit.
2. Add the same edge fade to `.tabs`, toggled by the same scroll-position helper. Name the classes `.tabs.more-right` / `.tabs.more-left`; use `--panel` as the gradient start so both themes work.
3. On tab activation call `tab.scrollIntoView({ inline: 'nearest', block: 'nearest' })` so keyboard focus never leaves the active tab hidden under the collapse button. `scrollIntoView` here moves a clipped strip, not the page; confirm `scrollLeft` changed (KR-18).

Do not shorten translations, do not add ellipsis (a cut label is worse than a scrolling one), do not widen the panel.

## Repo conventions

The toolbar fade, #162, is the example. Reuse its helper rather than writing a second scroll observer.

## Steps

1. Read the helper that sets `more-left` / `more-right` on `header.toolbar`; generalise it to take an element, or call it a second time for `.tabs`.
2. Add the `.tabs::before/::after` rules next to the toolbar ones. Fade width 24px, `position: sticky`, `pointer-events: none`, no layout space (copy the negative-margin trick).
3. Set `.tab { padding: 9px 4px; }`.
4. In the tab click/keyboard handler, scroll the active tab into view as above.
5. No new i18n keys.

## Scope bounds

Do not touch `.tab-body`, the collapse button, tab order, or the toolbar rules. No change to the `data-i18n` keys. Do not edit `src/i18n/*.js`.

## Verification

- Playwright at 1440×900, light theme, `onlineifc.lang` = da, de, nl, fr, es: the fade shows on the right; after scrolling to the end the fade is gone and "Ansichten" / "Weergaven" / "Vues" / "Vistas" is fully readable, not under the collapse button.
- Same for dark theme (the fade must match `--panel`).
- English: no fade, nothing moved (regression).
- Keyboard: Tab to the last tab, Enter; the label is visible.
- Add one check to `tests/smoke.mjs`: for each language the last `.tab` rect `right` ≤ the collapse button `left` after scrolling to the end.
- Not covered: touch/drawer layout below 900 px.
