# unslop fix plans

Audit date: 2026-11-28 · canon `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`, remote `https://oleg.design/unslop/mcp`, topics copy + interface + process, 62,724 bytes) · detector unslop 1.0.3 · audited at commit `24c81ae`.

No canon rule had a detector binding for this snapshot. Every canon finding below is therefore **judgement**, and detector hits served only as leads. A clean machine result would not have counted as owner acceptance either.

Run a plan with `unslop execute plans/NNN-….md`. Each plan runs in its own worktree and ends with a diff for review. Close a decision first for plans marked `REQUIRES-APPROVAL`.

## Execution order

Design-system plans come first, because instances pull from them.

| # | Plan | Rule(s) | Severity | Flags | Status |
|---|---|---|---|---|---|
| 001 | [Status colour tokens; `--ok` passes contrast](001-status-colour-tokens.md) | DEC-6, US-004 | high | TOUCHES-DS | merged (#142) |
| 002 | [Font sizes from the type scale](002-type-scale.md) | US-004 (J-10) | medium | TOUCHES-DS | done (in main, checked 2026-12-12) |
| 003 | [Press feedback on buttons](003-press-feedback.md) | KR-10, KR-16 | medium | TOUCHES-DS | done (in main, checked 2026-12-12) |
| 004 | [One token for small layer shadows](004-small-layer-shadow-token.md) | KR-5, DEC-4 (E-8) | low | TOUCHES-DS | done (in main, checked 2026-12-12) |
| 005 | [Remove the pre-#62 accent `#0E8C84`](005-stale-accent.md) | US-010, DEC-6 | high | — | done (in main, checked 2026-12-12) |
| 006 | [Readable BCF status chips](006-bcf-status-contrast.md) | DEC-6 | high | — | done (in main, checked 2026-12-12) |
| 007 | [Interface icons from the SVG set](007-interface-icons-from-the-set.md) | ST-11, ST-1, KR-11 | high | **REQUIRES-APPROVAL**, TOUCHES-DS | waiting on decision |
| 008 | [Disclosure markers that turn](008-disclosure-indicators.md) | J-12 | medium | — | done (in main, checked 2026-12-12) |
| 009 | [Monospace and tabular figures outside code](009-monospace-and-tabular-figures.md) | KR-19, TY-1 | medium | **REQUIRES-APPROVAL**, TOUCHES-DS (route B) | waiting on decision |
| 010 | [About: cards that lift but do nothing](010-about-card-hover.md) | KR-21, DEC-4 | medium | — | done (in main, checked 2026-12-12) |
| 011 | [About/404: turquoise glow](011-about-coloured-glow.md) | DEC-9, DEC-4 | medium | **REQUIRES-APPROVAL**, TOUCHES-DS (route B) | waiting on decision |
| 012 | [About/404: font smoothing](012-about-font-smoothing.md) | KR-8 (soft) | low | — | done (in main, checked 2026-12-12) |
| 013 | [About: a label above every heading](013-about-eyebrows-and-tags.md) | DEC-7, ST-5, DEC-6 | medium | **REQUIRES-APPROVAL** | waiting on decision |

Plan 006 uses `#167a50`, the same value plan 001 gives `--ok`. Plan 013 relies on the contrast measured after plan 005.

## Executed

| # | Commit | Date |
|---|---|---|
| 001 | `8f4d2e4` | 2026-11-28 |

## Run of 2026-12-12

Same canon `public-2026.11.06-1`, read over MCP (the routed helper could not reach the endpoint from this environment, so the topic checksums were not verified by the helper) · detector unslop 1.0.3 · audited at commit `260aee2`. Scope: what changed since `24c81ae` (52 commits: clash detection, model groups, CRS bar, track parameters, LandXML import), plus a reconcile of the plans above.

Reconcile: plans 002–006, 008, 010 and 012 are in `main`. Plans 007, 009, 011 and 013 still wait on a decision; new instances of the same kind are listed under them, not as new plans.

Fixed directly (no fork, no design-system change):
- **DEC-6** `.clash-a` / `.clash-b` (clash names A × B): `#b8312f` and `#1f5f99` gave 2.5:1 and 2.2:1 on the dark panel. Dark-theme values `#ff8a80` / `#7cb7f2` (6.5:1, 7.0:1); light values unchanged (6.0:1, 6.7:1 on white).
- **US-004** `.coord-warn` used a raw `#b25e00` next to the `--warn` token (3.2:1 on the dark panel). Now `var(--warn)`.
- **KR-5 / DEC-4** `.mg-ghost` (dragged model group) hand-wrote its layer shadow. Now `var(--shadow)`.

Same kind as an open decision:
- Plan 007: the clash list's cloud button uses the `☁` glyph (`src/app/clash.js:188`).
- Plan 009: `.clash-val` uses `tabular-nums`.

Not covered: rendered checks in a browser (contrast computed from source values); copy of the new dialogs in languages other than English.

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
