'use strict';
/* تمرين — منطق التطبيق
   كل البيانات محفوظة على التلفون نفسه (localStorage)، مفيش سيرفر ومفيش حساب. */

const KEY = 'tamreen.v1';
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/* ============================================================
   المرحلة ٢ — مكان مخصص للذكاء الاصطناعي (مش شغال دلوقتي)
   لما يبقى فيه مفتاح API، الحاجتين دول هما اللي هيتوصلوا:
   - تحليل صورة الأكل وتقدير السعرات
   - شات يسأله عن تمرينه وأكله
   مفيش حاجة وهمية هنا: الدوال بترجع خطأ واضح لحد ما يتوصلوا.
   ============================================================ */
const AI = {
  enabled: false,
  endpoint: '',          // مثال: 'https://api.example.com/v1/chat'
  apiKey: '',            // المفتاح ميتحطش في الكود على GitHub — يتحفظ في مكان آمن
  async analyzePhoto() { throw new Error('تصوير الأكل مش متاح في النسخة دي'); },
  async chat() { throw new Error('الشات مش متاح في النسخة دي'); }
};

/* ------------------------- التخزين ------------------------- */
const defaultState = () => ({
  profile: null,
  program: 'arnold',
  days: { arnold: 0, upperlower: 0, ppl: 0 },
  logs: {},
  sets: {},
  ui: { tab: 'home', foodCat: 'الكل', query: '' }
});

let S = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return Object.assign(defaultState(), parsed, { ui: Object.assign(defaultState().ui, parsed.ui || {}) });
  } catch (e) {
    return defaultState();
  }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* مساحة ممتلئة */ }
}
function todayKey(d) {
  const x = d ? new Date(d) : new Date();
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
}
function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}
const round5 = (n) => Math.round(n / 5) * 5;

/* ------------------------- الحسابات ------------------------- */
function targets(profile) {
  if (!profile) return null;
  const w = +profile.weight || 0, h = +profile.height || 0, age = +profile.age || 25;
  const bmr = 10 * w + 6.25 * h - 5 * age + 5;                 // معادلة Mifflin-St Jeor (راجل)
  const act = profile.activity === 'high' ? 1.725 : profile.activity === 'low' ? 1.375 : 1.55;
  const tdee = bmr * act;
  const goal = profile.goal || 'bulk';
  const kcal = round5(tdee + (goal === 'bulk' ? 350 : goal === 'cut' ? -500 : 0));
  const pro = round5(w * (goal === 'cut' ? 2.2 : goal === 'bulk' ? 2.0 : 1.8));
  const fat = round5((kcal * 0.27) / 9);
  const carb = Math.max(0, Math.round((kcal - pro * 4 - fat * 9) / 4));
  return { kcal, pro, carb, fat, tdee: Math.round(tdee) };
}

function logOf(dateKey) { return S.logs[dateKey] || []; }
function dayTotals(dateKey) {
  return logOf(dateKey).reduce((t, it) => {
    t.kcal += it.kcal * it.qty;
    t.pro += it.pro * it.qty;
    t.carb += it.carb * it.qty;
    t.fat += it.fat * it.qty;
    return t;
  }, { kcal: 0, pro: 0, carb: 0, fat: 0 });
}
function setsOf(dateKey) { return S.sets[dateKey] || (S.sets[dateKey] = {}); }

function dayExercises(programKey, dayIdx) {
  const p = PROGRAMS[programKey] || PROGRAMS.arnold;
  return p.days[dayIdx] || p.days[0];
}
function dayProgress(programKey, dayIdx, dateKey) {
  const day = dayExercises(programKey, dayIdx);
  const sets = setsOf(dateKey);
  let total = 0, done = 0;
  day.ex.forEach((ex, ei) => {
    for (let si = 0; si < ex.s; si++) {
      total++;
      if (sets[programKey + ':' + dayIdx + ':' + ei + ':' + si]) done++;
    }
  });
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
}
function weekStats() {
  let kcalSum = 0, daysWithFood = 0, workoutDays = 0;
  for (let i = 0; i < 7; i++) {
    const k = todayKey(addDays(-i));
    const t = dayTotals(k);
    if (t.kcal > 0) { kcalSum += t.kcal; daysWithFood++; }
    if (Object.keys(S.sets[k] || {}).some((s) => S.sets[k][s])) workoutDays++;
  }
  return { avg: daysWithFood ? Math.round(kcalSum / daysWithFood) : 0, workoutDays };
}

