# 013 — About page: a label above every heading

**Blocking status:** `REQUIRES-APPROVAL` (keep as a system or remove; see Decision).

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), DEC-7 (hard, judgement), ST-5 (soft, judgement), DEC-6 (hard, judgement).

## Decision (owner, before Step 1)

Ten headings on the page carry a small uppercase label above them:
- the hero H1 (`.eyebrow` "IFC viewer for infrastructure");
- the privacy H2 (`.eyebrow.light` "Privacy by design");
- all eight feature H3s (`.tag`, e.g. "Alignments & stationing" above "Cut at any station").

DEC-7 treats a label above every heading as the generated-page template unless it is a deliberate brand system. Here the tag does carry information: it names the feature, while the H3 states the benefit.

- **Route A (recommended): keep the feature tags as a system, and drop the eyebrows.** Remove the eyebrow above the H1 (the `<title>` and lead already say "IFC viewer") and above the privacy H2. Keep `.tag` as the one documented label style, set in sentence case without tracking, with contrast fixed.
- **Route B: keep everything as a system.** Document `.eyebrow` and `.tag` as brand label styles in `about.css` and fix only the `.tag` contrast.

## Problem

- `public/about/index.html`: `<p class="eyebrow" data-t="hero.eyebrow">IFC viewer for infrastructure</p>` above `<h1>`, `<p class="eyebrow light" data-t="priv.eyebrow">Privacy by design</p>` above the privacy `<h2>`, and eight `<span class="tag" data-t="fN.tag">…</span>` above the feature `<h3>`s.
- `public/about/about.css:67` `.eyebrow { font: 600 13px var(--font); letter-spacing: .14em; text-transform: uppercase; color: var(--accent-2); margin: 0 0 16px; }`
- `public/about/about.css:126` `.tag { display: inline-block; font: 600 12px var(--font); letter-spacing: .1em; text-transform: uppercase; color: var(--accent); background: var(--accent-soft); padding: 5px 10px; border-radius: 6px; }`. Its text measures 3.56:1 today and 4.49:1 after plan 005, which is still under 4.5:1.

## Steps — Route A

1. In `public/about/index.html`, delete the `<p class="eyebrow" …>` line in the hero and the `<p class="eyebrow light" …>` line in the privacy section.
2. In `public/about/about.js`, find the translation keys `hero.eyebrow` and `priv.eyebrow` and delete them from every language. They become unused; `grep -n "eyebrow" public/about/about.js` should return nothing.
3. Delete the `.eyebrow` rule (`about.css:67`) and any `.eyebrow.light` rule (`grep -n eyebrow public/about/about.css`).
4. Change `.tag` (`about.css:126`) to: `display: inline-block; font: 600 14px var(--font); color: var(--ink); background: var(--accent-soft); padding: 4px 10px; border-radius: 6px;`. This removes `letter-spacing` and `text-transform`. `--ink` on `--accent-soft` gives ≥ 12:1. In the dark theme, check that `--ink` is not also the background: if the dark `:root` sets `--accent-soft` dark, use `color: var(--text)` instead.
5. Add a comment above `.tag`: `/* the one label style: names the feature above its benefit heading */`.

## Steps — Route B

1. Add a comment above `.eyebrow`: `/* brand label styles: .eyebrow above the hero and privacy headings, .tag above each feature */`.
2. Do step 4 of Route A, but keep `text-transform: uppercase; letter-spacing: .1em;` and only change `color` to `var(--ink)` (or `var(--text)` in dark, as above).

## Scope bounds

Do not change heading texts, the feature order or the `.ticks` lists. Do not touch translations other than the two eyebrow keys.

## Verification

- About page in EN and DA (language picker), light and dark, at 1440 and 390: the hero starts with the H1 (Route A), and the tags read as labels, not as headings.
- The computed contrast of `.tag` text on its background is ≥ 4.5:1 in both themes.
