'use strict';
/* تمرين — منطق التطبيق
   كل البيانات محفوظة على التلفون نفسه (localStorage)، مفيش سيرفر ومفيش حساب. */

const KEY = 'tamreen.v1';
/* كل البيانات المحلية مربوطة بمعرّف الحساب — مفيش حسابين بيتشاركوا نفس المفتاح.
   CUR_U بيتظبط مع الدخول/الخروج، وقبل الدخول بيبقى 'guest'. */
var CUR_U = '';
function stateKey() { return KEY + ':' + (CUR_U || 'guest'); }
function photoDBName() { return 'tamreen-photos-' + (CUR_U || 'guest'); }
function wipeLocalState() {
  try {
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === KEY || k.indexOf(KEY + ':') === 0)) kill.push(k);
    }
    for (let j = 0; j < kill.length; j++) localStorage.removeItem(kill[j]);
  } catch (e) { /* مفيش تخزين */ }
}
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
  async analyzePhoto() { throw new Error('تحليل صورة الأكل مش متاح في النسخة دي'); },
  async chat() { throw new Error('الشات مش متاح في النسخة دي'); }
};

/* ============================================================
   صور الأكل — كاميرا ومعرض، من غير أي تحليل ذكاء اصطناعي
   الصورة بتتصغّر على التلفون وبتتحفظ في IndexedDB (مش في
   localStorage عشان المساحة). البيانات الخفيفة (اليوم والوقت)
   بتتحفظ مع باقي بيانات التطبيق.
   ============================================================ */
const PhotoStore = (() => {
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('no-indexeddb')); return; }
      const req = indexedDB.open(photoDBName(), 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('idb-open'));
    });
    return dbPromise;
  }
  function run(mode, fn) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction('photos', mode);
      const store = t.objectStore('photos');
      const out = fn(store);
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
      t.onerror = () => reject(t.error || new Error('idb-tx'));
      t.onabort = () => reject(t.error || new Error('idb-abort'));
    }));
  }
  return {
    put: (id, blob) => run('readwrite', (s) => s.put(blob, id)),
    get: (id) => run('readonly', (s) => s.get(id)),
    del: (id) => run('readwrite', (s) => s.delete(id)),
    reset: () => { dbPromise = null; }
  };
})();

const photoURLs = new Map();
const hhmm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
function photosOf(dayKey) { return (S.photos && S.photos[dayKey]) || []; }

function shrinkImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const finish = (source, w, h) => {
      try {
        const scale = Math.min(1, maxSide / Math.max(w || 1, h || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => { blob ? resolve(blob) : reject(new Error('encode')); }, 'image/jpeg', quality);
      } catch (e) { reject(e); }
    };
    const viaImage = () => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { finish(img, img.naturalWidth || img.width, img.naturalHeight || img.height); URL.revokeObjectURL(url); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    };
    if (window.createImageBitmap) {
      createImageBitmap(file, { imageOrientation: 'from-image' })
        .then((bmp) => { finish(bmp, bmp.width, bmp.height); if (bmp.close) bmp.close(); })
        .catch(viaImage);
    } else {
      viaImage();
    }
  });
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function handlePickedPhoto(input) {
  const file = input.files && input.files[0];
  try { input.value = ''; } catch (e) {}
  if (!file) return;
  closeSheet();
  toast('بيتحفظ…');
  const now = new Date();
  const day = todayKey(now);
  const id = 'ph' + now.getTime() + Math.random().toString(36).slice(2, 6);
  const entry = { id, ts: now.getTime(), t: hhmm(now) };
  let blob = null;
  try {
    blob = await shrinkImage(file, 1280, 0.75);
    try {
      await PhotoStore.put(id, blob);
    } catch (e) {
      // احتياطي: لو IndexedDB مش متاح (مثلاً وضع خاص)، نخزن نسخة صغيرة جوه البيانات
      entry.d = await blobToDataURL(await shrinkImage(file, 520, 0.6));
    }
  } catch (e) {
    toast('مقدرتش أقرا الصورة، جرّب تاني');
    return;
  }
  (S.photos[day] || (S.photos[day] = [])).push(entry);
  save();
  render();
  toast('الصورة اتحفظت · ' + entry.t);
  if (isPremium()) aiAnalyzeGated(id, blob);
}

async function paintPhotos() {
  const shots = document.querySelectorAll('img[data-shot-id]:not([data-loaded])');
  for (const img of shots) {
    const id = img.dataset.shotId;
    const entry = (S.shots || []).find((x) => x.id === id);
    if (entry && entry.d2 && !entry.local) { img.src = entry.d2; img.dataset.loaded = '1'; continue; }
    try {
      let url = photoURLs.get(id);
      if (!url) {
        const blob = await PhotoStore.get(id);
        if (!blob) continue;
        url = URL.createObjectURL(blob);
        photoURLs.set(id, url);
      }
      img.src = url;
      img.dataset.loaded = '1';
    } catch (e) {}
  }
  const imgs = document.querySelectorAll('img[data-photo-id]:not([data-loaded])');
  for (const img of imgs) {
    const id = img.dataset.photoId;
    try {
      let url = photoURLs.get(id);
      if (!url) {
        const blob = await PhotoStore.get(id);
        if (!blob) continue;
        url = URL.createObjectURL(blob);
        photoURLs.set(id, url);
      }
      img.src = url;
      img.dataset.loaded = '1';
    } catch (e) { /* الصورة مش موجودة */ }
  }
}

function photoSection() {
  const day = photosOf(todayKey());
  return '<section class="section">' +
    '<div class="section-head"><h2>صور الأكل النهاردة</h2>' +
      '<button class="link" data-action="open-photo">صوّر</button></div>' +
    (day.length
      ? '<div class="photo-strip">' + day.slice().reverse().map((p) =>
          '<button class="photo-card" data-action="open-photo-view" data-id="' + p.id + '" aria-label="صورة الساعة ' + p.t + '">' +
            '<img alt="صورة أكل" data-photo-id="' + p.id + '"' + (p.d ? ' src="' + p.d + '" data-loaded="1"' : '') + '>' +
            (photoCaption(p) ? '<span class="photo-ai' + (p.pending ? ' wait' : p.error && !p.ai ? ' bad' : '') + '">' + esc(photoCaption(p)) + '</span>' : '') +
            '<span class="photo-time">' + p.t + '</span>' +
          '</button>').join('') + '</div>'
      : '<div class="card photo-empty"><b>مفيش صور النهاردة</b>' +
        '<span>دوس «صوّر» وتفتح الكاميرا، والصورة تتحفظ هنا مع وقتها.</span>' +
        '<div style="height:10px"></div>' +
        '<button class="btn sm" data-action="open-photo">صوّر أكلك</button></div>') +
  '</section>';
}

function openPhotoSheet() {
  const today = photosOf(todayKey());
  openSheet(
    '<h3>صوّر أكلك</h3><p class="sub">الصورة بتتحفظ في سجل النهاردة مع الوقت' + (isPremium() && aiReady() ? '، والـAI بيقرا السعرات والبروتين منها لوحده.' : '.') + '</p>' +
    '<button class="btn primary block" data-action="cam">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5h3l1.4-2h9.2l1.4 2h3v10.5H3z"/><circle cx="12" cy="13.5" r="3.2"/></svg>' +
      'افتح الكاميرا</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="gal">من معرض الصور</button>' +
    (!isPremium()
      ? '<p class="sub" style="margin-top:14px">تحليل الأكل بالـAI محتاج حساب بريميم — الصورة بتتحفظ عادي بدون تحليل. ' +
        '<button class="link" data-action="open-premium-form" style="color:var(--acc);font-weight:700">سجل بريميم</button></p>'
      : (aiReady()
        ? '<p class="sub" style="margin-top:14px">تحليل الـAI شغال ✓ — الصورة هتتحلل وتتسجل في يومك.</p>'
        : '<p class="sub" style="margin-top:14px">' + (aiState() === 'wait' ? 'تحليل الـAI لسه مش متفعّل — بيتظبط على السيرفر. ' : 'تحليل الـAI مش مفعّل. ') +
          '<button class="link" data-action="open-ai" style="color:var(--acc);font-weight:700">حط مفتاح مجاني</button>' +
          ' وكل صورة تتقرا لوحدها.</p>')) +
    '<p class="sub" style="margin-top:14px">التحليل مش دايماً متاح؟ ابنِ الوجبة بنفسك من غير صور. ' +
      '<button class="link" data-action="open-builder" style="color:var(--acc);font-weight:700">ابنِ وجبتك</button></p>' +
    (today.length ? '<p class="sub" style="margin-top:8px">صور النهاردة: ' + today.length + ' صورة</p>' : '') +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

async function openPhotoViewer(id) {
  let entry = null;
  Object.keys(S.photos || {}).some((k) => {
    const hit = (S.photos[k] || []).find((p) => p.id === id);
    if (hit) { entry = hit; return true; }
    return false;
  });
  openSheet(
    '<h3>' + (entry && entry.ai ? esc(entry.ai.name) : 'صورة الأكل') + '</h3>' +
    '<p class="sub">' + (entry ? 'اتصورت الساعة ' + entry.t : '') + '</p>' +
    '<div class="photo-view"><img id="pvImg" alt="صورة أكل"></div>' +
    '<div style="height:12px"></div>' +
    (entry && entry.ai ? aiPills(entry.ai) + (entry.ai.note ? '<p class="note" style="margin-top:6px">' + esc(entry.ai.note) + '</p>' : '') : '') +
    (entry && entry.pending ? '<p class="note">بيحلل الصورة…</p>' : '') +
    (entry && entry.error ? '<p class="note" style="color:#ff8f6b">' + esc(entry.error) + '</p>' : '') +
    '<div style="height:12px"></div>' +
    (isPremium() && aiReady() ? '<button class="btn block" data-action="ai-retry" data-id="' + id + '">أعد التحليل</button><div style="height:10px"></div>' : '') +
    '<button class="btn primary block" data-action="close-sheet">تمام</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="del-photo" data-id="' + id + '">امسح الصورة</button>'
  );
  const img = el('pvImg');
  if (!img) return;
  if (entry && entry.d) { img.src = entry.d; return; }
  try {
    let url = photoURLs.get(id);
    if (!url) {
      const blob = await PhotoStore.get(id);
      if (blob) { url = URL.createObjectURL(blob); photoURLs.set(id, url); }
    }
    if (url) img.src = url;
  } catch (e) { /* مش موجودة */ }
}

async function deletePhoto(id) {
  Object.keys(S.photos || {}).forEach((k) => {
    S.photos[k] = (S.photos[k] || []).filter((p) => p.id !== id);
  });
  Object.keys(S.logs || {}).forEach((k) => {
    S.logs[k] = (S.logs[k] || []).filter((x) => x.uid !== 'ai-' + id);
  });
  const url = photoURLs.get(id);
  if (url) { URL.revokeObjectURL(url); photoURLs.delete(id); }
  try { await PhotoStore.del(id); } catch (e) {}
  save(); closeSheet(); render(); toast('الصورة اتمسحت');
}


/* ============================================================
   تحليل صورة الأكل بالـAI (Gemini) — بمفتاح المستخدم
   المفتاح بيتحفظ على تلفونه بس (localStorage)، ومش في الكود
   ولا في الريبو. من غير مفتاح، الصورة بتتحفظ عادي بدون تحليل.
   ============================================================ */
const AI_MODELS = ['gemini-3.8-flash', 'gemini-helium', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const AI_PROMPT = [
  'حلّل صورة الأكل دي وقدّر المكوّنات والسعرات.',
  'رد بـJSON فقط، بدون أي كلام تاني وبدون علامات ```.',
  'الشكل بالظبط:',
  '{"is_food":true,"name_ar":"اسم الطبق بالمصري","items":[{"name_ar":"المكوّن","grams":0,"kcal":0,"protein":0,"carbs":0,"fat":0}],"kcal":0,"protein":0,"carbs":0,"fat":0,"note_ar":"ملاحظة قصيرة"}',
  'الأرقام للكمية الظاهرة في الصورة كلها. لو مفيش أكل في الصورة: is_food=false والأرقام صفر.',
  'لو الأكل مصري (كشري، فول، طعمية، ملوخية، فتة...) استخدم اسمه المصري المتعارف عليه.'
].join('\n');

function aiKey() { return ((S.ai && S.ai.key) || '').trim(); }

/* البروكسي بتاعنا (Cloudflare Worker): المفتاح على السيرفر، مش في الكود
   ولا على التليفون. لو المستخدم حط مفتاحه بنفسه، بنستخدمه هو ونتجاهل البروكسي. */
const AI_PROXY = 'https://gym-ai.yossefgg6688.workers.dev';
const AI_APP_KEY = 'gym-924f82c8-f7948b58-998bf934';
function aiProxy() { return /^https:\/\/[^\s]+$/.test(AI_PROXY) ? AI_PROXY : ''; }

/* حالة السيرفر: بنسأله مرة عند الفتح عشان الشاشة متوعدش بحاجة
   السيرفر لسه مش قادر يعملها (المفتاح مش متظبط مثلاً). */
let aiServer = { ready: false, checked: false };
async function checkAiServer() {
  if (!aiProxy()) { aiServer = { ready: false, checked: true }; return; }
  const before = aiReady();
  try {
    const res = await fetch(aiProxy() + '/status', { cache: 'no-store' });
    const json = await res.json();
    aiServer = { ready: !!(json && json.ready), checked: true };
  } catch (e) {
    aiServer = { ready: false, checked: true };
  }
  if (aiReady() !== before) render();
}
function aiState() {
  if (aiKey().length > 10) return 'user';
  if (!aiProxy()) return 'off';
  return aiServer.ready ? 'server' : 'wait';
}
function aiReady() { const st = aiState(); return st === 'user' || st === 'server'; }

function parseJsonLoose(text) {
  if (!text) return null;
  let t = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a === -1 || b === -1) return null;
  t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch (e) {}
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch (e) { return null; }
}

function aiErrorText(status) {
  if (status === 400) return 'المفتاح مش مقبول (400) — اتأكد إنك ناسخه كامل من Google AI Studio.';
  if (status === 401) return 'جوجل رفضت المفتاح (401). اتأكد إنه متنسوخ كامل، واستنى دقيقة بعد ما عملته وجرّب تاني. لو لسه بيرفض، اعمل مفتاح جديد من AI Studio.';
  if (status === 403) return 'المفتاح مش مسموح، أو الـAPI مقفول على المشروع (403).';
  if (status === 429) return 'وصلت حد الاستخدام المجاني. استنى دقيقة وجرّب تاني.';
  if (status === 404) return 'الموديل مش متاح للمفتاح ده.';
  if (status >= 500) return 'سيرفر جوجل مش متاح دلوقتي. جرّب بعد شوية.';
  return 'التحليل مشي غلط (' + status + ').';
}

/* مفتاح AI Studio ممكن يطلع من نوعين:
   - مفتاح عادي (AIza...) → x-goog-api-key
   - authorization key (AQ....) → بعض الحسابات بترفضه في الهيدر العادي،
     فبنجرب كذا طريقة توقيع ورا بعض بدل ما نوقف.
   الطرق: header → Bearer على نفس المسار → واجهة OpenAI المتوافقة. */
/* مفيش طلب يعلّق للأبد: كل نداء شبكة له سقف وقت */
function fetchWithTimeout(url, opts, ms) {
  return new Promise((resolve, reject) => {
    let done = false;
    let ctrl = null;
    try { if (typeof AbortController !== 'undefined') ctrl = new AbortController(); } catch (e) {}
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      const err = new Error('الطلب خد وقت طويل ومردش. جرّب تاني.');
      err.status = 0;
      reject(err);
    }, ms || 20000);
    const o = Object.assign({}, opts || {});
    if (ctrl) o.signal = ctrl.signal;
    fetch(url, o).then((res) => {
      if (done) return;
      done = true; clearTimeout(timer); resolve(res);
    }, (err) => {
      if (done) return;
      done = true; clearTimeout(timer); reject(err);
    });
  });
}

function aiRequestBody(data) {
  return JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: AI_PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: data } }] }],
    generationConfig: { temperature: 0.2 }
  });
}

function aiRequest(mode, model, key, data) {
  if (mode === 'openai') {
    return fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: [
          { type: 'text', text: AI_PROMPT },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } }
        ] }]
      })
    });
  }
  const headers = { 'Content-Type': 'application/json' };
  if (mode === 'bearer') headers['Authorization'] = 'Bearer ' + key;
  else headers['x-goog-api-key'] = key;
  return fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST', headers: headers, body: aiRequestBody(data)
  }, 20000);
}

function aiReplyText(mode, json) {
  if (mode === 'openai') {
    const c = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((part) => (part && part.text) || '').join('');
    return '';
  }
  const cand = json && json.candidates && json.candidates[0];
  if (!cand || !cand.content || !cand.content.parts) return '';
  return cand.content.parts.map((part) => part.text || '').join('');
}

function proxyErrorText(status, code, detail) {
  if (status === 413) return 'الصورة كبيرة على التحليل. جرّب صورة تانية.';
  if (status === 429) {
    if (code === 'burst') return 'استنى دقيقة وجرّب تاني.';
    if (code === 'daily_cap') return 'التحليل وصل حده النهاردة على التطبيق كله. جرّب بكرة، أو حط مفتاحك انت من الإعدادات.';
    if (code === 'ip_cap') return 'وصلت حد التحليل النهاردة. جرّب بكرة، أو حط مفتاحك انت من الإعدادات.';
    if (code === 'quota' || /quota/i.test(String(detail || ''))) return 'رصيد تحليل الصور خلص من جوجل. بيرجع لوحده بعد منتصف الليل بتوقيت المحيط الهادي (حوالي ١٠ الصبح بتوقيتك). عايزه شغال علطول؟ فعّل الدفع على مفتاح جوجل أو حط مفتاحك من الإعدادات.';
    return 'السيرفر مشغول دلوقتي — استنى دقيقة وجرّب تاني.';
  }
  if (status === 503) return 'التحليل مش متظبط على السيرفر لسه.';
  if (status === 400) return 'الصورة مش واضحة للموديل. جرّب صورة تانية.';
  if (status === 401 || status === 403) return 'السيرفر مش قادر يدخل على جوجل دلوقتي.';
  if (status === 504) return 'الموديل خد وقت أطول من المسموح — جرّب تاني، هيشتغل.';
  if (status === 502) return 'تحليل الصور بالـAI واقف دلوقتي (رصيد جوجل المجاني خلص والموديل التاني مش بيرد). استخدم «ابنِ وجبتك بنفسك» — بيحسب نفس السعرات والبروتين.';
  if (status >= 500) return 'سيرفر التحليل مش متاح دلوقتي. جرّب بعد شوية.';
  return aiErrorText(status);
}

/* التحليل من غير مفتاح المستخدم: الصورة بتروح للبروكسي بتاعنا،
   والبروكسي هو اللي بيكلم جوجل بالمفتاح المخزّن عنده. */
async function aiAnalyzeProxy(data) {
  let res;
  try {
    res = await fetchWithTimeout(aiProxy(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Key': AI_APP_KEY },
      body: JSON.stringify({ image: data })
    }, 95000);
  } catch (netErr) {
    const e = new Error('الطلب مش وصل للسيرفر. اتأكد من النت وجرّب تاني.');
    e.status = 0;
    throw e;
  }
  if (!res.ok) {
    let code = '', detail = '';
    try { const errJson = await res.json(); code = (errJson && errJson.error) || ''; detail = (errJson && errJson.detail) || ''; } catch (e2) {}
    const e = new Error(proxyErrorText(res.status, code, detail));
    e.status = res.status;
    throw e;
  }
  const json = await res.json();
  const parsed = parseJsonLoose(json && json.text);
  if (!parsed) throw new Error('مقدرتش أقرا رد الموديل. جرّب صورة أوضح.');
  if (json && json.model) { S.ai.model = json.model; save(); }
  return parsed;
}

async function aiAnalyze(blob) {
  const key = aiKey();
  if (!key && !aiProxy()) { const e = new Error('التحليل مش متاح'); e.status = 0; throw e; }
  const dataUrl = await blobToDataURL(blob);
  const data = String(dataUrl).split(',')[1] || '';
  if (!key) return aiAnalyzeProxy(data);
  try {
    return await aiAnalyzeKey(key, data);
  } catch (err) {
    // مفتاح المستخدم فشل (قديم/غلط/مقفول) → نكمّل بمفتاح السيرفر بدل ما نوقف
    if (aiProxy() && aiServer.ready) return aiAnalyzeProxy(data);
    throw err;
  }
}

async function aiAnalyzeKey(key, data) {
  const startedAt = Date.now();
  const models = [S.ai.model].filter(Boolean).concat(AI_MODELS.filter((m) => m !== S.ai.model));
  const modes = [S.ai.mode].filter(Boolean).concat(['header', 'bearer', 'openai'].filter((m) => m !== S.ai.mode));
  let lastStatus = 0, authStatus = 0;

  for (const mode of modes) {
    let authBlocked = false;
    for (const model of models) {
      if (Date.now() - startedAt > 45000) break;
      let res;
      try {
        res = await aiRequest(mode, model, key, data);
      } catch (netErr) {
        const e = new Error('الطلب مش وصل لجوجل. اتأكد من النت وجرّب تاني.');
        e.status = 0;
        throw e;
      }
      if (res.status === 404) { lastStatus = 404; continue; }        // الموديل مش موجود: جرّب اللي بعده
      if (!res.ok) {
        let apiMsg = '';
        try {
          const raw = await res.text();
          try { const j = JSON.parse(raw); apiMsg = (j && j.error && j.error.message) || raw; } catch (e2) { apiMsg = raw; }
        } catch (e3) {}
        // رفض بسبب نوع المفتاح (مفتاح AQ.) → جرّب طريقة توقيع تانية بدل ما نوقف
        const authish = /ACCESS_TOKEN|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|Invalid Auth key|invalid authentication credentials/i.test(apiMsg);
        if (res.status === 401 || res.status === 403 || (res.status === 400 && authish && key.indexOf('AQ.') === 0)) {
          lastStatus = res.status;
          authStatus = authStatus || res.status;
          authBlocked = true; break;
        }
        const e = new Error(aiErrorText(res.status));
        e.status = res.status;
        throw e;
      }
      const json = await res.json();
      const parsed = parseJsonLoose(aiReplyText(mode, json));
      if (!parsed) throw new Error('مقدرتش أقرا رد الموديل. جرّب صورة أوضح.');
      S.ai.model = model; S.ai.mode = mode; save();
      return parsed;
    }
    if (!authBlocked && lastStatus !== 404) break;
  }

  const finalStatus = (authStatus && key.indexOf('AQ.') === 0) ? authStatus : (lastStatus || 404);
  const e = new Error(aiErrorText(finalStatus));
  e.status = finalStatus;
  throw e;
}

function normalizeAnalysis(a) {
  const n = (v) => (isFinite(+v) ? Math.max(0, Math.round(+v)) : 0);
  const name = (a.name_ar || (a.items && a.items[0] && a.items[0].name_ar) || 'أكل').toString().trim().slice(0, 60);
  return {
    name: name || 'أكل',
    kcal: n(a.kcal), pro: n(a.protein), carb: n(a.carbs), fat: n(a.fat),
    isFood: a.is_food !== false,
    note: (a.note_ar || '').toString().trim().slice(0, 140)
  };
}

function findPhoto(id) {
  let entry = null, day = null;
  Object.keys(S.photos || {}).some((k) => {
    const hit = (S.photos[k] || []).find((p) => p.id === id);
    if (hit) { entry = hit; day = k; return true; }
    return false;
  });
  return { entry, day };
}

function addPhotoMeal(entry, day) {
  const list = S.logs[day] || (S.logs[day] = []);
  const uid = 'ai-' + entry.id;
  const item = {
    uid, fid: 'photo', name: entry.ai.name, portion: 'من صورة · ' + entry.t, qty: 1,
    kcal: entry.ai.kcal, pro: entry.ai.pro, carb: entry.ai.carb, fat: entry.ai.fat
  };
  const i = list.findIndex((x) => x.uid === uid);
  if (i >= 0) list[i] = item; else list.push(item);
  entry.foodUid = uid;
}

/* أول مرة بس: إفصاح واضح إن الصورة بتروح لجوجل، وبعد موافقة صريحة */
function openConsentSheet(id) {
  openSheet(
    '<h3>قبل ما نحلل الصورة</h3>' +
    '<p class="sub">الصورة بتتبعت لجوجل (Gemini) عشان يقرا الأكل والسعرات. على الخطة المجانية، جوجل ممكن تستخدم الصور دي لتحسين منتجاتها.</p>' +
    '<p class="note" style="margin:-4px 0 14px">لو مش موافق، الصورة بتتحفظ عادي في يومك من غير تحليل.</p>' +
    '<button class="btn primary block" data-action="ai-consent-ok" data-id="' + esc(id) + '">موافق، حلّل الصورة</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">مش دلوقت</button>'
  );
}