/* ------------------------- أدوات واجهة ------------------------- */
const el = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (n) => Math.round(n).toLocaleString('en-US');

let toastTimer = null;
function toast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1900);
}

function ringSvg(pct) {
  const r = 44, c = 2 * Math.PI * r, off = c * (1 - Math.min(1, pct / 100));
  return '<div class="ring"><svg width="104" height="104" viewBox="0 0 104 104">' +
    '<circle class="track" cx="52" cy="52" r="' + r + '" fill="none" stroke-width="9"/>' +
    '<circle class="prog" cx="52" cy="52" r="' + r + '" fill="none" stroke-width="9" ' +
    'stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg>' +
    '<div class="ring-mid" id="ringMid"></div></div>';
}

/* ------------------------- الرسم ------------------------- */
function render() {
  const view = el('view');
  const tab = S.ui.tab;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
  if (tab === 'home') view.innerHTML = viewHome();
  else if (tab === 'workout') view.innerHTML = viewWorkout();
  else if (tab === 'food') view.innerHTML = viewFood();
  else view.innerHTML = viewHistory();
  const mid = el('ringMid');
  if (mid) {
    const t = dayTotals(todayKey());
    const tg = targets(S.profile);
    mid.innerHTML = '<b>' + num(t.kcal) + '</b><span>من ' + num(tg ? tg.kcal : 0) + '</span>';
  }
  const sub = el('brandSub');
  if (sub) sub.textContent = S.profile && S.profile.name ? S.profile.name + ' · ' + (S.profile.goal === 'cut' ? 'تنشيف' : S.profile.goal === 'maintain' ? 'ثبات' : 'تضخيم') : 'برنامجك وأكلك';
  save();
}

