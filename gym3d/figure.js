import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

/* ---------- مجسم المانيكان ----------
   كله من primitives (sphere / capsule / box) — مفيش أي model أو texture خارجي.
   الهيكل: root → hips → spine → chest → neck/head، ومن الـ chest الكتفين والدراعات،
   ومن الـ hips الفخدين والسمانة والرجل. */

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

const C_BODY = 0xa9b3c1;
const C_MUSCLE = 0xd2d9e3;
const C_MUSCLE_ON = 0xff2f2f;

function ellip(rx, ry, rz) {
  const g = new THREE.SphereGeometry(1, 18, 14);
  g.scale(rx, ry, rz);
  return g;
}

export function buildFigure() {
  const group = new THREE.Group();
  const rig = { root: group };
  const bodyMat = new THREE.MeshStandardMaterial({ color: C_BODY, roughness: 0.92, metalness: 0.02 });
  const muscles = {};   // id -> [mesh]
  const mats = {};      // id -> material

  const add = (parent, geo, mat, pos, muscleId) => {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    m.castShadow = false;
    m.receiveShadow = false;
    if (muscleId) m.userData.muscle = muscleId;
    parent.add(m);
    return m;
  };
  const muscleMat = (id) => {
    if (!mats[id]) mats[id] = new THREE.MeshStandardMaterial({
      color: C_MUSCLE, roughness: 0.62, metalness: 0.0,
      emissive: 0x000000, emissiveIntensity: 1
    });
    return mats[id];
  };
  const muscle = (id, parent, geo, pos) => {
    const m = add(parent, geo, muscleMat(id), pos, id);
    (muscles[id] = muscles[id] || []).push(m);
    return m;
  };

  /* ---- pelvis ---- */
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  group.add(hips);
  rig.hips = hips;
  const pelvis = add(hips, ellip(0.145, 0.10, 0.098), bodyMat, [0, 0, 0]);
  pelvis.userData.fallback = 'abs';

  /* ---- abdomen ---- */
  const spine = new THREE.Group();
  spine.position.y = 0.085;
  hips.add(spine);
  rig.spine = spine;
  const abd = add(spine, ellip(0.121, 0.115, 0.094), bodyMat, [0, 0.095, 0]);
  abd.userData.fallback = 'abs';

  /* ---- chest ---- */
  const chest = new THREE.Group();
  chest.position.y = 0.185;
  spine.add(chest);
  rig.chest = chest;
  const chestMesh = add(chest, ellip(0.178, 0.146, 0.112), bodyMat, [0, 0.09, 0]);
  chestMesh.userData.fallback = 'chest';

  /* ---- neck + head ---- */
  const neck = new THREE.Group();
  neck.position.y = 0.235;
  chest.add(neck);
  rig.neck = neck;
  const neckMesh = add(neck, new THREE.CylinderGeometry(0.043, 0.05, 0.1, 14), bodyMat, [0, 0.05, 0]);
  neckMesh.userData.fallback = 'chest';
  const head = add(neck, ellip(0.104, 0.118, 0.106), bodyMat, [0, 0.185, 0.005]);
  head.userData.fallback = 'chest';

  /* ---- arms ---- */
  const arm = (side) => {
    const s = side === 'L' ? 1 : -1;
    const sh = new THREE.Group();
    sh.position.set(0.184 * s, 0.148, 0);
    chest.add(sh);
    // كورة مفصل الكتف: بتفضل مربوطة بالجذع مهما الدراع دار
    add(sh, ellip(0.079, 0.076, 0.078), bodyMat, [0, 0, 0]);
    const ua = add(sh, new THREE.CapsuleGeometry(0.055, 0.185, 4, 12), bodyMat, [0, -0.14, 0]);
    ua.userData.fallback = 'biceps';
    const el = new THREE.Group();
    el.position.y = -0.278;
    sh.add(el);
    add(el, ellip(0.047, 0.047, 0.047), bodyMat, [0, 0, 0]);
    const fa = add(el, new THREE.CapsuleGeometry(0.044, 0.165, 4, 12), bodyMat, [0, -0.13, 0]);
    fa.userData.fallback = 'biceps';
    const hand = add(el, ellip(0.042, 0.055, 0.028), bodyMat, [0, -0.275, 0]);
    hand.userData.fallback = 'biceps';
    return { sh, el };
  };
  const aL = arm('L'), aR = arm('R');
  rig.shL = aL.sh; rig.elL = aL.el;
  rig.shR = aR.sh; rig.elR = aR.el;

  /* ---- legs ---- */
  const leg = (side) => {
    const s = side === 'L' ? 1 : -1;
    const hp = new THREE.Group();
    hp.position.set(0.095 * s, -0.045, 0);
    hips.add(hp);
    add(hp, ellip(0.079, 0.079, 0.079), bodyMat, [0, 0, 0]);
    const th = add(hp, new THREE.CapsuleGeometry(0.076, 0.255, 4, 12), bodyMat, [0, -0.195, 0]);
    th.userData.fallback = 'quads';
    const kn = new THREE.Group();
    kn.position.y = -0.405;
    hp.add(kn);
    add(kn, ellip(0.06, 0.06, 0.06), bodyMat, [0, 0, 0]);
    const sh2 = add(kn, new THREE.CapsuleGeometry(0.056, 0.245, 4, 12), bodyMat, [0, -0.18, 0]);
    sh2.userData.fallback = 'calves';
    const an = new THREE.Group();
    an.position.y = -0.36;
    kn.add(an);
    add(an, ellip(0.05, 0.05, 0.05), bodyMat, [0, 0, 0]);
    const foot = add(an, new THREE.BoxGeometry(0.088, 0.058, 0.215), bodyMat, [0, -0.032, 0.055]);
    foot.userData.fallback = 'calves';
    return { hp, kn, an };
  };
  const lL = leg('L'), lR = leg('R');
  rig.hipL = lL.hp; rig.knL = lL.kn; rig.ankL = lL.an;
  rig.hipR = lR.hp; rig.knR = lR.kn; rig.ankR = lR.an;

  /* ---- العضلات (panels على الجسم) ---- */
  // صدر
  muscle('chest', chest, ellip(0.072, 0.058, 0.030), [0.072, 0.115, 0.098]);
  muscle('chest', chest, ellip(0.072, 0.058, 0.030), [-0.072, 0.115, 0.098]);
  // ظهر — لاتس
  muscle('back', chest, ellip(0.058, 0.105, 0.028), [0.108, -0.005, -0.085]);
  muscle('back', chest, ellip(0.058, 0.105, 0.028), [-0.108, -0.005, -0.085]);
  // كتف
  muscle('shoulders', aL.sh, ellip(0.084, 0.079, 0.083), [0.006, 0.002, 0]);
  muscle('shoulders', aR.sh, ellip(0.084, 0.079, 0.083), [-0.006, 0.002, 0]);
  // بايسبس
  muscle('biceps', aL.sh, new THREE.CapsuleGeometry(0.037, 0.105, 4, 10), [0, -0.125, 0.033]);
  muscle('biceps', aR.sh, new THREE.CapsuleGeometry(0.037, 0.105, 4, 10), [0, -0.125, 0.033]);
  // ترايسبس
  muscle('triceps', aL.sh, new THREE.CapsuleGeometry(0.035, 0.12, 4, 10), [0, -0.12, -0.035]);
  muscle('triceps', aR.sh, new THREE.CapsuleGeometry(0.035, 0.12, 4, 10), [0, -0.12, -0.035]);
  // بطن
  muscle('abs', spine, ellip(0.082, 0.095, 0.028), [0, 0.095, 0.093]);
  // فخد أمامي
  muscle('quads', lL.hp, new THREE.CapsuleGeometry(0.045, 0.215, 4, 10), [0, -0.185, 0.048]);
  muscle('quads', lR.hp, new THREE.CapsuleGeometry(0.045, 0.215, 4, 10), [0, -0.185, 0.048]);
  // فخد خلفي
  muscle('hams', lL.hp, new THREE.CapsuleGeometry(0.042, 0.195, 4, 10), [0, -0.175, -0.05]);
  muscle('hams', lR.hp, new THREE.CapsuleGeometry(0.042, 0.195, 4, 10), [0, -0.175, -0.05]);
  // سمانة
  muscle('calves', lL.kn, new THREE.CapsuleGeometry(0.038, 0.145, 4, 10), [0, -0.105, -0.048]);
  muscle('calves', lR.kn, new THREE.CapsuleGeometry(0.038, 0.145, 4, 10), [0, -0.105, -0.048]);

  function setHighlight(id, on) {
    Object.keys(mats).forEach((k) => {
      const m = mats[k];
      const active = on && k === id;
      m.color.setHex(active ? C_MUSCLE_ON : C_MUSCLE);
      m.emissive.setHex(active ? 0x7a0000 : 0x000000);
      m.emissiveIntensity = active ? 0.9 : 1;
    });
  }

  return { group, rig, muscles, setHighlight };
}

const _e = new THREE.Euler();
function rot(obj, v) {
  if (!v) return;
  obj.rotation.set(v[0] || 0, v[1] || 0, v[2] || 0);
}

/* تحويل pose (أرقام بسيطة) لأوضاع العظام */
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

/* دمج بوزين بالنسب */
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
