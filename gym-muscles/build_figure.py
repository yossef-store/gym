# -*- coding: utf-8 -*-
"""يولّد figure.js — رسمة تشريح SVG (أمامي/خلفي)."""
import math

def cr(pts, t=1.0):
    n = len(pts); out = []
    for i in range(n):
        p0 = pts[(i-1) % n]; p1 = pts[i]; p2 = pts[(i+1) % n]; p3 = pts[(i+2) % n]
        c1 = (p1[0] + (p2[0]-p0[0])/6.0*t, p1[1] + (p2[1]-p0[1])/6.0*t)
        c2 = (p2[0] - (p3[0]-p1[0])/6.0*t, p2[1] - (p3[1]-p1[1])/6.0*t)
        out.append((c1, c2, p2))
    d = "M%.1f,%.1f" % pts[0]
    for c1, c2, p in out:
        d += " C%.1f,%.1f %.1f,%.1f %.1f,%.1f" % (c1[0], c1[1], c2[0], c2[1], p[0], p[1])
    return d + " Z"

def blob(pts, t=1.0):
    return cr([(float(x), float(y)) for x, y in pts], t)

class Limb:
    def __init__(self, pts, radii):
        self.pts = pts; self.radii = radii
    def at(self, y):
        P = self.pts; R = self.radii
        if y <= P[0][1]: return P[0][0], R[0]
        if y >= P[-1][1]: return P[-1][0], R[-1]
        for i in range(len(P)-1):
            y0, y1 = P[i][1], P[i+1][1]
            if y0 <= y <= y1:
                u = (y-y0)/max(1e-6,(y1-y0))
                return P[i][0] + (P[i+1][0]-P[i][0])*u, R[i] + (R[i+1]-R[i])*u
        return P[-1][0], R[-1]
    def outline(self, n=26):
        left, right = [], []
        for i in range(n+1):
            y = self.pts[0][1] + (self.pts[-1][1]-self.pts[0][1])*i/n
            cx, r = self.at(y)
            left.append((cx-r, y)); right.append((cx+r, y))
        return left + list(reversed(right))

def spindle(limb, y0, y1, frac, shift=0.0, taper=0.55, n=10, inner=0.0):
    left, right = [], []
    for i in range(n+1):
        u = i/n
        y = y0 + (y1-y0)*u
        cx, r = limb.at(y)
        w = frac*r*(math.sin(math.pi*u)**taper)
        left.append((cx + shift - w, y)); right.append((cx + shift + w*(inner or 1.0), y))
    return left + list(reversed(right))

def prof(pts, cx=150.0):
    right = [(cx+hw, y) for y, hw in pts]
    left = [(cx-hw, y) for y, hw in reversed(pts)]
    return right + left

HEAD = [(150,18),(143,20),(138,26),(135,35),(134,46),(136,57),(140,67),(145,74),(150,77),
        (155,74),(160,67),(164,57),(166,46),(165,35),(162,26),(157,20)]
NECK = [(150,68),(144,72),(141,80),(141,92),(143,103),(150,106),(157,103),(159,92),(159,80),(156,72)]
TORSO = prof([(94,15),(98,23),(104,30),(111,35),(119,38),(127,40),(136,42),(146,43),(156,42),
              (166,41),(176,40),(186,38),(196,36),(205,34),(213,32),(221,31),(229,31),(236,32),
              (243,32),(250,31),(256,28),(262,23),(268,17)])
ARM = Limb([(108,100),(101,114),(96,136),(91,160),(87,186),(84,210),(82,228),(79,254),(76,282),(74,302),(73,324),(72,338)],
           [8,15.5,15,13.6,12.4,11.6,11,10,8.4,7.2,7.6,6.4])
LEG = Limb([(134,220),(130,244),(127,268),(125,296),(123,326),(122,354),(123,382),(122,404),(121,432),(120,460),(119,488),(119,504)],
           [10,19,22.5,21.5,20,17.5,14.5,16.5,17,14,10,7.5])
FOOT = [(119,500),(126,502),(131,510),(132,522),(130,532),(125,539),(117,540),(110,536),
        (107,527),(109,513),(113,503)]
HAND = [(72,330),(78,334),(80,344),(79,356),(75,364),(69,365),(64,359),(62,348),(64,337),(68,331)]