function viewHome() {
  if (!S.profile) return viewWelcome();
  const tg = targets(S.profile);
  const t = dayTotals(todayKey());
  const pct = tg.kcal ? Math.round((t.kcal / tg.kcal) * 100) : 0;
  const prog = PROGRAMS[S.program];
  const dayIdx = S.days[S.program] || 0;
  const day = prog.days[dayIdx];
  const dp = dayProgress(S.program, dayIdx, todayKey());
  const meals = logOf(todayKey()).slice(-3).reverse();

  return '' +
  '<section class="hero">' +
    '<div class="hero-top">' +
      '<div class="greet">أهلاً يا ' + esc(S.profile.name || 'بطل') + '<strong>' + (pct >= 100 ? 'وصلت هدف النهاردة 💪' : 'فاضل ' + num(Math.max(0, tg.kcal - t.kcal)) + ' سعرة') + '</strong></div>' +
      '<span class="goal-tag">' + (S.profile.goal === 'cut' ? 'تنشيف' : S.profile.goal === 'maintain' ? 'ثبات' : 'تضخيم') + '</span>' +
    '</div>' +
    '<div class="kcal-block">' +
      ringSvg(pct) +
      '<div class="macros">' +
        macroBar('بروتين', t.pro, tg.pro, 'p', 'جم') +
        macroBar('كارب', t.carb, tg.carb, 'c', 'جم') +
        macroBar('دهون', t.fat, tg.fat, 'f', 'جم') +
      '</div>' +
    '</div>' +
    '<div class="hero-actions">' +
      '<button class="btn primary block" data-action="add-food"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>أضف أكلة</button>' +
      '<button class="btn block" data-action="go-workout">التمرين</button>' +
    '</div>' +
  '</section>' +

  '<section class="section" style="margin-top:18px">' +
    '<div class="section-head"><h2>تمرين النهاردة</h2><button class="link" data-action="go-workout">افتح البرنامج</button></div>' +
    '<div class="card wo-card" data-action="go-workout">' +
      '<div class="wo-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6.5 7v10M17.5 7v10M3.5 10v4M20.5 10v4M6.5 12h11"/></svg></div>' +
      '<div class="wo-info"><b>' + esc(day.name) + '</b><span>' + esc(prog.name) + ' · ' + dp.done + ' من ' + dp.total + ' مجموعة' + (dp.pct === 100 ? ' · خلصت 👌' : '') + '</span></div>' +
      '<span class="chev">‹</span>' +
    '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="section-head"><h2>أكل النهاردة</h2><button class="link" data-action="go-food">الكل</button></div>' +
    (meals.length ? '<div class="card">' + meals.map((m) => logRow(m)).join('') +
      '<div class="totals"><span class="note">الإجمالي</span><b>' + num(t.kcal) + ' سعرة</b></div></div>'
      : '<div class="empty"><b>لسه مسجلتش أكل النهاردة</b>دوس «أضف أكلة» واختار من قاعدة الأكل المصري.</div>') +
  '</section>' +

  '<section class="section">' +
    '<div class="section-head"><h2>أهدافك اليومية</h2><button class="link" data-action="edit-profile">تعديل</button></div>' +
    '<div class="card">' +
      '<div class="log-item"><div class="log-main"><b>سعرات</b><span>السعرات اللي بتحرقها تقريبًا ' + num(tg.tdee) + ' في اليوم</span></div><span class="log-kcal">' + num(tg.kcal) + '</span></div>' +
      '<div class="log-item"><div class="log-main"><b>بروتين</b><span>عشان تحافظ على العضل</span></div><span class="log-kcal">' + num(tg.pro) + ' جم</span></div>' +
      '<div class="log-item"><div class="log-main"><b>كارب</b><span>طاقة للتمرين</span></div><span class="log-kcal">' + num(tg.carb) + ' جم</span></div>' +
      '<div class="log-item"><div class="log-main"><b>دهون</b><span>هرمونات ومفاصل</span></div><span class="log-kcal">' + num(tg.fat) + ' جم</span></div>' +
    '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="soon"><span class="badge">قريبًا</span><div><b>تصوير الأكل بالكاميرا</b><span>هتقدر تصوّر الطبق والبرنامج يقولك سعراته — محتاج مفتاح API ودفع بسيط لكل صورة.</span></div></div>' +
  '</section>' +

  '<p class="ios-hint">' + installHint() + '</p>';
}

function installHint() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'على الآيفون: زرار المشاركة ⤴ ← «إضافة إلى الشاشة الرئيسية» عشان يبقى أيقونة زي أي تطبيق.';
  return 'على أندرويد: من قائمة المتصفح (⋮) ← «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».';
}

function macroBar(label, val, target, cls, unit) {
  const pct = target ? Math.min(100, Math.round((val / target) * 100)) : 0;
  return '<div class="macro"><div class="macro-line"><span>' + label + '</span><b>' + num(val) + ' / ' + num(target) + ' ' + unit + '</b></div>' +
    '<div class="bar ' + cls + '"><i style="width:' + pct + '%"></i></div></div>';
}

function logRow(item) {
  return '<div class="log-item"><div class="log-main"><b>' + esc(item.name) + '</b><span>' +
    esc(item.portion) + (item.qty !== 1 ? ' × ' + item.qty : '') + ' · ' + num(item.pro * item.qty) + ' جم بروتين</span></div>' +
    '<span class="log-kcal">' + num(item.kcal * item.qty) + '</span>' +
    '<button class="del" data-action="del-item" data-id="' + item.uid + '" aria-label="حذف">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
}

