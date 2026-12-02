# Vispecta – notes for Claude

Browser IFC viewer for infrastructure (railway first). Vite + three.js + web-ifc, no framework.
The owner is a Danish railway engineer: answer in **Danish, short and direct**.

## Rules
- PR titles and descriptions are in **English** (chat stays Danish).
- Keep existing behaviour and API. A change of behaviour is flagged clearly in the PR ("Changed behaviour").
- Security-relevant changes are marked **SECURITY** in the PR.
- CHANGELOG is written per release, not in PRs.
- Commit and push only to the branch you were given; a PR only when asked.

## Commands
- `npm run lint` – ESLint
- `npm run build:app` – Vite build (without the Python runtime)
- `npm test` – lint + build + Playwright smoke test `tests/smoke.mjs` (~4 min, ~80 checks)
- New features get a check in `tests/smoke.mjs` (most run on the railway sample, `page2`).

## Code map
- `src/main.js` – start-up, toolbar actions (`actions` object), projects, undo.
- `src/app/*.js` – UI per feature (dialogs, panels, model browser `browser.js`).
- `src/*.js` – logic without UI where possible (testable in Node): `clearance.js`, `sight.js`,
  `trackreport.js`, `qc.js`, `split.js`, `merge.js`, `bcf.js`, `alignment.js` …
- Workers: `ifc-worker.js`, `cad-worker.js` (DWG/DXF via LibreDWG wasm), point clouds, terrain.
- Coordinates: IFC (Z up) ↔ viewer (Y up) via `viewer.toIfc` / `viewer.fromIfc`; map coordinates via
  `viewer.mapToIfcMatrix()` / `viewer.ifcToMapOf(model)`.

## Texts (i18n)
- English inline in `src/i18n.js`; `src/i18n/{da,de,sv,nb,nl,fr,es,hi}.js` loaded on demand.
- Every new key in **en, da, de, sv, nb, nl, fr, es** (hi optional) with the same `{placeholders}` –
  the smoke test checks it. Use `data-i18n`, `data-i18n-title`, `data-i18n-aria-label` in HTML.

## Danish rules in the app
- Structure gauges after BN1-166-1 are only offered with "National rules: Denmark" (or all).
