# 015 — Name every select in the coordinate-system overview

**Blocking status:** none. Adds one i18n key (text given below for every required language).

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), DEC-1 (hard: structure before decoration, a control whose role does not read) and US-003; accessibility (WCAG 4.1.2 Name, Role, Value; 1.3.1). Judgement, confirmed in a rendered check: audited at `main` @ `9621a1a` (2026-12-17).

## Problem

In the overview dialog (`src/app/crs.js`, `fillOverview()`), 11 of the selects have no accessible name. Rendered check on the railway sample (10 sources): every *Coordinate system* select in the table rows and the bulk select `#crs-ov-bulk` have no `<label>`, no `aria-label` and no `aria-labelledby`. A screen reader announces only "combo box, ETRS89 / UTM zone 32N".

The bulk select also has no visible label. It sits alone at the bottom right next to *Apply to the selected (0)* and shows *Not known – not converted*, which reads like a status rather than the system the ticked rows will get.

Current code, `src/app/crs.js`:

```js
// line 216
const bulk = crsSelect(null, { none: t('crs.unknown'), onChange: (v) => { bulkCode = v; } });
bulk.id = 'crs-ov-bulk';
…
// inside rows = all.map((s) => …), the third cell
h('td', {}, crsSelect(s.info.crs, { none: t('crs.unknown'), detected: normalizeCrs(s.obj.crsDetected ?? s.obj.fileCrs), onChange: (v) => setSourcesCrs([s], v) })),
…
// line 283
h('div', { class: 'dialog-btns' }, bulk, apply),
```

The height select in the same row already does it right (`heightSelect()`): `'aria-label': \`${t('crs.colHeight')} – ${s.name}\``.

## Target

- Row select: `aria-label` = `"<Coordinate system> – <source name>"`, the same pattern as the height select.
- Bulk select: a visible label in front of it, *Set the ticked to*, connected with `for`/`id`.

New key `crs.bulkLabel`:

| lang | text |
|---|---|
| en (`src/i18n.js`) | `Set the ticked to` |
| da | `Sæt de afkrydsede til` |
| de | `Die markierten setzen auf` |
| sv | `Sätt de markerade till` |
| nb | `Sett de avkryssede til` |
| nl | `Zet de aangevinkte op` |
| fr | `Régler les cochés sur` |
| es | `Asignar a los marcados` |

`hi` is optional; leave it out.

## Repo conventions

- Labelled row controls: `heightSelect()` in `src/app/crs.js`.
- Visible label for a select in this dialog: `h('label', { for: 'crs-ov-export', text: t('crs.export'), title: t('crs.exportTitle') })` in the same function.
- i18n: put the key next to `'crs.applySel'` in `src/i18n.js` and in each `src/i18n/{da,de,sv,nb,nl,fr,es}.js`, same quoting style as the neighbouring lines.

## Steps

1. In `src/app/crs.js`, in the row cell, store the select and name it:
   ```js
   h('td', {}, (() => { const sel = crsSelect(s.info.crs, { none: t('crs.unknown'), detected: normalizeCrs(s.obj.crsDetected ?? s.obj.fileCrs), onChange: (v) => setSourcesCrs([s], v) }); sel.setAttribute('aria-label', `${t('crs.colSystem')} – ${s.name}`); return sel; })()),
   ```
   (or an equivalent two-line form before `return h('tr', …)`; keep behaviour identical).
2. Replace `h('div', { class: 'dialog-btns' }, bulk, apply),` with:
   ```js
   h('div', { class: 'dialog-btns' }, h('label', { for: 'crs-ov-bulk', text: t('crs.bulkLabel') }), bulk, apply),
   ```
3. Add `'crs.bulkLabel'` with the texts above to `src/i18n.js` and the seven language files.
4. In `tests/smoke.mjs`, in the block that opens `#crs-dialog` (around line 2145), add a check that every `select` in the dialog has an accessible name:
   ```js
   out.unnamedSelects = [...d.querySelectorAll('select')].filter((e) => !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')).length;
   ```
   and assert it is `0` the way the surrounding checks assert.
5. Run `npm test`.

## Scope bounds

- Do not change `crsSelect()` itself (it is used in the models panel and the rules list, which label their selects their own way).
- Do not change the bulk behaviour, the apply button or the table layout.
- No new CSS unless the label wraps badly; `.dialog-btns` is already a flex row.

## Verification

- Load the railway sample, click the coordinate-system button in the status bar. In the accessibility tree every select has a name: rows read "Coordinate system – 02-Track.ifc", the bulk select reads "Set the ticked to".
- The bottom row reads *Set the ticked to [system] [Apply to the selected (n)]* in light and dark themes, and in Danish.
- The smoke test passes, including the new check and the existing bulk-apply check that uses `#crs-ov-bulk`.
