# 014 — New controls join the existing button and disclosure system

**Blocking status:** TOUCHES-DS (`src/style.css`: the shared `:active` rule for buttons and the shared disclosure marker rule). No owner decision needed.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-10 (hard), J-12 (hard) with US-004 (fix at the source), detector DS-2a. All judgement: no detector binding exists for this snapshot. Audited at `main` @ `9621a1a` (2026-12-17).

## Problem

Three controls added since the 12 December audit sit outside rules the design system already has.

1. **No press feedback (KR-10).** Plan 003 gave every button `scale(0.96)` on press, but only through the classes `.btn` and `.icon-btn`. Three new buttons use neither class and do not respond to a press:
   - `.crs-chip`, the coordinate-system button in the status bar (`index.html`, `<button class="crs-chip" id="crs-chip">`; style at `src/style.css:520-525`).
   - `.bcf-view`, the view thumbnails of a BCF issue (`src/issues.js:277`; style at `src/style.css:433`).
   - `.swap-btn`, the GlobalId *Copy → Copied* button in the properties panel (`src/main.js:1317`; style at `src/style.css:471-475`).

   Current rule, `src/style.css:150`:
   ```css
   .btn:active:not(:disabled), .icon-btn:active { transform: scale(0.96); }
   ```
2. **Disclosure marker outside the system (J-12, US-004).** The *Rules for new files* disclosure in the coordinate-system overview (`src/app/crs.js`, `h('details', { class: 'crs-rules' … })`; style `src/style.css` `.crs-rules summary { cursor: pointer; font-size: var(--fs-sm); }`) shows the browser's default triangle. Every other disclosure in the app uses the house marker, a `▸` that turns 90° (`src/style.css:346-348`, from plan 008). The default marker works, but it is drawn differently from its neighbours.
3. **Raw radius (DS-2a).** `src/style.css:433` `.bcf-view { … border-radius: 5px; … }`. `5px` is the value of `--r-sm` (`src/style.css:40`). The inner `.bcf-thumb` has radius 4px with a 1px border between them, so the nesting is already concentric (KR-1 holds).

## Target

1. `src/style.css:150` becomes:
   ```css
   .btn:active:not(:disabled), .icon-btn:active, .crs-chip:active, .bcf-view:active, .swap-btn:active { transform: scale(0.96); }
   ```
   and the three classes get the same transition `.btn` has (`transition: transform 0.1s ease-out;`). `.swap-btn` already has transitions on its inner spans only, so adding one to the button itself does not clash.
2. `.crs-rules > summary` joins the three selectors at `src/style.css:346-348`.
3. `.bcf-view` uses `border-radius: var(--r-sm);`.

## Repo conventions

- Press feedback: `src/style.css:146` `.btn { … transition: transform 0.1s ease-out; }` and line 150.
- Disclosure marker: `src/style.css:346-348`:
  ```css
  .changes summary::-webkit-details-marker, details.batch > summary::-webkit-details-marker { display: none; }
  .changes summary::before, details.batch > summary::before { content: '▸'; display: inline-block; margin-right: 6px; color: var(--muted); font-size: var(--fs-2xs); transition: transform 0.1s; }
  .changes[open] summary::before, details.batch[open] > summary::before { transform: rotate(90deg); }
  ```

## Steps

1. In `src/style.css`, replace line 150 with the rule in Target 1.
2. In the same file, add this line directly after line 150:
   ```css
   .crs-chip, .bcf-view, .swap-btn { transition: transform 0.1s ease-out; }
   ```
3. Replace lines 346-348 with:
   ```css
   .changes summary::-webkit-details-marker, details.batch > summary::-webkit-details-marker, .crs-rules > summary::-webkit-details-marker { display: none; }
   .changes summary::before, details.batch > summary::before, .crs-rules > summary::before { content: '▸'; display: inline-block; margin-right: 6px; color: var(--muted); font-size: var(--fs-2xs); transition: transform 0.1s; }
   .changes[open] summary::before, details.batch[open] > summary::before, .crs-rules[open] > summary::before { transform: rotate(90deg); }
   ```
4. Find the rule `.crs-rules summary { cursor: pointer; font-size: var(--fs-sm); }` (line 1097) and change it to:
   ```css
   .crs-rules summary { cursor: pointer; font-size: var(--fs-sm); list-style: none; }
   ```
5. In `.bcf-view { … }` (line 433), replace `border-radius: 5px;` with `border-radius: var(--r-sm);`.
6. Run `npm run lint` and `npm run build:app`.

Line numbers are from `9621a1a`; if they have moved, find the rules by their selectors.

## Scope bounds

- Do not change `.btn`, `.icon-btn` or the value `0.96`.
- Do not touch `details.sec` (its own marker at lines 478-480) or `.ann-format summary`.
- Do not change the status bar, the BCF thumbnail size or the swap animation.
- No i18n changes.

## Verification

- Load the railway sample (*Double-track railway with a bridge*). Press and hold the coordinate-system button at the bottom right of the status bar: it shrinks slightly and springs back on release. Same for *Copy* next to GlobalId in the properties panel (select an element first) and for a view thumbnail in an issue with views (Issues tab → open an issue → *Add current view*).
- Click the status bar button → *Rules for new files*: closed it shows `▸`, open it points down, the same marker as a *Changes* list. Enter and Space toggle it.
- Computed style of `.bcf-view`: `border-radius: 5px` (unchanged value).
- With `prefers-reduced-motion: reduce` emulated, nothing else changes (the press scale is not covered by the reduced-motion block today, same as `.btn`).
- Not covered: touch devices.
