# 006 — Readable BCF status chips

**Blocking status:** none.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), DEC-6 (hard, judgement). Detector unslop 1.0.3: DS-2a at `src/style.css:387-390`.

## Problem

White 11px semibold text sits on fills that fail 4.5:1.

`src/style.css:386-390`
```css
.bcf-status { padding: 0 6px; border-radius: 8px; font-weight: 600; color: #fff; }
.bcf-status.open { background: #e8590c; }
.bcf-status.progress { background: #1c7ed6; }
.bcf-status.resolved { background: #2f9e44; }
.bcf-status.closed { background: #868e96; }
```

Measured with white text: open 3.58, progress 4.20, resolved 3.45, closed 3.32.

## Target

The fills keep their hue and are darkened to ≥ 4.5:1 with white. The values are fixed rather than tokens, because the chip reads the same in both themes:

| Class | New fill | White on it |
|---|---|---|
| `.open` | `#c2410c` | 5.18:1 |
| `.progress` | `#1971c2` | 5.02:1 |
| `.resolved` | `#167a50` | 5.34:1 |
| `.closed` | `#4d6b6e` | 5.76:1 |

## Steps

1. Replace the four `background` values on lines 387–390 with the values in the table.

## Scope bounds

Only lines 387–390. Do not change the chip's shape, padding or text.

## Verification

- Load a BCF file with topics in all four states (or create topics and set their status). Measure the computed contrast of each chip in light and dark. All are ≥ 4.5:1.
- The four states remain distinguishable from each other in *colour-blind mode*. Note in the PR whether `.open` and `.resolved` separate enough there; this plan does not add CVD variants.