function aiAnalyzeGated(id, blob) {
  if (!isPremium()) { openPremiumRequired('تحليل الأكل بالـAI'); return; }
  if (!aiReady()) return;
  if (!(S.ai && S.ai.consent)) { openConsentSheet(id); return; }
  runAnalysis(id, blob);
}

async function runAnalysis(id, blob) {
  const found = findPhoto(id);
  const entry = found.entry;
  if (!entry) return;
  entry.pending = true; entry.error = ''; save(); render();
  try {
    const source = blob || (await PhotoStore.get(id));
    if (!source) throw new Error('الصورة مش موجودة على الجهاز');
    const a = normalizeAnalysis(await aiAnalyze(source));
    entry.ai = a; entry.pending = false; entry.error = '';
    if (a.isFood && a.kcal > 0) addPhotoMeal(entry, found.day);
    save(); render();
    toast('اتحلل: ' + a.name + ' · ' + num(a.kcal) + ' سعرة');
  } catch (e) {
    entry.pending = false;
    entry.error = (e && e.message) || 'التحليل فشل';
    save(); render();
    toast(entry.error.slice(0, 60));
  }
}

function photoCaption(p) {
  if (p.pending) return 'بيحلل…';
  if (p.ai) return p.ai.name + ' · ' + num(p.ai.kcal) + ' سعرة';
  if (p.error) return 'التحليل فشل';
  return '';
}

function aiPills(a) {
  return '<div class="macro-pills">' +
    '<div class="macro-pill"><b>' + num(a.kcal) + '</b><span>سعرة</span></div>' +
    '<div class="macro-pill"><b>' + num(a.pro) + '</b><span>بروتين</span></div>' +
    '<div class="macro-pill"><b>' + num(a.carb) + '</b><span>كارب</span></div>' +
    '<div class="macro-pill"><b>' + num(a.fat) + '</b><span>دهون</span></div>' +
  '</div>';
}

function openAiSheet() {
  if (!isPremium()) { openPremiumRequired('تحليل الأكل بالـAI'); return; }
  const key = aiKey();
  openSheet(
    '<h3>تحليل الأكل بالـAI</h3>' +
    '<p class="sub">' + (aiReady()
      ? 'التحليل شغال من غير أي مفتاح. الصورة بتروح لسيرفرنا الصغير، وهو بيكلم جوجل (Gemini) ويرجّع اسم الأكل والسعرات والبروتين، ويتحفظوا في يومك.'
      : (aiState() === 'wait'
        ? 'التحليل لسه مش متفعّل — المفتاح بيتظبط على السيرفر. تحت تقدر تحط مفتاحك انت وتشتغل بيه على طول.'
        : 'الصورة بتتبعت لجوجل (Gemini) ويرجع اسم الأكل والسعرات والبروتين، ويتحفظوا في يومك.')) + '</p>' +
    '<div class="field"><label>مفتاح Gemini API (اختياري)</label>' +
      '<input id="aiKeyInput" type="text" dir="ltr" autocomplete="off" spellcheck="false" placeholder="AIza..." value="' + esc(key) + '"></div>' +
    '<p class="note" style="margin:-4px 0 14px">تجيب المفتاح مجانًا من ' +
      '<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:var(--acc);font-weight:700">Google AI Studio</a>' +
      ' — من غير بطاقة. الخطة المجانية كفاية للاستخدام الشخصي.</p>' +
    '<p class="note" style="margin:-6px 0 14px">' + (aiProxy()
      ? 'مش محتاج تحط حاجة. الخانة دي اختيارية لو عايز تستخدم مفتاحك انت بدل مفتاح التطبيق.'
      : 'المفتاح اللي بيبدأ بـ AQ. مقبول عادي. لو ظهر خطأ 401 جرّب تعمل مفتاح جديد من نفس الصفحة.') + '</p>' +
    '<button class="btn primary block" data-action="ai-save">احفظ المفتاح</button>' +
    (key ? '<div style="height:10px"></div><button class="btn ghost block" data-action="ai-clear">امسح المفتاح</button>' : '') +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>' +
    '<p class="note" style="margin-top:14px">الموديل: ' + esc((S.ai && S.ai.model) || AI_MODELS[0]) +
      '. لو التحليل رجّع أرقام بعيدة، عدّلها من سجل الأكل.</p>'
  );
}

/* ------------------------- التخزين ------------------------- */
const defaultState = () => ({
  profile: null,
  account: { premium: false, name: '', since: 0 },
  program: 'upperlower',
  days: { arnold: 0, upperlower: 0, ppl: 0 },
  logs: {},
  sets: {},
  photos: {},
  body: [],
  shots: [],
  ai: { key: '', model: '', mode: '', consent: false },
  ui: { tab: 'home', foodCat: 'الكل', query: '', entered: false },
  site: null
});

let S = load();

function load() {
  try {
    const raw = localStorage.getItem(stateKey());
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return Object.assign(defaultState(), parsed, { ui: Object.assign(defaultState().ui, parsed.ui || {}) });
  } catch (e) {
    return defaultState();
  }
}
function save() {
  try { localStorage.setItem(stateKey(), JSON.stringify(S)); } catch (e) { /* مساحة ممتلئة */ }
  scheduleSync();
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

/* ============================================================
   الحساب والبريميم — ديمو
   ⚠️ مهم: اليوزر والباسورد مكتوبين هنا في الكود، والحالة كلها
   client-side في localStorage. ده mock للعرض بس — مش حماية حقيقية.
   أي حد يفتح الكود أو الـDevTools يقدر يفعّل البريميم لوحده.
   الحماية الحقيقية بتحتاج سيرفر يتحقق من الحساب.
   ============================================================ */
const SESSION_KEY = 'tamreen.session';
/* الجلسة في الذاكرة بس: كل مرة حد يفتح الموقع أو يعمل ريفريش، لازم يدخل تاني.
   مفيش توكن بيتحفظ على الجهاز، فمفيش حد بيعدي شاشة الدخول بجلسة قديمة. */
let MEM_SESSION = null;
try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* مفيش تخزين */ }
function session() { return MEM_SESSION; }
function setSession(s) {
  MEM_SESSION = s ? s : null;
  const nu = (s && s.u) || '';
  if (nu !== CUR_U) { CUR_U = nu; try { PhotoStore.reset(); } catch (e) {} }
  try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* مفيش تخزين */ }
}
const LOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>';

function account() {
  const s = session();
  return { premium: isPremium(), name: accountName(), since: (s && s.since) || 0, u: (s && s.u) || '' };
}
function isPremium() {
  const s = session();
  if (!s || s.tier !== 'premium') return false;
  if (s.expires) { const t = new Date(s.expires).getTime(); if (t && t < Date.now()) return false; }
  return true;
}
function accountName() { const s = session(); return (s && (s.name || s.u)) || (S.profile && S.profile.name) || 'حسابك'; }

/* ------------------- الاتصال بالسيرفر (الحسابات) ------------------- */
function apiHeaders() {
  const s = session();
  const h = { 'Content-Type': 'application/json', 'X-App-Key': AI_APP_KEY };
  if (s && s.token) h['Authorization'] = 'Bearer ' + s.token;
  return h;
}
async function apiCall(path, opts) {
  const res = await fetchWithTimeout(aiProxy() + path, Object.assign({ headers: apiHeaders() }, opts || {}), 15000);
  let j = null;
  try { j = await res.json(); } catch (e) {}
  if (!res.ok || !j || j.ok === false) {
    const e = new Error((j && j.error) || ('http' + res.status));
    e.code = (j && j.error) || ('http' + res.status);
    throw e;
  }
  return j;
}
/* ------------------------- تبليغ الأخطاء الحقيقية ------------------------- */
const ERR_SENT = {};
function reportError(kind, msg, extra, frame) {
  try {
    const m = String(msg || '').slice(0, 300);
    if (!m) return;
    const k = kind + '|' + m;
    if (ERR_SENT[k]) return;
    ERR_SENT[k] = 1;
    const payload = {
      kind: kind,
      msg: m,
      page: (location.pathname + (location.hash || '')).slice(0, 80),
      ua: String(navigator.userAgent || '').slice(0, 120)
    };
    if (extra) payload.extra = String(extra).slice(0, 120);
    if (frame) payload.msg = (payload.msg + ' @ ' + String(frame)).slice(0, 300);
    fetchWithTimeout(AI_PROXY + '/api/err', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify(payload)
    }, 8000).catch(function () {});
  } catch (e) {}
}
window.addEventListener('error', function (e) {
  const t = e && e.target;
  if (t && t.tagName === 'IMG') { reportError('img', 'failed to load: ' + (t.currentSrc || t.src || '')); return; }
  const st = (e && e.error && e.error.stack) ? String(e.error.stack).split('\n')[1] : '';
  reportError('error', (e && e.message) || 'unknown', e && e.filename ? e.filename + ':' + e.lineno : '', st || (e && e.filename ? e.filename + ':' + e.lineno : ''));
});
window.addEventListener('unhandledrejection', function (e) {
  const r = e && e.reason;
  const st2 = (r && r.stack) ? String(r.stack).split('\n')[1] : '';
  reportError('promise', (r && (r.message || r.code)) || String(r || 'unknown'), '', st2);
});

/* اللي بيتحفظ على السيرفر: كل حاجة ما عدا الصور (بتفضل على الجهاز) */
function syncPayload() {
  const c = JSON.parse(JSON.stringify(S));
  delete c.photos;
  c.ai = { model: (S.ai && S.ai.model) || '', mode: (S.ai && S.ai.mode) || '', consent: !!(S.ai && S.ai.consent) };
  return c;
}
function applyServerUser(u) {
  if (u) { S.email = u.email || ''; }
  if (u && u.data) {
    const ui = S.ui;
    S = Object.assign(defaultState(), u.data);
    S.ui = Object.assign(defaultState().ui, ui || {});
  }
  S.photos = S.photos || {};
}
let syncTimer = null;
function scheduleSync() {
  const s = session();
  if (!s || !s.token) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    apiCall('/api/save', { method: 'POST', body: JSON.stringify({ data: syncPayload() }) }).catch(() => {});
  }, 2000);
}
async function bootSession() {
  const s = session();
  if (!s || !s.token) return;
  try {
    const res = await apiCall('/api/load', { method: 'GET' });
    if (res && res.user) {
      setSession(Object.assign({}, s, { u: res.user.u, name: res.user.name, tier: res.user.tier || 'free', owner: !!res.user.owner, expires: res.user.expires || '' }));
      applyServerUser(res.user);
      save(); render();
    }
  } catch (e) {
    if (e.code === 'auth' || e.code === 'http401') { killRest(); wipeLocalState(); setSession(null); S = defaultState(); render(); toast('الجلسة خلصت — ادخل تاني'); }
  }
}

/* ------------------------- الحسابات ------------------------- */
function targets(profile) {
  if (!profile) return null;
  const w = +profile.weight || 0, h = +profile.height || 0, age = +profile.age || 25;
  const bmr = 10 * w + 6.25 * h - 5 * age + (profile.sex === 'f' ? -161 : 5);   // Mifflin-St Jeor — حسب الجنس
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
function setEntry(v) { return (v && typeof v === 'object') ? v : null; }

/* آخر مرة عملت فيها التمرين ده (قبل النهاردة) */
function lastSetFor(programKey, dayIdx, ei) {
  const today = todayKey();
  /* بندوّر من الأحدث للأقدم — والنهاردة كمان — عشان وزن المجموعة يبدأ من آخر وزن لعبته */
  const days = Object.keys(S.sets || {}).filter((d) => d <= today).sort().reverse();
  for (const d of days) {
    const rec = S.sets[d] || {};
    for (let si = 9; si >= 0; si--) {
      const v = setEntry(rec[programKey + ':' + dayIdx + ':' + ei + ':' + si]);
      if (v && v.kg) return Object.assign({ date: d }, v);
    }
  }
  return null;
}
/* أفضل مجموعة في يوم معيّن */
function topSetOn(dateKey, programKey, dayIdx, ei) {
  const rec = S.sets[dateKey] || {};
  let best = null;
  for (let si = 0; si < 10; si++) {
    const v = setEntry(rec[programKey + ':' + dayIdx + ':' + ei + ':' + si]);
    if (v && v.kg && (!best || v.kg > best.kg)) best = v;
  }
  return best;
}

/* ------------------------- مؤقت الراحة ------------------------- */
let rest = { until: 0, name: '' };
let restTick = null;
function startRest(sec, name) {
  rest = { until: Date.now() + sec * 1000, name: name || '' };
  drawRest();
  if (!restTick) restTick = setInterval(drawRest, 500);
}
function stopRest() { rest = { until: 0, name: '' }; drawRest(); }
/* إيقاف نهائي: بيشيل الشريط من الشاشة وبيوقف التايمر — بيستخدم مع الخروج/مسح الحساب */
function killRest() {
  rest = { until: 0, name: '' };
  if (restTick) { clearInterval(restTick); restTick = null; }
  const bar = el('restBar');
  if (bar) bar.remove();
}
function drawRest() {
  if (!session()) { killRest(); return; }   // مفيش حساب: مفيش مؤقت
  let bar = el('restBar');
  const left = Math.max(0, Math.round((rest.until - Date.now()) / 1000));
  if (!rest.until || left <= 0) {
    if (rest.until) {
      rest.until = 0;
      try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch (e) {}
    }
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'restBar';
    bar.className = 'rest-bar';
    document.body.appendChild(bar);
  }
  bar.innerHTML = '<div class="rest-in"><b>' + left + '</b><span>' + (rest.name ? esc(rest.name) : 'راحة') + '</span></div>' +
    '<div class="rest-acts"><button data-action="rest-add">+١٥</button><button data-action="rest-skip">تخطي</button></div>';
}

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

/* فتح صفحة تانية في تاب جديد — عشان الجلسة متضيعش لما ترجع للتطبيق */
function openInTab(url) {
  let w = null;
  try { w = window.open(url, '_blank'); } catch (e) { w = null; }
  if (w) { try { w.opener = null; } catch (e) {} } else { location.href = url; }
}

let toastTimer = null;
function toast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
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
  if (!session()) {
    // بوابة إجبارية: صفحة تعريف الأول، وبعدها الحساب
    document.body.classList.add('locked');
    if (!(S.ui && S.ui.seen)) {
      document.body.classList.add('landing');
      const tb0 = el('tabbar'); if (tb0) tb0.hidden = true;
      const pa0 = el('btnAnatomy'); if (pa0) pa0.style.display = 'none';
      const pb0 = el('btnProfile'); if (pb0) pb0.style.display = 'none';
      view.innerHTML = viewLanding();
      initLanding();
      return;
    }
    document.body.classList.remove('landing');
    const tb = el('tabbar'); if (tb) tb.hidden = true;
    const pa = el('btnAnatomy'); if (pa) pa.style.display = 'none';
    const pb = el('btnProfile'); if (pb) pb.style.display = 'none';
    const bs = el('brandSub'); if (bs) bs.textContent = 'حسابك يبدأ من هنا';
    if (pendingVerify) {
      const bs2 = el('brandSub'); if (bs2) bs2.textContent = 'خطوة واحدة كمان';
      view.innerHTML = viewVerify();
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('is-active'));
      return;
    }
    view.innerHTML = viewAuth();
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('is-active'));
    return;
  }
  document.body.classList.remove('locked');
  document.body.classList.remove('landing');
  if ((tab === 'dash' || tab === 'user' || tab === 'users' || tab === 'backups') && !(session() || {}).owner) { S.ui.tab = 'home'; save(); }
  const tb2 = el('tabbar'); if (tb2) tb2.hidden = false;
  const pa2 = el('btnAnatomy'); if (pa2) pa2.style.display = '';
  const pb2 = el('btnProfile'); if (pb2) pb2.style.display = '';
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
  if (tab === 'dash') view.innerHTML = viewDashboard();
  else if (tab === 'backups') view.innerHTML = viewBackups();
  else if (tab === 'users') view.innerHTML = viewUsers();
  else if (tab === 'user') view.innerHTML = viewUser();
  else if (tab === 'home') view.innerHTML = viewHome();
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
  if (sub) {
    const goalWord = S.profile ? (S.profile.goal === 'cut' ? 'تنشيف' : S.profile.goal === 'maintain' ? 'ثبات' : 'تضخيم') : '';
    const nm = (S.profile && S.profile.name) || (isPremium() ? accountName() : '');
    sub.textContent = isPremium()
      ? (nm ? nm + ' · بريميم ⭐' : 'بريميم ⭐')
      : (nm ? nm + ' · ' + goalWord : 'برنامجك وأكلك');
  }
  paintPhotos();
  const lock = el('anatomyLock');
  if (lock) lock.hidden = isPremium();
  save();
  paintPhotos();
}

/* فيديو صفحة التعريف: مبيتحملش غير لما يقرب من الشاشة، وبيشتغل صامت،
   ولما حد يدوس عليه بيفتح بالصوت مع أزرار التحكم. */
let heroVideoIO = null;
function initHeroVideo() {
  const v = document.getElementById('heroVid');
  if (!v || v.dataset.wired) return;
  v.dataset.wired = '1';
  wireVideoFallback(v);
  const load = () => {
    if (!v.getAttribute('src') && v.dataset.src) { v.setAttribute('src', v.dataset.src); v.load(); }
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  };
  if (!('IntersectionObserver' in window)) { load(); return; }
  if (heroVideoIO) { try { heroVideoIO.disconnect(); } catch (e) {} }
  heroVideoIO = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) load();
      else { try { v.pause(); } catch (err) {} }   // برة الشاشة: وقّفه (بطارية وبيانات)
    });
  }, { rootMargin: '250px 0px' });
  heroVideoIO.observe(v);
}
/* حركة خفيفة عند السكرول + عدّاد الأرقام */
function countUp(scope) {
  const items = scope.querySelectorAll('[data-count]');
  for (let i = 0; i < items.length; i++) {
    (function (el) {
      const to = Number(el.dataset.count) || 0;
      if (!to) { el.textContent = '0'; return; }
      const t0 = performance.now(), dur = 900;
      const tick = (t) => {
        const k = Math.min(1, (t - t0) / dur);
        el.textContent = num(Math.round(to * (1 - Math.pow(1 - k, 3))));
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })(items[i]);
  }
}
let landIO = null;
function initLanding() {
  initHeroVideo();
  initHeroScroll();
  initTypeReveal();
  initDust();
  initMicro();
  paintDemo();
  const els = document.querySelectorAll('.land .rv');
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!('IntersectionObserver' in window) || calm) {
    for (let i = 0; i < els.length; i++) { els[i].classList.add('in'); }
    for (let i = 0; i < els.length; i++) { if (els[i].classList.contains('land-stats')) countUp(els[i]); }
    return;
  }
  if (landIO) { try { landIO.disconnect(); } catch (e) {} }
  landIO = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add('in');
      if (e.target.classList.contains('land-stats')) countUp(e.target);   // كل مرة يدخل الشاشة يعد تاني
      else { try { landIO.unobserve(e.target); } catch (err) {} }
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.12 });
  for (let i = 0; i < els.length; i++) landIO.observe(els[i]);
}
/* فيديو الشرح: بيتحمّل من gym-media (بيدعم HTTP Range — من غيره سفاري على iOS
   بيرفض يشغّل الفيديو)، ولو حصل خطأ بيرجع للملف المحلي. */
