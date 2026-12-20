import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

/* ---------- مجسم المانيكان ----------
   الجسم أسطح ملساء (loft) من مقاطع عرضية تشريحية، والعضلات ألواح
   نافرة على سطح الجسم نفسه — مش كور ملزوقة.
   الهيكل زي ما هو: root → hips → spine → chest → neck/head. */

export const REST = {
  rootY: 0, rootZ: 0, rootX: 0, rootRX: 0, rootRY: 0,
  hips: [0, 0, 0],
  spine: [0, 0, 0],
  chest: [0, 0, 0],
  neck: [0, 0, 0],
  shL: [0, 0, 0.13], shR: [0, 0, -0.13],
  elL: [0, 0, 0], elR: [0, 0, 0],
  hipL: [0, 0, 0.02], hipR: [0, 0, -0.02],
  knL: [0, 0, 0], knR: [0, 0, 0],
  ankL: [0, 0, 0], ankR: [0, 0, 0]
};

const TAU = Math.PI * 2;
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ================= أسطح الجسم ================= */
function crv(K, key, i, t) {
  const n = K.length;
  const g = (j) => K[clamp(j, 0, n - 1)][key];
  const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2);
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function ringAt(K, y) {
  y = clamp(y, K[0].y, K[K.length - 1].y);
  let i = 0;
  while (i < K.length - 2 && y > K[i + 1].y) i++;
  const a = K[i], b = K[i + 1];
  const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
  return {
    y,
    rx: crv(K, 'rx', i, t),
    rzF: crv(K, 'rzF', i, t),
    rzB: crv(K, 'rzB', i, t),
    cx: crv(K, 'cx', i, t),
    cz: crv(K, 'cz', i, t),
    pow: crv(K, 'pow', i, t)
  };
}

function makePart(keys) {
  const K = keys
    .map((k) => ({
      y: k.y,
      rx: k.rx,
      rzF: k.rzF !== undefined ? k.rzF : k.rz,
      rzB: k.rzB !== undefined ? k.rzB : k.rz,
      cx: k.cx || 0,
      cz: k.cz || 0,
      pow: k.pow || 2
    }))
    .sort((a, b) => a.y - b.y);
  const part = { K, yMin: K[0].y, yMax: K[K.length - 1].y };
  part.ring = (y) => ringAt(K, y);
  part.at = (y, ang, out) => {
    const r = part.ring(y);
    const c = Math.cos(ang), s = Math.sin(ang);
    const e = 2 / r.pow;
    const x = Math.sign(c) * Math.pow(Math.abs(c), e) * r.rx;
    const z = Math.sign(s) * Math.pow(Math.abs(s), e) * (s >= 0 ? r.rzF : r.rzB);
    return (out || new THREE.Vector3()).set(r.cx + x, y, r.cz + z);
  };
  const _p = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
  part.normal = (y, ang, out) => {
    part.at(y, ang, _p);
    part.at(y, ang + 0.06, _a);
    part.at(clamp(y + 0.006, part.yMin, part.yMax), ang, _b);
    const t1 = _a.sub(_p);
    const t2 = _b.sub(_p);
    const n = (out || new THREE.Vector3()).crossVectors(t2, t1).normalize();
    const r = part.ring(y);
    if (n.x * (_p.x - r.cx) + n.z * (_p.z - r.cz) < 0) n.negate();
    return n;
  };
  return part;
}

function profileRings(part, sub, capTop, capBot) {
  const out = [];
  if (capBot > 0) {
    const r0 = part.ring(part.yMin);
    for (let k = 3; k >= 1; k--) {
      const a = (k / 4) * Math.PI * 0.5;
      out.push({
        y: part.yMin - Math.sin(a) * capBot,
        rx: r0.rx * Math.cos(a), rzF: r0.rzF * Math.cos(a), rzB: r0.rzB * Math.cos(a),
        cx: r0.cx, cz: r0.cz, pow: r0.pow
      });
    }
  }
  for (let i = 0; i < part.K.length - 1; i++) {
    for (let j = 0; j < sub; j++) {
      out.push(ringAt(part.K, lerp(part.K[i].y, part.K[i + 1].y, j / sub)));
    }
  }
  out.push(ringAt(part.K, part.yMax));
  if (capTop > 0) {
    const r1 = part.ring(part.yMax);
    for (let k = 1; k <= 3; k++) {
      const a = (k / 4) * Math.PI * 0.5;
      out.push({
        y: part.yMax + Math.sin(a) * capTop,
        rx: r1.rx * Math.cos(a), rzF: r1.rzF * Math.cos(a), rzB: r1.rzB * Math.cos(a),
        cx: r1.cx, cz: r1.cz, pow: r1.pow
      });
    }
  }
  return out;
}

