"""
Vispecta sample: a fictitious double-track railway for 180 km/h, 1 km (12+000 - 13+000), as IFC 4.3
(IFC4X3_ADD2), one file per discipline, plus a survey point cloud. Everything is generated.

    pip install ifcopenshell ifcpatch numpy laspy[lazrs]
    python scripts/samples/make_double_track_railway.py public/samples/double-track-railway
    ALIGN_ONLY=1 python scripts/samples/make_double_track_railway.py public/samples/double-track-railway

The second run writes 01-Alignment.ifc (the alignments only); the first writes the other files and
00-Combined.ifc (everything in one file, not used by the sample).

Banedanmark norms the model follows (see public/samples/double-track-railway/README.md):
  BN1-6-7   cross section (double track fs = 4.50 m, Bsk, Bt, Ut 2 x 0.20 m, Pb, 40 permille),
            transition wedges Loz = 17 m at the bridge (15.1, figure 12.1-1)
  BN1-11-1  ditches in fill (Bilag 1.1), fall >= 2 permille, wells with sand traps, lined outlet
  BN1-13-4  cable troughs over ground (12.7.1, table 12.7-1)
  BN1-59-5  railway bridge cross section and drainage (11.2)
  BN1-160-1 km marks every 200 m
  BN1-214-3 Sicat SX overhead contact line components
  Sporteknik / GAB Spor 0-1: S99 sleepers, 60E1 rails inclined 1:40
Assumptions where a norm gives no value are written in the property sets ("Assumed").
The surroundings (132 kV line, road bridge, ground model, utilities, breaklines; files 11-15) follow no
norm: all their values are assumed.
The crossover code (XO_*) is left in for later use; XO_ZONE is empty, so it has no effect.
"""
import math, sys
import ifcopenshell
import ifcopenshell.api
import ifcopenshell.api.alignment as al
import ifcopenshell.guid

import os
OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else 'bn-dobbeltspor'
os.makedirs(OUT_DIR, exist_ok=True)
OUT = os.path.join(OUT_DIR, '00-Combined.ifc')
ALIGN_ONLY = os.environ.get('ALIGN_ONLY') == '1'

V = 180
FS = 4.50                       # track spacing
BSK, A_BAL, BT, UT1, UT2, PB, XP = 0.55, 1.5, 0.35, 0.20, 0.20, 3.80, 0.040
RAIL_H, PAD, SL_LEN, SL_H, RHD = 0.172, 0.010, 2.50, 0.206, 1.500   # S99: 2500 mm long, 206 mm high at the rail seat (Banedanmark, Sporteknik)
RAIL_INCL = 1 / 40              # rail inclination 1:40 (GAB Spor bilag 0-1)
# 60E1 (EN 13674-1): height 172, foot 150, head 72, web 16.5 mm - outline from the foot centre, one half mirrored
_half = [(0.075, 0.0), (0.075, 0.0115), (0.068, 0.0135), (0.030, 0.0240), (0.0160, 0.0300), (0.0105, 0.0370), (0.00825, 0.0470),
         (0.00825, 0.1180), (0.0105, 0.1240), (0.0170, 0.1285), (0.0360, 0.1350), (0.0365, 0.1580), (0.0355, 0.1630), (0.0320, 0.1680),
         (0.0250, 0.1710), (0.0120, 0.1718)]
RAIL_PROFILE = _half + [(0.0, 0.172)] + [(-x, y) for x, y in reversed(_half)]
EMB = 2.0                       # embankment slope 1:2, assumed
# Railway bridge per BN1-59-5 (20.11.2024), section 11.2: 20 m slab bridge over a stream, no ballast walls (V > 160)
BR_S0, BR_S1, BR_WALL = 195.0, 215.0, 1.0       # deck from 12+195 to 12+215, abutment walls 1.0 m thick under the deck ends
BR_SO_DECK = 0.80                               # SO to top of protection concrete under the rails: >= 0.75 m + 0.05 m construction tolerance
BR_XF, BR_LF, BR_CF = 0.025, 0.010, 0.110       # cross fall, longitudinal fall, counter fall at the edge beams (11.2.7)
BR_FREE, BR_PASS, BR_KANT = 4.00, 0.80, 0.55    # CL track -> inside railing, service passage, edge upstand (300 + 200 + 50 tolerance)
BR_KB_IN = BR_FREE - BR_PASS - 0.10             # inner foot of the edge beam (inner face sloped 1:5, 0.55 m high -> 0.11 m)
BR_SLAB, BR_OUT = 1.05, 0.25                    # slab thickness, edge beam outside the railing
STREAM = (205.0, 4.0, 1.2)
MT = 0.20                                        # topsoil on the embankment slopes
# Crossover from track 1 to track 2 (two turnouts 60E1-500-1:12, simplified: arc R = 500 to 1:12, straight, arc back)
XO_S, XO_R, XO_A = 330.0, 500.0, math.atan(1 / 12)
XO_X1 = XO_R * math.sin(XO_A); XO_OFF = XO_R * (1 - math.cos(XO_A))
XO_LS = (FS - 2 * XO_OFF) / math.sin(XO_A); XO_X2 = XO_X1 + XO_LS * math.cos(XO_A); XO_X3 = XO_X2 + XO_X1
XO_ZONE = (-1e9, -1e9)                          # no crossover in this sample
def xo_v(x):
    # lateral position (left +) of the crossover centre line x m after its start on track 1, and its angle
    if x <= XO_X1:
        th = math.asin(max(0.0, x) / XO_R); return -XO_R * (1 - math.cos(th)), th
    if x <= XO_X2:
        return -(XO_OFF + (x - XO_X1) * math.tan(XO_A)), XO_A
    th = math.asin(max(0.0, XO_X3 - x) / XO_R); return -FS + XO_R * (1 - math.cos(th)), th
# Transition zones per BN1-6-7 section 15.1 and figure 12.1-1: a triangular wedge of stable gravel against
# the abutment, at least 0.50 m below the normal stable gravel layer at the abutment, running out over
# Loz = 17 m (160 < V <= 200 km/h); filter material and a drain pipe along the back of the abutment.
LOZ, WEDGE_D, FILTER_W, DRAIN_D = 17.0, 0.50, 0.30, 0.16
def wedge_depth(s):
    x = BR_S0 - s if s <= BR_S0 else (s - BR_S1 if s >= BR_S1 else 0.0)
    return UT1 + WEDGE_D * max(0.0, 1.0 - x / LOZ)                      # stream under the bridge: centre, bottom width, depth (slopes 1:2)
SL_SPACING, SL_W = 0.625, 0.30  # sleeper spacing (centre to centre) and width at the base
BAL_CUT = 0.07                  # the ballast is split by a plane parallel to SO this far below the underside of the sleepers
CRIB = 0.03                     # the ballast surface lies 3 cm below the sleeper top, so the sleepers show
# Drainage per BN1-11-1 (01.10.2006), section 12.1 and Bilag 1.1 (ditch at new construction in fill):
# ditch beyond the embankment toe and a grøftebanket, depth >= 0.50 m, bottom width >= 0.35 m, side
# slopes 1:1.5, longitudinal fall >= 2 permille, outlet through a well >= 300 mm with a sand trap.
D_DITCH, B_DITCH, A_DITCH, FALL_MIN = 0.50, 0.35, 1.5, 0.002
GB = 1.00                       # grøftebanket width (assumed; Bilag 1.1 shows a banket without a minimum)
WELL_D, WELL_H = 0.40, 1.00     # outlet well: outer diameter (315 mm inside) and depth below the ditch bottom
# Cable troughs per BN1-13-4 (23.07.2024), section 12.7.1: over ground outside the planum width,
# >= 3.25 m from the nearest rail (V > 120 km/h, table 12.7-1), >= 2.50 m from the track centre,
# at most 0.20 m above the surrounding ground, must not hinder drainage.
KB = 1.20                       # kabelbanket: planum and sub-ballast carried on 1.20 m beyond Pb
CT_RAIL, CT_W, CT_H, CT_EMBED = 3.25, 0.36, 0.30, 0.15   # distance to rail, trough width, height, set into the banket
RAIL_FOOT = 0.075               # half the 60E1 foot width: the distance to the rail is taken from its outer edge
CT_IN = 4.10                    # inner face of the trough from the track centre (>= 0.75 + 0.075 + 3.25 = 4.075, rounded up)
CT_WALL, CT_LID = 0.06, 0.04
R, D_CANT, LCL = 2000.0, 0.110, 150.0
L_IN, L_ARC = 300.0, 250.0         # line before the curve (with the bridge), arc length
START_STATION = 12000.0
STEP = 5.0
TRACKS = [0.0, -FS]             # lateral position of the track centres from track 1 (left +)
VR = -FS / 2                    # the middle between the tracks: top of the planum

f = ifcopenshell.api.run('project.create_file', version='IFC4X3_ADD2')
run = lambda cmd, **kw: ifcopenshell.api.run(cmd, f, **kw)
project = run('root.create_entity', ifc_class='IfcProject', name='Double-track railway 180 km/h – Banedanmark BN1-6-7')
run('unit.assign_unit', length={'is_metric': True, 'raw': 'METERS'})
ctx = run('context.add_context', context_type='Model')
body = run('context.add_context', context_type='Model', context_identifier='Body', target_view='MODEL_VIEW', parent=ctx)
crs = f.createIfcProjectedCRS('EPSG:25832', 'ETRS89 / UTM zone 32N', 'ETRS89', 'DVR90', 'UTM', '32N', None)
f.createIfcMapConversion(ctx, crs, 680000.0, 6150000.0, 0.0, 1.0, 0.0, None)

site = run('root.create_entity', ifc_class='IfcSite', name='Line section 12+000–13+000')
rail = run('root.create_entity', ifc_class='IfcRailway', name='New double-track railway, 180 km/h')
part_t1 = run('root.create_entity', ifc_class='IfcRailwayPart', name='Track 1 – superstructure', predefined_type='TRACK')
part_t2 = run('root.create_entity', ifc_class='IfcRailwayPart', name='Track 2 – superstructure', predefined_type='TRACK')
part_sub = run('root.create_entity', ifc_class='IfcRailwayPart', name='Substructure and earthworks', predefined_type='SUBSTRUCTURE')
part_drain = run('root.create_entity', ifc_class='IfcRailwayPart', name='Drainage (BN1-11)', predefined_type='USERDEFINED')
part_cable = run('root.create_entity', ifc_class='IfcRailwayPart', name='Lineside cables (BN1-13)', predefined_type='LINESIDE')
part_ocs = run('root.create_entity', ifc_class='IfcRailwayPart', name='Overhead contact line (Sicat SX, 25 kV 50 Hz)', predefined_type='ABOVETRACK')
for part, pt, ot in ((part_t1, 'TRACK', None), (part_t2, 'TRACK', None), (part_sub, 'SUBSTRUCTURE', None), (part_drain, 'USERDEFINED', 'DRAINAGE'), (part_cable, 'LINESIDE', None), (part_ocs, 'ABOVETRACK', None)):
    part.PredefinedType, part.ObjectType, part.UsageType = pt, ot, 'LONGITUDINAL'
run('aggregate.assign_object', relating_object=project, products=[site])
run('aggregate.assign_object', relating_object=site, products=[rail])
run('aggregate.assign_object', relating_object=rail, products=[part_t1, part_t2, part_sub, part_drain, part_cable, part_ocs])
for p in (site, rail, part_t1, part_t2, part_sub, part_drain, part_cable, part_ocs):
    run('geometry.edit_object_placement', product=p)

curv = lambda r: 0.0 if r == 0 else 1.0 / r

def integrate(segs, x, y, th):
    """Start point (x, y, heading) of every segment; curvature linear in s within a segment."""
    starts = []
    for kind, L, r0, r1 in segs:
        starts.append((x, y, th))
        n = max(1, int(L / 0.01))
        ds = L / n
        for i in range(n):
            k0 = curv(r0) + (curv(r1) - curv(r0)) * (i / n)
            k1 = curv(r0) + (curv(r1) - curv(r0)) * ((i + 1) / n)
            x += ds * math.cos(th + (k0 + k1) / 4 * ds)
            y += ds * math.sin(th + (k0 + k1) / 4 * ds)
            th += (k0 + k1) / 2 * ds
    return starts

# ------------------------------------------------------------------ track 1
segs1 = [('LINE', L_IN, 0.0, 0.0), ('CLOTHOID', LCL, 0.0, R), ('CIRCULARARC', L_ARC, R, R), ('CLOTHOID', LCL, R, 0.0), ('LINE', 1000.0 - L_IN - 2 * LCL - L_ARC, 0.0, 0.0)]
TH0 = 0.35
TOTAL1 = sum(s[1] for s in segs1)
# heading change from the start along track 1 (left turn +), for the length of the parallel track
def turned(s):
    a, acc = 0.0, 0.0
    for kind, L, r0, r1 in segs1:
        if s <= acc + L:
            x = s - acc
            return a + curv(r0) * x + (curv(r1) - curv(r0)) * x * x / (2 * L)
        a += (curv(r0) + curv(r1)) / 2 * L
        acc += L
    return a
# track 2 lies FS to the right. Each of its segments turns exactly as much as on track 1, so the
# spacing stays FS: lines keep their length, the arc and the clothoids get L2 = L1 · R2 / R1.
segs2 = []
for kind, L, r0, r1 in segs1:
    r = max(r0, r1)
    L2 = L if kind == 'LINE' else L * (r + FS) / r
    segs2.append((kind, L2, r0 + FS if r0 else 0.0, r1 + FS if r1 else 0.0))
# the arcs must be concentric: the circle centre lies x_m = X(L) - R sin(theta(L)) beyond the start
# of the clothoid (along the tangent). Track 2's longer clothoid would put it further on, so its
# first line is shortened and its last line lengthened by the difference.
def clothoid_xm(L, Rr):
    n = 20000; ds = L / n; xx = 0.0; th = 0.0
    for i in range(n):
        k = (i + 0.5) / n * L / (Rr * L)   # curvature at the middle of the step
        xx += ds * math.cos(th + k * ds / 2); th += k * ds
    return xx - Rr * math.sin(th)
DELTA = clothoid_xm(segs2[1][1], R + FS) - clothoid_xm(LCL, R)
segs2[0] = (segs2[0][0], segs2[0][1] - DELTA, 0.0, 0.0)
segs2[4] = (segs2[4][0], segs2[4][1] + DELTA, 0.0, 0.0)
# distance along track 2 at the section through track 1 at s (piecewise linear per segment)
def s2_of(s):
    a1 = a2 = 0.0
    for (k1, L1, *_), (k2, L2, *_) in zip(segs1, segs2):
        if s <= a1 + L1 + 1e-9:
            return a2 + (s - a1) * L2 / L1
        a1 += L1; a2 += L2
    return a2 + (s - a1)
x2 = 0.0 + FS * math.sin(TH0)       # right of track 1: (sin, -cos)
y2 = 0.0 - FS * math.cos(TH0)

# vertical of track 1 (height of the lower rail): +5 ‰, crest R 20 000, -6 ‰, sag R 20 000, +3 ‰
RV = 20000.0
g = [0.005, -0.006, 0.003]
pvi = [500.0, 800.0]
vsegs1 = []
s_prev, h_prev = 0.0, 25.0
for i in (1, 2):
    Lc = RV * abs(g[i] - g[i - 1])
    s_pvc = pvi[i - 1] - Lc / 2
    vsegs1.append(('CONSTANTGRADIENT', s_prev, s_pvc - s_prev, h_prev, g[i - 1], g[i - 1]))
    h_pvc = h_prev + g[i - 1] * (s_pvc - s_prev)
    vsegs1.append(('PARABOLICARC', s_pvc, Lc, h_pvc, g[i - 1], g[i]))
    s_prev, h_prev = s_pvc + Lc, h_pvc + g[i - 1] * Lc + (g[i] - g[i - 1]) / 2 * Lc
vsegs1.append(('CONSTANTGRADIENT', s_prev, TOTAL1 - s_prev, h_prev, g[2], g[2]))

def height(s):   # track 1 profile; track 2 follows it at the same section
    for kind, s0, L, h0, g0, g1 in vsegs1:
        if s <= s0 + L + 1e-9:
            xx = max(0.0, s - s0)
            return h0 + g0 * xx + ((g1 - g0) / (2 * L) * xx * xx if kind == 'PARABOLICARC' else 0.0)
    kind, s0, L, h0, g0, g1 = vsegs1[-1]
    return h0 + g0 * L

csegs1 = [('CONSTANTCANT', 0.0, L_IN, 0.0, 0.0), ('LINEARTRANSITION', L_IN, LCL, 0.0, D_CANT), ('CONSTANTCANT', L_IN + LCL, L_ARC, D_CANT, D_CANT),
          ('LINEARTRANSITION', L_IN + LCL + L_ARC, LCL, D_CANT, 0.0), ('CONSTANTCANT', L_IN + 2 * LCL + L_ARC, TOTAL1 - L_IN - 2 * LCL - L_ARC, 0.0, 0.0)]
def cant(s):
    for kind, s0, L, d0, d1 in csegs1:
        if s <= s0 + L + 1e-9:
            return d0 + (d1 - d0) * max(0.0, s - s0) / L
    return 0.0

def build_alignment(name, segs, x0, y0, smap):
    """An alignment with horizontal, vertical and cant layouts; smap maps track-1 distances to its own."""
    a = al.create(f, name, include_vertical=True, include_cant=True)
    hz, vt, ct = al.get_horizontal_layout(a), al.get_vertical_layout(a), al.get_cant_layout(a)
    ct.RailHeadDistance = RHD
    starts = integrate(segs, x0, y0, TH0)
    for (kind, L, r0, r1), (sx, sy, sth), tag in zip(segs, starts, ['LG1', 'KL1', 'CB1', 'KL2', 'LG2']):
        al.create_layout_segment(f, hz, f.createIfcAlignmentHorizontalSegment(tag, None, f.createIfcCartesianPoint((sx, sy)), sth, r0, r1, L, None, kind))
    # vertical: the same heights at the same sections, the distances mapped to this track
    for i, (kind, s0, L, h0, g0, g1) in enumerate(vsegs1):
        a0, a1 = smap(s0), smap(s0 + L)
        L2 = a1 - a0
        k = L / L2   # gradients scale with the length
        rc = (RV / k if g1 > g0 else -RV / k) if kind == 'PARABOLICARC' else None
        al.create_layout_segment(f, vt, f.createIfcAlignmentVerticalSegment(f'V{i + 1}', None, a0, L2, h0, g0 * k, g1 * k, rc, kind))
    for i, (kind, s0, L, d0, d1) in enumerate(csegs1):
        a0, a1 = smap(s0), smap(s0 + L)
        al.create_layout_segment(f, ct, f.createIfcAlignmentCantSegment(f'C{i + 1}', None, a0, a1 - a0, 0.0, 0.0, d0, d1, kind))
    al.add_stationing_referent(f, '12+000', a, 0.0, START_STATION)
    run('spatial.reference_structure', products=[a], relating_structure=rail)
    return a, starts

align1, st1 = build_alignment('Track 1', segs1, 0.0, 0.0, lambda s: s)
align2, st2 = build_alignment('Track 2', segs2, x2, y2, s2_of)
if ALIGN_ONLY:
    project.Name = 'Alignment – double-track railway 180 km/h (BN1-6-7)'
    for p_ in (part_t1, part_t2, part_sub, part_drain, part_cable, part_ocs):
        ifcopenshell.api.run('root.remove_product', f, product=p_)
    f.write(os.path.join(OUT_DIR, '01-Alignment.ifc'))
    print('written alignments')
    sys.exit(0)

basis1 = al.get_basis_curve(align1)
basis2 = al.get_basis_curve(align2)
def frame(basis, s):
    m = al.evaluate_representation(basis, s)   # row-major: translation in the last row, tangent in the first
    tx, ty = m[0][0], m[0][1]
    n = math.hypot(tx, ty)
    return m[3][0], m[3][1], tx / n, ty / n

# checks: the IFC geometry follows the own integration, and track 2 stays FS to the right of track 1
acc = 0.0
for (kind, L, r0, r1), (sx, sy, _) in zip(segs1, st1):
    px, py, _, _ = frame(basis1, acc)
    assert math.hypot(px - sx, py - sy) < 0.05, ('track 1 geometry', acc, px, py, sx, sy)
    acc += L
worst = 0.0
for i in range(0, int(TOTAL1) + 1, 10):
    px, py, tx, ty = frame(basis1, float(i))
    qx, qy, _, _ = frame(basis2, s2_of(float(i)))
    off = (qx - px) * (-ty) + (qy - py) * tx      # left offset of track 2 from track 1
    worst = max(worst, abs(off + FS))
print('track spacing: largest deviation from 4.500 m:', round(worst * 1000, 1), 'mm')

# ------------------------------------------------------------------ cross section per BN1-6-7, double track
def section(s, z_terrain):
    z_low = height(s)
    D = cant(s)
    t = math.asin(D / RHD)
    e = (-math.cos(t), math.sin(t))          # along the SO plane, left -> right
    nrm = (math.sin(t), math.cos(t))
    top = RAIL_H + PAD
    def Pf(c):    # point on track c: u along the SO plane (right +), d below the SO plane
        lr = (c + RHD / 2, z_low)            # the lower (left) rail lies on the profile
        C = (lr[0] + e[0] * RHD / 2, lr[1] + e[1] * RHD / 2)
        return lambda u, d: (C[0] + e[0] * u - nrm[0] * d, C[1] + e[1] * u - nrm[1] * d)
    P = [Pf(c) for c in TRACKS]
    # planum: top in the middle between the tracks, 40 ‰ down to both sides; Bt >= 0.35 under every rail
    under = [Pk(u, top + SL_H) for Pk in P for u in (-RHD / 2, RHD / 2)]
    a = min(zb + XP * abs(vb - VR) for vb, zb in under) - BT
    zp = lambda v: a - XP * abs(v - VR)
    edge_l, edge_r = TRACKS[0] + PB, TRACKS[1] - PB
    # ballast: outer shoulders, the two inner shoulders and the V between them
    half = SL_LEN / 2 + BSK
    o_l, i_1 = P[0](-half, top + CRIB), P[0](half, top + CRIB)
    i_2, o_r = P[1](-half, top + CRIB), P[1](half, top + CRIB)
    # the inner slopes (1:1.5) meet: z = i1.z - (i1.v - v)/A and z = i2.z - (v - i2.v)/A
    vv = A_BAL / 2 * (i_2[1] - i_1[1]) + (i_1[0] + i_2[0]) / 2
    vee = (vv, i_1[1] - (i_1[0] - vv) / A_BAL)
    if XO_ZONE[0] <= s <= XO_ZONE[1]:                 # crossover: a level ballast bed under the long turnout sleepers
        vee = ((i_1[0] + i_2[0]) / 2, (i_1[1] + i_2[1]) / 2)
    def toe(pt, side):   # outer slope 1:1.5 from pt down to the planum (side +1: left, -1: right)
        # z = pt.z - side*(v - pt.v)/A  and  z = a - XP*|v - VR| with v on that side of VR
        sg = 1 if side > 0 else -1
        # a - XP*sg*(v - VR) = pt.z - side*(v - pt.v)/A
        vv = (pt[1] + side * pt[0] / A_BAL - a - XP * sg * VR) / (side / A_BAL - XP * sg)
        return (vv, zp(vv))
    ballast = [o_l, i_1, vee, i_2, o_r, toe(o_r, -1), (VR, zp(VR)), toe(o_l, 1)]
    # the ballast split by a plane parallel to SO, BAL_CUT below the underside of the sleepers, per track: an upper
    # (sleeper) layer and a lower layer. Upper k: outer slope, shoulders, inner slope (through the vee if the vee lies above the plane)
    dc = top + SL_H + BAL_CUT
    def meet(A, B, Pk):   # where the line A-B meets the plane of track k (as v, z)
        q0, q1 = Pk(-5.0, dc), Pk(5.0, dc)
        d1 = (B[0] - A[0], B[1] - A[1]); d2 = (q1[0] - q0[0], q1[1] - q0[1])
        den = d1[0] * d2[1] - d1[1] * d2[0]
        t_ = ((q0[0] - A[0]) * d2[1] - (q0[1] - A[1]) * d2[0]) / den
        return (A[0] + d1[0] * t_, A[1] + d1[1] * t_), t_
    def plane_at(v, Pk):
        q0, q1 = Pk(-5.0, dc), Pk(5.0, dc)
        return (v, q0[1] + (q1[1] - q0[1]) * (v - q0[0]) / (q1[0] - q0[0]))
    out1, _ = meet(o_l, toe(o_l, 1), P[0]); out2, _ = meet(o_r, toe(o_r, -1), P[1])
    cut = []
    for Pk, ish in ((P[0], i_1), (P[1], i_2)):
        y, t_ = meet(ish, vee, Pk)
        if t_ <= 1.0: cut.append((((ish[0] + y[0]) / 2, (ish[1] + y[1]) / 2), y))   # meets the inner slope: a point on it keeps the count
        else: cut.append((vee, plane_at(vee[0], Pk)))                            # the vee lies above the plane
    (x1, y1), (x2, y2) = cut
    bal_up1 = [out1, o_l, i_1, x1, y1]; bal_up2 = [y2, x2, i_2, o_r, out2]
    bal_lo = [out1, y1, vee, y2, out2, toe(o_r, -1), (VR, zp(VR)), toe(o_l, 1)]
    edge_lo, edge_ro = edge_l + KB, edge_r - KB   # the layers go on to the kabelbanket edge, still falling 40 permille
    def band(d0, d1):   # sub-ballast layer between d0 and d1 below the planum, out to the embankment slopes
        sl = lambda edge, side, d: (edge + side * EMB * d, zp(edge) - d)
        return [sl(edge_lo, 1, d0), (VR, zp(VR) - d0), sl(edge_ro, -1, d0), sl(edge_ro, -1, d1), (VR, zp(VR) - d1), sl(edge_lo, 1, d1)]
    dw = wedge_depth(s)                                  # bottom of the stable gravel (wedge) below the planum
    D = max(dw, UT1 + UT2)                               # top of the fill
    sub1, sub2 = band(0.0, UT1), band(min(dw, UT1 + UT2), UT1 + UT2)
    wedge = band(UT1, dw)
    bot = band(D, D)
    # cable troughs: inner face CT_RAIL from the outer rail of the outer track, laid level, set CT_EMBED into the banket
    tl_in = TRACKS[0] + CT_IN; tl_out = tl_in + CT_W
    tr_in = TRACKS[1] - CT_IN; tr_out = tr_in - CT_W
    zl, zr = zp(tl_in) - CT_EMBED, zp(tr_in) - CT_EMBED
    notch_l = [(tl_out, zp(tl_out)), (tl_out, zl), (tl_in, zl), (tl_in, zp(tl_in))]
    notch_r = [(tr_in, zp(tr_in)), (tr_in, zr), (tr_out, zr), (tr_out, zp(tr_out))]
    sub1 = [sub1[0]] + notch_l + [sub1[1]] + notch_r + sub1[2:]
    def trough(vin, vout, zb):
        sg = 1 if vout > vin else -1
        w, hb = CT_WALL * sg, CT_H - CT_LID
        body = [(vin, zb), (vout, zb), (vout, zb + hb), (vout - w, zb + hb), (vout - w, zb + CT_WALL), (vin + w, zb + CT_WALL), (vin + w, zb + hb), (vin, zb + hb)]
        lid = [(vin, zb + hb), (vout, zb + hb), (vout, zb + CT_H), (vin, zb + CT_H)]
        return (body if sg > 0 else body[::-1]), (lid if sg > 0 else lid[::-1])
    ctl_body, ctl_lid = trough(tl_in, tl_out, zl)
    ctr_body, ctr_lid = trough(tr_in, tr_out, zr)
    fl, fm, fr = bot[5], bot[4], bot[3]
    def ground(pt, side):   # embankment slope 1:2 from pt to the terrain z = zt0 + k v
        zt0 = z_terrain(0.0); k = z_terrain(1.0) - zt0
        vv = (pt[1] + side * pt[0] / EMB - zt0) / (k + side / EMB)
        return (vv, zt0 + k * vv)
    emb = [fl, fm, fr, ground(fr, -1), ground(fl, 1)]
    zt0 = z_terrain(0.0); kt_ = z_terrain(1.0) - zt0
    def topsoil(A, T, side):   # MT of topsoil on the slope from the banket edge A down to the toe T
        dv = MT / (1 / EMB - XP)
        B = (A[0] + side * dv, A[1] - XP * dv)
        if side > 0: v2 = (A[1] + MT + A[0] / EMB - zt0) / (1 / EMB + kt_)
        else: v2 = (zt0 - A[1] - MT + A[0] / EMB) / (1 / EMB - kt_)
        T2 = (v2, zt0 + kt_ * v2)
        return [A, B, T2, T], T2
    muld_l, toe2_l = topsoil((edge_lo, zp(edge_lo)), emb[4], 1)
    muld_r, toe2_r = topsoil((edge_ro, zp(edge_ro)), emb[3], -1)
    def rail_poly(Pk, u):
        prof = RAIL_PROFILE
        sg = 1 if u < 0 else -1          # towards the track centre (u = 0)
        a = math.atan(RAIL_INCL); ca, sa = math.cos(a), math.sin(a)
        return [Pk(u + px * ca + sg * py * sa, RAIL_H - (-sg * px * sa + py * ca)) for px, py in prof][::-1]
    out = {'ballast': ballast, 'bal_up1': bal_up1, 'bal_up2': bal_up2, 'bal_lo': bal_lo, 'bal_cut': (out1, y1, y2, out2), 'sub1': sub1, 'sub2': sub2, 'emb': emb, 'wedge': wedge, 'ctl_body': ctl_body, 'ctl_lid': ctl_lid, 'ctr_body': ctr_body, 'ctr_lid': ctr_lid,
           'muld_l': muld_l, 'muld_r': muld_r, 'toe_l': toe2_l, 'toe_r': toe2_r, 'toe_fill': (emb[4], emb[3]), 'zp': zp, 'edges': (edge_lo, edge_ro), 'ct_check': (tl_in, tl_out, tr_in, tr_out, zl + CT_H - zp(tl_out), zr + CT_H - zp(tr_out), edge_l, edge_r)}
    for k, Pk in enumerate(P):
        out[f'rail{k + 1}l'] = rail_poly(Pk, -RHD / 2)
        out[f'rail{k + 1}r'] = rail_poly(Pk, RHD / 2)
    return out

# terrain under the formation everywhere (fill), undulating along, falling 1.2 % to the right
def stream_dip(s):
    c, b, d = STREAM
    x = abs(s - c) - b / 2
    return d if x <= 0 else max(0.0, d - x / 2.0)

HILL_H, HILL_S0, HILL_S1 = 9.5, 790.0, 970.0   # a hill at the far end: the railway runs into a deep cutting there
def hill(s):
    x = min(1.0, max(0.0, (s - HILL_S0) / (HILL_S1 - HILL_S0)))
    return HILL_H * x * x * (3 - 2 * x)

def terrain_at(s, v):
    return hill(s) - stream_dip(s) + height(s) - 2.6 - 0.9 * math.sin(2 * math.pi * s / 760.0) - 0.4 * math.sin(2 * math.pi * s / 230.0) + 0.012 * v

# a wet stormwater basin right of the line just upstream of the stream (its receiving water); the right ditch wells drain
# into it. Natural outline (a wobbly ellipse), slopes 1:3; the rim level is the lowest terrain on the outline.
BS_C, BS_AX = (158.0, -35.5), (30.0, 11.5)                  # centre (station, offset) and semi-axes along / across the line
BS_D, BS_SL = 2.20, 3.0                                     # depth below the rim, side slopes 1:3
def bs_wob(t):
    return 1.0 + 0.10 * math.sin(2 * t + 0.6) + 0.06 * math.sin(3 * t + 1.9)
def bs_R(t):   # rim radius in the direction t (radians from +s towards +v)
    return bs_wob(t) * BS_AX[0] * BS_AX[1] / math.hypot(BS_AX[1] * math.cos(t), BS_AX[0] * math.sin(t))
_rim_pts = [(BS_C[0] + bs_R(2 * math.pi * k / 72) * math.cos(2 * math.pi * k / 72), BS_C[1] + bs_R(2 * math.pi * k / 72) * math.sin(2 * math.pi * k / 72)) for k in range(72)]
BS_S0, BS_S1 = min(p[0] for p in _rim_pts), max(p[0] for p in _rim_pts)
BS_V0, BS_V1 = min(p[1] for p in _rim_pts), max(p[1] for p in _rim_pts)
BS_RIM = min(terrain_at(*p) for p in _rim_pts)
def basin_z(s, v):   # the basin surface, or None outside the rim
    ds, dv = s - BS_C[0], v - BS_C[1]; d = bs_R(math.atan2(dv, ds)) - math.hypot(ds, dv)
    return None if d <= 0 else max(BS_RIM - BS_D, BS_RIM - d / BS_SL)
def ground(s, v):    # the finished terrain outside the corridor (with the basin dug in)
    z = terrain_at(s, v); b = basin_z(s, v)
    return z if b is None else min(z, b)
# the permanent water level is set by the outlet invert, which must lie above the stream bed (0.15 m) with the pipe's fall
BS_ZST = terrain_at(STREAM[0], BS_C[1]) - STREAM[2]
BS_ZW = max(BS_RIM - BS_D + 0.90, BS_ZST + 0.15 + 0.25)
BS_EXTRA = [x + 0.0 for x in range(int(BS_S0) - 2, int(BS_S1) + 3) if x % STEP]   # 1 m stations over the basin for its curved edge

# ------------------------------------------------------------------ meshes
BS_INLETS = []   # (station, offset, z) where well outlet pipes end in the basin
stations = sorted(set([i * STEP for i in range(int(TOTAL1 / STEP))] + BS_EXTRA + [TOTAL1, BR_S0, BR_S1, BR_S0 - LOZ, BR_S1 + LOZ, BR_S0 - FILTER_W, BR_S1 + FILTER_W, 198.0, 212.0]))
frames = [frame(basis1, s) for s in stations]
secs = [section(s, lambda v, s=s: terrain_at(s, v)) for s in stations]