def front_muscles():
    m = {}
    m['chest'] = [(150,105),(142,106),(131,110),(122,117),(116,127),(114,139),(116,150),
                  (121,157),(129,161),(138,162),(146,160),(150,157)]
    m['shoulders'] = [(118,104),(109,103),(101,106),(95,113),(92,123),(92,134),(95,145),
                      (100,152),(106,156),(112,151),(116,141),(118,129),(119,114)]
    m['biceps'] = spindle(ARM, 116, 202, 0.97, taper=0.35)
    m['forearms'] = spindle(ARM, 210, 302, 0.97, taper=0.3)
    m['abs'] = [(132,164),(150,161),(168,164),(171,182),(170,204),(167,218),(159,228),(150,230),
                (141,228),(133,218),(130,204),(129,182)]
    m['obliques'] = [(131,170),(124,182),(119,196),(117,210),(118,224),(123,234),(130,236),
                     (135,226),(136,208),(135,188),(133,174)]
    m['quads'] = spindle(LEG, 236, 380, 0.97, taper=0.25)
    m['adductors'] = spindle(LEG, 246, 340, 0.34, shift=13, taper=0.6)
    m['tibialis'] = spindle(LEG, 388, 486, 0.92, taper=0.3)
    return m

def back_muscles():
    m = {}
    m['traps'] = [(150,82),(141,87),(131,94),(122,101),(115,107),(114,116),(120,126),(129,136),
                  (139,145),(147,150),(150,152)]
    m['traps_mid'] = [(150,150),(141,158),(136,176),(138,194),(144,204),(150,207)]
    m['lats'] = [(150,150),(141,155),(130,164),(122,176),(117,192),(116,210),(119,228),
                 (126,242),(136,248),(145,242),(149,232),(150,224)]
    m['lower_back'] = [(150,204),(145,212),(143,230),(144,248),(147,260),(150,264)]
    m['shoulders'] = [(118,103),(109,102),(101,105),(95,112),(92,122),(92,133),(95,144),
                      (100,151),(106,155),(112,150),(116,140),(118,128),(119,113)]
    m['triceps'] = spindle(ARM, 114, 204, 0.97, taper=0.35)
    m['forearms'] = spindle(ARM, 208, 302, 0.97, taper=0.3)
    m['glutes'] = [(150,238),(139,241),(129,248),(123,259),(121,273),(124,288),(131,299),
                   (141,303),(148,298),(150,292)]
    m['hamstrings'] = spindle(LEG, 246, 380, 0.97, taper=0.25)
    m['calves'] = spindle(LEG, 386, 484, 0.96, taper=0.3)
    m['adductors'] = spindle(LEG, 246, 340, 0.34, shift=13, taper=0.6)
    m['tibialis'] = spindle(LEG, 388, 486, 0.92, taper=0.3)
    return m

FRONT_DEFS = {'chest':['chest'],'shoulders':['shoulders'],'biceps':['biceps'],'forearms':['forearms'],
              'abs':['abs'],'obliques':['obliques'],'quads':['quads'],
              'adductors':['adductors'],'tibialis':['tibialis']}
BACK_DEFS = {'traps':['traps','traps_mid'],'lats':['lats'],'lower_back':['lower_back'],
             'rear_delts':['shoulders'],'triceps':['triceps'],'forearms_b':['forearms'],
             'glutes':['glutes'],'hamstrings':['hamstrings'],'calves':['calves']}

FRONT_LABELS = {'chest':'الصدر','shoulders':'الكتف','biceps':'البايسبس','forearms':'الساعد',
                'abs':'البطن','obliques':'الجانب','quads':'الفخد الأمامي','adductors':'الفخد الداخلي',
                'tibialis':'قصبة الرجل'}
BACK_LABELS = {'traps':'الترابيس','lats':'الظهر','lower_back':'أسفل الظهر',
               'rear_delts':'الكتف الخلفي','triceps':'الترايسبس','forearms_b':'الساعد',
               'glutes':'المؤخرة','hamstrings':'الفخد الخلفي','calves':'السمانة'}

