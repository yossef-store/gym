# -*- coding: utf-8 -*-
"""يولّد figure.js — رسمة تشريح SVG مفصّلة (أمامي/خلفي).

كل عضلة = <g class="ms" data-m="..."> فيه شكل العضلة + خطوط الألياف (striations).
الجسم متحسوب من بروفايلات بنسب تشريحية حقيقية (طول 780px، 7.8 رأس).
مفيش أي صورة أو مسار متاخد من موقع تاني — كله متولّد هنا.
كانفاس 400×800، مركز الجسم x=200.
"""
W, H, CX = 400, 800, 200.0


# ---------------- helpers ----------------
def cr(pts, t=1.0, closed=True):
    n = len(pts)
    out = []
    for i in range(n if closed else n - 1):
        if closed:
            p0, p1, p2, p3 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        else:
            p0, p1, p2, p3 = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(n - 1, i + 2)]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6.0 * t, p1[1] + (p2[1] - p0[1]) / 6.0 * t)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6.0 * t, p2[1] - (p3[1] - p1[1]) / 6.0 * t)
        out.append((c1, c2, p2))
    d = "M%.1f,%.1f" % pts[0]
    for c1, c2, p in out:
        d += " C%.1f,%.1f %.1f,%.1f %.1f,%.1f" % (c1[0], c1[1], c2[0], c2[1], p[0], p[1])
    return d + (" Z" if closed else "")


def mir():
    return ' transform="translate(%d,0) scale(-1,1)"' % W


def interp(ctrl, u):
    if u <= ctrl[0][0]:
        return ctrl[0][1]
    if u >= ctrl[-1][0]:
        return ctrl[-1][1]
    for i in range(len(ctrl) - 1):
        u0, v0 = ctrl[i]
        u1, v1 = ctrl[i + 1]
        if u0 <= u <= u1:
            k = (u - u0) / max(1e-6, u1 - u0)
            return v0 + (v1 - v0) * k
    return ctrl[-1][1]


class Profile:
    def __init__(self, pts):
        self.p = pts

    def hw(self, y):
        p = self.p
        if y <= p[0][0]:
            return p[0][1]
        if y >= p[-1][0]:
            return p[-1][1]
        for i in range(len(p) - 1):
            y0, w0 = p[i]
            y1, w1 = p[i + 1]
            if y0 <= y <= y1:
                k = (y - y0) / max(1e-6, (y1 - y0))
                return w0 + (w1 - w0) * k
        return p[-1][1]


class Limb(Profile):
    def __init__(self, pts, radii):
        self.pts = pts
        self.radii = radii

    def at(self, y):
        P, R = self.pts, self.radii
        if y <= P[0][1]:
            return P[0][0], R[0]
        if y >= P[-1][1]:
            return P[-1][0], R[-1]
        for i in range(len(P) - 1):
            y0, y1 = P[i][1], P[i + 1][1]
            if y0 <= y <= y1:
                k = (y - y0) / max(1e-6, (y1 - y0))
                return P[i][0] + (P[i + 1][0] - P[i][0]) * k, R[i] + (R[i + 1] - R[i]) * k
        return P[-1][0], R[-1]

    def outline(self, n=26):
        left, right = [], []
        y0, y1 = self.pts[0][1], self.pts[-1][1]
        for i in range(n + 1):
            y = y0 + (y1 - y0) * i / n
            cx, r = self.at(y)
            left.append((cx - r, y))
            right.append((cx + r, y))
        return left + list(reversed(right))


# ---------------- الهيكل (طول 780 من y=16 لـ 796) ----------------
HEAD = [(200, 16), (187, 19), (178, 25), (172, 34), (169, 46), (168, 58), (170, 70),
        (173, 81), (176, 90), (181, 98), (187, 105), (194, 110), (200, 111)]
NECK = [(200, 102), (186, 105), (180, 116), (178, 130), (180, 144), (200, 150)]