# ------------------------------------------------------------------ the cutting at the far end (sheet pile walls)
# Where the hill rises above the formation the embankment ends and the railway runs between two anchored sheet
# pile walls (AZ 26-700, assumed) 1.50 m beyond the cable bench edges, down to the bottom of the sub-ballast.
# Between the sub-ballast and the walls: drainage gravel with a perforated drain pipe falling >= 2 permille back to
# the start of the cutting, where it runs into a well at the end of the track ditch.
SP_GAP, SP_H, SP_W, SP_T = 1.50, 0.43, 1.26, 0.012   # wall axis beyond the cable bench edge; pile depth, double pile width, steel thickness
def fill_ok(k):   # the embankment still stands on the terrain at both toes of the fill
    sc, s_ = secs[k], stations[k]
    return all(terrain_at(s_, p[0]) < p[1] - 0.10 for p in (sc['emb'][0], sc['emb'][2]))
K_C = next(k for k in range(len(stations)) if stations[k] > HILL_S0 and not fill_ok(k))   # first station without fill
CUT = list(range(K_C - 1, len(stations)))                                               # the walls start at the last fill station
FILL_N = K_C                                                                            # stations 0 .. K_C-1 have the embankment and ditches
def zsub(k, v):   # bottom of the sub-ballast (the excavation bottom) at v, out to the cable bench edges
    el, er = secs[k]['edges']
    return secs[k]['zp'](min(el, max(er, v))) - UT1 - UT2
cutw = {}
for side, sg in (('left', 1), ('right', -1)):
    edge = lambda k: secs[k]['edges'][0 if sg > 0 else 1]
    v_w = edge(CUT[-1]) + sg * SP_GAP
    v_face = v_w - sg * SP_H / 2
    zs_ = [zsub(CUT[0] + j, edge(k)) for j, k in enumerate(CUT)]
    zd = [0.0] * len(CUT); zd[-1] = zs_[-1] - 0.20
    for j in range(len(CUT) - 2, -1, -1):      # the drain falls >= 2 permille towards the start of the cutting
        zd[j] = min(zs_[j] - 0.20, zd[j + 1] - 0.002 * (stations[CUT[j + 1]] - stations[CUT[j]]))
    ztr = [min(a - 0.05, b - 0.15) for a, b in zip(zs_, zd)]        # trench bottom under the gravel at the wall
    T = [terrain_at(stations[k], v_face) for k in CUT]
    cutw[side] = {'sg': sg, 'v_w': v_w, 'v_face': v_face, 'zsub': zs_, 'zd': zd, 'ztr': ztr, 'T': T, 'edge': [edge(k) for k in CUT]}
def cut_prof(k, side):   # the excavation at the wall, ordered like a ditch profile (inner top, inner bottom, outer bottom, outer top)
    c = cutw[side]; j = k - CUT[0]; sg = c['sg']
    v0 = c['edge'][j] + sg * EMB * (UT1 + UT2)
    return [(v0, c['zsub'][j]), (v0, c['ztr'][j]), (c['v_face'], c['ztr'][j]), (c['v_face'], max(c['T'][j], c['ztr'][j] + 0.05))]
print(f'cutting: walls from {START_STATION + stations[CUT[0]]:.0f} to {START_STATION + stations[CUT[-1]]:.0f}, retained height up to',
      round(max(max(t - z for t, z in zip(c['T'], c['ztr'])) for c in cutw.values()), 2), 'm')

def world(fr, v, z):
    px, py, tx, ty = fr
    return (px - ty * v, py + tx * v, z)

def ear_clip(poly):
    """Triangles (index triples) of a simple polygon in 2D, any orientation."""
    n = len(poly)
    area = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)) / 2
    idx = list(range(n)) if area > 0 else list(range(n))[::-1]
    cross = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    def inside(p, a, b, c):
        return cross(a, b, p) >= 0 and cross(b, c, p) >= 0 and cross(c, a, p) >= 0
    tris = []
    guard = 0
    while len(idx) > 3 and guard < 1000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if cross(a, b, c) <= 1e-12: continue
            if any(inside(poly[j], a, b, c) for j in idx if j not in (i0, i1, i2)): continue
            tris.append((i0, i1, i2)); idx.pop(k); break
    tris += [(idx[0], idx[k], idx[k + 1]) for k in range(1, len(idx) - 1)]   # what is left (degenerate): a fan
    return tris

SPLIT = {'ballast', 'bal_up1', 'bal_up2', 'bal_lo', 'emb', 'muld_l', 'muld_r'}                                                                   # interrupted by the bridge
CUT_F = {'emb', 'muld_l', 'muld_r'}
SPLIT_F = {'sub1', 'sub2', 'ctl_body', 'ctl_lid', 'ctr_body', 'ctr_lid'}                      # stop at the filter behind the abutments
def sweep(key):
    pts, tris = [], []
    n = len(secs[0][key])
    idx = list(range(len(stations)))
    g = FILTER_W if key in SPLIT_F else 0.0
    runs = [[i for i in idx if stations[i] <= BR_S0 - g + 1e-9], [i for i in idx if stations[i] >= BR_S1 + g - 1e-9]] if key in SPLIT | SPLIT_F else [idx]
    if key in CUT_F: runs = [[i for i in r if i < FILL_N] for r in runs]   # the embankment ends where the cutting begins
    for run_ in runs:
        o = len(pts)
        for i in run_:
            for v, z in secs[i][key]:
                pts.append(world(frames[i], v, z))
        for r in range(len(run_) - 1):
            a0, b0 = o + r * n, o + (r + 1) * n
            for j in range(n):
                j2 = (j + 1) % n
                tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
        last = o + (len(run_) - 1) * n
        for a, b, c in ear_clip(secs[run_[0]][key]): tris.append((o + c, o + b, o + a))
        for a, b, c in ear_clip(secs[run_[-1]][key]): tris.append((last + a, last + b, last + c))
    return pts, tris

def mesh_shape(pts, tris, closed=True):
    pl = f.createIfcCartesianPointList3D([tuple(float(c) for c in p) for p in pts])
    fs = f.createIfcTriangulatedFaceSet(pl, None, closed, [(a + 1, b + 1, c + 1) for a, b, c in tris], None)
    return f.createIfcShapeRepresentation(body, 'Body', 'Tessellation', [fs])

def style(name, rgb):
    st = run('style.add_style', name=name)
    run('style.add_surface_style', style=st, ifc_class='IfcSurfaceStyleShading', attributes={'SurfaceColour': {'Name': None, 'Red': rgb[0], 'Green': rgb[1], 'Blue': rgb[2]}, 'Transparency': 0.0})
    return st

def w3(fr, v, a, z):   # section frame -> world, a along the track
    px, py, tx, ty = fr
    return (px - ty * v + tx * a, py + tx * v + ty * a, z)

def cyl(p0, p1, r, n=8):
    ax = [p1[i] - p0[i] for i in range(3)]; L = math.sqrt(sum(x * x for x in ax)) or 1e-9
    ax = [x / L for x in ax]
    ref = (0, 0, 1) if abs(ax[2]) < 0.9 else (1, 0, 0)
    u = [ax[1] * ref[2] - ax[2] * ref[1], ax[2] * ref[0] - ax[0] * ref[2], ax[0] * ref[1] - ax[1] * ref[0]]
    lu = math.sqrt(sum(x * x for x in u)); u = [x / lu for x in u]
    w = [ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]]
    pts = []
    for p in (p0, p1):
        for k in range(n):
            a = 2 * math.pi * k / n
            pts.append(tuple(p[i] + r * (math.cos(a) * u[i] + math.sin(a) * w[i]) for i in range(3)))
    tris = []
    for k in range(n):
        k2 = (k + 1) % n
        tris += [(k, k2, k2 + n), (k, k2 + n, k + n)]
    for k in range(1, n - 1): tris += [(0, k + 1, k), (n, n + k, n + k + 1)]
    return pts, tris

def merge(*meshes):
    P, T = [], []
    for p, t in meshes:
        o = len(P); P += list(p); T += [(a + o, b + o, c + o) for a, b, c in t]
    return P, T

def prism(poly, z0, z1, fr, v0, a0=0.0):
    n = len(poly)
    pts = [w3(fr, v0 + v, a0 + a, z0) for v, a in poly] + [w3(fr, v0 + v, a0 + a, z1) for v, a in poly]
    tris = []
    for k in range(n):
        k2 = (k + 1) % n
        tris += [(k, k2, k2 + n), (k, k2 + n, k + n)]
    for a, b, c in ear_clip(poly): tris += [(c, b, a), (a + n, b + n, c + n)]
    return pts, tris

def gloft(key, sts, frs, secs_):
    # a solid through the section polygons secs_[i][key] at stations sts with frames frs (constant point count)
    pts, tris = [], []
    n = len(secs_[0][key])
    for fr, sc in zip(frs, secs_):
        for v, z in sc[key]: pts.append(world(fr, v, z))
    for i in range(len(sts) - 1):
        a0, b0 = i * n, (i + 1) * n
        for j in range(n):
            j2 = (j + 1) % n
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = (len(sts) - 1) * n
    for a, b, c in ear_clip(secs_[0][key]): tris.append((c, b, a))
    for a, b, c in ear_clip(secs_[-1][key]): tris.append((last + a, last + b, last + c))
    return pts, tris

FAG = {}            # discipline -> elements (each becomes an IFC file of its own)
CUR = ['02-Spor']
def fagtag(el, fag=None):
    FAG.setdefault(fag or CUR[0], []).append(el)
    return el

def element(cls, name, mesh, container, st, predefined=None, object_type=None, closed=True, psets=None):
    el = run('root.create_entity', ifc_class=cls, name=name, predefined_type=predefined)
    if object_type: el.ObjectType = object_type
    run('geometry.edit_object_placement', product=el)
    pts, tris = sweep(mesh) if isinstance(mesh, str) else mesh
    rep = mesh_shape(pts, tris, closed)
    run('geometry.assign_representation', product=el, representation=rep)
    run('style.assign_representation_styles', shape_representation=rep, styles=[st])
    if container is not None:   # a surface feature adheres to its element instead (IfcFeatureElement.NotContained)
        run('spatial.assign_container', products=[el], relating_structure=container)
    for pname, props in (psets or {}).items():
        ps = run('pset.add_pset', product=el, name=pname)
        run('pset.edit_pset', pset=ps, properties=props)
    return fagtag(el)

bn = {'Standard': 'Banedanmark BN1-6-7 (01.04.2023), section 15.1, figures 15.1-2 and 15.1-3', 'Speed': f'{V} km/h (160 < V <= 200)', 'TrackSpacing_fs': FS}
CUR[0] = '02-Spor'
st_bal = style('Ballast', (0.55, 0.55, 0.53)); st_bal_lo = style('Ballast, lower layer', (0.48, 0.48, 0.46))
bal_ps = {**bn, 'Bsk': BSK, 'SlopeRatio_a': A_BAL, 'Bt': BT, 'SplitPlane': f'Parallel to SO, {BAL_CUT * 100:.0f} cm below the sleeper soffit'}
for k_, key in ((1, 'bal_up1'), (2, 'bal_up2')):
    element('IfcCourse', f'Ballast track {k_}, upper layer (sleeper layer, to {BAL_CUT * 100:.0f} cm below the sleepers)', key, part_sub, st_bal, 'BALLASTBED', psets={'Vispecta_BN1-6-7': bal_ps})
element('IfcCourse', 'Ballast, lower layer (below the split plane)', 'bal_lo', part_sub, st_bal_lo, 'BALLASTBED', psets={'Vispecta_BN1-6-7': bal_ps})
CUR[0] = '03-Jord'
element('IfcCourse', 'Sub-ballast – stable gravel (0.20 m)', 'sub1', part_sub, style('Stable gravel', (0.80, 0.70, 0.50)), 'USERDEFINED', 'SUBBALLAST',
        psets={'Vispecta_BN1-6-7': {**bn, 'Layer': 'Top layer, stable gravel', 'Thickness': UT1, 'Pb': PB, 'CableBench': KB, 'Xp': '40 o/oo to both sides'}})
element('IfcCourse', 'Sub-ballast – sub-base of sand and gravel (0.20 m)', 'sub2', part_sub, style('Sub-base', (0.88, 0.80, 0.62)), 'USERDEFINED', 'SUBBALLAST',
        psets={'Vispecta_BN1-6-7': {**bn, 'Layer': 'Bottom layer, sub-base of sand and gravel', 'Thickness': UT2, 'Xrp': '40 o/oo to both sides'}})
element('IfcEarthworksFill', 'Embankment', 'emb', part_sub, style('Embankment', (0.55, 0.45, 0.33)), 'EMBANKMENT',
        psets={'Vispecta_BN1-6-7': {**bn, 'SideSlope': 'Assumed 1:2'}})
st_muld = style('Topsoil', (0.36, 0.27, 0.18))
for side, key in (('left', 'muld_l'), ('right', 'muld_r')):
    element('IfcEarthworksFill', f'Topsoil 0.20 m on the embankment slope, {side}', key, part_sub, st_muld, 'SLOPEFILL',
            psets={'Vispecta_Earthworks': {'Material': 'Topsoil (re-laid)', 'Thickness': MT, 'Note': 'Topsoil stripped under the embankment and re-laid on the slopes'}})
CUR[0] = '02-Spor'
rail_style = style('Rail 60E1', (0.35, 0.33, 0.32))
for k, part in ((1, part_t1), (2, part_t2)):
    for side, key in (('left', f'rail{k}l'), ('right', f'rail{k}r')):
        element('IfcRail', f'Track {k}, {side} rail (60E1, continuous welded)', key, part, rail_style, 'RAIL',
                psets={'Vispecta_Track': {'Profile': '60E1 (EN 13674-1)', 'RailInclination': '1:40', 'SteelGrade': 'R260 (assumed)', 'ContinuousWelded': True}})

# ------------------------------------------------------------------ cable troughs (BN1-13-4)
CUR[0] = '07-El-og-kabler'
ct_style = style('Cable trough (concrete)', (0.72, 0.72, 0.70))
lid_style = style('Cable trough lid', (0.60, 0.60, 0.58))
bn13 = {'Standard': 'Banedanmark BN1-13-4 (23.07.2024), section 12.7.1, table 12.7-1', 'Type': 'Cable trough over ground, concrete with lid',
        'Width': CT_W, 'Height': CT_H, 'DistanceToNearestRail': round(CT_IN - RHD / 2 - RAIL_FOOT, 3), 'DistanceMeasuredFrom': 'Outer edge of the rail foot', 'RequiredDistanceToRail_V_over_120': 3.25,
        'DistanceToTrackCentre': CT_IN, 'RequiredDistanceToTrackCentre': 2.50, 'MaxHeightAboveGround': 0.20,
        'Location': 'Outside the planum width Pb (BN1-6-7) on the cable bench, set 0.15 m into the stable gravel'}
def merged(*keys):
    pts, tris = [], []
    for k in keys:
        p2, t2 = sweep(k)
        o = len(pts); pts += p2; tris += [(a + o, b + o, c + o) for a, b, c in t2]
    return pts, tris
for side, keys, d in (('left (by track 1)', ('ctl_body', 'ctl_lid'), 'left'), ('right (by track 2)', ('ctr_body', 'ctr_lid'), 'right')):
    ab, al_ = keys
    el = element('IfcCableCarrierSegment', f'Cable trough {side}, concrete 360×300 mm with lid', merged(ab), part_cable, ct_style, 'CABLETRUNKINGSEGMENT',
                 psets={'Vispecta_BN1-13-4': {**bn13, 'Side': d}})
    element('IfcCableCarrierSegment', f'Cable trough {side}, lid', merged(al_), part_cable, lid_style, 'CABLETRUNKINGSEGMENT')
ck = [sec['ct_check'] for sec in secs]
print('cable troughs: from the outer edge of the outer rails', round(ck[0][0] - (TRACKS[0] + RHD / 2 + RAIL_FOOT), 3), round((TRACKS[1] - RHD / 2 - RAIL_FOOT) - ck[0][2], 3), '| from the track centres', round(ck[0][0] - TRACKS[0], 3), round(TRACKS[1] - ck[0][2], 3),
      '| outside the planum by', round(ck[0][0] - ck[0][6], 3), round(ck[0][7] - ck[0][2], 3),
      '| highest above the banket', round(max(max(c[4], c[5]) for c in ck), 3), 'm')

# ------------------------------------------------------------------ ditches (BN1-11-1, Bilag 1.1)
CUR[0] = '04-Afvanding'
def design_bottom(ss, z0):
    """Ditch bottom: as shallow as allowed (<= z0) and falling >= FALL_MIN towards the low points of z0."""
    n = len(z0)
    lows = [i for i in range(n) if (i == 0 or z0[i] <= z0[i - 1]) and (i == n - 1 or z0[i] <= z0[i + 1])]
    zb = [None] * n
    def walk(i0, i1):   # from a high point i0 down to a low point i1
        st = 1 if i1 > i0 else -1
        zb[i0] = z0[i0] if zb[i0] is None else min(zb[i0], z0[i0])
        for i in range(i0 + st, i1 + st, st):
            v = min(z0[i], zb[i - st] - FALL_MIN * abs(ss[i] - ss[i - st]))
            zb[i] = v if zb[i] is None else min(zb[i], v)
    bounds = ([0] if lows[0] != 0 else []) + lows + ([n - 1] if lows[-1] != n - 1 else [])
    for a, b in zip(bounds, bounds[1:]):
        if a in lows and b in lows:
            h = max(range(a, b + 1), key=lambda i: z0[i]); walk(h, a); walk(h, b)
        elif a in lows: walk(b, a)      # the end b is a high point
        else: walk(a, b)                # the start a is a high point
    return zb, [i for i in lows if 0 < i < n - 1]

ditch = {}
for side, key, sg in (('left', 'toe_l', 1), ('right', 'toe_r', -1)):
    v1 = [sec[key][0] + sg * GB for sec in secs[:FILL_N]]
    zt = [terrain_at(s, v) for s, v in zip(stations, v1)]
    z0 = [z - D_DITCH for z in zt]
    z0[-1] = min(z0[-1], cutw[side]['zd'][0] - 0.10)    # the ditch ends in the well that takes the drain of the cutting
    zb, lows = design_bottom(stations[:FILL_N], z0)
    lows = lows + [FILL_N - 1]
    profs = []
    for s, a, ztop, b in zip(stations, v1, zt, zb):
        zt0, k = terrain_at(s, 0.0), terrain_at(s, 1.0) - terrain_at(s, 0.0)
        vib = a + sg * A_DITCH * (ztop - b)
        vob = vib + sg * B_DITCH
        vot = (zt0 - b + sg * vob / A_DITCH) / (sg / A_DITCH - k)
        profs.append([(a, ztop), (vib, b), (vob, b), (vot, zt0 + k * vot)])
    profs += [cut_prof(k_, side) for k_ in range(FILL_N, len(stations))]   # the cutting: the excavation at the wall
    ditch[side] = {'prof': profs, 'zb': zb, 'lows': lows, 'depth': [z - b for z, b in zip(zt, zb)]}
    falls = [abs(zb[i + 1] - zb[i]) / (stations[i + 1] - stations[i]) for i in range(len(zb) - 1)]
    print(f'ditch {side}: depth {min(ditch[side]["depth"]):.3f}–{max(ditch[side]["depth"]):.3f} m, smallest fall {min(falls) * 1000:.2f} permille, '
          f'low points (wells) at', [round(START_STATION + stations[i]) for i in lows])

dstyle = style('Ditch (excavation)', (0.45, 0.62, 0.78))
bn11 = {'Standard': 'Banedanmark BN1-11-1 (01.10.2006), section 12.1 and Bilag 1.1 (new works in fill)', 'BottomWidth_min': B_DITCH,
        'Depth_min': D_DITCH, 'SideSlope': '1:1.5', 'LongitudinalFall_min': '2 o/oo', 'DitchBench': GB,
        'Outlet': 'Well min. ø300 mm with sand trap and domed grating at the low points'}
cut_els = []
for side, name in (('left', 'Track ditch left'), ('right', 'Track ditch right')):
    d = ditch[side]
    pts, tris = [], []
    for fr, pr in zip(frames[:FILL_N], d['prof'][:FILL_N]):
        for v, z in pr: pts.append(world(fr, v, z))
    n = 4
    for i in range(FILL_N - 1):
        a0, b0 = i * n, (i + 1) * n
        for j in range(n):
            j2 = (j + 1) % n
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = (FILL_N - 1) * n
    ends = [(0, 1, 2), (0, 2, 3)]
    for a, b, c in ends: tris.append((c, b, a)); tris.append((last + a, last + b, last + c))
    # the solid's orientation does not matter for viewing; IfcEarthworksCut is the excavated volume
    falls = [abs(d['zb'][i + 1] - d['zb'][i]) / (stations[i + 1] - stations[i]) for i in range(FILL_N - 1)]
    el = cut_els.append(None) or element('IfcEarthworksElement', f'{name} (bottom 0.35 m, slopes 1:1.5)', (pts, tris), part_drain, dstyle, None, 'TRACKDITCH',
                 psets={'Vispecta_BN1-11-1': {**bn11, 'Depth_min_model': round(min(d['depth']), 3), 'Depth_max_model': round(max(d['depth']), 3),
                                              'LongitudinalFall_min_model_permille': round(min(falls) * 1000, 2), 'NumberOfWells': len(d['lows'])}})
    cut_els[-1] = el
    # outlet wells at the low points
    wstyle = style('Well (PE/concrete)', (0.30, 0.30, 0.32))
    sgn = 1 if side == 'left' else -1
    for i in d['lows']:
        if abs(stations[i] - STREAM[0]) < 12:
            continue                                   # the ditch runs into the stream here (lined outlet below)
        fr, pr = frames[i], d['prof'][i]
        vc, zc = (pr[1][0] + pr[2][0]) / 2, pr[1][1]
        px, py = world(fr, vc, 0)[:2]
        m = 16
        ring = [(px + WELL_D / 2 * math.cos(2 * math.pi * k / m), py + WELL_D / 2 * math.sin(2 * math.pi * k / m)) for k in range(m)]
        wp = [(x, y, zc) for x, y in ring] + [(x, y, zc - WELL_H) for x, y in ring]
        wt = []
        for k in range(m):
            k2 = (k + 1) % m
            wt += [(k, k + m, k2 + m), (k, k2 + m, k2)]
        for k in range(1, m - 1): wt += [(0, k, k + 1), (m, m + k + 1, m + k)]
        element('IfcDistributionChamberElement', f'Well {name.split()[-1]} st. {START_STATION + stations[i]:.0f} (ø315 with sand trap)', (wp, wt), part_drain, wstyle, 'SUMP',
                psets={'Vispecta_BN1-11-1': {'Standard': 'Banedanmark BN1-11-1, section 12.1', 'InnerDiameter_mm': 315, 'SandTrap': True,
                                             'Grating': 'Domed, bar spacing 25–50 mm', 'Station': round(START_STATION + stations[i], 1)}})
        # outlet pipe (PVC ø200) from the well, 12 m out at right angles with a fall of 5 permille, to the recipient (field drain)
        z_in = zc - WELL_H + 0.25
        v_end = pr[3][0] + sgn * 12.0; into_basin = False
        if side == 'right' and BS_S0 < stations[i] < BS_S1:
            for j in range(1, 80):   # march out until the pipe meets the basin slope
                v_ = pr[3][0] - 0.5 * j; zb_ = basin_z(stations[i], v_)
                if zb_ is not None and zb_ <= z_in - 0.005 * abs(v_ - vc) + 0.10:
                    v_end, into_basin = v_ - 0.3, True; BS_INLETS.append((stations[i], v_end, zb_)); break
        L_ = abs(v_end - vc)
        element('IfcPipeSegment', f'Outlet pipe ø200 from the well at st. {START_STATION + stations[i]:.0f} to the receiving water', cyl(w3(fr, vc, 0, z_in), w3(fr, v_end, 0, z_in - 0.005 * L_), 0.1, 10),
                part_drain, style('Outlet pipe (PVC)', (0.72, 0.40, 0.22)), 'RIGIDSEGMENT',
                psets={'Vispecta_BN1-11-1': {'Dimension': 'PVC ø200', 'Fall': '5 o/oo', 'Outfall': 'Stormwater basin' if into_basin else 'Receiving water (field drain), outside the model'}})
    # lining where the ditch runs into the stream: concrete slabs 500 x 500 x 50 on 100 mm cement-bound gravel (BN1-11-1, 12.1)
    idx = [k for k, x in enumerate(stations) if BR_S0 <= x <= BR_S1]
    def lining(pr, t):
        top = pr
        bot = [(v, z - t) for v, z in top]
        return top + bot[::-1]
    sts_ = [stations[k] for k in idx]; frs_ = [frames[k] for k in idx]
    element('IfcCovering', f'{name}: outlet to the stream, concrete slab lining', gloft('p', sts_, frs_, [{'p': lining(d['prof'][k], 0.15)} for k in idx]),
            part_drain, style('Concrete slabs', (0.70, 0.70, 0.68)), 'CLADDING',
            psets={'Vispecta_BN1-11-1': {'Standard': 'BN1-11-1 section 12.1 (larger inflow: ditch sides and bottom are lined)', 'Slabs': '500 x 500 x 50 mm',
                                         'Bedding': '100 mm cement-bound gravel'}})

# ------------------------------------------------------------------ terrain with the ditches cut in
CUR[0] = '08-Terraen'
vs = sorted(set([VR + i * 5.0 - 55.0 for i in range(23)] + [math.floor(BS_V0) + i * 1.0 for i in range(int(BS_V1 - BS_V0) + 3)]))
L_in = min(p[0][0] for p in ditch['left']['prof']); L_out = max(p[3][0] for p in ditch['left']['prof'])
R_in = max(p[0][0] for p in ditch['right']['prof']); R_out = min(p[3][0] for p in ditch['right']['prof'])
far_l = [v for v in sorted(vs, reverse=True) if v > L_out + 0.5]
mid = [v for v in sorted(vs, reverse=True) if R_in + 0.5 < v < L_in - 0.5]
far_r = [v for v in sorted(vs, reverse=True) if v < R_out - 0.5]
tp, tt = [], []
terrain_rows = []   # (v, z) per station, also the top of the ground model
for k, (fr, s) in enumerate(zip(frames, stations)):
    row = [(v, ground(s, v)) for v in far_l] + ditch['left']['prof'][k][::-1] + [(v, min(terrain_at(s, v), zsub(k, v))) for v in mid] \
        + ditch['right']['prof'][k] + [(v, ground(s, v)) for v in far_r]
    terrain_rows.append(row)
    for v, z in row: tp.append(world(fr, v, z))
nv = len(far_l) + len(mid) + len(far_r) + 8
for r in range(len(stations) - 1):
    for c in range(nv - 1):
        a0, b0 = r * nv + c, (r + 1) * nv + c
        tt += [(a0, a0 + 1, b0 + 1), (a0, b0 + 1, b0)]
terrain = element('IfcGeographicElement', 'Terrain (with ditches)', (tp, tt), site, style('Terrain', (0.55, 0.68, 0.45)), 'TERRAIN', closed=False)
# the ditches are excavations in the terrain (IfcEarthworksCut voids the terrain); the terrain surface already has them cut in



# ------------------------------------------------------------------ overhead contact line (Sicat SX)
CUR[0] = '06-Koereledning'
# Sources: BN1-214-3 KI-Sicat (04.02.2026): Sicat SX, 25 kV 50 Hz with AT supply; components mast,
# K-ophæng, bæretov, køretråd, isolators (Bilag 1.1). BN1-6-7 note 1 to figure 15.1-3: mast foundations
# >= 2.70 m from the track centre. BN1-13-4 12.7.1: the cable trough stays clear (4.10 m).
# Assumed (FKI/BN1-105/106 and the Sicat SX design rules are not public): contact wire height 5.50 m
# above SO, system height 1.60 m, stagger +-0.20 m plus the half versine in curves, spans of about
# 60 m, mast face 3.30 m from the track centre, HE 260 B mast, precast concrete foundation 0.90 x 4.0 m.
CW_H, SYS_H, STAG, SPAN_MAX = 5.50, 1.60, 0.20, 60.0
MAST_FACE, MAST_B, MAST_TOP = 3.30, 0.26, 0.85          # mast face from the track centre, HE 260 B, top above the messenger
FND_D, FND_L, FND_UP = 0.90, 4.00, 0.15                 # foundation diameter, length, top above the banket
SAG, DROP_FIRST, DROP_MAX = 0.65, 4.5, 6.5              # messenger sag at midspan, first dropper, dropper spacing
R_CW, R_MW, R_DR, R_TUBE, R_INS = 0.006, 0.007, 0.0025, 0.030, 0.060

def track_pt(s, c, u, d):
    """Point in the section at s: track centre c (lateral), u along the SO plane (right +), d below it."""
    z_low = height(s); D = cant(s); t = math.asin(D / RHD)
    e = (-math.cos(t), math.sin(t)); nrm = (math.sin(t), math.cos(t))
    C = (c + RHD / 2 + e[0] * RHD / 2, z_low + e[1] * RHD / 2)
    return (C[0] + e[0] * u - nrm[0] * d, C[1] + e[1] * u - nrm[1] * d)

def curvature(s):
    acc = 0.0
    for kind, L, r0, r1 in segs1:
        if s <= acc + L + 1e-9:
            x = s - acc
            return curv(r0) + (curv(r1) - curv(r0)) * x / L
        acc += L
    return 0.0

def w3(fr, v, a, z):   # section frame -> world, a along the track
    px, py, tx, ty = fr
    return (px - ty * v + tx * a, py + tx * v + ty * a, z)

def cyl(p0, p1, r, n=8):
    """Closed cylinder between two 3D points."""
    ax = [p1[i] - p0[i] for i in range(3)]; L = math.sqrt(sum(x * x for x in ax)) or 1e-9
    ax = [x / L for x in ax]
    ref = (0, 0, 1) if abs(ax[2]) < 0.9 else (1, 0, 0)
    u = [ax[1] * ref[2] - ax[2] * ref[1], ax[2] * ref[0] - ax[0] * ref[2], ax[0] * ref[1] - ax[1] * ref[0]]
    lu = math.sqrt(sum(x * x for x in u)); u = [x / lu for x in u]
    w = [ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]]
    pts = []
    for p in (p0, p1):
        for k in range(n):
            a = 2 * math.pi * k / n
            pts.append(tuple(p[i] + r * (math.cos(a) * u[i] + math.sin(a) * w[i]) for i in range(3)))
    tris = []
    for k in range(n):
        k2 = (k + 1) % n
        tris += [(k, k2, k2 + n), (k, k2 + n, k + n)]
    for k in range(1, n - 1): tris += [(0, k + 1, k), (n, n + k, n + k + 1)]
    return pts, tris

def merge(*meshes):
    P, T = [], []
    for p, t in meshes:
        o = len(P); P += list(p); T += [(a + o, b + o, c + o) for a, b, c in t]
    return P, T

def prism(poly, z0, z1, fr, v0, a0=0.0):
    """Vertical prism of a plan polygon (v, a offsets) from z0 to z1 at (v0, a0) in the section frame."""
    n = len(poly)
    pts = [w3(fr, v0 + v, a0 + a, z0) for v, a in poly] + [w3(fr, v0 + v, a0 + a, z1) for v, a in poly]
    tris = []
    for k in range(n):
        k2 = (k + 1) % n
        tris += [(k, k2, k2 + n), (k, k2 + n, k + n)]
    for a, b, c in ear_clip(poly): tris += [(c, b, a), (a + n, b + n, c + n)]
    return pts, tris

def hprofile(b, tf=0.0175, tw=0.010):
    h = b / 2
    return [(-h, -h), (h, -h), (h, -h + tf), (tw / 2, -h + tf), (tw / 2, h - tf), (h, h - tf), (h, h), (-h, h), (-h, h - tf), (-tw / 2, h - tf), (-tw / 2, -h + tf), (-h, -h + tf)]

nsp = max(1, math.ceil(TOTAL1 / SPAN_MAX)); SPAN = TOTAL1 / nsp
mast_s = [i * SPAN for i in range(nsp + 1)]
st_fnd = style('Mast foundation (concrete)', (0.70, 0.70, 0.68))
st_mast = style('Mast (steel, brown)', (0.42, 0.24, 0.15))
st_tube = style('Cantilever (aluminium)', (0.78, 0.80, 0.82))
st_ins = style('Isolator', (0.55, 0.36, 0.25))
st_wire = style('Contact line (Cu)', (0.72, 0.45, 0.20))
ocs_ps = {'System': 'Siemens Sicat SX, 25 kV 50 Hz (AT feed)', 'Source': 'BN1-214-3 KI-Sicat (04.02.2026), Bilag 1.1; BN1-6-7 note 1 to figure 15.1-3',
          'Assumed': 'Contact wire height 5.50 m, system height 1.60 m, stagger ±0.20 m + half the versine in curves, spans about 60 m (FKI/BN1-105/106 not public)'}

def place(el, parts):
    run('aggregate.assign_object', relating_object=el, products=parts)