STRIA_F = {
 'abs': [[(150,164),(150,228)],[(132,180),(168,180)],[(131,194),(169,194)],[(132,208),(168,208)]],
 'chest': [[(147,112),(131,119),(122,131)],[(147,124),(134,132),(124,144)]],
 'quads': [[(128,248),(122,300),(121,350),(125,374)],[(112,262),(108,310),(110,352)]],
 'biceps': [[(96,140),(90,166),(88,192)]],
 'forearms': [[(86,228),(80,262),(77,290)]],
 'tibialis': [[(126,400),(123,440),(125,472)]],
}
STRIA_B = {
 'lats': [[(146,163),(133,180),(126,200)],[(147,177),(137,196),(130,214)]],
 'glutes': [[(147,250),(136,262),(131,282)]],
 'traps': [[(146,96),(134,108),(128,124)]],
 'hamstrings': [[(128,256),(122,306),(122,352),(126,374)]],
 'calves': [[(128,398),(125,436),(128,472)]],
 'triceps': [[(96,138),(90,164),(88,190)]],
 'forearms_b': [[(86,226),(80,260),(77,288)]],
}

def muscle_groups(defs, shapes, labels, stria):
    out = []
    for mid, keys in defs.items():
        inner = []
        for k in keys:
            d = blob(shapes[k], 0.9)
            inner.append('<path class="mus" d="%s"/>' % d)
            inner.append('<path class="mus" d="%s" transform="translate(300,0) scale(-1,1)"/>' % d)
        for line in stria.get(mid, []):
            d = "M%.1f,%.1f" % line[0] + "".join(" L%.1f,%.1f" % p for p in line[1:])
            inner.append('<path class="stria" d="%s"/>' % d)
            inner.append('<path class="stria" d="%s" transform="translate(300,0) scale(-1,1)"/>' % d)
        out.append('<g class="ms" data-m="%s" role="button" tabindex="0" aria-label="%s">%s</g>'
                   % (mid, labels.get(mid, mid), "".join(inner)))
    return "".join(out)

DETAILS_F = ["M150,108 L124,116", "M150,108 L176,116",
             "M150,108 L150,160",
             "M119,378 q6,-5 12,0", "M169,378 q6,-5 12,0",
             "M86,206 q4,-3 8,0", "M206,206 q4,-3 8,0"]

def body_svg(details=()):
    parts = ['<path class="body" d="%s"/>' % blob(HEAD, 1.0),
             '<path class="body" d="%s"/>' % blob(NECK, 1.0),
             '<path class="body" d="%s"/>' % blob(TORSO, 0.8)]
    for shape in (ARM.outline(), LEG.outline(), FOOT, HAND):
        d = blob(shape, 0.8)
        parts.append('<path class="body" d="%s"/>' % d)
        parts.append('<path class="body" d="%s" transform="translate(300,0) scale(-1,1)"/>' % d)
    for d in details:
        parts.append('<path class="detail" d="%s"/>' % d)
    return "".join(parts)

def defs(sfx):
    return ('<defs><linearGradient id="mg%s" x1="0" y1="0" x2="0.35" y2="1">'
            '<stop offset="0" stop-color="#3d4d5d"/><stop offset="1" stop-color="#293745"/>'
            '</linearGradient>'
            '<linearGradient id="ag%s" x1="0" y1="0" x2="0.4" y2="1">'
            '<stop offset="0" stop-color="#dcff7a"/><stop offset="1" stop-color="#a9e02c"/>'
            '</linearGradient></defs>') % (sfx, sfx)

def svg(kind, defs_, labels, stria, shapes, details=()):
    sfx = 'F' if kind == 'front' else 'B'
    return ('<svg class="fig fig--%s" viewBox="0 0 300 556" xmlns="http://www.w3.org/2000/svg">' % kind + defs(sfx) +
            '<g class="bodywrap">%s</g>%s</svg>') % (body_svg(details), muscle_groups(defs_, shapes, labels, stria))

FRONT = svg('front', FRONT_DEFS, FRONT_LABELS, STRIA_F, front_muscles(), DETAILS_F)
BACK  = svg('back', BACK_DEFS, BACK_LABELS, STRIA_B, back_muscles(), DETAILS_F[:2])

open('/tmp/gym/gym-muscles/figure.js','w').write(
    "/* رسمة تشريح مولّدة من build_figure.py — متعدّلش الملف ده بإيدك */\n"
    "export const FRONT = `" + FRONT + "`;\n\nexport const BACK = `" + BACK + "`;\n")
print("ok")
