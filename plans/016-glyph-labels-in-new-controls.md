# 016 — Words or set icons instead of glyphs in two new controls

**Blocking status:** none.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), ST-1 (hard) and decision 007 route A (interface icons come from `src/icons.js`). Judgement; audited at `main` @ `9621a1a` (2026-12-17).

## Problem

1. **`…` as an icon.** The station-section row in the section-planes panel ends with a button whose only content is the glyph `…`. `src/app/sections.js:417`:
   ```js
   h('button', { class: 'btn xs', text: '…', title: t('sset.edit'), onclick: () => openSetsDialog(al) })));
   ```
   It opens the cross-section sets dialog. A glyph stands in for an icon, which decision 007 retired everywhere else; the neighbouring row buttons (flip, cut, section view) use `ICONS.*`.
2. **`—` as an option label.** *Also show in* in the coordinate-system overview offers two selects whose empty option is the text `—` (`'crs.displayNone': "—"` in `src/i18n.js:1011` and in all seven language files). A screen reader reads it as "em dash" or nothing, and on screen the two empty selects look like missing data rather than a choice (rendered check: two wide selects showing only `—`).

## Target

1. The button shows `ICONS.edit` (the pencil already used for *Rename*) with `aria-label` and `title` `t('sset.edit')`.
2. `crs.displayNone` becomes a word:

| lang | text |
|---|---|
| en | `None` |
| da | `Ingen` |
| de | `Keines` |
| sv | `Inget` |
| nb | `Ingen` |
| nl | `Geen` |
| fr | `Aucun` |
| es | `Ninguno` |

(`hi` has no such key; leave it.)

## Repo conventions

- Icon buttons in the same row: `act(ICONS.flip, t('planes.flip'), …)` in `src/app/sections.js`; icon button with a name: `h('button', { class: 'icon-btn', html: ICONS.close, title: …, 'aria-label': … })` in `src/app/crs.js`.
- `ICONS` is already imported in `src/app/sections.js` (`import { $, ICONS, h, markInvalid, toast, viewer } from './core.js';`).

## Steps

1. In `src/app/sections.js:417`, replace the button with:
   ```js
   h('button', { class: 'btn xs', html: ICONS.edit, title: t('sset.edit'), 'aria-label': t('sset.edit'), onclick: () => openSetsDialog(al) })));
   ```
2. In `src/i18n.js` and `src/i18n/{da,de,sv,nb,nl,fr,es}.js`, change the value of `'crs.displayNone'` to the text in the table.
3. Run `npm test`.

## Scope bounds

- Do not change `'—'` used as an empty value in tables (`src/app/checks.js:233`) or in exports.
- Do not change the cross-section sets dialog or the *Sets …* button in the section-series dialog.

## Verification

- Load the railway sample, add a station section, create a set (menu → *Cross-section sets* → *Round stations* → *Add*). The station row shows *Step [Interval ▾]* and a pencil button; the pencil has the same size and stroke as the flip and cut buttons in the row above, and opens the dialog.
- Coordinate-system overview: *Also show in* shows *None* in both selects, in English and Danish.
- Smoke test passes (it compares placeholders across languages; this key has none).