tracks = [(0, TRACKS[0], 1), (1, TRACKS[1], -1)]   # index, track centre, side of the masts (+1 left, -1 right)
supports = {0: [], 1: []}
checks = {'face': [], 'trough_gap': [], 'ballast_gap': []}
for i, s in enumerate(mast_s):
    fr = frame(basis1, s)
    kap = curvature(s)
    for k, c, side in tracks:
        alt = 1 if (i + k) % 2 == 0 else -1
        e_left = alt * STAG - kap * SPAN * SPAN / 16.0        # lateral position of the contact wire (left +)
        C = track_pt(s, c, -e_left, -CW_H)                   # contact wire at the support
        M = track_pt(s, c, -e_left, -(CW_H + SYS_H))         # messenger at the support
        supports[k].append((s, fr, C, M))
        # mast and foundation on the outer side of the track
        vm = c + side * (MAST_FACE + MAST_B / 2)
        sec = section(s, lambda v, s=s: terrain_at(s, v))
        # planum height: from sub1 polygon top edge (VR point is index of (VR, zp(VR)))
        vr_pt = [p for p in sec['sub1'] if abs(p[0] - VR) < 1e-9][0]
        z_ban = vr_pt[1] - XP * abs(vm - VR)
        # top of the foundation just above the ballast shoulder (sleeper top), at least FND_UP above the banket;
        # the ballast slope may be vertical against a mast foundation >= 2.70 m from the track centre (BN1-6-7 note 1)
        z_sl = track_pt(s, c, 0.0, RAIL_H + PAD)[1]
        z_ft = max(z_ban + FND_UP, z_sl + 0.05)
        fnd = prism([(FND_D / 2 * math.cos(2 * math.pi * q / 16), FND_D / 2 * math.sin(2 * math.pi * q / 16)) for q in range(16)], z_ft - FND_L, z_ft, fr, vm)
        z_top = M[1] + MAST_TOP
        mast = merge(prism(hprofile(MAST_B), z_ft + 0.04, z_top, fr, vm), prism([(-0.25, -0.25), (0.25, -0.25), (0.25, 0.25), (-0.25, 0.25)], z_ft, z_ft + 0.04, fr, vm))
        checks['face'].append(abs(vm - c) - MAST_B / 2)
        checks['trough_gap'].append(abs(c + side * (RHD / 2 + RAIL_FOOT + CT_RAIL) - c) and (CT_IN - (abs(vm - c) + FND_D / 2)))
        checks['ballast_gap'].append(abs(vm - c) - FND_D / 2)   # foundation face from the track centre (>= 2.70 m)
        tag = f'{START_STATION + s:.0f}'
        name = f'track {k + 1} st. {tag}'
        a_mast = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Mast {name}', predefined_type='MAST')
        run('geometry.edit_object_placement', product=a_mast)
        run('spatial.assign_container', products=[a_mast], relating_structure=part_ocs); fagtag(a_mast)
        f_el = element('IfcFooting', f'Mast foundation {name} (ø{FND_D * 1000:.0f} × {FND_L:.1f} m)', fnd, part_ocs, st_fnd, 'USERDEFINED', 'MASTFOUNDATION',
                       psets={'Vispecta_OverheadLine': {**ocs_ps, 'Station': round(START_STATION + s, 1), 'Track': k + 1}})
        m_el = element('IfcColumn', f'Mast {name} (HE 260 B)', mast, part_ocs, st_mast, 'USERDEFINED', 'MAST',
                       psets={'Vispecta_OverheadLine': {**ocs_ps, 'Station': round(START_STATION + s, 1), 'Track': k + 1,
                                                        'MastFaceToTrackCentre': MAST_FACE, 'HeightAboveFoundation': round(z_top - z_ft, 3)}})
        place(a_mast, [f_el, m_el])
        # K-ophæng: bærerør (top) to the messenger, stagrør (diagonal) from low on the mast, hængerør and styrearm to the contact wire
        vf = vm - side * MAST_B / 2                       # mast face towards the track
        ztop_att = M[1] + 0.25; zbot_att = C[1] + 0.35
        tw = side * -1                                    # direction from the mast towards the track
        m_end = (M[0] + tw * 0.30, M[1] - 0.03)          # the tube goes a little beyond the messenger
        st_end = (M[0] - tw * 0.60, M[1] + (ztop_att - M[1]) * 0.60 / max(0.1, abs(M[0] - vf)) )
        p = lambda v, z: w3(fr, v, 0.0, z)
        ins1_a, ins1_b = p(vf + tw * 0.15, ztop_att - 0.01), p(vf + tw * 0.75, ztop_att - (ztop_att - M[1]) * 0.6 / max(0.1, abs(M[0] - vf)))
        ins2_t = 0.60 / math.hypot(st_end[0] - vf, st_end[1] - zbot_att)
        ins2_a = p(vf + tw * 0.15 * (abs(st_end[0] - vf) / math.hypot(st_end[0] - vf, st_end[1] - zbot_att)), zbot_att)
        ins2_b = p(vf + (st_end[0] - vf) * ins2_t + tw * 0.0, zbot_att + (st_end[1] - zbot_att) * ins2_t)
        top_tube = cyl(ins1_b, p(*m_end), R_TUBE)
        stag = cyl(ins2_b, p(*st_end), R_TUBE * 0.9)
        # steady arm: from a point 1.10 m towards the mast, 0.12 m above the contact wire, to the contact wire
        sa_root = (C[0] - tw * 1.10, C[1] + 0.12)
        frac = (sa_root[0] - vf) / (st_end[0] - vf)
        z_stag = zbot_att + (st_end[1] - zbot_att) * frac
        hanger = cyl(p(sa_root[0], sa_root[1]), p(sa_root[0], z_stag), R_TUBE * 0.6)
        arm = cyl(p(*sa_root), p(C[0], C[1]), R_TUBE * 0.5)
        hook = cyl(p(M[0], M[1] - 0.02), p(M[0], M[1] + 0.06), R_TUBE * 0.5)
        a_k = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Cantilever {name}', predefined_type='SUPPORTINGASSEMBLY')
        run('geometry.edit_object_placement', product=a_k)
        run('spatial.assign_container', products=[a_k], relating_structure=part_ocs); fagtag(a_k)
        parts = [
            element('IfcMember', f'Bracket tube {name}', merge(top_tube, hook), part_ocs, st_tube, 'MEMBER'),
            element('IfcMember', f'Stay tube {name}', merge(stag, hanger), part_ocs, st_tube, 'STRUT'),
            element('IfcMember', f'Steady arm {name}', arm, part_ocs, st_tube, 'MEMBER',
                    psets={'Vispecta_OverheadLine': {'Stagger_left_positive': round(e_left, 3), 'ContactWireHeightAboveSO': CW_H}}),
            element('IfcDiscreteAccessory', f'Insulator bracket tube {name}', cyl(ins1_a, ins1_b, R_INS, 10), part_ocs, st_ins, 'INSULATOR'),
            element('IfcDiscreteAccessory', f'Insulator stay tube {name}', cyl(ins2_a, ins2_b, R_INS, 10), part_ocs, st_ins, 'INSULATOR'),
        ]
        place(a_k, parts)

# wires per span: contact wire (straight), messenger (parabola), droppers
dev = []
for k, c, side in tracks:
    sp = supports[k]
    for (s0, fr0, C0, M0), (s1, fr1, C1, M1) in zip(sp, sp[1:]):
        c0, c1 = w3(fr0, C0[0], 0, C0[1]), w3(fr1, C1[0], 0, C1[1])
        m0, m1 = w3(fr0, M0[0], 0, M0[1]), w3(fr1, M1[0], 0, M1[1])
        lerp = lambda a, b, t: tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
        msg = lambda t: (lambda q: (q[0], q[1], q[2] - 4 * SAG * t * (1 - t)))(lerp(m0, m1, t))
        mpts = [msg(q / 12) for q in range(13)]
        mw = merge(*[cyl(a, b, R_MW, 6) for a, b in zip(mpts, mpts[1:])])
        L = math.dist(c0[:2], c1[:2])
        nd = max(1, math.ceil((L - 2 * DROP_FIRST) / DROP_MAX))
        ts = [(DROP_FIRST + (L - 2 * DROP_FIRST) * q / nd) / L for q in range(nd + 1)]
        drops = merge(*[cyl(lerp(c0, c1, t), msg(t), R_DR, 5) for t in ts])
        tag = f'track {k + 1} st. {START_STATION + s0:.0f}–{START_STATION + s1:.0f}'
        element('IfcCableSegment', f'Contact wire {tag} (AC-120 CuAg)', cyl(c0, c1, R_CW, 6), part_ocs, st_wire, 'CONTACTWIRESEGMENT')
        element('IfcCableCarrierSegment', f'Messenger wire {tag} (Bz II 70)', mw, part_ocs, st_wire, 'CATENARYWIRE')
        element('IfcCableCarrierSegment', f'Droppers {tag} ({len(ts)} pcs.)', drops, part_ocs, st_wire, 'DROPPER')
        # lateral deviation of the contact wire from the track centre along the span (plan)
        for q in range(11):
            t = q / 10; sm = s0 + (s1 - s0) * t
            px, py, tx, ty = frame(basis1, sm)
            ax = track_pt(sm, c, 0.0, -CW_H)          # the pantograph axis at contact wire height (tilted with the cant)
            cx, cy = px - ty * ax[0], py + tx * ax[0]
            P = lerp(c0, c1, t)
            dev.append(abs((P[0] - cx) * (-ty) + (P[1] - cy) * tx))
print(f'OCS: {len(mast_s)} masts per track, span {SPAN:.2f} m, contact wire up to {max(dev):.3f} m from the track centre,'
      f' mast face {min(checks["face"]):.2f} m from the track centre, gap foundation-trough {min(checks["trough_gap"]):.2f} m,'
      f' foundation face {min(checks["ballast_gap"]):.2f} m from the track centre (>= 2.70)')



# ------------------------------------------------------------------ railway bridge (BN1-59-5, 11.2)
CUR[0] = '05-Bro'
# A 20 m concrete slab bridge on two abutment walls over a stream. Cross section without ballast
# walls (V = 180 > 160 km/h, note 11.2.1-5): inside of the railings >= 4.00 m from each track centre
# (free width 4.00 + 4.50 + 4.00 = 12.50 m), service passage 0.80 m on the edge beams, edge upstand
# 0.55 m above the protection concrete (h 300 + dh 200 on an electrified line + 50 tolerance), inner
# face of the upstand 1:5 and >= 2.20 m from the track centre (ballast cleaning machine), SO to top of
# deck >= 0.75 m + 0.05 m tolerance under every rail, continuous ballast (Bt >= 0.35 m, BN1-6-7) and
# >= 100 mm ballast over the whole deck, cross fall 25 permille to both sides, counter fall 110
# permille at the edge beams, longitudinal fall 10 permille. Waterproofing and protection concrete
# are part of the slab here. The cables go in the edge beams (not modelled) - the troughs stop.
vl_kb, vr_kb = TRACKS[0] + BR_KB_IN, TRACKS[1] - BR_KB_IN        # inner feet of the edge beams
vl_rail, vr_rail = TRACKS[0] + BR_FREE, TRACKS[1] - BR_FREE      # inside of the railings (ballast screen)
vl_out, vr_out = vl_rail + BR_OUT, vr_rail - BR_OUT
GUT = 0.30                                                        # gutter width with the counter fall
rails_v = [c + sg * RHD / 2 for c in TRACKS for sg in (-1, 1)]
def deck_top_vr(s):
    """Top of the deck at VR: as high as the clearance under the rails allows at the high end, 10 permille fall."""
    s_hi = BR_S1                                  # the deck rises 10 permille along the line, the track 5 permille: tightest at the far end
    zr = min(track_pt(s_hi, c, sg * RHD / 2, 0.0)[1] - BR_SO_DECK + BR_XF * abs(c + sg * RHD / 2 - VR) for c in TRACKS for sg in (-1, 1))
    return zr + BR_LF * (s - s_hi)
def deck_z(s, v):
    z0 = deck_top_vr(s) - BR_XF * abs(v - VR)
    # counter fall: the last GUT before the edge beam rises 110 permille
    for vk, sg in ((vl_kb, 1), (vr_kb, -1)):
        d = sg * (v - (vk - sg * GUT))
        if d > 0: z0 = deck_top_vr(s) - BR_XF * abs((vk - sg * GUT) - VR) + BR_CF * d - BR_XF * 0
    return z0
def br_section(s):
    """Deck slab, edge beams and ballast in the section at s."""
    zl_g, zr_g = deck_z(s, vl_kb - GUT), deck_z(s, vr_kb + GUT)
    zl_kb, zr_kb = deck_z(s, vl_kb), deck_z(s, vr_kb)
    z_vr = deck_z(s, VR)
    kt_l, kt_r = zl_kb + BR_KANT, zr_kb + BR_KANT                 # top of the edge beams
    soffit = z_vr - BR_SLAB
    LAY, TOP_T = 0.075, 0.070                                     # 5 mm waterproofing + 70 mm protection concrete on the slab
    deck_top = [(vl_kb, zl_kb), (vl_kb - GUT, zl_g), (VR, z_vr), (vr_kb + GUT, zr_g), (vr_kb, zr_kb)]
    topping = deck_top + [(v, z - TOP_T) for v, z in reversed(deck_top)]
    membrane = [(v, z - TOP_T) for v, z in deck_top] + [(v, z - LAY) for v, z in reversed(deck_top)]
    slab = [(vl_out, kt_l - 0.35), (vl_kb, zl_kb - LAY), (vl_kb - GUT, zl_g - LAY), (VR, z_vr - LAY), (vr_kb + GUT, zr_g - LAY), (vr_kb, zr_kb - LAY), (vr_out, kt_r - 0.35),
            (vr_out, kt_r - 0.85), (vr_kb + 0.6, soffit), (vl_kb - 0.6, soffit), (vl_out, kt_l - 0.85)][::-1]
    kb_l = [(vl_kb, zl_kb - LAY), (vl_out, kt_l - 0.35), (vl_out, kt_l), (vl_kb + BR_KANT / 5, kt_l), (vl_kb, zl_kb)]
    kb_r = [(vr_kb, zr_kb - LAY), (vr_kb, zr_kb), (vr_kb - BR_KANT / 5, kt_r), (vr_out, kt_r), (vr_out, kt_r - 0.35)]
    # ballast: the track ballast down to a 100 mm layer that covers the deck between the edge beams
    sec = section(s, lambda v, s=s: terrain_at(s, v))
    top = sec['ballast'][:5]                                     # o_l, i_1, vee, i_2, o_r
    def toe(pt, side):   # slope 1:1.5 from pt down to the 100 mm layer on the deck (falling BR_XF outwards)
        sg = 1 if side > 0 else -1
        a0 = z_vr + 0.10
        vv = (pt[1] + side * pt[0] / A_BAL - a0 - BR_XF * sg * VR) / (side / A_BAL - BR_XF * sg)
        return (vv, a0 - BR_XF * abs(vv - VR))
    tl, tr = toe(top[0], 1), toe(top[4], -1)
    bal = top + [tr, (vr_kb + GUT, zr_g + 0.10), (vr_kb - 0.02, zr_kb + 0.10), (vr_kb, zr_kb), (vr_kb + GUT, zr_g), (VR, z_vr),
                 (vl_kb - GUT, zl_g), (vl_kb, zl_kb), (vl_kb + 0.02, zl_kb + 0.10), (vl_kb - GUT, zl_g + 0.10), tl]
    return {'slab': slab, 'kb_l': kb_l, 'kb_r': kb_r, 'bal': bal, 'topping': topping, 'membrane': membrane, 'soffit': soffit, 'kt': (kt_l, kt_r), 'sec': sec}

br_st = [BR_S0 + i * 1.0 for i in range(int(BR_S1 - BR_S0) + 1)]
br_fr = [frame(basis1, x) for x in br_st]
br_secs = [br_section(x) for x in br_st]
def loft(key, sts=br_st, frs=br_fr, secs_=br_secs):
    pts, tris = [], []
    n = len(secs_[0][key])
    for fr, sc in zip(frs, secs_):
        for v, z in sc[key]: pts.append(world(fr, v, z))
    for i in range(len(sts) - 1):
        a0, b0 = i * n, (i + 1) * n
        for j in range(n):
            j2 = (j + 1) % n
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = (len(sts) - 1) * n
    for a, b, c in ear_clip(secs_[0][key]): tris.append((c, b, a))
    for a, b, c in ear_clip(secs_[-1][key]): tris.append((last + a, last + b, last + c))
    return pts, tris

bridge_fac = run('root.create_entity', ifc_class='IfcBridge', name='Railway bridge over a stream, 12+195–12+215', predefined_type='SLAB_BRIDGE')
br_super = run('root.create_entity', ifc_class='IfcBridgePart', name='Superstructure (deck)', predefined_type='SUPERSTRUCTURE')
br_sub = run('root.create_entity', ifc_class='IfcBridgePart', name='Substructure (abutments)', predefined_type='SUBSTRUCTURE')
for bp_ in (br_super, br_sub): bp_.UsageType = 'LONGITUDINAL'
run('aggregate.assign_object', relating_object=site, products=[bridge_fac])
run('aggregate.assign_object', relating_object=bridge_fac, products=[br_super, br_sub])
for p_ in (bridge_fac, br_super, br_sub): run('geometry.edit_object_placement', product=p_)
bn59 = {'Standard': 'Banedanmark BN1-59-5 (20.11.2024), section 11.2', 'FreeWidth': round(vl_rail - vr_rail, 3), 'RequiredFreeWidth': 4.0 + FS + 4.0,
        'TrackCentreToRailingInside': BR_FREE, 'ServicePassage': BR_PASS, 'EdgeUpstand': BR_KANT, 'RequiredEdgeUpstand': '300 + 200 mm (+ tolerance)',
        'SOToTopOfDeck_min': BR_SO_DECK, 'CrossFall': '25 o/oo', 'LongitudinalFall': '10 o/oo', 'CounterFall': '110 o/oo'}
st_con = style('Concrete (bridge)', (0.74, 0.74, 0.72))
element('IfcSlab', 'Bridge deck (concrete slab, 20 m)', loft('slab'), br_super, st_con, 'USERDEFINED', 'BRIDGEDECK', psets={'Vispecta_BN1-59-5': bn59})
element('IfcCovering', 'Protection concrete (70 mm)', loft('topping'), br_super, style('Protection concrete', (0.80, 0.80, 0.78)), 'TOPPING')
element('IfcCovering', 'Waterproofing (5 mm, welded bitumen membrane)', loft('membrane'), br_super, style('Waterproofing', (0.10, 0.10, 0.12)), 'MEMBRANE')
element('IfcBeam', 'Edge beam left', loft('kb_l'), br_super, st_con, 'EDGEBEAM')
element('IfcBeam', 'Edge beam right', loft('kb_r'), br_super, st_con, 'EDGEBEAM')
CUR[0] = '02-Spor'
element('IfcCourse', 'Ballast on the bridge (continuous, min. 100 mm over the deck)', loft('bal'), part_sub, style('Ballast', (0.55, 0.55, 0.53)), 'BALLASTBED',
        psets={'Vispecta_BN1-59-5': {'Standard': 'BN1-59-5 11.2.2 and BN1-6-7', 'Bt_min': BT}})
CUR[0] = '05-Bro'
# abutment walls: under the deck ends, across the whole embankment, from 1 m below the stream banks
def abutment(s0, s1):
    sc = section(s0, lambda v, s=s0: terrain_at(s0, v)); bs = br_section(s0)
    toe_l, toe_r = sc['toe_l'], sc['toe_r']
    sub1 = sc['sub1']; outer_l, outer_r = sub1[0], [p for p in sub1 if abs(p[0] - (TRACKS[1] - PB - KB)) < 1e-6][0]
    zb = min(terrain_at(s0, toe_l[0]), terrain_at(s0, toe_r[0]), terrain_at(s1, 0.0)) - 1.0
    BRG = 0.06
    wing_l = [(toe_l[0], zb), (toe_l[0], toe_l[1]), (outer_l[0], outer_l[1]), (vl_out, outer_l[1] - XP * (outer_l[0] - vl_out)), (vl_out, zb)]
    wall = [(vl_out, zb), (vl_out, bs['soffit'] - BRG), (vr_out, bs['soffit'] - BRG), (vr_out, zb)]
    wing_r = [(vr_out, zb), (vr_out, outer_r[1] - XP * (vr_out - outer_r[0])), (outer_r[0], outer_r[1]), (toe_r[0], toe_r[1]), (toe_r[0], zb)]
    return {'w': wall, 'wl': wing_l, 'wr': wing_r, 'soffit': bs['soffit']}
for nm, a, b in (('Abutment north (st. 12+195)', BR_S0, BR_S0 + BR_WALL), ('Abutment south (st. 12+215)', BR_S1 - BR_WALL, BR_S1)):
    pa, pb = abutment(a, a), abutment(b, b)
    sts, frs = [a, b], [frame(basis1, a), frame(basis1, b)]
    sc_ = [pa, pb]
    element('IfcWall', nm, loft('w', sts, frs, sc_), br_sub, st_con, 'RETAININGWALL')
    element('IfcWall', nm.replace('Abutment', 'Wing wall left,'), loft('wl', sts, frs, sc_), br_sub, st_con, 'RETAININGWALL')
    element('IfcWall', nm.replace('Abutment', 'Wing wall right,'), loft('wr', sts, frs, sc_), br_sub, st_con, 'RETAININGWALL')
    sm = (a + b) / 2; frm = frame(basis1, sm); zs = br_section(sm)['soffit']
    for vb in (2.0, -1.0, -3.5, -6.5):   # elastomeric bearings 400 x 300 x 60 mm under the slab
        element('IfcBearing', f'Bearing {nm.split()[1]} v = {vb:+.1f} m (elastomeric 400×300×60)',
                prism([(-0.20, -0.15), (0.20, -0.15), (0.20, 0.15), (-0.20, 0.15)], zs - 0.06, zs, frm, vb), br_sub,
                style('Bearing (elastomeric)', (0.15, 0.15, 0.15)), 'ELASTOMERIC')
# railings with ballast screens
st_steel = style('Railing (steel, galvanised)', (0.62, 0.64, 0.66))
for nm, vr_, side, ktk in (('left', vl_rail, 1, 0), ('right', vr_rail, -1, 1)):
    parts = []
    vpost = vr_ + side * 0.06
    for i, x in enumerate(br_st[::2]):
        fr = frame(basis1, x); kt = br_section(x)['kt'][ktk]
        parts.append(prism([(-0.05, -0.05), (0.05, -0.05), (0.05, 0.05), (-0.05, 0.05)], kt, kt + 1.20, fr, vpost))
    p0, p1 = frame(basis1, BR_S0), frame(basis1, BR_S1)
    k0, k1 = br_section(BR_S0)['kt'][ktk], br_section(BR_S1)['kt'][ktk]
    for hh in (1.20, 0.60):
        parts.append(cyl(w3(p0, vpost, 0, k0 + hh), w3(p1, vpost, 0, k1 + hh), 0.03, 8))
    rail_el = element('IfcRailing', f'Railing {nm} (h = 1.20 m)', merge(*parts), br_super, st_steel, 'GUARDRAIL')
    # ballast screen: a plate at the foot of the railing, inside face at 4.00 m from the track centre
    sc_ = [{'p': [(vr_, k0), (vr_ + side * 0.01, k0), (vr_ + side * 0.01, k0 + 0.30), (vr_, k0 + 0.30)][::side]}, {'p': [(vr_, k1), (vr_ + side * 0.01, k1), (vr_ + side * 0.01, k1 + 0.30), (vr_, k1 + 0.30)][::side]}]
    element('IfcPlate', f'Ballast screen {nm}', loft('p', [BR_S0, BR_S1], [p0, p1], sc_), br_super, st_steel, 'USERDEFINED', 'BALLASTSCREEN')
# checks
bt_min = min(track_pt(x, c, sg * RHD / 2, RAIL_H + PAD + SL_H)[1] - deck_z(x, c + sg * RHD / 2) for x in (BR_S0, BR_S1) for c in TRACKS for sg in (-1, 1))
so_min = min(track_pt(x, c, sg * RHD / 2, 0.0)[1] - deck_z(x, c + sg * RHD / 2) for x in (BR_S0, BR_S1) for c in TRACKS for sg in (-1, 1))
clear = min(br_section(x)['soffit'] - terrain_at(x, 0.0) for x in br_st[2:-2])
print(f'bridge: free width {vl_rail - vr_rail:.2f} m, edge beam foot {BR_KB_IN:.2f} m from CL (>= 2.20), SO-deck >= {so_min:.3f} m,'
      f' ballast under the sleepers >= {bt_min - 0.05:.3f} m incl. 50 mm tolerance (>= 0.35), deck clearance over the stream bank {clear:.2f} m')


# ------------------------------------------------------------------ transition wedges (BN1-6-7, figure 12.1-1)
CUR[0] = '03-Jord'
st_sg = style('Stable gravel (wedge)', (0.84, 0.72, 0.48))
for nm, lo, hi, s_wall in (('north', BR_S0 - LOZ, BR_S0 - FILTER_W, BR_S0), ('south', BR_S1 + FILTER_W, BR_S1 + LOZ, BR_S1)):
    idx = [i for i, x in enumerate(stations) if lo - 1e-9 <= x <= hi + 1e-9]
    sts = [stations[i] for i in idx]; frs = [frames[i] for i in idx]; scs = [{'w': secs[i]['wedge']} for i in idx]
    element('IfcCourse', f'Transition wedge {nm} (stable gravel, Loz = {LOZ:.0f} m)', loft('w', sts, frs, scs), part_sub, st_sg, 'USERDEFINED', 'SUBBALLAST',
            psets={'Vispecta_BN1-6-7': {'Standard': 'BN1-6-7 section 15.1 and figure 12.1-1 (transition zone at an underpass)', 'Loz': LOZ, 'RequiredLoz_160_200': 17.0,
                                        'DepthBelowStableGravelAtBridge': WEDGE_D, 'Material': 'Stable gravel', 'EV2_at_underpass_MPa': 120}})
    CUR[0] = '04-Afvanding'
    # filter material against the back of the abutment and a drain pipe at the bottom of the wedge
    sgn = -1 if s_wall == BR_S0 else 1                    # from the wall into the embankment
    sc = section(s_wall, lambda v, s=s_wall: terrain_at(s_wall, v))
    w = sc['wedge']; top_l, top_r = w[0], w[2]; bot_l, bot_r = w[5], w[3]
    a_back = s_wall + sgn * FILTER_W
    pl_l = (top_l[0] - EMB * UT1, top_l[1] + UT1); pl_r = (top_r[0] + EMB * UT1, top_r[1] + UT1)   # planum edges
    poly_full = [(bot_l[0], bot_l[1]), pl_l, (VR, w[1][1] + UT1), pl_r, (bot_r[0], bot_r[1]), (VR, w[4][1])]
    f0, f1 = frame(basis1, min(s_wall, a_back)), frame(basis1, max(s_wall, a_back))
    element('IfcCourse', f'Filter material behind the {nm} abutment', loft('p', [min(s_wall, a_back), max(s_wall, a_back)], [f0, f1], [{'p': poly_full}, {'p': poly_full}]),
            part_drain, style('Filter material', (0.78, 0.76, 0.70)), 'USERDEFINED', 'FILTER')
    fm_ = frame(basis1, s_wall + sgn * FILTER_W / 2)
    zb_l, zb_r = bot_l[1] + DRAIN_D, bot_r[1] + DRAIN_D
    element('IfcPipeSegment', f'Drain pipe behind the {nm} abutment (ø160, BN1-11)', cyl(w3(fm_, bot_l[0] - 0.3, 0, zb_l), w3(fm_, bot_r[0] + 0.3, 0, zb_r), DRAIN_D / 2, 12),
            part_drain, style('Drain pipe (PP)', (0.15, 0.15, 0.15)), 'USERDEFINED', 'DRAIN')
    CUR[0] = '03-Jord'
print('wedges: at the abutments the stable gravel goes', round(wedge_depth(BR_S0), 3), 'm below the planum (normal', UT1, 'm), running out over', LOZ, 'm on both sides')


# ------------------------------------------------------------------ bridge: stairs and cable ducts in the edge beams
CUR[0] = '05-Bro'
st_stair = style('Stair (concrete)', (0.70, 0.70, 0.68))
st_steel_hr = style('Handrail (steel, galvanised)', (0.62, 0.64, 0.66))
for s_st, nm in ((BR_S0 - 3.0, 'north'), (BR_S1 + 3.0, 'south')):
    sc = section(s_st, lambda v, s=s_st: terrain_at(s_st, v))
    fr = frame(basis1, s_st)
    for key, side, sn in (('muld_l', 1, 'left'), ('muld_r', -1, 'right')):
        B, T2 = sc[key][1], sc[key][2]
        n = max(2, math.ceil((B[1] - T2[1]) / 0.17)); r_ = (B[1] - T2[1]) / n; g_ = (T2[0] - B[0]) / n
        steps = []
        for k in range(n):
            v0, v1_ = B[0] + g_ * k, B[0] + g_ * (k + 1); zt_ = B[1] - r_ * (k + 1) + r_
            steps.append(prism([(min(v0, v1_) - B[0], -0.5), (max(v0, v1_) - B[0], -0.5), (max(v0, v1_) - B[0], 0.5), (min(v0, v1_) - B[0], 0.5)], zt_ - 0.30, zt_ - r_ * 0 , fr, B[0]))
        element('IfcStair', f'Stair {nm} {sn} (service passage → terrain, {n} steps)', merge(*steps), br_sub, st_stair, 'STRAIGHT_RUN_STAIR',
                psets={'Vispecta_BN1-59-5': {'Standard': 'BN1-59-5 11.2.2: steps where the height difference >= 0.5 m', 'Steps': n, 'Riser_m': round(r_, 3), 'Tread_m': round(abs(g_), 3)}})
        # handrails on both sides: 0.90 m above the nosings, posts at every third step and at the ends
        parts_hr = []
        for a_ in (-0.55, 0.55):
            top_ = (B[0], B[1] + 0.90); bot_ = (B[0] + g_ * n, B[1] - r_ * (n - 1) + 0.90)
            parts_hr.append(cyl(w3(fr, top_[0], a_, top_[1]), w3(fr, bot_[0], a_, bot_[1]), 0.022, 8))
            for k in list(range(0, n, 3)) + [n - 1]:
                vk = B[0] + g_ * (k + 0.5); zk = B[1] - r_ * k
                parts_hr.append(cyl(w3(fr, vk, a_, zk), w3(fr, vk, a_, zk + 0.90), 0.02, 6))
        element('IfcRailing', f'Handrail stair {nm} {sn} (h = 0.90 m, both sides)', merge(*parts_hr), br_sub, st_steel_hr, 'HANDRAIL')
CUR[0] = '07-El-og-kabler'
st_duct = style('Cable duct (PE)', (0.95, 0.55, 0.10))
for (vkb, ktk, sg, sn) in ((vl_kb, 0, 1, 'left'), (vr_kb, 1, -1, 'right')):
    for j, dv in enumerate((0.45, 0.75)):
        pts_ = []
        for x in (BR_S0, BR_S1):
            frx = frame(basis1, x); kt = br_section(x)['kt'][ktk]
            pts_.append(w3(frx, vkb + sg * dv, 0, kt - 0.25))
        element('IfcCableCarrierSegment', f'Cable duct in the {sn} edge beam no. {j + 1} (PE ø110)', cyl(pts_[0], pts_[1], 0.055, 12), part_cable, st_duct, 'CONDUITSEGMENT')

def rail_section(s_, c, u):
    sg = 1 if u < 0 else -1
    a_ = math.atan(RAIL_INCL); ca, sa = math.cos(a_), math.sin(a_)
    return [track_pt(s_, c, u + px * ca + sg * py * sa, RAIL_H - (-sg * px * sa + py * ca)) for px, py in RAIL_PROFILE][::-1]

# ------------------------------------------------------------------ rail welds (aluminothermic, every 120 m)
CUR[0] = '02-Spor'
st_weld = style('Weld', (0.62, 0.48, 0.30))
nw = 0
for k_, c_ in ((1, TRACKS[0]), (2, TRACKS[1])):
    for j in range(25):
        sw = 60.0 * (k_ - 1) + 30.0 + 120.0 * j
        if sw > TOTAL1 - 5: break
        for key, u_ in (('l', -RHD / 2), ('r', RHD / 2)):
            secs_ = []
            for x in (sw - 0.05, sw + 0.05):
                poly = rail_section(x, c_, u_)
                cx = sum(v for v, z in poly) / len(poly); cz = sum(z for v, z in poly) / len(poly)
                secs_.append({'w': [(cx + (v - cx) * 1.12, cz + (z - cz) * 1.10) for v, z in poly]})
            element('IfcFastener', f'Weld track {k_} {"left" if key == "l" else "right"} rail st. {START_STATION + sw:.0f}', gloft('w', [sw - 0.05, sw + 0.05], [frame(basis1, sw - 0.05), frame(basis1, sw + 0.05)], secs_),
                    part_t1 if k_ == 1 else part_t2, st_weld, 'WELD', psets={'Vispecta_Track': {'Type': 'Aluminothermic weld', 'Station': round(START_STATION + sw, 1)}})
            nw += 1