function viewWelcome() {
  return '<section class="hero" style="text-align:center;padding:26px 18px">' +
    '<div style="font-size:40px;line-height:1;margin-bottom:10px">💪</div>' +
    '<h1 style="font-size:21px;font-weight:800">أهلاً في تمرين</h1>' +
    '<p class="note" style="margin:8px 0 18px">برامج تمرين جاهزة، وقاعدة أكل مصري بالسعرات، وحساب يومي للبروتين والسعرات — كله على تلفونك وبيشتغل من غير نت.</p>' +
    '<button class="btn primary block" data-action="edit-profile">يلا نبدأ — دقيقة واحدة</button>' +
  '</section>' +
  '<section class="section" style="margin-top:16px"><div class="card">' +
    '<div class="log-item"><div class="log-main"><b>١. بياناتك</b><span>الوزن والطول والهدف — عشان نحسب سعراتك</span></div></div>' +
    '<div class="log-item"><div class="log-main"><b>٢. برنامج التمرين</b><span>أرنولد، علوي/سفلي، أو دفع/سحب/أرجل</span></div></div>' +
    '<div class="log-item"><div class="log-main"><b>٣. تسجيل الأكل</b><span>كشري، فول، طعمية… بالسعرات والبروتين</span></div></div>' +
  '</div></section>';
}

function viewWorkout() {
  const prog = PROGRAMS[S.program];
  const dayIdx = S.days[S.program] || 0;
  const day = prog.days[dayIdx];
  const sets = setsOf(todayKey());
  const dp = dayProgress(S.program, dayIdx, todayKey());

  const programChips = Object.keys(PROGRAMS).map((k) =>
    '<button class="chip' + (k === S.program ? ' on' : '') + '" data-action="set-program" data-key="' + k + '">' + esc(PROGRAMS[k].short) + '</button>').join('');

  const dayChips = prog.days.map((d, i) =>
    '<button class="chip' + (i === dayIdx ? ' on' : '') + '" data-action="set-day" data-i="' + i + '">' + esc(d.name) + '</button>').join('');

  const exercises = day.ex.map((ex, ei) => {
    const pills = Array.from({ length: ex.s }, (_, si) => {
      const key = S.program + ':' + dayIdx + ':' + ei + ':' + si;
      return '<button class="set' + (sets[key] ? ' done' : '') + '" data-action="toggle-set" data-key="' + key + '">' + (si + 1) + '</button>';
    }).join('');
    const allDone = Array.from({ length: ex.s }, (_, si) => sets[S.program + ':' + dayIdx + ':' + ei + ':' + si]).every(Boolean);
    return '<div class="ex-item' + (allDone ? ' ex-done' : '') + '">' +
      '<div class="ex-top"><div><div class="ex-name">' + esc(ex.n) + '</div>' +
      '<div class="ex-meta">' + ex.s + ' مجموعات × ' + ex.r + ' تكرار</div></div></div>' +
      '<div class="sets">' + pills + '</div></div>';
  }).join('');

  return '<section class="section">' +
    '<div class="chips" style="margin-bottom:10px">' + programChips + '</div>' +
    '<p class="note" style="margin-bottom:12px">' + esc(prog.desc) + '</p>' +
    '<div class="chips">' + dayChips + '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="card">' +
      '<div class="day-progress"><div class="lbl"><span>' + esc(day.name) + '</span><span>' + dp.done + ' / ' + dp.total + ' مجموعة</span></div>' +
      '<div class="bar a"><i style="width:' + dp.pct + '%"></i></div></div>' +
      '<div class="ex" style="margin-top:14px">' + exercises + '</div>' +
    '</div>' +
    '<p class="note" style="margin-top:12px">دوس على رقم المجموعة بعد ما تخلصها. ريّح ٦٠–٩٠ ثانية بين المجموعات. لو التمرين سهل، زوّد وزن مش تكرارات زيادة عن المحدد.</p>' +
  '</section>';
}

