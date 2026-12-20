import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { buildFigure, applyPose, mixPose, REST } from './figure.js';
import { MUSCLES, UPPER } from './ex-upper.js';
import { LOWER } from './ex-lower.js';

const EX = Object.assign({}, UPPER, LOWER);

/* ---------- المشهد ---------- */
const canvas = document.getElementById('c');
const wrap = document.getElementById('wrap');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 40);

/* إضاءة استوديو ناعمة */
const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x0b1017, 0.35);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xfff4e6, 3.0);
key.position.set(2.2, 4.6, 2.6);
scene.add(key);
const fill = new THREE.DirectionalLight(0x9dc0ff, 0.35);
fill.position.set(-3.2, 1.8, 2.2);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xc8f751, 2.2);
rim.position.set(-1.6, 2.6, -3.6);
scene.add(rim);
const rim2 = new THREE.DirectionalLight(0x6fb7ff, 1.1);
rim2.position.set(2.4, 1.6, -3.0);
scene.add(rim2);

/* بيئة ناعمة (IBL) من تدرّج لوني — من غير أي ملف خارجي */
(function buildEnv() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, '#7f8ea3');
  grd.addColorStop(0.45, '#3d4956');
  grd.addColorStop(0.62, '#20262e');
  grd.addColorStop(1, '#0a0e13');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.beginPath(); g.ellipse(46, 14, 16, 10, 0, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
})();

/* ظل ناعم تحت الجسم */
(function groundShadow() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.42)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1.7, 1.7),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0.002;
  ground.scale.set(1, 1.25, 1);
  ground.renderOrder = -1;
  scene.add(ground);
})();

const fig = buildFigure();
const turntable = new THREE.Group();
turntable.add(fig.group);
scene.add(turntable);

/* ---------- تحكم باللمس (سحب = لف) ---------- */
const state = {
  rotY: 0, targetRotY: 0,
  dragging: false, moved: 0, lastX: 0, lastY: 0, downAt: 0,
  tilt: 0
};
const el = canvas;

el.addEventListener('pointerdown', (e) => {
  state.dragging = true;
  state.moved = 0;
  state.lastX = e.clientX;
  state.lastY = e.clientY;
  state.downAt = performance.now();
  el.setPointerCapture?.(e.pointerId);
});
el.addEventListener('pointermove', (e) => {
  if (!state.dragging) return;
  const dx = e.clientX - state.lastX;
  const dy = e.clientY - state.lastY;
  state.lastX = e.clientX;
  state.lastY = e.clientY;
  state.moved += Math.abs(dx) + Math.abs(dy);
  state.targetRotY += dx * 0.011;
  state.tilt = Math.max(-0.25, Math.min(0.35, state.tilt + dy * 0.0016));
});
const endDrag = (e) => {
  if (!state.dragging) return;
  state.dragging = false;
  const quick = performance.now() - state.downAt < 600;
  if (state.moved < 12 && quick) pick(e.clientX, e.clientY);
};
el.addEventListener('pointerup', endDrag);
el.addEventListener('pointercancel', () => { state.dragging = false; });

/* ---------- الالتقاط ---------- */
const ray = new THREE.Raycaster();
const pickables = [];
fig.group.traverse((o) => { if (o.isMesh && (o.userData.muscle || o.userData.fallback)) pickables.push(o); });

let selected = null;      // muscle id
let currentEx = null;     // exercise id
let playing = false;
let frozen = null;   // لحظة ثابتة للاختبار
let animStart = 0;

function pick(clientX, clientY) {
  const r = el.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - r.left) / r.width) * 2 - 1,
    -((clientY - r.top) / r.height) * 2 + 1
  );
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(pickables, false);
  if (!hits.length) return;
  const id = hits[0].object.userData.muscle || hits[0].object.userData.fallback;
  selectMuscle(id);
}

/* ---------- واجهة ---------- */
const sheet = document.getElementById('sheet');
const mName = document.getElementById('mName');
const mTag = document.getElementById('mTag');
const chips = document.getElementById('chips');
const exName = document.getElementById('exName');
const exSets = document.getElementById('exSets');
const exHow = document.getElementById('exHow');
const exTips = document.getElementById('exTips');
const playBtn = document.getElementById('play');
const playTxt = document.getElementById('playTxt');
const hint = document.getElementById('hint');
const legend = document.getElementById('legend');
const flipBtn = document.getElementById('flip');

function exercisesOf(mid) {
  return Object.keys(EX).filter((k) => EX[k].muscle === mid);
}

function selectMuscle(mid) {
  if (!MUSCLES[mid]) return;
  selected = mid;
  fig.setHighlight(mid, true);
  mName.textContent = MUSCLES[mid].name;
  mTag.textContent = MUSCLES[mid].sub;
  hint.textContent = 'اختار تمرين وشوف الحركة';

  // عضلات الضهر والسمانة: لف الجسم يوريهم
  const backSide = { back: 1, triceps: 1, hams: 1, calves: 1 };
  if (backSide[mid]) {
    const want = Math.round(state.targetRotY / (Math.PI * 2)) * Math.PI * 2 + Math.PI;
    state.targetRotY = want;
  } else {
    const want = Math.round(state.targetRotY / (Math.PI * 2)) * Math.PI * 2;
    state.targetRotY = want;
  }

  const list = exercisesOf(mid);
  chips.innerHTML = '';
  list.forEach((id) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = EX[id].name;
    b.dataset.ex = id;
    b.addEventListener('click', () => selectExercise(id));
    chips.appendChild(b);
  });

  sheet.hidden = false;
  sheet.classList.add('open');
  legend.hidden = false;
  selectExercise(list[0]);
  requestAnimationFrame(() => {
    wrap.style.bottom = Math.min(sheet.offsetHeight, window.innerHeight * 0.44) + 'px';
  });
}