const VIDEO_SRC = 'https://gym-media.yossefgg6688.workers.dev/explainer.mp4';
const VIDEO_FALLBACK = './video/explainer.mp4';
function wireVideoFallback(v) {
  if (!v || v.dataset.fbWired) return;
  v.dataset.fbWired = '1';
  v.addEventListener('error', () => {
    if (v.getAttribute('src') !== VIDEO_FALLBACK) { v.setAttribute('src', VIDEO_FALLBACK); try { v.load(); } catch (e) {} }
  });
}
function openHeroVideo() {
  openSheet(
    '<h3>شرح التطبيق</h3>' +
    '<p class="sub">دقيقة و٢٠ ثانية — من التسجيل لأول تمرين، بالصوت.</p>' +
    '<video class="hero-video-full" src="' + VIDEO_SRC + '" poster="./video/poster.jpg" controls playsinline preload="none" webkit-playsinline></video>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
  const v = document.querySelector('.hero-video-full');
  if (v) {
    wireVideoFallback(v);
    /* preload=none: بنحمّل ونشغّل بس لما الشيت يفتح، ولو iOS رفض الأوتوبلاي المستخدم بيدوس play */
    try { v.load(); } catch (e) {}
    const p = v.play(); if (p && p.catch) p.catch(() => {});
  }
}

function daysLeft(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (!ms) return null;
  return Math.ceil(ms / 86400000);
}
function renewBanner() {
  if (!isPremium()) return '';
  const dl = daysLeft((session() || {}).expires);
  if (dl === null || dl > 3) return '';
  const txt = dl <= 0 ? 'اشتراكك خلص النهاردة' : dl === 1 ? 'اشتراكك بيخلص بكرة' : dl === 2 ? 'اشتراكك بيخلص بعد يومين' : 'اشتراكك بيخلص بعد ' + dl + ' أيام';
  return '<div class="renew-bar"><div><b>' + txt + '</b><span>جدد دلوقتي وافضل شغال من غير ما تقف</span></div>' +
    '<button class="btn primary sm" data-action="open-premium-form">جدد</button></div>';
}
function viewHome() {
  if (!S.profile) return viewWelcome();
  const tg = targets(S.profile);
  const t = dayTotals(todayKey());
  const pct = tg.kcal ? Math.round((t.kcal / tg.kcal) * 100) : 0;
  const prog = PROGRAMS[S.program];
  const dayIdx = dayIndex();
  const day = prog.days[dayIdx];
  const dp = dayProgress(S.program, dayIdx, todayKey());
  const meals = logOf(todayKey()).slice(-3).reverse();

  return renewBanner() + '' +
  '<section class="hero">' +
    '<div class="hero-top">' +
      '<div class="greet">أهلاً يا ' + esc(S.profile.name || (isPremium() ? accountName() : 'بطل')) + '<strong>' + (pct >= 100 ? 'وصلت هدف النهاردة 💪' : 'فاضل ' + num(Math.max(0, tg.kcal - t.kcal)) + ' سعرة') + '</strong></div>' +
      '<div class="hero-tags">' +
        (isPremium() ? '<span class="pill-premium">⭐ بريميم</span>' : '') +
        '<span class="goal-tag">' + (S.profile.goal === 'cut' ? 'تنشيف' : S.profile.goal === 'maintain' ? 'ثبات' : 'تضخيم') + '</span>' +
      '</div>' +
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
    '</div>' +
    '<div class="hero-actions" style="margin-top:10px">' +
      '<button class="btn block" data-action="open-photo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5h3l1.4-2h9.2l1.4 2h3v10.5H3z"/><circle cx="12" cy="13.5" r="3.2"/></svg>صوّر أكلك</button>' +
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

  (photosOf(todayKey()).length ? photoSection() : '') +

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
    '<div class="card ai-card' + (isPremium() ? '' : ' is-locked') + '" data-action="open-ai">' +
      '<div class="ai-badge">AI</div>' +
      '<div class="ai-txt"><b>' + (!isPremium() ? 'تحليل الأكل بالـAI' : (aiReady() ? 'تحليل الأكل بالـAI مفعّل' : (aiState() === 'wait' ? 'تحليل الأكل بالـAI — لسه مش متفعّل' : 'تحليل الأكل بالـAI'))) + '</b>' +
        '<span>' + (!isPremium() ? 'محتاج حساب بريميم' : (aiReady() ? 'كل صورة بتتحلل لوحدها وبتتسجل في يومك — من غير أي مفتاح.' : (aiState() === 'wait' ? 'بيتظبط على السيرفر. جرّب بعد شوية.' : 'التحليل مش متاح دلوقتي.'))) + '</span></div>' +
      (isPremium() ? '<span class="chev">‹</span>' : '<span class="acct-lock">' + LOCK_SVG + '</span>') +
    '</div>' +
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

/* رقم اليوم المختار — لو البرنامج اتغير عدد أيامه (زي ما شيلنا سفلي ٢)
   منرجّع لأول يوم بدل ما الشاشة تبوظ */
function dayIndex() {
  const prog = PROGRAMS[S.program];
  const n = (prog && prog.days) ? prog.days.length : 0;
  if (!n) return 0;
  let i = parseInt(S.days[S.program], 10);
  if (!(i >= 0) || i >= n) { i = 0; S.days[S.program] = 0; }
  return i;
}

function viewWorkout() {
  const prog = PROGRAMS[S.program];
  const dayIdx = dayIndex();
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
      const rec = setEntry(sets[key]);
      return '<button class="set' + (sets[key] ? ' done' : '') + '" data-action="open-set" data-key="' + key + '" data-n="' + esc(ex.n) + '" data-ei="' + ei + '" data-reps="' + esc(ex.r) + '">' +
        (si + 1) + (rec && rec.kg ? '<i>' + rec.kg + '</i>' : '') + '</button>';
    }).join('');
    const allDone = Array.from({ length: ex.s }, (_, si) => sets[S.program + ':' + dayIdx + ':' + ei + ':' + si]).every(Boolean);
    const meta = ex.r === 'للفشل' ? ex.s + ' مجموعات للفشل العضلي' : ex.s + ' مجموعات × ' + ex.r + ' تكرار';
    const last = lastSetFor(S.program, dayIdx, ei);
    const lastLine = last ? '<div class="ex-last">آخر مرة: ' + last.kg + ' كجم × ' + last.reps + '</div>' : '';
    const media = ex.v
      ? '<div class="ex-media" data-action="play-ex" data-v="' + ex.v + '">' +
          '<img src="https://i.ytimg.com/vi/' + ex.v + '/mqdefault.jpg" alt="شرح ' + esc(ex.n) + '" loading="lazy">' +
          '<span class="ex-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg></span>' +
          '<span class="ex-vid-badge">فيديو شرح</span>' +
        '</div>'
      : '';
    return '<div class="ex-item' + (allDone ? ' ex-done' : '') + '">' +
      '<div class="ex-top"><div><div class="ex-name">' + esc(ex.n) + '</div>' +
      '<div class="ex-meta">' + meta + '</div>' + lastLine + '</div></div>' +
      media +
      (ex.tip ? '<p class="ex-tip">' + esc(ex.tip) + '</p>' : '') +
      '<div class="sets">' + pills + '</div>' +
      '<div class="ex-forms"><button class="ex-form" data-action="form-check" data-n="' + esc(ex.n) + '">📷 صورة</button>' +
      '<button class="ex-form ex-form-vid" data-action="form-video" data-n="' + esc(ex.n) + '">🎥 فيديو</button></div></div>';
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

/* ------------------------- خطة الأكل حسب الهدف ------------------------- */
const MEAL_PLAN = [
  { name: 'الفطار', share: 0.25, cats: ['ألبان', 'نشويات', 'فاكهة'] },
  { name: 'الغدا', share: 0.35, cats: ['بروتين', 'نشويات', 'مصري'] },
  { name: 'العشا', share: 0.28, cats: ['بروتين', 'ألبان', 'فاكهة'] },
  { name: 'سناك', share: 0.12, cats: ['فاكهة', 'ألبان'] }
];
function foodById(id) { return FOODS.find((f) => f.id === id) || null; }
function planPick(cat, seed, used) {
  const list = FOODS.filter((f) => f.cat === cat && used.indexOf(f.id) === -1 &&
    !/مقلي|مقلية|محمر/.test(f.n));
  if (!list.length) return null;
  return list[Math.abs(seed) % list.length];
}
function buildPlan(seed) {
  const tg = targets(S.profile);
  if (!tg) return null;
  const used = [];
  let sd = seed || 1;
  const meals = MEAL_PLAN.map((m, mi) => {
    const items = [];
    let kcal = 0;
    m.cats.forEach((cat, ci) => {
      const f = planPick(cat, sd + mi * 5 + ci * 3, used);
      if (!f) return;
      used.push(f.id);
      items.push({ id: f.id, qty: 1 });
      kcal += f.kcal;
    });
    const want = tg.kcal * m.share;
    if (items.length) {
      let idx = items.findIndex((it) => {
        const f = foodById(it.id);
        return f && (f.cat === 'نشويات' || f.cat === 'مصري');
      });
      if (idx < 0) idx = 0;
      const f0 = foodById(items[idx].id);
      const gap = want - kcal;
      if (f0 && gap > 40) {
        const extra = Math.min(1.5, Math.round((gap / f0.kcal) * 2) / 2);
        items[idx].qty = Math.max(0.5, Math.round((1 + extra) * 2) / 2);
      }
      const after = items.reduce((a, it) => { const f = foodById(it.id); return a + (f ? f.kcal * it.qty : 0); }, 0);
      if (want - after > 220) {
        const f2 = planPick('نشويات', sd + mi * 11 + 4, used);
        if (f2) { used.push(f2.id); items.push({ id: f2.id, qty: 1 }); }
      }
    }
    return { name: m.name, items: items };
  });
  // نرفّع البروتين لو الخطة بعيدة عن الهدف (أهم رقم في التمرين)
  const protOf = () => meals.reduce((a, m) => a + m.items.reduce((b, it) => {
    const f = foodById(it.id);
    return b + (f ? f.pro * it.qty : 0);
  }, 0), 0);
  let prot = protOf();
  if (prot < tg.pro * 0.9) {
    [1, 2, 0].forEach((mi) => {
      const m = meals[mi];
      if (!m) return;
      const it = m.items.find((x) => { const f = foodById(x.id); return f && f.cat === 'بروتين'; });
      if (!it) return;
      const f = foodById(it.id);
      const need = tg.pro * 0.95 - prot;
      if (need <= 0 || !f || !f.pro) return;
      const add = Math.min(1, Math.round((need / f.pro) * 2) / 2);
      if (add > 0) { it.qty = Math.round((it.qty + add) * 2) / 2; prot += f.pro * add; }
    });
  }
  return { d: todayKey(), seed: sd, meals: meals };
}
function planOf() {
  if (!S.plan || S.plan.d !== todayKey()) S.plan = buildPlan(Math.floor(Math.random() * 900) + 100);
  return S.plan;
}
function planTotals(plan) {
  const t = { kcal: 0, pro: 0, carb: 0, fat: 0 };
  (plan ? plan.meals : []).forEach((m) => m.items.forEach((it) => {
    const f = foodById(it.id);
    if (!f) return;
    t.kcal += f.kcal * it.qty; t.pro += f.pro * it.qty; t.carb += f.carb * it.qty; t.fat += f.fat * it.qty;
  }));
  return t;
}
function mealPlanSection() {
  const tg = targets(S.profile);
  if (!tg) {
    return '<section class="section"><div class="card photo-empty"><b>خطة الأكل</b><span>كمّل بياناتك (الوزن والطول والهدف) عشان نعمللك خطة أكل مناسبة.</span>' +
      '<div style="height:10px"></div><button class="btn sm" data-action="edit-profile">كمّل بياناتك</button></div></section>';
  }
  const plan = planOf();
  const tot = planTotals(plan);
  const diff = Math.round(tot.kcal - tg.kcal);
  const rows = plan.meals.map((m, mi) => {
    const lines = m.items.map((it) => {
      const f = foodById(it.id);
      if (!f) return '';
      return '<div class="mp-item"><span>' + esc(f.n) + ' · ' + esc(f.p) + (it.qty !== 1 ? ' × ' + it.qty : '') + '</span>' +
        '<b>' + num(f.kcal * it.qty) + '</b></div>';
    }).join('');
    const mk = m.items.reduce((a, it) => { const f = foodById(it.id); return a + (f ? f.kcal * it.qty : 0); }, 0);
    const mp = m.items.reduce((a, it) => { const f = foodById(it.id); return a + (f ? f.pro * it.qty : 0); }, 0);
    return '<div class="mp-meal">' +
      '<div class="mp-head"><b>' + esc(m.name) + '</b><span>' + num(mk) + ' سعرة · ' + num(mp) + ' جم بروتين</span>' +
        '<button class="link" data-action="plan-add-meal" data-i="' + mi + '">أضف</button></div>' +
      lines +
    '</div>';
  }).join('');
  return '<section class="section">' +
    '<div class="section-head"><h2>خطة أكل النهاردة</h2>' +
      '<button class="link" data-action="plan-new">خطة تانية</button></div>' +
    '<div class="card">' +
      '<div class="mp-sum"><b>' + num(tot.kcal) + '</b><span>من ' + num(tg.kcal) + ' سعرة</span>' +
        '<span class="delta ' + (Math.abs(diff) <= 150 ? 'up' : 'same') + '">' + (Math.abs(diff) <= 25 ? 'مظبوط على هدفك' : (diff < 0 ? 'فاضل ' + num(-diff) : 'زيادة ' + num(diff))) + '</span></div>' +
      '<div class="mp-macros">بروتين ' + num(tot.pro) + ' / ' + num(tg.pro) + ' جم · كارب ' + num(tot.carb) + ' جم · دهون ' + num(tot.fat) + ' جم</div>' +
      rows +
      '<button class="btn ghost block" data-action="plan-add-all" style="margin-top:12px">أضف الخطة كلها لسجل النهاردة</button>' +
    '</div>' +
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

  return '<section class="section"><button class="btn ghost block" data-action="open-builder">🍽️ ابنِ وجبتك بنفسك — من غير تحليل</button></section>' +
  mealPlanSection() + '<section class="section">' +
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
  '</section>' +

  photoSection();
}

/* ------------------------- الوزن وصور التقدم ------------------------- */
function bodyList() { return (S.body || []).slice().sort((a, b) => (a.d < b.d ? -1 : 1)); }
function lastWeight() {
  const l = bodyList();
  if (l.length) return l[l.length - 1];
  return S.profile && S.profile.weight ? { d: '', kg: +S.profile.weight } : null;
}
function shotList() { return (S.shots || []).slice().sort((a, b) => (a.d < b.d ? 1 : -1)); }
function shotsOn(d) { return (S.shots || []).filter((x) => x.d === d); }
function dayNameOf(progKey, idx) {
  const p = PROGRAMS[progKey];
  return (p && p.days[idx] && p.days[idx].name) || '';
}
function workoutDaysList() {
  const out = [];
  Object.keys(S.sets || {}).sort().reverse().forEach((d) => {
    const rec = S.sets[d] || {};
    let count = 0, vol = 0;
    const tags = {};
    Object.keys(rec).forEach((k) => {
      const v = setEntry(rec[k]);
      if (!v) return;
      count++;
      vol += (v.kg || 0) * (v.reps || 0);
      const parts = k.split(':');
      const tag = (PROGRAMS[parts[0]] ? PROGRAMS[parts[0]].short : parts[0]) + ' · ' + dayNameOf(parts[0], +parts[1]);
      tags[tag] = (tags[tag] || 0) + 1;
    });
    if (count) out.push({ d: d, count: count, vol: Math.round(vol), tags: Object.keys(tags) });
  });
  return out;
}

let pendingWeight = null;
function openWeightSheet() {
  const lw = lastWeight();
  pendingWeight = lw ? lw.kg : 70;
  drawWeightSheet();
}
function drawWeightSheet() {
  const l = bodyList();
  const prev = l.length ? l[l.length - 1] : null;
  openSheet(
    '<h3>وزنك النهاردة</h3>' +
    '<p class="sub">سجّل وزنك كل أسبوع — بنرسملك الخط عشان تشوف الاتجاه.</p>' +
    '<div class="stepper"><span>الوزن (كجم)</span><div class="step-ctl">' +
      '<button data-action="w-down">−</button><b id="wVal">' + pendingWeight + '</b><button data-action="w-up">+</button></div></div>' +
    (prev ? '<p class="note">آخر تسجيل: ' + prev.kg + ' كجم' + (prev.d ? ' · ' + prev.d : '') + '</p>' : '') +
    '<button class="btn primary block" data-action="confirm-weight">احفظ الوزن</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

function openShotSheet() {
  openSheet(
    '<h3>صورة تقدم</h3>' +
    '<p class="sub">صوّر نفسك بنفس الوضعية كل أسبوع — الفرق بيبان في الصور أكتر من المراية.</p>' +
    '<button class="btn primary block" data-action="shot-kind" data-kind="أمامي">أمامي</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="shot-kind" data-kind="جانبي">جانبي</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="shot-kind" data-kind="خلفي">خلفي</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

let shotKind = 'أمامي';
function pickShotFile(kind) {
  shotKind = kind || 'أمامي';
  let inp = el('shotInput');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.id = 'shotInput';
    inp.setAttribute('aria-hidden', 'true');
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.value = '';
      if (f) saveShot(f, shotKind);
    });
    document.body.appendChild(inp);
  }
  inp.click();
}
async function saveShot(file, kind) {
  const id = 'prog-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const entry = { id: id, d: todayKey(), kind: kind || 'أمامي', t: hhmm(new Date()) };
  let stored = false;
  try {
    const blob = await shrinkImage(file, 900, 0.75);
    await PhotoStore.put(id, blob);
    stored = true;
  } catch (e) { stored = false; }
  if (!stored) {
    try { entry.d2 = await blobToDataURL(await shrinkImage(file, 520, 0.6)); }
    catch (e2) { toast('مقدرتش أقرا الصورة، جرّب تاني'); return; }
  }
  S.shots.push(entry);
  save(); closeSheet(); render();
  toast('صورة التقدم اتحفظت ✓');
}

function openShotViewer(id) {
  const e = (S.shots || []).find((x) => x.id === id);
  if (!e) return;
  openSheet(
    '<h3>صورة ' + esc(e.kind || '') + '</h3>' +
    '<p class="sub">' + esc(e.d) + (e.t ? ' · ' + esc(e.t) : '') + '</p>' +
    '<div class="shot-view"><img alt="صورة تقدم" data-shot-id="' + e.id + '"' + (e.d2 ? ' src="' + e.d2 + '" data-loaded="1"' : '') + '></div>' +
    '<div style="height:12px"></div>' +
    '<button class="btn ghost block" data-action="del-shot" data-id="' + e.id + '">امسح الصورة</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
  paintPhotos();
}

function weightCard() {
  const l = bodyList();
  const lw = lastWeight();
  const first = l.length ? l[0] : null;
  const diff = l.length > 1 ? Math.round((lw.kg - first.kg) * 10) / 10 : 0;
  const vals = l.slice(-8);
  const max = vals.length ? Math.max.apply(null, vals.map((x) => x.kg)) : 0;
  const min = vals.length ? Math.min.apply(null, vals.map((x) => x.kg)) : 0;
  const span = Math.max(1, max - min);
  const bars = vals.map((x) => '<i style="height:' + Math.max(14, Math.round(((x.kg - min) / span) * 76) + 24) + '%"></i>').join('');
  return '<section class="section">' +
    '<div class="section-head"><h2>وزنك</h2><button class="link" data-action="open-weight">سجّل وزن</button></div>' +
    '<div class="card">' +
      '<div class="w-top"><b>' + (lw ? lw.kg : '—') + '</b><span>كجم</span>' +
        (l.length > 1 ? '<span class="delta ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : 'same') + '">' + '\u200e' + (diff > 0 ? '+' : '') + diff + ' كجم</span>' : '') +
      '</div>' +
      (vals.length >= 2 ? '<div class="w-bars">' + bars + '</div><p class="note">آخر ' + vals.length + ' تسجيل</p>' : '<p class="note">' + (vals.length ? 'آخر تسجيل: ' + lw.kg + ' كجم' : 'لسه مفيش تسجيلات — دوس «سجّل وزن».') + '</p>') +
    '</div>' +
  '</section>';
}

function shotsCard() {
  const list = shotList();
  return '<section class="section">' +
    '<div class="section-head"><h2>صور التقدم</h2><button class="link" data-action="open-shot">+ صورة</button></div>' +
    (list.length
      ? '<div class="shot-strip">' + list.slice(0, 12).map((x) =>
          '<button class="shot-card" data-action="open-shot-view" data-id="' + x.id + '">' +
            '<img alt="صورة تقدم" data-shot-id="' + x.id + '"' + (x.d2 ? ' src="' + x.d2 + '" data-loaded="1"' : '') + '>' +
            '<span class="shot-meta">' + esc(x.kind || '') + ' · ' + esc(x.d.slice(5)) + '</span>' +
          '</button>').join('') + '</div>'
      : '<div class="card photo-empty"><b>مفيش صور تقدم لسه</b><span>صوّر نفسك كل أسبوع بنفس الوضعية، والفرق هيبان.</span>' +
        '<div style="height:10px"></div><button class="btn sm" data-action="open-shot">صوّر تقدمك</button></div>') +
  '</section>';
}

function timelineCard() {
  const days = workoutDaysList().slice(0, 14);
  if (!days.length) {
    return '<section class="section">' +
      '<div class="section-head"><h2>سجلي</h2></div>' +
      '<div class="card photo-empty"><b>لسه مفيش تمرين مسجّل</b><span>أول ما تسجّل مجموعات في التمرين، هتلاقي هنا سجلك بالصور والأرقام.</span></div>' +
    '</section>';
  }
  const rows = days.map((w) => {
    const shots = shotsOn(w.d);
    const thumbs = shots.slice(0, 4).map((x) =>
      '<button class="tl-thumb" data-action="open-shot-view" data-id="' + x.id + '"><img alt="صورة تقدم" data-shot-id="' + x.id + '"' + (x.d2 ? ' src="' + x.d2 + '" data-loaded="1"' : '') + '></button>').join('');
    return '<div class="tl-row">' +
      '<div class="tl-dot"></div>' +
      '<div class="tl-body">' +
        '<div class="tl-head"><b>' + esc(fmtDate(w.d + 'T12:00:00')) + '</b><span>' + w.count + ' مجموعة</span></div>' +
        '<div class="tl-tags">' + w.tags.map((t) => '<span class="tl-tag">' + esc(t) + '</span>').join('') + '</div>' +
        (w.vol ? '<div class="tl-vol">حجم التمرين: ' + num(w.vol) + ' كجم</div>' : '') +
        (thumbs ? '<div class="tl-thumbs">' + thumbs + '</div>' : '') +
      '</div>' +
    '</div>';
  }).join('');
  return '<section class="section">' +
    '<div class="section-head"><h2>سجلي</h2><span class="note">آخر ' + days.length + ' يوم تمرين</span></div>' +
    '<div class="card tl-card">' + rows + '</div>' +
  '</section>';
}

/* ------------------------- التذكير بالتمرين ------------------------- */
const DAY_SHORT = ['حد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'];
function remind() {
  if (!S.remind || typeof S.remind !== 'object') S.remind = { on: false, days: [0, 2, 4], time: '19:00', last: '' };
  if (!Array.isArray(S.remind.days)) S.remind.days = [];
  return S.remind;
}
function notify(title, body) {
  try {
    if (window.Notification && Notification.permission === 'granted') {
      new Notification(title, { body: body, icon: './icon-192.png' });
      return;
    }
  } catch (e) {}
  toast(title + ' — ' + body);
}
function checkReminder() {
  const r = remind();
  if (!r.on) return;
  const now = new Date();
  if (r.days.indexOf(now.getDay()) === -1) return;
  const parts = String(r.time || '19:00').split(':');
  const target = new Date(now);
  target.setHours(+parts[0] || 19, +parts[1] || 0, 0, 0);
  const diff = now - target;
  if (diff < 0 || diff > 90000) return;
  const k = todayKey();
  if (r.last === k) return;
  const worked = Object.keys(S.sets[k] || {}).some((x) => setEntry(S.sets[k][x]));
  if (worked) return;
  r.last = k; save();
  notify('وقت التمرين 💪', 'النهاردة يوم تمرين — افتح التطبيق وابدأ.');
}
function openRemindSheet() {
  const r = remind();
  const chips = DAY_SHORT.map((d, i) =>
    '<button class="chip' + (r.days.indexOf(i) > -1 ? ' on' : '') + '" data-action="rem-day" data-d="' + i + '">' + d + '</button>').join('');
  openSheet(
    '<h3>تذكير التمرين</h3>' +
    '<p class="sub">اختار الأيام والوقت — التطبيق يفكّرك، وتحطه في تقويم تليفونك كمان عشان يوصلك حتى لو التطبيق مقفول.</p>' +
    '<div class="stepper"><span>التذكير</span><div class="step-ctl">' +
      '<button data-action="rem-toggle" class="' + (r.on ? 'on' : '') + '" style="width:auto;padding:0 14px">' + (r.on ? 'مفعّل ✓' : 'مطفي') + '</button></div></div>' +
    '<div class="chips" style="margin-bottom:12px">' + chips + '</div>' +
    '<div class="stepper"><span>الوقت</span><div class="step-ctl">' +
      '<input id="remTime" type="time" value="' + esc(r.time || '19:00') + '" style="background:transparent;border:0;color:#c8f751;font-family:inherit;font-size:16px;font-weight:800"></div></div>' +
    '<button class="btn primary block" data-action="rem-save">احفظ</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="rem-ics">حط التذكير في تقويم تليفوني</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
}
function downloadIcs() {
  const r = remind();
  const days = r.days.length ? r.days : [0, 2, 4];
  const parts = String(r.time || '19:00').split(':');
  const hh = +parts[0] || 19, mm = +parts[1] || 0;
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (x) => '' + x.getFullYear() + pad(x.getMonth() + 1) + pad(x.getDate());
  let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Tamreen//Gym//AR\r\nCALSCALE:GREGORIAN\r\n';
  days.forEach((wd) => {
    const d = new Date();
    while (d.getDay() !== wd) d.setDate(d.getDate() + 1);
    const s0 = new Date(d); s0.setHours(hh, mm, 0, 0);
    const e0 = new Date(s0.getTime() + 60 * 60000);
    ics += 'BEGIN:VEVENT\r\nUID:tamreen-' + wd + '-' + Date.now() + '@gym\r\n' +
      'DTSTAMP:' + ymd(new Date()) + 'T000000Z\r\n' +
      'DTSTART:' + ymd(s0) + 'T' + pad(hh) + pad(mm) + '00\r\n' +
      'DTEND:' + ymd(e0) + 'T' + pad(e0.getHours()) + pad(e0.getMinutes()) + '00\r\n' +
      'RRULE:FREQ=WEEKLY;COUNT=12\r\n' +
      'SUMMARY:تمرين 💪\r\n' +
      'DESCRIPTION:افتح تطبيق تمرين وابدأ تمرينك\r\n' +
      'END:VEVENT\r\n';
  });
  ics += 'END:VCALENDAR\r\n';
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'tamreen-reminder.ics';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  toast('ملف التذكير اتنزّل — افتحه وضيفه للتقويم');
}

/* ------------------------- تصحيح الأداء بالصورة ------------------------- */
let formEx = '';
function pickFormFile(ex) {
  formEx = ex || '';
  let inp = el('formInput');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.id = 'formInput';
    inp.setAttribute('aria-hidden', 'true');
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.value = '';
      if (f) runFormCheck(f);
    });
    document.body.appendChild(inp);
  }
  inp.click();
}
async function runFormCheck(file) {
  openSheet('<h3>بنتحقق من الأداء…</h3><p class="sub">التحليل بياخد من ١٠ لـ ٤٥ ثانية. استنى شوية.</p>');
  let b64 = '';
  try {
    const small = await shrinkImage(file, 640, 0.6);
    b64 = String(await blobToDataURL(small)).split(',')[1] || '';
  } catch (e) { b64 = ''; }
  if (!b64) { openSheet('<h3>مقدرتش أقرا الصورة</h3><p class="sub">جرّب صورة تانية.</p><button class="btn ghost block" data-action="close-sheet">إغلاق</button>'); return; }
  let parsed = null, errText = '';
  const sendOnce = async () => {
    const res = await fetchWithTimeout(aiProxy() + '/api/form', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ image: b64, exercise: formEx })
    }, 95000);
    const j = await res.json().catch(() => null);
    return { res: res, j: j };
  };
  try {
    const out = await sendOnce();
    const res = out.res, j = out.j;
    if (!res.ok) {
      errText = j && j.error === 'premium' ? 'تصحيح الأداء متاح مع بريميم.' :
        j && j.error === 'daily_cap' ? 'وصلنا حد التحليل النهاردة — جرّب بكرة.' :
        j && j.error === 'ip_cap' ? 'وصلت حد التحليل النهاردة — جرّب بكرة.' :
        j && j.status === 504 ? 'الموديل بطيء دلوقتي — جرّب تاني بعد شوية.' :
        'التحليل مشي غلط، جرّب تاني.';
    } else {
      parsed = parseJsonLoose(j && j.text);
      if (!parsed) errText = 'مقدرتش أقرا الرد، جرّب صورة أوضح.';
    }
  } catch (e) {
    errText = 'التحليل خد وقت أطول من المسموح — جرّب صورة أصغر أو جرّب تاني.';
  }
  if (!parsed) {
    openSheet('<h3>مش عارف أحلل الصورة</h3><p class="sub">' + esc(errText) + '</p>' +
      '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
    return;
  }
  const v = String(parsed.verdict || '');
  const cls = v.indexOf('سليم') > -1 ? 'up' : v.indexOf('أخطاء') > -1 ? 'down' : 'same';
  const good = (parsed.good || []).map((x) => '<li>' + esc(x) + '</li>').join('');
  const fix = (parsed.fix || []).map((x) => '<li>' + esc(x) + '</li>').join('');
  openSheet(
    '<h3>تصحيح الأداء</h3>' +
    '<div class="form-verdict"><span class="delta ' + cls + '">' + esc(v || 'مش واضح') + '</span>' +
      (parsed.exercise ? '<span class="form-ex">' + esc(parsed.exercise) + '</span>' : '') + '</div>' +
    (good ? '<p class="form-h">صح كده:</p><ul class="form-list ok">' + good + '</ul>' : '') +
    (fix ? '<p class="form-h">ظبّط دي:</p><ul class="form-list bad">' + fix + '</ul>' : '') +
    (parsed.cue ? '<div class="form-cue">💡 ' + esc(parsed.cue) + '</div>' : '') +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="form-again" data-n="' + esc(formEx) + '">صورة تانية</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
}

/* ------------------------- تصحيح الأداء بالفيديو ------------------------- */
function pickFormVideo(ex) {
  formEx = ex || '';
  let inp = el('formVideoInput');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'video/*';
    inp.id = 'formVideoInput';
    inp.setAttribute('aria-hidden', 'true');
    inp.style.display = 'none';
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.value = '';
      if (f) runFormVideo(f);
    });
    document.body.appendChild(inp);
  }
  inp.click();
}
function seekTo(v, t) {
  return new Promise((res) => {
    let done = false;
    const fin = () => { if (done) return; done = true; v.removeEventListener('seeked', fin); res(); };
    v.addEventListener('seeked', fin);
    setTimeout(fin, 2500);
    try { v.currentTime = t; } catch (e) { fin(); }
  });
}
async function grabFrames(file, count) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('playsinline', '');
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0';
  document.body.appendChild(v);
  try {
    await new Promise((res) => {
      let done = false;
      const fin = () => { if (done) return; done = true; res(); };
      v.onloadeddata = fin; v.oncanplay = fin; v.onerror = fin;
      setTimeout(fin, 7000);
    });
    const dur = isFinite(v.duration) && v.duration > 0.2 ? v.duration : 0;
    const n = Math.min(count || 5, 6);
    const times = [];
    if (dur) {
      for (let i = 0; i < n; i++) {
        const t = dur * (0.12 + (0.76 * i) / (n - 1));
        times.push(Math.min(dur - 0.05, Math.max(0.05, t)));
      }
    } else { times.push(0.1); }
    const canvas = document.createElement('canvas');
    const out = [];
    for (const t of times) {
      await seekTo(v, t);
      const w = v.videoWidth || 480, h = v.videoHeight || 480;
      const scale = Math.min(1, 480 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.62);
      const b64 = String(data).split(',')[1] || '';
      if (b64) out.push(b64);
    }
    return out;
  } finally {
    try { v.pause(); } catch (e) {}
    try { document.body.removeChild(v); } catch (e) {}
    URL.revokeObjectURL(url);
  }
}
async function runFormVideo(file) {
  if (file && file.size > 80 * 1024 * 1024) { toast('الفيديو كبير — خليه أقصر من دقيقة'); return; }
  openSheet('<h3>بنجهّز الفيديو…</h3><p class="sub">بناخد ٥ لقطات من الحركة ونحللها. من ١٥ لـ ٤٥ ثانية.</p>');
  let frames = [];
  try { frames = await grabFrames(file, 5); } catch (e) { frames = []; }
  if (frames.length < 2) {
    openSheet('<h3>مقدرتش أقرا الفيديو</h3><p class="sub">جرّب فيديو أقصر (١٠–٣٠ ثانية) أو من زاوية أوضح.</p>' +
      '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
    return;
  }
  let parsed = null, errText = '', left = null;
  try {
    const res = await fetchWithTimeout(aiProxy() + '/api/form-video', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ frames: frames, exercise: formEx })
    }, 120000);
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      errText = j && j.error === 'premium' ? 'تصحيح الأداء متاح مع بريميم.' :
        j && j.error === 'video_cap' ? 'خلصت الـ٣ تحليلات بتوع النهاردة — جرّب تاني بكرة.' :
        j && j.error === 'daily_cap' ? 'وصلنا حد التحليل النهاردة — جرّب بكرة.' :
        j && j.error === 'ip_cap' ? 'وصلت حد التحليل النهاردة — جرّب بكرة.' :
        j && j.status === 504 ? 'الموديل بطيء دلوقتي — جرّب تاني بعد شوية.' :
        j && j.error === 'no_frames' ? 'مقدرتش أطلع لقطات واضحة من الفيديو.' :
        'التحليل مشي غلط، جرّب تاني.';
    } else {
      parsed = parseJsonLoose(j && j.text);
      left = j && typeof j.left === 'number' ? j.left : null;
      if (!parsed) errText = 'مقدرتش أقرا الرد، جرّب فيديو أوضح.';
    }
  } catch (e) {
    errText = 'التحليل خد وقت أطول من المسموح — جرّب فيديو أقصر.';
  }
  if (!parsed) {
    openSheet('<h3>مش عارف أحلل الفيديو</h3><p class="sub">' + esc(errText) + '</p>' +
      '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
    return;
  }
  const v = String(parsed.verdict || '');
  const cls = v.indexOf('سليم') > -1 ? 'up' : v.indexOf('أخطاء') > -1 ? 'down' : 'same';
  const good = (parsed.good || []).map((x) => '<li>' + esc(x) + '</li>').join('');
  const fix = (parsed.fix || []).map((x) => '<li>' + esc(x) + '</li>').join('');
  openSheet(
    '<h3>تصحيح الأداء بالفيديو</h3>' +
    '<div class="form-verdict"><span class="delta ' + cls + '">' + esc(v || 'مش واضح') + '</span>' +
      (parsed.exercise ? '<span class="form-ex">' + esc(parsed.exercise) + '</span>' : '') + '</div>' +
    (good ? '<p class="form-h">صح كده:</p><ul class="form-list ok">' + good + '</ul>' : '') +
    (fix ? '<p class="form-h">ظبّط دي:</p><ul class="form-list bad">' + fix + '</ul>' : '') +
    (parsed.tempo ? '<p class="form-h">سرعة الحركة:</p><p class="sub">' + esc(parsed.tempo) + '</p>' : '') +
    (parsed.cue ? '<div class="form-cue">💡 ' + esc(parsed.cue) + '</div>' : '') +
    (left !== null ? '<p class="sub" style="text-align:center;margin-top:8px">فاضل ' + num(left) + ' من ٣ تحليلات فيديو النهاردة</p>' : '') +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="form-video-again" data-n="' + esc(formEx) + '">فيديو تاني</button>' +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
}

/* ------------------------- الإشعارات (Web Push) ------------------------- */
const VAPID_PUBLIC = 'BA_RhSCdy_9xorUQ6wOrzlqBM3BSkHWT-SAfG3rosEawK2pB92-ZFEaMLX3t8LkYOb3yBsNTUDoRh0W-ibvMpNc';
const IOS_NOTE = 'على الآيفون الإشعارات بتشتغل بس بعد ما تضيف التطبيق للشاشة الرئيسية: اضغط زر المشاركة ⬆️ في سفاري ← «إضافة إلى الشاشة الرئيسية»، وبعدها افتح التطبيق من الأيقونة الجديدة وفعّل الإشعارات من هنا.';
function urlB64ToBytes(b64) {
  const s = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandalone() { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function pushSupported() { return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window); }
async function swReg() {
  try { return await navigator.serviceWorker.ready; } catch (e) { return null; }
}
async function pushSubscribed() {
  const reg = await swReg();
  if (!reg) return false;
  try { return !!(await reg.pushManager.getSubscription()); } catch (e) { return false; }
}
async function enablePush() {
  if (!pushSupported()) { toast('المتصفح ده مش بيدعم الإشعارات'); return false; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('الإشعارات مقفولة من إعدادات المتصفح'); return false; }
  const reg = await swReg();
  if (!reg) { toast('مش عارف أشغل الإشعارات دلوقتي'); return false; }
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(VAPID_PUBLIC) });
  }
  await apiCall('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON ? sub.toJSON() : sub }) });
  return true;
}
async function disablePush() {
  const reg = await swReg();
  if (reg) {
    const sub = await reg.pushManager.getSubscription();
    if (sub) { try { await sub.unsubscribe(); } catch (e) {} }
  }
  try { await apiCall('/api/push/unsubscribe', { method: 'POST', body: '{}' }); } catch (e) {}
  return true;
}
async function openNotifSheet() {
  const supported = pushSupported();
  const ios = isIOS();
  const stand = isStandalone();
  let on = supported ? await pushSubscribed() : false;
  const head = '<h3>الإشعارات</h3>';
  if (!supported) {
    openSheet(head + '<p class="sub">' + (ios ? IOS_NOTE : 'المتصفح اللي بتستخدمه مش بيدعم الإشعارات. جرّب كروم أو سفاري.') + '</p>' +
      '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
    return;
  }
  openSheet(head +
    '<p class="sub">هنبعتلك تنبيه واحد في اليوم لو لسه ما تمرنتش. من غير إعلانات.</p>' +
    (ios && !stand ? '<div class="form-cue">📱 ' + esc(IOS_NOTE) + '</div>' : '') +
    '<div style="height:10px"></div>' +
    (on
      ? '<button class="btn primary block" data-action="notif-test">جرّب إشعار دلوقتي</button><div style="height:10px"></div>' +
        '<button class="btn ghost block" data-action="notif-off">اقفل الإشعارات</button>'
      : '<button class="btn primary block" data-action="notif-on">شغّل الإشعارات</button>') +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
}

/* ------------------------- طلبات الاشتراك ------------------------- */
async function openRequestsSheet() {
  openSheet('<h3>طلبات الاشتراك</h3><p class="sub">بنجيب الطلبات…</p>');
  let list = [];
  try {
    const res = await apiCall('/api/requests', { method: 'GET' });
    list = (res && res.requests) || [];
  } catch (e) {
    openSheet('<h3>مش عارف أجيب الطلبات</h3><p class="sub">جرّب تاني بعد شوية.</p><button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
    return;
  }
  const rows = list.map((r) =>
    '<div class="req-row"><div class="req-top"><b>' + esc(r.name || r.u) + '</b><span>' + esc((r.ts || '').slice(0, 10)) + '</span></div>' +
      '<div class="req-phone">📱 ' + esc(r.phone || '') + '</div>' +
      ((r.planName || r.amount || r.txn)
        ? '<div class="req-meta">' + (r.planName ? 'الباقة: ' + esc(r.planName) + ' · ' + num(r.amount || 0) + ' ' + CURRENCY : '') +
          (r.txn ? (r.planName ? ' · ' : '') + 'عملية: ' + esc(r.txn) : '') + '</div>'
        : '') +
      (r.note ? '<div class="req-note">' + esc(r.note) + '</div>' : '') +
      '<button class="btn primary block" style="margin-top:8px" data-action="req-approve" data-id="' + esc(r.id) + '">موافقة وتفعيل بريميم</button>' +
    '</div>').join('');
  openSheet('<h3>طلبات الاشتراك</h3>' +
    (list.length ? '<p class="sub">' + list.length + ' طلب مستني موافقة.</p>' + rows
      : '<p class="sub">مفيش طلبات مستنية دلوقتي.</p>') +
    '<div style="height:10px"></div><button class="btn ghost block" data-action="close-sheet">إغلاق</button>');
}

/* ------------------------- ابنِ وجبتك بنفسك (من غير AI) ------------------------- */
let build = null;   // [{id, qty}]
let buildCat = 'الكل';
let buildQ = '';
function buildTotals() {
  const t = { kcal: 0, pro: 0, carb: 0, fat: 0 };
  (build || []).forEach((it) => {
    const f = foodById(it.id);
    if (!f) return;
    t.kcal += f.kcal * it.qty; t.pro += f.pro * it.qty; t.carb += f.carb * it.qty; t.fat += f.fat * it.qty;
  });
  return t;
}
function openBuilder() {
  if (!build) build = [];
  buildCat = 'الكل';
  buildQ = '';
  drawBuilder();
}
function buildRowsHtml() {
  const q = String(buildQ || '').trim();
  const list = FOODS.filter((f) => (buildCat === 'الكل' || f.cat === buildCat) && (!q || f.n.indexOf(q) > -1 || (f.p || '').indexOf(q) > -1)).slice(0, 40);
  if (!list.length) return '<p class="note" style="text-align:center;padding:14px 0">مفيش أكلة بالاسم ده — جرّب كلمة تانية</p>';
  return list.map((f) => {
    const hit = (build || []).find((x) => x.id === f.id);
    return '<div class="b-row"><div class="b-info"><b>' + esc(f.n) + '</b><span>' + esc(f.p) + ' · ' + num(f.kcal) + ' سعرة</span></div>' +
      (hit
        ? '<div class="step-ctl"><button data-action="b-down" data-id="' + f.id + '">−</button><b>' + hit.qty + '</b><button data-action="b-up" data-id="' + f.id + '">+</button></div>'
        : '<button class="b-add" data-action="b-add" data-id="' + f.id + '">أضف</button>') +
    '</div>';
  }).join('');
}
function drawBuilder() {
  const t = buildTotals();
  const cats = ['الكل'].concat(FOOD_CATS.filter((c) => c !== 'الكل'));
  const chips = cats.map((c) => '<button class="chip' + (c === buildCat ? ' on' : '') + '" data-action="build-cat" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('');
  const rows = buildRowsHtml();
  const picked = (build || []).map((it) => {
    const f = foodById(it.id);
    if (!f) return '';
    return '<div class="mp-item"><span>' + esc(f.n) + (it.qty !== 1 ? ' × ' + it.qty : '') + '</span><b>' + num(f.kcal * it.qty) + '</b></div>';
  }).join('');
  openSheet(
    '<h3>ابنِ وجبتك</h3>' +
    '<p class="sub">اختار الأكل والكمية — السعرات والبروتين بيتحسبوا على طول من غير أي تحليل.</p>' +
    '<div class="mp-sum"><b>' + num(t.kcal) + '</b><span>سعرة</span><span class="delta same">' + num(t.pro) + ' جم بروتين</span></div>' +
    (picked ? '<div class="b-picked">' + picked + '</div>' : '') +
    '<div class="b-search"><input id="buildSearch" type="search" inputmode="search" placeholder="دوّر على أكلة…" value="' + esc(buildQ) + '"></div>' +
    '<div class="chips" style="margin:8px 0 10px">' + chips + '</div>' +
    '<div class="b-list" id="bList">' + rows + '</div>' +
    '<div style="height:10px"></div>' +
    (build.length ? '<button class="btn primary block" data-action="build-save">أضف الوجبة لسجل النهاردة</button><div style="height:10px"></div>' : '') +
    '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
}

/* ------------------------- صفحة التعريف ------------------------- */
function siteInfo() {
  return Object.assign({ price: '', currency: 'ج.م', priceNote: '', videoId: '' }, S.site || {});
}
async function loadSite() {
  try {
    const res = await apiCall('/api/site', { method: 'GET' });
    if (res && res.site) { S.site = res.site; save(); render(); }
  } catch (e) { /* نكمل بالافتراضي */ }
}
function plansBlock() {
  const m = PLANS[0], q = PLANS[1], y = PLANS[2];
  const side = [q, y].map((p) =>
    '<div class="plan-card">' +
      '<div class="pc-top"><b>' + p.name + '</b></div>' +
      '<div class="pc-price"><b>' + p.price + '</b><span>' + CURRENCY + '</span></div>' +
      '<p class="pc-note">' + p.note + '</p>' +
    '</div>').join('');
  return '<div class="land-plans">' +
    '<div class="lp-launch">🎉 عرض إطلاق لأول ١٠٠ مشترك</div>' +
    '<div class="plan-card hot">' +
      '<div class="pc-top"><b>' + m.name + '</b><span class="pc-badge">عرض الإطلاق</span></div>' +
      '<div class="pc-price"><b>' + m.price + '</b><span>' + CURRENCY + ' ' + m.per + '</span></div>' +
      '<p class="pc-note">' + (m.was ? 'بدل ' + m.was + ' ج.م — ' : '') + m.note + '</p>' +
    '</div>' +
    '<div class="plan-row">' + side + '</div>' +
    '<p class="lp-foot">الأسعار بالجنيه المصري · التشريح وتحليل صور الأكل للمشتركين.</p>' +
  '</div>';
}
/* ------------------------- ديمو حي في صفحة التعريف ------------------------- */
/* بيانات ثابتة جوه الصفحة: مفيش سيرفر ومفيش حساب. */
const DEMO = {
  upper: [
    { n: 'بنش برس بالبار', s: 3, r: '8-10' },
    { n: 'سحب عالي', s: 3, r: '10-12' },
    { n: 'كتف أمامي بالدمبل', s: 2, r: '12' }
  ],
  lower: [
    { n: 'سكوات بالبار', s: 3, r: '8-10' },
    { n: 'رفعة روماني', s: 3, r: '10' },
    { n: 'سمانة واقف', s: 2, r: '15' }
  ]
};
let demoDay = 'upper';
let demoDone = {};
function demoStats() {
  const list = DEMO[demoDay];
  const total = list.reduce((a, e) => a + e.s, 0);
  const done = list.reduce((a, e, i) => a + Math.min(e.s, demoDone[demoDay + ':' + i] || 0), 0);
  return { total: total, done: done };
}
function demoRows() {
  return DEMO[demoDay].map((ex, i) => {
    const done = Math.min(ex.s, demoDone[demoDay + ':' + i] || 0);
    const dots = Array.from({ length: ex.s }, (_, k) => '<i class="' + (k < done ? 'on' : '') + '"></i>').join('');
    return '<div class="ld-row">' +
      '<div class="ld-info"><b>' + esc(ex.n) + '</b><span>' + ex.s + ' مجموعات × ' + ex.r + ' عدّة</span><div class="ld-dots">' + dots + '</div></div>' +
      (done >= ex.s
        ? '<span class="ld-done">خلصت ✓</span>'
        : '<button class="ld-btn" data-action="demo-set" data-i="' + i + '">سجّل المجموعة</button>') +
    '</div>';
  }).join('');
}
function paintDemo() {
  const body = document.getElementById('demoBody');
  if (!body) return;
  const st = demoStats();
  body.innerHTML = demoRows();
  const bar = document.querySelector('#demoBar i');
  if (bar) bar.style.width = Math.round(st.done / st.total * 100) + '%';
  const cnt = document.getElementById('demoCount');
  if (cnt) cnt.textContent = num(st.done) + ' / ' + num(st.total) + ' مجموعة';
  const cta = document.getElementById('demoCta');
  if (cta) cta.hidden = !(st.done >= st.total);
  const segs = document.querySelectorAll('[data-action="demo-day"]');
  for (let i = 0; i < segs.length; i++) segs[i].classList.toggle('on', segs[i].dataset.v === demoDay);
}
function demoSection() {
  const st = demoStats();
  return '<div class="land-demo rv">' +
    '<div class="ld-head"><b>جرّب قبل ما تسجل</b><span>تمرين حقيقي من البرنامج — من غير حساب ومن غير ما تسجل حاجة.</span></div>' +
    '<div class="seg ld-seg">' +
      '<button data-action="demo-day" data-v="upper" class="' + (demoDay === 'upper' ? 'on' : '') + '">علوي</button>' +
      '<button data-action="demo-day" data-v="lower" class="' + (demoDay === 'lower' ? 'on' : '') + '">سفلي</button>' +
    '</div>' +
    '<div class="ld-card" id="demoBody">' + demoRows() + '</div>' +
    '<div class="ld-bar" id="demoBar"><i style="width:' + Math.round(st.done / st.total * 100) + '%"></i></div>' +
    '<div class="ld-foot"><span id="demoCount">' + num(st.done) + ' / ' + num(st.total) + ' مجموعة</span><span>مفيش بيانات بتتحفظ</span></div>' +
    '<div class="ld-cta" id="demoCta"' + (st.done >= st.total ? '' : ' hidden') + '>' +
      '<b>سجّل حسابك عشان نحفظ لك ده</b>' +
      '<button class="btn primary block" data-action="land-enter">اعمل حساب مجاني</button>' +
    '</div>' +
  '</div>';
}

/* ============================================================
   هيرو بالسكرول: image sequence على canvas + عبارات متغيرة
   ============================================================ */
const HERO_FRAMES = ['./hero/f1.jpg?v=4', './hero/f2.jpg?v=4', './hero/f3.jpg?v=4', './hero/f4.jpg?v=4', './hero/f5.jpg?v=4', './hero/f6.jpg?v=4'];
const HERO_LINES = ['برنامجك جاهز', 'سجّل كل مجموعة', 'شوف تقدمك', 'أكلك محسوب'];
let heroImgs = [], heroReady = 0, heroRaf = 0, heroLastFrame = -1, heroLastLine = -1;

function heroPreload() {
  if (heroImgs.length) return;
  HERO_FRAMES.forEach((src, i) => {
    const im = new Image();
    im.onload = () => { heroReady++; if (i === 0) heroDraw(0); };
    im.src = src;
    heroImgs.push(im);
  });
}
function heroDraw(p) {
  const cv = document.getElementById('hsCanvas');
  if (!cv || !heroImgs.length) return;
  const img = heroImgs[Math.min(heroImgs.length - 1, Math.max(0, Math.round(p * (heroImgs.length - 1))))];
  if (!img) return;
  if (!img.naturalWidth) {                       // الصورة لسه بتحمّل: ارسم أول ما توصل
    if (!img.dataset.waiting) {
      img.dataset.waiting = '1';
      img.addEventListener('load', () => { img.dataset.waiting = ''; heroDraw(p); }, { once: true });
    }
    return;
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = cv.clientWidth || 390, h = cv.clientHeight || 600;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const sc = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * sc, dh = img.naturalHeight * sc;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}
function heroLines(p) {
  const wrap = document.getElementById('hsLines');
  if (!wrap) return;
  const idx = Math.min(HERO_LINES.length - 1, Math.floor(p * HERO_LINES.length * 0.92));
  if (idx === heroLastLine) return;
  heroLastLine = idx;
  const spans = wrap.querySelectorAll('.hs-line');
  for (let i = 0; i < spans.length; i++) spans[i].classList.toggle('on', i === idx);
  const cta = document.getElementById('hsCta');
  if (cta) cta.classList.toggle('on', p > 0.82);
}
function initHeroScroll() {
  const sec = document.getElementById('hs');
  if (!sec) return;
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm) { sec.classList.add('calm'); heroPreload(); heroDraw(0); const c = document.getElementById('hsCta'); if (c) c.classList.add('on'); return; }
  heroPreload();
  const step = () => {
    heroRaf = 0;
    const s2 = document.getElementById('hs');
    if (!s2) return;
    const top = s2.offsetTop, hgt = s2.offsetHeight;
    const p = Math.min(1, Math.max(0, (window.scrollY - top) / Math.max(1, hgt - window.innerHeight)));
    const fr = Math.round(p * (HERO_FRAMES.length - 1));
    if (fr !== heroLastFrame) { heroLastFrame = fr; heroDraw(p); }
    heroLines(p);
  };
  const onScroll = () => { if (!heroRaf) heroRaf = requestAnimationFrame(step); };
  const firstPaint = () => { heroDraw(0); heroLines(0); };
  if (!window.__heroBound) {
    window.__heroBound = 1;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    window.__heroStep = step;
  }
  step();
  /* أول فريم فورًا بعد ما المتصفح يرتّب الصفحة — مش مستنيين سكرول */
  requestAnimationFrame(() => { firstPaint(); requestAnimationFrame(firstPaint); });
  if (document.readyState !== 'complete') window.addEventListener('load', firstPaint, { once: true });
}
/* تايبوجرافي ضخم: كل كلمة تظهر لوحدها */
function initTypeReveal() {
  const words = document.querySelectorAll('.type-hero .tw');
  for (let i = 0; i < words.length; i++) words[i].style.transitionDelay = (i * 70) + 'ms';
  const el2 = document.querySelector('.type-hero');
  if (!el2 || !('IntersectionObserver' in window)) { for (let i = 0; i < words.length; i++) words[i].classList.add('on'); return; }
  const io = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) { el2.classList.add('on'); io.disconnect(); } });
  }, { threshold: 0.25 });
  io.observe(el2);
}
/* طبقة أجواء: جزيئات خفيفة */
let dustRaf = 0, dustCtx = null, dustParts = [], dustW = 0, dustH = 0;
function initDust() {
  let cv = document.getElementById('dust');
  if (!cv) return;
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm) { cv.style.display = 'none'; return; }
  dustCtx = cv.getContext('2d');
  const fit = () => {
    const cvn = document.getElementById('dust'); if (cvn) { cv = cvn; dustCtx = cvn.getContext('2d'); }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    dustW = cv.clientWidth || window.innerWidth; dustH = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(dustW * dpr); cv.height = Math.round(dustH * dpr);
    dustCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  fit();
  window.addEventListener('resize', fit, { passive: true });
  const N = window.innerWidth < 520 ? 46 : 72;
  dustParts = [];
  for (let i = 0; i < N; i++) {
    dustParts.push({ x: Math.random() * dustW, y: Math.random() * dustH, r: 0.6 + Math.random() * 1.8, vy: -0.08 - Math.random() * 0.22, vx: (Math.random() - 0.5) * 0.12, a: 0.05 + Math.random() * 0.10 });
  }
  const tick = () => {
    dustRaf = requestAnimationFrame(tick);
    if (document.hidden) return;
    dustCtx.clearRect(0, 0, dustW, dustH);
    for (let i = 0; i < dustParts.length; i++) {
      const d = dustParts[i];
      d.y += d.vy; d.x += d.vx;
      if (d.y < -6) { d.y = dustH + 6; d.x = Math.random() * dustW; }
      if (d.x < -6) d.x = dustW + 6; else if (d.x > dustW + 6) d.x = -6;
      dustCtx.globalAlpha = d.a;
      dustCtx.fillStyle = '#cfe9ff';
      dustCtx.beginPath(); dustCtx.arc(d.x, d.y, d.r, 0, 6.2832); dustCtx.fill();
    }
    dustCtx.globalAlpha = 1;
  };
  tick();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(dustRaf); dustRaf = 0; }
    else if (!dustRaf) tick();
  });
}
/* ميكرو-إنتراكشنز: نافبار زجاج، زرار مغناطيسي، spotlight، شريط تقدم */
function initMicro() {
  const bar = document.getElementById('sprog');
  const nav = document.getElementById('lnav');
  const onScroll = () => {
    const h = document.documentElement.scrollHeight - window.innerHeight;
    const b2 = document.getElementById('sprog'), n2 = document.getElementById('lnav');
    if (b2) b2.style.transform = 'scaleY(' + (h > 0 ? Math.min(1, window.scrollY / h) : 0) + ')';
    if (n2) n2.classList.toggle('solid', window.scrollY > 40);
  };
  if (!window.__microBound) { window.__microBound = 1; window.addEventListener('scroll', onScroll, { passive: true }); }
  onScroll();
  const mag = document.querySelectorAll('[data-mag]');
  for (let i = 0; i < mag.length; i++) {
    (function (b) {
      b.addEventListener('mousemove', (e) => {
        const r = b.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / r.width, dy = (e.clientY - (r.top + r.height / 2)) / r.height;
        b.style.transform = 'translate(' + (dx * 10).toFixed(1) + 'px,' + (dy * 8).toFixed(1) + 'px)';
      });
      b.addEventListener('mouseleave', () => { b.style.transform = ''; });
    })(mag[i]);
  }
  const cards = document.querySelectorAll('.land-feat, .ld-card');
  for (let i = 0; i < cards.length; i++) {
    (function (c) {
      c.addEventListener('mousemove', (e) => {
        const r = c.getBoundingClientRect();
        c.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
        c.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
      });
    })(cards[i]);
  }
}

