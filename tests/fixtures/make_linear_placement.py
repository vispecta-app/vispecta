# linear-placement.ifc (#406): an IFC 4.3 alignment with a vertical curve, boxes on IfcLinearPlacement along
# its IfcGradientCurve, one box placed relative to such a placement, and a solid swept along the curve.
#   pip install ifcopenshell==0.9.0 && python make_linear_placement.py
import ifcopenshell, ifcopenshell.api as api, ifcopenshell.api.alignment as al, ifcopenshell.guid as guid

f = api.run("project.create_file", version="IFC4X3_ADD2")
project = api.run("root.create_entity", f, ifc_class="IfcProject", name="Linear placement")
api.run("unit.assign_unit", f)
for u in f.by_type("IfcSIUnit"):
    if u.UnitType == "LENGTHUNIT": u.Prefix = None  # metres
ctx = api.run("context.add_context", f, context_type="Model")
body = api.run("context.add_context", f, context_type="Model", context_identifier="Body", target_view="MODEL_VIEW", parent=ctx)
site = api.run("root.create_entity", f, ifc_class="IfcSite", name="Site")
api.run("aggregate.assign_object", f, products=[site], relating_object=project)
# line, arc R 300 m (100–293 m), line; vertical: PIs (0, 10), (150, 14), (360, 8), 80 m parabola at 150 m
alignment = al.create_by_pi_method(f, "Track", [(0, 0), (200, 0), (400, 150)], [300], [(0, 10), (150, 14), (360, 8)], [80])
curve = al.get_curve(alignment)  # IfcGradientCurve
assert curve.is_a("IfcGradientCurve")
up = f.createIfcDirection((0., 0., 1.))
box = f.createIfcExtrudedAreaSolid(f.createIfcRectangleProfileDef("AREA", "box", None, 4., 0.4), None, up, 3.)
made = []

def product(cls, name, item, placement, rtype="SweptSolid"):
    rep = f.createIfcShapeRepresentation(body, "Body", rtype, [item])
    e = f.create_entity(cls, GlobalId=guid.new(), Name=name, ObjectPlacement=placement, Representation=f.createIfcProductDefinitionShape(None, None, [rep]))
    made.append(e)
    return e

def linear(d, vertical=None, ref=None):
    pt = f.createIfcPointByDistanceExpression(f.createIfcNonNegativeLengthMeasure(d), None, vertical, None, curve)
    lp = f.createIfcLinearPlacement(None, f.createIfcAxis2PlacementLinear(pt, up if ref else None, f.createIfcDirection(ref) if ref else None), None)
    al.update_fallback_position(f, lp)  # CartesianPosition, as exporters write it
    return lp

product("IfcSignal", "at 100 m", box, linear(100.))
product("IfcSignal", "at 250 m, 1 m above", box, linear(250., 1.))
product("IfcSignal", "at 300 m, RefDirection +Y", box, linear(300., ref=(0., 1., 0.)))
mast = linear(200.)
product("IfcSignal", "at 200 m", box, mast)
product("IfcSign", "on the 200 m signal, 0.5 m up", box, f.createIfcLocalPlacement(mast, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0., 0., 0.5)))))
rail = f.createIfcFixedReferenceSweptAreaSolid(f.createIfcRectangleProfileDef("AREA", "rail", None, 1., 0.5), None, curve, None, None, up)
product("IfcRail", "swept along the gradient curve", rail, f.createIfcLocalPlacement(None, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0., 0., 0.)))), "AdvancedSweptSolid")
f.createIfcRelContainedInSpatialStructure(guid.new(), None, None, None, made, site)
f.write("linear-placement.ifc")
