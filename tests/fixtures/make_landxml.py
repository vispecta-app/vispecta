"""Writes alignments.landxml.xml (python3 make_landxml.py): LandXML 1.2 alignments for the smoke test (#174).

- "Track 1": the centre line of track 1 of the railway sample (01-Alignment.ifc, generator in
  scripts/samples/make_double_track_railway.py) in ETRS89 / UTM 32N, so the import must land on it:
  line 300 m, clothoid 150 m (INF -> R 2000 left), arc R 2000 250 m, clothoid 150 m, line 150 m,
  station 12+000, profile with two parabolic rounding curves (R 20000), cant 110 mm on the right rail.
- "Mirror": the same mirrored to turn right, written the way other exporters do: no rot (taken from
  the coordinates), a Line without Start, directions in grads, a circular and an unsymmetric
  parabolic profile curve, a station equation, cant in metres about the centre without rotation
  direction and with a bloss transition (written as linear, reported), and road superelevation (reported).
- "PI only": an alignment with <AlignPIs> but no <CoordGeom> (reported as not imported).
"""
import math

E0, N0 = 680000.0, 6150000.0   # map conversion of the railway sample
TH0 = 0.35                     # start direction (rad from east)
SEGS = [('LINE', 300.0, 0.0, 0.0), ('CLOTHOID', 150.0, 0.0, 2000.0), ('CIRCULARARC', 250.0, 2000.0, 2000.0),
        ('CLOTHOID', 150.0, 2000.0, 0.0), ('LINE', 150.0, 0.0, 0.0)]


def walk(x, y, th, L, r0, r1, n=20000):
    k0, k1 = (1 / r0 if r0 else 0.0), (1 / r1 if r1 else 0.0)
    ds = L / n
    for i in range(n):
        sm = (i + 0.5) * ds
        t = th + k0 * sm + (k1 - k0) * sm * sm / (2 * L)
        x += ds * math.cos(t)
        y += ds * math.sin(t)
    return x, y, th + k0 * L + (k1 - k0) * L / 2


def ne(x, y, mirror):
    if mirror:   # mirror about the start tangent through (0, 0), then move 60 m to the right
        c, s = math.cos(2 * TH0), math.sin(2 * TH0)
        x, y = c * x + s * y, s * x - c * y
        x, y = x + 60 * math.sin(TH0), y - 60 * math.cos(TH0)
    return f'{N0 + y:.6f} {E0 + x:.6f}'


def coord_geom(mirror):
    out, x, y, th, sta = [], 0.0, 0.0, TH0, 12000.0
    sense = 1  # the mirror image (ne) turns the other way
    for i, (kind, L, r0, r1) in enumerate(SEGS):
        x1, y1, th1 = walk(x, y, th, L, r0 * sense, r1 * sense)
        rot = '' if mirror else ' rot="ccw"'
        if kind == 'LINE':
            start = '' if (mirror and i == 4) else f'<Start>{ne(x, y, mirror)}</Start>'
            out.append(f'<Line staStart="{sta:.4f}" length="{L}">{start}<End>{ne(x1, y1, mirror)}</End></Line>')
        elif kind == 'CIRCULARARC':
            cx, cy = x - sense * r0 * math.sin(th), y + sense * r0 * math.cos(th)
            out.append(f'<Curve{rot} crvType="arc" radius="{r0}" length="{L}" staStart="{sta:.4f}"><Start>{ne(x, y, mirror)}</Start>'
                       f'<Center>{ne(cx, cy, mirror)}</Center><End>{ne(x1, y1, mirror)}</End></Curve>')
        else:
            # the PI: where the start and end tangents meet
            d0, d1 = (math.cos(th), math.sin(th)), (math.cos(th1), math.sin(th1))
            det = d0[0] * -d1[1] + d1[0] * d0[1]
            t = ((x1 - x) * -d1[1] + d1[0] * (y1 - y)) / det
            px, py = x + t * d0[0], y + t * d0[1]
            rs, re_ = ('INF' if not r0 else r0), ('INF' if not r1 else r1)
            out.append(f'<Spiral{rot} spiType="clothoid" length="{L}" radiusStart="{rs}" radiusEnd="{re_}" staStart="{sta:.4f}">'
                       f'<Start>{ne(x, y, mirror)}</Start><PI>{ne(px, py, mirror)}</PI><End>{ne(x1, y1, mirror)}</End></Spiral>')
        x, y, th, sta = x1, y1, th1, sta + L
    return '\n        '.join(out)


PROFILE1 = '<PVI>12000 25</PVI><ParaCurve length="220">12500 27.5</ParaCurve><ParaCurve length="180">12800 25.7</ParaCurve><PVI>13000 26.3</PVI>'
PROFILE2 = '<PVI>12000 25</PVI><CircCurve length="220" radius="20000">12500 27.5</CircCurve><UnsymParaCurve lengthIn="60" lengthOut="120">12800 25.7</UnsymParaCurve><PVI>13000 26.3</PVI>'

# cant of track 1 (D = 110 mm on the right rail, linear along the clothoids), in mm with the rotation direction
CANT1 = ''.join(f'<CantStation station="{st}" appliedCant="{d}" curvature="ccw" transitionType="clothoid"/>'
                for st, d in [(12000, 0), (12300, 0), (12450, 110), (12700, 110), (12850, 0)])
# the mirror: in metres, no rotation direction (taken from the curve), about the centre, one bloss transition
CANT2 = ''.join(f'<CantStation station="{st}" appliedCant="{d}"{t}/>'
                for st, d, t in [(12300, 0, ''), (12450, 0.11, ' transitionType="bloss"'), (12700, 0.11, ''), (12850, 0, '')])

xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<!-- Test file for Vispecta's LandXML alignment import (#174), made with tests/fixtures/make_landxml.py -->
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="2026-12-12" time="12:00:00">
  <Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter" angularUnit="grads" directionUnit="grads"/></Units>
  <CoordinateSystem name="ETRS89 / UTM zone 32N" epsgCode="25832"/>
  <Alignments name="Test">
    <Alignment name="Track 1" desc="Track 1 of the railway sample" length="1000" staStart="12000">
      <CoordGeom>
        {coord_geom(False)}
      </CoordGeom>
      <Profile name="Track 1"><ProfAlign name="Top of rail">{PROFILE1}</ProfAlign></Profile>
      <Cant name="Track 1" gauge="1.435" rotationPoint="insideRail">{CANT1}</Cant>
      <Speeds><DesignSpeed staStart="12000" speed="160"/><DesignSpeed staStart="12400" speed="120"/><DesignSpeed staStart="12750" speed="140"/></Speeds>
    </Alignment>
    <Alignment name="Mirror" length="1000" staStart="12000">
      <CoordGeom>
        {coord_geom(True)}
      </CoordGeom>
      <StaEquation staBack="12600" staAhead="12650" staInternal="12600" desc="km jump"/>
      <Profile><ProfAlign name="Design">{PROFILE2}</ProfAlign></Profile>
      <Cant name="Cant" gauge="1.435" rotationPoint="center">{CANT2}</Cant>
      <Superelevation staStart="12000" staEnd="12100"/>
    </Alignment>
    <Alignment name="PI only" staStart="0">
      <AlignPIs><AlignPI><PI>{N0} {E0}</PI></AlignPI><AlignPI><PI>{N0 + 100} {E0 + 100}</PI></AlignPI></AlignPIs>
    </Alignment>
  </Alignments>
</LandXML>
'''
open('alignments.landxml.xml', 'w', encoding='utf-8').write(xml)
print('written alignments.landxml.xml')