function viewLanding() {
  const si = siteInfo();
  const feats = [
    ['🏋️', 'برنامج تمرين كامل', 'Upper/Lower وArnold وPPL، كل تمرين بصورته وفيديو شرحه ومجموعاته للفشل.'],
    ['📈', 'تسجيل كل مجموعة', 'الوزن والعدّات، وتشوف تقدمك من أسبوع لأسبوع قدامك.'],
    ['📷', 'تحليل صورة الأكل', 'صوّر أكلك والتطبيق يقرا السعرات والبروتين، أو ابنِ وجبتك بنفسك من أكل مصري.'],
    ['🥗', 'خطة أكل على هدفك', 'خطة يومية بأكل مصري على سعراتك وبروتينك، بضغطة.'],
    ['📸', 'صور وسجل التقدم', 'وزنك وصورك قبل/بعد، وسجل بكل يوم تمرين.'],
    ['🔔', 'تذكير التمرين', 'اختار الأيام والوقت، وتحطه في تقويم تليفونك كمان.'],
    ['🫀', 'مجسم العضلات', 'تشريح تفاعلي لكل عضلة وتمارينها — للمشتركين.']
  ].map((f) => '<div class="land-feat"><span class="lf-ic">' + f[0] + '</span><b>' + f[1] + '</b><p>' + f[2] + '</p></div>').join('');
  const exCount = PROGRAMS ? Object.keys(PROGRAMS).reduce((a, k) => a + (PROGRAMS[k].days || []).reduce((b, d) => b + (d.ex || []).length, 0), 0) : 0;
  const foodCount = (typeof FOODS !== 'undefined' && FOODS.length) || 0;
  const heroScroll = '<section class="hs" id="hs">' +
    '<div class="hs-sticky">' +
      '<div class="hs-top"><div class="hs-lines" id="hsLines">' +
        HERO_LINES.map((l) => '<span class="hs-line">' + esc(l) + '</span>').join('') +
      '</div></div>' +
      '<div class="hs-stage"><div class="hs-phone"><canvas id="hsCanvas"></canvas></div></div>' +
      '<div class="hs-bottom">' +
        '<div class="hs-cta" id="hsCta"><button class="btn primary" data-action="land-enter" data-mag>ابدأ مجاناً</button></div>' +
        '<div class="hs-hint"><i></i>انزل</div>' +
      '</div>' +
    '</div>' +
  '</section>';
  const typeHero = '<section class="type-hero">' +
    '<h2 class="th-a">' +
      '<span class="tw">تدرّب</span> <span class="tw">بقوة.</span> <span class="tw">كُل</span> <span class="tw">صح.</span>' +
    '</h2>' +
  '</section>';
  const stats = '<div class="land-stats rv">' +
    '<div class="ls-item"><b>' + num(exCount) + '</b><span>تمرين</span></div>' +
    '<div class="ls-item"><b>' + num(foodCount) + '</b><span>أكلة مصرية</span></div>' +
    '<div class="ls-item"><b>' + num(24) + '</b><span>عضلة</span></div>' +
    '<div class="ls-item"><b>' + num(3) + '</b><span>برامج</span></div>' +
  '</div>';
  return '<div class="land">' +
    '<div class="lnav" id="lnav"><span class="lnav-logo">🏋️ تمرين</span>' +
      '<button class="lnav-btn" data-action="land-enter">ابدأ مجاناً</button></div>' +
    '<div class="sprog" id="sprog"></div>' +
    '<canvas id="dust"></canvas>' +
    heroScroll +
    typeHero +
    '<div class="land-body">' +
      stats +
      '<div class="land-cta">' +
        '<button class="btn primary block" data-action="land-enter" data-mag>ابدأ مجاناً</button>' +
        '<button class="btn ghost block" data-action="land-signin">عندي حساب — دخول</button>' +
      '</div>' +
      '<div class="land-hero-video vid">' +
        '<video id="heroVid" playsinline muted loop preload="none" poster="./video/poster.jpg" data-src="' + VIDEO_SRC + '" aria-label="شرح التطبيق"></video>' +
        '<button class="vid-tap" data-action="open-video" aria-label="شغّل الشرح بالصوت"></button>' +
      '</div>' +
      '<p class="vid-note">🔊 دوس على الفيديو تشوف الشرح بالصوت</p>' +
      demoSection() +
      '<div class="land-feats rv">' + feats + '</div>' +
      '<div class="land-foot rv"><p>البرنامج والحساب مجاناً. التشريح وتحليل الصور للمشتركين.</p></div>' +
    '</div>' +
  '</div>';
}

