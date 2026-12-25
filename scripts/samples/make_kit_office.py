"""Place KIT's office building (AC20-Institute-Var-2.ifc) beside Banevej in the railway sample.

Source: "Office Building" in KIT IFC Examples, https://www.ifcwiki.org/index.php?title=KIT_IFC_Examples
(file https://www.ifcwiki.org/images/9/98/AC20-Institute-Var-2.ifc, IFC4, ArchiCAD 20, 10 934 237 bytes,
SHA-256 cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c).
Terms (https://www.ifcwiki.org/index.php?title=Template:Example-Source): made by IAI at KIT "for unrestricted use";
publications credit "Institute for Automation and Applied Informatics (IAI) / Karlsruhe Institute of Technology (KIT)".

Changes made here: placed in the sample's map frame (EPSG:25832, same map conversion as the other files) at
12+486–12+530, 17–56 m right of track 1, ground floor 24.75 m; German names translated to English (offices named after people numbered instead); ArchiCAD's own
property and quantity sets and the 2D plan annotations and 8 invalid virtual space boundaries removed, and so is KIT's own site terrain. The building's geometry is unchanged.

  python3 scripts/samples/make_kit_office.py AC20-Institute-Var-2.ifc public/samples/double-track-railway/19-Office-building.ifc
"""
import hashlib, re, sys
import ifcopenshell, ifcopenshell.util.element as ue

SHA = 'cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c'
CREDIT = 'Institute for Automation and Applied Informatics (IAI) / Karlsruhe Institute of Technology (KIT)'
ORIGIN = (476.53, 120.34, 24.75)    # building origin in the sample's local map frame (from the generator's sv_pt(486, -54))
XDIR = (0.9147, 0.4041)             # along the track at 12+507, building x
WORDS = {   # German -> English, whole words or phrases
    'Projekt Buerogebaeude': 'Office building project', 'Buerogebaeude': 'Office building', 'Gelaende 0815': 'Site',
    'Erdgeschoss': 'Ground floor', '1. Obergeschoss': '1st floor', '2. Obergeschoss': '2nd floor', 'Dachgeschoss': 'Roof level',
    'Keller': 'Basement', 'Büroarbeit': 'Office work', 'Stahlbeton': 'Reinforced concrete', 'Kalksandstein': 'Sand-lime brick',
    'Luftschicht': 'Air gap', 'Leer': 'Empty', 'Stütze': 'Column', 'Stützen': 'Columns', 'Tuer': 'Door', 'Tür': 'Door',
    'Doppeltür': 'Double door', 'Drehtür': 'Revolving door', 'Eine Öffnunsgrichtung': 'one opening direction',
    'Eine Öffnungsrichtung': 'one opening direction', 'Zwei Öffnungsrichtungen': 'two opening directions',
    'Fenster': 'Window', 'ein Panel': 'one panel', 'Türblatt-Sachmerkmale': 'Door leaf properties',
    'Flügel-Sachmerkmale': 'Sash properties', 'Linien-Sachmerkmale': 'Lining properties', 'Wand': 'Wall', 'Dach': 'Roof',
    'Treppe': 'Stair', 'Gelaender': 'Railing', 'Objekt': 'Object', 'Schreibtisch': 'Desk', 'Stuhl': 'Chair',
    'Kubus-Einrichtung': 'Furniture cube', 'Außenwände': 'External walls', 'Innenwände': 'Internal walls', 'Decken': 'Slabs', 'Decke': 'Slab',
    'Dächer': 'Roofs', 'Einrichtung': 'Furniture', 'Freiformen': 'Free forms', 'Räume': 'Spaces', 'Treppen': 'Stairs',
    'Nicht definiert': 'Not defined', 'Besprechungsraum': 'Meeting room', 'Buero Hausmeister': 'Caretaker\'s office',
    'Buero IL Sekr.': 'Head of institute, secretariat', 'Buero IL': 'Head of institute', 'Buero Studenten': 'Students\' office',
    'Buero': 'Office', 'Labor': 'Laboratory', 'Seminarraum': 'Seminar room', 'Technikraum': 'Plant room', 'WC Damen': 'WC women',
    'WC Herren': 'WC men', 'Dachboden': 'Attic', 'Flur': 'Corridor', 'EG': 'ground floor', 'KG': 'basement', 'OG': 'floor',
    'Ost': 'east', 'Eingang': 'entrance', 'Farbe': 'Paint', 'Verputz': 'Plaster', 'blau': 'blue', 'braun': 'brown', 'weiß': 'white',
    'grau': 'grey', 'Glas Normalglas': 'Glass, clear', 'Holz Esche': 'Wood, ash', 'Holz Kiefer': 'Wood, pine',
    'Metall Chrom': 'Metal, chrome', 'Natur Erde': 'Earth', 'Natur Gras': 'Grass', 'Naturstein Granit': 'Natural stone, granite',
    'Naturstein Porphyr': 'Natural stone, porphyry', 'Naturstein Sandstein': 'Natural stone, sandstone',
}
WORD_RE = re.compile('|'.join(r'(?<![\wäöüß])' + re.escape(k) + r'(?![\wäöüß])' for k in sorted(WORDS, key=len, reverse=True)))
OFFICE = re.compile(r'^Buero (?!IL|Studenten|Hausmeister)[^\d]*$')   # offices named after (fictitious) people: numbered instead
DROP = re.compile(r'^(AC_|ArchiCAD|GSPset)')