TORSO = Profile([(148, 26), (154, 34), (160, 44), (166, 58), (172, 70), (178, 80),
                 (184, 87), (190, 90), (198, 88), (206, 81), (214, 74), (224, 69),
                 (236, 66), (248, 64), (262, 62), (276, 60), (290, 58), (304, 57),
                 (318, 56), (332, 57), (346, 59), (360, 63), (374, 66), (388, 68),
                 (402, 67), (416, 62), (428, 55), (434, 50)])

ARM = Limb([(128, 190), (126, 230), (123, 275), (121, 320), (119, 365), (118, 410),
            (117, 445), (115, 480), (114, 515), (113, 545), (112, 562)],
           [21, 20.5, 20, 19, 18, 17, 15.5, 14.5, 13, 10.5, 8.5])
HAND = [(112, 560), (105, 566), (102, 578), (101, 592), (102, 602), (105, 609),
        (104, 620), (105, 631), (110, 637), (116, 635), (119, 627), (120, 614),
        (121, 599), (121, 583), (118, 565)]
LEG = Limb([(176, 430), (175, 470), (173, 510), (172, 545), (172, 578), (171, 610),
            (170, 650), (170, 690), (169, 725), (169, 749)],
           [30, 30, 29, 25, 21, 23, 24, 23, 14, 10])
FOOT = [(169, 752), (162, 758), (157, 774), (155, 786), (158, 794), (165, 798),
        (177, 798), (184, 792), (185, 780), (182, 762), (176, 754)]


SHADE = ('<g class="shade" aria-hidden="true">'
         '<ellipse cx="200" cy="200" rx="86" ry="78" fill="url(#hl)"/>'
         '<ellipse cx="200" cy="330" rx="58" ry="86" fill="url(#hl)"/>'
         '<ellipse cx="200" cy="500" rx="64" ry="96" fill="url(#hl)"/>'
         '</g>')


def body_parts():
    out = []
    for pts in (HEAD, NECK):
        d = cr(pts, 0.95, closed=False) + " Z"
        out.append('<path class="body" d="%s"/>' % d)
        out.append('<path class="body" d="%s"%s/>' % (d, mir()))
    tp = [(200, 146)] + [(200 - TORSO.hw(y), y) for y in range(148, 435, 4)] + [(200, 436)]
    d = cr(tp, 0.9, closed=False) + " Z"
    out.append('<path class="body" d="%s"/>' % d)
    for shape in (ARM.outline(), LEG.outline(), FOOT, HAND):
        d = cr(shape, 0.9)
        out.append('<path class="body" d="%s"/>' % d)
        out.append('<path class="body" d="%s"%s/>' % (d, mir()))
    return "".join(out)


# ---------------- أدوات العضلات ----------------
def tband(y0, y1, outer, inner, n=16):
    a, b = [], []
    for i in range(n + 1):
        u = i / n
        y = y0 + (y1 - y0) * u
        a.append((200 - interp(outer, u) * TORSO.hw(y), y))
    for i in range(n, -1, -1):
        u = i / n
        y = y0 + (y1 - y0) * u
        b.append((200 - interp(inner, u) * TORSO.hw(y), y))
    return a + b


def tline(y0, y1, frac, n=10):
    out = []
    for i in range(n + 1):
        u = i / n
        y = y0 + (y1 - y0) * u
        out.append((200 - interp(frac, u) * TORSO.hw(y), y))
    return out


def band(limb, y0, y1, outer, inner, n=16):
    a, b = [], []
    for i in range(n + 1):
        u = i / n
        y = y0 + (y1 - y0) * u
        cx, r = limb.at(y)
        a.append((cx - interp(outer, u) * r, y))
    for i in range(n, -1, -1):
        u = i / n
        y = y0 + (y1 - y0) * u
        cx, r = limb.at(y)
        b.append((cx + interp(inner, u) * r, y))
    return a + b


def bline(limb, y0, y1, frac, n=8):
    out = []
    for i in range(n + 1):
        u = i / n
        y = y0 + (y1 - y0) * u
        cx, r = limb.at(y)
        out.append((cx + interp(frac, u) * r, y))
    return out


