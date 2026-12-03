# 003 — Buttons respond when pressed

**Blocking status:** `TOUCHES-DS` (button primitives `.btn` and `.icon-btn` in `src/style.css` §2; `.btn` in `public/about/about.css`). Not `REQUIRES-APPROVAL`.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-10 (hard, judgement), KR-16 (hard, judgement).

## Problem

No button has an `:active` state, so a press gives no feedback.

`src/style.css:116-122`
```css
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: var(--ctl); padding: 0 10px; white-space: nowrap;
  border: 1px solid var(--border); border-radius: 6px;
  background: var(--panel); color: var(--text);
}
```
`src/style.css:137` `.icon-btn { border: 0; background: none; color: var(--muted); padding: 0 4px; flex-shrink: 0; line-height: 1; min-width: 24px; min-height: 24px; }`

`public/about/about.css:40-41`
```css
.btn { display: inline-flex; align-items: center; gap: 8px; padding: 13px 22px; border-radius: 10px; font-weight: 600; text-decoration: none; border: 1.5px solid transparent; transition: transform .15s, background .15s, box-shadow .15s; }
.btn:hover { transform: translateY(-1px); }
```

## Target

Pressing a button scales it to exactly `0.96` with a 100ms transition. That is direct feedback, so it sits in the 100–160ms band.

## Steps

1. `src/style.css`: inside the `.btn { … }` block, add as the last line: `transition: transform 0.1s ease-out;`
2. Directly after the `.btn:disabled` rule (line 125), add:
   ```css
   .btn:active:not(:disabled), .icon-btn:active { transform: scale(0.96); }
   ```
3. Append to the `.icon-btn` rule (line 137): `transition: transform 0.1s ease-out;`
4. `public/about/about.css`: after line 41, add `.btn:active { transform: scale(0.96); }`. It comes later in the file than `:hover`, so it wins while pressed.
5. Add `@media (prefers-reduced-motion: reduce) { .btn, .icon-btn { transition: none; } }` at the end of §2 in `src/style.css`.

## Scope bounds

Do not touch `.menu-item`, `.ctx-item` or toolbar tool buttons that are not `.btn`/`.icon-btn`. Do not change colours or sizes.

## Verification

- Behaviour: in the browser, press and hold *Open file*, a `.btn.xs` in the selection bar and an `✕` icon button. The computed `transform` while held is `matrix(0.96, 0, 0, 0.96, 0, 0)`. Releasing returns it to `none`, with no layout shift for neighbours (transform does not reflow).
- Disabled buttons do not scale.
- About page: pressing the hero *Open Vispecta* button scales the button instead of lifting it.
