# 015 — Toolbar overflows at 1280 px (settings, screenshot and help are off screen)

**Blocking status:** `REQUIRES-APPROVAL` (which way to shrink the bar; see Decision). Not `TOUCHES-DS`.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), US-003 and ST-3 (hard, judgement); no detector binding. Rendered pass, headless Chromium, light theme, `dist/` from `efff501`.

Evidence: `header.toolbar` `scrollWidth` vs `clientWidth` on the start screen: **English 1406 > 1280**, da 1392, de 1468, sv 1397, nb 1387, nl 1479, fr 1373, es 1392. At 1440 px German (1468) and Dutch (1479) still overflow. At 1280 the buttons `settings-btn`, `screenshot` and `?` start beyond the right edge. A new visitor on a 1280-wide laptop sees the theme toggle half cut and no settings or help.

## Problem

`src/style.css`
```css
.toolbar { … overflow-x: auto; scrollbar-width: none; }
.toolbar > * { flex-shrink: 0; }
@media (max-width: 1250px) { .brand { font-size: 0; … } .toolbar { --tb-gap: 2px; } }
@media (max-width: 900px) { .toolbar > button > span, .menu-btn > span:not(.menu-badge) { display: none; } … }
```
The only compaction below 1250 px is hiding the brand name; button labels are dropped only below 900 px. Between 900 and ~1500 px the bar scrolls sideways. The edge fade (#162) hints at it, but the fade is a 36px wash over the theme button, and the user would have to know to scroll the bar with a mouse wheel or trackpad.

## Decision (owner)

- **Route A, icon-only earlier.** Raise the label-hiding breakpoint from 900 to about 1500 px (measure: the widest language, nl at 1479). Labels remain as `title`/`aria-label`. Cost: loses the text labels ("Annotate", "Measure") that make the first screen readable in the LinkedIn demo for the common laptop widths.
- **Route B, keep labels, move the rarely used right-hand buttons (settings, screenshot, help, theme, language) into one "More" menu below ~1500 px.** Cost: a new menu and keyboard handling; the language select moves behind a click.
- **Recommendation:** Route A for Tuesday (CSS only, ~10 lines, reversible). Route B is the better long-term design but is not a pre-Tuesday job.

## Steps (Route A; Route B needs its own plan)

1. In `src/style.css` section 10, change `@media (max-width: 900px)` rule lines 814-815 into a separate `@media (max-width: 1500px)` block holding only the two label-hiding rules; leave the drawer rules in the 900 block.
2. Confirm every icon button still has `title` or `aria-label`: `grep -n "data-i18n-title" index.html` for each `.toolbar > button`. Add `data-i18n-aria-label` where missing, reusing existing keys (new keys would need all eight languages, see `CLAUDE.md`).
3. Re-measure; the bar must fit with no scroll for nl at 1280.

## Scope bounds

Do not touch the edge fade (#162), the menus' positioning, or the 900 px drawer layout. No new translation keys.

## Verification

- Playwright: for en, de, nl at 1280 and 1440, `header.toolbar.scrollWidth <= clientWidth`; the last button's right edge ≤ `innerWidth`.
- Screenshot of the bar at 1280 in light and dark; check that menu buttons ("View ▾") still read as menus without the label (icon plus caret).
- Hover titles present for every icon-only button.
- Not covered: touch devices and the below-900 layout (unchanged).