# ------------------------------------------------------------------ km marks (BN1-160-1: every 200 m, 3.0 m from the nearest track centre, 2 m above SO)
st_km = style('Km mark (white, reflective)', (0.98, 0.98, 0.98)); st_post = style('Post (galvanised)', (0.60, 0.62, 0.64))
nkm = 0
for km_ in range(int(START_STATION), int(START_STATION + TOTAL1) + 1, 200):
    hm = (km_ // 100) % 10
    sides = [1, -1] if hm == 0 else ([-1] if hm in (2, 6) else [1])
    for sg in sides:
        s_k = km_ - START_STATION
        if any(abs(s_k - ms) < 1.5 for ms in mast_s): s_k += 2.5            # clear of the mast foundations
        s_k = min(s_k, TOTAL1 - 0.5)
        frk = frame(basis1, s_k); c_ = TRACKS[0] if sg > 0 else TRACKS[1]
        so = track_pt(s_k, c_, 0.0, 0.0)[1]
        if BR_S0 <= s_k <= BR_S1:
            v_k = (vl_rail if sg > 0 else vr_rail) + sg * 0.06                # on the railing of the bridge (BN1-160-1, 12.2)
            z_b = br_section(s_k)['kt'][0 if sg > 0 else 1] + 1.45; post = None
        else:
            v_k = c_ + sg * 3.0
            z_b = so + 2.0
            zg = section(s_k, lambda v, s=s_k: terrain_at(s_k, v))['zp'](v_k)
            post = cyl(w3(frk, v_k, 0.0, zg - 0.6), w3(frk, v_k, 0.0, z_b - 0.10), 0.03, 8)
        board = prism([(-0.156, -0.005), (0.156, -0.005), (0.156, 0.005), (-0.156, 0.005)], z_b - 0.156, z_b + 0.156, frk, v_k)
        txt = f'{km_ // 1000},{hm}'
        element('IfcSign', f'Km mark {txt} ({"left" if sg > 0 else "right"})', merge(board, post) if post else board, part_t1 if sg > 0 else part_t2, st_km, 'MARKER',
                psets={'Vispecta_BN1-160-1': {'Standard': 'BN1-160-1 sections 11 and 12.2', 'Km': km_ // 1000, 'Hectometre': hm, 'Text': txt,
                                              'Board_mm': '312 x 312', 'DistanceToTrackCentre': 3.0, 'HeightAboveSO': 2.0}})
        nkm += 1

# ------------------------------------------------------------------ signalling: ETCS level 2 (no lineside signals), as on the Danish main lines
# Block boundaries mid-span near 12+090, 12+500 and 12+880: an ETCS stop marker board, a Eurobalise group of two
# before it and an axle counter at it, per track. Right-hand running: track 2 runs towards rising stations, track 1
# the other way; the boards stand outside the track, on the right of the running direction. All values assumed.
def orient(pts, tris):   # turn every face of a convex solid outwards
    c = [sum(p[i] for p in pts) / len(pts) for i in range(3)]; out = []
    for t in tris:
        A, B, C = (pts[i] for i in t)
        u = [B[i] - A[i] for i in range(3)]; w = [C[i] - A[i] for i in range(3)]
        nrm = (u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0])
        m = [(A[i] + B[i] + C[i]) / 3 - c[i] for i in range(3)]
        out.append(t if sum(nrm[i] * m[i] for i in range(3)) >= 0 else (t[0], t[2], t[1]))
    return pts, out
def face_prism(F, poly, n0, n1):   # convex polygon (u, w) on a sign face, F(u, w, n) -> world point, between depths n0 and n1
    k = len(poly); pts = [F(u, w, n0) for u, w in poly] + [F(u, w, n1) for u, w in poly]
    tris = [(0, j, j + 1) for j in range(1, k - 1)] + [(k, k + j + 1, k + j) for j in range(1, k - 1)]
    for j in range(k):
        j2 = (j + 1) % k; tris += [(j, j2, j2 + k), (j, j2 + k, j + k)]
    return orient(pts, tris)
def _arc(cx, cy, r, a0, a1, rx=None):   # polyline of an (elliptic) arc, degrees, a0 -> a1
    k = max(2, int(abs(a1 - a0) / 10)); rx = r if rx is None else rx
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * j / k)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * j / k))) for j in range(k + 1)]
# A stroke font after the DIN 1451-like lettering of Danish road signs and railway ID plates: strokes of even width,
# round bowls, a straight-legged 1, 4 and 7. Drawn here (no font file); cap height 1, (advance width, polylines).
FONT = {
    '0': (0.52, [_arc(0.26, 0.72, 0.28, 0, 180, 0.26) + _arc(0.26, 0.28, 0.28, 180, 360, 0.26) + [(0.52, 0.72)]]),
    '1': (0.34, [[(0.02, 0.78), (0.26, 1.0), (0.26, 0.0)]]),
    '2': (0.52, [_arc(0.26, 0.74, 0.26, 160, -20) + [(0.0, 0.0), (0.52, 0.0)]]),
    '3': (0.52, [_arc(0.26, 0.77, 0.23, 150, -90) + _arc(0.26, 0.27, 0.27, 90, -150)]),
    '4': (0.54, [[(0.40, 0.0), (0.40, 1.0), (0.0, 0.30), (0.54, 0.30)]]),
    '5': (0.52, [[(0.48, 1.0), (0.06, 1.0), (0.03, 0.55)] + _arc(0.26, 0.32, 0.32, 125, -145, 0.26)]),
    '6': (0.52, [[(0.38, 1.0), (0.03, 0.36)], _arc(0.26, 0.30, 0.30, 0, 360, 0.25)]),
    '7': (0.50, [[(0.0, 1.0), (0.50, 1.0), (0.16, 0.0)]]),
    '8': (0.52, [_arc(0.26, 0.77, 0.23, 0, 360, 0.22), _arc(0.26, 0.28, 0.28, 0, 360, 0.26)]),
    '9': (0.52, [[(0.14, 0.0), (0.49, 0.64)], _arc(0.26, 0.70, 0.30, 0, 360, 0.25)]),
    'H': (0.58, [[(0.0, 0.0), (0.0, 1.0)], [(0.58, 0.0), (0.58, 1.0)], [(0.0, 0.52), (0.58, 0.52)]]),
    'P': (0.52, [[(0.0, 0.0), (0.0, 1.0), (0.24, 1.0)] + _arc(0.24, 0.74, 0.26, 90, -90, 0.28) + [(0.0, 0.48)]]),
    'b': (0.50, [[(0.0, 1.0), (0.0, 0.0)], _arc(0.25, 0.36, 0.36, 0, 360, 0.25)]),
    'j': (0.22, [[(0.16, 0.70), (0.16, -0.12)] + _arc(0.0, -0.12, 0.16, 0, -90), [(0.16, 0.86), (0.16, 0.96)]]),
    '-': (0.30, [[(0.02, 0.42), (0.28, 0.42)]]),
}
def rrect(w, h, r, cw=0.0, k=4):   # convex rounded rectangle (u, w), centred at (0, cw)
    out = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * j / k)), cw + cy + r * math.sin(math.radians(a0 + 90 * j / k))) for j in range(k + 1)]
    return out
def legend(F, text, h, t, n0, n1, fit=None):   # sign lettering in FONT, cap height h, stroke width t, centred at (0, 0), scaled down to width fit
    adv_ = lambda h_, t_: sum(FONT[ch][0] * h_ + t_ for ch in text) + 0.07 * h_ * (len(text) - 1)
    if fit and adv_(h, t) > fit:
        k_ = fit / adv_(h, t); h, t = h * k_, t * k_
    x = -adv_(h, t) / 2 + t / 2; out = []
    for ch in text:
        adv, lines = FONT[ch]
        for ln in lines:
            P_ = [(x + u * h, -h / 2 + w * h) for u, w in ln]
            closed = math.dist(P_[0], P_[-1]) < 1e-6
            if closed: P_ = P_[:-1]
            m = len(P_); segs = m if closed else m - 1
            d = [((P_[(i + 1) % m][0] - P_[i][0]), (P_[(i + 1) % m][1] - P_[i][1])) for i in range(segs)]
            d = [(du / (math.hypot(du, dw) or 1e-9), dw / (math.hypot(du, dw) or 1e-9)) for du, dw in d]
            def off(i, j):   # mitred half-width offset at vertex i for segment j (flat cut at open ends)
                ins = [k for k in ((i - 1) % segs if closed or i > 0 else None, i % segs if closed or i < segs else None) if k is not None]
                if len(ins) == 2 and d[ins[0]][0] * d[ins[1]][0] + d[ins[0]][1] * d[ins[1]][1] > 0.2:   # gentle bend: mitre
                    nu, nw = -(d[ins[0]][1] + d[ins[1]][1]), d[ins[0]][0] + d[ins[1]][0]; L_ = math.hypot(nu, nw)
                    nu, nw = nu / L_, nw / L_; c = nu * -d[j][1] + nw * d[j][0]
                    return nu * t / 2 / c, nw * t / 2 / c
                return -d[j][1] * t / 2, d[j][0] * t / 2
            for j in range(segs):
                i0, i1 = j, (j + 1) % m
                (u0, w0), (u1, w1) = P_[i0], P_[i1]; (a0, b0), (a1, b1) = off(i0, j), off(i1, j)
                out.append(face_prism(F, [(u0 + a0, w0 + b0), (u1 + a1, w1 + b1), (u1 - a1, w1 - b1), (u0 - a0, w0 - b0)], n0, n1))
            for i in range(m):   # sharp corners: a square patch over the joint
                if (closed or 0 < i < m - 1) and d[(i - 1) % segs][0] * d[i % segs][0] + d[(i - 1) % segs][1] * d[i % segs][1] <= 0.2:
                    u, w = P_[i]; e = t / 2
                    out.append(face_prism(F, [(u - e, w - e), (u + e, w - e), (u + e, w + e), (u - e, w + e)], n0, n1))
        x += adv * h + t + 0.07 * h
    return out
CUR[0] = '18-Sikring'
antaget = {'Assumed': 'Fictitious example: all dimensions are assumed'}
st_mb = style('ETCS marker board (blue)', (0.12, 0.32, 0.85)); st_mbw = style('ETCS marker board (white)', (0.97, 0.97, 0.97)); st_mby = style('ETCS marker board (yellow)', (1.0, 0.90, 0.0)); st_mbk = style('ETCS marker ID legend (black)', (0.08, 0.08, 0.08)); st_bal = style('Eurobalise (yellow)', (0.95, 0.80, 0.10))
st_ac = style('Axle counter (grey)', (0.35, 0.36, 0.38))
BLOCKS = [min(((a + b) / 2 for a, b in zip(mast_s, mast_s[1:])), key=lambda m: abs(m - x)) for x in (90.0, 500.0, 880.0)]
n_sig = 0
for s_b in BLOCKS:
    for ti, (c_, sg, part_, dirn) in enumerate(((TRACKS[0], 1, part_t1, -1), (TRACKS[1], -1, part_t2, 1))):
        nm_ = f'track {ti + 1}, st. {START_STATION + s_b:.0f}'
        frb = frame(basis1, s_b); so = track_pt(s_b, c_, 0.0, 0.0)[1]
        v_b = c_ + sg * 3.2; zg = section(s_b, lambda v, s=s_b: terrain_at(s_b, v))['zp'](v_b)
        zc_mb = so + 2.65
        Fb = lambda u, w, n, v_b=v_b, frb=frb, sg=sg, dirn=dirn, zc_mb=zc_mb: w3(frb, v_b - sg * u, -dirn * n, zc_mb + w)   # u towards the track, n towards the train
        mm = lambda pts_: [((x - 350) / 1000, (y - 350) / 1000) for x, y in pts_]
        # As on Danish lines: rounded board with a white edge, the ID plate above it, both held by two vertical rails
        # on the back clamped to a round post that stands behind the board on a flange and a concrete foundation
        id_ = f'Hb-{11 + n_sig:03d}'; w_id = 0.35 + 0.03 + 0.085
        board = face_prism(Fb, rrect(0.67, 0.67, 0.025), 0.010, 0.013)
        white = [face_prism(Fb, rrect(0.70, 0.70, 0.035), -0.002, 0.010),
                 face_prism(Fb, mm([(0, 235), (385, 235), (385, 465), (0, 465)]), 0.013, 0.016), face_prism(Fb, mm([(385, 35), (665, 350), (385, 665)]), 0.013, 0.016),
                 face_prism(Fb, rrect(0.49, 0.16, 0.025, w_id), 0.010, 0.012)]
        yellow = [face_prism(Fb, mm([(0, 270), (420, 270), (420, 430), (0, 430)]), 0.016, 0.019), face_prism(Fb, mm([(420, 130), (616, 350), (420, 570)]), 0.016, 0.019)]
        Fid = lambda u, w, n, F=Fb: F(-u, w + w_id, n)   # +u points to the track, i.e. to the driver's left: mirror for the legend
        id_txt = legend(Fid, id_, 0.10, 0.019, 0.012, 0.014, fit=0.38) + [face_prism(Fb, rrect(0.50, 0.17, 0.03, w_id), -0.002, 0.010)]   # dark edge of the plate
        n_p = -0.032 - 0.045; w0 = zg + 0.15 - zc_mb
        hold = [face_prism(Fb, [(u_ - 0.02, -0.33), (u_ + 0.02, -0.33), (u_ + 0.02, w_id + 0.07), (u_ - 0.02, w_id + 0.07)], -0.032, -0.002) for u_ in (-0.15, 0.15)]
        hold += [face_prism(Fb, [(-0.17, w_ - 0.025), (0.17, w_ - 0.025), (0.17, w_ + 0.025), (-0.17, w_ + 0.025)], -0.125, -0.032) for w_ in (-0.22, 0.22, w_id)]
        hold += [cyl(Fb(0, w0, n_p), Fb(0, w_id + 0.03, n_p), 0.045, 12), cyl(Fb(0, w0, n_p), Fb(0, w0 + 0.02, n_p), 0.12, 12)]
        fnd = face_prism(Fb, [(-0.20, zg - 0.60 - zc_mb), (0.20, zg - 0.60 - zc_mb), (0.20, w0), (-0.20, w0)], n_p - 0.20, n_p + 0.20)
        element('IfcSignal', f'ETCS stop marker board {nm_} ({id_})', board, part_, st_mb, 'VISUAL', 'ETCSMARKERBOARD',
                psets={'Vispecta_Signalling': {'System': 'ETCS level 2, baseline 3', 'Type': 'ETCS stop marker (block boundary)', 'Track': ti + 1, 'Id': id_,
                                               'Direction': 'rising stations' if dirn > 0 else 'falling stations', 'DistanceToTrackCentre_m': 3.2, 'BoardSize_mm': '700 × 700',
                                               'Design': 'EEIG ERTMS Users Group 06E068 figure 1 / EN 16494: blue board, yellow arrow with a white edge pointing to the track; rounded corners, white edge, ID plate above and post behind as on Danish lines', **antaget}})
        element('IfcSign', f'ETCS stop marker {nm_}: white edge, arrow edge and ID plate', merge(*white), part_, st_mbw, 'MARKER')
        element('IfcSign', f'ETCS stop marker {nm_}: arrow (yellow)', merge(*yellow), part_, st_mby, 'MARKER')
        element('IfcSign', f'ETCS stop marker {nm_}: ID {id_} (legend and plate edge)', merge(*id_txt), part_, st_mbk, 'MARKER')
        element('IfcMember', f'ETCS stop marker {nm_}: post, rails and clamps', merge(*hold), part_, st_post, 'POST')
        element('IfcFooting', f'ETCS stop marker {nm_}: foundation', fnd, part_, st_fnd, 'PAD_FOOTING')
        bal = []
        for d_ in (3.0, 6.0):   # the group lies before the board in the running direction, on the sleepers between the rails
            s_ = s_b - dirn * d_; fr_ = frame(basis1, s_); z_ = track_pt(s_, c_, 0.0, 0.0)[1] - 0.05
            bal.append(prism([(-0.26, -0.18), (0.26, -0.18), (0.26, 0.18), (-0.26, 0.18)], z_ - 0.06, z_, fr_, c_))
        element('IfcCommunicationsAppliance', f'Eurobalise group (2 balises) {nm_}', merge(*bal), part_, st_bal, 'TRANSPONDER',
                psets={'Vispecta_Signalling': {'Type': 'Fixed Eurobalise group, 2 balises 3.0 m apart', 'Track': ti + 1, **antaget}})
        ac = [prism([(-0.04, -0.12), (0.04, -0.12), (0.04, 0.12), (-0.04, 0.12)], so - 0.16, so - 0.04, frb, c_ + sg * 0.80),     # sensor on the outer rail
              prism([(-0.20, -0.25), (0.20, -0.25), (0.20, 0.25), (-0.20, 0.25)], max(zg, so - 0.60), max(zg, so - 0.60) + 0.60, frb, c_ + sg * 2.40)]   # on the ballast slope           # trackside electronic unit
        element('IfcSensor', f'Axle counter {nm_}', merge(*ac), part_, st_ac, 'WHEELSENSOR',
                psets={'Vispecta_Signalling': {'Type': 'Double wheel sensor with trackside electronic unit', 'Track': ti + 1, **antaget}})
        n_sig += 1
print(f'signalling: {n_sig} marker boards with balise groups and axle counters at', [round(START_STATION + x) for x in BLOCKS])

# ------------------------------------------------------------------ trees and the stream (landscape)
CUR[0] = '09-Landskab'
TREES = [(120, 30, 'Pedunculate oak (Quercus robur)', 14), (128, 37, 'Pedunculate oak (Quercus robur)', 12), (141, 31, 'Black alder (Alnus glutinosa)', 10),
         (612, -34, 'Ash (Fraxinus excelsior)', 13), (624, -41, 'Ash (Fraxinus excelsior)', 11),
         (880, 34, 'Beech (Fagus sylvatica)', 16), (892, 41, 'Beech (Fagus sylvatica)', 15), (905, 30, 'Silver birch (Betula pendula)', 11),
         (958, -36, 'Black alder (Alnus glutinosa)', 10), (972, -30, 'Black alder (Alnus glutinosa)', 9)]
def sphere(c, r, nlat=5, nlon=10):
    pts = [(c[0], c[1], c[2] + r)]
    for i in range(1, nlat):
        th = math.pi * i / nlat
        for j in range(nlon):
            ph = 2 * math.pi * j / nlon
            pts.append((c[0] + r * math.sin(th) * math.cos(ph), c[1] + r * math.sin(th) * math.sin(ph), c[2] + r * math.cos(th) * 0.85))
    pts.append((c[0], c[1], c[2] - r * 0.85))
    tris = []
    for j in range(nlon): tris.append((0, 1 + j, 1 + (j + 1) % nlon))
    for i in range(nlat - 2):
        a0, b0 = 1 + i * nlon, 1 + (i + 1) * nlon
        for j in range(nlon):
            j2 = (j + 1) % nlon
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = len(pts) - 1; b0 = 1 + (nlat - 2) * nlon
    for j in range(nlon): tris.append((last, b0 + (j + 1) % nlon, b0 + j))
    return pts, tris
st_trunk = style('Tree trunk', (0.35, 0.25, 0.17)); st_crown = style('Tree crown', (0.30, 0.48, 0.22))
tree_xyz = []
for st_, v_, sp, h_ in TREES:
    frt = frame(basis1, st_); zg = terrain_at(st_, v_)
    base = w3(frt, v_, 0, zg); r_c = h_ * 0.28
    top = (base[0], base[1], zg + h_ - r_c * 0.9)
    tree_xyz.append((base, h_, r_c))
    el_t = element('IfcGeographicElement', f'Tree: {sp}, h = {h_} m', merge(cyl((base[0], base[1], zg - 0.3), (base[0], base[1], top[2]), 0.04 * h_ / 2, 8), sphere(top, r_c)),
                   site, st_crown, 'VEGETATION', psets={'Vispecta_Landscape': {'Species': sp, 'Height_m': h_, 'CrownDiameter_m': round(2 * r_c, 1), 'Station': START_STATION + st_, 'Offset_m': v_}})
# the stream under the bridge: a water surface
c_, b_, d_ = STREAM
wpts = []
for v_ in [VR + i * 5.0 - 55.0 for i in range(23)]:
    zw = terrain_at(c_, v_) + 0.30
    for a_ in (-2.6, 2.6):
        wpts.append(w3(frame(basis1, c_ + a_), v_, 0, zw))
wtris = []
for i in range(22):
    a0 = i * 2
    wtris += [(a0, a0 + 2, a0 + 3), (a0, a0 + 3, a0 + 1)]
element('IfcGeographicElement', 'Stream (water surface)', (wpts, wtris), site, style('Water', (0.35, 0.60, 0.85)), 'USERDEFINED', 'STREAM', closed=False,
        psets={'Vispecta_Landscape': {'BottomWidth_m': b_, 'Depth_m': d_, 'SideSlope': '1:2', 'WaterDepth_m': 0.30}})
print(f'welds {nw}; km marks {nkm}; trees {len(TREES)}')

# ================================================================== surroundings (all fictitious, all values assumed)
# A 132 kV overhead line and a road bridge crossing the railway, the ground below it (four strata),
# existing utilities under the corridor, and the breaklines of the corridor as IfcAnnotation curves.
def facility(name):
    fc = run('root.create_entity', ifc_class='IfcFacility', name=name)
    run('aggregate.assign_object', relating_object=site, products=[fc])
    run('geometry.edit_object_placement', product=fc)
    return fc
BOX_T = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
def pbox(P, x0, x1, y0, y1, z0, z1):   # a box in local coordinates, P(x, y, z) -> world
    return [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0), P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], BOX_T
def xloft(fr, secs_):
    """A solid through polygons [(a, z)] in planes across the track at offsets v: secs_ = [(v, poly), ...], a along the track."""
    pts, tris = [], []
    n = len(secs_[0][1])
    for v, poly in secs_:
        pts += [w3(fr, v, a, z) for a, z in poly]
    for i in range(len(secs_) - 1):
        a0, b0 = i * n, (i + 1) * n
        for j in range(n):
            j2 = (j + 1) % n
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = (len(secs_) - 1) * n
    tris += [(c, b, a) for a, b, c in ear_clip(secs_[0][1])] + [(last + a, last + b, last + c) for a, b, c in ear_clip(secs_[-1][1])]
    return pts, tris
def tube(pts_, r, n=10):   # a pipe through a polyline (one cylinder per piece)
    return merge(*[cyl(a, b, r, n) for a, b in zip(pts_, pts_[1:])])
def k_at(s):   # index of the station nearest s
    return min(range(len(stations)), key=lambda i: abs(stations[i] - s))
V_L, V_R = VR + 55.0, VR - 55.0                  # edges of the terrain
antaget = {'Assumed': 'Fictitious example: all dimensions are assumed'}

# ------------------------------------------------------------------ the cutting: sheet pile walls, anchors, drainage
CUR[0] = '03-Jord'
st_sp = style('Sheet pile (steel)', (0.38, 0.33, 0.30)); st_cap = style('Capping beam (concrete)', (0.74, 0.74, 0.72))
st_anc = style('Ground anchor (steel)', (0.55, 0.20, 0.15)); st_fence = style('Fence (steel, galvanised)', (0.62, 0.64, 0.66))
st_grav = style('Drainage gravel', (0.70, 0.68, 0.62))
sp_s0, sp_s1 = stations[CUT[0]], stations[CUT[-1]]
s_cut = [stations[k] for k in CUT]; f_cut = [frames[k] for k in CUT]
import numpy as np
ip = lambda arr, s_: float(np.interp(s_, s_cut, arr))
# one double pile in plan (v across, a along): a trapezoidal wave, flanges at the back at both ends and in front in the middle
_c = [(0.0, -SP_H / 2), (0.15, -SP_H / 2), (SP_W / 2 - 0.15, SP_H / 2), (SP_W / 2 + 0.15, SP_H / 2), (SP_W - 0.15, -SP_H / 2), (SP_W, -SP_H / 2)]
L_, R_ = cutw['left'], cutw['right']
n_anc = 0
for side, c in cutw.items():
    sg, v_w, v_face = c['sg'], c['v_w'], c['v_face']
    sn = side
    piles, wal, anc, posts = [], [], [], []
    a_pos = [sp_s0 + SP_W * i for i in range(int((sp_s1 - sp_s0) / SP_W))]
    for i, s_ in enumerate(a_pos):
        fr = frame(basis1, s_); sm = s_ + SP_W / 2
        T_, ztr_ = ip(c['T'], sm), ip(c['ztr'], sm); H = max(0.0, T_ - ztr_)
        z_cap = max(T_, ztr_ + 0.7) + 0.30                   # top of the capping beam, 0.30 m above the ground behind
        z_top, z_toe = z_cap - 0.50, ztr_ - (2.0 + 0.7 * H)   # the piles reach 0.10 m into the capping beam; embedment 2.0 m + 0.7 H
        poly = [(sg * (v + SP_T / 2), a) for a, v in _c] + [(sg * (v - SP_T / 2), a) for a, v in _c[::-1]]
        piles.append(prism(poly, z_toe, z_top, fr, v_w))
        if H > 4.0:                                          # one row of anchors on a waling 1.5 m below the top
            z_a = z_cap - 1.80
            P = lambda x, y, z, fr=fr: w3(fr, x, y, z)
            wal.append(pbox(P, *sorted((v_face, v_face - sg * 0.30)), 0.0, SP_W, z_a - 0.15, z_a + 0.15))
            if i % 2 == 0:
                d30 = (math.cos(math.radians(30)), math.sin(math.radians(30)))
                p0 = w3(fr, v_face, SP_W / 2, z_a); p1 = w3(fr, v_face + sg * 9.0 * d30[0], SP_W / 2, z_a - 9.0 * d30[1])
                p2 = w3(fr, v_face + sg * 15.0 * d30[0], SP_W / 2, z_a - 15.0 * d30[1])
                anc.append(merge(cyl(p0, p1, 0.04, 6), cyl(p1, p2, 0.08, 8))); n_anc += 1
        if i % 2 == 0: posts.append(cyl(w3(fr, v_w, 0.0, z_cap), w3(fr, v_w, 0.0, z_cap + 1.20), 0.03, 6))
    zc_ = lambda j: max(c['T'][j], c['ztr'][j] + 0.7) + 0.30
    cap = gloft('p', s_cut, f_cut, [{'p': [(v_w - 0.40, zc_(j) - 0.60), (v_w + 0.40, zc_(j) - 0.60), (v_w + 0.40, zc_(j)), (v_w - 0.40, zc_(j))]} for j in range(len(CUT))])
    rails = [tube([world(fr, v_w, zc_(j) + h) for j, fr in enumerate(f_cut)], 0.025, 6) for h in (0.60, 1.15)]
    sp_ps = {'Profile': 'AZ 26-700 (double piles 1.26 m)', 'SteelGrade': 'S355GP', 'Embedment': '2.0 m + 0.7 × retained height',
             'RetainedHeight_max_m': round(max(t - z for t, z in zip(c['T'], c['ztr'])), 2), 'DistanceToTrackCentre_m': round(abs(v_w - TRACKS[0 if sg > 0 else 1]), 2), **antaget}
    a_w = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Sheet pile wall {sn} {START_STATION + sp_s0:.0f}–{START_STATION + sp_s1:.0f}', predefined_type='USERDEFINED')
    a_w.ObjectType = 'RETAININGWALL'
    run('geometry.edit_object_placement', product=a_w); run('spatial.assign_container', products=[a_w], relating_structure=part_sub); fagtag(a_w)
    parts_w = [element('IfcWall', f'Sheet pile wall {sn}: sheet piles ({len(a_pos)} double piles, AZ 26-700)', merge(*piles), part_sub, st_sp, 'RETAININGWALL', psets={'Vispecta_Earthworks': sp_ps}),
               element('IfcBeam', f'Sheet pile wall {sn}: capping beam (0.80 × 0.60 m)', cap, part_sub, st_cap, 'BEAM'),
               element('IfcRailing', f'Sheet pile wall {sn}: fence on the capping beam (h = 1.20 m)', merge(*posts, *rails), part_sub, st_fence, 'FENCE')]
    if anc:
        parts_w.append(element('IfcBeam', f'Sheet pile wall {sn}: waling (steel, 2 × UPE 300)', merge(*wal), part_sub, st_fence, 'USERDEFINED', 'WALING'))
        parts_w.append(element('IfcMember', f'Sheet pile wall {sn}: ground anchors ({len(anc)}, 15 m at 30°, every 2.52 m)', merge(*anc), part_sub, st_anc, 'TIEBAR',
                               psets={'Vispecta_Earthworks': {'Type': 'Grouted strand anchor', 'Length_m': 15.0, 'FreeLength_m': 9.0, 'Inclination_deg': 30, 'Spacing_m': 2 * SP_W, **antaget}}))
    place(a_w, parts_w)
    # drainage gravel between the sub-ballast and the wall, a perforated drain pipe in it, into the well at the ditch end
    CUR[0] = '04-Afvanding'
    def grav(j, k):
        e_ = c['edge'][j]; zp_e = secs[k]['zp'](e_); v0 = e_ + sg * EMB * (UT1 + UT2)
        return [(e_, zp_e), (v_face, zp_e - XP * abs(v_face - e_)), (v_face, c['ztr'][j]), (v0, c['ztr'][j]), (v0, c['zsub'][j])]
    element('IfcCourse', f'Drainage gravel at the sheet pile wall {sn}', gloft('p', s_cut, f_cut, [{'p': grav(j, k)[::sg]} for j, k in enumerate(CUT)]),
            part_drain, st_grav, 'USERDEFINED', 'DRAINAGEGRAVEL')
    v_d = v_face - sg * 0.25
    pr = ditch[side]['prof'][FILL_N - 1]; vc, zc = (pr[1][0] + pr[2][0]) / 2, pr[1][1]
    dpts = [world(fr, v_d, z + 0.10) for fr, z in zip(f_cut, c['zd'])][::-1] + [world(frames[FILL_N - 1], vc, zc + 0.10)]
    falls = [(a[2] - b[2]) / math.dist(a[:2], b[:2]) for a, b in zip(dpts, dpts[1:])]
    assert min(falls) >= 0.0019, falls
    element('IfcPipeSegment', f'Drain pipe {sn} in the cutting (PE ø200, perforated), to the well at st. {START_STATION + stations[FILL_N - 1]:.0f}', tube(dpts, 0.10, 10),
            part_drain, style('Drain pipe (PE)', (0.15, 0.15, 0.15)), 'PERFORATED',
            psets={'Vispecta_BN1-11-1': {'Dimension': 'PE ø200, perforated', 'Fall_min_permille': round(min(falls) * 1000, 2), 'Outfall': 'Well at the end of the track ditch', **antaget}})
    CUR[0] = '03-Jord'
print('sheet pile walls: anchors', n_anc)

# ------------------------------------------------------------------ stormwater basin (wet), right of the line by the stream
CUR[0] = '04-Afvanding'
W_ = lambda s_, v_, z_: world(frame(basis1, s_), v_, z_)
def bs_pt(t, r, z=None):   # station/offset of the point at angle t, distance r from the centre
    return BS_C[0] + r * math.cos(t), BS_C[1] + r * math.sin(t)
NT = 72; TS = [2 * math.pi * k / NT for k in range(NT)]
r_w = lambda t: bs_R(t) - (BS_RIM - BS_ZW) * BS_SL   # water line radius
# permanent pool: flat top at the water level, bottom on the basin surface (polar mesh)
JR = 8; pp, pt_ = [W_(*BS_C, BS_ZW)], []
for t in TS: pp.append(W_(*bs_pt(t, r_w(t)), BS_ZW))
cb = len(pp); pp.append(W_(*BS_C, BS_RIM - BS_D))
for j in range(1, JR + 1):
    for t in TS:
        s_, v_ = bs_pt(t, r_w(t) * j / JR); pp.append(W_(s_, v_, min(BS_ZW - 0.01, basin_z(s_, v_))))
for k in range(NT):
    k2 = (k + 1) % NT
    pt_.append((0, 1 + k, 1 + k2))                                     # top
    pt_.append((cb, cb + 1 + k2, cb + 1 + k))                           # bottom centre fan
    for j in range(1, JR):
        a0, b0 = cb + 1 + (j - 1) * NT, cb + 1 + j * NT
        pt_ += [(a0 + k, a0 + k2, b0 + k2), (a0 + k, b0 + k2, b0 + k)]
    o_ = cb + 1 + (JR - 1) * NT
    pt_ += [(1 + k, o_ + k, o_ + k2), (1 + k, o_ + k2, 1 + k2)]        # thin side at the water line
vol_ = 0.0
for i_ in range(int(BS_S0), int(BS_S1) + 1):
    for j_ in range(int(BS_V0), int(BS_V1) + 1):
        zb_ = basin_z(i_ + 0.5, j_ + 0.5)
        if zb_ is not None: vol_ += max(0.0, terrain_at(i_ + 0.5, j_ + 0.5) - zb_)
area_w = 0.5 * sum(r_w(t) ** 2 for t in TS) * 2 * math.pi / NT
a_bs = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Stormwater basin st. {START_STATION + BS_S0:.0f}–{START_STATION + BS_S1:.0f} (wet, natural outline, slopes 1:3)', predefined_type='USERDEFINED')
a_bs.ObjectType = 'STORMWATERBASIN'
run('geometry.edit_object_placement', product=a_bs); run('spatial.assign_container', products=[a_bs], relating_structure=part_drain); fagtag(a_bs)
bs_ps = {'Volume_excavated_m3': round(vol_), 'Depth_m': BS_D, 'SideSlope': f'1:{BS_SL:.0f}', 'PermanentWaterDepth_m': round(BS_ZW - (BS_RIM - BS_D), 2),
         'PermanentWaterArea_m2': round(area_w), 'RimLevel_m': round(BS_RIM, 2), 'PermanentWaterLevel_m': round(BS_ZW, 2),
         'Inflow': 'Track ditch wells right', 'Outflow': 'Throttled (1 l/s per ha) to the stream at 12+205', **antaget}
els_bs = [element('IfcEarthworksElement', f'Stormwater basin: permanent pool (water depth {BS_ZW - (BS_RIM - BS_D):.2f} m)', (pp, pt_), part_drain,
                  style('Water', (0.35, 0.60, 0.85)), None, 'STORMWATERBASIN', psets={'Vispecta_Drainage': bs_ps})]
# reed belt on the slope just above the water line (planted, 2.5 m wide), as a surface lying on the slope
rp, rt = [], []
for t in TS:
    for r_ in (r_w(t) - 0.6, r_w(t) + 0.8, r_w(t) + 2.5):
        s_, v_ = bs_pt(t, r_); zb_ = basin_z(s_, v_); rp.append(W_(s_, v_, (zb_ if zb_ is not None else BS_RIM) + 0.05))
for k in range(NT):
    k2 = (k + 1) % NT
    for j in range(2):
        rt += [(3 * k + j, 3 * k2 + j, 3 * k2 + j + 1), (3 * k + j, 3 * k2 + j + 1, 3 * k + j + 1)]
els_bs.append(element('IfcGeographicElement', 'Stormwater basin: reed belt at the water line (Phragmites, planted)', (rp, rt), part_drain, style('Reeds', (0.45, 0.58, 0.30)), 'USERDEFINED', 'REEDBELT', closed=False,
                      psets={'Vispecta_Landscape': {'Planting': 'Common reed and sedges, 4 plants per m²', 'Width_m': 2.5, **antaget}}))