/* ------------------------- لوحة التحكم (للمالك فقط) ------------------------- */
async function openDashboard() {
  S.ui.tab = 'dash';
  closeSheet();
  render();
  try {
    const st = await apiCall('/api/admin/stats', { method: 'GET' });
    S.dash = st;
    save(); render();
  } catch (e) {
    S.dash = { error: true };
    render();
  }
}
function viewDashboard() {
  const st = S.dash;
  if (!st) return '<section class="section"><div class="card"><p class="note">بنجيب الأرقام…</p></div></section>';
  if (st.error) return '<section class="section"><div class="card"><p class="note">مش عارف أجيب الأرقام دلوقتي. جرّب تاني.</p></div></section>';
  const money = st.collected ? num(st.collected) : '0';
  const priceVal = st.price || '';
  const recent = (st.recent || []).map((r) =>
    '<button class="dash-row" data-action="dash-user" data-u="' + esc(r.u) + '"><b>' + esc(r.name) + '</b><span>' + esc(r.u) + '</span><i class="' + (r.tier === 'premium' ? 'on' : '') + '">' + (r.tier === 'premium' ? 'مشترك' : 'مجاني') + '</i><em class="chev">‹</em></button>').join('');
  return '<section class="section">' +
    '<div class="section-head"><h2>لوحة التحكم</h2><button class="link" data-action="dash-refresh">تحديث</button></div>' +
    '<div class="dash-grid">' +
      '<div class="dash-card"><b>' + num(st.users) + '</b><span>مستخدم مسجّل</span></div>' +
      '<div class="dash-card"><b>' + num(st.premium) + '</b><span>مشترك نشط</span></div>' +
      '<div class="dash-card"><b>' + num(st.pending) + '</b><span>طلب مستني</span></div>' +
      '<div class="dash-card"><b>' + money + '</b><span>' + esc(st.currency || 'ج.م') + ' محصّلة</span></div>' +
      '<div class="dash-card"><b>' + num(st.signupsToday || 0) + '</b><span>تسجيل النهاردة</span></div>' +
      '<div class="dash-card"><b>' + num(st.blockedToday || 0) + '</b><span>محاولات مرفوضة النهاردة</span></div>' +
    '</div>' +
    ((st.blockedToday || 0) > 0
      ? '<p class="note" style="margin-top:8px">منها ' + num(st.captchaToday || 0) + ' تحقق بشري فشل، و' + num(st.rateToday || 0) + ' تعدّى حد المحاولات.</p>'
      : '') +
    '<div class="card" style="margin-top:12px">' +
      '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">الأسعار</h2></div>' +
      '<p class="sub">' + PLANS.map((p) => p.price + ' ' + CURRENCY + ' ' + p.name).join(' · ') + ' — ظاهرة على صفحة التعريف وفي شيت الاشتراك.</p>' +
    '</div>' +
    '<button class="dash-row" data-action="open-backups" style="margin-top:12px"><b>النسخ الاحتياطي والمراقبة</b><span>نسخ يومية · استرجاع · حالة الموقع</span><em class="chev">‹</em></button>' +
    '<div class="card" style="margin-top:12px">' +
      '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">طلبات الاشتراك</h2><button class="link" data-action="open-requests">عرض الكل</button></div>' +
      '<p class="sub">' + (st.pending ? st.pending + ' طلب مستني موافقتك' : 'مفيش طلبات مستنية') + '</p>' +
    '</div>' +
    '<div class="card" style="margin-top:12px">' +
      '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">آخر المسجلين</h2><button class="link" data-action="dash-all-users">عرض الكل</button></div>' +
      (recent || '<p class="sub">لسه مفيش حد.</p>') +
    '</div>' +
    '<div class="card" style="margin-top:12px">' +
      '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">نسخة احتياطية</h2></div>' +
      '<p class="sub">بتنزّل ملف فيه كل الحسابات وبياناتها وطلبات الاشتراك — احفظه عندك بره السيرفر.</p>' +
      '<button class="btn primary block" data-action="dash-backup">نزّل نسخة احتياطية</button>' +
    '</div>' +
    '<div style="height:12px"></div>' +
    '<button class="btn ghost block" data-action="dash-close">رجع للتطبيق</button>' +
  '</section>';
}

/* ------------------------- بيانات مستخدم (للمالك) ------------------------- */

/* ------------------------- النسخ الاحتياطي والمراقبة ------------------------- */
function agoText(iso) {
  if (!iso) return 'لسه';
  const t = new Date(iso).getTime();
  if (isNaN(t)) return '—';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'دلوقتي';
  if (m < 60) return 'من ' + m + ' دقيقة';
  const h = Math.round(m / 60);
  if (h < 24) return 'من ' + h + ' ساعة';
  return 'من ' + Math.round(h / 24) + ' يوم';
}
function kbText(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' بايت';
  if (n < 1048576) return Math.round(n / 1024) + ' كيلو';
  return (n / 1048576).toFixed(1) + ' ميجا';
}
async function openBackups() {
  S.ui.tab = 'backups';
  S.bk = null; S.bkp = null;
  render(); window.scrollTo(0, 0);
  try {
    S.bk = await apiCall('/api/admin/backups', { method: 'GET' });
  } catch (e) { S.bk = { error: true }; }
  try { S.errs = (await apiCall('/api/admin/errors', { method: 'GET' })).errors || []; }
  catch (e) { S.errs = []; }
  render();
}
function bkStatusCard() {
  const b = S.bk || {};
  const mon = b.monitor || null;
  const alert = b.alert || null;
  if (alert) {
    return '<div class="card" style="border:1px solid #c0392b;background:#2a1013">' +
      '<b style="color:#ff7b7b">الموقع واقع أو بطيء</b>' +
      '<p class="sub">الفحص فشل مرتين ورا بعض. آخر فحص: ' + esc(agoText(mon && mon.at)) + '</p></div>';
  }
  return '<div class="card">' +
    '<b style="color:#3ddc84">الحالة سليمة</b>' +
    '<p class="sub">آخر فحص: ' + esc(agoText(mon && mon.at)) + (mon && mon.ms ? ' · ' + num(mon.ms) + ' مللي' : '') + '</p></div>';
}
function viewBackups() {
  const head = '<div class="section-head"><h2>النسخ الاحتياطي</h2>' +
    '<button class="link" data-action="dash-back">‹ رجوع</button></div>';
  const b = S.bk;
  if (!b) return '<section class="section">' + head + '<div class="card"><p class="note">بنجيب النسخ…</p></div></section>';
  if (b.error) return '<section class="section">' + head + '<div class="card"><p class="note">مش عارف أجيب النسخ دلوقتي. جرّب تاني.</p></div></section>';

  let html = '<section class="section">' + head + bkStatusCard();

  const p = S.bkp;
  if (p) {
    const d = p.diff || {};
    html += '<div class="card" style="margin-top:12px;border:1px solid #b07a00">' +
      '<b>معاينة استرجاع نسخة ' + esc(p.id) + '</b>' +
      '<p class="sub">النسخة فيها ' + num(p.count) + ' حساب (' + kbText(p.bytes) + ') — بتاريخ ' + esc(fmtDate(p.ts)) + '</p>' +
      '<p class="sub">لو رجّعت النسخة دي: هيتضاف ' + num(d.restore_adds || 0) + ' حساب، هيتغير ' + num(d.restore_changes || 0) +
        ', وهيتشال ' + num(d.restore_removes || 0) + ' حساب اتعمل بعد النسخة.</p>' +
      '<p class="sub">هياخد نسخة أمان من الوضع الحالي الأول، وبعدها تكتب فوق الداتا.</p>' +
      '<button class="link" data-action="bk-cancel">إلغاء</button> ' +
      '<button class="link" style="color:#ff7b7b" data-action="bk-restore" data-id="' + esc(p.id) + '">استرجاع الآن</button>' +
    '</div>';
  }

  const list = (b.backups || []);
  html += '<div class="card" style="margin-top:12px">' +
    '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">آخر ' + num(list.length) + ' نسخة</h2>' +
    '<button class="link" data-action="bk-run">نسخة دلوقتي</button></div>' +
    (list.length
      ? list.map(function (e) {
          return '<button class="dash-row" data-action="bk-preview" data-id="' + esc(e.id) + '">' +
            '<b>' + esc(e.id) + '</b><span>' + esc(fmtDate(e.at)) + ' · ' + num(e.count) + ' حساب · ' + kbText(e.bytes) + '</span>' +
            '<i class="' + (e.reason === 'pre-restore' ? '' : 'on') + '">' + (e.reason === 'pre-restore' ? 'أمان' : e.reason === 'manual' ? 'يدوي' : 'يومي') + '</i>' +
            '<em class="chev">‹</em></button>';
        }).join('')
      : '<p class="note">لسه مفيش نسخ. اضغط «نسخة دلوقتي» تعمل أول واحدة.</p>') +
  '</div>';

  const errs = S.errs || [];
  html += '<div class="card" style="margin-top:12px">' +
    '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">أخطاء التطبيق (' + num(errs.length) + ')</h2></div>' +
    (errs.length
      ? errs.slice(0, 12).map(function (e) {
          return '<div class="err-row"><b dir="ltr">' + esc(String(e.msg || '').slice(0, 90)) + '</b>' +
            '<span>' + esc(e.page || '—') + ' · ' + esc(agoText(e.at)) + (e.n > 1 ? ' · تكرر ' + num(e.n) + ' مرة' : '') + '</span></div>';
        }).join('')
      : '<p class="note">مفيش أخطاء مسجّلة.</p>') +
  '</div>';

  if (b.last_restore) {
    html += '<div class="card" style="margin-top:12px"><b>آخر استرجاع</b>' +
      '<p class="sub">' + esc(b.last_restore.id) + ' — ' + esc(agoText(b.last_restore.at)) + ' (' + num(b.last_restore.written) + ' حساب)</p></div>';
  }
  html += '</section>';
  return html;
}
async function bkPreview(id) {
  if (!id) return;
  toast('بنجهّز المعاينة…');
  try {
    S.bkp = await apiCall('/api/admin/backup/preview', { method: 'POST', body: JSON.stringify({ id: id }) });
  } catch (e) { toast('مش عارف أجهّز المعاينة'); return; }
  render();
}
async function bkRestore(id) {
  if (!id) return;
  toast('بسترجع…');
  try {
    const res = await apiCall('/api/admin/backup/restore', { method: 'POST', body: JSON.stringify({ id: id, confirm: 'RESTORE' }) });
    S.bkp = null;
    toast('تم الاسترجاع (' + num(res.written) + ' حساب) ✓');
    openBackups();
  } catch (e) { toast('الاسترجاع فشل'); }
}
async function bkRunNow() {
  toast('باخد نسخة…');
  try {
    const res = await apiCall('/api/admin/backup/run', { method: 'POST', body: '{}' });
    toast(res && res.ok ? 'النسخة اتعملت ✓' : 'مش عارف أعمل النسخة');
  } catch (e) { toast('مش عارف أعمل النسخة'); }
  openBackups();
}
let USERS_LIST = null, USER_VIEW = null;
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.getDate() + ' ' + MONTH_NAMES[d.getMonth()] + ' ' + d.getFullYear();
}
function userKcal(items) {
  return (items || []).reduce((a, x) => a + (Number(x.kcal) || 0) * (Number(x.qty) || 1), 0);
}
function userProtein(items) {
  return (items || []).reduce((a, x) => a + (Number(x.pro) || 0) * (Number(x.qty) || 1), 0);
}
async function downloadBackup() {
  toast('بنجهّز النسخة…');
  const all = { ts: new Date().toISOString(), users: [], pending: [] };
  let cursor = '', guard = 0;
  try {
    while (guard++ < 40) {
      const res = await apiCall('/api/admin/backup' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), { method: 'GET' });
      (res.users || []).forEach((u) => all.users.push(u));
      if (res.pending && res.pending.length) all.pending = res.pending;
      cursor = res.next_cursor || '';
      if (!cursor) break;
    }
    const blob = new Blob([JSON.stringify(all, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tamreen-backup-' + todayKey() + '.json';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    toast('النسخة نزلت (' + all.users.length + ' حساب)');
  } catch (e) {
    toast('مش عارف أعمل النسخة دلوقتي');
  }
}

async function adminReset(u) {
  if (!u) return;
  try {
    const res = await apiCall('/api/admin/reset', { method: 'POST', body: JSON.stringify({ u: u }) });
    lastRecovery = res.recovery;
    openSheet('<h3>كود استرجاع جديد</h3>' +
      '<p class="sub">ابعت الكود ده لـ ' + esc(u) + ' — هو اللي يستخدمه في «نسيت الباسورد». الكود القديم بطل شغل.</p>' +
      '<div class="pay-num" dir="ltr">' + esc(res.recovery) + '</div>' +
      '<button class="link" data-action="copy-rc">انسخ الكود</button>' +
      '<div style="height:12px"></div><button class="btn primary block" data-action="close-sheet">تمام</button>');
  } catch (e) {
    toast('مش عارف أعمل كود جديد دلوقتي');
  }
}

async function openUsers() {
  S.ui.tab = 'users'; USERS_LIST = null; closeSheet(); render();
  try {
    const res = await apiCall('/api/admin/users', { method: 'GET' });
    USERS_LIST = res.users || [];
  } catch (e) { USERS_LIST = { error: true }; }
  render();
}
async function openUser(u) {
  S.ui.tab = 'user'; USER_VIEW = { u: u, loading: true }; closeSheet(); render();
  try {
    const res = await apiCall('/api/admin/user?u=' + encodeURIComponent(u), { method: 'GET' });
    USER_VIEW = { u: u, user: res.user };
  } catch (e) { USER_VIEW = { u: u, error: true }; }
  render();
}
function viewUsers() {
  const head = '<div class="section-head"><h2>كل المستخدمين</h2><button class="link" data-action="dash-back">رجوع</button></div>';
  if (!USERS_LIST) return '<section class="section">' + head + '<div class="card"><p class="note">بنجيب الأسماء…</p></div></section>';
  if (USERS_LIST.error) return '<section class="section">' + head + '<div class="card"><p class="note">مش عارف أجيب الأسماء دلوقتي.</p></div></section>';
  const rows = USERS_LIST.map((r) =>
    '<button class="dash-row" data-action="dash-user" data-u="' + esc(r.u) + '"><b>' + esc(r.name) + '</b><span>' + esc(r.u) + '</span><i class="' + (r.tier === 'premium' ? 'on' : '') + '">' + (r.tier === 'premium' ? 'مشترك' : 'مجاني') + '</i><em class="chev">‹</em></button>').join('');
  return '<section class="section">' + head +
    '<div class="card"><p class="sub">' + USERS_LIST.length + ' مستخدم مسجّل. دوس على أي اسم تشوف بياناته.</p>' +
    (rows || '<p class="sub">لسه مفيش حد.</p>') + '</div>' +
    '<div style="height:12px"></div><button class="btn ghost block" data-action="dash-back">رجع للوحة التحكم</button></section>';
}
function userWorkoutDays(d, limit) {
  const sets = d.sets || {};
  const dates = Object.keys(sets).filter((k) => Object.keys(sets[k] || {}).length).sort().reverse().slice(0, limit || 10);
  return dates.map((k) => {
    const rec = sets[k] || {};
    const groups = {};
    Object.keys(rec).forEach((key) => {
      const parts = key.split(':');
      if (parts.length !== 4) return;
      const g = parts.slice(0, 3).join(':');
      (groups[g] = groups[g] || []).push({ si: +parts[3], val: rec[key] });
    });
    const rows = Object.keys(groups).map((g) => {
      const parts = g.split(':');
      const prog = PROGRAMS[parts[0]];
      const day = prog && prog.days[+parts[1]];
      const ex = day && day.ex[+parts[2]];
      const list = groups[g].sort((a, b) => a.si - b.si).map((x) => {
        const v = x.val;
        if (v && typeof v === 'object') {
          const kg = Number(v.kg) || 0, rp = Number(v.reps) || 0;
          if (kg && rp) return kg + ' كجم × ' + rp;
          if (rp) return rp + ' تكرار';
          if (kg) return kg + ' كجم';
          return 'تم';
        }
        return 'تم';
      }).filter(Boolean).join(' · ');
      return { name: (ex && ex.n) || 'تمرين', plan: (ex && ex.r) || '', sets: list, dayName: (day && day.name) || '' };
    });
    return { date: k, dayName: (rows[0] && rows[0].dayName) || '', rows: rows };
  });
}
function userFoodDays(d, limit) {
  const logs = d.logs || {};
  const dates = Object.keys(logs).filter((k) => (logs[k] || []).length).sort().reverse().slice(0, limit || 7);
  return dates.map((k) => ({
    date: k,
    items: logs[k] || [],
    kcal: Math.round(userKcal(logs[k])),
    pro: Math.round(userProtein(logs[k]))
  }));
}

function viewUser() {
  const v = USER_VIEW;
  const head = '<div class="section-head"><h2>بيانات المستخدم</h2><button class="link" data-action="dash-back">رجوع</button></div>';
  if (!v || v.loading) return '<section class="section">' + head + '<div class="card"><p class="note">بنجيب بياناته…</p></div></section>';
  if (v.error) return '<section class="section">' + head + '<div class="card"><p class="note">مش عارف أجيب بياناته دلوقتي.</p></div></section>';
  const u = v.user || {};
  const d = u.data || {};
  const p = d.profile || null;
  const tg = targets(p);
  const sets = d.sets || {}, logs = d.logs || {}, body = d.body || [];
  const dayKeys = Object.keys(sets).filter((k) => Object.keys(sets[k] || {}).some((x) => sets[k][x]));
  const last30 = dayKeys.filter((k) => (Date.now() - new Date(k + 'T12:00:00').getTime()) < 30 * 864e5);
  const foodDays = Object.keys(logs).filter((k) => (logs[k] || []).length);
  const prog = PROGRAMS[d.program] || PROGRAMS.upperlower;
  const lastWeights = body.slice(-3).map((b) => '<div class="kv"><span>' + esc(fmtDate(b.date)) + '</span><b>' + esc(String(b.kg || b.weight || '')) + ' كجم</b></div>').join('');
  let week = '';
  for (let i = 0; i < 7; i++) {
    const dt = addDays(-i);
    const k = todayKey(dt);
    const kcal = Math.round(userKcal(logs[k]));
    const pro = Math.round(userProtein(logs[k]));
    const worked = Object.keys(sets[k] || {}).some((x) => sets[k][x]);
    const label = i === 0 ? 'النهاردة' : i === 1 ? 'أمس' : DAY_NAMES[dt.getDay()];
    week += '<div class="dash-row"><b>' + label + '</b><span>' + (worked ? 'تمرين ✓' : 'مفيش تمرين') + '</span><i class="' + (kcal ? 'on' : '') + '">' + (kcal ? kcal + ' سعرة · ' + pro + ' جم بروتين' : 'مفيش أكل') + '</i></div>';
  }
  const acct = '<div class="card"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">حسابه</h2></div>' +
    '<div class="kv"><span>الاسم</span><b>' + esc(u.name || '') + '</b></div>' +
    '<div class="kv"><span>اسم المستخدم</span><b dir="ltr">' + esc(u.u || '') + '</b></div>' +
    '<div class="kv"><span>اتسجل في</span><b>' + esc(fmtDate(u.created)) + '</b></div>' +
    '<div class="kv"><span>آخر نشاط</span><b>' + esc(fmtDate(u.updated)) + '</b></div></div>';
  const sub = '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">اشتراكه</h2></div>' +
    '<div class="kv"><span>الحالة</span><b>' + (u.tier === 'premium' ? 'مشترك ⭐' : 'مجاني') + '</b></div>' +
    '<div class="kv"><span>مفعّل من</span><b>' + esc(fmtDate(u.subscribed)) + '</b></div>' +
    '<div class="kv"><span>دفع</span><b>' + (Number(u.paid) || 0) + ' ج.م</b></div>' +
    '<button class="btn ghost block" style="margin-top:10px" data-action="dash-reset" data-u="' + esc(u.u || '') + '">اعمل كود استرجاع جديد</button></div>';
  const profile = p
    ? '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">بياناته وأهدافه</h2></div>' +
      '<div class="kv"><span>الوزن</span><b>' + esc(String(p.weight || '—')) + ' كجم</b></div>' +
      '<div class="kv"><span>الطول</span><b>' + esc(String(p.height || '—')) + ' سم</b></div>' +
      '<div class="kv"><span>السن</span><b>' + esc(String(p.age || '—')) + '</b></div>' +
      '<div class="kv"><span>الهدف</span><b>' + (p.goal === 'cut' ? 'تنشيف' : p.goal === 'maintain' ? 'ثبات' : 'تضخيم') + '</b></div>' +
      (tg ? '<div class="kv"><span>هدفه اليومي</span><b>' + num(tg.kcal) + ' سعرة · ' + num(tg.pro) + ' جم بروتين</b></div>' : '') +
      '</div>'
    : '<div class="card" style="margin-top:12px"><p class="sub">لسه مكملش بياناته (الوزن والطول والهدف).</p></div>';
  const progCard = '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">برنامجه</h2></div>' +
    '<div class="kv"><span>البرنامج</span><b>' + esc((prog && (prog.name || prog.short)) || d.program || '—') + '</b></div>' +
    '<div class="kv"><span>أيام تمرين آخر ٣٠ يوم</span><b>' + last30.length + '</b></div>' +
    '<div class="kv"><span>أيام مسجّل فيها أكل</span><b>' + foodDays.length + '</b></div>' +
    (lastWeights ? '<div style="height:8px"></div>' + lastWeights : '') + '</div>';
  const logCard = '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">نشاطه آخر ٧ أيام</h2></div>' + week + '</div>';
  const workouts = userWorkoutDays(d, 10);
  const food = userFoodDays(d, 7);
  const workoutCard = '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">تمارينه بالتفصيل</h2></div>' +
    (workouts.length ? workouts.map((day) =>
      '<div class="log-day"><div class="log-day-head"><b>' + esc(fmtDate(day.date)) + '</b><span>' + esc(day.dayName) + '</span></div>' +
      day.rows.map((r) => '<div class="log-item"><b>' + esc(r.name) + '</b><span>' + esc(r.sets || '—') + '</span></div>').join('') +
      '</div>').join('')
      : '<p class="sub">لسه مسجلش أي تمرين.</p>') + '</div>';
  const foodCard = '<div class="card" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h2 style="font-size:14px">أكله بالتفصيل</h2></div>' +
    (food.length ? food.map((day) =>
      '<div class="log-day"><div class="log-day-head"><b>' + esc(fmtDate(day.date)) + '</b><span>' + num(day.kcal) + ' سعرة · ' + num(day.pro) + ' جم بروتين</span></div>' +
      day.items.map((it) => '<div class="log-item"><b>' + esc(it.name || 'أكل') + '</b><span>' + esc((it.portion || '') + (Number(it.qty) && Number(it.qty) !== 1 ? ' × ' + it.qty : '')) + ' · ' + num(Math.round((Number(it.kcal) || 0) * (Number(it.qty) || 1))) + ' سعرة · ' + num(Math.round((Number(it.pro) || 0) * (Number(it.qty) || 1))) + ' جم</span></div>').join('') +
      '</div>').join('')
      : '<p class="sub">لسه مسجلش أكل.</p>') +
    '<p class="note" style="margin-top:8px">الصور (قبل/بعد) بتتخزن على تليفونه هو بس — مش بتوصل للسيرفر. الأرقام بتتحدث لما التطبيق يزامن.</p></div>';
  return '<section class="section">' + head + acct + sub + profile + progCard + workoutCard + foodCard + logCard +
    '<div style="height:12px"></div><button class="btn ghost block" data-action="dash-back">رجع للوحة التحكم</button></section>';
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
    const shots = photosOf(k).length;
    const label = i === 0 ? 'النهاردة' : i === 1 ? 'أمس' : DAY_NAMES[d.getDay()];
    rows.push('<div class="hist-row">' +
      '<div class="hist-day"><b>' + label + '</b><span>' + d.getDate() + ' ' + MONTH_NAMES[d.getMonth()] + '</span></div>' +
      '<div class="hist-bars">' +
        '<div class="hist-meta"><span>' + (t.kcal ? num(t.kcal) + ' سعرة' : 'مفيش تسجيل') + '</span><span>' + (t.pro ? num(t.pro) + ' جم بروتين' : '') + '</span>' + (shots ? '<span>📷 ' + shots + '</span>' : '') + '</div>' +
        '<div class="bar a"><i style="width:' + pct + '%"></i></div>' +
      '</div>' +
      '<div class="hist-dot ' + (worked ? 'ok' : 'no') + '">' + (worked ? '✓' : '·') + '</div>' +
    '</div>');
  }
  const prog = PROGRAMS[S.program];
  const di = dayIndex();
  const day = prog.days[di];
  const allDates = Object.keys(S.sets || {}).sort().reverse();
  const progRows = day.ex.map((ex, ei) => {
    const series = [];
    for (const d of allDates) {
      const top = topSetOn(d, S.program, di, ei);
      if (top) series.push(top);
      if (series.length >= 5) break;
    }
    if (!series.length) return '';
    const max = Math.max.apply(null, series.map((x) => x.kg)) || 1;
    const bars = series.slice().reverse().map((x) =>
      '<i style="height:' + Math.max(16, Math.round((x.kg / max) * 100)) + '%"></i>').join('');
    const last = series[0], before = series[1];
    const diff = before ? Math.round((last.kg - before.kg) * 10) / 10 : 0;
    const badge = !before ? '' : diff > 0
      ? '<span class="delta up">\u200e+' + diff + ' كجم</span>'
      : diff < 0 ? '<span class="delta down">\u200e' + diff + ' كجم</span>'
      : '<span class="delta same">ثابت</span>';
    return '<div class="prog-row">' +
      '<div class="prog-top"><span class="prog-name">' + esc(ex.n) + '</span>' + badge +
        '<span class="prog-val">' + last.kg + ' كجم × ' + last.reps + '</span></div>' +
      '<div class="prog-bars">' + bars + '</div>' +
    '</div>';
  }).join('');

  return timelineCard() + weightCard() + shotsCard() + (progRows
    ? '<section class="section">' +
        '<div class="section-head"><h2>تقدم الأوزان</h2><span class="note">' + esc(day.name) + '</span></div>' +
        '<div class="card">' + progRows + '</div>' +
      '</section>'
    : '') +
  '<section class="section">' +
    '<div class="card"><div class="kcal-block" style="margin-top:0">' +
      '<div class="ring"><svg width="104" height="104" viewBox="0 0 104 104"><circle class="track" cx="52" cy="52" r="44" fill="none" stroke-width="9"/></svg>' +
      '<div class="ring-mid"><b>' + st.workoutDays + '</b><span>' + (st.workoutDays === 1 ? 'يوم تمرين' : 'أيام تمرين') + '</span></div></div>' +
      '<div class="macros">' +
        '<div class="macro"><div class="macro-line"><span>متوسط السعرات</span><b>' + num(st.avg) + '</b></div><div class="bar a"><i style="width:' + (tg && tg.kcal ? Math.min(100, Math.round((st.avg / tg.kcal) * 100)) : 0) + '%"></i></div></div>' +
        '<div class="macro"><div class="macro-line"><span>هدف السعرات</span><b>' + num(tg ? tg.kcal : 0) + '</b></div><div class="bar"><i style="width:100%"></i></div></div>' +
        '<div class="macro"><div class="macro-line"><span>آخر ٧ أيام</span><b>' + (!st.avg ? 'لسه مفيش أكل مسجّل' : (st.avg >= (tg ? tg.kcal : 0) - 200 ? 'ماشي صح' : 'محتاج أكل أكتر')) + '</b></div></div>' +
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
    '<div class="field"><label>جنسك</label><div class="seg" id="segSex2">' +
      '<button data-action="set-sex2" data-v="m" class="' + (p.sex !== 'f' ? 'on' : '') + '">راجل</button>' +
      '<button data-action="set-sex2" data-v="f" class="' + (p.sex === 'f' ? 'on' : '') + '">ست</button>' +
    '</div></div>' +
    '<div class="field-row">' +
      '<div class="field"><label>الوزن (كجم)</label><input id="fWeight" type="number" inputmode="decimal" min="35" max="250" value="' + esc(p.weight) + '" placeholder="مثال: 75"></div>' +
      '<div class="field"><label>الطول (سم)</label><input id="fHeight" type="number" inputmode="numeric" min="120" max="220" value="' + esc(p.height) + '" placeholder="مثال: 175"></div>' +
    '</div>' +
    '<div class="field-row">' +
      '<div class="field"><label>السن</label><input id="fAge" type="number" inputmode="numeric" min="13" max="80" value="' + esc(p.age) + '" placeholder="مثال: 27"></div>' +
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
    '<p class="note" style="margin:2px 0 8px">التضخيم بيزوّد <b>٣٥٠ سعرة</b> على احتياجك اليومي، التنشيف بينقص <b>٥٠٠ سعرة</b>، والثبات بيمشي على احتياجك بالظبط.</p>' +
    '<div id="targetPreview" style="margin:4px 0 14px"></div>' +
    '<button class="btn primary block" data-action="save-profile">احفظ</button>' +
    (S.profile ? '<div style="height:10px"></div><button class="btn ghost block" data-action="wipe">مسح كل البيانات</button>' : '')
  );
  updatePreview();
}