function viewFood() {
  const tg = targets(S.profile);
  const t = dayTotals(todayKey());
  const items = logOf(todayKey()).slice().reverse();
  const catChips = FOOD_CATS.map((c) =>
    '<button class="chip' + (c === S.ui.foodCat ? ' on' : '') + '" data-action="set-cat" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('');

  const q = (S.ui.query || '').trim();
  const list = FOODS.filter((f) => (S.ui.foodCat === 'الكل' || f.cat === S.ui.foodCat) && (!q || f.n.includes(q) || f.cat.includes(q))).slice(0, 40);

  return '<section class="section">' +
    '<div class="card" style="padding:14px">' +
      '<div class="macro-line" style="margin-bottom:8px"><span>سعرات النهاردة</span><b>' + num(t.kcal) + ' / ' + num(tg ? tg.kcal : 0) + '</b></div>' +
      '<div class="bar a"><i style="width:' + (tg && tg.kcal ? Math.min(100, Math.round((t.kcal / tg.kcal) * 100)) : 0) + '%"></i></div>' +
      '<div class="macro-line" style="margin-top:10px"><span>بروتين</span><b>' + num(t.pro) + ' / ' + num(tg ? tg.pro : 0) + ' جم</b></div>' +
      '<div class="bar p"><i style="width:' + (tg && tg.pro ? Math.min(100, Math.round((t.pro / tg.pro) * 100)) : 0) + '%"></i></div>' +
    '</div>' +
  '</section>' +

  '<section class="section">' +
    '<div class="search">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
      '<input id="foodSearch" type="search" placeholder="دوّر على أكلة… كشري، فراخ، رز" value="' + esc(q) + '">' +
    '</div>' +
    '<div class="chips" style="margin-bottom:12px">' + catChips + '</div>' +
    (list.length ? list.map((f) =>
      '<button class="food-row" data-action="open-food" data-id="' + f.id + '">' +
        '<span class="add-dot">+</span>' +
        '<span class="food-main"><b>' + esc(f.n) + '</b><span>' + esc(f.p) + ' · بروتين ' + f.pro + ' جم</span></span>' +
        '<span class="food-kcal">' + f.kcal + '<small>سعرة</small></span>' +
      '</button>').join('')
      : '<div class="empty"><b>مفيش نتيجة</b>جرّب كلمة تانية زي «فول» أو «رز».</div>') +
  '</section>' +

  '<section class="section">' +
    '<div class="section-head"><h2>أكل النهاردة</h2><span class="note">' + items.length + ' عنصر</span></div>' +
    (items.length ? '<div class="card">' + items.map(logRow).join('') +
      '<div class="totals"><span class="note">الإجمالي</span><b>' + num(t.kcal) + ' سعرة · ' + num(t.pro) + ' جم بروتين</b></div></div>'
      : '<div class="empty"><b>لسه مفيش حاجة</b>اضغط على أي أكلة فوق وحدد الكمية.</div>') +
  '</section>';
}

function viewHistory() {
  const tg = targets(S.profile);
  const st = weekStats();
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(-i);
    const k = todayKey(d);
    const t = dayTotals(k);
    const pct = tg && tg.kcal ? Math.min(100, Math.round((t.kcal / tg.kcal) * 100)) : 0;
    const worked = Object.keys(S.sets[k] || {}).some((s) => S.sets[k][s]);
    const label = i === 0 ? 'النهاردة' : i === 1 ? 'أمس' : DAY_NAMES[d.getDay()];
    rows.push('<div class="hist-row">' +
      '<div class="hist-day"><b>' + label + '</b><span>' + d.getDate() + ' ' + MONTH_NAMES[d.getMonth()] + '</span></div>' +
      '<div class="hist-bars">' +
        '<div class="hist-meta"><span>' + (t.kcal ? num(t.kcal) + ' سعرة' : 'مفيش تسجيل') + '</span><span>' + (t.pro ? num(t.pro) + ' جم بروتين' : '') + '</span></div>' +
        '<div class="bar a"><i style="width:' + pct + '%"></i></div>' +
      '</div>' +
      '<div class="hist-dot ' + (worked ? 'ok' : 'no') + '">' + (worked ? '✓' : '·') + '</div>' +
    '</div>');
  }
  return '<section class="section">' +
    '<div class="card"><div class="kcal-block" style="margin-top:0">' +
      '<div class="ring"><svg width="104" height="104" viewBox="0 0 104 104"><circle class="track" cx="52" cy="52" r="44" fill="none" stroke-width="9"/></svg>' +
      '<div class="ring-mid"><b>' + st.workoutDays + '</b><span>' + (st.workoutDays === 1 ? 'يوم تمرين' : 'أيام تمرين') + '</span></div></div>' +
      '<div class="macros">' +
        '<div class="macro"><div class="macro-line"><span>متوسط السعرات</span><b>' + num(st.avg) + '</b></div><div class="bar a"><i style="width:' + (tg && tg.kcal ? Math.min(100, Math.round((st.avg / tg.kcal) * 100)) : 0) + '%"></i></div></div>' +
        '<div class="macro"><div class="macro-line"><span>هدف السعرات</span><b>' + num(tg ? tg.kcal : 0) + '</b></div><div class="bar"><i style="width:100%"></i></div></div>' +
        '<div class="macro"><div class="macro-line"><span>آخر ٧ أيام</span><b>' + (st.avg >= (tg ? tg.kcal : 0) - 200 ? 'ماشي صح' : 'محتاج أكل أكتر') + '</b></div></div>' +
      '</div>' +
    '</div></div>' +
  '</section>' +
  '<section class="section">' +
    '<div class="section-head"><h2>آخر ٧ أيام</h2></div>' +
    '<div class="card">' + rows.join('') + '</div>' +
  '</section>' +
  '<section class="section"><div class="card"><p class="note">الأرقام دي تقديرية ومحسوبة على بياناتك ووزنك. لو الوزن مش بيتحرك أسبوعين، عدّل السعرات ٢٠٠ لفوق أو لتحت.</p></div></section>';
}