# sediment forebay: a submerged stone berm across the basin near the upstream end, 0.15 m under the water level
s_b = BS_S0 + 0.28 * (BS_S1 - BS_S0); fr_b = frame(basis1, s_b)
v_b = [v_ for v_ in [BS_V0 + 0.25 * j for j in range(int((BS_V1 - BS_V0) / 0.25) + 1)] if basin_z(s_b, v_) is not None and basin_z(s_b, v_) < BS_ZW - 0.25]
z_bt = BS_ZW - 0.15
berm = xloft(fr_b, [(v_, [(-1.6, min(basin_z(s_b - 1.6, v_) or BS_RIM, z_bt) - 0.05), (1.6, min(basin_z(s_b + 1.6, v_) or BS_RIM, z_bt) - 0.05), (0.4, z_bt), (-0.4, z_bt)]) for v_ in v_b])
els_bs.append(element('IfcEarthworksFill', 'Stormwater basin: stone berm of the sediment forebay (fieldstone 100–300 mm)', berm, part_drain, style('Fieldstone (riprap)', (0.55, 0.53, 0.50)), 'USERDEFINED', 'BERM',
                      psets={'Vispecta_Drainage': {'CrestLevel_m': round(z_bt, 2), 'Stone_mm': '100–300', **antaget}}))
# the right track ditch is led into the basin by an inlet well in the ditch near the downstream end (the rest flows to the stream)
k_iw = k_at(BS_S1 - 12.0); s_iw = stations[k_iw]; pr_iw = ditch['right']['prof'][k_iw]
v_iw = (pr_iw[1][0] + pr_iw[2][0]) / 2; z_iwt = min(pr_iw[1][1], pr_iw[2][1]); fr_iw = frames[k_iw]; z_iin = z_iwt - 0.90
els_bs.append(element('IfcDistributionChamberElement', f'Stormwater basin: inlet well in the right ditch st. {START_STATION + s_iw:.0f} (ø600 with sand trap and domed grating)',
                      cyl(w3(fr_iw, v_iw, 0, z_iwt - 1.30), w3(fr_iw, v_iw, 0, z_iwt + 0.05), 0.30, 16), part_drain, style('Well (PE/concrete)', (0.30, 0.30, 0.32)), 'SUMP'))
for j in range(1, 120):
    v_ = v_iw - 0.5 * j; zb_ = basin_z(s_iw, v_)
    if zb_ is not None and zb_ <= z_iin - 0.005 * abs(v_ - v_iw) + 0.10:
        BS_INLETS.append((s_iw, v_ - 0.3, zb_)); break
v_ie = BS_INLETS[-1][1]
els_bs.append(element('IfcPipeSegment', f'Stormwater basin: inlet pipe PVC ø315 from the ditch at st. {START_STATION + s_iw:.0f}', cyl(w3(fr_iw, v_iw, 0, z_iin), w3(fr_iw, v_ie, 0, z_iin - 0.005 * abs(v_ie - v_iw)), 0.16, 12),
                      part_drain, style('Outlet pipe (PVC)', (0.72, 0.40, 0.22)), 'RIGIDSEGMENT', psets={'Vispecta_Drainage': {'Fall': '5 o/oo', **antaget}}))
# riprap pads where the inlet pipes end in the basin slope
for k_, (s_i, v_i, z_i) in enumerate(BS_INLETS):
    fr_i = frame(basis1, s_i)
    pad = xloft(fr_i, [(v_, [(-1.0, (ground(s_i - 1.0, v_)) - 0.25), (1.0, ground(s_i + 1.0, v_) - 0.25), (1.0, ground(s_i + 1.0, v_) + 0.05), (-1.0, ground(s_i - 1.0, v_) + 0.05)]) for v_ in (v_i + 0.6, v_i - 0.4, v_i - 1.4, v_i - 2.4)])
    els_bs.append(element('IfcCovering', f'Stormwater basin: riprap at inlet {k_ + 1} (st. {START_STATION + s_i:.0f})', pad, part_drain, style('Fieldstone (riprap)', (0.55, 0.53, 0.50)), 'USERDEFINED', 'RIPRAP'))
# throttle well beyond the downstream rim, outlet pipe to the stream; emergency overflow channel lined with riprap beside it
t_o = 0.0; R_o = bs_R(t_o); s_tw, v_tw = BS_C[0] + R_o + 1.6, BS_C[1]; z_tw = terrain_at(s_tw, v_tw)
s_st = STREAM[0] - STREAM[1] / 2 - 0.4                                   # stream bed edge
tw = cyl(W_(s_tw, v_tw, BS_ZW - 0.55), W_(s_tw, v_tw, z_tw + 0.05), 0.55, 16)
pipe_in = cyl(W_(BS_C[0] + r_w(t_o) - 0.8, v_tw, BS_ZW - 0.05), W_(s_tw, v_tw, BS_ZW - 0.06), 0.08, 10)
pipe_out = cyl(W_(s_tw, v_tw, BS_ZW - 0.20), W_(s_st, v_tw, BS_ZW - 0.20 - 0.005 * (s_st - s_tw)), 0.08, 10)
els_bs += [element('IfcDistributionChamberElement', 'Stormwater basin: throttle well ø1000 with vortex flow control', tw, part_drain, style('Well (PE/concrete)', (0.30, 0.30, 0.32)), 'MANHOLE',
                   psets={'Vispecta_Drainage': {'InnerDiameter_mm': 1000, 'FlowControl': 'Vortex, 1 l/s per ha', 'InletInvert_m': round(BS_ZW - 0.05, 2), **antaget}}),
           element('IfcPipeSegment', 'Stormwater basin: outlet pipe PVC ø160 (basin → throttle well → stream)', merge(pipe_in, pipe_out), part_drain, style('Outlet pipe (PVC)', (0.72, 0.40, 0.22)), 'RIGIDSEGMENT')]
v_ov = BS_C[1] + 4.0; s_ov0 = BS_C[0] + bs_R(math.atan2(4.0, R_o)) - 2.5
ov_sts = [s_ov0 + 1.0 * j for j in range(int(s_st - s_ov0) + 1)]
ov = gloft('p', ov_sts, [frame(basis1, x) for x in ov_sts], [{'p': [(v_ov - 1.5, ground(x, v_ov - 1.5) + 0.05), (v_ov + 1.5, ground(x, v_ov + 1.5) + 0.05), (v_ov + 1.5, ground(x, v_ov + 1.5) - 0.25), (v_ov - 1.5, ground(x, v_ov - 1.5) - 0.25)]} for x in ov_sts])
els_bs.append(element('IfcCovering', 'Stormwater basin: emergency overflow to the stream, riprap lined (3.0 m wide)', ov, part_drain, style('Fieldstone (riprap)', (0.55, 0.53, 0.50)), 'USERDEFINED', 'RIPRAP',
                      psets={'Vispecta_Drainage': {'OverflowLevel_m': round(BS_RIM - 0.20, 2), **antaget}}))
# fence 2.5 m outside the rim (the throttle well inside), posts about every 2.5 m
ring_ = []
for k in range(360):
    t = 2 * math.pi * k / 360; ring_.append(bs_pt(t, bs_R(t) + (3.0 if abs(math.remainder(t, 2 * math.pi)) < 0.25 else 2.5)))
f_pts, acc = [ring_[0]], 0.0
for p0, p1 in zip(ring_, ring_[1:] + ring_[:1]):
    acc += math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    if acc >= 2.5: f_pts.append(p1); acc = 0.0
f_pts.append(f_pts[0])
f_base = [W_(x, v, terrain_at(x, v)) for x, v in f_pts]
fence_bs = [cyl(p, (p[0], p[1], p[2] + 1.2), 0.03, 6) for p in f_base[:-1]] + [tube([(p[0], p[1], p[2] + h) for p in f_base], 0.012, 4) for h in (0.15, 0.65, 1.15)]
els_bs.append(element('IfcRailing', 'Stormwater basin: fence (h = 1.20 m, posts every 2.5 m)', merge(*fence_bs), part_drain, style('Fence (steel, galvanised)', (0.62, 0.64, 0.66)), 'FENCE'))
place(a_bs, els_bs)
print(f'stormwater basin: {vol_:.0f} m3 dug, rim {BS_RIM:.2f}, water {BS_ZW:.2f} (depth {BS_ZW - BS_RIM + BS_D:.2f}), stream bed {BS_ZST:.2f}, inlets {len(BS_INLETS)}, st {BS_S0:.0f}-{BS_S1:.0f} v {BS_V0:.1f}..{BS_V1:.1f}')

# ------------------------------------------------------------------ boundary fences of the railway (outside the ditches, 3 m)
CUR[0] = '03-Jord'
n_fp = 0
for side, sg in (('left', 1), ('right', -1)):
    runs_ = [[i for i in r if i < FILL_N and stations[i] not in BS_EXTRA] for r in ([i for i in range(len(stations)) if stations[i] <= BR_S0 - 3], [i for i in range(len(stations)) if stations[i] >= BR_S1 + 3])]
    parts_ = []
    for r in runs_:
        base_ = [world(frames[i], ditch[side]['prof'][i][3][0] + sg * 3.0, terrain_at(stations[i], ditch[side]['prof'][i][3][0] + sg * 3.0)) for i in r]
        parts_ += [cyl(p, (p[0], p[1], p[2] + 1.2), 0.025, 6) for p in base_] + [tube([(p[0], p[1], p[2] + h) for p in base_], 0.01, 4) for h in (0.40, 0.80, 1.20)]
        n_fp += len(base_)
    element('IfcRailing', f'Boundary fence {side} (h = 1.20 m, wire on steel posts every 5 m), 3 m outside the ditch', merge(*parts_), part_sub, style('Fence (steel, galvanised)', (0.62, 0.64, 0.66)), 'FENCE',
            psets={'Vispecta_Earthworks': {'Height_m': 1.2, 'PostSpacing_m': STEP, 'DistanceOutsideDitch_m': 3.0, **antaget}})
print('boundary fences: posts', n_fp)

# ------------------------------------------------------------------ noise barriers past the houses at 12+700 (both sides)
# Banedanmark, Anlægsmanual for Banedanmarks standardstøjskærme (November 2012) and its bilag A–H (standard barrier in
# hot-dip galvanised steel):
#  - 5.1.2: the inside of the screen elements at least 4.0 m from the track centre at the ground (4.40 m above 180 km/h);
#    at least 1.0 m from live parts
#  - 6.1: at most 2 m above the top of rail, curved towards the track; the elements on the outside of the posts so that
#    they cover posts and foundations; a continuous fender along the top
#  - 8.3.1: posts every 5 m; 2.5 m where the 1 m to OCS mast foundations, wells etc. cannot be kept
#  - 5.2.1: green/white emergency-exit direction signs every 50–100 m, 1.50 m above SO
#  - bilag B/C/E/F: 500 mm steel panels, the lowest at least 110 mm below the ground, curve R = 2700, absorbing
#    cassettes (expanded metal, 75 mm mineral wool, 80 mm), posts on driven steel piles
# Assumed: post centre 4.62 m from the track centre (absorber face 4.62 m: >= 4.0 m and clear of the cable trough), post
# HE 160 B, pile ø219 × 4.0 m, curved part the top 1.0 m, the extent around the houses.
CUR[0] = '03-Jord'
NB_S0, NB_S1, NB_H, NB_CURVE, NB_R, NB_V = 645.0, 760.0, 2.00, 1.00, 2.70, 4.62
st_nb = style('Noise barrier (hot-dip galvanised steel)', (0.66, 0.68, 0.70)); st_nba = style('Sound-absorbing cassette (expanded metal)', (0.52, 0.55, 0.57))
st_exit = style('Emergency exit sign (green/white, luminous)', (0.10, 0.62, 0.30))
nb_ps = {'Standard': 'Banedanmark, Anlægsmanual for Banedanmarks standardstøjskærme (November 2012) with bilag A–H, standard barrier in hot-dip galvanised steel',
         'Height_above_top_of_rail_m': NB_H, 'DistanceTrackCentre_to_inside_m': NB_V, 'DistanceTrackCentre_min_m': 4.0, 'PostSpacing_m': 5.0, 'PanelHeight_mm': 500,
         'TopCurveRadius_mm': 2700, 'Absorber': 'Expanded metal cassette, mineral wool 75 mm (80 mm)', 'LowestPanelBelowGround_mm': 110, 'Foundation': 'Driven steel pile',
         'Assumed': 'Post centre 4.62 m from the track centre, post HE 160 B, pile ø219 × 4.0 m, curved part 1.0 m'}
def nb_posts():   # every 5 m; a post within 1 m of an OCS mast foundation is replaced by two at half spacing
    out = []
    for p in [NB_S0 + 5.0 * j for j in range(int((NB_S1 - NB_S0) / 5.0) + 1)]:
        dm = min(abs(p - m) for m in mast_s)
        clear = math.hypot(dm, NB_V - (MAST_FACE + MAST_B / 2)) - FND_D / 2 - 0.08 >= 1.0
        out += [p] if clear else [x for x in (p - 2.5, p + 2.5) if NB_S0 <= x <= NB_S1]
    return sorted(set(out))
NB_POSTS = nb_posts()
n_nb = 0
for side, sg, ti in (('left (track 1)', 1, 0), ('right (track 2)', -1, 1)):
    def geo(x):   # post axis offset, ground and top level at station x; the curve bends towards the track
        v0 = TRACKS[ti] + sg * NB_V; sc = section(x, lambda v, x=x: terrain_at(x, v))
        return v0, sc['zp'](v0), track_pt(x, TRACKS[ti], 0, 0)[1] + NB_H
    def curve(v0, z0, zt, off):   # the barrier line (vertical, then an arc R towards the track), shifted off outwards
        zc0 = zt - NB_CURVE; pts_ = [(v0 + sg * off, z0), (v0 + sg * off, zc0)]
        for j in range(1, 5):
            a_ = math.asin(NB_CURVE / NB_R) * j / 4
            pts_.append((v0 + sg * (off - NB_R * (1 - math.cos(a_))), zc0 + NB_R * math.sin(a_)))
        return pts_
    G = {x: geo(x) for x in NB_POSTS}
    panels, absorb, posts, piles, fender, signs = [], [], [], [], [], []
    for x0, x1 in zip(NB_POSTS, NB_POSTS[1:]):
        (v0, zg0, zt0), (v1, zg1, zt1) = G[x0], G[x1]
        f0, f1 = frame(basis1, x0), frame(basis1, x1)
        cA, dA = curve(v0, zg0 - 0.15, zt0, 0.08), curve(v0, zg0 - 0.15, zt0, 0.16)   # panels on the outside of the posts
        cB, dB = curve(v1, zg1 - 0.15, zt1, 0.08), curve(v1, zg1 - 0.15, zt1, 0.16)
        for j in range(len(cA) - 1):
            panels.append(gloft('p', [x0, x1], [f0, f1], [{'p': [cA[j], cA[j + 1], dA[j + 1], dA[j]]}, {'p': [cB[j], cB[j + 1], dB[j + 1], dB[j]]}]))
        ab = lambda v_, zg_, zt_: [(v_, zg_ + 0.10), (v_ + sg * 0.08, zg_ + 0.10), (v_ + sg * 0.08, zt_ - NB_CURVE), (v_, zt_ - NB_CURVE)]
        absorb.append(gloft('p', [x0 + 0.09, x1 - 0.09], [frame(basis1, x0 + 0.09), frame(basis1, x1 - 0.09)], [{'p': ab(v0, zg0, zt0)}, {'p': ab(v1, zg1, zt1)}]))
        fender.append(cyl(world(f0, curve(v0, 0, zt0, 0.12)[-1][0], zt0 + 0.03), world(f1, curve(v1, 0, zt1, 0.12)[-1][0], zt1 + 0.03), 0.06, 8))
    for x in NB_POSTS:   # posts (HE 160 B as a square tube of the same size) on driven piles
        v0, zg, zt = G[x]; fr = frame(basis1, x); c_ = curve(v0, zg - 0.30, zt, 0.0)
        posts += [cyl(world(fr, p_[0], p_[1]), world(fr, q_[0], q_[1]), 0.113, 4) for p_, q_ in zip(c_, c_[1:])]
        piles.append(cyl(world(fr, v0, zg - 4.30), world(fr, v0, zg - 0.30), 0.11, 12))
    for x in (NB_S0 + 30.0, NB_S1 - 30.0):   # exit direction signs on the track side, 1.50 m above SO (5.2.1)
        v0, zg, zt = geo(x); zs = zt - NB_H + 1.50; vs_ = v0 - sg * 0.12
        signs.append(gloft('p', [x - 0.20, x + 0.20], [frame(basis1, x - 0.20), frame(basis1, x + 0.20)],
                           [{'p': [(vs_, zs - 0.10), (vs_ + sg * 0.02, zs - 0.10), (vs_ + sg * 0.02, zs + 0.10), (vs_, zs + 0.10)]}] * 2))
    a_nb = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Noise barrier {side}, st. {START_STATION + NB_S0:.0f}–{START_STATION + NB_S1:.0f} (2.0 m above top of rail)', predefined_type='USERDEFINED')
    a_nb.ObjectType = 'NOISEBARRIER'
    run('geometry.edit_object_placement', product=a_nb); run('spatial.assign_container', products=[a_nb], relating_structure=part_sub); fagtag(a_nb)
    run('pset.edit_pset', pset=run('pset.add_pset', product=a_nb, name='Vispecta_NoiseBarrier'), properties={**nb_ps, 'Side': side, 'Length_m': NB_S1 - NB_S0, 'Posts': len(NB_POSTS)})
    place(a_nb, [element('IfcWall', f'Noise barrier {side}: steel panels 500 mm on the outside of the posts (curved top, R 2700)', merge(*panels), part_sub, st_nb, 'USERDEFINED', 'NOISEBARRIER'),
                 element('IfcCovering', f'Noise barrier {side}: sound-absorbing cassettes on the track side', merge(*absorb), part_sub, st_nba, 'CLADDING'),
                 element('IfcMember', f'Noise barrier {side}: posts HE 160 B every 5.0 m (2.5 m by the OCS masts)', merge(*posts), part_sub, st_nb, 'POST'),
                 element('IfcMember', f'Noise barrier {side}: continuous top fender', merge(*fender), part_sub, st_nb, 'USERDEFINED', 'TOPFENDER'),
                 element('IfcPile', f'Noise barrier {side}: driven steel piles ø219 × 4.0 m', merge(*piles), part_sub, st_nb, 'DRIVEN'),
                 element('IfcSign', f'Noise barrier {side}: emergency exit direction signs (green/white, luminous), 1.50 m above SO', merge(*signs), part_sub, st_exit, 'PICTORAL')])
    n_nb += len(NB_POSTS)
print('noise barriers: posts', n_nb, 'at', NB_POSTS)

# ------------------------------------------------------------------ buildings beside the line (two houses, a barn, a technical building)
CUR[0] = '16-Bygninger'
def building(name, use, s_c, v_c, L, W, h_e, pitch, wall_rgb, roof_rgb, windows, door_side=1):
    """A simple building: L along the track (a), W across it (v), eaves height h_e, gable roof with the ridge across the track (pitch in degrees, 0 = flat)."""
    fr = frame(basis1, s_c); zg = max(terrain_at(s_c + da, v_c + dv) for da in (-L / 2, L / 2) for dv in (-W / 2, W / 2)) + 0.15
    P = lambda x, y, z: w3(fr, v_c + x, y, z); t = 0.40
    bld = run('root.create_entity', ifc_class='IfcBuilding', name=name)
    sto = run('root.create_entity', ifc_class='IfcBuildingStorey', name='Ground floor')
    run('aggregate.assign_object', relating_object=site, products=[bld]); run('aggregate.assign_object', relating_object=bld, products=[sto])
    for p_ in (bld, sto): run('geometry.edit_object_placement', product=p_)
    bld.ElevationOfRefHeight = round(zg, 3); sto.Elevation = round(zg, 3)
    run('pset.edit_pset', pset=run('pset.add_pset', product=bld, name='Vispecta_Buildings'),
        properties={'Use': use, 'Storeys': 1, 'FootprintArea_m2': round(L * W, 1), 'EavesHeight_m': h_e, 'RoofPitch_deg': pitch, 'Station': START_STATION + s_c, 'Offset_m': v_c, **antaget})
    st_w, st_r = style(f'Facade ({use})', wall_rgb), style(f'Roof ({use})', roof_rgb)
    element('IfcSlab', f'{name}: ground slab', pbox(P, -W / 2, W / 2, -L / 2, L / 2, zg - 0.45, zg), sto, style('Concrete (foundation)', (0.70, 0.70, 0.68)), 'BASESLAB')
    for nm, box_ in (('south', (-W / 2, W / 2, -L / 2, -L / 2 + t)), ('north', (-W / 2, W / 2, L / 2 - t, L / 2)),
                     ('track side' if v_c > 0 else 'field side', (-W / 2, -W / 2 + t, -L / 2 + t, L / 2 - t)), ('field side' if v_c > 0 else 'track side', (W / 2 - t, W / 2, -L / 2 + t, L / 2 - t))):
        element('IfcWall', f'{name}: wall {nm}', pbox(P, *box_, zg, zg + h_e), sto, st_w, 'SOLIDWALL')
    ov = 0.40
    if pitch:
        z_r = zg + h_e + (L / 2 + ov) * math.tan(math.radians(pitch))
        tri = [(-L / 2 - ov, zg + h_e - 0.05), (L / 2 + ov, zg + h_e - 0.05), (0.0, z_r)]
        roof = xloft(fr, [(v_c - W / 2 - ov, tri), (v_c + W / 2 + ov, tri)])
    else:
        roof = pbox(P, -W / 2 - 0.15, W / 2 + 0.15, -L / 2 - 0.15, L / 2 + 0.15, zg + h_e, zg + h_e + 0.30)
    element('IfcRoof', f'{name}: roof' + (f' (gable, {pitch}°)' if pitch else ' (flat)'), roof, sto, st_r, 'GABLE_ROOF' if pitch else 'FLAT_ROOF')
    wins = []
    for x in windows:   # windows in both long walls (south and north), at offset x from the centre
        for y0, y1 in ((-L / 2 - 0.04, -L / 2 + 0.02), (L / 2 - 0.02, L / 2 + 0.04)):
            wins.append(pbox(P, x - 0.6, x + 0.6, y0, y1, zg + 0.9, zg + 2.2))
    if wins: element('IfcWindow', f'{name}: windows ({len(wins)})', merge(*wins), sto, style('Window (glass, dark)', (0.20, 0.26, 0.32)), 'WINDOW')
    xd = door_side * (W / 2 + 0.04)
    element('IfcDoor', f'{name}: door', pbox(P, min(xd, xd - door_side * 0.08), max(xd, xd - door_side * 0.08), -0.5, 0.5, zg, zg + 2.1), sto, style('Door (wood)', (0.40, 0.28, 0.18)), 'DOOR')
    return bld
BUILDINGS = [('House, Banevej 12', 'Dwelling', 700.0, 30.0, 9.0, 13.0, 3.0, 45, (0.86, 0.78, 0.52), (0.62, 0.25, 0.18), [-4.0, -1.0, 2.5, 5.0], 1),
             ('House, Banevej 15', 'Dwelling', 702.0, -39.0, 8.5, 12.0, 2.9, 40, (0.92, 0.92, 0.90), (0.20, 0.20, 0.22), [-3.5, 0.0, 3.5], -1),
             ('Barn, Banevej 15', 'Agricultural storage', 774.0, -40.0, 12.0, 22.0, 4.5, 25, (0.55, 0.16, 0.12), (0.58, 0.60, 0.60), [], -1),
             ('Technical building (signalling and telecom)', 'Railway technical building', 430.0, -24.0, 3.6, 6.0, 3.0, 0, (0.62, 0.62, 0.60), (0.25, 0.25, 0.27), [], 1)]
TASK_ELS = {}   # schedule (4D): task key -> elements
for b_ in BUILDINGS:
    n0 = len(FAG.get('16-Bygninger', [])); building(*b_)
    TASK_ELS[b_[0]] = FAG['16-Bygninger'][n0:]
print('buildings', len(BUILDINGS))

# ------------------------------------------------------------------ 132 kV overhead line crossing the railway
CUR[0] = '11-Hoejspaending'
fac_hv = facility('132 kV overhead line (existing)')
S_HV, HV_SKEW = 480.0, math.radians(15.0)       # crossing at 12+480, 15 degrees off square
fr_hv = frame(basis1, S_HV)
def hv_va(u, w):   # line coordinates (u along the line, w across it) -> (v, a) at the crossing
    return VR + u * math.cos(HV_SKEW) - w * math.sin(HV_SKEW), u * math.sin(HV_SKEW) + w * math.cos(HV_SKEW)
def hv_pt(u, w, z):
    v, a = hv_va(u, w)
    return w3(fr_hv, v, a, z)
TW_B, TW_T, TW_H, TW_PEAK = 6.0, 1.6, 30.0, 34.0  # tower: base and top width, body height, earth wire peak
ARMS = [(20.0, 6.5), (25.5, 4.5)]                  # crossarms: height, half length
PHASES = [(20.0, -6.0), (20.0, 6.0), (25.5, 4.0)]  # attachment of the phases: arm height, offset w
INS_L, SAG, SAG_EW = 1.60, 2.20, 1.80
st_tw = style('Lattice tower (steel, galvanised)', (0.58, 0.60, 0.62)); st_hvf = style('Foundation (concrete)', (0.70, 0.70, 0.68))
st_hvi = style('Insulator (glass)', (0.35, 0.55, 0.45)); st_hvc = style('Overhead conductor (Al/St)', (0.25, 0.25, 0.27))
hv_ps = {'Voltage': '132 kV, 50 Hz, 1 circuit', 'Conductor': 'Al/St 380/50', 'Span_m': None, **antaget}
towers = []
for nm, u0 in (('north', 50.0), ('south', -52.0)):
    v0, a0 = hv_va(u0, 0.0); z0 = terrain_at(S_HV + a0, v0)
    P = lambda x, y, z, u0=u0, z0=z0: hv_pt(u0 + y, x, z0 + z)
    half = lambda z: (TW_B + (TW_T - TW_B) * min(z, TW_H) / TW_H) / 2
    corner = lambda sx, sy, z: P(sx * half(z), sy * half(z), z)
    parts = []
    lv = [0.3, 5.0, 10.0, 14.5, 18.5, 20.0, 23.0, 25.5, TW_H]
    for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        parts.append(tube([corner(sx, sy, z) for z in lv], 0.09, 6))                       # legs
    faces = [((1, 1), (-1, 1)), ((-1, 1), (-1, -1)), ((-1, -1), (1, -1)), ((1, -1), (1, 1))]
    for za, zb in zip(lv, lv[1:]):
        for (c0, c1) in faces:
            parts.append(cyl(corner(*c0, zb), corner(*c1, zb), 0.05, 6))                    # horizontals
            parts.append(cyl(corner(*c0, za), corner(*c1, zb), 0.04, 6))                    # X bracing
            parts.append(cyl(corner(*c1, za), corner(*c0, zb), 0.04, 6))
    for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        parts.append(cyl(corner(sx, sy, TW_H), P(0, 0, TW_PEAK), 0.06, 6))                  # peak for the earth wire
    for z_a, hl in ARMS:                                                                     # crossarms (triangular trusses)
        for sy in (1, -1):
            parts.append(cyl(P(-hl, sy * 0.6, z_a), P(hl, sy * 0.6, z_a), 0.06, 6))
            parts.append(cyl(P(-hl, 0, z_a + 1.4), P(hl, 0, z_a + 1.4), 0.05, 6))
            for sx in (1, -1):
                parts.append(cyl(P(sx * hl, sy * 0.6, z_a), P(sx * half(z_a + 1.4), 0, z_a + 1.4), 0.04, 6))
    a_tw = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Lattice tower {nm} (132 kV, h = {TW_PEAK:.0f} m)', predefined_type='MAST')
    run('geometry.edit_object_placement', product=a_tw); run('spatial.assign_container', products=[a_tw], relating_structure=fac_hv); fagtag(a_tw)
    tw_el = element('IfcMember', f'Lattice tower {nm}, steelwork', merge(*parts), fac_hv, st_tw, 'MEMBER',
                    psets={'Vispecta_PowerLine': {**hv_ps, 'TowerHeight_m': TW_PEAK, 'BaseWidth_m': TW_B}})
    fnd = merge(*[pbox(P, sx * TW_B / 2 - 0.8, sx * TW_B / 2 + 0.8, sy * TW_B / 2 - 0.8, sy * TW_B / 2 + 0.8, -2.5, 0.3) for sx in (1, -1) for sy in (1, -1)])
    f_el = element('IfcFooting', f'Tower foundation {nm} (4 pcs. 1.6 × 1.6 × 2.8 m)', fnd, fac_hv, st_hvf, 'PAD_FOOTING')
    ins = merge(*[cyl(P(w_, 0, z_a), P(w_, 0, z_a - INS_L), 0.09, 8) for z_a, w_ in PHASES])
    i_el = element('IfcDiscreteAccessory', f'Insulator strings {nm} (3 pcs., {INS_L:.1f} m)', ins, fac_hv, st_hvi, 'INSULATOR')
    place(a_tw, [tw_el, f_el, i_el])
    towers.append((u0, z0))
(u1, z1), (u2, z2) = towers
hv_ps['Span_m'] = u1 - u2
hv_clear = []
def hv_wire(w_, h1, h2, sag, r, name, ps):
    pts_ = []
    for i in range(41):
        t = i / 40
        pts_.append(hv_pt(u1 + (u2 - u1) * t, w_, z1 + h1 + (z2 - z1 + h2 - h1) * t - 4 * sag * t * (1 - t)))
    for c in TRACKS:   # height above SO where the wire crosses a track centre
        u_c = (c - VR + w_ * math.sin(HV_SKEW)) / math.cos(HV_SKEW); t = (u_c - u1) / (u2 - u1)
        a_c = u_c * math.sin(HV_SKEW) + w_ * math.cos(HV_SKEW)
        hv_clear.append(z1 + h1 + (z2 - z1 + h2 - h1) * t - 4 * sag * t * (1 - t) - track_pt(S_HV + a_c, c, 0.0, 0.0)[1])
    return element('IfcCableSegment', name, tube(pts_, r, 8), fac_hv, st_hvc, 'CONDUCTORSEGMENT', psets={'Vispecta_PowerLine': ps})
for j, (z_a, w_) in enumerate(PHASES):
    hv_wire(w_, z_a - INS_L, z_a - INS_L, SAG, 0.016, f'Phase L{j + 1} (Al/St 380/50)', {**hv_ps, 'Sag_m': SAG})
hv_wire(0.0, TW_PEAK, TW_PEAK, SAG_EW, 0.010, 'Earth wire (OPGW)', {**hv_ps, 'Sag_m': SAG_EW})
print(f'132 kV line at {START_STATION + S_HV:.0f}: span {u1 - u2:.0f} m, lowest wire {min(hv_clear):.2f} m above SO')

# ------------------------------------------------------------------ road bridge over the railway (3 spans, between two masts)
# A post-tensioned concrete slab bridge with cantilevers and haunches over the piers, a two-lane road with
# a footway on the north side. Across the road (a, along the track): edge beam S | safety zone | carriageway
# 2 x 3.50 m | kerb | footway 2.60 m | edge beam N. All values assumed.
CUR[0] = '12-Vejbro'
S_RB = min(((a + b) / 2 for a, b in zip(mast_s, mast_s[1:])), key=lambda m: abs(m - 760.0))
fr_rb = frame(basis1, S_RB); k_rb = k_at(S_RB); sec_rb = secs[k_rb]
P_rb = lambda v, a, z: w3(fr_rb, v, a, z)
RB_W, RB_KB = 6.25, 0.50                         # half width, edge beam width
CW0, CW1, FW1 = -4.00, 3.00, 3.15                # carriageway from - to, kerb to (the footway is from FW1 to RB_W - RB_KB)
RB_PAVE, RB_MEM, RB_FW = 0.10, 0.01, 0.12        # asphalt, waterproofing, footway above the asphalt
RB_XF, RB_RV, RB_CLEAR = 0.025, 1500.0, 7.80     # cross fall (to the south), crest radius, SO -> soffit
RB_H0, RB_HP, RB_HL = 0.95, 1.50, 7.0            # slab depth in the span, over the piers, length of the haunch
RB_CORE, RB_CANT = 3.50, (0.45, 0.25)            # half width of the full depth, cantilever depth at its root and tip
v_al = ditch['left']['prof'][k_rb][3][0] + 8.0; v_ar = ditch['right']['prof'][k_rb][3][0] - 8.0   # abutments beyond the ditches
v_pl = sec_rb['toe_l'][0] - 0.5; v_pr = sec_rb['toe_r'][0] + 0.5                                      # piers at the embankment toes
def rb_h(v):   # slab depth: haunched over the piers
    d = min(abs(v - v_pl), abs(v - v_pr))
    return RB_H0 + (RB_HP - RB_H0) * max(0.0, 1 - d / RB_HL) ** 2