def ms(pid, label, polys, striae=(), t=0.9):
    inner = []
    for p in polys:
        d = cr(p, t)
        inner.append('<path class="mus" d="%s"/>' % d)
        inner.append('<path class="mus" d="%s"%s/>' % (d, mir()))
    for s in striae:
        d = cr(s, 0.85, closed=False)
        inner.append('<path class="stria" d="%s"/>' % d)
        inner.append('<path class="stria" d="%s"%s/>' % (d, mir()))
    return ('<g class="ms" data-m="%s" role="button" tabindex="0" aria-label="%s">%s</g>'
            % (pid, label, "".join(inner)))


def det(paths):
    out = []
    for p in paths:
        d = cr(p, 0.85, closed=False)
        out.append('<path class="detail" d="%s"/>' % d)
        out.append('<path class="detail" d="%s"%s/>' % (d, mir()))
    return "".join(out)


def P(y, frac):
    """نقطة على التورس عند y وكسر من نص العرض."""
    return (200 - frac * TORSO.hw(y), y)


def A(y, frac):
    """نقطة على الذراع عند y وكسر من نصف القطر."""
    cx, r = ARM.at(y)
    return (cx + frac * r, y)


def L(y, frac):
    cx, r = LEG.at(y)
    return (cx + frac * r, y)


# ======================= من قدام =======================
F_PEC = [(197, 176), (188, 173), (177, 175), (165, 180), (155, 188), (148, 198),
         (144, 210), (145, 222), (151, 233), (161, 241), (173, 245), (185, 243),
         (193, 236), (197, 225), (198, 198)]
F_PEC_STRIA = [
    [(195, 180), (176, 184), (158, 192), (148, 203)],
    [(195, 192), (176, 197), (158, 206), (146, 218)],
    [(195, 205), (177, 211), (160, 221), (149, 232)],
    [(194, 218), (178, 225), (163, 234), (155, 240)],
]

F_DELT = [P(150, 0.22), P(158, 0.46), P(166, 0.66), P(174, 0.82), P(183, 0.94),
          P(193, 0.99), P(203, 0.97), A(214, -0.94), A(232, -0.9), A(248, -0.76),
          A(258, -0.52), A(246, 0.02), A(230, 0.16), A(214, 0.28), P(202, 0.7),
          P(190, 0.56), P(176, 0.4), P(162, 0.3)]
F_DELT_STRIA = [
    [P(176, 0.6), P(188, 0.78), A(206, -0.6), A(226, -0.7), A(250, -0.6)],
    [P(180, 0.68), P(194, 0.86), A(212, -0.35), A(234, -0.45), A(256, -0.35)],
]

F_BIC = band(ARM, 250, 382,
             [(0, 0.8), (0.18, 0.97), (0.55, 0.97), (0.85, 0.86), (1, 0.6)],
             [(0, 0.66), (0.3, 0.93), (0.65, 0.93), (1, 0.55)])
F_BIC_STRIA = [
    bline(ARM, 262, 374, [(0, -0.6), (0.5, -0.55), (1, -0.4)]),
    bline(ARM, 260, 376, [(0, -0.2), (0.5, -0.15), (1, -0.05)]),
    bline(ARM, 262, 372, [(0, 0.25), (0.5, 0.3), (1, 0.2)]),
]

F_FORE = band(ARM, 392, 542,
              [(0, 0.74), (0.18, 0.95), (0.55, 0.96), (0.85, 0.88), (1, 0.55)],
              [(0, 0.64), (0.25, 0.92), (0.6, 0.92), (1, 0.5)])
F_FORE_STRIA = [
    bline(ARM, 402, 536, [(0, -0.55), (0.5, -0.5), (1, -0.35)]),
    bline(ARM, 404, 534, [(0, -0.15), (0.5, -0.1), (1, -0.05)]),
    bline(ARM, 406, 532, [(0, 0.3), (0.5, 0.32), (1, 0.2)]),
]

F_ABS = tband(252, 424,
              [(0, 0.44), (0.25, 0.52), (0.7, 0.53), (1, 0.42)],
              [(0, 0.03), (0.6, 0.03), (1, 0.05)])
F_ABS_STRIA = [
    tline(286, 286, [(0, 0.44)]),
    tline(316, 316, [(0, 0.46)]),
    tline(346, 346, [(0, 0.45)]),
    tline(376, 376, [(0, 0.42)]),
]

