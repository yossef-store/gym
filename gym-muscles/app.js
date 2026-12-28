import { FIG } from './figure.js?v=5';
import { loadMuscles } from './data.js?v=6';

const MUSCLES = await loadMuscles().catch(() => null);
if (!MUSCLES || !Object.keys(MUSCLES).length) {
  document.body.innerHTML = '<div style="min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:28px;text-align:center;font-family:Cairo,system-ui,sans-serif;color:#f2f9ff;background:#061020">' +
    '<div style="font-size:40px">🔒</div>' +
    '<h1 style="font-size:19px;margin:0">محتاج حساب بريميم</h1>' +
    '<p style="font-size:13px;color:#bcd2e0;line-height:1.7;max-width:300px;margin:0">التشريح للمشتركين بس. افتحه من جوه التطبيق وانت داخل بحساب مشترك.</p>' +
    '<a href="../" style="margin-top:8px;padding:13px 22px;border-radius:14px;background:linear-gradient(135deg,#7fd8ff,#5ff0d8);color:#04141c;font-weight:800;text-decoration:none">ارجع للتطبيق</a>' +
  '</div>';
  throw new Error('no_access');
}

const $ = (s, r = document) => r.querySelector(s);
const stage = $('#stage');
const figFront = $('#figFront');
const figBack = $('#figBack');
const chips = $('#chips');
const picked = $('#picked');
const panel = $('#panel');
const panelHead = $('#panelHead');
const filters = $('#filters');
const exlist = $('#exlist');

let view = 'front';
let selected = null;
let eq = 'all';
let pinAt = null;

const VIEW_AR = { front: 'من قدام', back: 'من ورا' };

/* ---------------- build the two figures ---------------- */
function buildFigure(host, data, v) {
  const tints = Object.entries(data.groups).map(([id, g]) => {
    const [x, y, w, h] = g.t;
    return `<img class="tint" data-m="${id}" src="img/m_${v}_${id}.png" alt=""
      style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">`;
  }).join('');
  host.innerHTML = `<div class="figlayer">
      <img class="figimg" src="${data.src}" alt="رسمة تشريح عضلات الجسم" draggable="false">
      ${tints}
      <span class="pin" hidden></span>
    </div>`;
}
buildFigure(figFront, FIG.front, 'front');
buildFigure(figBack, FIG.back, 'back');

/* ---------------- masks for precise tapping ---------------- */
const MASKS = {};
function loadMasks(v) {
  const data = FIG[v];
  for (const [id, g] of Object.entries(data.groups)) {
    const key = v + ':' + id;
    if (MASKS[key] !== undefined) continue;
    MASKS[key] = null;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      MASKS[key] = { c, cx, w: c.width, h: c.height, g };
    };
    img.src = `img/m_${v}_${id}.png`;
  }
}
loadMasks('front'); loadMasks('back');

function hitTest(v, fx, fy) {
  let best = null, bestA = Infinity;
  for (const [id, g] of Object.entries(FIG[v].groups)) {
    const [x, y, w, h] = g.t;
    if (fx < x || fx > x + w || fy < y || fy > y + h) continue;
    const m = MASKS[v + ':' + id];
    if (!m) { if (g.a < bestA) { bestA = g.a; best = id; } continue; }
    const px = Math.round((fx - x) / w * m.w);
    const py = Math.round((fy - y) / h * m.h);
    if (px < 0 || py < 0 || px >= m.w || py >= m.h) continue;
    const d = m.cx.getImageData(px, py, 1, 1).data;
    if (d[3] > 40 && g.a < bestA) { bestA = g.a; best = id; }
  }
  if (best) return best;
  // fallback: أقرب عضلة في نفس المنطقة لو الدوس طلع بره الحدود
  let near = null, nd = 7;
  for (const [id, g] of Object.entries(FIG[v].groups)) {
    const d = Math.hypot(g.c[0] - fx, (g.c[1] - fy) * 0.6);
    if (d < nd) { nd = d; near = id; }
  }
  return near;
}

const THUMB = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/* ---------------- المعدات ---------------- */
const EQ = [
  ['all', 'الكل'],
  ['bar', 'بار'],
  ['dumbbell', 'دمبل'],
  ['cable', 'كابل'],
  ['body', 'وزن الجسم'],
  ['machine', 'آلة']
];
const EQ_LABEL = Object.fromEntries(EQ);
const countBy = (list, key) => list.filter(ex => ex.eq === key).length;

/* ---------------- chips ---------------- */
function chipsFor(v) {
  return Object.keys(FIG[v].groups).filter(id => MUSCLES[id]);
}
function renderChips() {
  chips.innerHTML = chipsFor(view).map(id => {
    const m = MUSCLES[id];
    return `<button class="chip${selected === id ? ' on' : ''}" data-m="${id}">${m.ar}</button>`;
  }).join('');
}