/* ------------------------- الشيت (نوافذ) ------------------------- */
function openSheet(html) {
  el('sheet').innerHTML = '<div class="sheet-grip"></div>' + html;
  el('sheetWrap').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  el('sheetWrap').hidden = true;
  el('sheet').innerHTML = '';
  document.body.style.overflow = '';
}

let pendingFood = null, pendingQty = 1;

function openFoodSheet(id) {
  const f = FOODS.find((x) => x.id === id);
  if (!f) return;
  pendingFood = f; pendingQty = 1;
  drawFoodSheet();
}
function drawFoodSheet() {
  const f = pendingFood;
  openSheet(
    '<h3>' + esc(f.n) + '</h3><p class="sub">' + esc(f.p) + '</p>' +
    '<div class="macro-pills">' +
      '<div class="macro-pill"><b>' + Math.round(f.kcal * pendingQty) + '</b><span>سعرة</span></div>' +
      '<div class="macro-pill"><b>' + Math.round(f.pro * pendingQty) + '</b><span>بروتين</span></div>' +
      '<div class="macro-pill"><b>' + Math.round(f.carb * pendingQty) + '</b><span>كارب</span></div>' +
      '<div class="macro-pill"><b>' + Math.round(f.fat * pendingQty) + '</b><span>دهون</span></div>' +
    '</div>' +
    '<div class="stepper">' +
      '<button data-action="qty-down">−</button>' +
      '<div class="qty"><b>' + pendingQty + '</b><span>' + esc(f.p) + '</span></div>' +
      '<button data-action="qty-up">+</button>' +
    '</div>' +
    '<button class="btn primary block" data-action="confirm-food">أضف لليوم</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

function openProfileSheet() {
  const p = S.profile || { name: '', weight: '', height: '', age: '', goal: 'bulk', activity: 'mid' };
  openSheet(
    '<h3>' + (S.profile ? 'بياناتك وأهدافك' : 'بياناتك') + '</h3>' +
    '<p class="sub">الأرقام دي بتتحسب منها سعراتك وبروتينك. تعدّلها في أي وقت.</p>' +
    '<div class="field"><label>الاسم</label><input id="fName" type="text" value="' + esc(p.name) + '" placeholder="اسمك"></div>' +
    '<div class="field-row">' +
      '<div class="field"><label>الوزن (كجم)</label><input id="fWeight" type="number" inputmode="decimal" value="' + esc(p.weight) + '" placeholder="75"></div>' +
      '<div class="field"><label>الطول (سم)</label><input id="fHeight" type="number" inputmode="numeric" value="' + esc(p.height) + '" placeholder="175"></div>' +
    '</div>' +
    '<div class="field-row">' +
      '<div class="field"><label>السن</label><input id="fAge" type="number" inputmode="numeric" value="' + esc(p.age) + '" placeholder="27"></div>' +
      '<div class="field"><label>مستوى الحركة</label><div class="seg" id="segAct">' +
        '<button data-action="set-act" data-v="low" class="' + (p.activity === 'low' ? 'on' : '') + '">خفيف</button>' +
        '<button data-action="set-act" data-v="mid" class="' + (p.activity !== 'low' && p.activity !== 'high' ? 'on' : '') + '">متوسط</button>' +
        '<button data-action="set-act" data-v="high" class="' + (p.activity === 'high' ? 'on' : '') + '">عالي</button>' +
      '</div></div>' +
    '</div>' +
    '<div class="field"><label>هدفك</label><div class="seg" id="segGoal">' +
      '<button data-action="set-goal" data-v="bulk" class="' + (p.goal === 'bulk' ? 'on' : '') + '">تضخيم</button>' +
      '<button data-action="set-goal" data-v="cut" class="' + (p.goal === 'cut' ? 'on' : '') + '">تنشيف</button>' +
      '<button data-action="set-goal" data-v="maintain" class="' + (p.goal === 'maintain' ? 'on' : '') + '">ثبات</button>' +
    '</div></div>' +
    '<div id="targetPreview" style="margin:4px 0 14px"></div>' +
    '<button class="btn primary block" data-action="save-profile">احفظ</button>' +
    (S.profile ? '<div style="height:10px"></div><button class="btn ghost block" data-action="wipe">مسح كل البيانات</button>' : '')
  );
  updatePreview();
}

let draftProfile = null;
function readDraft() {
  const g = (id) => (el(id) ? el(id).value.trim() : '');
  const base = draftProfile || S.profile || { goal: 'bulk', activity: 'mid' };
  return {
    name: g('fName'), weight: g('fWeight'), height: g('fHeight'), age: g('fAge'),
    goal: base.goal || 'bulk', activity: base.activity || 'mid'
  };
}
function updatePreview() {
  const box = el('targetPreview');
  if (!box) return;
  const p = readDraft();
  if (!p.weight || !p.height) { box.innerHTML = '<p class="note">اكتب وزنك وطولك عشان نحسب سعراتك.</p>'; return; }
  const t = targets(p);
  box.innerHTML = '<div class="macro-pills">' +
    '<div class="macro-pill"><b>' + num(t.kcal) + '</b><span>سعرة</span></div>' +
    '<div class="macro-pill"><b>' + num(t.pro) + '</b><span>بروتين</span></div>' +
    '<div class="macro-pill"><b>' + num(t.carb) + '</b><span>كارب</span></div>' +
    '<div class="macro-pill"><b>' + num(t.fat) + '</b><span>دهون</span></div></div>';
}

/* ------------------------- الأحداث ------------------------- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;

  if (a === 'close-sheet') { closeSheet(); return; }

  if (a === 'add-food') { S.ui.tab = 'food'; render(); setTimeout(() => { const s = el('foodSearch'); if (s) s.focus(); }, 50); return; }
  if (a === 'go-workout') { S.ui.tab = 'workout'; render(); window.scrollTo(0, 0); return; }
  if (a === 'go-food') { S.ui.tab = 'food'; render(); return; }
  if (a === 'edit-profile') { draftProfile = S.profile ? Object.assign({}, S.profile) : { goal: 'bulk', activity: 'mid' }; openProfileSheet(); return; }

  if (a === 'set-program') { S.program = t.dataset.key; render(); return; }
  if (a === 'set-day') { S.days[S.program] = +t.dataset.i; render(); return; }

  if (a === 'toggle-set') {
    const k = t.dataset.key;
    const sets = setsOf(todayKey());
    if (sets[k]) delete sets[k]; else sets[k] = 1;
    save(); render();
    return;
  }

  if (a === 'set-cat') { S.ui.foodCat = t.dataset.cat; render(); return; }
  if (a === 'open-food') { openFoodSheet(t.dataset.id); return; }
  if (a === 'qty-up') { pendingQty = Math.min(20, pendingQty + 0.5); drawFoodSheet(); return; }
  if (a === 'qty-down') { pendingQty = Math.max(0.5, pendingQty - 0.5); drawFoodSheet(); return; }

  if (a === 'confirm-food') {
    const f = pendingFood;
    if (!f) return;
    const k = todayKey();
    const list = S.logs[k] || (S.logs[k] = []);
    list.push({
      uid: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      fid: f.id, name: f.n, portion: f.p, qty: pendingQty,
      kcal: f.kcal, pro: f.pro, carb: f.carb, fat: f.fat
    });
    save(); closeSheet(); render();
    toast('اتضاف: ' + f.n);
    return;
  }

  if (a === 'del-item') {
    const k = todayKey();
    S.logs[k] = (S.logs[k] || []).filter((x) => x.uid !== t.dataset.id);
    save(); render(); toast('اتحذف');
    return;
  }

  if (a === 'set-goal') {
    const d = readDraft();
    d.goal = t.dataset.v; draftProfile = d;
    document.querySelectorAll('#segGoal button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.goal));
    updatePreview();
    return;
  }
  if (a === 'set-act') {
    const d = readDraft();
    d.activity = t.dataset.v; draftProfile = d;
    document.querySelectorAll('#segAct button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.activity));
    updatePreview();
    return;
  }

  if (a === 'save-profile') {
    const p = readDraft();
    if (!p.weight || !p.height) { toast('اكتب الوزن والطول'); return; }
    S.profile = p; draftProfile = null;
    save(); closeSheet(); render(); toast('تمام، حسبت أهدافك');
    return;
  }

  if (a === 'wipe') {
    if (confirm('هتمسح كل بياناتك (الأكل والتمرين والبيانات). متأكد؟')) {
      S = defaultState(); save(); closeSheet(); render(); toast('اتمسح كله');
    }
    return;
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'foodSearch') {
    S.ui.query = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const s = el('foodSearch');
    if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch (err) {} }
    return;
  }
  if (['fWeight', 'fHeight', 'fAge'].includes(e.target.id)) updatePreview();
});

document.querySelectorAll('.tab').forEach((b) => {
  b.addEventListener('click', () => {
    S.ui.tab = b.dataset.tab;
    render();
    window.scrollTo(0, 0);
  });
});
el('btnProfile').addEventListener('click', () => { draftProfile = S.profile ? Object.assign({}, S.profile) : { goal: 'bulk', activity: 'mid' }; openProfileSheet(); });

/* ------------------------- PWA ------------------------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });

/* أول تشغيل: نفتح بياناتك على طول */
render();
if (!S.profile) { setTimeout(() => { draftProfile = { goal: 'bulk', activity: 'mid' }; openProfileSheet(); }, 400); }