/* ------------------------- شيت الحساب والبريميم ------------------------- */
function acctRow(o) {
  return '<button class="acct-row' + (o.prime ? ' prime' : '') + (o.locked ? ' locked' : '') + '" data-action="' + o.action + '">' +
    '<span class="acct-txt"><b>' + o.title + '</b><span>' + o.sub + '</span></span>' +
    (o.locked ? '<span class="acct-lock">' + LOCK_SVG + '</span>' : '<span class="chev">‹</span>') +
  '</button>';
}

/* ------------------------- شاشة الحساب (أول دخول) ------------------------- */
let authMode = 'signup';
let signupSex = 'm';
let pendingPremium = false;
function viewAuth() {
  const su = authMode === 'signup';
  return '<section class="section auth-sec">' +
    '<div class="auth-head">' +
      '<div class="auth-logo">🏋️</div>' +
      '<h2>تمرين</h2>' +
      '<p>' + (su ? 'اعمل حسابك في ثانية — بياناتك وبرنامجك يتحفظوا، وترجع تلاقيهم زي ما سيبتهم.' : 'ادخل بحسابك وهتلاقي برنامجك وبياناتك زي ما سيبتهم.') + '</p>' +
    '</div>' +
    '<div class="auth-tabs">' +
      '<button class="auth-tab' + (su ? ' on' : '') + '" data-action="auth-mode" data-mode="signup">حساب جديد</button>' +
      '<button class="auth-tab' + (!su ? ' on' : '') + '" data-action="auth-mode" data-mode="signin">دخول</button>' +
    '</div>' +
    (su ? '<div class="field"><label>اسمك</label><input id="aName" type="text" autocomplete="name" placeholder="اسمك"></div>' : '') +
    (su ? '<div class="field"><label>إيميلك</label><input id="aMail" type="email" dir="ltr" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="name@example.com"></div>' +
      '<p class="note" style="margin:-2px 0 10px">بنستخدم الإيميل في تحديثات التطبيق وحسابك بس — مش بنبيعه ولا بنبعته لحد.</p>' : '') +
    (su ? '<div class="field"><label>جنسك</label><div class="seg" id="segSex">' +
      '<button data-action="set-sex" data-v="m" class="' + (signupSex !== 'f' ? 'on' : '') + '">راجل</button>' +
      '<button data-action="set-sex" data-v="f" class="' + (signupSex === 'f' ? 'on' : '') + '">ست</button>' +
    '</div><p class="note" style="margin:-2px 0 10px">المعادلة اللي بتحسب سعراتك بتفرق بين الراجل والست، عشان كده بنسأل.</p></div>' : '') +
    '<div class="field"><label>' + (su ? 'اسم المستخدم' : 'اسم المستخدم أو الإيميل') + '</label><input id="aUser" type="text" dir="ltr" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="' + (su ? 'اسم المستخدم' : 'اسم المستخدم أو الإيميل') + '"></div>' +
    '<div class="field"><label>الباسورد</label><input id="aPass" type="password" dir="ltr" autocomplete="' + (su ? 'new-password' : 'current-password') + '" placeholder="٨ حروف على الأقل"></div>' +
    '<p class="note" id="aErr" style="color:var(--fat);display:none"></p>' +
    (su ? '<p class="note legal-line">بإنشاء الحساب أنت موافق على <a href="./privacy/" target="_blank" rel="noopener">سياسة الخصوصية</a> — وزنك وأكلك وتمارينك بيتحفظوا على السيرفر عشان تلاقيهم على أي تليفون.</p>' : '') +
    '<button class="btn primary block" data-action="auth-submit">' + (su ? 'اعمل الحساب' : 'دخول') + '</button>' +
    (su ? '' : '<p class="note" style="margin-top:10px;text-align:center"><button class="link" data-action="open-recover">نسيت الباسورد؟</button></p>') +
    '<p class="note" style="margin-top:12px;text-align:center">حسابك بيحفظ البرنامج والتمارين والأكل — على أي تليفون.</p>' +
    '<p class="note" style="margin-top:6px;text-align:center"><button class="link" data-action="open-video">شوف شرح التطبيق — دقيقة و٢٠ ثانية</button></p>' +
  '</section>';
}

function signupModePass(pw) {
  if (pw.length < 8) return 'الباسورد ٨ حروف على الأقل';
  if (!/[A-Za-z\u0600-\u06FF]/.test(pw) || !/[0-9]/.test(pw)) return 'الباسورد لازم فيه حرف ورقم';
  return '';
}
async function authSubmit() {
  const u = (el('aUser') ? el('aUser').value.trim() : '');
  const pw = (el('aPass') ? el('aPass').value : '');
  const nm = (el('aName') ? el('aName').value.trim() : '');
  const mail = (el('aMail') ? el('aMail').value.trim().toLowerCase() : '');
  const errBox = el('aErr');
  const fail = (msg, fieldId) => {
    if (errBox) {
      errBox.textContent = msg;
      errBox.style.display = 'block';
      try { errBox.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    }
    const f = fieldId && el(fieldId);
    if (f) { try { f.focus({ preventScroll: true }); } catch (e) {} }
  };
  if (errBox) { errBox.textContent = ''; errBox.style.display = 'none'; }
  if (u.length < 3) return fail('اسم المستخدم 3 حروف على الأقل — اكتب ٣ حروف على الأقل', 'aUser');
  if (authMode === 'signup') {
    if (!mail) return fail('اكتب إيميلك — محتاجينه عشان نبعتلك تحديثات التطبيق', 'aMail');
    if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(mail)) return fail('الإيميل مش مظبوط — اكتبه زي name@example.com', 'aMail');
    const pp = signupModePass(pw); if (pp) return fail(pp, 'aPass');
  }
  else if (pw.length < 8) return fail('الباسورد ٨ حروف على الأقل', 'aPass');
  const btn = document.querySelector('[data-action="auth-submit"]');
  if (btn) { btn.disabled = true; btn.textContent = 'لحظة…'; }
  try {
    const signup = authMode === 'signup';
    /* مفيش رفع لأي بيانات محلية وقت التسجيل: الحساب الجديد بيبدأ فاضي،
       والبيانات بتيجي من السيرفر بس بعد الدخول. */
    const payload = signup ? { u: u, p: pw, name: nm, email: mail } : { u: u, p: pw };
    const res = await apiCall(signup ? '/api/signup' : '/api/signin', { method: 'POST', body: JSON.stringify(payload) });
    /* التسجيل الجديد مابيتفعّلش غير بكود على الإيميل */
    if (signup && res && res.need_verify) {
      pendingVerify = { u: res.u, email: res.email_masked || maskEmail(mail) };
      resendUntil = Date.now() + 45000;
      render();
      startResendTimer();
      toast(res.resent ? 'بعتنالك كود جديد على إيميلك' : 'بعتنا كود ٦ أرقام على إيميلك');
      return;
    }
    /* الحساب اتغير: امسح كل حالة محلية قديمة قبل ما نحط بيانات الحساب الجديد */
    wipeLocalState();
    clearTimeout(syncTimer);
    S = defaultState();
    setSession({ token: res.token, u: res.user.u, name: res.user.name, tier: res.user.tier || 'free', owner: !!res.user.owner, expires: res.user.expires || '', since: Date.now() });
    if (signup) S.legal = { v: 1, at: Date.now() };   // سجل الموافقة على سياسة الخصوصية
    applyServerUser(res.user);
    save(); render();
    if (res && res.mail_failed) {
      /* الإيميل واقف عندنا: الحساب اتعمل والمستخدم داخل عادي، بس بنقوله بصراحة */
      toast('حسابك اتعمل ✓ — مقدرناش نبعت كود التأكيد دلوقتي، وهنبعتلك واحد أول ما الإرسال يرجع');
    } else {
      toast(signup ? 'الحساب اتعمل ✓' : 'أهلاً بيك تاني 👋');
    }
    const needProfile = !S.profile;
    const openProfileNext = () => { draftProfile = { goal: 'bulk', activity: 'mid', sex: signupSex }; openProfileSheet(); };
    if (signup && res.recovery) {
      /* كود الاسترجاع خطوة لوحدها: بنعرضه الأول، وبياناتك بعد ما يقول «حفظت الكود» */
      setTimeout(() => { showRecoverySheet(res.recovery); profileAfterRc = needProfile ? openProfileNext : null; }, 200);
    } else if (needProfile) {
      setTimeout(openProfileNext, 300);
    }
    if (pendingPremium) { pendingPremium = false; setTimeout(() => openPremiumForm(), 600); }
  } catch (e) {
    if (e.code === 'pending_exists') {
      pendingVerify = { u: u, email: maskEmail(mail) };
      resendUntil = Date.now() + 45000;
      render();
      startResendTimer();
      toast('بعتنا كود جديد على إيميلك');
      return;
    }
    if (e.code === 'not_verified') {
      pendingVerify = { u: u, email: maskEmail(mail) || 'إيميلك' };
      render();
      toast('حسابك مستني تأكيد الإيميل');
      return;
    }
    const map = {
      exists: 'الاسم ده متاخد — جرّب اسم تاني أو ادخل بحسابك',
      pending_exists: 'فيه حساب مستني تأكيد الإيميل بالاسم ده — بعتنالك كود جديد',
      email_pending: 'الإيميل ده مستني تأكيد على اسم مستخدم تاني — افتح الإيميل وأكد، أو استخدم إيميل تاني',
      not_verified: 'حسابك لسه مش متفعل — اكتب الكود اللي بعتناه على إيميلك',
      mail_fail: 'فيه مشكلة عندنا في إرسال الإيميلات دلوقتي — مش من عندك. جرّب تاني بعد نص ساعة، ولو فضلت كلّمنا',
      code_rate: 'بعتنا ٣ أكواد على الإيميل ده في آخر ساعة — استنى شوية وجرّب تاني',
      need_email: 'اكتب إيميلك — محتاجينه عشان نبعتلك تحديثات التطبيق',
      bad_email: 'الإيميل مش مظبوط — اكتبه زي name@example.com',
      email_taken: 'الإيميل ده متسجل بحساب تاني — استخدم إيميل تاني أو ادخل بحسابك',
      bad_credentials: 'اليوزر أو الباسورد غلط',
      locked: 'حاولت كتير — استنى ١٥ دقيقة وجرّب تاني',
      bad_pass: 'الباسورد ٨ حروف على الأقل وفيه حرف ورقم',
      weak_pass: 'الباسورد لازم ٨ حروف على الأقل وفيه حرف ورقم',
      common_pass: 'الباسورد ده سهل — جرّب واحد تاني',
      rate_month: 'مسموح بحساب واحد في الشهر من الجهاز ده — لو نسيت باسوردك استخدم استرجاع الباسورد',
      captcha: 'التحقق البشري مش مظبوط — حدّث الصفحة وجرّب تاني',
      bad_domain: 'الإيميل ده مؤقت — استخدم إيميل حقيقي',
      bad_user: 'اسم المستخدم لازم حروف إنجليزي وأرقام بس (3-40)',
      burst: 'محاولات كتير — استنى دقيقة وجرّب تاني',
      no_store: 'السيرفر مش جاهز للحسابات دلوقتي'
    };
    fail(map[e.code] || 'مش عارف أوصل للسيرفر — اتأكد من النت وجرّب تاني');
  } finally {
    const b2 = document.querySelector('[data-action="auth-submit"]');
    if (b2) { b2.disabled = false; b2.textContent = authMode === 'signup' ? 'اعمل الحساب' : 'دخول'; }
  }
}

