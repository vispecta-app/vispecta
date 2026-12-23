# Test files for the smoke test

| File | What | Made with |
|---|---|---|
| `survey.copc.laz` | The survey of the railway sample (`10-Survey.laz`) as COPC: 181 960 points in 255 octree nodes, point format 7 | `make_copc.py` (copclib) |
| `two-scans.e57` | Two scans of a 10 × 6 m room, at (100, 200, 10) and at (110, 200, 10) turned 90°, with intensity and colour | `make_e57.py` (pye57) |
| `alignment-utm33.ifc` | `01-Alignment.ifc` of the railway sample with its map conversion in ETRS89 / UTM 33N, and its local coordinates moved by 583 m | `make_utm33.py` (pyproj) |
| `survey-utm33.las` | Every 8th point of `10-Survey.laz`, converted into UTM 33N, with a WKT record | `make_utm33.py` (pyproj, laspy) |
| `spherical.e57` | One scan in spherical coordinates, the range as a 20-bit scaled integer, about 10 % of the points marked invalid | `make_e57_sph.py` (libE57Format through pye57) |
| `alignments.landxml.xml` | LandXML 1.2 alignments: track 1 of the railway sample in UTM 32N, the same mirrored in another exporter's style (no `rot`, grads, circular and unsymmetric profile curves, a station equation, cant) and a PI-only alignment (#174) | `make_landxml.py` |
| `signed.ifc` | `01-Alignment.ifc` of the railway sample with two ISO 10303-21 `SIGNATURE` sections: RSA, then ECDSA P-256 over the file and the first signature, from throwaway self-signed certificates (#348) | `make_signed.mjs` (openssl) |
| `layered-wall.ifc` | IFC4: one wall with an `IfcMaterialLayerSetUsage` (two layers, offset −0.15 m) in a site of a project (#342) | by hand |
| `schedule.ifc` | IFC4: five elements and a work schedule: a removal task (`DEMOLITION`), nested construction tasks (one with only a start and `P4D`), a milestone, linked by `IfcRelAssignsToProcess` (#346) | by hand |
| `schema-errors.ifc` | IFC4 with known schema errors, one each (#341): an invalid enumeration value, a reference to a missing instance, a duplicate and a malformed GlobalId, a wrong attribute type, a missing required attribute, a point with four coordinates, an abstract `IfcRoot`, and a zero `IfcDirection` in a wall's placement (two WHERE rules). Expected findings with `ifcopenshell.validate` (rules on): 10 | by hand |
| `linear-placement.ifc` | IFC 4.3: an alignment with a vertical curve (PI method), boxes on `IfcLinearPlacement` along its `IfcGradientCurve` (one 1 m above, one with RefDirection, one placed relative to another) and an `IfcFixedReferenceSweptAreaSolid` along the curve (#406) | `make_linear_placement.py` (IfcOpenShell 0.9) |
| `example_2000.dwg` | A DWG 2000 drawing with layers, blocks, arcs, polylines, texts and dimensions (LibreDWG's test data, GPL-3.0-or-later) | [LibreDWG](https://github.com/LibreDWG/libredwg/tree/master/test/test-data) |

```
python -m venv .venv && .venv/bin/pip install copclib pye57 laspy lazrs numpy pyproj
.venv/bin/python make_copc.py ../../public/samples/double-track-railway/10-Survey.laz survey.copc.laz 5
.venv/bin/python make_e57.py two-scans.e57
.venv/bin/python make_e57_sph.py spherical.e57 20000
.venv/bin/python make_utm33.py ../../public/samples/double-track-railway
python3 make_landxml.py
python3 make_linear_placement.py   # pip install ifcopenshell==0.9.0
node make_signed.mjs ../../public/samples/double-track-railway/01-Alignment.ifc signed.ifc
```