crest = lambda v: (v - VR) ** 2 / (2 * RB_RV)
so_max = max(track_pt(S_RB + da, c, u, 0.0)[1] for c in TRACKS for u in (-RHD / 2, RHD / 2) for da in (-RB_CORE, RB_CORE))
RB_Z0 = so_max + RB_CLEAR + max(rb_h(c + u) + crest(c + u) for c in TRACKS for u in (-1.0, 1.0)) + RB_PAVE + RB_MEM + RB_XF * RB_CORE + 0.02
zr = lambda v, a=0.0: RB_Z0 - crest(v) + RB_XF * a       # top of the asphalt (also outside the carriageway, as a reference plane)
zs = lambda v, a=0.0: zr(v, a) - RB_PAVE - RB_MEM        # top of the concrete
road = run('root.create_entity', ifc_class='IfcRoad', name='Municipal road (overpass)')
rb = run('root.create_entity', ifc_class='IfcBridge', name=f'Road bridge over the railway, st. {START_STATION + S_RB:.0f}', predefined_type='GIRDER')
rb_sup = run('root.create_entity', ifc_class='IfcBridgePart', name='Superstructure (deck and equipment)', predefined_type='SUPERSTRUCTURE')
rb_sub = run('root.create_entity', ifc_class='IfcBridgePart', name='Substructure (abutments and piers)', predefined_type='SUBSTRUCTURE')
run('aggregate.assign_object', relating_object=site, products=[road, rb])
run('aggregate.assign_object', relating_object=rb, products=[rb_sup, rb_sub])
for p_ in (road, rb, rb_sup, rb_sub): run('geometry.edit_object_placement', product=p_)
for p_ in (rb_sup, rb_sub): p_.UsageType = 'LONGITUDINAL'
st_rbc = style('Concrete (road bridge)', (0.76, 0.76, 0.74)); st_asf = style('Asphalt', (0.22, 0.22, 0.24)); st_mem = style('Waterproofing', (0.10, 0.10, 0.12))
st_fill = style('Road embankment (sand fill)', (0.78, 0.70, 0.52)); st_rail = style('Safety barrier (steel)', (0.62, 0.64, 0.66))
st_mark = style('Road marking (white)', (0.97, 0.97, 0.95)); st_kerb = style('Kerb (granite)', (0.55, 0.55, 0.58)); st_fw = style('Footway (asphalt, light)', (0.42, 0.42, 0.44))
st_scr = style('Protection screen (steel, green)', (0.25, 0.42, 0.32)); st_brg = style('Bearing (elastomeric)', (0.15, 0.15, 0.15)); st_jnt = style('Expansion joint (steel)', (0.35, 0.36, 0.38))
st_lamp = style('Lighting column (galvanised)', (0.66, 0.68, 0.70)); st_gully = style('Gully (cast iron)', (0.12, 0.12, 0.12))
rb_ps = {'Clearance_SO_to_soffit_min_m': RB_CLEAR, 'Spans_m': f'{v_al - v_pl:.1f} + {v_pl - v_pr:.1f} + {v_pr - v_ar:.1f}', 'Carriageway_m': CW1 - CW0,
         'Footway_m': round(RB_W - RB_KB - FW1, 2), 'CrossFall': '25 o/oo', 'SlabDepth_span_m': RB_H0, 'SlabDepth_over_pier_m': RB_HP, **antaget}
v_d0, v_d1 = v_ar - 0.25, v_al + 0.25            # deck ends (on the abutment seats), 0.05 m gap to the back walls
vs_deck = sorted(set([v_d0, v_d1] + [v / 2 for v in range(math.ceil(2 * v_d0), math.floor(2 * v_d1) + 1)]))
def deck_sec(v):   # slab with cantilevers, between the edge beams; top at zs(v, a)
    h, (hr, ht) = rb_h(v), RB_CANT; e = RB_W - RB_KB
    return [(-e, zs(v, -e) - ht), (-RB_CORE - 0.75, zs(v, -RB_CORE - 0.75) - hr), (-RB_CORE, zs(v, -RB_CORE) - h), (RB_CORE, zs(v, RB_CORE) - h),
            (RB_CORE + 0.75, zs(v, RB_CORE + 0.75) - hr), (e, zs(v, e) - ht), (e, zs(v, e)), (-e, zs(v, -e))]
element('IfcSlab', 'Bridge deck (post-tensioned concrete, 3 spans, haunched over the piers)', xloft(fr_rb, [(v, deck_sec(v)) for v in vs_deck]),
        rb_sup, st_rbc, 'USERDEFINED', 'BRIDGEDECK', psets={'Vispecta_RoadBridge': rb_ps})
e_ = RB_W - RB_KB
element('IfcCovering', 'Waterproofing (10 mm, welded bitumen membrane)', xloft(fr_rb, [(v, [(-e_, zs(v, -e_)), (e_, zs(v, e_)), (e_, zs(v, e_) + RB_MEM), (-e_, zs(v, -e_) + RB_MEM)]) for v in vs_deck]),
        rb_sup, st_mem, 'MEMBRANE')
for nm, sg in (('south', -1), ('north', 1)):   # edge beams with a drip nose, 0.25 m above the asphalt
    a_in, a_out = sg * e_, sg * RB_W
    sec_kb = lambda v: [(a_in, zs(v, a_in) - RB_CANT[1]), (a_out - sg * 0.05, zs(v, a_in) - RB_CANT[1] - 0.10), (a_out, zs(v, a_in) - RB_CANT[1] - 0.10),
                        (a_out, zr(v, a_in) + 0.25), (a_in, zr(v, a_in) + 0.25)]
    element('IfcBeam', f'Edge beam {nm} (with drip nose)', xloft(fr_rb, [(v, sec_kb(v)[::sg]) for v in vs_deck]), rb_sup, st_rbc, 'EDGEBEAM')
# carriageway, kerb, footway and markings (on the bridge and on the approaches)
vs_road = sorted(set([V_R + i * (V_L - V_R) / 60 for i in range(61)] + vs_deck))
flat = lambda a0, a1, z0, z1, vs_: xloft(fr_rb, [(v, [(a0, z0(v, a0)), (a1, z0(v, a1)), (a1, z1(v, a1)), (a0, z1(v, a0))]) for v in vs_])
rb_pave = element('IfcPavement', 'Asphalt surface and base course, carriageway 2 × 3.50 m', flat(-e_, CW1, lambda v, a: zr(v, a) - RB_PAVE, zr, vs_road), road, st_asf, 'FLEXIBLE')
element('IfcKerb', 'Granite kerb 15 × 30 cm (12 cm upstand)', flat(CW1, FW1, lambda v, a: zr(v, a) - 0.18, lambda v, a: zr(v, CW1) + RB_FW, vs_road), road, st_kerb, None,
        psets={'Vispecta_RoadBridge': {'Material': 'Granite', 'Upstand_m': RB_FW, **antaget}})
element('IfcCourse', 'Footway (asphalt on build-up)', flat(FW1, e_, lambda v, a: zr(v, a) - RB_PAVE, lambda v, a: zr(v, CW1) + RB_FW, vs_road), road, st_fw, 'PAVEMENT')
def mark(a, v0, v1, w=0.12):   # a road marking: 3 mm thick on the asphalt
    vs_ = [v0 + (v1 - v0) * i / max(1, math.ceil(abs(v1 - v0) / 4)) for i in range(max(1, math.ceil(abs(v1 - v0) / 4)) + 1)]
    return flat(a - w / 2, a + w / 2, lambda v, a_: zr(v, a_), lambda v, a_: zr(v, a_) + 0.003, vs_)
dash = [v for v in [V_R + 12.0 * i for i in range(int((V_L - V_R) / 12) + 1)] if v + 3.0 <= V_L]
rb_marks = [element('IfcSurfaceFeature', 'Edge lines (white, 12 cm)', merge(mark(CW0 + 0.15, V_R, V_L), mark(CW1 - 0.15, V_R, V_L)), None, st_mark, 'LINEMARKING'),
           element('IfcSurfaceFeature', 'Centre line (white, 3 m dash / 9 m gap)', merge(*[mark((CW0 + CW1) / 2, v, v + 3.0, 0.10) for v in dash]), None, st_mark, 'LINEMARKING')]
f.createIfcRelAdheresToElement(ifcopenshell.guid.new(), None, None, None, rb_pave, rb_marks)   # the markings are painted on the asphalt
# safety barriers (N2 W2, W-beam on posts every 2 m) on both sides of the carriageway along the whole road,
# over the bridge too: south on the edge beam (with a handrail at 1.20 m over the railway), north between the
# carriageway and the footway; a pedestrian railing (balusters) on the north edge beam
v_rail = [v for v in vs_deck if abs(v - round(v)) < 1e-9 and v_d0 + 0.5 < v < v_d1 - 0.5]
v_bar = [V_R + 1.0 + i for i in range(int(V_L - V_R - 2.0) + 1)]   # the whole road, every metre
on_deck = lambda v: v_d0 < v < v_d1
a_s = -RB_W + RB_KB / 2; a_n = RB_W - RB_KB / 2; a_nb = CW1 + 0.45
for nm, a_p, sg, base in (('south', a_s, 1, lambda v: zr(v, -e_) + (0.25 if on_deck(v) else 0.0)),
                          ('north', a_nb, -1, lambda v: zr(v, CW1) + RB_FW)):
    zb = (lambda v: zr(v, -e_)) if sg > 0 else (lambda v: zr(v, CW1) + RB_FW)   # the beam follows the road, not the edge beam step
    posts = [pbox(P_rb, v - 0.05, v + 0.05, a_p - 0.05, a_p + 0.05, base(v) - (0.0 if on_deck(v) else 0.6), zb(v) + 0.75) for v in v_bar[::2]]
    a0, a1 = sorted((a_p + sg * 0.05, a_p + sg * 0.20))
    wbeam = xloft(fr_rb, [(v, [(a0, zb(v) + 0.45), (a1, zb(v) + 0.45), (a1, zb(v) + 0.76), (a0, zb(v) + 0.76)]) for v in v_bar])
    extra = [tube([P_rb(v, a_s, zr(v, -e_) + 1.20) for v in v_rail], 0.045, 8)] + [cyl(P_rb(v, a_s, zr(v, -e_) + 0.75), P_rb(v, a_s, zr(v, -e_) + 1.20), 0.03, 6) for v in v_rail[::2]] if sg > 0 else []
    element('IfcRailing', f'Safety barrier {nm} (N2 W2, steel W-beam on posts), along the road and over the bridge' + (', with a handrail h = 1.20 m on the bridge' if sg > 0 else ''),
            merge(*posts, wbeam, *extra), road, st_rail, 'GUARDRAIL',
            psets={'Vispecta_RoadBridge': {'ContainmentClass': 'N2 W2', 'WorkingWidth': 'W2', 'Height_m': 0.76, 'PostSpacing_m': 2.0, 'Length_m': round(v_bar[-1] - v_bar[0], 1), **antaget}})
bal = [cyl(P_rb(v, a_n, zr(v, e_) + 0.25), P_rb(v, a_n, zr(v, e_) + 1.15), 0.012, 5) for v in [v_d0 + 0.6 + 0.15 * i for i in range(int((v_d1 - v_d0 - 1.2) / 0.15) + 1)]]
rails_n = [tube([P_rb(v, a_n, zr(v, e_) + h) for v in v_rail], r, 8) for h, r in ((1.20, 0.04), (0.30, 0.025))]
element('IfcRailing', 'Railing north (vertical balusters, h = 1.20 m)', merge(*bal, *rails_n, *[pbox(P_rb, v - 0.04, v + 0.04, a_n - 0.04, a_n + 0.04, zr(v, e_) + 0.25, zr(v, e_) + 1.20) for v in v_rail[::2]]),
        rb_sup, st_rail, 'BALUSTRADE')
# protection screens over the electrified tracks, 2.0 m high on the edge beams: behind the barrier (south), inside the railing (north)
scr_v = (TRACKS[1] - 6.0, TRACKS[0] + 6.0)
for nm, a_, sg in (('south', a_s - 0.10, -1), ('north', a_n - 0.10, 1)):
    vs_ = [scr_v[0] + (scr_v[1] - scr_v[0]) * i / 8 for i in range(9)]
    zb_ = lambda v: zr(v, sg * e_) + 0.25
    element('IfcPlate', f'Protection screen {nm} over the tracks (h = 2.0 m, steel plate)', xloft(fr_rb, [(v, [(a_ - 0.005, zb_(v)), (a_ + 0.005, zb_(v)), (a_ + 0.005, zb_(v) + 2.0), (a_ - 0.005, zb_(v) + 2.0)]) for v in vs_]),
            rb_sup, st_scr, 'USERDEFINED', 'PROTECTIONSCREEN', psets={'Vispecta_RoadBridge': {'Purpose': 'Protection against touching the overhead contact line (25 kV)', 'Height_m': 2.0, **antaget}})
# screen roofs over the tracks on both bridge faces, after DAV Nordic's (photos from Rasmus): a row of separate
# panels side by side along the bridge, each a hot-dip galvanised steel frame with a perforated plate infill,
# slightly arched across its width (a scalloped outer edge), falling towards the bridge (what lands on it stays off the track); steel brackets under the panel
# joints, fixed to the edge beam face with a strut below; a yellow high-voltage warning sign near the outer edge
# of every panel. Panels 1.25 m wide, 2.00 m out from the bridge face, rising outwards 1:6. All dimensions assumed.
ST_OUT, ST_PAN, ST_FALL, ST_ARCH = 2.00, 1.25, 1 / 6, 0.05
st_stf = style('Screen roof frame (steel, hot-dip galvanised)', (0.60, 0.62, 0.64))
st_per = style('Screen roof panel (perforated plate)', (0.74, 0.76, 0.78))
st_warn = style('Warning sign (yellow)', (0.98, 0.80, 0.05))
n_pan = int(round((scr_v[1] - scr_v[0]) / ST_PAN))
v_st = [scr_v[0] + ST_PAN * i for i in range(n_pan + 1)]
for nm, sg in (('south', -1), ('north', 1)):
    a0_, a1_ = sg * RB_W, sg * (RB_W + ST_OUT)
    # top of the frame: 0.10 m below the edge beam top at the bridge face, rising outwards (falls towards the bridge)
    zt_ = lambda v, a: zr(v, sg * e_) + 0.15 + (abs(a) - RB_W) * ST_FALL
    rect = lambda v, b0, b1, d0, d1: [(b0, zt_(v, b0) - d1), (b1, zt_(v, b1) - d1), (b1, zt_(v, b1) - d0), (b0, zt_(v, b0) - d0)][::sg]
    A = lambda x: a0_ + sg * x   # offset x out from the bridge face
    frame_, infill, signs = [], [], []
    for p0, p1 in zip(v_st, v_st[1:]):
        q0, q1 = p0 + 0.01, p1 - 0.01   # 20 mm joints between the panels
        # panel frame (60 x 60): the two sides across, the inner and outer edges along, arched like the infill
        for c0, c1 in ((q0, q0 + 0.06), (q1 - 0.06, q1)):
            frame_.append(xloft(fr_rb, [(v, rect(v, a0_, a1_, 0.0, 0.06)) for v in (c0, c1)]))
        vs_p = [q0 + (q1 - q0) * i / 8 for i in range(9)]
        arch = lambda v: ST_ARCH * math.sin(math.pi * (v - q0) / (q1 - q0))
        for x0, x1 in ((0.0, 0.06), (ST_OUT - 0.06, ST_OUT)):
            b0, b1 = A(x0), A(x1)
            frame_.append(xloft(fr_rb, [(v, [(a_, z_ + arch(v)) for a_, z_ in rect(v, b0, b1, 0.0, 0.06)]) for v in vs_p]))
        infill.append(xloft(fr_rb, [(v, [(a_, z_ + arch(v)) for a_, z_ in rect(v, A(0.06), A(ST_OUT - 0.06), 0.03, 0.033)]) for v in vs_p]))
        # warning sign: a yellow triangle (side 0.20 m) lying on the panel, 0.25 m from the outer edge
        vc, x_s = (q0 + q1) / 2, ST_OUT - 0.25
        signs.append(xloft(fr_rb, [(vc - 0.10, [(a_, z_ + arch(vc)) for a_, z_ in rect(vc, A(x_s - 0.005), A(x_s + 0.005), -0.004, 0.0)]),
                                   (vc + 0.10, [(a_, z_ + arch(vc)) for a_, z_ in rect(vc, A(x_s - 0.10), A(x_s + 0.10), -0.004, 0.0)])]))
    for v in v_st:   # brackets (RHS 100 x 100) under the joints, a strut and a base plate on the edge beam face
        frame_.append(xloft(fr_rb, [(v_, rect(v_, a0_, A(ST_OUT - 0.10), 0.06, 0.16)) for v_ in (v - 0.05, v + 0.05)]))
        frame_.append(cyl(P_rb(v, a0_, zt_(v, a0_) - 0.55), P_rb(v, A(1.20), zt_(v, A(1.20)) - 0.16), 0.035, 8))
        frame_.append(pbox(P_rb, v - 0.12, v + 0.12, *sorted((a0_, A(0.015))), zt_(v, a0_) - 0.60, zt_(v, a0_) - 0.06))
    ps_ = {'Purpose': 'Keeps people and objects away from the overhead contact line (25 kV)', 'Cantilever_m': ST_OUT, 'Fall_towards_bridge': '1:6',
           'PanelWidth_m': ST_PAN, 'Panels': n_pan, **antaget}
    a_st = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Screen roof {nm} over the tracks ({n_pan} panels, {ST_OUT:.2f} m out from the bridge face)', predefined_type='USERDEFINED')
    a_st.ObjectType = 'SCREENROOF'
    run('geometry.edit_object_placement', product=a_st); run('spatial.assign_container', products=[a_st], relating_structure=rb_sup); fagtag(a_st)
    place(a_st, [element('IfcMember', f'Screen roof {nm}: steel frames and brackets', merge(*frame_), rb_sup, st_stf, 'MEMBER',
                         psets={'Vispecta_RoadBridge': {**ps_, 'Material': 'Steel S355, hot-dip galvanised (EN ISO 1461)', 'Execution': 'EXC3'}}),
                 element('IfcPlate', f'Screen roof {nm}: perforated panels ({n_pan} × {ST_PAN:.2f} m, slightly arched)', merge(*infill), rb_sup, st_per, 'USERDEFINED', 'SCREENROOF',
                         psets={'Vispecta_RoadBridge': {**ps_, 'Material': 'Perforated plate (aluminium)'}}),
                 element('IfcSign', f'Screen roof {nm}: high-voltage warning signs ({n_pan})', merge(*signs), rb_sup, st_warn, 'WARNING',
                         psets={'Vispecta_RoadBridge': {'Text': 'Danger: high voltage (25 kV)', **antaget}})])
# gullies on the low (south) side every 10 m on the deck
for j, v in enumerate([v for v in range(math.ceil(v_d0 + 2), math.floor(v_d1 - 2) + 1) if v % 10 == 0]):
    element('IfcWasteTerminal', f'Gully {j + 1} (cast iron 300 × 500)', pbox(P_rb, v - 0.25, v + 0.25, CW0 + 0.02, CW0 + 0.32, zs(v, CW0) - 0.30, zr(v, CW0) + 0.002), rb_sup, st_gully, 'GULLYTRAP')
# lighting columns on the footway near the abutments (not over the tracks), 8 m, with a short arm
# and on the approaches every 25 m (lighting class M4, assumed)
v_lamps = sorted([v_ar + 3.0 - 25.0 * i for i in range(int((v_ar - V_R) / 25.0) + 1)] + [v_al - 3.0 + 25.0 * i for i in range(int((V_L - v_al) / 25.0) + 1)])
for j, v in enumerate(v_lamps):
    a_l = e_ - 0.35; z0_ = zr(v, CW1) + RB_FW; z1_ = z0_ + 8.0; ct_ = rb_sup if v_d0 < v < v_d1 else road
    el_m = element('IfcMember', f'Lighting column {j + 1} (8 m)', merge(cyl(P_rb(v, a_l, z0_), P_rb(v, a_l, z1_), 0.07, 10), cyl(P_rb(v, a_l, z1_), P_rb(v, a_l - 1.5, z1_ + 0.3), 0.04, 8)), ct_, st_lamp, 'POST')
    element('IfcLightFixture', f'Street light {j + 1} (LED, 40 W, class M4)', pbox(P_rb, v - 0.25, v + 0.25, a_l - 1.9, a_l - 1.3, z1_ + 0.22, z1_ + 0.34), ct_, st_lamp, 'POINTSOURCE')
# road gullies along both kerbs of the approaches, 25 m apart between the lighting columns (assumed, no norm checked)
st_gul = style('Gully grate (cast iron)', (0.25, 0.25, 0.27)); n_gul = 0
for v in [v + 12.5 for v in v_lamps[:-1]]:
    if v_d0 - 2.0 < v < v_d1 + 2.0 or not (V_R + 3.0 < v < V_L - 3.0):
        continue
    for a_g in (CW0 + 0.25, CW1 - 0.25):
        z_g = zr(v, a_g)
        element('IfcWasteTerminal', f'Road gully {n_gul + 1} (ø450, grate 400 × 400)', merge(pbox(P_rb, v - 0.20, v + 0.20, a_g - 0.20, a_g + 0.20, z_g - 0.10, z_g + 0.005),
                cyl(P_rb(v, a_g, z_g - 1.10), P_rb(v, a_g, z_g - 0.10), 0.225, 12)), road, st_gul, 'GULLYSUMP', psets={'Vispecta_Roads': {'Grate_mm': '400 × 400', 'Depth_m': 1.10, **antaget}})
        n_gul += 1
print('road gullies', n_gul)
# substructure: abutments (front wall, seat, back wall, wing walls, approach slab) and piers (two columns and a cap)
def bearing(nm, v, a):
    z_ = zs(v, a) - rb_h(v) if abs(a) <= RB_CORE else None
    element('IfcBearing', f'Bearing {nm} (elastomeric 500 × 400 × 80)', pbox(P_rb, v - 0.20, v + 0.20, a - 0.25, a + 0.25, z_ - 0.08, z_), rb_sub, st_brg, 'ELASTOMERIC')
    return z_ - 0.08
for nm, v_seat, sg in (('west', v_al, 1), ('east', v_ar, -1)):
    zg = terrain_at(S_RB, v_seat); zb_ = min(bearing(f'abutment {nm} {k_ + 1}', v_seat - sg * 0.05, a_) for k_, a_ in enumerate((-2.5, 2.5)))
    hw = RB_W + 0.3
    sec_ = lambda z0, z1: [(-hw, z0), (hw, z0), (hw, z1), (-hw, z1)]
    v_f0, v_f1 = sorted((v_seat - sg * 0.60, v_seat + sg * 0.60))
    element('IfcWall', f'Abutment {nm}: front wall with bearing shelf', xloft(fr_rb, [(v_f0, sec_(zg - 1.5, zb_)), (v_f1, sec_(zg - 1.5, zb_))]), rb_sub, st_rbc, 'RETAININGWALL', psets={'Vispecta_RoadBridge': rb_ps})
    v_b0, v_b1 = sorted((v_seat + sg * 0.35, v_seat + sg * 0.75))
    element('IfcWall', f'Abutment {nm}: end screen (back wall)', xloft(fr_rb, [(v, [(-hw, zb_), (hw, zb_), (hw, zs(v, hw) - 0.30), (-hw, zs(v, -hw) - 0.30)]) for v in (v_b0, v_b1)]), rb_sub, st_rbc, 'PARAPET')
    for side, sn in ((-1, 'south'), (1, 'north')):
        a0_, a1_ = sorted((side * hw, side * (hw - 0.5)))
        w_end = v_seat + sg * 6.0
        element('IfcWall', f'Abutment {nm}: wing wall {sn}', xloft(fr_rb, [(v, [(a0_, zg - 1.5), (a1_, zg - 1.5), (a1_, zr(v, side * e_) + 0.25), (a0_, zr(v, side * e_) + 0.25)]) for v in sorted((v_seat + sg * 0.6, w_end))]),
                rb_sub, st_rbc, 'RETAININGWALL')
    v_t0, v_t1 = sorted((v_seat + sg * 0.75, v_seat + sg * 5.75))
    element('IfcSlab', f'Abutment {nm}: approach slab (5 m)', xloft(fr_rb, [(v, [(-e_, zs(v, -e_) - 0.30), (e_, zs(v, e_) - 0.30), (e_, zs(v, e_)), (-e_, zs(v, -e_))]) for v in (v_t0, v_t1)]),
            road, st_rbc, 'APPROACH_SLAB')
    element('IfcFooting', f'Abutment {nm}: footing', xloft(fr_rb, [(v, sec_(zg - 2.5, zg - 1.5)) for v in sorted((v_seat - sg * 1.6, v_seat + sg * 1.6))]), rb_sub, st_rbc, 'STRIP_FOOTING')
    v_j = v_seat + sg * 0.30
    element('IfcDiscreteAccessory', f'Expansion joint {nm} (modular joint)', pbox(P_rb, v_j - 0.06, v_j + 0.06, -e_, e_, zr(v_j, -e_) - 0.25, zr(v_j, e_) + 0.003), rb_sup, st_jnt, 'EXPANSION_JOINT_DEVICE')
for nm, vc in (('west', v_pl), ('east', v_pr)):
    zg = terrain_at(S_RB, vc); cap_top = min(bearing(f'pier {nm} {k_ + 1}', vc, a_) for k_, a_ in enumerate((-2.5, 2.5)))
    cap = pbox(P_rb, vc - 0.60, vc + 0.60, -3.3, 3.3, cap_top - 1.0, cap_top)
    a_pier = run('root.create_entity', ifc_class='IfcElementAssembly', name=f'Pier {nm}', predefined_type='PIER')
    run('geometry.edit_object_placement', product=a_pier); run('spatial.assign_container', products=[a_pier], relating_structure=rb_sub); fagtag(a_pier)
    parts_ = [element('IfcBeam', f'Pier {nm}: cross beam', cap, rb_sub, st_rbc, 'PIERCAP')]
    for k_, a_ in enumerate((-2.5, 2.5)):
        parts_.append(element('IfcColumn', f'Pier {nm}: column {k_ + 1} (ø1.0 m)', cyl(P_rb(vc, a_, zg - 1.5), P_rb(vc, a_, cap_top - 1.0), 0.5, 20), rb_sub, st_rbc, 'PIERSTEM',
                                  psets={'Vispecta_RoadBridge': {**rb_ps, 'DistanceToTrackCentre_m': round(min(abs(vc - c) for c in TRACKS), 2)}}))
    parts_.append(element('IfcFooting', f'Pier {nm}: footing', pbox(P_rb, vc - 1.6, vc + 1.6, -4.3, 4.3, zg - 2.5, zg - 1.5), rb_sub, st_rbc, 'PAD_FOOTING'))
    place(a_pier, parts_)
# approach embankments (sand fill, slopes 1:1.5) from behind the abutments to the edge of the model
for nm, vs_ in (('west', [v_al + 0.75 + i * (V_L - v_al - 0.75) / 10 for i in range(11)]), ('east', [v_ar - 0.75 - i * (v_ar - 0.75 - V_R) / 10 for i in range(11)])):
    secs_f = []
    for v in vs_:
        zt = zr(v, 0.0) - RB_PAVE - 0.30; zg = terrain_at(S_RB, v) - 0.3; wb = RB_W + 1.0 + 1.5 * (zt - zg)
        secs_f.append((v, [(-wb, zg), (wb, zg), (RB_W + 1.0, zt), (-RB_W - 1.0, zt)]))
    element('IfcEarthworksFill', f'Road embankment {nm} (slopes 1:1.5)', xloft(fr_rb, secs_f), road, st_fill, 'EMBANKMENT')
# the road's own alignment: a straight line across the railway, a crest R = 1500 m over the middle of the tracks
p0_, p1_ = P_rb(V_R, 0.0, 0.0), P_rb(V_L, 0.0, 0.0); L_rd = math.hypot(p1_[0] - p0_[0], p1_[1] - p0_[1])
align_rd = al.create(f, 'Municipal road (overpass)', include_vertical=True)
al.create_layout_segment(f, al.get_horizontal_layout(align_rd), f.createIfcAlignmentHorizontalSegment('LG1', None, f.createIfcCartesianPoint(p0_[:2]),
                         math.atan2(p1_[1] - p0_[1], p1_[0] - p0_[0]), 0.0, 0.0, L_rd, None, 'LINE'))
al.create_layout_segment(f, al.get_vertical_layout(align_rd), f.createIfcAlignmentVerticalSegment('V1', None, 0.0, L_rd, zr(V_R), (VR - V_R) / RB_RV, (VR - V_L) / RB_RV, -RB_RV, 'PARABOLICARC'))
al.add_stationing_referent(f, '0+000', align_rd, 0.0, 0.0)
run('spatial.reference_structure', products=[align_rd], relating_structure=road)
fagtag(align_rd)
rb_soffit = min(zs(c, a_) - rb_h(c) - track_pt(S_RB + a_, c, 0.0, 0.0)[1] for c in TRACKS for a_ in (-RB_CORE, RB_CORE))
print(f'road bridge at {START_STATION + S_RB:.0f}: spans {rb_ps["Spans_m"]} m, soffit {rb_soffit:.2f} m above SO, piers {min(abs(v_pl), abs(v_pr - TRACKS[1])):.1f} m from the track centres')

# ------------------------------------------------------------------ a parallel road (Banevej) and a parking area at the technical building
# Both new with the railway works; they sit on the terrain (asphalt 0.10 + base 0.35). All values assumed.
CUR[0] = '12-Vejbro'
def sv_pt(s_, v_, z_):   # (station, offset, height) -> world
    return world(frame(basis1, s_), v_, z_)
def ostrip(pl, half, zfun, dz0, dz1, step=5.0):
    """A strip along a polyline [(s, v)] in the (s, v) plane, half width `half`, from zfun(s, v) + dz0 to + dz1."""
    pts_sv = []
    for (s0_, v0_), (s1_, v1_) in zip(pl, pl[1:]):
        n_ = max(1, round(math.hypot(s1_ - s0_, v1_ - v0_) / step))
        pts_sv += [(s0_ + (s1_ - s0_) * j / n_, v0_ + (v1_ - v0_) * j / n_) for j in range(n_)]
    pts_sv.append(pl[-1])
    secs_ = []
    for j, (s_, v_) in enumerate(pts_sv):
        a_, b_ = pts_sv[max(0, j - 1)], pts_sv[min(len(pts_sv) - 1, j + 1)]
        ds, dv = b_[0] - a_[0], b_[1] - a_[1]; L_ = math.hypot(ds, dv); ns, nv = -dv / L_, ds / L_
        z_ = zfun(s_, v_)
        secs_.append([(s_ + ns * half, v_ + nv * half, z_ + dz1), (s_ - ns * half, v_ - nv * half, z_ + dz1), (s_ - ns * half, v_ - nv * half, z_ + dz0), (s_ + ns * half, v_ + nv * half, z_ + dz0)])
    pts, tris = [], []
    for sec in secs_: pts += [sv_pt(*p) for p in sec]
    for i in range(len(secs_) - 1):
        a0, b0 = i * 4, (i + 1) * 4
        for j in range(4):
            j2 = (j + 1) % 4
            tris += [(a0 + j, b0 + j, b0 + j2), (a0 + j, b0 + j2, a0 + j2)]
    last = (len(secs_) - 1) * 4
    tris += [(2, 1, 0), (3, 2, 0), (last, last + 1, last + 2), (last, last + 2, last + 3)]
    return pts, tris
PR_W = 2.75                                                       # half width of Banevej (5.5 m)
PR_PL = [(425.0, -31.0), (660.0, -31.0), (676.0, -36.0), (684.0, -57.0)]   # from the parking area to the edge of the model, past the houses
PK_S0, PK_S1, PK_V0, PK_V1 = 400.0, 425.0, -42.0, -27.0           # parking area
z_ter = lambda s_, v_: terrain_at(s_, v_) + 0.15                   # top of the asphalt
rd_els = [element('IfcPavement', 'Banevej (parallel road, 5.5 m, asphalt on a gravel base)', ostrip(PR_PL, PR_W, z_ter, -0.45, 0.0), road, st_asf, 'FLEXIBLE',
                  psets={'Vispecta_Roads': {'Width_m': 2 * PR_W, 'Pavement': 'AC 0.10 m on 0.35 m crushed gravel', 'Length_m': round(sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(PR_PL, PR_PL[1:])), 1), **antaget}}),
          element('IfcPavement', 'Parking area at the technical building (10 bays, asphalt)', ostrip([(PK_S0, (PK_V0 + PK_V1) / 2), (PK_S1, (PK_V0 + PK_V1) / 2)], (PK_V1 - PK_V0) / 2, z_ter, -0.45, 0.0), road, st_asf, 'FLEXIBLE',
                  psets={'Vispecta_Roads': {'Bays': 10, 'BaySize_m': '2.5 × 5.0', **antaget}})]
bays = []
for j in range(6):   # bay lines on both rows, 2.5 m apart
    s_ = PK_S0 + 5.0 + 2.5 * j
    for v0_, v1_ in ((PK_V0 + 0.5, PK_V0 + 5.5), (PK_V1 - 5.5, PK_V1 - 0.5)):
        bays.append(ostrip([(s_, v0_), (s_, v1_)], 0.06, z_ter, 0.0, 0.003, step=10.0))
rd_els.append(element('IfcSurfaceFeature', 'Parking area: bay markings (white)', merge(*bays), None, st_mark, 'MARKING'))
rd_els.append(element('IfcSurfaceFeature', 'Banevej: centre line (white, broken)',
                      merge(*[ostrip([(s_, -31.0), (s_ + 3.0, -31.0)], 0.06, z_ter, 0.0, 0.003, step=10.0) for s_ in range(430, 655, 9)]), None, st_mark, 'MARKING'))
f.createIfcRelAdheresToElement(ifcopenshell.guid.new(), None, None, None, rd_els[1], [rd_els[2]])   # bay markings on the parking area
f.createIfcRelAdheresToElement(ifcopenshell.guid.new(), None, None, None, rd_els[0], [rd_els[3]])   # centre line on Banevej
TASK_ELS['road'] = rd_els
print(f'parallel road {len(PR_PL)} points, parking {PK_S1 - PK_S0:.0f} x {PK_V1 - PK_V0:.0f} m')

# ------------------------------------------------------------------ construction site at the technical building (temporary, construction phase)
# A site compound with huts and a fence, a tower crane, an excavator, a dump truck and a wheel loader. In the
# schedule (4D) they come with the site setup and go when the site is cleared.
CUR[0] = '17-Byggeplads'
site_c = facility('Construction site, technical building 12+430 (temporary)')
st_yel = style('Construction machine (yellow)', (0.93, 0.72, 0.10)); st_blk = style('Tyres and tracks (black)', (0.10, 0.10, 0.10))
st_glass = style('Cab glass', (0.25, 0.35, 0.42)); st_hut = style('Site hut (white)', (0.90, 0.90, 0.88))
st_crane = style('Tower crane (red)', (0.78, 0.14, 0.12)); st_sfence = style('Site fence (galvanised mesh)', (0.70, 0.72, 0.74)); st_conc = style('Concrete (foundation)', (0.70, 0.70, 0.68))
def oP(s0_, v0_, hd):   # local machine axes (x forward, y left, z up) at (s0, v0), heading hd (radians from +s towards +v)
    c_, n_ = math.cos(hd), math.sin(hd)
    return lambda x, y, z: sv_pt(s0_ + x * c_ - y * n_, v0_ + x * n_ + y * c_, z)