/* ------------------------- تأكيد الإيميل بكود ------------------------- */
let pendingVerify = null;      // { u, email } — التسجيل اللي مستني الكود
let verifyBusy = false;
let resendUntil = 0;
let resendTimer = null;
function maskEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  const at = s.indexOf('@');
  if (at < 1) return s;
  const nm = s.slice(0, at), dom = s.slice(at + 1);
  return nm.slice(0, Math.min(2, nm.length)) + '***@' + dom;
}
function viewVerify() {
  const pv = pendingVerify || {};
  const wait = Math.max(0, Math.ceil((resendUntil - Date.now()) / 1000));
  return '<section class="section auth-sec">' +
    '<div class="auth-head">' +
      '<div class="auth-logo">📩</div>' +
      '<h2>أكد إيميلك</h2>' +
      '<p>بعتنا كود ٦ أرقام على <b dir="ltr">' + esc(pv.email || '') + '</b> — اكتبه تحت عشان نفعّل حسابك.</p>' +
    '</div>' +
    '<div class="field"><label>كود التفعيل</label>' +
      '<input id="vCode" type="text" dir="ltr" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" style="text-align:center;font-size:24px;letter-spacing:8px;font-weight:700">' +
    '</div>' +
    '<p class="note" id="vErr" style="color:var(--fat);display:none"></p>' +
    '<button class="btn primary block" data-action="verify-submit">أكد الحساب</button>' +
    '<p class="note" style="margin-top:12px;text-align:center"><button class="link" id="vResend" data-action="verify-resend"' + (wait > 0 ? ' disabled' : '') + '>' + (wait > 0 ? 'ابعت تاني بعد ' + wait + ' ث' : 'ابعت الكود تاني') + '</button></p>' +
    '<p class="note" style="margin-top:6px;text-align:center"><button class="link" data-action="verify-back">غيّر الإيميل أو البيانات</button></p>' +
    '<p class="note" style="margin-top:14px;text-align:center">الكود صالح ١٠ دقايق. لو مش لاقيه في الوارد، بص في السبام.</p>' +
  '</section>';
}
function startResendTimer() {
  clearInterval(resendTimer);
  resendTimer = setInterval(() => {
    const b = el('vResend');
    if (!b) { clearInterval(resendTimer); return; }
    const left = Math.ceil((resendUntil - Date.now()) / 1000);
    if (left > 0) { b.disabled = true; b.textContent = 'ابعت تاني بعد ' + left + ' ث'; }
    else { b.disabled = false; b.textContent = 'ابعت الكود تاني'; clearInterval(resendTimer); }
  }, 1000);
}
function afterAuthOk(res) {
  wipeLocalState();
  clearTimeout(syncTimer);
  S = defaultState();
  setSession({ token: res.token, u: res.user.u, name: res.user.name, tier: res.user.tier || 'free', owner: !!res.user.owner, expires: res.user.expires || '', since: Date.now() });
  S.legal = { v: 1, at: Date.now() };   // سجل الموافقة على سياسة الخصوصية
  applyServerUser(res.user);
  save(); render();
  const needProfile = !S.profile;
  const openProfileNext = () => { draftProfile = { goal: 'bulk', activity: 'mid', sex: signupSex }; openProfileSheet(); };
  if (res.recovery) {
    setTimeout(() => { showRecoverySheet(res.recovery); profileAfterRc = needProfile ? openProfileNext : null; }, 200);
  } else if (needProfile) {
    setTimeout(openProfileNext, 300);
  }
  if (pendingPremium) { pendingPremium = false; setTimeout(() => openPremiumForm(), 600); }
}
async function verifySubmit() {
  if (verifyBusy || !pendingVerify) return;
  const inp = el('vCode');
  const code = (inp ? inp.value : '').replace(/[^0-9]/g, '');
  const errBox = el('vErr');
  const fail = (m) => {
    if (errBox) { errBox.textContent = m; errBox.style.display = 'block'; errBox.scrollIntoView({ block: 'nearest' }); }
  };
  if (code.length !== 6) return fail('اكتب الـ٦ أرقام كلهم');
  const btn = document.querySelector('[data-action="verify-submit"]');
  verifyBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'بنتأكد…'; }
  try {
    const res = await apiCall('/api/verify', { method: 'POST', body: JSON.stringify({ u: pendingVerify.u, code: code }) });
    pendingVerify = null;
    resendUntil = 0;
    clearInterval(resendTimer);
    afterAuthOk(res);
    toast('حسابك اتفعّل ✓ أهلاً بيك');
  } catch (e) {
    const c = e.code || '';
    const map = {
      code_wrong: 'الكود غلط — اتأكد من الأرقام وجرّب تاني',
      bad_code: 'اكتب الـ٦ أرقام كلهم',
      code_expired: 'الكود انتهى وقته — اضغط «ابعت الكود تاني»',
      code_tries: 'جرّبت ٣ مرات — اضغط «ابعت الكود تاني» عشان يوصلك كود جديد',
      code_rate: 'بعتنا ٣ أكواد على الإيميل ده في آخر ساعة — استنى شوية وجرّب تاني',
      no_pending: 'التسجيل ده انتهى — اعمل الحساب من الأول',
      email_taken: 'الإيميل ده اتسجل بحساب تاني',
      exists: 'الاسم ده متاخد — اعمل حساب باسم تاني',
      burst: 'محاولات كتير — استنى دقيقة وجرّب',
      mail_fail: 'فيه مشكلة عندنا في إرسال الإيميلات دلوقتي — جرّب تاني بعد نص ساعة'
    };
    fail(map[c] || 'مش عارف أتأكد من الكود دلوقتي — اتأكد من النت وجرّب تاني');
  } finally {
    verifyBusy = false;
    const b2 = document.querySelector('[data-action="verify-submit"]');
    if (b2) { b2.disabled = false; b2.textContent = 'أكد الحساب'; }
  }
}
async function verifyResend() {
  if (!pendingVerify) return;
  if (Date.now() < resendUntil) return;
  const btn = el('vResend');
  if (btn) { btn.disabled = true; btn.textContent = 'بنبعت…'; }
  try {
    await apiCall('/api/resend', { method: 'POST', body: JSON.stringify({ u: pendingVerify.u }) });
    resendUntil = Date.now() + 60000;
    toast('بعتنا كود جديد على إيميلك');
  } catch (e) {
    const c = e.code || '';
    const map = {
      too_soon: 'استنى شوية قبل ما تطلب كود تاني',
      code_rate: 'بعتنا أكواد كتير — استنى ساعة وجرّب',
      no_pending: 'التسجيل ده انتهى — اعمل الحساب من الأول',
      mail_fail: 'فيه مشكلة عندنا في إرسال الإيميلات دلوقتي — جرّب تاني بعد نص ساعة',
      burst: 'محاولات كتير — استنى دقيقة'
    };
    toast(map[c] || 'مش عارف أبعت الكود دلوقتي');
    if (c === 'too_soon' || c === 'burst') resendUntil = Date.now() + 30000;
  }
  startResendTimer();
}

let lastRecovery = '';
let recoveryLock = false;
let profileAfterRc = null;
function showRecoverySheet(code, note) {
  lastRecovery = code;
  recoveryLock = true;                       // الشيت مش بيتقفل غير بزر «حفظت الكود»
  openSheet(
    '<h3>خطوة أخيرة: كود الاسترجاع</h3>' +
    '<p class="sub">' + (note || 'ده الكود اللي ترجّع بيه حسابك لو نسيت الباسورد.') + '</p>' +
    '<div class="warn-box"><b>⚠️ الكود ده هو الطريقة الوحيدة لاسترجاع حسابك</b>' +
      '<span>لو ضاع الباسورد ومعاكش الكود، مش هتقدر تدخل على حسابك تاني. صوّره أو احفظه في مكان آمن دلوقتي — مش هيتعرض تاني.</span></div>' +
    '<div class="pay-num" dir="ltr">' + esc(code) + '</div>' +
    '<button class="btn ghost block" data-action="copy-rc">انسخ الكود</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn primary block" data-action="rc-done">حفظت الكود — يلا نبدأ</button>'
  );
}

function openRecoverSheet() {
  openSheet(
    '<h3>نسيت الباسورد</h3>' +
    '<p class="sub">اكتب اسم المستخدم وكود الاسترجاع اللي خدته وقت التسجيل، وبعدها تحط باسورد جديد.</p>' +
    '<div class="field"><label>اسم المستخدم</label><input id="rcUser" type="text" dir="ltr" autocapitalize="none" spellcheck="false" placeholder="اسم المستخدم"></div>' +
    '<div class="field"><label>كود الاسترجاع</label><input id="rcCode" type="text" dir="ltr" autocapitalize="characters" spellcheck="false" placeholder="كود الاسترجاع"></div>' +
    '<div class="field"><label>الباسورد الجديد</label><input id="rcPass" type="password" dir="ltr" placeholder="٨ حروف على الأقل"></div>' +
    '<button class="btn primary block" data-action="recover-submit">غيّر الباسورد</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="open-wa">الكود ضاع؟ كلّمنا على واتساب</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

async function recoverSubmit() {
  const u = (el('rcUser') ? el('rcUser').value.trim() : '');
  const code = (el('rcCode') ? el('rcCode').value.trim() : '');
  const pw = (el('rcPass') ? el('rcPass').value : '');
  if (u.length < 3) { toast('اكتب اسم المستخدم'); return; }
  if (code.length < 8) { toast('اكتب كود الاسترجاع كامل'); return; }
  if (pw.length < 8) { toast('الباسورد الجديد ٨ حروف على الأقل'); return; }
  try {
    const res = await apiCall('/api/recover', { method: 'POST', body: JSON.stringify({ u: u, code: code, p: pw }) });
    setSession({ token: res.token, u: res.user.u, name: res.user.name, tier: res.user.tier || 'free', owner: !!res.user.owner, expires: res.user.expires || '', since: Date.now() });
    applyServerUser(res.user);
    save(); render();
    toast('الباسورد اتغير ✓');
    if (res.recovery) showRecoverySheet(res.recovery, 'الكود القديم اتستخدم وخلص. ده كود جديد لحسابك — احفظه.');
  } catch (e) {
    toast(e.code === 'bad_code' ? 'الكود غلط — اتأكد منه' : e.code === 'no_recovery' ? 'الحساب ده مالوش كود استرجاع — كلّم صاحب التطبيق' : 'مش عارف أرجّع الحساب دلوقتي');
  }
}

function openAccountSheet() {
  const on = isPremium();
  const name = accountName();
  const initial = esc((name || 'Y').trim().charAt(0));
  openSheet(
    '<div class="acct-head">' +
      '<div class="acct-ava' + (on ? ' premium' : '') + '">' + (on ? '⭐' : initial) + '</div>' +
      '<div class="acct-id"><b>' + esc(name) + '</b>' +
        '<span class="acct-state' + (on ? ' on' : '') + '">' + (on ? 'بريميم' : 'حساب عادي') + '</span></div>' +
    '</div>' +
    '<div class="acct-group">' +
      (on
        ? '<div class="acct-row prime"><span class="acct-txt"><b>حساب بريميم مفعّل</b><span>التشريح وتحليل الأكل بالـAI مفتوحين' + ((session() || {}).expires ? ' · لحد ' + fmtDate(session().expires) : '') + '</span></span><span class="acct-ok">✓</span></div>'
        : acctRow({ action: 'open-premium-form', prime: true, title: '⭐ سجل بحساب بريميم', sub: 'يفتح التشريح وتحليل الأكل بالـAI' })) +
      acctRow({ action: 'edit-profile', title: 'بياناتك وأهدافك', sub: 'الوزن والطول والهدف' }) +
      (!(S.email || '') ? acctRow({ action: 'open-set-email', title: 'ضيف إيميلك', sub: 'عشان نبعتلك تحديثات التطبيق (اختياري)' }) : '') +
      ((session() || {}).owner ? acctRow({ action: 'open-dashboard', title: 'لوحة التحكم', sub: 'المستخدمين والاشتراكات والفلوس' }) : '') +
      ((session() || {}).owner ? acctRow({ action: 'open-requests', title: 'طلبات الاشتراك', sub: 'موافقة على طلبات الدفع' }) : '') +
      acctRow({ action: 'open-remind', title: 'تذكير التمرين', sub: (remind().on ? DAY_SHORT.filter((d, i) => remind().days.indexOf(i) > -1).join(' · ') + ' — ' + remind().time : 'مطفي') }) +
      acctRow({ action: 'open-notif', title: 'الإشعارات على التليفون', sub: (isIOS() && !isStandalone() ? 'على الآيفون: ضيف التطبيق للشاشة الرئيسية الأول' : 'تنبيه يومي لو لسه ما تمرنتش') }) +
      acctRow({ action: 'open-muscles', title: 'تشريح التمرين', sub: 'عضلات الجسم وتمارينها', locked: !on }) +
      acctRow({ action: 'open-ai', title: 'تحليل الأكل بالـAI', sub: 'صورة الأكل تتقرا سعرات وبروتين', locked: !on }) +
      acctRow({ action: 'open-req-status', title: 'حالة طلب الاشتراك', sub: 'تابع طلبك برقم الطلب' }) +
      acctRow({ action: 'open-wa', title: 'كلّمنا على واتساب', sub: 'سؤال أو مشكلة أو تفعيل اشتراك · ' + waPhoneText() }) +
      acctRow({ action: 'open-privacy', title: 'سياسة الخصوصية', sub: 'بياناتك بتتخزن فين وإزاي بتتحمي' }) +
    '</div>' +
    '<button class="btn ghost block" data-action="logout">تسجيل خروج</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block danger" data-action="ask-delete">امسح حسابي وبياناتي</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
}

let payPlan = null;
function openPremiumForm() {
  const cards = PLANS.map((p) =>
    '<button class="plan-pick' + (p.id === PLANS[0].id ? ' hot' : '') + '" data-action="pick-plan" data-id="' + p.id + '">' +
      '<b>' + p.name + '</b>' +
      '<span class="pp-price">' + p.price + ' ' + CURRENCY + '</span>' +
      '<em>' + p.note + '</em>' +
    '</button>').join('');
  openSheet(
    '<h3>اشتراك بريميم</h3>' +
    '<p class="sub">التشريح وتحليل صورة الأكل بالـAI للمشتركين. اختار الباقة اللي تناسبك:</p>' +
    '<div class="plan-picks">' + cards + '</div>' +
    '<div class="or-line">أو</div>' +
    '<div class="field"><label>كود الاشتراك</label><input id="pCode" type="text" dir="ltr" autocapitalize="characters" spellcheck="false" placeholder="TAMREEN-XXXX"></div>' +
    '<p class="note" id="pErr" style="color:var(--fat);margin:-4px 0 12px;display:none">الكود مش صح — اتأكد منه وجرّب تاني.</p>' +
    '<button class="btn primary block" data-action="premium-activate">فعّل بكود</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
  setTimeout(() => { const c = el('pCode'); if (c) c.focus(); }, 120);
}

function openPaySteps(planId) {
  const p = PLANS.find((x) => x.id === planId) || PLANS[0];
  payPlan = p;
  openSheet(
    '<h3>الدفع بفودافون كاش</h3>' +
    '<div class="pay-amt"><b>' + p.price + ' ' + CURRENCY + '</b><span>باقة ' + p.name + '</span></div>' +
    '<div class="pay-steps">' +
      '<div class="ps"><i>1</i><div><b>حوّل ' + p.price + ' ' + CURRENCY + ' على الرقم ده</b>' +
        '<div class="pay-num" dir="ltr">' + esc(VODAFONE_CASH) + '</div>' +
        '<span class="ps-name">صاحب المحفظة: ' + esc(VODAFONE_NAME) + '</span>' +
        '<button class="link" data-action="copy-vc">انسخ الرقم</button></div></div>' +
      '<div class="ps"><i>2</i><div><b>خد رقم العملية</b><span>هتلاقيه في رسالة التأكيد من فودافون كاش بعد التحويل.</span></div></div>' +
      '<div class="ps"><i>3</i><div><b>ابعت الطلب تحت</b><span>اكتب الرقم اللي حوّلت منه ورقم العملية، وهنراجع ونفعّل الاشتراك خلال ٢٤ ساعة، وتقدر تتابع حالته برقم الطلب اللي هيظهرلك.</span></div></div>' +
    '</div>' +
    '<p class="note" style="margin:-2px 0 12px">مدة الاشتراك: ' + esc(p.name) + ' — ' + esc(p.note) + '.</p>' +
    '<p class="note" style="margin:-6px 0 12px">مشكلة في التحويل أو سؤال؟ كلّمنا على واتساب ' + waNumLink() + '</p>' +
    '<div class="field"><label>الرقم اللي حوّلت منه</label><input id="rPhone" type="tel" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx"></div>' +
    '<div class="field"><label>رقم عملية التحويل</label><input id="rTxn" type="text" dir="ltr" inputmode="numeric" placeholder="من رسالة فودافون كاش"></div>' +
    '<div class="field"><label>ملاحظة (اختياري)</label><input id="rNote" type="text" placeholder="أي تفاصيل تحب تضيفها"></div>' +
    '<button class="btn primary block" data-action="req-send">ابعت الطلب</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="open-premium-form">رجع للباقات</button>'
  );
}

function openSetEmailSheet() {
  openSheet(
    '<h3>ضيف إيميلك</h3>' +
    '<p class="sub">بنستخدم الإيميل في تحديثات التطبيق وحسابك بس. لو مضفتهوش، حسابك شغال عادي — ده اختياري.</p>' +
    '<div class="field"><label>إيميلك</label><input id="seMail" type="email" dir="ltr" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="name@example.com" value="' + esc(S.email || '') + '"></div>' +
    '<p class="note" id="seErr" style="color:var(--fat);display:none"></p>' +
    '<button class="btn primary block" data-action="set-email">احفظ الإيميل</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
  setTimeout(() => { const i = el('seMail'); if (i) i.focus(); }, 120);
}
let lastReqId = '';
function openReqStatus() {
  openSheet(
    '<h3>حالة طلب الاشتراك</h3>' +
    '<p class="sub">اكتب رقم الطلب اللي ظهرلك بعد ما بعت التحويل.</p>' +
    '<div class="field"><label>رقم الطلب</label><input id="stId" type="text" dir="ltr" autocapitalize="none" spellcheck="false" placeholder="مثال: r1a2b3c4d"></div>' +
    '<div id="stOut"></div>' +
    '<button class="btn primary block" data-action="req-status">شوف الحالة</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="open-wa">محتاج مساعدة — كلّمنا</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إغلاق</button>'
  );
  const i = el('stId');
  if (i && lastReqId) i.value = lastReqId;
}
function paintReqStatus(rec) {
  const box = el('stOut');
  if (!box) return;
  const label = rec.status === 'approved' ? 'اتفعّل ✓' : 'مستني المراجعة';
  box.innerHTML = '<div class="card" style="margin:10px 0"><div class="kv"><span>الباقة</span><b>' + esc(rec.planName || '') + '</b></div>' +
    '<div class="kv"><span>المبلغ</span><b>' + num(rec.amount || 0) + ' ' + CURRENCY + '</b></div>' +
    '<div class="kv"><span>الحالة</span><b>' + esc(label) + '</b></div>' +
    '<div class="kv"><span>وقت الطلب</span><b>' + esc(agoText(rec.ts)) + '</b></div></div>';
}
function waHref() {
  const n = (typeof WHATSAPP_NUMBER !== 'undefined' ? String(WHATSAPP_NUMBER) : '').replace(/[^0-9]/g, '');
  return n ? 'https://wa.me/' + n : '';
}
function waPhoneText() {
  if (typeof WHATSAPP_DISPLAY !== 'undefined' && WHATSAPP_DISPLAY) return String(WHATSAPP_DISPLAY);
  return (typeof WHATSAPP_NUMBER !== 'undefined' ? String(WHATSAPP_NUMBER) : '');
}
function waNumLink() {
  const href = waHref();
  const num = waPhoneText();
  if (!href || !num) return '';
  return '<a class="link wa-num" href="' + href + '" target="_blank" rel="noopener" dir="ltr">' + esc(num) + '</a>';
}
function waOpen() {
  const n = (typeof WHATSAPP_NUMBER !== 'undefined' ? String(WHATSAPP_NUMBER) : '').replace(/[^0-9]/g, '');
  if (!n) { toast('رقم الواتساب لسه مش متظبط — قريب'); return; }
  window.open('https://wa.me/' + n, '_blank', 'noopener');
}
function copyText(txt) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast('الرقم اتنسخ')).catch(() => legacyCopy(txt));
      return;
    }
  } catch (e) {}
  legacyCopy(txt);
}
function legacyCopy(txt) {
  try {
    const ta = document.createElement('textarea');
    ta.value = txt; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    toast('الرقم اتنسخ');
  } catch (e) { toast('انسخ الرقم بإيدك: ' + txt); }
}

function openPremiumRequired(feature) {
  openSheet(
    '<div class="lock-big">' + LOCK_SVG + '</div>' +
    '<h3 style="text-align:center">محتاج حساب بريميم</h3>' +
    '<p class="sub" style="text-align:center">' + (feature ? esc(feature) + ' متاح مع بريميم.' : 'المحتوى ده متاح مع بريميم.') + ' سجّل بحساب بريميم وافتحه على طول.</p>' +
    '<div class="pay-amt"><b>' + PLANS[0].price + ' ' + CURRENCY + ' / شهر</b><span>أو كود اشتراك</span></div>' +
    '<button class="btn primary block" data-action="open-premium-form">شوف الطرق</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="open-wa">كلّمنا على واتساب</button>' +
    (waHref() ? '<p class="note" style="text-align:center;margin:8px 0 0">واتساب: ' + waNumLink() + '</p>' : '') +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">مش دلوقتي</button>'
  );
}

function openDeleteSheet() {
  openSheet(
    '<h3>مسح الحساب نهائيًا؟</h3>' +
    '<p class="sub">هيتشال حسابك وكل اللي فيه — برنامجك وأوزانك وأكلك — من السيرفر، وكمان صورك من التليفون. مش هينفع نرجّعها تاني.</p>' +
    '<p class="note" style="color:var(--fat);margin:0 0 12px">لو مشترك مدفوع، الاشتراك مش بيرجع والفلوس مش بتترد.</p>' +
    '<button class="btn primary block danger" data-action="do-delete">أيوه، امسح كل حاجة</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">لا، خليني</button>'
  );
}
async function deleteAccount() {
  const btn = document.querySelector('[data-action="do-delete"]');
  if (btn) { btn.disabled = true; btn.textContent = 'بنمسح…'; }
  const s = session();
  if (s && s.token) {
    try {
      await apiCall('/api/delete', { method: 'POST', body: '{}' });
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'أيوه، امسح كل حاجة'; }
      toast(e.code === 'auth' ? 'الجلسة خلصت — ادخل تاني وامسح' : 'مش عارف أوصل للسيرفر — جرّب تاني');
      return;
    }
  }
  killRest();
  wipeLocalState();
  try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  try { indexedDB.deleteDatabase(photoDBName()); } catch (e) {}
  setSession(null);
  S = defaultState();
  closeSheet();
  render();
  openSheet('<div class="lock-big">✓</div>' +
    '<h3 style="text-align:center">حسابك اتمسح</h3>' +
    '<p class="sub" style="text-align:center">كل بياناتك اتمسحت من السيرفر ومن التليفون — مفيش حاجة بقت محفوظة.</p>' +
    '<button class="btn primary block" data-action="close-sheet">تمام</button>');
}

let pendingSet = null;
function openSetSheet(o) {
  const cur = setEntry(setsOf(todayKey())[o.key]);
  const prev = lastSetFor(S.program, dayIndex(), o.ei);
  pendingSet = {
    key: o.key, name: o.name, ei: o.ei,
    kg: (cur && cur.kg) || (prev && prev.kg) || 0,
    reps: (cur && cur.reps) || (prev && prev.reps) || (parseInt(o.reps, 10) || 8),
    prev: prev
  };
  drawSetSheet();
}
function drawSetSheet() {
  const p = pendingSet;
  if (!p) return;
  const prevText = p.prev ? (p.prev.kg + ' كجم × ' + p.prev.reps + ' عدّة') : '';
  openSheet(
    '<h3>' + esc(p.name) + '</h3>' +
    '<p class="sub">سجّل الوزن والعدّات — بنقارن بآخر مرة عشان تشوف تقدمك.</p>' +
    '<div class="stepper"><span>الوزن (كجم)</span><div class="step-ctl">' +
      '<button data-action="set-kg-down">−</button><b id="kgVal">' + p.kg + '</b><button data-action="set-kg-up">+</button></div></div>' +
    '<div class="stepper"><span>العدّات</span><div class="step-ctl">' +
      '<button data-action="set-reps-down">−</button><b id="repsVal">' + p.reps + '</b><button data-action="set-reps-up">+</button></div></div>' +
    (prevText ? '<p class="note" style="margin-top:2px">آخر مرة: ' + prevText + '</p>' : '') +
    '<button class="btn primary block" data-action="confirm-set">خلصت المجموعة</button>' +
    '<div style="height:10px"></div>' +
    '<button class="btn ghost block" data-action="close-sheet">إلغاء</button>'
  );
}

