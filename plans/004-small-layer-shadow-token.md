# 004 — One token for small layer shadows

**Blocking status:** `TOUCHES-DS` (`src/style.css` §1: new `--shadow-sm`). Not `REQUIRES-APPROVAL`.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-5 and DEC-4 (hard, judgement). Detector unslop 1.0.3: E-8 ×6 in `src/style.css`.

## Problem

All of the elements below are real layers over the 3D view or the sheet, so a shadow is right (DEC-4). But each one hand-writes its own shadow outside the `--shadow` token:

- `src/style.css:514` `.float.dragging { box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22); }`
- `src/style.css:564` `.m-label` … `box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);`
- `src/style.css:632` `.sv-key` … `box-shadow: 0 1px 4px rgba(12, 42, 48, 0.15);`
- `src/style.css:897` `.le-pt` … `box-shadow: 0 1px 4px rgba(0,0,0,.35);`

## Target

§1 `:root`, after `--shadow`: `--shadow-sm: 0 1px 4px rgba(12, 42, 48, 0.25);`. In the dark block, after `--shadow`: `--shadow-sm: 0 1px 4px rgba(0, 0, 0, 0.5);`.

| Line | New value |
|---|---|
| 514 `.float.dragging` | `box-shadow: var(--shadow);` |
| 564 `.m-label` | `box-shadow: var(--shadow-sm);` |
| 632 `.sv-key` | `box-shadow: var(--shadow-sm);` |
| 897 `.le-pt` | `box-shadow: var(--shadow-sm);` |

## Steps

1. Add the two token lines.
2. Replace the four `box-shadow` values. Change nothing else on those lines.

## Scope bounds

Do not touch the following:
- `.snap-marker` (547), which is a ring, not a shadow;
- `.sv-sheet > svg` (953), the paper-on-desk shadow of the sheet view;
- `.notes-color.on` (577), an inset selection ring.

## Verification

- Visual: measure a distance and drag a floating panel, in light and dark. Labels and handles still lift off the model; the dragged panel shows the same shadow as the menus.
- DS use: run `grep -n 'box-shadow: 0' src/style.css`. Only lines 547, 577 and 953 remain.
