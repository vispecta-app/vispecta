# 002 — Font sizes from the type scale

**Blocking status:** `TOUCHES-DS` (`src/style.css` §1: new `--fs-2xs`, `--fs-lg`, `--fs-xl`, `--fs-2xl`). Not `REQUIRES-APPROVAL`.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), US-004 (hard, judgement). Detector unslop 1.0.3: J-10 at `src/style.css:133` ("17 distinct literal font-size values").

## Problem

The scale `--fs: 13px`, `--fs-sm: 12px` and `--fs-xs: 11px` exists. Next to it, 17 literal sizes are picked per block: 12.5px ×8, 11.5px ×6, 10px ×7, 12px ×7, 15px ×4, 16px ×3, 13px ×6, 11px ×4, 9px, 13.5px, 14px, 17px, 19px, 20px and 24px. Examples:

- `src/style.css:133` `.btn.xs { height: 22px; padding: 0 6px; font-size: 11.5px; border-radius: var(--r-sm); }`
- `src/style.css:255` `padding: 5px 8px; border-radius: var(--r-sm); font-size: 12.5px; text-align: left;`
- `src/style.css:722` `dialog h2 { … font-size: 19px … }`

## Target

Add these to `:root` §1, directly after `--fs-xs: 11px;`:
```css
  --fs-2xs: 10px; /* carets, markers, tiny badges */
  --fs-lg: 15px;
  --fs-xl: 18px;
  --fs-2xl: 24px;
```

Then map every literal `font-size` / `font` px size in `src/style.css`:

| Literal | Becomes |
|---|---|
| 9px, 10px | `var(--fs-2xs)` |
| 11px | `var(--fs-xs)` |
| 11.5px, 12px | `var(--fs-sm)` |
| 12.5px, 13px, 13.5px | `var(--fs)` |
| 14px, 15px, 16px | `var(--fs-lg)` |
| 17px, 19px, 20px | `var(--fs-xl)` |
| 24px | `var(--fs-2xl)` |

## Repo conventions

Existing use is `font-size: var(--fs-sm);` (e.g. line 130 `.btn.sm`). In the `font:` shorthand, replace only the size and keep the rest, e.g. `font: 600 11px/1 var(--font)` → `font: 600 var(--fs-xs)/1 var(--font)`.

## Steps

1. Add the four tokens (Target).
2. List the targets: `grep -nE 'font(-size)?:[^;]*\b(9|10|11|11\.5|12|12\.5|13|13\.5|14|15|16|17|19|20|24)px' src/style.css`.
3. Replace each size with its token from the table. Change nothing else on the line.
4. Run `npm run lint && npm run build:app`.

## Scope bounds

Leave the following untouched:
- the token definitions themselves;
- `.py-editor .cm-editor` (779), which you may map like any other line, but must not change in line-height;
- `public/about/about.css` and `public/404.html` (the marketing page has its own fluid `clamp()` scale);
- all other properties on the edited lines.

## Verification

- DS use: rerun the grep from step 2. Expect only the token lines.
- Visual regression: before and after screenshots, at 1440×900 in light and dark, of the toolbar, an open menu, the context menu, the properties panel, the section window, the QTO table, the settings dialog and the welcome screen. Every size moves by ≤ 2px. Check that `.vol-tile b` (17 → 18px) still fits without being clipped in the earthworks tiles.
- Not covered: the 3D overlay labels `.m-label` set their own `system-ui` family. Only their size is mapped here.
