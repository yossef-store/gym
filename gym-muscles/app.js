import { FIG } from './figure.js?v=3';
import { MUSCLES, VIEWS } from './data.js';

const $ = (s, r = document) => r.querySelector(s);
const stage = $('#stage');
const figFront = $('#figFront');
const figBack = $('#figBack');
const chips = $('#chips');
const picked = $('#picked');
const hint = $('#hint');
const panel = $('#panel');
const panelHead = $('#panelHead');
const filters = $('#filters');
const exlist = $('#exlist');

let view = 'front';
let selected = null;
let eq = 'all';

/* ---------------- build the two figures ---------------- */
function buildFigure(host, data) {
  const key = data.src.split('/').pop().replace('.png', '');
  const tints = Object.entries(data.groups).map(([id, g]) => {
    const [x, y, w, h] = g.t;
    return `<img class="tint" data-m="${id}" src="img/tint_${key}_${id}.png" alt=""
      style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">`;
  }).join('');
  host.innerHTML = `<div class="figbox"><img class="figimg" src="${data.src}" alt="رسمة تشريح عضلات الجسم"><div class="tints">${tints}</div></div>`;
}
buildFigure(figFront, FIG.front);
buildFigure(figBack, FIG.back);

function hitTest(data, fx, fy) {
  let best = null, area = Infinity;
  for (const [id, g] of Object.entries(data.groups)) {
    for (const [x0, y0, x1, y1] of g.hits) {
      if (fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1) {
        const a = (x1 - x0) * (y1 - y0);
        if (a < area) { area = a; best = id; }
      }
    }
  }
  return best;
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
function renderChips() {
  chips.innerHTML = VIEWS[view].map(id => {
    const m = MUSCLES[id];
    return `<button class="chip${selected === id ? ' on' : ''}" data-m="${id}">${m.ar}</button>`;
  }).join('');
}

/* ---------------- view toggle ---------------- */
function setView(v) {
  view = v;
  if (selected && MUSCLES[selected] && MUSCLES[selected].view !== v) {
    selected = null;
    renderPanel();
  }
  figFront.hidden = v !== 'front';
  figBack.hidden = v !== 'back';
  document.querySelectorAll('.seg button').forEach(b => {
    const on = b.dataset.view === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  paintSelected();
  renderChips();
}

function paintSelected() {
  document.querySelectorAll('.tint').forEach(t => {
    t.classList.toggle('on', !!selected && t.dataset.m === selected && isInView(t));
  });
  if (selected) {
    const m = MUSCLES[selected];
    picked.innerHTML = `${m.ar} <span style="opacity:.45">·</span> ${m.en}`;
    picked.hidden = false;
  } else {
    picked.hidden = true;
  }
}

function isInView(g) {
  const host = g.closest('.figwrap');
  return host && !host.hidden;
}

/* ---------------- figure taps ---------------- */
[figFront, figBack].forEach(host => {
  host.addEventListener('click', e => {
    const img = host.querySelector('.figimg');
    if (!img) return;
    const r = img.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width * 100;
    const fy = (e.clientY - r.top) / r.height * 100;
    const data = host === figBack ? FIG.back : FIG.front;
    const id = hitTest(data, fx, fy);
    if (id) pick(id);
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
  if (changed) eq = 'all';
  paintSelected();
  renderChips();
  renderPanel();
  if (!opts.silent) {
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* ---------------- panel (اسم العضلة + الفلاتر + التمارين) ---------------- */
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
  const viewLabel = m.view === 'front' ? 'من قدام' : 'من ورا';
  const shown = eq === 'all' ? list : list.filter(ex => ex.eq === eq);

  panelHead.innerHTML = `
    <h2>${m.ar}</h2>
    <div class="en">${m.en}</div>
    <p class="tag">${m.tag}</p>
    <span class="count">${shown.length} ${shown.length > 2 ? 'تمارين' : 'تمرين'} · ${viewLabel}</span>`;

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
  if (reset) {
    eq = reset.dataset.eq;
    renderPanel();
    return;
  }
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

/* لينك مباشر لعضلة: /gym-muscles/#chest */
const deep = decodeURIComponent(location.hash.replace('#', ''));
if (deep === 'front' || deep === 'back') {
  setView(deep);
} else if (deep && MUSCLES[deep]) {
  setView(MUSCLES[deep].view);
  pick(deep, { silent: true });
}
