# 011 — About and 404 pages: turquoise glow outside the design system

**Blocking status:** `REQUIRES-APPROVAL` (remove, or make it brand; see Decision). `TOUCHES-DS` under Route B (it adds a token to `public/about/about.css`).

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), DEC-9 (hard, judgement), DEC-4 (hard, judgement). Detector unslop 1.0.3: E-8 at the lines below.

## Decision (owner, before Step 1)

Coloured blurred shadows on a dark background count as slop unless the design system fixes them as brand identity. The app's tokens (`src/style.css` §1) define no glow, but the turquoise is the brand.

- **Route A (recommended): remove the glows.** The buttons and chip rely on their fill. The hero keeps its 40px grid and orange trace line, which are specific to the product (the drafting grid and the alignment).
- **Route B: make the glow brand.** Define `--glow: 0 8px 24px -10px rgba(44, 200, 188, 0.8);` in `about.css :root` with a comment that it is brand, and use only that token. Remove the variants that do not match it.

## Problem

- `public/about/about.css:42` `.btn.primary { background: var(--accent-2); color: #062226; box-shadow: 0 8px 24px -10px rgba(44, 200, 188, 0.8); }`
- `public/about/about.css:102` `.st-chip { … box-shadow: 0 6px 18px -6px rgba(44, 200, 188, 0.9); }`
- `public/404.html:46` `.btn.primary { … box-shadow: 0 10px 30px -10px rgba(44, 200, 188, 0.6) }`
- The radial glows in the backgrounds: `about.css:61` `radial-gradient(900px 500px at 85% 10%, rgba(44, 200, 188, 0.18), transparent 60%),` (hero) and `about.css:139` `.privacy { … background: radial-gradient(700px 400px at 10% 0%, rgba(44, 200, 188, 0.16), transparent 60%), var(--ink); }`

## Steps — Route A

1. `about.css:42`: delete the `box-shadow: …;` declaration.
2. `about.css:102`: delete the `box-shadow: …;` declaration from `.st-chip`.
3. `404.html:46`: delete the `box-shadow` declaration on `.btn.primary`.
4. `about.css:61`: delete the line `radial-gradient(900px 500px at 85% 10%, rgba(44, 200, 188, 0.18), transparent 60%),`. Keep the two grid `linear-gradient` lines and `var(--ink)`.
5. `about.css:139`: change the background to `var(--ink)`.
6. In `about.css:40`, remove `box-shadow .15s` from the `.btn` transition list.

## Steps — Route B

1. Add `--glow: 0 8px 24px -10px rgba(44, 200, 188, 0.8); /* brand: the turquoise light of the hero */` to the first `:root` in `about.css` (line 11–13 block).
2. Lines 42 and 102: set `box-shadow: var(--glow);`.
3. `404.html:46`: set `box-shadow: 0 8px 24px -10px rgba(44, 200, 188, 0.8)` with a comment that the value is `--glow` from about.css, since 404.html is standalone.
4. Keep the radial backgrounds and add a comment `/* brand glow */` above each.

## Scope bounds

Do not touch the hero grid lines, the orange `.hero::after` trace, `.hero-shot`/`.sec-card` shadows (real layers over the hero), or `.live-chip` pulse.

## Verification

- Screenshot the about hero, the privacy band and the 404 page, before and after, at 1440 and 390 wide, in light and dark (`prefers-color-scheme`). Under Route A, primary buttons still read as primary by fill and contrast (`#062226` on `#2CC8BC`).
- `grep -n 'rgba(44, 200, 188' public/about/about.css public/404.html` lists only what the chosen route keeps.
