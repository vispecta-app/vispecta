# unslop fix plans

Audit date: 2026-11-28 · canon `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`, remote `https://oleg.design/unslop/mcp`, topics copy + interface + process, 62,724 bytes) · detector unslop 1.0.3 · audited at commit `24c81ae`.

No canon rule had a detector binding for this snapshot. Every canon finding below is therefore **judgement**, and detector hits served only as leads. A clean machine result would not have counted as owner acceptance either.

Run a plan with `unslop execute plans/NNN-….md`. Each plan runs in its own worktree and ends with a diff for review. Close a decision first for plans marked `REQUIRES-APPROVAL`.

## Execution order

Design-system plans come first, because instances pull from them.

| # | Plan | Rule(s) | Severity | Flags | Status |
|---|---|---|---|---|---|
| 001 | [Status colour tokens; `--ok` passes contrast](001-status-colour-tokens.md) | DEC-6, US-004 | high | TOUCHES-DS | merged (#142) |
| 002 | [Font sizes from the type scale](002-type-scale.md) | US-004 (J-10) | medium | TOUCHES-DS | merged (#171) |
| 003 | [Press feedback on buttons](003-press-feedback.md) | KR-10, KR-16 | medium | TOUCHES-DS | merged (#169) |
| 004 | [One token for small layer shadows](004-small-layer-shadow-token.md) | KR-5, DEC-4 (E-8) | low | TOUCHES-DS | merged (#171) |
| 005 | [Remove the pre-#62 accent `#0E8C84`](005-stale-accent.md) | US-010, DEC-6 | high | — | merged (#169) |
| 006 | [Readable BCF status chips](006-bcf-status-contrast.md) | DEC-6 | high | — | merged (#169) |
| 007 | [Interface icons from the SVG set](007-interface-icons-from-the-set.md) | ST-11, ST-1, KR-11 | high | **REQUIRES-APPROVAL**, TOUCHES-DS | merged (#173 (route A)) |
| 008 | [Disclosure markers that turn](008-disclosure-indicators.md) | J-12 | medium | — | merged (#169) |
| 009 | [Monospace and tabular figures outside code](009-monospace-and-tabular-figures.md) | KR-19, TY-1 | medium | **REQUIRES-APPROVAL**, TOUCHES-DS (route B) | merged (#173 (route B)) |
| 010 | [About: cards that lift but do nothing](010-about-card-hover.md) | KR-21, DEC-4 | medium | — | merged (#171) |
| 011 | [About/404: turquoise glow](011-about-coloured-glow.md) | DEC-9, DEC-4 | medium | **REQUIRES-APPROVAL**, TOUCHES-DS (route B) | merged (#173 (route A)) |
| 012 | [About/404: font smoothing](012-about-font-smoothing.md) | KR-8 (soft) | low | — | merged (#171) |
| 013 | [About: a label above every heading](013-about-eyebrows-and-tags.md) | DEC-7, ST-5, DEC-6 | medium | **REQUIRES-APPROVAL** | merged (#173 (route A)) |
| 014 | [New controls join the button and disclosure system](014-new-controls-join-the-system.md) | KR-10, J-12, US-004 | low | TOUCHES-DS | merged (#282) |
| 015 | [Name every select in the coordinate-system overview](015-name-the-coordinate-system-selects.md) | DEC-1, a11y | medium | — | merged (#273) |
| 016 | [Words or set icons instead of glyphs in two new controls](016-glyph-labels-in-new-controls.md) | ST-1 (decision 007) | low | — | merged (#283) |

Plan 006 uses `#167a50`, the same value plan 001 gives `--ok`. Plan 013 relies on the contrast measured after plan 005.

## Executed

| # | Commit | Date |
|---|---|---|
| 001 | `8f4d2e4` | 2026-11-28 |

## Checked and found clean, or discarded on verification

- **Copy (DEC-5, LK-01, XP-22/23, XP-33, XP-34, US-009, KR-20):** the about page claims are specific and backed by the product: formats, IFC versions, the quote signed by the author, and credits for the sample models. There are no invented metrics, urgency or stage badges.
- **ST-13:** the mark in `favicon.svg` / about header is the product's own drawn mark, not a letter in a tile.
- **DEC-8:** the about page `.grid` has no icon tiles. **DEC-3** (eight framed cards for non-objects) is a judgement call and is left to the owner; plan 010 only removes the false hover.
- **KR-15:** the about scroll reveal is an intended entrance and respects `prefers-reduced-motion`.
- **Detector DS-2a on `src/style.css:9-59` and `about.css:11-20`:** these are the token definitions themselves. False positive.
- **Detector B-1 in `drawing.js`, `secview.js`, `annotations.js`, `report.js`, `views.js`, `sight.js`:** these are export, canvas and standalone-HTML colours (black on white drawings, DXF/SVG sheets) that cannot read CSS tokens. Discarded, except the stale accent in `report.js` (plan 005).
- **Detector DS-2a on categorical colours** (measurement kinds, colour schemes, cut/fill, track rows, CodeMirror theme): these are data palettes, not status or brand. Discarded.
- **Detector J-5 (text < 14px) and J-3a (padding < 8px), 70 hits:** `--fs: 13px` and `--ctl: 28px` (24px in dense areas) are the deliberate scale of a dense desktop engineering tool. This is a documented system, not a finding.
- **Detector J-4 (line-height 1):** only on icon buttons, not body text. Discarded.
- **Detector G-5 (about, 0.6–0.9s):** entrance and crossfade of the hero, not UI feedback. Discarded.
- **Detector G-6 (`.bar > div` width 0.2s):** a progress bar. Low value; discarded.

## Not covered by this run

- Rendered-state checks. No browser pass was run in this audit, so contrast was computed from the source values, not from computed styles. Each plan's Verification section lists the rendered checks.
- `public/about/about.css` type scale (J-10, 13 literal sizes). The marketing page uses a fluid scale; not planned.
- Hindi, German and Danish copy was not reviewed for sentence case (ST-5).

## Second run (2026-12-12)

Same canon (`public-2026.11.06-1`, checksum `2ff9cedd…8ab78f`), detector unslop 1.0.3, at commit `260aee2`. Topics read over MCP directly (the routed helper's dependencies are not installed); still no detector bindings, so every finding is judgement.

Fixed directly (clear defects against decisions already taken):
- **US-010 / ST-1 (decision 007, route A):** the remaining text glyphs used as icons (rename, zoom, warning, QC status, clash actions, plane actions, view cube, drive controls, storey steps, menu ticks, legend eyes, project bar, sample buttons) now come from `src/icons.js`.
- **TY-1 (decision 009, route B):** tabular figures removed from `.m-value`, `.sv-foot` and `.clash-val`; the live 3D measure labels keep them and are named in the rule.
- **DEC-6:** clash element names in the dark theme (2.3:1 and 2.5:1) and the coordinate warning colour (raw orange instead of `--warn`).

Left as deliberate exceptions: `‹ › − +` in the section window and plane steps, `⠿` drag grip, `▸ ▾` disclosure carets, `▲ ▼` sort markers, `✓ ✗` inside running text and the filled IDS badges.

## Third run (2026-12-17)

Same canon (`public-2026.11.06-1`, checksum `2ff9cedd…8ab78f`), read over MCP directly (topics interface, copy, process); detector unslop 1.0.3, at commit `9621a1a`. Still no detector bindings, so every finding is judgement. Scope: UI added since `260aee2` (coordinate-system overview, country filter and status-bar button, cross-section sets, station stepping by set, orthophoto cards, toasts and micro-interactions, BCF views, context-menu opacity). Rendered check in Chromium (light and dark) of the status bar, the overview dialog and the sets dialog on the railway sample.

Plans 014–016 above. Run 014 first (design-system source).

Checked and found clean, or discarded on verification:
- **Detector, 20 hits on changed lines:** 13 DS-2a hits are comments that contain issue numbers (`#219`) or the token definitions themselves; `#f2837d`/`#7fb6ee` are the dark-theme clash data colours kept as data in run 2. G-1 (`ease-in` on the toast fade-out) and G-6 (height fold) are the deliberate exit that keeps the stack from jumping (ST-4). G-10 (`scale(0.97)` on menus and dialogs) is an entrance from the motion tokens. J-3a (table header padding 4px) is the dense system.
- **Motion (KR-13, KR-15, KR-16, NR-02, ST-4):** menus use transitions, not keyframes; two durations (`--dur-fast` 150 ms, `--dur-out` 90 ms); everything has a reduced-motion fallback; the theme icon cross-fade is between different shapes; *Copy → Copied* keeps one width.
- **Copy (ST-5, XP-33, LK-01, KR-20):** all new English keys are in sentence case, no placeholders or service text. EPSG codes in the measure panel (*E · EPSG:25832*) are the domain term for the audience, not a machine format.
- **DEC-2/DEC-3:** row lines in the overview table are a dense data table with controls; the fieldsets in the sets dialog follow the `dialog fieldset` style.
- **TY-1:** `#sset-text` (a list of stations) uses tabular figures. It is a station field, which decision 009 allows; the rule comment at `src/style.css:56` could name it.
- **KR-1:** `.bcf-view` (5px, 1px border) around `.bcf-thumb` (4px) is concentric.

Not covered: the station tracker (not in `main` at this commit); touch devices; Hindi, German and Danish sentence case; the planes-panel row with a set was checked in code only.

## Fourth run (2026-12-23)

Same canon (`public-2026.11.06-1`, checksum `2ff9cedd…8ab78f`), detector unslop 1.0.3, at commit `5664ee4`. Covers the UI added since the third run (`9621a1a`): dashboard, 4D schedule, geotechnical strata, review flags, IDS editor and results table, entity inspector, command palette, shortcuts list, data export, contact sheet, profile bands and the black theme. Topics read over MCP directly; no detector bindings, so every finding is judgement. Rendered in Chromium on the railway sample.

Fixed directly (no owner decision needed):
- **J-12 / US-004:** the profile *Bands* disclosure showed no marker at all (`display: flex` on the summary); the IDS editor specs, clash exceptions, annotation format and the inspector used the browser triangle. All now share the house `▸` marker (one `:is(…)` selector next to the existing rule) and a smoke check covers it.
- **DEC-1 (side stripe):** review flag rows marked their colour with a 4px left border; they now use the house `.swatch-dot`.
- **DEC-3 / J-10 / TY-1:** the dashboard figures were framed stat cards that do nothing on click, at a raw 20px with tabular figures. Now unframed figures at `--fs-xl`, plain numerals.
- **US-004:** the dashboard repeated the colour-blind palette in four rules that `:root[data-cvd]` already sets through `--ok`/`--bad`; removed. The 4D bars had the 3D colours as raw hex; they now read `ACTIVE`/`REMOVING` from `schedule.js`, like the legend.
- **ST-1:** the dashboard filter chip drew `✕` as text; now `ICONS.close`. The IDS results table sorted with `▴ ▾`; now the house `▲ ▼`.
- **US-004 (radii) / KR-1:** off-scale radii (6px, 7px, 4px) on the contact sheet, data-export list, palette rows and inspector step now use `--r`/`--r-sm`; the thumbnail inside the contact-sheet card is concentric (8 − 6 = 2px).
- **TY-1:** tabular figures removed from the contact-sheet captions. The token comment now names every place that keeps them (dashboard number column, borehole depths, station coordinates, the playing 4D date) and the key buttons in the shortcuts list that use `--mono` like `kbd`.

Checked and found clean, or discarded on verification: copy (sentence case, no placeholders, proper names like COPC/EPSG/IFCZIP), `.mg-ghost` and `.sv-more` shadows (real layers), the section-box handle colour (matches the 3D box), profile band and plan-sheet colours (paper/export colours), the black theme tokens (definitions), laser glyphs `↕ ↔ ⊥` and `✓ ✗` in running text, `⋯` in the section window (same exception as its `‹ › − +`), J-3a padding hits (dense system).