F_OBL = tband(266, 412,
              [(0, 0.74), (0.3, 0.9), (0.7, 0.92), (1, 0.76)],
              [(0, 0.52), (0.3, 0.54), (0.7, 0.55), (1, 0.44)])
F_OBL_STRIA = [
    tline(282, 392, [(0, 0.52), (0.5, 0.66), (1, 0.54)]),
    tline(288, 386, [(0, 0.58), (0.5, 0.74), (1, 0.6)]),
]

F_QUAD = band(LEG, 418, 576,
              [(0, 0.84), (0.15, 0.97), (0.5, 0.97), (0.8, 0.9), (1, 0.62)],
              [(0, 0.78), (0.2, 0.94), (0.6, 0.94), (1, 0.58)])
F_QUAD_STRIA = [
    bline(LEG, 446, 570, [(0, -0.45), (0.5, -0.4), (1, -0.25)]),
    bline(LEG, 448, 568, [(0, 0.05), (0.5, 0.08), (1, 0.02)]),
    bline(LEG, 450, 566, [(0, 0.45), (0.5, 0.5), (1, 0.32)]),
    bline(LEG, 502, 568, [(0, 0.64), (1, 0.44)]),
]

F_ADDU = band(LEG, 440, 552,
              [(0, 0.1), (0.3, 0.34), (0.7, 0.44), (1, 0.2)],
              [(0, 0.9), (0.3, 0.95), (0.7, 0.94), (1, 0.72)])
F_ADDU_STRIA = [bline(LEG, 452, 544, [(0, 0.5), (0.5, 0.68), (1, 0.45)])]

F_TIB = band(LEG, 602, 736,
             [(0, 0.58), (0.2, 0.8), (0.6, 0.8), (1, 0.48)],
             [(0, 0.92), (0.25, 0.96), (0.7, 0.94), (1, 0.72)])
F_TIB_STRIA = [bline(LEG, 610, 730, [(0, 0.64), (0.5, 0.72), (1, 0.52)])]

FRONT_DETAIL = [
    [(167, 62), (163, 66), (164, 72), (168, 73)],
    [(200, 168), (200, 252)],                                    # عظمة القص
    [P(174, 0.5), P(160, 0.26), (200, 162)],                     # الترقوة
    [P(256, 0.72), P(268, 0.62)],                                # سيراتوس
    [P(266, 0.68), P(278, 0.58)],
    [P(276, 0.64), P(288, 0.54)],
    [(200, 256), (200, 404)],                                    # خط البطن الأوسط
    [P(392, 0.52), P(404, 0.36)],                                # عظمة الحوض
    [(164, 574), (172, 582), (180, 574)],                        # الركبة
    [(200, 428), (200, 448)],
    [(106, 604), (110, 620), (110, 634)],
    [(112, 602), (116, 618), (116, 633)],
    [(118, 600), (121, 614), (120, 628)],
    [(103, 578), (99, 590), (101, 600)],
]


def front():
    return "".join([
        ms('chest', 'الصدر', [F_PEC], F_PEC_STRIA),
        ms('shoulders', 'الكتف', [F_DELT], F_DELT_STRIA),
        ms('biceps', 'البايسبس', [F_BIC], F_BIC_STRIA),
        ms('forearms', 'الساعد', [F_FORE], F_FORE_STRIA),
        ms('abs', 'البطن', [F_ABS], F_ABS_STRIA),
        ms('obliques', 'الجانب', [F_OBL], F_OBL_STRIA),
        ms('quads', 'الفخد الأمامي', [F_QUAD], F_QUAD_STRIA),
        ms('adductors', 'الفخد الداخلي', [F_ADDU], F_ADDU_STRIA),
        ms('tibialis', 'قصبة الرجل', [F_TIB], F_TIB_STRIA),
    ])


# ======================= من ورا =======================
B_TRAPS = [P(150, 0.15), P(158, 0.4), P(166, 0.62), P(174, 0.8), P(182, 0.92),
           P(192, 0.98), P(202, 0.96), P(214, 0.86), P(228, 0.74), P(244, 0.62),
           P(260, 0.5), P(276, 0.36), P(290, 0.2), P(300, 0.06)]