function loftMesh(part, opts) {
  const o = opts || {};
  const seg = o.seg || 26;
  const rings = profileRings(part, o.sub || 5, o.capTop || 0, o.capBot || 0);
  const pos = [], idx = [];
  rings.forEach((r) => {
    for (let j = 0; j < seg; j++) {
      const ang = (j / seg) * TAU;
      const c = Math.cos(ang), s = Math.sin(ang);
      const e = 2 / r.pow;
      const x = Math.sign(c) * Math.pow(Math.abs(c), e) * r.rx;
      const z = Math.sign(s) * Math.pow(Math.abs(s), e) * (s >= 0 ? r.rzF : r.rzB);
      pos.push(r.cx + x, r.y, r.cz + z);
    }
  });
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg;
      const a = i * seg + j, b = i * seg + j2;
      const c = (i + 1) * seg + j2, d = (i + 1) * seg + j;
      idx.push(a, c, b, a, d, c);
    }
  }
  if (o.flat) {
    const r0 = rings[0], r1 = rings[rings.length - 1];
    const cb = pos.length / 3;
    pos.push(r0.cx, r0.y, r0.cz);
    const ct = pos.length / 3;
    pos.push(r1.cx, r1.y, r1.cz);
    const base = (rings.length - 1) * seg;
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg;
      idx.push(cb, j, j2);
      idx.push(ct, base + j2, base + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* لوح عضلة نافرة على سطح الجسم — شكل بيضاوي بيتلاشى عند الحواف */
function bellyMesh(part, o) {
  const rings = o.rings || 5, seg = o.seg || 24;
  const eps = o.eps !== undefined ? o.eps : 0.0005;
  const bulge = o.bulge !== undefined ? o.bulge : 0.014;
  const angFor = (x, yy) => {
    const r = part.ring(yy);
    const ca = clamp(x / Math.max(1e-4, r.rx), -0.995, 0.995);
    let ang = Math.acos(ca);
    if (o.side === 'back') ang = TAU - ang;
    return ang;
  };
  const _v = new THREE.Vector3(), _n = new THREE.Vector3();
  // نقطة على سطح العضلة (rr من 0 لـ1، th زاوية)
  const sq = o.p || 2;
  const surf = (rr, th) => {
    const ct = Math.cos(th), st = Math.sin(th);
    const se = Math.pow(Math.pow(Math.abs(ct), sq) + Math.pow(Math.abs(st), sq), 1 / sq);
    const sh = (o.shape ? o.shape(th) : 1) / Math.max(1e-3, se);
    const y = o.yc + o.ry * rr * st * sh + (o.tilt ? o.tilt * rr * ct : 0);
    let ang;
    if (o.ang0 !== undefined) ang = o.ang0 + o.aw * rr * ct * sh;
    else ang = angFor(o.xc + o.rx * rr * ct * sh, y * 0.35 + o.yc * 0.65);
    const wRound = Math.pow(Math.max(0, 1 - rr * rr), 0.8);
    const f = o.flat || 0;
    const wPlate = smooth(clamp((1 - rr) / 0.34, 0, 1));
    const w = wRound * (1 - f) + wPlate * f;
    part.at(y, ang, _v);
    part.normal(y, ang, _n);
    const off = eps + bulge * w;
    return { p: _v.clone().addScaledVector(_n, off), n: _n.clone() };
  };
  const pos = [], nrm = [], idx = [];
  const push = (rr, th) => {
    const c = surf(rr, th);
    const e1 = surf(Math.min(1, rr + 0.02), th).p.clone().sub(c.p);
    const e2 = surf(rr, th + 0.03).p.clone().sub(c.p);
    let n = e1.cross(e2);
    if (n.lengthSq() < 1e-14) n = c.n.clone();
    n.normalize();
    if (n.dot(c.n) < 0) n.negate();
    pos.push(c.p.x, c.p.y, c.p.z);
    nrm.push(n.x, n.y, n.z);
  };
  push(0, 0);
  for (let i = 1; i <= rings; i++) {
    for (let j = 0; j < seg; j++) push(i / rings, (j / seg) * TAU);
  }
  for (let j = 0; j < seg; j++) idx.push(0, 1 + ((j + 1) % seg), 1 + j);
  for (let i = 1; i < rings; i++) {
    const a0 = 1 + (i - 1) * seg, b0 = 1 + i * seg;
    for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg;
      idx.push(a0 + j, b0 + j2, a0 + j2);
      idx.push(a0 + j, b0 + j, b0 + j2);
    }
  }
  // اتجاه المثلثات
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  const N = (i) => [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]];
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k], b = idx[k + 1], c = idx[k + 2];
    const A = P(a), B = P(b), C = P(c);
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const w2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const f = [u[1] * w2[2] - u[2] * w2[1], u[2] * w2[0] - u[0] * w2[2], u[0] * w2[1] - u[1] * w2[0]];
    const na = N(a), nb = N(b), nc = N(c);
    if (f[0] * (na[0] + nb[0] + nc[0]) + f[1] * (na[1] + nb[1] + nc[1]) + f[2] * (na[2] + nb[2] + nc[2]) < 0) {
      idx[k] = b; idx[k + 1] = a;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/* ================= مواد وألوان ================= */
const C_BODY = 0x8894a3;
const C_MUSCLE = 0x9099a3;
const C_MUSCLE_ON = 0xff3a30;

export function buildFigure() {
  const group = new THREE.Group();
  const rig = { root: group };
  const muscles = {};
  const mats = {};

  const bodyMat = new THREE.MeshStandardMaterial({ color: C_BODY, roughness: 0.66, metalness: 0.04, envMapIntensity: 0.45 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d99a7, roughness: 0.6, metalness: 0.04, envMapIntensity: 0.45 });
  const muscleMat = (id) => {
    if (!mats[id]) mats[id] = new THREE.MeshStandardMaterial({
      color: C_MUSCLE, roughness: 0.55, metalness: 0.02,
      emissive: 0x000000, emissiveIntensity: 1, side: THREE.FrontSide, envMapIntensity: 0.45
    });
    return mats[id];
  };

  const body = (parent, part, opts, fallback) => {
    const m = new THREE.Mesh(loftMesh(part, opts), bodyMat);
    if (fallback) m.userData.fallback = fallback;
    parent.add(m);
    return m;
  };
  const muscle = (id, parent, geo) => {
    const m = new THREE.Mesh(geo, muscleMat(id));
    m.userData.muscle = id;
    parent.add(m);
    (muscles[id] = muscles[id] || []).push(m);
    return m;
  };
  const decor = (parent, geo, fallback) => {
    const m = new THREE.Mesh(geo, skinMat);
    if (fallback) m.userData.fallback = fallback;
    parent.add(m);
    return m;
  };

  /* ---------- حوض ---------- */
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  group.add(hips);
  rig.hips = hips;
  const pelvis = makePart([
    { y: -0.145, rx: 0.092, rzF: 0.068, rzB: 0.082, pow: 2.2 },
    { y: -0.09, rx: 0.122, rzF: 0.078, rzB: 0.098, pow: 2.3 },
    { y: -0.03, rx: 0.136, rzF: 0.083, rzB: 0.094, pow: 2.4 },
    { y: 0.03, rx: 0.128, rzF: 0.08, rzB: 0.086, pow: 2.3 },
    { y: 0.08, rx: 0.112, rzF: 0.074, rzB: 0.078, pow: 2.2 },
    { y: 0.108, rx: 0.094, rzF: 0.066, rzB: 0.070, pow: 2.2 }
  ]);
  body(hips, pelvis, { seg: 28, sub: 6, capBot: 0.05 }, 'abs');
  decor(hips, bellyMesh(pelvis, { yc: -0.055, xc: 0.06, rx: 0.06, ry: 0.048, side: 'back', bulge: 0.016, rings: 5, seg: 20, flat: 0.6 }), 'hams');
  decor(hips, bellyMesh(pelvis, { yc: -0.055, xc: -0.06, rx: 0.06, ry: 0.048, side: 'back', bulge: 0.016, rings: 5, seg: 20, flat: 0.6 }), 'hams');

  /* ---------- بطن ---------- */
  const spine = new THREE.Group();
  spine.position.y = 0.085;
  hips.add(spine);
  rig.spine = spine;
  const abd = makePart([
    { y: -0.075, rx: 0.112, rzF: 0.072, rzB: 0.078, pow: 2.2 },
    { y: -0.02, rx: 0.124, rzF: 0.077, rzB: 0.083, pow: 2.2 },
    { y: 0.055, rx: 0.120, rzF: 0.076, rzB: 0.080, pow: 2.1 },
    { y: 0.12, rx: 0.128, rzF: 0.079, rzB: 0.083, pow: 2.1 },
    { y: 0.178, rx: 0.142, rzF: 0.083, rzB: 0.087, pow: 2.1 }
  ]);
  body(spine, abd, { seg: 28, sub: 6 }, 'abs');
  // ٦ مربعات بطن
  [[0.142, 0.032], [0.101, 0.033], [0.061, 0.032]].forEach((row) => {
    muscle('abs', spine, bellyMesh(abd, { yc: row[0], xc: 0.035, rx: row[1], ry: 0.02, bulge: 0.007, rings: 4, seg: 18, p: 3.2, flat: 0.7 }));
    muscle('abs', spine, bellyMesh(abd, { yc: row[0], xc: -0.035, rx: row[1], ry: 0.02, bulge: 0.007, rings: 4, seg: 18, p: 3.2, flat: 0.7 }));
  });
  // لاتس نازل على الوسط
  muscle('back', spine, bellyMesh(abd, { yc: 0.085, xc: 0.085, rx: 0.05, ry: 0.085, side: 'back', bulge: 0.014, rings: 5, seg: 20 }));
  muscle('back', spine, bellyMesh(abd, { yc: 0.085, xc: -0.085, rx: 0.05, ry: 0.085, side: 'back', bulge: 0.014, rings: 5, seg: 20 }));

  /* ---------- صدر ---------- */
  const chest = new THREE.Group();
  chest.position.y = 0.185;
  spine.add(chest);
  rig.chest = chest;
  const tho = makePart([
    { y: -0.04, rx: 0.132, rzF: 0.078, rzB: 0.082, pow: 2.2 },
    { y: 0.02, rx: 0.166, rzF: 0.092, rzB: 0.094, pow: 2.2 },
    { y: 0.075, rx: 0.206, rzF: 0.1, rzB: 0.101, pow: 2.1 },
    { y: 0.135, rx: 0.218, rzF: 0.1, rzB: 0.102, pow: 2.2 },
    { y: 0.195, rx: 0.204, rzF: 0.089, rzB: 0.097, pow: 2.2 },
    { y: 0.235, rx: 0.152, rzF: 0.076, rzB: 0.086, pow: 2.1 },
    { y: 0.262, rx: 0.108, rzF: 0.062, rzB: 0.072, pow: 2.0 }
  ]);
  body(chest, tho, { seg: 30, sub: 6, capTop: 0.022 }, 'chest');
  // صدر
  muscle('chest', chest, bellyMesh(tho, { yc: 0.102, xc: 0.078, rx: 0.088, ry: 0.052, tilt: -0.004, bulge: 0.018, rings: 7, seg: 28, p: 3.2, flat: 1.0, shape: (th) => 1 + 0.06 * Math.cos(th) - 0.14 * Math.sin(th) }));
  muscle('chest', chest, bellyMesh(tho, { yc: 0.102, xc: -0.078, rx: 0.088, ry: 0.052, tilt: -0.004, bulge: 0.018, rings: 7, seg: 28, p: 3.2, flat: 1.0, shape: (th) => 1 - 0.06 * Math.cos(th) - 0.14 * Math.sin(th) }));
  // لاتس علوي
  muscle('back', chest, bellyMesh(tho, { yc: 0.07, xc: 0.098, rx: 0.074, ry: 0.105, side: 'back', bulge: 0.019, rings: 7, seg: 22, p: 2.6, flat: 0.6 }));
  muscle('back', chest, bellyMesh(tho, { yc: 0.07, xc: -0.098, rx: 0.074, ry: 0.105, side: 'back', bulge: 0.019, rings: 7, seg: 22, p: 2.6, flat: 0.6 }));
  // ترابيس
  decor(chest, bellyMesh(tho, { yc: 0.218, xc: 0.062, rx: 0.062, ry: 0.042, side: 'back', bulge: 0.013, rings: 4, seg: 18 }), 'back');
  decor(chest, bellyMesh(tho, { yc: 0.218, xc: -0.062, rx: 0.062, ry: 0.042, side: 'back', bulge: 0.013, rings: 4, seg: 18 }), 'back');


  /* ---------- رقبة وراس ---------- */
  const neck = new THREE.Group();
  neck.position.y = 0.235;
  chest.add(neck);
  rig.neck = neck;
  const nk = makePart([
    { y: -0.01, rx: 0.065, rzF: 0.058, rzB: 0.063, cz: 0.004 },
    { y: 0.085, rx: 0.055, rzF: 0.05, rzB: 0.056, cz: 0.008 }
  ]);
  body(neck, nk, { seg: 20, sub: 4 }, 'chest');
  const head = makePart([
    { y: 0.055, rx: 0.043, rzF: 0.053, rzB: 0.049, cz: 0.014, pow: 2.1 },
    { y: 0.088, rx: 0.06, rzF: 0.072, rzB: 0.06, cz: 0.010, pow: 2.2 },
    { y: 0.13, rx: 0.073, rzF: 0.083, rzB: 0.071, cz: 0.005, pow: 2.2 },
    { y: 0.178, rx: 0.08, rzF: 0.086, rzB: 0.08, cz: 0.0, pow: 2.1 },
    { y: 0.222, rx: 0.079, rzF: 0.082, rzB: 0.083, cz: -0.002, pow: 2.0 },
    { y: 0.262, rx: 0.07, rzF: 0.072, rzB: 0.076, cz: -0.005, pow: 2.0 }
  ]);
  body(neck, head, { seg: 26, sub: 5, capTop: 0.038, capBot: 0.022 }, 'chest');
  // أنف
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), skinMat);
  nose.scale.set(0.013, 0.019, 0.017);
  nose.position.set(0, 0.148, 0.079);
  nose.userData.fallback = 'chest';
  neck.add(nose);
  // ودنين
  [-1, 1].forEach((s) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), skinMat);
    ear.scale.set(0.008, 0.021, 0.014);
    ear.position.set(0.073 * s, 0.152, -0.006);
    ear.userData.fallback = 'chest';
    neck.add(ear);
  });

  /* ---------- دراعات ---------- */
  const arm = (side) => {
    const s = side === 'L' ? 1 : -1;
    const sh = new THREE.Group();
    sh.position.set(0.172 * s, 0.146, 0);
    chest.add(sh);
    const ua = makePart([
      { y: 0.078, cx: -0.04 * s, rx: 0.026, rzF: 0.03, rzB: 0.03 },
      { y: 0.05, cx: -0.022 * s, rx: 0.046, rzF: 0.05, rzB: 0.05 },
      { y: 0.03, cx: -0.008 * s, rx: 0.064, rzF: 0.066, rzB: 0.064 },
      { y: 0.008, rx: 0.074, rzF: 0.075, rzB: 0.072 },
      { y: -0.045, rx: 0.064, rzF: 0.063, rzB: 0.062 },
      { y: -0.125, rx: 0.054, rzF: 0.056, rzB: 0.053 },
      { y: -0.195, rx: 0.047, rzF: 0.048, rzB: 0.047 },
      { y: -0.258, rx: 0.037, rzF: 0.038, rzB: 0.038 }
    ]);
    body(sh, ua, { seg: 22, sub: 5, capTop: 0.018, capBot: 0.012 }, 'biceps');
    const ang0 = side === 'L' ? 0 : Math.PI;
    // دلتا
    muscle('shoulders', sh, bellyMesh(ua, { yc: -0.008, ang0, aw: 1.15, ry: 0.064, bulge: 0.012, rings: 6, seg: 26, p: 2.3, flat: 0.5 }));
    // بايسبس
    muscle('biceps', sh, bellyMesh(ua, { yc: -0.118, ang0: ang0 + Math.PI * 0.5, aw: 0.9, ry: 0.062, bulge: 0.014, rings: 5, seg: 20, p: 2.3 }));
    // ترايسبس
    muscle('triceps', sh, bellyMesh(ua, { yc: -0.115, ang0: ang0 + Math.PI * 1.5, aw: 0.95, ry: 0.078, bulge: 0.013, rings: 5, seg: 20, p: 2.4 }));

    const el = new THREE.Group();
    el.position.y = -0.278;
    sh.add(el);
    const fa = makePart([
      { y: 0.038, rx: 0.040, rzF: 0.041, rzB: 0.041 },
      { y: 0.012, rx: 0.046, rzF: 0.047, rzB: 0.046 },
      { y: -0.03, rx: 0.049, rzF: 0.05, rzB: 0.048 },
      { y: -0.1, rx: 0.044, rzF: 0.045, rzB: 0.042 },
      { y: -0.175, rx: 0.035, rzF: 0.036, rzB: 0.034 },
      { y: -0.235, rx: 0.029, rzF: 0.03, rzB: 0.029 }
    ]);
    body(el, fa, { seg: 20, sub: 5, capTop: 0.014 }, 'biceps');
    const hand = makePart([
      { y: -0.232, rx: 0.028, rzF: 0.03, rzB: 0.028, pow: 2.2 },
      { y: -0.258, rx: 0.036, rzF: 0.026, rzB: 0.024, pow: 2.6 },
      { y: -0.3, rx: 0.039, rzF: 0.024, rzB: 0.022, pow: 2.8 },
      { y: -0.335, rx: 0.037, rzF: 0.021, rzB: 0.019, pow: 2.6 },
      { y: -0.36, rx: 0.028, rzF: 0.016, rzB: 0.015, pow: 2.4 }
    ]);
    body(el, hand, { seg: 18, sub: 5, capBot: 0.018 }, 'biceps');
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.03, 3, 8), skinMat);
    thumb.position.set(-0.028 * s, -0.278, 0.017);
    thumb.rotation.z = 0.55 * s;
    thumb.userData.fallback = 'biceps';
    el.add(thumb);
    return { sh, el };
  };
  const aL = arm('L'), aR = arm('R');
  rig.shL = aL.sh; rig.elL = aL.el;
  rig.shR = aR.sh; rig.elR = aR.el;

  /* ---------- رجلين ---------- */
  const leg = (side) => {
    const s = side === 'L' ? 1 : -1;
    const hp = new THREE.Group();
    hp.position.set(0.09 * s, -0.045, 0);
    hips.add(hp);
    const th = makePart([
      { y: 0.065, rx: 0.07, rzF: 0.074, rzB: 0.074 },
      { y: 0.0, rx: 0.084, rzF: 0.084, rzB: 0.086 },
      { y: -0.08, rx: 0.089, rzF: 0.086, rzB: 0.088 },
      { y: -0.18, rx: 0.079, rzF: 0.078, rzB: 0.079 },
      { y: -0.29, rx: 0.066, rzF: 0.066, rzB: 0.065 },
      { y: -0.40, rx: 0.050, rzF: 0.051, rzB: 0.050 }
    ]);
    body(hp, th, { seg: 24, sub: 6, capTop: 0.03, capBot: 0.014 }, 'quads');
    const ang0 = side === 'L' ? Math.PI * 0.5 : Math.PI * 0.5;
    muscle('quads', hp, bellyMesh(th, { yc: -0.175, ang0, aw: 0.78, ry: 0.128, bulge: 0.013, rings: 7, seg: 24, p: 2.5, flat: 0.7 }));
    muscle('hams', hp, bellyMesh(th, { yc: -0.165, ang0: Math.PI * 1.5, aw: 0.9, ry: 0.125, bulge: 0.014, rings: 7, seg: 22, p: 2.4, flat: 0.55 }));

    const kn = new THREE.Group();
    kn.position.y = -0.405;
    hp.add(kn);
    const sh2 = makePart([
      { y: 0.055, rx: 0.047, rzF: 0.048, rzB: 0.048 },
      { y: 0.025, rx: 0.056, rzF: 0.057, rzB: 0.056 },
      { y: -0.02, rx: 0.058, rzF: 0.055, rzB: 0.060 },
      { y: -0.075, rx: 0.056, rzF: 0.050, rzB: 0.070 },
      { y: -0.14, rx: 0.049, rzF: 0.044, rzB: 0.058 },
      { y: -0.23, rx: 0.039, rzF: 0.036, rzB: 0.04 },
      { y: -0.31, rx: 0.031, rzF: 0.030, rzB: 0.033 },
      { y: -0.352, rx: 0.028, rzF: 0.029, rzB: 0.031 }
    ]);
    body(kn, sh2, { seg: 20, sub: 5, capTop: 0.018 }, 'calves');
    muscle('calves', kn, bellyMesh(sh2, { yc: -0.085, ang0: Math.PI * 1.5 - 0.32, aw: 0.5, ry: 0.078, bulge: 0.014, rings: 6, seg: 18, p: 2.3, flat: 0.55 }));
    muscle('calves', kn, bellyMesh(sh2, { yc: -0.085, ang0: Math.PI * 1.5 + 0.32, aw: 0.5, ry: 0.078, bulge: 0.014, rings: 6, seg: 18, p: 2.3, flat: 0.55 }));

    const an = new THREE.Group();
    an.position.y = -0.36;
    kn.add(an);
    const ft = makePart([
      { y: 0.035, rx: 0.028, rzF: 0.03, rzB: 0.03, cz: 0.006, pow: 2.2 },
      { y: 0.0, rx: 0.031, rzF: 0.04, rzB: 0.046, cz: 0.008, pow: 2.3 },
      { y: -0.04, rx: 0.035, rzF: 0.058, rzB: 0.066, cz: 0.018, pow: 2.4 },
      { y: -0.08, rx: 0.039, rzF: 0.092, rzB: 0.07, cz: 0.03, pow: 2.6 },
      { y: -0.112, rx: 0.04, rzF: 0.118, rzB: 0.066, cz: 0.036, pow: 2.8 },
      { y: -0.134, rx: 0.037, rzF: 0.126, rzB: 0.058, cz: 0.036, pow: 2.9 },
      { y: -0.144, rx: 0.03, rzF: 0.115, rzB: 0.048, cz: 0.034, pow: 2.9 }
    ]);
    body(an, ft, { seg: 22, sub: 4, flat: true }, 'calves');
    return { hp, kn, an };
  };
  const lL = leg('L'), lR = leg('R');
  rig.hipL = lL.hp; rig.knL = lL.kn; rig.ankL = lL.an;
  rig.hipR = lR.hp; rig.knR = lR.kn; rig.ankR = lR.an;

  function setHighlight(id, on) {
    Object.keys(mats).forEach((k) => {
      const m = mats[k];
      const active = on && k === id;
      m.color.setHex(active ? C_MUSCLE_ON : C_MUSCLE);
      m.emissive.setHex(active ? 0x5e0b05 : 0x000000);
      m.emissiveIntensity = active ? 1 : 1;
      m.roughness = active ? 0.42 : 0.55;
    });
  }

  return { group, rig, muscles, setHighlight };
}

