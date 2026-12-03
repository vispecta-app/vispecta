# 008 — Disclosures show a marker that turns

**Blocking status:** none.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), J-12 (hard, judgement).

## Problem

Two `<details>` remove the default marker without a working replacement:

- `src/style.css:317` `.changes summary { cursor: pointer; list-style: none; }`. There is no indicator at all, so the row reads as a caption.
- `src/style.css:458-459`
  ```css
  details.batch > summary { cursor: pointer; font-weight: 600; list-style: none; }
  details.batch > summary::before { content: '＋ '; color: var(--accent); }
  ```
  The `＋` does not change when the panel opens.

## Target

Use the pattern this file already uses for `details.sec` (lines 430–431): a `▸` that rotates 90° when open.

## Steps

1. After line 317, add:
   ```css
   .changes summary::-webkit-details-marker, details.batch > summary::-webkit-details-marker { display: none; }
   .changes summary::before, details.batch > summary::before { content: '▸'; display: inline-block; margin-right: 6px; color: var(--muted); font-size: var(--fs-2xs, 10px); transition: transform 0.1s; }
   .changes[open] summary::before, details.batch[open] > summary::before { transform: rotate(90deg); }
   ```
2. Delete line 459 (`details.batch > summary::before { content: '＋ '; … }`).

## Scope bounds

Do not touch `details.sec`, `.ann-format summary` (906, which keeps the native marker), or the about page FAQ (`+` that rotates 45°, which is already correct).

## Verification

- Open and close a *Changes* list (it appears on a model with edits) and the batch-edit panel. The marker points right when closed and down when open. Keyboard Enter/Space toggles them.