B_TRAPS_STRIA = [
    [P(156, 0.24), P(172, 0.5), P(190, 0.7), P(212, 0.6), P(238, 0.44)],
    [P(164, 0.36), P(180, 0.6), P(198, 0.78), P(220, 0.68), P(246, 0.5)],
    [P(174, 0.48), P(190, 0.7), P(206, 0.84)],
]

B_LATS = tband(232, 408,
               [(0, 0.74), (0.2, 0.9), (0.5, 0.94), (0.8, 0.88), (1, 0.7)],
               [(0, 0.26), (0.3, 0.18), (0.7, 0.14), (1, 0.1)])
B_LATS_STRIA = [
    tline(248, 396, [(0, 0.44), (0.5, 0.34), (1, 0.2)]),
    tline(258, 400, [(0, 0.64), (0.5, 0.54), (1, 0.32)]),
    tline(270, 402, [(0, 0.8), (0.5, 0.72), (1, 0.5)]),
]

B_LOW = tband(318, 424,
              [(0, 0.34), (0.4, 0.3), (1, 0.24)],
              [(0, 0.04), (0.5, 0.04), (1, 0.05)])
B_LOW_STRIA = [tline(326, 418, [(0, 0.16), (0.5, 0.15), (1, 0.13)])]

B_REARD = F_DELT
B_REARD_STRIA = F_DELT_STRIA

B_TRI = band(ARM, 248, 382,
             [(0, 0.82), (0.18, 0.97), (0.55, 0.97), (0.85, 0.88), (1, 0.62)],
             [(0, 0.7), (0.3, 0.93), (0.65, 0.93), (1, 0.6)])
B_TRI_STRIA = [
    bline(ARM, 260, 374, [(0, -0.6), (0.5, -0.55), (1, -0.4)]),
    bline(ARM, 262, 372, [(0, -0.15), (0.5, -0.1), (1, -0.05)]),
]

B_FORE = F_FORE
B_FORE_STRIA = F_FORE_STRIA

B_GLUTE = [(200, 388), (186, 391), (172, 397), (161, 407), (152, 420), (147, 435),
           (147, 451), (152, 466), (160, 476), (170, 481), (182, 478), (192, 469),
           (197, 456), (199, 442)]
B_GLUTE_STRIA = [
    [(196, 400), (182, 414), (170, 432), (165, 452), (168, 470)],
    [(194, 420), (184, 436), (176, 452), (176, 470)],
]

B_HAM = band(LEG, 500, 576,
             [(0, 0.84), (0.2, 0.97), (0.6, 0.97), (1, 0.72)],
             [(0, 0.8), (0.25, 0.94), (0.65, 0.94), (1, 0.64)])
B_HAM_STRIA = [
    bline(LEG, 508, 572, [(0, -0.45), (0.5, -0.4), (1, -0.25)]),
    bline(LEG, 510, 570, [(0, 0.05), (0.5, 0.08), (1, 0.02)]),
    bline(LEG, 512, 568, [(0, 0.45), (0.5, 0.48), (1, 0.35)]),
]

B_CALF = band(LEG, 604, 738,
              [(0, 0.72), (0.18, 0.97), (0.5, 0.97), (0.8, 0.9), (1, 0.52)],
              [(0, 0.66), (0.2, 0.94), (0.6, 0.94), (1, 0.48)])
B_CALF_STRIA = [
    bline(LEG, 612, 730, [(0, -0.5), (0.4, -0.45), (1, -0.3)]),
    bline(LEG, 614, 728, [(0, 0.05), (0.45, 0.08), (1, 0.0)]),
    bline(LEG, 616, 726, [(0, 0.5), (0.4, 0.52), (1, 0.35)]),
]

BACK_DETAIL = [
    [(200, 140), (200, 430)],
    [P(176, 0.42), P(196, 0.64), P(220, 0.52)],
    [P(392, 0.6), P(406, 0.42)],
    [(164, 574), (172, 582), (180, 574)],
    [(162, 722), (169, 738), (176, 752)],
    [(200, 428), (200, 448)],
    [(106, 604), (110, 620), (110, 634)],
    [(112, 602), (116, 618), (116, 633)],
    [(118, 600), (121, 614), (120, 628)],
    [(103, 578), (99, 590), (101, 600)],
]


