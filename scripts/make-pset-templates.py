# Writes src/psettemplates.json: buildingSMART's standard property and quantity sets (Pset_*, Qto_*) for IFC4 and IFC4X3,
# taken from the template files IfcOpenShell ships (ifcopenshell/util/schema/Pset_*.ifc), so that
# "Add standard property set" (#343) works offline. Run with the IfcOpenShell version the app uses:
#   pip install ifcopenshell==0.8.5 && python3 scripts/make-pset-templates.py
#
# Per schema: psets [{n: name, d: description, p: [[name, IFC value type (IfcLengthMeasure …), enum values or 0, description]]}]
# and cls {"IfcWall": [pset indexes], "IfcSignal/VISUAL": [...]}: the sets that apply to a class,
# its subclasses included, as ifcopenshell.util.pset decides. "Class/TYPE" keys hold the sets that
# apply only with that predefined type. Only single and enumerated values; bounded, list, table and
# reference properties are left out. Quantity sets (Qto_*) come after all property sets (so the
# property set indexes stay put), marked q: 1, with the quantity's measure type (Q_LENGTH: IfcLengthMeasure …).
import json
import os
import re

import ifcopenshell
import ifcopenshell.util.pset as upset

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'psettemplates.json')


QTYPES = {'Q_LENGTH': 'IfcLengthMeasure', 'Q_AREA': 'IfcAreaMeasure', 'Q_VOLUME': 'IfcVolumeMeasure',
          'Q_COUNT': 'IfcCountMeasure', 'Q_WEIGHT': 'IfcMassMeasure', 'Q_TIME': 'IfcTimeMeasure', 'Q_NUMBER': 'IfcNumericMeasure'}


def build(schema):
    tpl = upset.get_template(schema)
    ws = ifcopenshell.schema_by_name(schema)
    entities = [e for e in ws.declarations() if e.as_entity() and ifcopenshell.util.schema.is_a(e, 'IfcObjectDefinition')]
    psets, cls = [], {}
    all_sets = tpl.templates[0].by_type('IfcPropertySetTemplate')
    is_qto = lambda ps: (ps.TemplateType or '').startswith('QTO_')
    ordered = [ps for ps in all_sets if ps.Name.startswith('Pset_') and not is_qto(ps)] + [ps for ps in all_sets if ps.Name.startswith('Qto_') and is_qto(ps)]
    for ps in ordered:
        qto = is_qto(ps)
        props = []
        for p in ps.HasPropertyTemplates or []:
            if qto:
                if p.is_a('IfcSimplePropertyTemplate') and p.TemplateType in QTYPES:
                    props.append([p.Name, QTYPES[p.TemplateType], 0, (p.Description or '').strip()])
                continue
            if not p.is_a('IfcSimplePropertyTemplate') or p.TemplateType not in ('P_SINGLEVALUE', 'P_ENUMERATEDVALUE'):
                continue
            enum = 0
            if p.TemplateType == 'P_ENUMERATEDVALUE':
                if not p.Enumerators:
                    continue
                enum = [v.wrappedValue for v in p.Enumerators.EnumerationValues]
            vt = p.PrimaryMeasureType or 'IfcLabel'
            props.append([p.Name, 'IfcLabel' if enum else vt, enum, (p.Description or '').strip()])
        if not props:
            continue
        idx = len(psets)
        applicable = ps.ApplicableEntity or 'IfcRoot'
        types = {m.group(3) for a in applicable.split(',') if (m := re.match(r'(\w+)(\[\w+\])*/*(\w+)*', a)) and m.group(3)}
        found = False
        for e in entities:
            if tpl.is_applicable(e, applicable, '', ps.TemplateType, schema):
                cls.setdefault(e.name(), []).append(idx)
                found = True
            for pt in types:
                if tpl.is_applicable(e, applicable, pt, ps.TemplateType, schema) and not tpl.is_applicable(e, applicable, '', ps.TemplateType, schema):
                    cls.setdefault(f'{e.name()}/{pt}', []).append(idx)
                    found = True
        if found:
            psets.append({'n': ps.Name, 'd': (ps.Description or '').strip(), 'p': props, **({'q': 1} if qto else {})})
    return {'psets': psets, 'cls': cls}


data = {'source': f'IfcOpenShell {ifcopenshell.version} pset templates', 'IFC4': build('IFC4'), 'IFC4X3': build('IFC4X3')}
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
for s in ('IFC4', 'IFC4X3'):
    print(s, len(data[s]['psets']), 'sets', len(data[s]['cls']), 'classes')
print(os.path.getsize(OUT) // 1024, 'KB')
