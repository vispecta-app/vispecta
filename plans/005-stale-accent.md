# 005 — Remove the pre-#62 accent `#0E8C84`

**Blocking status:** none. It consumes the existing `--accent` token, or its value where CSS variables cannot reach.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), US-010 (hard, judgement), DEC-6 (hard, judgement). Detector unslop 1.0.3: DS-2a/B-1 at the lines below.

## Problem

In #62 the accent changed from `#0E8C84` to `#0A7A73` so that white on accent passes AA (`src/style.css:17` comment). The old value still ships in five places:

- `src/style.css:947` `:root { … --vc-hover: #0E8C84; … }`. The viewcube uses it as a fill with `color: #fff` (938, 943), which gives **4.12:1**.
- `src/viewer.js:958` and `:960` `h.material.color.setHex(hi ? 0x0e8c84 : 0x3aa0ff);` (the highlighted section plane in 3D)
- `src/report.js:117` `h2{…border-top:2px solid #0e8c84;…}` (the standalone HTML report; it cannot read CSS variables)
- `public/about/about.css:12` `--accent: #0E8C84;`. `.tag` text on `--accent-soft` gives **3.56:1**.
- `public/about/about.css:106` `.sec-st { font: 700 13px var(--display); color: #0E8C84; }`

## Target

The accent is `#0A7A73` everywhere in the light theme.

## Steps

1. `src/style.css:947`: replace `--vc-hover: #0E8C84;` with `--vc-hover: var(--accent);`.
2. `src/viewer.js:958` and `:960`: replace `0x0e8c84` with `0x0a7a73` (two occurrences).
3. `src/report.js:117`: replace `#0e8c84` with `#0a7a73`.
4. `public/about/about.css:12`: replace `--accent: #0E8C84;` with `--accent: #0A7A73;`.
5. `public/about/about.css:106`: replace `color: #0E8C84;` with `color: var(--accent);`.
6. Confirm the old value is gone: `grep -rni '0e8c84' src public/about public/404.html index.html`. Expect no output.

## Scope bounds

Leave these untouched:
- the dark viewcube `--vc-hover: #12a89e` (948);
- the about page's `--accent-2: #2CC8BC` (the bright turquoise used on dark);
- the 3D colour `0x3aa0ff` for planes that are not highlighted.

## Verification

- Light theme: hover a viewcube face. The computed background is `rgb(10, 122, 115)`; white on it gives 5.19:1.
- With *Show section planes* on, select a plane in the planes list. Its highlight is the darker teal.
- Export a model check report (`report.js`). The h2 rules use the new teal.
- About page: `.tag` text on its tint measures 4.49:1. That is still a hair under 4.5:1 for 12px text; plan 013 decides the tag's fate. Record the measured value in the PR.
