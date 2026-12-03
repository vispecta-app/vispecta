# 001 — One set of status colours, and the `--ok` that passes contrast

**Blocking status:** `TOUCHES-DS` (`src/style.css`, token block §1). Not `REQUIRES-APPROVAL`.

Provenance: canon `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`). Rules: DEC-6 (hard, judgement), US-004 (hard, judgement). The detector (unslop 1.0.3) reported these lines as DS-2a; the contrast figures below were measured by hand.

## Problem

The token block defines `--ok: #188a5c` (light). The comment on `--accent` shows that the palette was tuned for WCAG AA in #62. Further down the file, a second `:root` overrides the token for the whole app:

`src/style.css:686`
```css
:root { --ok: #2fb344; --bad: #e03131; }
:root[data-cvd] { --ok: #0072B2; --bad: #D55E00; }
```

In the light theme, every `var(--ok)` resolves to `#2fb344`, which gives **2.74:1 on white**. That fails WCAG for text. It is used as text colour in `details.sec.qto > summary` (437), `.ids-reqs li.ok` (692), `.py-status.ok` (774) and `.py-console .ok` (787). White text on `.ids-icon.ok` (677) gives 2.74:1. Even the original token `#188a5c` reaches only 4.35:1 on white. `--bad` is defined only here, next to `--danger`, which is a separate red.

Other status colours are hardcoded near the same rules:

- `src/style.css:672-673`: `.ids-model.ok { background: #e3f6ec; color: #136c43; }`, `.ids-model.bad { background: #fdecec; color: #a61e1e; }`
- `src/style.css:688`: `.ids-icon.na { background: #adb5bd; }` (white text on it: 2.07:1)
- `src/style.css:1020`: `.clr-ok { color: var(--ok, #2e7d32); font-weight: 600; }`
- `src/style.css:1025`: `.sight-bad { color: #c0392b; font-weight: 600; }`
- `src/style.css:1037`: `.qc-head.error .qc-icon { color: #c0392b; } .qc-head.warning .qc-icon { color: #d68910; } .qc-head.info .qc-icon { color: #2980b9; } .qc-head.ok .qc-icon { color: #27ae60; }` (`#d68910` gives 2.82:1 on white)

## Target

The token block is the only place where status colours are defined:

| Token | Light | Dark | CVD (`:root[data-cvd]`) |
|---|---|---|---|
| `--ok` | `#167a50` (5.34:1 on white, 4.83:1 on `--bg`) | `#4fd1a1` (unchanged) | `#0072B2` (unchanged) |
| `--bad` | `var(--danger)` (`#d2413a`, 4.61:1) | follows `--danger` (`#ef6a63`) | `#D55E00` (unchanged) |
| `--warn` | `#a8600a` (unchanged, 4.84:1) | unchanged | — |

## Repo conventions

Tokens live in `:root` and `:root[data-theme="dark"]` at the top of `src/style.css` (lines 7–60). Instances use `var(--token)`. For an example, see `.toast.ok { border-left-color: var(--ok); }` (704).

## Steps

1. In `src/style.css` line 23, change `--ok: #188a5c;` to `--ok: #167a50;`.
2. Directly below line 22 (`--danger: #d2413a;`), add `--bad: var(--danger);`.
3. Replace line 686 `:root { --ok: #2fb344; --bad: #e03131; }` with nothing (delete the line). Keep line 687 (`:root[data-cvd] …`) but move it into §1 tokens, directly after the closing `}` of `:root[data-theme="dark"]` (line 60).
4. Line 672 → `.ids-model.ok { background: color-mix(in srgb, var(--ok) 12%, var(--panel)); color: var(--ok); }`
5. Line 673 → `.ids-model.bad { background: color-mix(in srgb, var(--bad) 12%, var(--panel)); color: var(--bad); }`
6. Delete lines 674–675 (the dark overrides of `.ids-model`). The tokens now carry the theme.
7. Line 688 → `.ids-icon.na { background: var(--muted); }`
8. Line 1020 → `.clr-ok { color: var(--ok); font-weight: 600; }`
9. Line 1025 → `.sight-bad { color: var(--bad); font-weight: 600; }`
10. Line 1037 → `.qc-head.error .qc-icon { color: var(--bad); } .qc-head.warning .qc-icon { color: var(--warn); } .qc-head.info .qc-icon { color: var(--accent); } .qc-head.ok .qc-icon { color: var(--ok); }`

## Scope bounds

Do NOT touch the following:
- the measurement category colours `--m-color` (549–555);
- the colour schemes `.cs-*` (239–243);
- cut and fill `.vol-tile.cut/.fill` (973–974);
- `.track-params` rows (1028–1029);
- `.bcf-status` (plan 006).

These are categorical data colours, not status. Do not change the dark `--ok` value or the CVD values.

## Verification

- Requirement: status text and white-on-status icons reach ≥ 4.5:1 in the light theme. Measure the computed colour of `.py-status.ok` and `.ids-icon.ok` in the browser (light theme). Expected: `rgb(22, 122, 80)`.
- DS use: run `grep -n -- '--ok:\|--bad:' src/style.css`. Expect only definitions inside §1.
- Regression: run an IDS check with one passing and one failing spec in the light theme, the dark theme and with *colour-blind mode* on. The pass/fail colours must stay distinguishable in all three. Check the quick quality check (#138) list icons, the sight check, and the Python console OK line.
- Not covered: the CVD `--bad: #D55E00` with white text gives about 3.4:1 and stays unchanged here.
