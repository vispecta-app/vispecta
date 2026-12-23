# IDS 1.0 schema for the smoke test

- `ids.xsd`: buildingSMART IDS 1.0 schema (github.com/buildingSMART/IDS, `Schema/ids.xsd`). The imports
  point at the local copies below instead of w3.org, and the XMLSchema-instance import is removed
  (libxml2 has it built in).
- `XMLSchema.xsd`, `datatypes.xsd`, `xml.xsd`: W3C schemas, as bundled with the Python `xmlschema` package.

Used by `tests/smoke.mjs` with `xmllint-wasm`, so no network access is needed.