def wheel(P, x, y, z0, r, w):
    return cyl(P(x, y - w / 2, z0 + r), P(x, y + w / 2, z0 + r), r, 12)
st_steel = style('Machine steel (dark grey)', (0.22, 0.22, 0.24)); st_rod = style('Hydraulic piston rod (chrome)', (0.82, 0.83, 0.85))
st_cabw = style('Truck cab (white)', (0.94, 0.94, 0.92)); st_load = style('Excavated soil (load)', (0.45, 0.36, 0.26))
def ext(P, poly, a0, a1, ax='y'):
    """A convex polygon extruded in local machine axes: ax 'y' = side profile (x, z), 'z' = plan (x, y), 'x' = cross-section (y, z)."""
    f = {'y': lambda u, w, t: P(u, t, w), 'z': lambda u, w, t: P(u, w, t), 'x': lambda u, w, t: P(t, u, w)}[ax]
    n = len(poly); pts = [f(u, w, a0) for u, w in poly] + [f(u, w, a1) for u, w in poly]
    tris = [(0, k, k + 1) for k in range(1, n - 1)] + [(n, n + k + 1, n + k) for k in range(1, n - 1)]
    for k in range(n):
        k2 = (k + 1) % n; tris += [(k, k2, k2 + n), (k, k2 + n, k + n)]
    return orient(pts, tris)
def beam(P, p0, p1, h0, h1, y0, y1):   # tapered beam in the side view from p0 to p1 (x, z), depth h0 → h1
    L = math.hypot(p1[0] - p0[0], p1[1] - p0[1]); nx, nz = -(p1[1] - p0[1]) / L, (p1[0] - p0[0]) / L
    return ext(P, [(p0[0] - nx * h0 / 2, p0[1] - nz * h0 / 2), (p1[0] - nx * h1 / 2, p1[1] - nz * h1 / 2), (p1[0] + nx * h1 / 2, p1[1] + nz * h1 / 2), (p0[0] + nx * h0 / 2, p0[1] + nz * h0 / 2)], y0, y1)
def ram(P, p0, p1, y, r, frac=0.58):   # hydraulic cylinder: barrel from p0, chrome rod to p1 (side view points)
    m = (p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac)
    return cyl(P(p0[0], y, p0[1]), P(m[0], y, m[1]), r, 10), cyl(P(m[0], y, m[1]), P(p1[0], y, p1[1]), r * 0.55, 8)
def swung(P, sw):   # the upper structure slewed by sw radians
    c_, n_ = math.cos(sw), math.sin(sw)
    return lambda x, y, z: P(x * c_ - y * n_, x * n_ + y * c_, z)
def excavator(s0_, v0_, hd, zg, sw=0.0):
    """Tracked excavator after the published Cat 320 data (5.7 m reach boom, 2.9 m stick): track length 4.45 m (assumed), gauge 2.36 m, 600 mm shoes (width 2.98 m), tail swing radius 2.83 m,
    counterweight clearance 1.03 m, cab height 2.96 m, boom 5.7 m, stick 2.9 m, bucket 1.2 m wide. Digging pose."""
    P = oP(s0_, v0_, hd); U = swung(lambda x, y, z: P(x, y, zg + z), sw)
    blk, yel, stl, rod, gls = [], [], [], [], []
    for yc in (-1.18, 1.18):
        blk.append(ext(lambda x, y, z: P(x, y, zg + z), [(-1.9, 0.0), (1.9, 0.0), (2.25, 0.42), (1.95, 0.88), (-1.95, 0.88), (-2.25, 0.42)], yc - 0.30, yc + 0.30))
        yel.append(ext(lambda x, y, z: P(x, y, zg + z), [(-1.7, 0.22), (1.7, 0.22), (1.85, 0.45), (1.7, 0.70), (-1.7, 0.70), (-1.85, 0.45)], yc - 0.32, yc + 0.32))   # track frame side
        for xr in (-1.85, 1.85):
            stl.append(cyl(P(xr, yc - 0.33, zg + 0.45), P(xr, yc + 0.33, zg + 0.45), 0.33, 14))   # idler and sprocket
    yel.append(pbox(P, -1.2, 1.2, -0.9, 0.9, zg + 0.47, zg + 0.95))   # car body
    stl.append(cyl(P(0, 0, zg + 0.95), P(0, 0, zg + 1.05), 1.0, 20))   # slewing ring
    arc = [(2.83 * math.cos(math.radians(t)), 2.83 * math.sin(math.radians(t))) for t in range(209, 150, -6)]
    yel.append(ext(U, [(-1.6, -1.37), (0.0, -1.37), (0.0, 1.37), (-1.6, 1.37)] , 1.05, 2.25, 'z'))           # engine deck
    yel.append(ext(U, [(-1.6, 1.37)] + arc + [(-1.6, -1.37)], 1.05, 2.30, 'z'))                              # counterweight
    yel.append(ext(U, [(-1.6, -1.37), (-0.2, -1.37), (-0.2, 0.30), (-1.6, 0.30)], 2.25, 2.55, 'z'))          # engine hood
    yel.append(ext(U, [(0.0, -1.37), (1.70, -1.37), (1.70, 0.30), (0.0, 0.30)], 1.05, 2.00, 'z'))           # boom foot and tanks
    yel.append(ext(U, [(0.0, 0.37), (1.75, 0.37), (1.75, 1.37), (0.0, 1.37)], 1.05, 1.25, 'z'))             # under the cab
    stl.append(cyl(U(-0.9, -0.9, 2.55), U(-0.9, -0.9, 3.15), 0.06, 8))                                       # exhaust
    gls.append(ext(U, [(0.0, 1.25), (1.75, 1.25), (1.85, 2.0), (1.62, 2.90), (0.05, 2.90), (0.0, 2.40)], 0.40, 1.34))   # cab
    yel.append(pbox(U, -0.02, 1.68, 0.37, 1.37, 2.90, 2.96))                                                 # cab roof
    for xp, yp in ((0.02, 0.41), (0.02, 1.33), (1.70, 0.41), (1.70, 1.33)):
        yel.append(cyl(U(xp, yp, 1.25), U(xp + (0.12 if xp > 1 else 0.0), yp, 2.0), 0.035, 6)); yel.append(cyl(U(xp + (0.12 if xp > 1 else 0.0), yp, 2.0), U(min(xp, 1.62), yp, 2.90), 0.035, 6))
    F, K, T, S = (0.6, 1.9), (3.2, 4.9), (5.6, 4.3), (6.4, 1.5)   # boom foot, knee, boom tip, bucket pin
    yel += [beam(U, F, K, 0.55, 0.80, -0.33, 0.23), beam(U, K, T, 0.80, 0.50, -0.33, 0.23)]
    d_ = (T[0] - S[0], T[1] - S[1]); L_ = math.hypot(*d_); S0 = (T[0] + d_[0] / L_ * 0.6, T[1] + d_[1] / L_ * 0.6)
    yel.append(beam(U, S0, S, 0.45, 0.30, -0.25, 0.15))                                                       # stick
    for y_ in (-0.44, 0.34):
        b_, r_ = ram(U, (1.35, 1.55), (2.7, 3.55), y_, 0.085); yel.append(b_); rod.append(r_)                 # boom cylinders
    b_, r_ = ram(U, (2.75, 5.30), (S0[0] - 0.15, S0[1] + 0.20), -0.05, 0.085); yel.append(b_); rod.append(r_)   # stick cylinder
    b_, r_ = ram(U, (5.95, 4.05), (6.75, 1.95), -0.05, 0.07); yel.append(b_); rod.append(r_)                  # bucket cylinder
    stl.append(ext(U, [(6.3, 1.6), (6.9, 1.5), (7.1, 0.9), (6.7, 0.25), (6.1, 0.35), (6.0, 1.0)], -0.65, 0.55))   # bucket
    for k in range(5):
        y_ = -0.55 + 0.24 * k; stl.append(ext(U, [(6.1, 0.35), (6.3, 0.30), (5.92, 0.12)], y_, y_ + 0.09))      # teeth
    for p_ in (F, K, T, S):
        stl.append(cyl(U(p_[0], -0.40, p_[1]), U(p_[0], 0.30, p_[1]), 0.07, 8))                                 # pins
    return [(merge(*blk), st_blk), (merge(*yel), st_yel), (merge(*stl), st_steel), (merge(*rod), st_rod), (merge(*gls), st_glass)]
def dump_truck(s0_, v0_, hd, zg):
    """Three-axle 6×4 tipper after published Volvo FM/FMX 6×4 rigid data: length 8.3 m, width 2.50 m, cab height 3.0 m, wheelbase 4.6 m + 1.35 m tandem, tyres 315/80 R22.5. Loaded."""
    P0 = oP(s0_, v0_, hd); P = lambda x, y, z: P0(x, y, zg + z)
    blk, rim, stl, cab, gls, yel = [], [], [], [], [], []
    for x_, ys in ((2.6, (1.07,)), (-1.4, (0.74, 1.08)), (-2.75, (0.74, 1.08))):
        for sg in (-1, 1):
            for y_ in ys:
                blk.append(cyl(P(x_, sg * (y_ - 0.155), 0.535), P(x_, sg * (y_ + 0.155), 0.535), 0.535, 16))
            yo = sg * (max(ys) + 0.16); rim.append(cyl(P(x_, sg * max(ys), 0.535), P(x_, yo, 0.535), 0.30, 12))
    stl += [pbox(P, -4.2, 3.9, y0, y0 + 0.10, 0.75, 1.05) for y0 in (-0.53, 0.43)]                            # chassis rails
    stl.append(pbox(P, 3.95, 4.10, -1.20, 1.20, 0.45, 0.80))                                                 # bumper
    stl += [pbox(P, -3.3, -0.85, sg * 0.6 if sg > 0 else -1.27, 1.27 if sg > 0 else -0.6, 1.12, 1.20) for sg in (-1, 1)]   # mudguards
    stl.append(cyl(P(0.8, 0.95, 0.80), P(1.9, 0.95, 0.80), 0.30, 12)); stl.append(cyl(P(0.9, -0.85, 0.80), P(1.6, -0.85, 0.80), 0.18, 10))   # fuel and air tanks
    cab.append(ext(P, [(2.15, 1.05), (3.95, 1.05), (4.0, 1.75), (3.87, 2.82), (3.6, 3.0), (2.15, 3.0)], -1.25, 1.25))
    gls.append(ext(P, [(3.98, 1.95), (4.03, 1.95), (3.93, 2.72), (3.88, 2.72)], -1.15, 1.15))                  # windscreen
    gls += [pbox(P, 2.9, 3.75, sg * 1.24 if sg > 0 else -1.27, 1.27 if sg > 0 else -1.24, 2.0, 2.75) for sg in (-1, 1)]   # side windows
    for sg in (-1, 1):
        stl.append(cyl(P(3.75, sg * 1.25, 2.70), P(3.85, sg * 1.45, 2.70), 0.025, 6)); stl.append(pbox(P, 3.78, 3.86, sg * 1.40 - 0.06, sg * 1.40 + 0.06, 2.20, 2.70))   # mirrors
    yel.append(ext(P, [(-1.10, 1.25), (1.10, 1.25), (1.27, 2.65), (-1.27, 2.65)], -4.25, 1.95, 'x'))          # tipper body
    yel.append(pbox(P, 1.95, 2.10, -1.27, 1.27, 1.25, 3.15))                                                 # front wall with cab protection
    stl.append(pbox(P, -4.25, -3.95, -0.6, 0.6, 1.05, 1.25))                                                 # tipping hinge
    load = ext(P, [(-1.2, 2.65), (1.2, 2.65), (0.6, 3.05), (-0.6, 3.05)], -3.8, 1.6, 'x')
    return [(merge(*blk), st_blk), (merge(*rim, *stl), st_steel), (merge(*cab), st_cabw), (merge(*gls), st_glass), (merge(*yel), st_yel), (load, st_load)]
def wheel_loader(s0_, v0_, hd, zg):
    """Articulated wheel loader after the published Volvo L90H data: transport length 7.6 m, width 2.49 m, height 3.28 m, wheelbase 3.0 m (assumed), tyres 20.5 R25, bucket 2.7 m wide (2.3–3.0 m³)."""
    P0 = oP(s0_, v0_, hd); P = lambda x, y, z: P0(x, y, zg + z)
    blk, rim, yel, stl, rod, gls = [], [], [], [], [], []
    for x_ in (-1.5, 1.5):
        for sg in (-1, 1):
            blk.append(cyl(P(x_, sg * 0.72, 0.75), P(x_, sg * 1.24, 0.75), 0.75, 18)); rim.append(cyl(P(x_, sg * 1.0, 0.75), P(x_, sg * 1.25, 0.75), 0.42, 12))
    yel.append(ext(P, [(-3.35, 0.85), (-0.3, 0.85), (-0.3, 1.9), (-1.4, 2.1), (-3.2, 2.0), (-3.4, 1.4)], -0.85, 0.85))   # rear frame and engine hood
    yel.append(ext(P, [(-3.65, 0.60), (-3.3, 0.60), (-3.3, 1.60), (-3.65, 1.40)], -1.15, 1.15))               # counterweight
    for x0, x1 in ((-2.3, -0.7), (0.75, 2.25)):
        yel += [pbox(P, x0, x1, sg * 0.70 if sg > 0 else -1.27, 1.27 if sg > 0 else -0.70, 1.52, 1.58) for sg in (-1, 1)]   # fenders
    gls.append(ext(P, [(-1.35, 1.60), (0.25, 1.60), (0.35, 2.45), (0.2, 3.20), (-1.3, 3.20)], -0.75, 0.75))     # cab
    yel.append(pbox(P, -1.4, 0.3, -0.8, 0.8, 3.20, 3.28))
    stl.append(cyl(P(0, 0, 0.80), P(0, 0, 1.50), 0.25, 12))                                                  # articulation joint
    yel.append(pbox(P, 0.0, 2.3, -0.55, 0.55, 0.70, 1.35)); yel.append(pbox(P, 0.3, 0.9, -0.65, 0.65, 1.35, 2.10))   # front frame and tower
    A, B = (0.6, 1.95), (2.9, 0.45)
    for sg in (-1, 1):
        yel.append(beam(P, A, B, 0.35, 0.30, sg * 0.50 if sg > 0 else -0.64, 0.64 if sg > 0 else -0.50))       # lift arms
        b_, r_ = ram(P, (1.15, 0.95), (1.85, 1.30), sg * 0.75, 0.08); yel.append(b_); rod.append(r_)          # lift cylinders
    b_, r_ = ram(P, (0.95, 2.05), (1.85, 1.85), 0.0, 0.09); yel.append(b_); rod.append(r_)                    # tilt cylinder
    yel.append(beam(P, (1.85, 1.85), (2.75, 0.95), 0.25, 0.20, -0.12, 0.12))                                  # Z-bar link
    stl.append(ext(P, [(2.75, 0.35), (2.9, 1.25), (3.3, 1.30), (3.95, 0.20), (3.85, 0.05), (2.95, 0.05)], -1.35, 1.35))   # bucket
    stl.append(cyl(P(-2.4, -0.4, 2.0), P(-2.4, -0.4, 2.6), 0.06, 8))
    return [(merge(*blk), st_blk), (merge(*rim, *stl), st_steel), (merge(*yel), st_yel), (merge(*rod), st_rod), (merge(*gls), st_glass)]
def tower_crane(s0_, v0_, hd, zg, h=32.0, jib=40.0):
    """Flat-top tower crane after the published Liebherr 172 EC-B 8 Litronic data (max 8 t, 16 EC tower system) in a 40 m jib configuration: 1.6 m lattice mast, 40 m triangular lattice jib, 12 m counter-jib with ballast blocks, trolley and hook block."""
    P = oP(s0_, v0_, hd); Q = lambda x, y, z: P(x, y, zg + z)
    red, con, stl, gls = [], [], [], []
    con.append(pbox(Q, -3.0, 3.0, -3.0, 3.0, -1.5, 0.3))
    m_ = 0.8
    for x in (-m_, m_):
        for y in (-m_, m_):
            red.append(cyl(Q(x, y, 0.3), Q(x, y, h), 0.07, 6))
    for k in range(int((h - 0.3) / 2.0)):
        z0 = 0.3 + 2.0 * k; a_, b_ = (-m_, m_) if k % 2 == 0 else (m_, -m_)
        for face in range(4):
            c_, n_ = [(1, 0), (0, 1), (-1, 0), (0, -1)][face]
            f = lambda t, z: Q(c_ * m_ - n_ * t, n_ * m_ + c_ * t, z)
            red.append(cyl(f(a_, z0), f(b_, z0 + 2.0), 0.035, 4))
            if k % 2 == 0: red.append(cyl(f(-m_, z0), f(m_, z0), 0.03, 4))
    stl.append(cyl(Q(0, 0, h), Q(0, 0, h + 0.8), 1.2, 16))                                                    # slewing unit
    def truss(x0, x1, zb, hz, w):   # triangular truss along x: two bottom chords at ±w, top chord at zb + hz
        out = [cyl(Q(x0, -w, zb), Q(x1, -w, zb), 0.06, 6), cyl(Q(x0, w, zb), Q(x1, w, zb), 0.06, 6), cyl(Q(x0, 0, zb + hz), Q(x1, 0, zb + hz), 0.06, 6)]
        n_ = int(abs(x1 - x0) / 2.0); sx = 1 if x1 > x0 else -1
        for k in range(n_):
            xa, xb = x0 + sx * 2.0 * k, x0 + sx * 2.0 * (k + 1)
            out += [cyl(Q(xa, -w, zb), Q(xb, 0, zb + hz), 0.03, 4), cyl(Q(xb, 0, zb + hz), Q(xb, -w, zb), 0.03, 4),
                    cyl(Q(xa, w, zb), Q(xb, 0, zb + hz), 0.03, 4), cyl(Q(xb, 0, zb + hz), Q(xb, w, zb), 0.03, 4), cyl(Q(xb, -w, zb), Q(xb, w, zb), 0.03, 4)]
        return out
    red += truss(1.0, jib, h + 0.8, 1.7, 0.8) + truss(-1.0, -12.0, h + 0.8, 1.2, 0.9)
    red.append(pbox(Q, -1.0, 1.0, -0.9, 0.9, h + 0.8, h + 2.6))                                               # jib heel / slewing platform
    stl.append(pbox(Q, -7.2, -5.0, -0.9, 0.9, h + 0.9, h + 2.0))                                              # hoist winch
    for k in range(4):
        con.append(pbox(Q, -11.8 + 0.6 * k, -11.25 + 0.6 * k, -1.0, 1.0, h - 1.6, h + 0.8))                   # ballast blocks
    gls.append(ext(Q, [(0.9, h - 1.6), (2.6, h - 1.6), (2.8, h - 0.2), (2.4, h + 0.7), (0.9, h + 0.7)], -2.3, -1.0))   # cab
    xt, zh = jib * 0.7, h * 0.45
    stl.append(pbox(Q, xt - 0.5, xt + 0.5, -0.95, 0.95, h + 0.55, h + 0.85))                                  # trolley
    stl += [cyl(Q(xt + dx, 0, h + 0.55), Q(xt + dx, 0, zh + 0.6), 0.015, 4) for dx in (-0.25, 0.25)]          # hoist ropes
    stl.append(pbox(Q, xt - 0.4, xt + 0.4, -0.2, 0.2, zh, zh + 0.6)); stl.append(cyl(Q(xt, 0, zh), Q(xt, 0, zh - 0.4), 0.06, 6))   # hook block and hook
    return [(con[0], st_conc), (merge(*red), st_crane), (merge(*con[1:]), st_conc), (merge(*stl), st_steel), (merge(*gls), st_glass)]
def place_machine(name, parts_, ps, obj_type):
    a_m = run('root.create_entity', ifc_class='IfcElementAssembly', name=name, predefined_type='USERDEFINED'); a_m.ObjectType = obj_type
    run('geometry.edit_object_placement', product=a_m); run('spatial.assign_container', products=[a_m], relating_structure=site_c); fagtag(a_m)
    run('pset.edit_pset', pset=run('pset.add_pset', product=a_m, name='Vispecta_ConstructionPhase'), properties={'Temporary': True, **ps, **antaget})
    els_ = [element('IfcBuildingElementProxy', f'{name}: part {j + 1}', m_, site_c, st_, 'USERDEFINED', obj_type) for j, (m_, st_) in enumerate(parts_)]
    place(a_m, els_)
    return [a_m] + els_
zc_ = lambda s_, v_: terrain_at(s_, v_)
TASK_ELS['site'] = []
TASK_ELS['site'] += place_machine('Tower crane, flat-top (jib 40 m, hook height 32 m)', tower_crane(404.0, -50.0, math.atan2(-24.0 + 50.0, 430.0 - 404.0), zc_(404.0, -50.0)),
                                  {'Type': 'Flat-top tower crane', 'ReferenceModel': 'Liebherr 172 EC-B 8 Litronic, 16 EC tower system (published data)', 'MastSection_m': 1.6, 'CounterJib_m': 12.0, 'JibLength_m': 40.0, 'HookHeight_m': 32.0, 'MaxLoad_t': 8.0, 'SlewingLimit': 'Kept 15 m clear of the 132 kV line and the overhead contact line'}, 'TOWERCRANE')
TASK_ELS['site'] += place_machine('Excavator (22 t, tracked, Cat 320 size)', excavator(436.5, -25.0, math.radians(30), zc_(436.5, -25.0)), {'Type': 'Tracked excavator', 'ReferenceModel': 'Cat 320, 5.7 m reach boom, 2.9 m reach stick (published data)', 'OperatingWeight_t': 21.9, 'TrackGauge_m': 2.36, 'TrackLength_m': 4.45, 'Width_m': 2.98, 'CabHeight_m': 2.96, 'ShippingLength_m': 9.53, 'TailSwingRadius_m': 2.83, 'Boom_m': 5.7, 'Stick_m': 2.9, 'Bucket_m3': 1.19}, 'EXCAVATOR')
TASK_ELS['site'] += place_machine('Dump truck (3-axle 6×4 tipper)', dump_truck(412.0, -35.0, math.radians(90), z_ter(412.0, -35.0)), {'Type': 'Three-axle tipper 6×4', 'ReferenceModel': 'Volvo FM/FMX 6×4 rigid tipper (published data)', 'Payload_t': 18, 'Length_m': 8.3, 'Width_m': 2.50, 'CabHeight_m': 3.0, 'Wheelbase_m': 4.6, 'Tyres': '315/80 R22.5'}, 'DUMPTRUCK')
TASK_ELS['site'] += place_machine('Wheel loader (Volvo L90H size)', wheel_loader(392.0, -47.0, math.radians(20), zc_(392.0, -47.0)), {'Type': 'Articulated wheel loader', 'ReferenceModel': 'Volvo L90H (published data)', 'BucketVolume_m3': 2.3, 'Length_m': 7.6, 'Width_m': 2.49, 'Height_m': 3.28, 'Wheelbase_m': 3.0, 'Tyres': '20.5 R25'}, 'WHEELLOADER')
huts = [pbox(oP(366.0 + 6.5 * j, -53.0, 0.0), -3.0, 3.0, -1.25, 1.25, zc_(366.0 + 6.5 * j, -53.0) + 0.2, zc_(366.0 + 6.5 * j, -53.0) + 2.8) for j in range(3)]
TASK_ELS['site'].append(element('IfcBuildingElementProxy', 'Site huts (3 containers 6.0 × 2.5 m: office, canteen, toilets)', merge(*huts), site_c, st_hut, 'USERDEFINED', 'SITEHUT',
                                psets={'Vispecta_ConstructionPhase': {'Temporary': True, **antaget}}))
fz_ = [(412.0, -46.0), (412.0, -56.0), (360.0, -56.0), (360.0, -44.0), (397.0, -44.0)]   # open at the gate to the parking area (s 397 to 412)
fp_ = []
for (s0_, v0_), (s1_, v1_) in zip(fz_, fz_[1:]):
    n_ = max(1, round(math.hypot(s1_ - s0_, v1_ - v0_) / 3.5))
    fp_ += [(s0_ + (s1_ - s0_) * j / n_, v0_ + (v1_ - v0_) * j / n_) for j in range(n_)]
fp_.append(fz_[-1])
panels = []
for (s0_, v0_), (s1_, v1_) in zip(fp_, fp_[1:]):
    p0, p1 = sv_pt(s0_, v0_, zc_(s0_, v0_)), sv_pt(s1_, v1_, zc_(s1_, v1_))
    panels.append(([(p0[0], p0[1], p0[2] + 0.1), (p1[0], p1[1], p1[2] + 0.1), (p1[0], p1[1], p1[2] + 2.0), (p0[0], p0[1], p0[2] + 2.0)], [(0, 1, 2), (0, 2, 3)]))
    panels.append(cyl(p0, (p0[0], p0[1], p0[2] + 2.0), 0.03, 6))
TASK_ELS['site'].append(element('IfcRailing', 'Site fence (h = 2.0 m mesh panels), gate to Banevej', merge(*panels), site_c, st_sfence, 'FENCE', closed=False,
                                psets={'Vispecta_ConstructionPhase': {'Temporary': True, **antaget}}))
print('construction site: elements', len(TASK_ELS['site']))

# ------------------------------------------------------------------ traffic signs on the roads (Danish signs, assumed)
CUR[0] = '12-Vejbro'
st_sgn = style('Traffic sign (retroreflective)', (0.95, 0.95, 0.95)); st_sred = style('Traffic sign border (red)', (0.80, 0.10, 0.10)); st_sblue = style('Traffic sign (blue)', (0.10, 0.30, 0.70)); st_sblk = style('Traffic sign legend (black)', (0.05, 0.05, 0.05))
def road_sign(name, base, face, kind, psets):
    """A sign on a post: base (x, y, z) on the ground, face a unit (dx, dy) towards the traffic, kind 'round' (red ring) or 'square' (blue)."""
    x, y, z = base; top = z + 2.2
    post = cyl((x, y, z - 0.6), (x, y, top + 0.35), 0.03, 8)
    fx, fy = face; c_ = (x + fx * 0.05, y + fy * 0.05, top)
    if kind == 'round':
        ring = cyl(c_, (c_[0] + fx * 0.02, c_[1] + fy * 0.02, c_[2]), 0.30, 20); disc = cyl((c_[0] + fx * 0.021, c_[1] + fy * 0.021, c_[2]), (c_[0] + fx * 0.025, c_[1] + fy * 0.025, c_[2]), 0.24, 20)
        parts_ = [(ring, st_sred), (disc, st_sgn)]
        F_ = lambda u, w, n: (c_[0] - fy * u + fx * n, c_[1] + fx * u + fy * n, c_[2] + w)
        parts_.append((merge(*legend(F_, psets['Vispecta_Roads']['Text'], 0.26, 0.046, 0.025, 0.028, fit=0.36)), st_sblk))
    else:
        px, py = -fy, fx   # across the face
        q = [(c_[0] + px * dx_ + fx * 0.02, c_[1] + py * dx_ + fy * 0.02, c_[2] + dz_) for dx_, dz_ in ((-0.3, -0.3), (0.3, -0.3), (0.3, 0.3), (-0.3, 0.3))]
        parts_ = [((q + [(p[0] + fx * 0.01, p[1] + fy * 0.01, p[2]) for p in q], [(0, 1, 2), (0, 2, 3), (4, 6, 5), (4, 7, 6), (0, 4, 5), (0, 5, 1), (1, 5, 6), (1, 6, 2), (2, 6, 7), (2, 7, 3), (3, 7, 4), (3, 4, 0)]), st_sblue)]
        F_ = lambda u, w, n: (c_[0] + px * u + fx * n, c_[1] + py * u + fy * n, c_[2] + w)
        parts_.append((merge(*legend(F_, psets['Vispecta_Roads']['Text'], 0.40, 0.085, 0.030, 0.033, fit=0.40)), st_sgn))
    a_s = run('root.create_entity', ifc_class='IfcElementAssembly', name=name, predefined_type='USERDEFINED'); a_s.ObjectType = 'TRAFFICSIGN'
    run('geometry.edit_object_placement', product=a_s); run('spatial.assign_container', products=[a_s], relating_structure=road); fagtag(a_s)
    els_ = [element('IfcMember', f'{name}: post', post, road, st_post, 'POST')] + [element('IfcSign', f'{name}: plate {j + 1}', m_, road, st_, 'PICTORAL', psets=psets if j == 0 else None) for j, (m_, st_) in enumerate(parts_)]
    place(a_s, els_)
d_rd = (P_rb(1.0, 0.0, 0.0)[0] - P_rb(0.0, 0.0, 0.0)[0], P_rb(1.0, 0.0, 0.0)[1] - P_rb(0.0, 0.0, 0.0)[1])   # unit vector along the road (rising v)
n_sg = 0
for v_s, sgn_ in ((V_L - 6.0, 1), (V_R + 6.0, -1)):   # speed limit 50 for traffic coming in at both ends, on its right-hand side
    a_s = sgn_ * (RB_W + 0.6)
    road_sign(f'Speed limit 50 (C55), municipal road at {"west" if sgn_ > 0 else "east"} end', P_rb(v_s, a_s, zr(v_s, 0.0) - 0.05), (sgn_ * d_rd[0], sgn_ * d_rd[1]), 'round',
              {'Vispecta_Roads': {'SignCode': 'C55', 'Text': '50', 'Diameter_mm': 600, **antaget}}); n_sg += 1
d_bv = (sv_pt(661.0, -31.0, 0)[0] - sv_pt(660.0, -31.0, 0)[0], sv_pt(661.0, -31.0, 0)[1] - sv_pt(660.0, -31.0, 0)[1])
road_sign('Speed limit 30 (C55), Banevej', sv_pt(650.0, -31.0 + PR_W + 0.8, z_ter(650.0, -28.0) - 0.15), d_bv, 'round', {'Vispecta_Roads': {'SignCode': 'C55', 'Text': '30', 'Diameter_mm': 600, **antaget}}); n_sg += 1
road_sign('Parking (E33), Banevej at the technical building', sv_pt(428.0, -31.0 - PR_W - 0.8, z_ter(428.0, -34.0) - 0.15), d_bv, 'square', {'Vispecta_Roads': {'SignCode': 'E33', 'Text': 'P', 'Size_mm': '600 × 600', **antaget}}); n_sg += 1
print('traffic signs', n_sg)

# ------------------------------------------------------------------ cable route from the technical building to the right cable trough
CUR[0] = '07-El-og-kabler'
k_tb = k_at(430.0); fr_tb = frames[k_tb]; pr_tb = ditch['right']['prof'][k_tb]; ctb = secs[k_tb]['ctr_body']
v_ct = min(v for v, _ in ctb); z_ct = min(z for _, z in ctb)
z_db = pr_tb[1][1] - 0.60                                 # 0.60 m under the ditch bottom
duct_vz = [(-21.2, terrain_at(430.0, -21.2) - 0.60), (pr_tb[3][0] - 1.0, min(terrain_at(430.0, pr_tb[3][0] - 1.0) - 0.60, z_db)), (pr_tb[3][0], z_db), (pr_tb[0][0], z_db), (v_ct - 0.10, z_ct - 0.10)]
ducts = [tube([w3(fr_tb, v, da, z) for v, z in duct_vz], 0.055, 10) for da in (-0.15, 0.15)]
element('IfcCableCarrierSegment', 'Cable ducts 2 × PE ø110, technical building → cable trough right (under the ditch)', merge(*ducts), part_cable, style('Cable duct (PE, red)', (0.80, 0.20, 0.15)), 'CONDUITSEGMENT',
        psets={'Vispecta_Cables': {'Ducts': '2 × PE ø110', 'CoverUnderDitch_m': 0.60, 'Station': START_STATION + stations[k_tb], **antaget}})
print('cable ducts at', START_STATION + stations[k_tb])

