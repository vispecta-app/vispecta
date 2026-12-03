# 009 — Monospace and tabular figures outside code

**Blocking status:** `REQUIRES-APPROVAL` (canon versus domain practice; see Decision). `TOUCHES-DS` if Route B is chosen (it documents an exception in `src/style.css` §1).

Provenance: canon `public-2026.11.06-1` (`2ff9cedd…8ab78f`), KR-19 (hard, judgement), TY-1 (hard, judgement).

## Decision (owner, before Step 1)

The canon allows monospace only for code, CLI and diffs, and no tabular figures in regular text. Vispecta uses both for stations, levels and quantities, where engineers compare numbers down a column (`0+123.456`). That is a real use, not decoration, but the canon makes no exception for it.

- **Route A: follow the canon fully.** Remove `--mono` and `tabular-nums` everywhere except code (`kbd`, `.py-console`, `.py-editor`, `.clr-custom textarea`). Columns of numbers become proportional and stay right-aligned.
- **Route B (recommended): one documented exception.** Keep `tabular-nums` (Inter's own figures, not monospace) only in right-aligned numeric table columns and station inputs, record it in the token header as a rule, and remove monospace from labels, badges, IDs and names. Numbers in columns stay aligned. The canon finding stays open as an owner-accepted deviation.

## Problem

`src/style.css` uses `font-family: var(--mono)` outside code at:
- 232 `.sto-elev`
- 426 `.prop-head .guid` (IDs)
- 833 (selector list: `.m-label, .m-value, .m-lines td:last-child, .station-input, .pl-pos .val input, .sv-station, .sv-foot, #drive-station, .qto-table .num`)
- 843 `.mg-count` (badge)
- 1027 `.track-params .trk-label` (labels)

It uses `font-variant-numeric: tabular-nums` at 534, 598, 602, 607, 622, 643, 761, 894, 958, 972, 976, 1015 and 1036.

## Steps — Route A

1. Delete `font-family: var(--mono)` / `var(--mono, monospace)` from lines 232, 426, 833, 843 and 1027. For line 833, delete the whole rule if it only sets the font family; otherwise delete only the declaration. For `font:` shorthands (1027), replace `var(--mono, monospace)` with `var(--font)`.
2. Delete every `font-variant-numeric: tabular-nums;` declaration in the 13 lines listed. If a rule becomes empty, delete it.

## Steps — Route B

1. Add this comment under the `--mono` token (line 40): `/* --mono only for code (kbd, Python console/editor, custom profile text). Tabular figures only in right-aligned numeric columns and station fields: .qto-table .num, .m-lines td:last-child, .cor-table, .clr-table, station inputs. */`
2. Delete `font-family: var(--mono)` from lines 232, 426, 843 and 1027 (as Route A step 1). On line 833, replace the font family with `font-variant-numeric: tabular-nums;` for that selector list, so numbers stay aligned in the proportional font.
3. Delete `tabular-nums` from labels and inline text: 643 (`.sv-foot`), 894 (`.line-len`), 958 (`.aln-row .line-len`), 972 (`.vol-tile b`) and 1036 (`.qc-head .qc-count`). Keep it on 534, 598, 602, 607, 622, 761, 976 and 1015.

## Scope bounds

Do not touch `kbd` (84), `.py-console` (784), `.py-editor` or `.clr-custom textarea` (1010). These are code and keep monospace.

## Verification

- Open the QTO table, a measurement list, the section window footer, the drive panel and track parameters in light and dark. Under Route B, numbers in table columns still line up by digit. Under Route A, check that right alignment still keeps the decimals readable and record the result.
- `grep -n 'var(--mono' src/style.css` lists only the code selectors.