def back():
    return "".join([
        ms('traps', 'الترابيس', [B_TRAPS], B_TRAPS_STRIA),
        ms('lats', 'الظهر', [B_LATS], B_LATS_STRIA),
        ms('lower_back', 'أسفل الظهر', [B_LOW], B_LOW_STRIA),
        ms('rear_delts', 'الكتف الخلفي', [B_REARD], B_REARD_STRIA),
        ms('triceps', 'الترايسبس', [B_TRI], B_TRI_STRIA),
        ms('forearms_b', 'الساعد', [B_FORE], B_FORE_STRIA),
        ms('glutes', 'المؤخرة', [B_GLUTE], B_GLUTE_STRIA),
        ms('hamstrings', 'الفخد الخلفي', [B_HAM], B_HAM_STRIA),
        ms('calves', 'السمانة', [B_CALF], B_CALF_STRIA),
    ])


DEFS = ('<defs>'
        '<linearGradient id="bodyG" x1="0" y1="0" x2=".45" y2="1">'
        '<stop offset="0" stop-color="#3a4d60"/><stop offset=".5" stop-color="#2c3d4d"/>'
        '<stop offset="1" stop-color="#22303d"/></linearGradient>'
        '<linearGradient id="mgF" x1=".1" y1="0" x2=".75" y2="1">'
        '<stop offset="0" stop-color="#8ba4bd"/><stop offset=".45" stop-color="#6a839d"/>'
        '<stop offset="1" stop-color="#4c657e"/></linearGradient>'
        '<linearGradient id="mgB" x1=".1" y1="0" x2=".75" y2="1">'
        '<stop offset="0" stop-color="#8ba4bd"/><stop offset=".45" stop-color="#6a839d"/>'
        '<stop offset="1" stop-color="#4c657e"/></linearGradient>'
        '<linearGradient id="agF" x1="0" y1="0" x2=".45" y2="1">'
        '<stop offset="0" stop-color="#eaffa8"/><stop offset=".45" stop-color="#c8f751"/>'
        '<stop offset="1" stop-color="#9ad424"/></linearGradient>'
        '<linearGradient id="agB" x1="0" y1="0" x2=".45" y2="1">'
        '<stop offset="0" stop-color="#eaffa8"/><stop offset=".45" stop-color="#c8f751"/>'
        '<stop offset="1" stop-color="#9ad424"/></linearGradient>'
        '<radialGradient id="hl"><stop offset="0" stop-color="#cfe4ff" stop-opacity=".1"/>'
        '<stop offset=".6" stop-color="#cfe4ff" stop-opacity=".03"/>'
        '<stop offset="1" stop-color="#cfe4ff" stop-opacity="0"/></radialGradient>'
        '<filter id="msoft" x="-20%" y="-20%" width="140%" height="140%">'
        '<feDropShadow dx="0" dy="1.4" stdDeviation="1.7" flood-color="#04080d" flood-opacity=".55"/>'
        '</filter>'
        '</defs>')


def svg(kind, muscles, details):
    head = ('<svg class="fig fig--%s" viewBox="0 0 %d %d" xmlns="http://www.w3.org/2000/svg">'
            % (kind, W, H))
    return (head + DEFS + '<g class="bodywrap">' + body_parts() + '</g>' + SHADE
            + '<g class="bodywrap">' + det(details) + '</g>' + muscles + '</svg>')


FRONT = svg('front', front(), FRONT_DETAIL)
BACK = svg('back', back(), BACK_DETAIL)

with open('/tmp/gym/gym-muscles/figure.js', 'w') as f:
    f.write("/* رسمة تشريح مولّدة من build_figure.py — متعدّلش الملف ده بإيدك */\n"
            "export const FRONT = `" + FRONT + "`;\n\n"
            "export const BACK = `" + BACK + "`;\n")
print("ok", len(FRONT), len(BACK))