function rot(obj, v) {
  if (!v) return;
  obj.rotation.set(v[0] || 0, v[1] || 0, v[2] || 0);
}

export function applyPose(rig, p) {
  const pose = Object.assign({}, REST, p || {});
  rig.root.position.y = pose.rootY || 0;
  rig.root.position.z = pose.rootZ || 0;
  rig.root.position.x = pose.rootX || 0;
  rig.root.rotation.order = 'YXZ';
  rig.root.rotation.x = pose.rootRX || 0;
  rig.root.rotation.y = pose.rootRY || 0;
  rot(rig.hips, pose.hips);
  rot(rig.spine, pose.spine);
  rot(rig.chest, pose.chest);
  rot(rig.neck, pose.neck);
  rot(rig.shL, pose.shL);
  rot(rig.shR, pose.shR);
  rot(rig.elL, pose.elL);
  rot(rig.elR, pose.elR);
  rot(rig.hipL, pose.hipL);
  rot(rig.hipR, pose.hipR);
  rot(rig.knL, pose.knL);
  rot(rig.knR, pose.knR);
  rot(rig.ankL, pose.ankL);
  rot(rig.ankR, pose.ankR);
}

export function mixPose(a, b, t) {
  const out = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.forEach((k) => {
    const va = a[k], vb = b[k];
    if (Array.isArray(va) || Array.isArray(vb)) {
      const A = va || [0, 0, 0], B = vb || [0, 0, 0];
      out[k] = [0, 1, 2].map((i) => (A[i] || 0) + ((B[i] || 0) - (A[i] || 0)) * t);
    } else {
      out[k] = (va || 0) + ((vb || 0) - (va || 0)) * t;
    }
  });
  return out;
}
