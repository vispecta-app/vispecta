# 010 — About page: feature cards that lift but do nothing

**Blocking status:** none.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-21 (hard, judgement), DEC-4 (hard, judgement). Detector unslop 1.0.3: E-8 at `public/about/about.css:134`.

## Problem

The eight cards in `.grid` (`public/about/index.html`, Measure … Nine languages) are plain `<div>`s with no link or handler, yet they lift and cast a shadow on hover:

`public/about/about.css:133-134`
```css
.card { background: var(--paper); border: 1px solid var(--line); border-radius: 14px; padding: 20px; display: grid; gap: 6px; transition: transform .15s, box-shadow .15s; }
.card:hover { transform: translateY(-2px); box-shadow: 0 12px 30px -18px rgba(7, 26, 30, 0.4); }
```

## Target

The cards are static. They have no hover lift, no hover shadow and no transition.

## Steps

1. Line 133: delete `transition: transform .15s, box-shadow .15s;`.
2. Delete line 134 (`.card:hover { … }`).

## Scope bounds

Keep the card frame. Whether the eight items need frames at all (DEC-3) is noted in the summary, not in this plan. Do not touch `.btn:hover` or `.frame`.

## Verification

- On the about page, hovering a card changes nothing, and the cursor stays default. `grep -n 'card:hover' public/about/about.css` returns nothing.
