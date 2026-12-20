import { FRONT, BACK } from './figure.js';
import { MUSCLES, VIEWS } from './data.js';

const $ = (s, r = document) => r.querySelector(s);
const stage = $('#stage');
const figFront = $('#figFront');
const figBack = $('#figBack');
const chips = $('#chips');
const picked = $('#picked');
const hint = $('#hint');
const sheetWrap = $('#sheetWrap');
const sheet = $('#sheet');

let view = 'front';
let selected = null;
let lastFocus = null;

/* ---------------- build the two figures ---------------- */
figFront.innerHTML = FRONT;
figBack.innerHTML = BACK;

const THUMB = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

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
  document.querySelectorAll('.fig .ms').forEach(g => {
    g.classList.toggle('on', !!selected && g.dataset.m === selected && isInView(g));
  });
  if (selected) {
    const m = MUSCLES[selected];
    picked.innerHTML = `${m.ar} <span style="opacity:.5">·</span> ${m.en}`;
    picked.hidden = false;
    hint.textContent = 'دوس تاني على العضلة تفتح التمارين';
  } else {
    picked.hidden = true;
    hint.textContent = 'دوس على أي عضلة في الجسم';
  }
}

function isInView(g) {
  const host = g.closest('.figwrap');
  return host && !host.hidden;
}

/* ---------------- figure taps ---------------- */
[figFront, figBack].forEach(host => {
  host.addEventListener('click', e => {
    const g = e.target.closest('.ms');
    if (g) pick(g.dataset.m);
  });
  host.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const g = e.target.closest('.ms');
    if (!g) return;
    e.preventDefault();
    pick(g.dataset.m);
  });
});

chips.addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (b) pick(b.dataset.m);
});

function pick(id) {
  selected = id;
  paintSelected();
  renderChips();
  openSheet(id);
}

/* ---------------- sheet ---------------- */
function openSheet(id) {
  const m = MUSCLES[id];
  if (!m) return;
  lastFocus = document.activeElement;
  const viewLabel = m.view === 'front' ? 'من قدام' : 'من ورا';

  sheet.innerHTML = `
    <div class="sheet-grip"></div>
    <div class="mhead">
      <div class="t">
        <h2 id="mName">${m.ar}</h2>
        <div class="en">${m.en}</div>
        <p class="tag">${m.tag}</p>
      </div>
      <button class="close" data-action="close" aria-label="اقفل">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
    <div class="meta">
      <span class="pill acc">${m.ex.length} ${m.ex.length > 2 ? 'تمارين' : 'تمرين'}</span>
      <span class="pill">${viewLabel}</span>
    </div>
    ${m.ex.map(ex => `
      <article class="ex">
        <div class="vid" data-v="${ex.v}">
          <img src="${THUMB(ex.v)}" alt="فيديو شرح ${ex.n}" loading="lazy">
          <button class="play" aria-label="شغّل فيديو ${ex.n}">
            <i><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg></i>
          </button>
          <span class="badge">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg> فيديو
          </span>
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
      </article>`).join('')}
    <p class="foot-note">
      الفيديوهات من قنوات يوتيوب الأصلية ومدمجة بشكل رسمي.<br>
      الرسمة من تصميم التطبيق.
    </p>`;

  sheetWrap.hidden = false;
  sheet.scrollTop = 0;
  document.body.style.overflow = 'hidden';
  sheet.querySelector('.close').focus({ preventScroll: true });
}

function closeSheet() {
  stopVideos();
  sheetWrap.hidden = true;
  document.body.style.overflow = '';
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}

sheetWrap.addEventListener('click', e => {
  if (e.target.closest('[data-action="close"]')) closeSheet();
  const play = e.target.closest('.play');
  if (play) {
    const box = play.closest('.vid');
    playVideo(box);
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !sheetWrap.hidden) closeSheet();
});

/* ---------------- video: واحد بس شغال في نفس الوقت ---------------- */
function stopVideos() {
  sheet.querySelectorAll('.vid iframe').forEach(f => f.remove());
  sheet.querySelectorAll('.vid').forEach(v => v.classList.remove('playing'));
}

function playVideo(box) {
  const id = box.dataset.v;
  if (!id) return;
  if (box.classList.contains('playing')) return;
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

/* لينك مباشر لعضلة: /gym-muscles/#chest */
const deep = decodeURIComponent(location.hash.replace('#', ''));
if (deep === 'front' || deep === 'back') {
  setView(deep);
} else if (deep && MUSCLES[deep]) {
  setView(MUSCLES[deep].view);
  pick(deep);
}