/* ---------------- view toggle ---------------- */
function setView(v) {
  view = v;
  if (selected && !FIG[v].groups[selected]) selected = null;
  figFront.hidden = v !== 'front';
  figBack.hidden = v !== 'back';
  document.querySelectorAll('.seg button').forEach(b => {
    const on = b.dataset.view === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  paintSelected();
  renderChips();
  renderPanel();
}

function paintSelected() {
  document.querySelectorAll('.figwrap').forEach(host => {
    const on = !host.hidden;
    const img = host.querySelector('.figimg');
    if (img) img.classList.toggle('dim', on && !!selected);
    host.querySelectorAll('.tint').forEach(t => t.classList.toggle('on', on && t.dataset.m === selected));
    const pin = host.querySelector('.pin');
    if (!pin) return;
    const g = selected && FIG[host === figBack ? 'back' : 'front'].groups[selected];
    if (on && g) {
      const at = pinAt || g.c;
      pin.hidden = false;
      pin.style.left = at[0] + '%';
      pin.style.top = at[1] + '%';
    } else pin.hidden = true;
  });
  if (selected) {
    const m = MUSCLES[selected];
    picked.innerHTML = `${m.ar} <span class="dot">·</span> ${m.en}`;
    picked.hidden = false;
  } else picked.hidden = true;
}

/* ---------------- figure taps ---------------- */
[figFront, figBack].forEach(host => {
  host.addEventListener('click', e => {
    const img = host.querySelector('.figimg');
    if (!img) return;
    const r = img.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width * 100;
    const fy = (e.clientY - r.top) / r.height * 100;
    if (fx < 0 || fx > 100 || fy < 0 || fy > 100) return;
    const v = host === figBack ? 'back' : 'front';
    const id = hitTest(v, fx, fy);
    if (id) pick(id, { at: { x: fx, y: fy } });
  });
});

chips.addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (b) pick(b.dataset.m);
});

function pick(id, opts = {}) {
  const m = MUSCLES[id];
  if (!m) return;
  const changed = selected !== id;
  selected = id;
  pinAt = opts.at ? [opts.at.x, opts.at.y] : null;
  if (changed) eq = 'all';
  paintSelected();
  renderChips();
  renderPanel();
  if (!opts.silent) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- panel ---------------- */
function renderPanel() {
  if (!selected) {
    panelHead.innerHTML = `
      <h2>اختار عضلة</h2>
      <div class="en">Pick a muscle</div>
      <p class="tag">دوس على أي عضلة في الرسمة فوق، أو اختار من القايمة.</p>`;
    filters.innerHTML = '';
    exlist.innerHTML = '';
    return;
  }
  const m = MUSCLES[selected];
  const list = m.ex;
  const shown = eq === 'all' ? list : list.filter(ex => ex.eq === eq);

  panelHead.innerHTML = `
    <h2>${m.ar}</h2>
    <div class="en">${m.en}</div>
    <p class="tag">${m.tag}</p>
    <span class="count">${shown.length} ${shown.length > 2 ? 'تمارين' : 'تمرين'} · ${VIEW_AR[view]}</span>`;

  filters.innerHTML = EQ.map(([k, label]) => {
    const n = k === 'all' ? list.length : countBy(list, k);
    if (k !== 'all' && n === 0) return '';
    return `<button class="f${eq === k ? ' on' : ''}" data-eq="${k}" aria-pressed="${eq === k}">
      ${label}<span class="n">${n}</span></button>`;
  }).join('');

  if (!shown.length) {
    exlist.innerHTML = `<div class="empty">مفيش تمارين بال${EQ_LABEL[eq]} للعضلة دي.<br>
      <button data-eq="all">شوف كل التمارين</button></div>`;
    return;
  }

  exlist.innerHTML = shown.map(ex => `
    <article class="ex">
      <div class="vid" data-v="${ex.v}">
        <img src="${THUMB(ex.v)}" alt="فيديو شرح ${ex.n}" loading="lazy">
        <button class="play" aria-label="شغّل فيديو ${ex.n}">
          <i><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg></i>
        </button>
        <span class="badge">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg> فيديو
        </span>
        <span class="badge eq">${EQ_LABEL[ex.eq] || ''}</span>
      </div>
      <div class="ex-body">
        <div class="ex-top">
          <h3>${ex.n}</h3>
          <span class="sets">${ex.sets}</span>
        </div>
        <div class="ex-en">${ex.e}</div>
        <ol class="steps">${ex.s.map(s => `<li>${s}</li>`).join('')}</ol>
        <div class="src">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10.5 9.2v5.6l4.8-2.8z" fill="currentColor" stroke="none"/></svg>
          الشرح: <b>${ex.ch}</b>
        </div>
      </div>
    </article>`).join('');
}

/* ---------------- filters + video ---------------- */
filters.addEventListener('click', e => {
  const b = e.target.closest('[data-eq]');
  if (!b) return;
  eq = b.dataset.eq;
  renderPanel();
});

exlist.addEventListener('click', e => {
  const reset = e.target.closest('.empty [data-eq]');
  if (reset) { eq = reset.dataset.eq; renderPanel(); return; }
  const box = e.target.closest('.vid');
  if (box && !box.classList.contains('playing')) playVideo(box);
});

function stopVideos() {
  exlist.querySelectorAll('.vid iframe').forEach(f => f.remove());
  exlist.querySelectorAll('.vid').forEach(v => v.classList.remove('playing'));
}

function playVideo(box) {
  const id = box.dataset.v;
  if (!id) return;
  stopVideos();
  const ifr = document.createElement('iframe');
  ifr.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&modestbranding=1`;
  ifr.title = 'شرح التمرين';
  ifr.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  ifr.allowFullscreen = true;
  box.appendChild(ifr);
  box.classList.add('playing');
}

/* ---------------- toggle ---------------- */
$('#flip').addEventListener('click', () => setView(view === 'front' ? 'back' : 'front'));
document.querySelectorAll('.seg button').forEach(b => {
  b.addEventListener('click', () => setView(b.dataset.view));
});

/* ---------------- go ---------------- */
setView('front');
renderPanel();

/* لينك مباشر لعضلة: /gym-muscles/#chest_up */
const deep = decodeURIComponent(location.hash.replace('#', ''));
if (deep === 'front' || deep === 'back') {
  setView(deep);
} else if (deep && MUSCLES[deep]) {
  const v = FIG.front.groups[deep] ? 'front' : 'back';
  setView(v);
  pick(deep, { silent: true });
}