function selectExercise(id) {
  currentEx = id;
  const ex = EX[id];
  [...chips.children].forEach((c) => c.classList.toggle('on', c.dataset.ex === id));
  exName.textContent = ex.name;
  exSets.textContent = ex.sets;
  exHow.textContent = ex.how;
  exTips.innerHTML = '';
  (ex.tips || []).forEach((t) => {
    const li = document.createElement('li');
    li.textContent = t;
    exTips.appendChild(li);
  });
  play(true);
}

function play(on) {
  playing = on;
  animStart = performance.now();
  playBtn.classList.toggle('playing', on);
  playTxt.textContent = on ? 'وقف الحركة' : 'شغّل الحركة';
  playBtn.querySelector('svg').innerHTML = on
    ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>'
    : '<path d="M8 5.5v13l11-6.5z"/>';
}

playBtn.addEventListener('click', () => play(!playing));
document.getElementById('close').addEventListener('click', () => {
  sheet.classList.remove('open');
  wrap.style.bottom = '0px';
  setTimeout(() => { sheet.hidden = true; }, 280);
  selected = null;
  fig.setHighlight(null, false);
  hint.textContent = 'دوس على أي عضلة في الجسم';
  legend.hidden = true;
  play(false);
  currentEx = null;
});

flipBtn.addEventListener('click', () => {
  state.targetRotY += Math.PI;
});

/* ---------- حساب البوز ---------- */
function fullPose(p) { return Object.assign({}, REST, p || {}); }

function poseAt(ex, t) {
  const k = ex.keys;
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i], b = k[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = (t - a.t) / Math.max(0.0001, b.t - a.t);
      const s = u * u * (3 - 2 * u);
      return mixPose(fullPose(a.p), fullPose(b.p), s);
    }
  }
  return fullPose(k[k.length - 1].p);
}

/* ---------- مقاس الكانفس ---------- */
function resize() {
  const w = wrap.clientWidth || window.innerWidth;
  const h = wrap.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  fitCamera();
}

let camDist = 3.3;
function fitCamera() {
  const a = camera.aspect;
  camDist = a < 0.7 ? 4.1 : a < 0.95 ? 3.65 : a < 1.3 ? 3.3 : 3.0;
}
resize();
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 300));
if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(wrap);

/* ---------- الحلقة ---------- */
const clock = new THREE.Clock();
let camLerp = 0;

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();

  // دوران ناعم
  state.rotY += (state.targetRotY - state.rotY) * Math.min(1, dt * 12);
  turntable.rotation.y = state.rotY;

  // كاميرا: ترتفع لفوق لما الشيت يفتح
  const zoom = (currentEx && EX[currentEx] && EX[currentEx].zoom) || 1;
  camera.position.set(0, 1.12 + state.tilt, camDist * zoom);
  camera.lookAt(0, 1.04, 0);

  if (frozen !== null && currentEx) {
    applyPose(fig.rig, poseAt(EX[currentEx], frozen));
  } else if (playing && currentEx) {
    const ex = EX[currentEx];
    const el2 = (now - animStart) / 1000;
    const t = (el2 % ex.dur) / ex.dur;
    applyPose(fig.rig, poseAt(ex, t));
  } else if (currentEx && !playing) {
    applyPose(fig.rig, poseAt(EX[currentEx], 0));
  } else {
    // تنفس هادي
    const s = Math.sin(now / 1400);
    applyPose(fig.rig, { rootY: s * 0.006, spine: [s * 0.012, 0, 0], chest: [s * 0.01, 0, 0] });
  }

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

/* ---------- رابط مباشر للاختبار: ?m=chest&e=press&t=0.45 ---------- */
const qs = new URLSearchParams(location.search);
document.getElementById('loading').hidden = true;
tick();

if (qs.get('dbg')) {
  setTimeout(() => {
    document.getElementById('hint').textContent =
      'W' + window.innerWidth + ' H' + window.innerHeight + ' sheet' + sheet.offsetHeight +
      ' wrap' + wrap.clientHeight + ' bot' + (wrap.style.bottom || '0');
  }, 1200);
}

if (qs.get('r')) { state.rotY = state.targetRotY = parseFloat(qs.get('r')); }

if (qs.get('m')) {
  const mid = qs.get('m');
  setTimeout(() => {
    selectMuscle(mid);
    const e = qs.get('e');
    if (e && EX[e]) selectExercise(e);
    const t = qs.get('t');
    if (t !== null) {
      play(false);
      frozen = parseFloat(t);
    }
  }, 60);
}