let draftProfile = null;
function readDraft() {
  const g = (id) => (el(id) ? el(id).value.trim() : '');
  const base = draftProfile || S.profile || { goal: 'bulk', activity: 'mid' };
  return {
    name: g('fName'), weight: g('fWeight'), height: g('fHeight'), age: g('fAge'),
    sex: base.sex === 'f' ? 'f' : 'm',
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
/* كل الأكشنز المسموحة قبل تسجيل الدخول: شاشة الدخول/التسجيل/تأكيد الإيميل والصفحة التعريفية.
   أي أكشن هنا لازم يشتغل من غير حساب — وإلا المستخدم بياخد توست «اعمل حساب الأول»
   بدل ما الزرار يعمل اللي مكتوب عليه. */
const PRE_AUTH_ACTIONS = [
  'auth-mode', 'auth-submit', 'set-sex',
  'verify-submit', 'verify-resend', 'verify-back',
  'land-enter', 'land-signin', 'open-video', 'demo-day', 'demo-set',
  'open-recover', 'recover-submit', 'copy-rc',
  'open-premium-form', 'close-sheet'
];
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t || t.id !== 'buildSearch') return;
  buildQ = t.value.trim();
  const box = document.getElementById('bList');
  if (box) box.innerHTML = buildRowsHtml();
});
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  if (t.tagName === 'A') e.preventDefault();
  const a = t.dataset.action;

  if (a === 'close-sheet') { if (recoveryLock) return; closeSheet(); return; }
  if (a === 'rc-done') {
    recoveryLock = false;
    closeSheet();
    const next = profileAfterRc; profileAfterRc = null;
    if (next) setTimeout(next, 150);
    return;
  }

  // من غير حساب: الأكشنز المسموحة بس (تسجيل/دخول/تبديل الشاشة)
  if (!session() && PRE_AUTH_ACTIONS.indexOf(a) === -1) {
    /* جوّه شاشة التسجيل/التأكيد ممنوع توست عام: أي حاجة هناك لازم ترد برسالة مفهومة */
    if (t.closest('.auth-sec')) return;
    toast('اعمل حساب الأول عشان تستخدم التطبيق'); return;
  }

  if (a === 'add-food') { S.ui.tab = 'food'; render(); setTimeout(() => { const s = el('foodSearch'); if (s) s.focus(); }, 50); return; }

  if (a === 'open-photo') { openPhotoSheet(); return; }
  if (a === 'cam') { const i = el('camInput'); if (i) i.click(); closeSheet(); return; }
  if (a === 'gal') { const i = el('galInput'); if (i) i.click(); closeSheet(); return; }
  if (a === 'open-photo-view') { openPhotoViewer(t.dataset.id); return; }
  if (a === 'del-photo') { deletePhoto(t.dataset.id); return; }
  if (a === 'open-ai') { if (!isPremium()) { openPremiumRequired('تحليل الأكل بالـAI'); return; } openAiSheet(); return; }
  if (a === 'open-account') { openAccountSheet(); return; }
  if (a === 'open-premium-form') { openPremiumForm(); return; }
  if (a === 'open-muscles') {
    if (!isPremium()) { openPremiumRequired('تشريح التمرين'); return; }
    toast('بنجهّز التشريح…');
    apiCall('/api/anatomy-ticket', { method: 'POST', body: JSON.stringify({}) })
      .then((res) => { if (res && res.ticket) openInTab('./gym-muscles/#t=' + encodeURIComponent(res.ticket)); else toast('مش عارف أفتح التشريح دلوقتي'); })
      .catch((e) => toast(e && e.code === 'premium' ? 'التشريح للمشتركين بس' : 'مش عارف أفتح التشريح دلوقتي'));
    return;
  }
  if (a === 'auth-mode') { authMode = t.dataset.mode; render(); return; }
  if (a === 'auth-submit') { authSubmit(); return; }
  if (a === 'premium-activate') {
    const code = (el('pCode') ? el('pCode').value.trim() : '');
    if (!code) return;
    apiCall('/api/subscribe', { method: 'POST', body: JSON.stringify({ code: code }) }).then(() => {
      const s = session() || {};
      setSession(Object.assign({}, s, { tier: 'premium' }));
      closeSheet(); render(); toast('بريميم اتفعّل ⭐');
    }).catch((e) => {
      const er = el('pErr'); if (er) er.style.display = 'block';
      toast(e.code === 'bad_code' ? 'الكود مش صح' : 'مش عارف أفعّل الاشتراك دلوقتي');
    });
    return;
  }
  if (a === 'open-privacy') { openInTab('./privacy/'); return; }
  if (a === 'ask-delete') { openDeleteSheet(); return; }
  if (a === 'do-delete') { deleteAccount(); return; }
  if (a === 'logout') {
    apiCall('/api/signout', { method: 'POST', body: '{}' }).catch(() => {});
    killRest();
    wipeLocalState();
    setSession(null); S = defaultState(); S.ui.seen = true; S.ui.tab = 'home'; closeSheet(); render();
    toast('اتسجلت خروج');
    return;
  }
  if (a === 'ai-retry') { aiAnalyzeGated(t.dataset.id); return; }
  if (a === 'ai-consent-ok') { S.ai.consent = true; save(); closeSheet(); runAnalysis(t.dataset.id); return; }
  if (a === 'ai-save') {
    const v = (el('aiKeyInput') ? el('aiKeyInput').value : '').trim();
    if (v.length < 10) { toast('المفتاح قصير — انسخه كامل'); return; }
    S.ai.key = v; save(); closeSheet(); render(); toast('المفتاح اتحفظ ✓');
    return;
  }
  if (a === 'ai-clear') { S.ai.key = ''; S.ai.model = ''; S.ai.mode = ''; save(); closeSheet(); render(); toast('المفتاح اتمسح'); return; }
  if (a === 'go-workout') { S.ui.tab = 'workout'; render(); window.scrollTo(0, 0); return; }
  if (a === 'go-food') { S.ui.tab = 'food'; render(); return; }
  if (a === 'edit-profile') { draftProfile = S.profile ? Object.assign({}, S.profile) : { goal: 'bulk', activity: 'mid' }; openProfileSheet(); return; }

  if (a === 'set-program') { S.program = t.dataset.key; render(); return; }
  if (a === 'set-day') { S.days[S.program] = +t.dataset.i; render(); return; }

  if (a === 'play-ex') {
    const box = t.closest('.ex-media');
    if (box && !box.classList.contains('playing')) {
      const id = box.dataset.v;
      box.classList.add('playing');
      box.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&playsinline=1&modestbranding=1" title="شرح التمرين" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>';
    }
    return;
  }
  if (a === 'toggle-set') {
    const k = t.dataset.key;
    const sets = setsOf(todayKey());
    if (sets[k]) delete sets[k]; else sets[k] = 1;
    save(); render();
    return;
  }

  if (a === 'open-set') {
    openSetSheet({ key: t.dataset.key, name: t.dataset.n, ei: +t.dataset.ei, reps: t.dataset.reps });
    return;
  }
  if (a === 'set-kg-up' || a === 'set-kg-down') {
    if (!pendingSet) return;
    const step = 2.5;
    pendingSet.kg = Math.max(0, Math.round((pendingSet.kg + (a === 'set-kg-up' ? step : -step)) * 10) / 10);
    const v = el('kgVal'); if (v) v.textContent = pendingSet.kg;
    return;
  }
  if (a === 'set-reps-up' || a === 'set-reps-down') {
    if (!pendingSet) return;
    pendingSet.reps = Math.max(1, pendingSet.reps + (a === 'set-reps-up' ? 1 : -1));
    const v = el('repsVal'); if (v) v.textContent = pendingSet.reps;
    return;
  }
  if (a === 'confirm-set') {
    const p = pendingSet;
    if (!p) return;
    setsOf(todayKey())[p.key] = { kg: p.kg, reps: p.reps, t: Date.now() };
    save(); closeSheet(); render();
    startRest(75, p.name);
    toast(p.kg ? ('اتسجلت ' + p.kg + ' كجم × ' + p.reps) : 'المجموعة اتسجلت');
    return;
  }
  if (a === 'plan-new') {
    S.plan = buildPlan((S.plan && S.plan.seed ? S.plan.seed : 100) + 7);
    save(); render(); toast('خطة جديدة جاهزة');
    return;
  }
  if (a === 'plan-add-meal' || a === 'plan-add-all') {
    const plan = planOf();
    const list = S.logs[todayKey()] || (S.logs[todayKey()] = []);
    const meals = a === 'plan-add-all' ? plan.meals : [plan.meals[+t.dataset.i]];
    let added = 0;
    (meals || []).forEach((m) => {
      if (!m) return;
      m.items.forEach((it) => {
        const f = foodById(it.id);
        if (!f) return;
        list.push({
          uid: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          fid: f.id, name: f.n, portion: f.p, qty: it.qty,
          kcal: f.kcal, pro: f.pro, carb: f.carb, fat: f.fat
        });
        added++;
      });
    });
    save(); render();
    toast(added + ' عنصر اتضاف لسجل النهاردة');
    return;
  }
  if (a === 'form-check') {
    if (!isPremium()) { openPremiumRequired('تصحيح الأداء بالصورة'); return; }
    pickFormFile(t.dataset.n);
    return;
  }
  if (a === 'form-again') { pickFormFile(t.dataset.n); return; }
  if (a === 'form-video') {
    if (!isPremium()) { openPremiumRequired('تصحيح الأداء بالفيديو'); return; }
    pickFormVideo(t.dataset.n);
    return;
  }
  if (a === 'form-video-again') { pickFormVideo(t.dataset.n); return; }
  if (a === 'open-notif') { openNotifSheet(); return; }
  if (a === 'notif-on') {
    enablePush().then((ok) => { toast(ok ? 'الإشعارات اتفعّلت ✓' : 'مقدرتش أفعّل الإشعارات'); openNotifSheet(); }).catch(() => toast('مش عارف أفعّل الإشعارات دلوقتي'));
    return;
  }
  if (a === 'notif-off') {
    disablePush().then(() => { toast('الإشعارات اتقفلت'); openNotifSheet(); }).catch(() => toast('حصلت مشكلة'));
    return;
  }
  if (a === 'notif-test') {
    toast('بنبعت إشعار تجريبي…');
    apiCall('/api/push/test', { method: 'POST', body: '{}' })
      .then((r) => toast(r && r.ok ? 'الإشعار اتبعت — استنى ثانية' : 'مش عارف أبعت الإشعار دلوقتي'))
      .catch(() => toast('مش عارف أبعت الإشعار دلوقتي'));
    return;
  }
  if (a === 'open-requests') { openRequestsSheet(); return; }
  if (a === 'req-approve') {
    const id = t.dataset.id;
    apiCall('/api/approve', { method: 'POST', body: JSON.stringify({ id: id }) }).then(() => {
      toast('الاشتراك اتفعّل ✓');
      openRequestsSheet();
    }).catch(() => toast('مش عارف أفعّل الطلب دلوقتي'));
    return;
  }
  if (a === 'req-send') {
    const phone = (el('rPhone') ? el('rPhone').value.trim() : '');
    const note = (el('rNote') ? el('rNote').value.trim() : '');
    const txn = (el('rTxn') ? el('rTxn').value.trim() : '');
    const p = payPlan || PLANS[0];
    const phoneDigits = phone.replace(/[^0-9]/g, '');
    if (!phoneDigits) { toast('اكتب رقم المحفظة اللي حوّلت منه'); return; }
    if (phoneDigits.length !== 11 || phoneDigits.indexOf('01') !== 0) {
      toast('رقم المحفظة لازم ١١ رقم ويبدأ بـ 01 — اكتبه زي 01012345678');
      return;
    }
    if (txn.replace(/[^0-9A-Za-z]/g, '').length < 4) { toast('اكتب رقم عملية التحويل من رسالة فودافون كاش'); return; }
    apiCall('/api/request-sub', { method: 'POST', body: JSON.stringify({ phone: phone, note: note, txn: txn, planId: p.id }) }).then((res) => {
      const id = (res && res.request && res.request.id) || '';
      lastReqId = id;
      openSheet('<h3>طلبك وصل ✓</h3>' +
        '<p class="sub">باقة ' + esc(p.name) + ' — ' + p.price + ' ' + CURRENCY + '. هنراجع التحويل ونفعّل الاشتراك خلال ٢٤ ساعة.</p>' +
        (id ? '<p class="note" style="margin:2px 0 6px">رقم طلبك — احفظه، بيه تشوف حالة طلبك في أي وقت:</p>' +
          '<div class="pay-num" dir="ltr">' + esc(id) + '</div>' +
          '<button class="link" data-action="copy-req">انسخ رقم الطلب</button>' : '') +
        '<div style="height:12px"></div>' +
        '<button class="btn primary block" data-action="open-req-status">شوف حالة الطلب</button>' +
        '<div style="height:10px"></div>' +
        '<button class="btn ghost block" data-action="close-sheet">تمام</button>');
    }).catch((e) => toast(e.code === 'bad_phone' ? 'الرقم مش صح' : 'مش عارف أبعت الطلب دلوقتي'));
    return;
  }
  if (a === 'pick-plan') { openPaySteps(t.dataset.id); return; }
  if (a === 'open-wa') { waOpen(); return; }
  if (a === 'open-set-email') { openSetEmailSheet(); return; }
  if (a === 'set-email') {
    const mail = (el('seMail') ? el('seMail').value.trim().toLowerCase() : '');
    const box = el('seErr');
    const bad = (m) => { if (box) { box.textContent = m; box.style.display = 'block'; } };
    if (!mail) { bad('اكتب إيميلك'); return; }
    if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(mail)) { bad('الإيميل مش مظبوط — اكتبه زي name@example.com'); return; }
    apiCall('/api/set-email', { method: 'POST', body: JSON.stringify({ email: mail }) })
      .then((res) => { S.email = (res && res.user && res.user.email) || mail; save(); closeSheet(); render(); toast('الإيميل اتحفظ ✓'); })
      .catch((e) => bad(e.code === 'email_taken' ? 'الإيميل ده متسجل بحساب تاني' : 'مش عارف أحفظ الإيميل دلوقتي'));
    return;
  }
  if (a === 'copy-req') { copyText(lastReqId); return; }
  if (a === 'open-req-status') { openReqStatus(); return; }
  if (a === 'req-status') {
    const id = (el('stId') ? el('stId').value.trim() : '');
    if (!id) { toast('اكتب رقم الطلب'); return; }
    apiCall('/api/req-status', { method: 'POST', body: JSON.stringify({ id: id }) })
      .then((res) => { lastReqId = id; paintReqStatus(res.request || {}); })
      .catch((e) => { const b = el('stOut'); if (b) b.innerHTML = '<p class="note" style="color:var(--fat)">' + (e.code === 'not_found' ? 'مفيش طلب بالرقم ده على حسابك' : 'مش عارف أجيب الحالة دلوقتي') + '</p>'; });
    return;
  }
  if (a === 'copy-vc') { copyText(VODAFONE_CASH); return; }
  if (a === 'copy-rc') { copyText(lastRecovery); return; }
  if (a === 'open-recover') { openRecoverSheet(); return; }
  if (a === 'recover-submit') { recoverSubmit(); return; }
  if (a === 'dash-backup') { downloadBackup(); return; }
  if (a === 'dash-reset') { adminReset(t.dataset.u); return; }
  if (a === 'open-remind') { openRemindSheet(); return; }
  if (a === 'rem-toggle') {
    const r = remind();
    r.on = !r.on;
    save();
    if (r.on && window.Notification && Notification.permission === 'default') {
      try { Notification.requestPermission(); } catch (e) {}
    }
    openRemindSheet();
    return;
  }
  if (a === 'rem-day') {
    const r = remind();
    const d = +t.dataset.d;
    const i = r.days.indexOf(d);
    if (i > -1) r.days.splice(i, 1); else r.days.push(d);
    save(); openRemindSheet();
    return;
  }
  if (a === 'rem-save') {
    const r = remind();
    const inp = el('remTime');
    if (inp && inp.value) r.time = inp.value;
    save(); closeSheet(); render();
    toast(r.on ? ('التذكير مفعّل · ' + r.time) : 'الوقت اتحفظ — التذكير لسه مطفي، فعّله من الزرار');
    return;
  }
  if (a === 'rem-ics') { downloadIcs(); return; }
  if (a === 'open-video') { openHeroVideo(); return; }
  if (a === 'demo-day') { demoDay = t.dataset.v === 'lower' ? 'lower' : 'upper'; paintDemo(); return; }
  if (a === 'demo-set') {
    const di = Number(t.dataset.i) || 0;
    const ex = DEMO[demoDay][di];
    if (ex) { const k = demoDay + ':' + di; const cur = demoDone[k] || 0; if (cur < ex.s) demoDone[k] = cur + 1; }
    paintDemo();
    return;
  }
  if (a === 'verify-submit') { verifySubmit(); return; }
  if (a === 'verify-resend') { verifyResend(); return; }
  if (a === 'verify-back') { pendingVerify = null; resendUntil = 0; clearInterval(resendTimer); authMode = 'signup'; render(); return; }
  if (a === 'land-enter') { S.ui.seen = true; S.ui.entered = true; authMode = 'signup'; save(); render(); return; }
  if (a === 'land-signin') { S.ui.seen = true; S.ui.entered = true; authMode = 'signin'; save(); render(); return; }
  if (a === 'open-dashboard') { openDashboard(); return; }
  if (a === 'dash-user') { openUser(t.dataset.u); return; }
  if (a === 'dash-all-users') { openUsers(); return; }
  if (a === 'open-backups') { openBackups(); return; }
  if (a === 'bk-preview') { bkPreview(t.dataset.id); return; }
  if (a === 'bk-restore') { bkRestore(t.dataset.id); return; }
  if (a === 'bk-cancel') { S.bkp = null; render(); return; }
  if (a === 'bk-run') { bkRunNow(); return; }
  if (a === 'dash-back') { S.ui.tab = 'dash'; openDashboard(); return; }
  if (a === 'dash-refresh') { S.dash = null; openDashboard(); return; }
  if (a === 'dash-close') { S.ui.tab = 'home'; render(); return; }
  if (a === 'dash-save-price') {
    const v = (el('dashPrice') ? el('dashPrice').value.trim() : '');
    apiCall('/api/site', { method: 'POST', body: JSON.stringify({ price: v }) }).then((res) => {
      S.site = res.site; S.dash = null; toast('السعر اتحفظ');
      openDashboard();
    }).catch(() => toast('مش عارف أحفظ السعر دلوقتي'));
    return;
  }
  if (a === 'open-builder') { openBuilder(); return; }
  if (a === 'build-cat') { buildCat = t.dataset.cat; drawBuilder(); return; }
  if (a === 'b-add') {
    if (!build) build = [];
    const id = t.dataset.id;
    if (!build.find((x) => x.id === id)) build.push({ id: id, qty: 1 });
    drawBuilder();
    return;
  }
  if (a === 'b-up' || a === 'b-down') {
    const id = t.dataset.id;
    const it = (build || []).find((x) => x.id === id);
    if (!it) return;
    it.qty = Math.max(0, Math.round((it.qty + (a === 'b-up' ? 0.5 : -0.5)) * 2) / 2);
    if (it.qty === 0) build = build.filter((x) => x.id !== id);
    drawBuilder();
    return;
  }
  if (a === 'build-save') {
    if (!build || !build.length) return;
    const list = S.logs[todayKey()] || (S.logs[todayKey()] = []);
    build.forEach((it) => {
      const f = foodById(it.id);
      if (!f) return;
      list.push({
        uid: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        fid: f.id, name: f.n, portion: f.p, qty: it.qty,
        kcal: f.kcal, pro: f.pro, carb: f.carb, fat: f.fat
      });
    });
    build = null;
    save(); closeSheet(); render();
    toast('الوجبة اتضافت لسجل النهاردة');
    return;
  }
  if (a === 'open-weight') { openWeightSheet(); return; }
  if (a === 'w-up' || a === 'w-down') {
    if (pendingWeight == null) return;
    pendingWeight = Math.max(30, Math.round((pendingWeight + (a === 'w-up' ? 0.5 : -0.5)) * 10) / 10);
    const v = el('wVal'); if (v) v.textContent = pendingWeight;
    return;
  }
  if (a === 'confirm-weight') {
    if (pendingWeight == null) return;
    S.body = S.body || [];
    const d = todayKey();
    const hit = S.body.find((x) => x.d === d);
    if (hit) hit.kg = pendingWeight; else S.body.push({ d: d, kg: pendingWeight });
    if (S.profile) S.profile.weight = String(pendingWeight);
    save(); closeSheet(); render();
    toast('الوزن اتسجل: ' + pendingWeight + ' كجم');
    return;
  }
  if (a === 'open-shot') { openShotSheet(); return; }
  if (a === 'shot-kind') { closeSheet(); pickShotFile(t.dataset.kind); return; }
  if (a === 'open-shot-view') { openShotViewer(t.dataset.id); return; }
  if (a === 'del-shot') {
    const id = t.dataset.id;
    S.shots = (S.shots || []).filter((x) => x.id !== id);
    PhotoStore.del(id).catch(() => {});
    save(); closeSheet(); render(); toast('الصورة اتمسحت');
    return;
  }
  if (a === 'rest-add') { if (rest.until) rest.until += 15000; drawRest(); return; }
  if (a === 'rest-skip') { stopRest(); return; }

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
  if (a === 'set-sex') {
    signupSex = t.dataset.v === 'f' ? 'f' : 'm';
    document.querySelectorAll('#segSex button').forEach((b) => b.classList.toggle('on', b.dataset.v === signupSex));
    return;
  }
  if (a === 'set-sex2') {
    const d = readDraft();
    d.sex = t.dataset.v === 'f' ? 'f' : 'm'; draftProfile = d;
    document.querySelectorAll('#segSex2 button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.sex));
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
    const w = +p.weight, h = +p.height, ag = +p.age;
    if (w < 35 || w > 250) { toast('الوزن لازم يكون بين ٣٥ و٢٥٠ كجم'); return; }
    if (h < 120 || h > 220) { toast('الطول لازم يكون بين ١٢٠ و٢٢٠ سم'); return; }
    if (p.age && (ag < 13 || ag > 80)) { toast('السن لازم يكون بين ١٣ و٨٠ سنة'); return; }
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

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id !== 'aUser' && e.target.id !== 'aPass' && e.target.id !== 'aName') return;
  e.preventDefault();
  const b = document.querySelector('[data-action="auth-submit"]');
  if (b) b.click();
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
el('btnProfile').addEventListener('click', () => { openAccountSheet(); });

/* ------------------------- PWA ------------------------- */
el('camInput').addEventListener('change', () => handlePickedPhoto(el('camInput')));
el('galInput').addEventListener('change', () => handlePickedPhoto(el('galInput')));
/* تحديث إجباري: التطبيق بيتأكد إنه شغال على آخر نسخة، ولو فيه نسخة أحدث بيعمل ريفريش لوحده.
   ده مهم على iPhone (التطبيق على الشاشة الرئيسية) لأنه كان بيفضل على نسخة قديمة أيام. */
const LOADED_VER = ((document.querySelector('script[src*="app.js"]') || {}).src || '');
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem('tamreen.reloadAt') || 0);
    if (Date.now() - last < 60000) return false;   // مانع اللف في حلقة
    sessionStorage.setItem('tamreen.reloadAt', String(Date.now()));
  } catch (e) { /* مفيش تخزين */ }
  location.reload();
  return true;
}
async function checkVersion() {
  try {
    const r = await fetch('./index.html?ts=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const t = await r.text();
    const m = t.match(/app\.js\?v=(\d+)/);
    const cur = LOADED_VER.match(/v=(\d+)/);
    if (m && cur && m[1] !== cur[1]) reloadOnce();
  } catch (e) { /* مفيش نت */ }
}
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let swReloading = false;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || swReloading) return;   // أول تثبيت مش محتاج ريفريش
        swReloading = true;
        reloadOnce();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') { reg.update().catch(() => {}); checkVersion(); }
      });
      setInterval(() => { reg.update().catch(() => {}); checkVersion(); }, 300000);
    }).catch(() => {});
  });
}
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; });

/* أول تشغيل: نفتح بياناتك على طول */
if (S.ui && S.ui.seen) authMode = 'signin';
render();
checkVersion();
bootSession();
checkAiServer();
loadSite();
setInterval(checkReminder, 30000);
/* جاي من صفحة مقفولة؟ (#premium) نفتح فورم البريميم على طول */
if (location.hash === '#premium') {
  history.replaceState(null, '', location.pathname + location.search);
  if (session()) setTimeout(openPremiumForm, 300);
  else { pendingPremium = true; render(); }
}
if (session() && !S.profile) { setTimeout(() => { if (!el('sheetWrap').hidden) return; draftProfile = { goal: 'bulk', activity: 'mid' }; openProfileSheet(); }, 600); }