def main(src, dst):
    assert hashlib.sha256(open(src, 'rb').read()).hexdigest() == SHA, 'not the KIT file this script was written for'
    m = ifcopenshell.open(src)
    for rel in list(m.by_type('IfcRelDefinesByProperties')):   # ArchiCAD's own sets (German, tool-specific)
        d = rel.RelatingPropertyDefinition
        if d.is_a() in ('IfcPropertySet', 'IfcElementQuantity') and DROP.match(d.Name or ''):
            m.remove(rel); ue.remove_deep2(m, d)
    for mp in list(m.by_type('IfcMaterialProperties')):
        if DROP.match(mp.Name or ''): ue.remove_deep2(m, mp)
    for sb in [r for r in m.by_type('IfcRelSpaceBoundary') if r.RelatedBuildingElement is None]:   # 8 virtual boundaries without the required element (invalid IFC4)
        m.remove(sb)
    for a in m.by_type('IfcAnnotation'):   # 2D plan symbols
        for r in list(m.get_inverse(a)):
            if r.is_a('IfcRelContainedInSpatialStructure'):
                r.RelatedElements = [e for e in r.RelatedElements if e != a] or None
                if r.RelatedElements is None: m.remove(r)
        ue.remove_deep2(m, a)
    n_off = 0
    for sp in sorted(m.by_type('IfcSpace'), key=lambda e: e.id()):
        if OFFICE.match(sp.LongName or ''):
            n_off += 1; sp.LongName = f'Office {n_off:02d}'
    for e in m:
        for att in ('Name', 'LongName', 'ObjectType', 'Description'):
            v = getattr(e, att, None) if hasattr(e, att) else None
            if isinstance(v, str):
                setattr(e, att, WORD_RE.sub(lambda g: WORDS[g.group(0)], v))
    b = m.by_type('IfcBuilding')[0]; b.Description = f'Office Building (fictitious) by {CREDIT}'
    p = m.by_type('IfcProject')[0]; p.Description = f'Source: KIT IFC Examples, {CREDIT}; unrestricted use'
    site = m.by_type('IfcSite')[0]; site.RefLatitude = site.RefLongitude = None
    rep_ = site.Representation; site.Representation = None; ue.remove_deep2(m, rep_)   # KIT's own 68 x 58 m site terrain with a pit: the sample's terrain (08) is the ground here
    rp = site.ObjectPlacement.RelativePlacement
    rp.Location = m.createIfcCartesianPoint(ORIGIN)
    rp.Axis = m.createIfcDirection((0.0, 0.0, 1.0)); rp.RefDirection = m.createIfcDirection((XDIR[0], XDIR[1], 0.0))
    ctx = [c for c in m.by_type('IfcGeometricRepresentationContext') if not c.is_a('IfcGeometricRepresentationSubContext')][0]
    ctx.TrueNorth = m.createIfcDirection((0.0, 1.0))
    crs = m.createIfcProjectedCRS('EPSG:25832', 'ETRS89 / UTM zone 32N', 'ETRS89', 'DVR90', 'UTM', '32N', None)
    m.createIfcMapConversion(ctx, crs, 680000.0, 6150000.0, 0.0, 1.0, 0.0, None)
    m.write(dst)

if __name__ == '__main__':
    main(*sys.argv[1:3])