# ------------------------------------------------------------------ ground model: four strata below the terrain
CUR[0] = '13-Geoteknik'
STRATA = [   # name, depth of the bottom below the terrain d(s, v), colour, properties
    ('Postglacial sand (SU)', lambda s, v: 2.3 + 0.6 * math.sin(2 * math.pi * s / 310) + 0.3 * math.cos(2 * math.pi * v / 90), (0.86, 0.78, 0.52),
     {'SoilType': 'Sand, fine, silty', 'Geology': 'Postglacial', 'UnitWeight_kN_m3': 18, 'FrictionAngle_deg': 32}),
    ('Clay till (ML)', lambda s, v: 7.0 + 1.5 * math.sin(2 * math.pi * s / 540 + 1.0) + 0.5 * math.sin(2 * math.pi * v / 70), (0.55, 0.45, 0.35),
     {'SoilType': 'Clay, sandy, gravelly, with stones', 'Geology': 'Glacial (till)', 'UnitWeight_kN_m3': 21, 'UndrainedShearStrength_kPa': 150}),
    ('Meltwater sand (DS)', lambda s, v: 12.5 + 1.0 * math.cos(2 * math.pi * s / 430), (0.80, 0.68, 0.42),
     {'SoilType': 'Sand, medium to coarse, gravelly', 'Geology': 'Glacial (meltwater)', 'UnitWeight_kN_m3': 19, 'FrictionAngle_deg': 36}),
    ('Limestone (bryozoan limestone)', lambda s, v: 20.0, (0.92, 0.92, 0.86),
     {'SoilType': 'Limestone, bryozoan', 'Geology': 'Danian', 'UnitWeight_kN_m3': 20}),
]
geomodel = run('root.create_entity', ifc_class='IfcGeomodel', name='Geotechnical model (fictitious, not based on boreholes)')
run('geometry.edit_object_placement', product=geomodel); run('spatial.assign_container', products=[geomodel], relating_structure=site); fagtag(geomodel)
G_IDX = [i for i, x in enumerate(stations) if x % 10 < 1e-9 or 180 <= x <= 230 or BS_S0 - 5 <= x <= BS_S1 + 5 or i == len(stations) - 1]   # every 10 m, every 5 m at the stream and the basin
def stratum(top, bot):   # a closed solid between two grids of rows of (v, z), one row per station in G_IDX
    nr, nc = len(top), len(top[0]); pts, tris = [], []
    for rows in (top, bot):
        for i, row in zip(G_IDX, rows): pts += [world(frames[i], v, z) for v, z in row]
    o = nr * nc; ix = lambda r, c, b=0: b + r * nc + c
    for r in range(nr - 1):
        for c in range(nc - 1):
            tris += [(ix(r, c), ix(r, c + 1), ix(r + 1, c + 1)), (ix(r, c), ix(r + 1, c + 1), ix(r + 1, c))]
            tris += [(ix(r, c, o), ix(r + 1, c + 1, o), ix(r, c + 1, o)), (ix(r, c, o), ix(r + 1, c, o), ix(r + 1, c + 1, o))]
    edge = [(0, c) for c in range(nc)] + [(r, nc - 1) for r in range(1, nr)] + [(nr - 1, c) for c in range(nc - 2, -1, -1)] + [(r, 0) for r in range(nr - 2, 0, -1)]
    for (r0, c0), (r1, c1) in zip(edge, edge[1:] + edge[:1]):
        tris += [(ix(r0, c0), ix(r1, c1, o), ix(r1, c1)), (ix(r0, c0), ix(r0, c0, o), ix(r1, c1, o))]
    return pts, tris
top = [[(v, min(z - (0.30 if basin_z(stations[i], v) is not None else 0.0), terrain_at(stations[i], v) - 0.30)) for v, z in terrain_rows[i]] for i in G_IDX]; parts = []   # the topsoil (0.30 m) is left to the terrain surface
for nm, d, rgb, props in STRATA:
    bot = [[(v, min(terrain_at(s, v) - d(s, v), zt - 0.10)) for v, zt in row] for s, row in zip([stations[i] for i in G_IDX], top)]   # at least 0.10 m thick
    el = element('IfcGeotechnicalStratum', nm, stratum(top, bot), site, style(nm, rgb), 'SOLID', psets={'Vispecta_Geotechnics': {**props, **antaget}})
    parts.append(el); top = bot
place(geomodel, parts)
print('strata', len(STRATA), 'from 0.30 m to 20 m below the terrain')
# five boreholes (IfcBorehole) beside the corridor, each aggregating its logged layers as thin IfcGeotechnicalStratum
# cylinders; at grid points of the ground model, so their layers meet the strata exactly
st_strata = {nm: style(f'{nm} (borehole)', rgb) for nm, _, rgb, _ in STRATA}
BH_R = 0.15   # drawn radius: thicker than a real ø150 mm boring, to be seen and clicked
for nr, (s, v) in enumerate([(100.0, VR + 30), (300.0, VR - 30), (470.0, VR + 30), (600.0, VR - 30), (900.0, VR + 30)], 1):
    fr = frames[stations.index(s)]; zt = terrain_at(s, v); top = zt - 0.30
    layers = [('Topsoil', zt, top, st_muld, {'SoilType': 'Topsoil, sandy'})]
    for nm, d, _, props in STRATA:
        bot = min(zt - d(s, v), top - 0.10); layers.append((nm, top, bot, st_strata[nm], props)); top = bot
    bh = run('root.create_entity', ifc_class='IfcBorehole', name=f'B{nr}')
    run('geometry.edit_object_placement', product=bh); run('spatial.assign_container', products=[bh], relating_structure=site); fagtag(bh)
    run('pset.edit_pset', pset=run('pset.add_pset', product=bh, name='Vispecta_Geotechnics'), properties={
        'BoreholeId': f'B{nr}', 'Station': f'{int(START_STATION + s) // 1000}+{int(START_STATION + s) % 1000:03d}', 'DistanceToTrackCentre_m': round(v, 2), 'GroundLevel_m': round(zt, 2),
        'FinalDepth_m': round(zt - top, 2), 'Method': 'Auger boring with sampling', **antaget})
    place(bh, [element('IfcGeotechnicalStratum', nm, cyl(world(fr, v, z0), world(fr, v, z1), BH_R, 12), site, st, 'SOLID',
                       psets={'Vispecta_Geotechnics': {**props, 'From_m': round(zt - z0, 2), 'To_m': round(zt - z1, 2), **antaget}}) for nm, z0, z1, st, props in layers])
print('boreholes 5, down to', round(zt - top, 1), 'm')

# ------------------------------------------------------------------ existing utilities under the corridor
CUR[0] = '14-Ledninger'
fac_ut = facility('Existing utilities')
def across(s, depth, a=0.0, v0=V_R, v1=V_L, n=12):   # straight line across the corridor at constant depth below the terrain (which is plane across)
    return [w3(frame(basis1, s), v, a, terrain_at(s + a, v) - depth) for v in (v0, v1)]
def casing(s, depth, r):   # protective steel sleeve under the embankment and the ditches
    k = k_at(s); vl = ditch['left']['prof'][k][3][0] + 1.0; vr = ditch['right']['prof'][k][3][0] - 1.0
    return cyl(*across(s, depth, v0=vr, v1=vl), r, 16)
st_pe_b = style('Water main (PE, blue)', (0.15, 0.35, 0.80)); st_pe_y = style('Gas main (PE, yellow)', (0.95, 0.80, 0.10))
st_cas = style('Casing pipe (steel)', (0.40, 0.40, 0.42)); st_sew = style('Sewer (concrete)', (0.60, 0.58, 0.55)); st_duct10 = style('Cable duct 10 kV (PE, red)', (0.80, 0.15, 0.12))
ut = lambda depth, owner: {'Depth_m': depth, 'Owner': owner, 'Source': 'Fictitious utility register (LER) answer', **antaget}
element('IfcPipeSegment', 'Water main PE ø315 (st. 12+380)', cyl(*across(380.0, 2.0), 0.1575, 16), fac_ut, st_pe_b, 'RIGIDSEGMENT', psets={'Vispecta_Utility': {**ut(2.0, 'Water supply (fictitious)'), 'Dimension': 'PE ø315 PN10'}})
element('IfcPipeSegment', 'Steel casing pipe ø610 around the water main', casing(380.0, 2.0, 0.305), fac_ut, st_cas, 'USERDEFINED', 'CASINGPIPE')
for j, a in enumerate((-0.15, 0.15)):
    element('IfcCableCarrierSegment', f'Cable duct PE ø160 no. {j + 1} (10 kV, st. 12+560)', cyl(*across(560.0, 1.0, a), 0.08, 12), fac_ut, st_duct10, 'CONDUITSEGMENT')
element('IfcCableSegment', '10 kV cable 3×1×240 Al (in duct no. 1)', cyl(*across(560.0, 1.0, -0.15), 0.035, 8), fac_ut, style('Cable (black)', (0.08, 0.08, 0.08)), 'CABLESEGMENT',
        psets={'Vispecta_Utility': {**ut(1.0, 'Power grid (fictitious)'), 'Voltage': '10 kV'}})
# sewer at 12+640: manholes on both sides, falling 5 permille to the right, in a sleeve under the railway
S_SW, MH = 640.0, (28.0, -33.0)
fr_sw = frame(basis1, S_SW); zi = lambda v: terrain_at(S_SW, MH[0]) - 3.0 - 0.005 * (MH[0] - v)   # invert level
sew = [w3(fr_sw, v, 0, zi(v) + 0.2) for v in (V_L, MH[0], MH[1], V_R)]
element('IfcPipeSegment', 'Sewer concrete ø400 (fall 5 ‰)', tube(sew, 0.24, 16), fac_ut, st_sew, 'RIGIDSEGMENT', psets={'Vispecta_Utility': {**ut(3.0, 'Wastewater utility (fictitious)'), 'Dimension': 'Concrete ø400', 'Fall': '5 o/oo'}})
k = k_at(S_SW); vl = ditch['left']['prof'][k][3][0] + 1.0; vr = ditch['right']['prof'][k][3][0] - 1.0
element('IfcPipeSegment', 'Steel casing pipe ø800 around the sewer', cyl(w3(fr_sw, vr, 0, zi(vr) + 0.2), w3(fr_sw, vl, 0, zi(vl) + 0.2), 0.40, 16), fac_ut, st_cas, 'USERDEFINED', 'CASINGPIPE')
for j, vm in enumerate(MH):
    zt = terrain_at(S_SW, vm)
    element('IfcDistributionChamberElement', f'Manhole {j + 1} (ø1250, invert {zi(vm):.2f})', merge(cyl(w3(fr_sw, vm, 0, zi(vm) - 0.3), w3(fr_sw, vm, 0, zt + 0.05), 0.625, 20),
            cyl(w3(fr_sw, vm, 0, zt + 0.05), w3(fr_sw, vm, 0, zt + 0.10), 0.35, 20)), fac_ut, st_sew, 'MANHOLE')
# gas main along the railway, 43 m to the left, 1.2 m deep (under the road embankment and the stream too)
gas = [world(frame(basis1, float(s)), 43.0, terrain_at(float(s), 43.0) - 1.2) for s in sorted(set(list(range(0, int(TOTAL1), 10)) + [int(TOTAL1)] + [STREAM[0] + d for d in (-4, -2, 0, 2, 4)]))]
element('IfcPipeSegment', 'Gas main PE ø160 (parallel to the railway)', tube(gas, 0.08, 12), fac_ut, st_pe_y, 'RIGIDSEGMENT', psets={'Vispecta_Utility': {**ut(1.2, 'Gas distribution (fictitious)'), 'Dimension': 'PE ø160 SDR11', 'DistanceToTrackCentre_m': 43.0}})
print('utilities: water 12+380, 10 kV 12+560, sewer 12+640, gas along the line')

# ------------------------------------------------------------------ breaklines of the corridor (IfcAnnotation, 3D curves)
CUR[0] = '15-Brudlinjer'
ann_ctx = run('context.add_context', context_type='Model', context_identifier='Annotation', target_view='MODEL_VIEW', parent=ctx)
BREAK = [   # name, code, (v, z) from the section k
    ('Ballast shoulder left', 'BSK-L', lambda k: secs[k]['ballast'][0]), ('Ballast shoulder track 1 inner', 'BSK-1I', lambda k: secs[k]['ballast'][1]),
    ('Ballast middle (low point)', 'BAL-M', lambda k: secs[k]['ballast'][2]), ('Ballast shoulder track 2 inner', 'BSK-2I', lambda k: secs[k]['ballast'][3]),
    ('Ballast shoulder right', 'BSK-R', lambda k: secs[k]['ballast'][4]), ('Ballast toe right', 'BT-R', lambda k: secs[k]['ballast'][5]),
    ('Planum crest', 'PL-M', lambda k: secs[k]['ballast'][6]), ('Ballast toe left', 'BT-L', lambda k: secs[k]['ballast'][7]),
    ('Ballast split plane track 1, outer edge', 'BS-1O', lambda k: secs[k]['bal_cut'][0]), ('Ballast split plane track 1, inner edge', 'BS-1I', lambda k: secs[k]['bal_cut'][1]),
    ('Ballast split plane track 2, inner edge', 'BS-2I', lambda k: secs[k]['bal_cut'][2]), ('Ballast split plane track 2, outer edge', 'BS-2O', lambda k: secs[k]['bal_cut'][3]),
    ('Cable bench edge left', 'CB-L', lambda k: (secs[k]['edges'][0], secs[k]['zp'](secs[k]['edges'][0]))),
    ('Cable bench edge right', 'CB-R', lambda k: (secs[k]['edges'][1], secs[k]['zp'](secs[k]['edges'][1]))),
    ('Slope toe left', 'ST-L', lambda k: secs[k]['toe_l'], 'fill'), ('Slope toe right', 'ST-R', lambda k: secs[k]['toe_r'], 'fill'),
] + [(f'Track ditch {sn} – {pn}', f'TD-{sc}{pc}', lambda k, sd=sd, j=j: ditch[sd]['prof'][k][j], 'fill')
     for sd, sn, sc in (('left', 'left', 'L'), ('right', 'right', 'R')) for j, pn, pc in ((0, 'top inner side', 'TI'), (1, 'bottom inner side', 'BI'), (2, 'bottom outer side', 'BO'), (3, 'top outer side', 'TO'))] \
  + [(f'Sheet pile wall {sd} – {pn}', f'SP-{sc}{pc}', lambda k, sd=sd, j=j: cut_prof(k, sd)[j], 'cut')
     for sd, sc in (('left', 'L'), ('right', 'R')) for j, pn, pc in ((2, 'foot', 'F'), (3, 'top of the ground behind', 'T'))]
runs_bl = [[i for i in range(len(stations)) if stations[i] <= BR_S0 + 1e-9], [i for i in range(len(stations)) if stations[i] >= BR_S1 - 1e-9]]   # broken at the bridge
for nm, code, at, *zone in BREAK:
    zone = zone[0] if zone else None
    runs_ = [CUT] if zone == 'cut' else [[i for i in r if i < FILL_N] for r in runs_bl] if zone == 'fill' else runs_bl
    curves = [f.createIfcIndexedPolyCurve(f.createIfcCartesianPointList3D([tuple(float(c) for c in world(frames[i], *at(i))) for i in r]), None, False) for r in runs_]
    el = run('root.create_entity', ifc_class='IfcAnnotation', name=f'Breakline: {nm}', predefined_type='USERDEFINED'); el.ObjectType = 'BREAKLINE'
    run('geometry.edit_object_placement', product=el)
    run('geometry.assign_representation', product=el, representation=f.createIfcShapeRepresentation(ann_ctx, 'Annotation', 'Curve3D', curves))
    run('spatial.assign_container', products=[el], relating_structure=part_sub)
    run('pset.edit_pset', pset=run('pset.add_pset', product=el, name='Vispecta_Breakline'), properties={'Code': code, 'Description': nm, 'InterruptedAtBridge': f'{START_STATION + BR_S0:.0f}–{START_STATION + BR_S1:.0f}'})
    fagtag(el)
print('breaklines', len(BREAK))

# ------------------------------------------------------------------ sleepers (one type, mapped geometry)
# B99-type monoblock concrete sleeper as a plain box 2.60 x 0.30 x 0.22 m, every 0.625 m along each
# track. All sleepers share one representation map; each occurrence only has its own placement: on
# the track centre, top at the rail seat (SO - rail - pad), tilted with the cant, across the track.
# S99 (Banedanmark, Sporteknik 2nd ed. p. 83-84; GAB Spor bilag 0-1): prestressed monoblock, 2500 mm long,
# 300 mm wide, 206 mm high at the rail seat, about 240 kg, Pandrol Fastclip, rail seats inclined 1:40.
# The shape between those measures follows figure 86 (S89/S99 have the same body); the exact
# drawing (normaltegning blad 7931/7141) is not public, so the middle and end values are assumed.
# Local axes: x along the sleeper (left +), y along the track, z up; z = 0 is the rail seat at the rail centre.
SEAT = RHD / 2
prof_x = [(0.00, 0.175, 0.250, 0.200), (0.35, 0.175, 0.250, 0.200), (0.50, 0.195, 0.290, 0.230), (0.64, 0.206, 0.300, 0.240),
          (0.84, 0.206, 0.300, 0.240), (1.10, 0.206, 0.300, 0.240), (1.25, 0.176, 0.300, 0.200)]   # |x|, height, bottom width, top width
def seat_top(ax, h):
    """Top of the body at |x|: the rail seat falls 1:40 towards the track centre; elsewhere bottom + height."""
    base = -SL_H
    if 0.64 <= ax <= 0.84: return (ax - SEAT) * RAIL_INCL
    return base + h
rings = [(-x, h, bw, tw) for x, h, bw, tw in reversed(prof_x[1:])] + [(x, h, bw, tw) for x, h, bw, tw in prof_x]
bp, bt = [], []
for x, h, bw, tw in rings:
    zt = seat_top(abs(x), h)
    bp += [(x, -bw / 2, -SL_H), (x, bw / 2, -SL_H), (x, tw / 2, zt), (x, -tw / 2, zt)]
for r in range(len(rings) - 1):
    a, b = r * 4, (r + 1) * 4
    for q in range(4):
        q2 = (q + 1) % 4
        bt += [(a + q, b + q, b + q2), (a + q, b + q2, a + q2)]
last = (len(rings) - 1) * 4
bt += [(0, 2, 1), (0, 3, 2), (last, last + 1, last + 2), (last, last + 2, last + 3)]
def box(x0, x1, y0, y1, z0, z1):
    P = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    T = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return P, T
def mergeb(*ms):
    P, T = [], []
    for p_, t_ in ms:
        o = len(P); P += p_; T += [(a + o, b + o, c + o) for a, b, c in t_]
    return P, T
FOOT = 0.075
pads, steel = [], []
for sx in (1, -1):
    xc = sx * SEAT
    pads.append(box(xc - FOOT - 0.005, xc + FOOT + 0.005, -0.09, 0.09, 0.0, PAD))   # rail pad 160 x 180 x 10 mm
    for side in (1, -1):   # Fastclip shoulders (cast into the sleeper) and clip toes on the rail foot, both sides of the rail
        xs = xc + side * (FOOT + 0.012)
        steel.append(box(min(xs, xs + side * 0.045), max(xs, xs + side * 0.045), -0.05, 0.05, -0.01, 0.045))
        steel.append(box(min(xc + side * 0.055, xs + side * 0.03), max(xc + side * 0.055, xs + side * 0.03), -0.035, 0.035, PAD + 0.012, PAD + 0.028))
def tfs(m):
    p_, t_ = m
    return f.createIfcTriangulatedFaceSet(f.createIfcCartesianPointList3D(p_), None, True, [(a + 1, b + 1, c + 1) for a, b, c in t_], None)
it_body, it_pad, it_steel = tfs((bp, bt)), tfs(mergeb(*pads)), tfs(mergeb(*steel))
map_rep = f.createIfcShapeRepresentation(body, 'Body', 'Tessellation', [it_body, it_pad, it_steel])
for it, nm, rgb in ((it_body, 'Concrete sleeper S99', (0.66, 0.66, 0.64)), (it_pad, 'Rail pad (EVA)', (0.12, 0.12, 0.12)), (it_steel, 'Fastclip (steel)', (0.30, 0.31, 0.33))):
    col = f.createIfcColourRgb(None, *rgb)
    f.createIfcStyledItem(it, [f.createIfcSurfaceStyle(nm, 'BOTH', [f.createIfcSurfaceStyleShading(col, 0.0)])], None)
o3 = f.createIfcCartesianPoint((0.0, 0.0, 0.0))
rmap = f.createIfcRepresentationMap(f.createIfcAxis2Placement3D(o3, None, None), map_rep)
ntri = len(bt) + sum(len(t_) for _, t_ in pads + steel)
sl_type = run('root.create_entity', ifc_class='IfcTrackElementType', name='S99 monoblock concrete sleeper with Pandrol Fastclip', predefined_type='SLEEPER')
sl_type.RepresentationMaps = [rmap]
ps = run('pset.add_pset', product=sl_type, name='Vispecta_Sleeper')
run('pset.edit_pset', pset=ps, properties={'Type': 'S99 monoblock concrete sleeper, prestressed, Pandrol Fastclip', 'Source': 'Banedanmark Sporteknik 2nd ed. pp. 83-84; GAB Spor bilag 0-1',
                                            'Length': SL_LEN, 'Width': SL_W, 'HeightAtRailSeat': SL_H, 'Weight_approx_kg': 240, 'Reinforcement': '10 wires',
                                            'MaxSpeed': '180 km/h', 'AxleLoad': '22.5 t', 'RailInclination': '1:40', 'SleeperSpacing': SL_SPACING,
                                            'Note': 'Dimensions between the rail seats and at the ends are assumed from figure 86 (standard drawing sheet 7931/7141 not public)'})
op = f.createIfcCartesianTransformationOperator3D(None, None, o3, None, None)
site_pl = site.ObjectPlacement

def s1_of_s2(s2):   # inverse of s2_of (piecewise linear)
    a1 = a2 = 0.0
    for (k1, L1, *_), (k2, L2, *_) in zip(segs1, segs2):
        if s2 <= a2 + L2 + 1e-9:
            return a1 + (s2 - a2) * L1 / L2
        a1 += L1; a2 += L2
    return a1 + (s2 - a2)

TOTAL2 = sum(sg[1] for sg in segs2)
count = {}
all_sleepers = []
for k, (c, part, total, to_s1) in enumerate(((TRACKS[0], part_t1, TOTAL1, lambda x: x), (TRACKS[1], part_t2, TOTAL2, s1_of_s2))):
    occ = []
    n = int((total - SL_SPACING / 2) / SL_SPACING) + 1
    for j in range(n):
        sj = SL_SPACING / 2 + j * SL_SPACING     # along this track
        s = to_s1(sj)                            # the section through track 1
        if XO_ZONE[0] <= s <= XO_ZONE[1]: continue   # long turnout sleepers under both tracks there
        px, py, tx, ty = frame(basis1, s)
        t = math.asin(cant(s) / RHD)
        v0, z0 = track_pt(s, c, 0.0, RAIL_H + PAD)   # top of the sleeper on the track centre
        loc = (px - ty * v0, py + tx * v0, z0)
        xdir = (-ty * math.cos(t), tx * math.cos(t), -math.sin(t))   # along the sleeper, to the left, in the SO plane
        zdir = (-ty * math.sin(t), tx * math.sin(t), math.cos(t))    # normal to the SO plane
        pl = f.createIfcLocalPlacement(site_pl, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint(loc), f.createIfcDirection(zdir), f.createIfcDirection(xdir)))
        shape = f.createIfcProductDefinitionShape(None, None, [f.createIfcShapeRepresentation(body, 'Body', 'MappedRepresentation', [f.createIfcMappedItem(rmap, op)])])
        occ.append(f.createIfcTrackElement(ifcopenshell.guid.new(), None, f'Sleeper track {k + 1} no. {j + 1}', None, None, pl, shape, f'S{k + 1}-{j + 1:04d}', 'SLEEPER'))
    f.createIfcRelContainedInSpatialStructure(ifcopenshell.guid.new(), None, None, None, occ, part)
    FAG.setdefault('02-Spor', []).extend(occ)
    all_sleepers += occ
    count[k + 1] = (len(occ), round(SL_SPACING / 2 + (len(occ) - 1) * SL_SPACING, 3), round(total, 3))
f.createIfcRelDefinesByType(ifcopenshell.guid.new(), None, None, None, all_sleepers, sl_type)

print('sleepers per track (count, last at, track length):', count, '| triangles per sleeper', ntri)

f.write(OUT)
print('written', OUT)

# ------------------------------------------------------------------ survey point cloud (existing terrain before construction, map coordinates)
import numpy as np, laspy
rng = np.random.default_rng(7)
fr_s = np.array([frame(basis1, float(x)) for x in range(int(TOTAL1) + 2)])
N = int(168 * TOTAL1)                                   # about 1.5 points per m2
S = rng.uniform(0, TOTAL1, N); Vv = rng.uniform(-55.0, 50.0, N)
Z = np.array([terrain_at(a, b) for a, b in zip(S, Vv)]) + rng.normal(0, 0.015, N)
cls = np.full(N, 2, np.uint8)
wet = np.abs(S - STREAM[0]) < 2.6                       # no returns from the water, a few class 9 points
keep = ~wet | (rng.random(N) < 0.04)
S, Vv, Z, cls = S[keep], Vv[keep], Z[keep], cls[keep]; cls[np.abs(S - STREAM[0]) < 2.6] = 9
idx = np.minimum(S.astype(int), len(fr_s) - 1); a_ = S - idx
px, py, tx, ty = fr_s[idx, 0], fr_s[idx, 1], fr_s[idx, 2], fr_s[idx, 3]
X = px - ty * Vv + tx * a_; Y = py + tx * Vv + ty * a_
xs, ys, zs, cs = [X], [Y], [Z], [cls]
for base, h_, r_c in tree_xyz:                           # crowns and trunks
    n = 900
    u = rng.normal(size=(n, 3)); u /= np.linalg.norm(u, axis=1)[:, None]
    rr = r_c * (0.75 + 0.25 * rng.random(n))
    cz = base[2] + h_ - r_c * 0.9
    xs.append(base[0] + u[:, 0] * rr); ys.append(base[1] + u[:, 1] * rr); zs.append(cz + u[:, 2] * rr * 0.85); cs.append(np.full(n, 5, np.uint8))
    m = 80; hh = rng.uniform(0, h_ - 2 * r_c * 0.9, m)
    xs.append(base[0] + rng.normal(0, 0.12, m)); ys.append(base[1] + rng.normal(0, 0.12, m)); zs.append(base[2] + hh); cs.append(np.full(m, 4, np.uint8))
for _ in range(40):                                      # bushes
    sb, vb = rng.uniform(0, TOTAL1), rng.choice([-1, 1]) * rng.uniform(16, 50)
    if abs(sb - STREAM[0]) < 6: continue
    i0 = min(int(sb), len(fr_s) - 1); p_, q_, t1_, t2_ = fr_s[i0]
    m = 120; dv, da = rng.normal(0, 0.9, m), rng.normal(0, 0.9, m)
    zg = terrain_at(sb, vb)
    xs.append(p_ - t2_ * (vb + dv) + t1_ * da); ys.append(q_ + t1_ * (vb + dv) + t2_ * da); zs.append(zg + rng.uniform(0.2, 1.4, m)); cs.append(np.full(m, 3, np.uint8))
nz = 250
xs.append(X[:nz] + rng.normal(0, 2, nz)); ys.append(Y[:nz] + rng.normal(0, 2, nz)); zs.append(Z[:nz] + rng.uniform(15, 40, nz)); cs.append(np.full(nz, 7, np.uint8))
X = np.concatenate(xs) + 680000.0; Y = np.concatenate(ys) + 6150000.0; Z = np.concatenate(zs); C = np.concatenate(cs)
col = {2: (110, 130, 70), 3: (80, 120, 50), 4: (95, 75, 55), 5: (55, 100, 45), 7: (200, 200, 200), 9: (70, 110, 150)}
rgb = np.array([col[c] for c in C], float) + rng.normal(0, 12, (len(C), 3))
rgb = (np.clip(rgb, 0, 255) * 256).astype(np.uint16)
inten = np.where(C == 2, rng.normal(1400, 250, len(C)), rng.normal(700, 200, len(C))).clip(0, 65535).astype(np.uint16)
order = rng.permutation(len(C))
hdr = laspy.LasHeader(point_format=3, version='1.2'); hdr.scales = [0.001] * 3; hdr.offsets = [680000.0, 6150000.0, 0.0]
las = laspy.LasData(hdr)
las.x, las.y, las.z = X[order], Y[order], Z[order]; las.classification = C[order]
las.red, las.green, las.blue = rgb[order, 0], rgb[order, 1], rgb[order, 2]; las.intensity = inten[order]
las.write(os.path.join(OUT_DIR, '10-Survey.laz'))
print('point cloud', len(C), 'points', dict(zip(*np.unique(C, return_counts=True))))

# ------------------------------------------------------------------ one IFC file per discipline
import ifcpatch.recipes.ExtractElements as EE
TITLES = {'02-Spor': ('02-Track', 'Track'), '03-Jord': ('03-Earthworks', 'Earthworks and substructure'), '04-Afvanding': ('04-Drainage', 'Drainage'),
          '05-Bro': ('05-Bridge', 'Bridge'), '06-Koereledning': ('06-Overhead-line', 'Overhead contact line'),
          '07-El-og-kabler': ('07-Cables', 'Cables'), '08-Terraen': ('08-Terrain', 'Terrain'), '09-Landskab': ('09-Landscape', 'Landscape (trees and the stream)'),
          '11-Hoejspaending': ('11-Power-line', '132 kV overhead line (existing)'), '12-Vejbro': ('12-Road-bridge', 'Road bridge over the railway'),
          '13-Geoteknik': ('13-Geotechnics', 'Ground model (strata)'), '14-Ledninger': ('14-Utilities', 'Existing utilities'), '15-Brudlinjer': ('15-Breaklines', 'Breaklines of the corridor'),
          '16-Bygninger': ('16-Buildings', 'Buildings beside the line'),
          '17-Byggeplads': ('17-Construction-site', 'Construction site (temporary, construction phase)'),
          '18-Sikring': ('18-Signalling', 'Signalling (ETCS level 2)')}
TECH = 'Technical building (signalling and telecom)'
tech_part = lambda word: (lambda T: [e for e in T[TECH] if word in e.Name])
# (file, elements, name, id, type, start, finish, parent id); a summary task spans its subtasks
SCHEDULE = [('17-Byggeplads', 'site', 'Site setup: fence, huts, tower crane and machines', 'A10', 'CONSTRUCTION', '2027-03-29T07:00:00', '2027-04-02T15:00:00', None),
            ('17-Byggeplads', 'site', 'Clear the site: tower crane, machines, huts and fence away', 'A90', 'REMOVAL', '2027-09-06T07:00:00', '2027-09-17T15:00:00', None),
            ('12-Vejbro', 'road', 'Banevej (parallel road) and the parking area', 'B10', 'CONSTRUCTION', '2027-04-05T07:00:00', '2027-05-28T15:00:00', None),
            ('16-Bygninger', None, 'Technical building at 12+430', 'C00', 'CONSTRUCTION', None, None, None),
            ('16-Bygninger', tech_part('slab'), 'Foundation and ground slab', 'C10', 'CONSTRUCTION', '2027-05-03T07:00:00', '2027-05-21T15:00:00', 'C00'),
            ('16-Bygninger', tech_part('wall'), 'Walls (precast concrete)', 'C20', 'CONSTRUCTION', '2027-05-24T07:00:00', '2027-07-02T15:00:00', 'C00'),
            ('16-Bygninger', tech_part('roof'), 'Roof', 'C30', 'CONSTRUCTION', '2027-07-05T07:00:00', '2027-07-30T15:00:00', 'C00'),
            ('16-Bygninger', tech_part('door'), 'Door, fit-out and equipment', 'C40', 'CONSTRUCTION', '2027-08-02T07:00:00', '2027-08-27T15:00:00', 'C00')]
for fag, els in sorted(FAG.items()):
    pt = EE.Patcher(f, None, query='IfcNothing')
    pt.contained_ins = {}; pt.aggregates = {}; pt.new = ifcopenshell.file(schema_version=f.schema_version)
    pt.owner_history = None; pt.reuse_identities = {}
    pt.add_element(f.by_type('IfcProject')[0])
    for el in els: pt.add_element(el)
    pt.create_spatial_tree()
    def copy_nests(obj, new_obj):   # an alignment's layouts, segments and referents (with their property sets): ExtractElements skips nesting
        for rel in obj.IsNestedBy:
            kids = [pt.new.add(x) for x in rel.RelatedObjects]
            pt.new.createIfcRelNests(rel.GlobalId, None, rel.Name, None, new_obj, kids)
            for x, nx in zip(rel.RelatedObjects, kids):
                for d in getattr(x, 'IsDefinedBy', ()):
                    if d.is_a('IfcRelDefinesByProperties'): pt.new.createIfcRelDefinesByProperties(d.GlobalId, None, None, None, [nx], pt.new.add(d.RelatingPropertyDefinition))
                copy_nests(x, nx)
    for a_ in f.by_type('IfcAlignment'):
        if a_ in els: copy_nests(a_, pt.new.by_guid(a_.GlobalId))
    for rel in f.by_type('IfcRelAdheresToElement'):   # not carried over by ExtractElements (road markings on the asphalt)
        try: pt.new.createIfcRelAdheresToElement(rel.GlobalId, None, None, None, pt.new.by_guid(rel.RelatingElement.GlobalId), [pt.new.by_guid(x.GlobalId) for x in rel.RelatedSurfaceFeatures])
        except RuntimeError: pass   # not in this file
    sched = [t_ for t_ in SCHEDULE if t_[0] == fag]
    if sched:   # IfcTask with IfcTaskTime, linked to the elements by IfcRelAssignsToProcess (read by Tools > Schedule (4D))
        ws = ifcopenshell.api.run('sequence.add_work_schedule', pt.new, name='Construction schedule (railway works, 2027)', predefined_type='PLANNED')
        ws.CreationDate = '2026-12-24T00:00:00'; ws.StartTime = '2027-03-29T07:00:00'
        parents = {}
        for _, key, nm, ident, ttype, t0, t1, parent in sched:
            tk = ifcopenshell.api.run('sequence.add_task', pt.new, work_schedule=None if parent else ws, parent_task=parents.get(parent), name=nm, identification=ident, predefined_type=ttype)
            parents[ident] = tk; tk.Identification = ident
            if t0: tk.TaskTime = pt.new.createIfcTaskTime(ScheduleStart=t0, ScheduleFinish=t1)   # written as given (the api shifts them to local time)
            for el in ((key(TASK_ELS) if callable(key) else TASK_ELS.get(key, [])) if key else []):
                ifcopenshell.api.run('sequence.assign_process', pt.new, relating_process=tk, related_object=pt.new.by_guid(el.GlobalId))
    fn, title = TITLES[fag]
    pt.new.by_type('IfcProject')[0].Name = f'{title} – double-track railway 180 km/h (BN1-6-7)'
    pt.new.write(os.path.join(OUT_DIR, f'{fn}.ifc'))
    print('written', fag, len(els), 'elements')

mid = section(1000.0, lambda v: terrain_at(1000.0, v))
print('lengths: track 1', round(TOTAL1, 3), 'track 2', round(sum(sg[1] for sg in segs2), 3))
print('section at 1000 m: ballast', [(round(a, 3), round(b, 3)) for a, b in mid['ballast']])
print('                    sub1', [(round(a, 3), round(b, 3)) for a, b in mid['sub1']])
print('written', OUT)
