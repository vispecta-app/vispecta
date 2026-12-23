# DXF layer mapping

A layer mapping puts the DXF export on your office's layers. Load it in the drawing dialog
(format DXF → **DXF layers → Layer mapping …**). It is saved with drawing presets and applies to
every DXF export: sections, section series, the longitudinal profile and plan sheets.
Without a mapping, the export writes one layer per IFC class, as before.

```json
{
  "name": "Office standard",
  "linetypes": { "OWN_DASH": [4, -2] },
  "rules": [
    { "key": "Class", "value": "IfcRail", "cut": { "layer": "S-RAIL", "color": 1 } },
    { "key": "Pset_MaterialCommon.Material", "value": "Concrete*",
      "cut": { "layer": "K-CONCRETE", "color": "#808080", "linetype": "CONTINUOUS" },
      "fill": { "layer": "K-CONCRETE-HATCH", "color": 8 } },
    { "key": "Layer", "value": "C-TRACK*", "cut": { "layer": "S-TRACK", "color": 3, "linetype": "DASHED" } }
  ],
  "annotations": {
    "DIMENSIONS": { "layer": "A-DIM", "color": 5 },
    "*": { "layer": "A-TEXT", "color": 7 }
  }
}
```

- **rules**: the first rule that matches an element wins. `key` is `Class` (the IFC class), a
  property as `Pset.Property`, or an attribute (`Name`, `Tag`, `ObjectType`, `Material`, `Layer` –
  the CAD layer of the exporting program). `value` matches ignoring case, `*` matches any
  characters; leave `value` out to match any element that has the key.
- **cut**: the layer of the cut lines; **fill**: the layer of the hatching (default `<cut layer>_HATCH`, colour 8).
- **color**: an AutoCAD colour index (1–255) or `#rrggbb`. DXF R12 has no true colour, so `#rrggbb`
  is written as the nearest colour index. R12 has no line weight either: use colour-dependent plot styles.
- **linetype**: `CONTINUOUS`, `DASHED`, `HIDDEN`, `CENTER`, `DASHDOT`, `DOT`, or one of your own under
  `linetypes`: dashes in mm on paper (positive = line, negative = gap, 0 = dot), scaled to the drawing's scale.
- **annotations**: the built-in annotation layers (`ALIGNMENT_AXIS`, `OFFSET_LINES`, `ANNOTATION_BAND`,
  `ANNOTATION_POINTS`, `ANNOTATION_SLOPES`, `DIMENSIONS`, `LABELS`, `SECTION_MARKS`, `PROFILE_SILHOUETTE` …)
  by name, `*` for the rest.
- Layer names are written as DXF R12 allows: upper case, letters, digits, `$ _ -`, at most 31 characters.

**Check** shows how many elements of the visible models each rule takes. **One block per element**
writes each element's lines (and hatching) as a block, inserted on its layer. **Simplify (mm)** leaves
out points closer than this to the line; 0 keeps every point.
