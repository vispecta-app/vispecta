# 012 — About and 404 pages: font smoothing only where it helps

**Blocking status:** none. Soft rule; low priority.

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-8 (soft, judgement).

## Problem

Grayscale antialiasing is forced on all text, for every typeface and size:

- `public/about/about.css:26` `body { margin: 0; font: 17px/1.6 var(--font); color: var(--text); background: var(--bg); -webkit-font-smoothing: antialiased; }`
- `public/404.html:29` `margin: 0; font: 17px/1.6 var(--font); color: var(--text); -webkit-font-smoothing: antialiased;`

On macOS, antialiasing makes light text on the dark hero and privacy band look less heavy, which is wanted there. On dark body text on light, it thins Inter at 14–17px.

## Target

Antialiasing is set only on light-on-dark surfaces.

## Steps

1. `about.css:26`: delete `-webkit-font-smoothing: antialiased;`.
2. After line 26, add `.top, .hero, .privacy, .contribute, .foot { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }`. First check that `.foot` is dark (`grep -n '^\.foot' about.css`). If it is not, drop it from the list.
3. `404.html:29`: delete the declaration. If the 404 page body is dark (check its `background`), put it back on `body` with `-moz-osx-font-smoothing: grayscale;` and a comment `/* light text on dark */`.

## Scope bounds

Only these declarations.

## Verification

- In Safari or Chrome on macOS, compare a feature paragraph (dark on light) before and after: it should render slightly heavier. The hero lead text should look unchanged.
