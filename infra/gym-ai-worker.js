
/**
 * gym-ai — Cloudflare Worker: بروكسي Gemini لتطبيق التمرين
 *
 * المفتاح بيتحفظ كـ secret على الـWorker (GEMINI_KEY) ومش بيوصل للتليفون ولا للكود.
 * التطبيق بيبعت { image: "<base64 jpeg>" } وبس، والبرومبت هنا عشان محدش يستخدم
 * الـWorker كبروكسي مجاني لأي حاجة تانية.
 *
 * الحمايات:
 * - أصل مسموح واحد بس (CORS) + هيدر X-App-Key إلزامي (بيرفع العتبة مش أكتر).
 * - سقف يومي إجمالي لكل الحساب (DAILY_TOTAL_CAP) متسجل في KV.
 * - سقف يومي لكل IP.
 * - حد لحجم الصورة.
 */

const ALLOWED_ORIGINS = [
  'https://yossef-gym.pages.dev',
  'https://yossef-store.github.io'
];
/* المفتاح المشترك — بيتبدل؛ أثناء التبديل بنقبل القديم والجديد سوا */
const APP_KEYS = ['gym-924f82c8-f7948b58-998bf934', 'gym-8f3q-t7zk-2m9v'];
function appKeyOk(v) { return APP_KEYS.indexOf(String(v || '')) !== -1; }
// باقات الاشتراك — المدة والسعر (بالجنيه). الشهر بيضيف شهر تقويمي كامل.
const PLANS = {
  m1: { name: 'شهري', months: 1, price: 50 },
  m3: { name: '٣ شهور', months: 3, price: 135 },
  y1: { name: 'سنة', months: 12, price: 499 }
};
function planOf(id) { return PLANS[String(id || '')] || PLANS.m1; }
function addMonths(months, base) {
  const d = base ? new Date(base) : new Date();
  const day = d.getDate();
  d.setMonth(d.getMonth() + Number(months || 1));
  if (d.getDate() < day) d.setDate(0);   // آخر يوم في الشهر لو اليوم مش موجود
  return d.toISOString();
}
function b64url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  const pad = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function hmacSign(msg, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  let bin = '';
  new Uint8Array(sig).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function effTier(rec) {
  const t = (rec && rec.tier) || 'free';
  if (t !== 'premium') return 'free';
  if (rec.expires) {
    const e = new Date(rec.expires).getTime();
    if (e && e < Date.now()) return 'free';
  }
  return 'premium';
}
const MAX_IMAGE_CHARS = 1600000;   // ~1.2MB base64 (صورة 1280px بتطلع 150-400KB)
const DAILY_TOTAL_CAP = 1200;      // أقصى عدد تحليلات في اليوم لكل التطبيق
const PER_IP_PER_DAY = 120;
// كل موديل ليه حصة مجانية يومية لوحده — بنجرب اللي بعدهم لما واحد يخلص
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3-flash-preview'];
const MODEL_TIMEOUT_MS = 45000;   // موديل بطيء مايعلّقش الطلب: بنقطعه ونجرب اللي بعده

const PROMPT = [
  'حلّل صورة الأكل دي وقدّر المكوّنات والسعرات.',
  'رد بـJSON فقط، بدون أي كلام تاني وبدون علامات ```.',
  'الشكل بالظبط:',
  '{"is_food":true,"name_ar":"اسم الطبق بالمصري","items":[{"name_ar":"المكوّن","grams":0,"kcal":0,"protein":0,"carbs":0,"fat":0}],"kcal":0,"protein":0,"carbs":0,"fat":0,"note_ar":"ملاحظة قصيرة"}',
  'الأرقام للكمية الظاهرة في الصورة كلها. لو مفيش أكل في الصورة: is_food=false والأرقام صفر.',
  'لو الأكل مصري (كشري، فول، طعمية، ملوخية، فتة...) استخدم اسمه المصري المتعارف عليه.'
].join('\n');

// بنطلّع الـJSON من رد الموديل لو حطّ حواليه كلام أو ```
function onlyJson(text) {
  const t = String(text || '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b === -1 || b <= a) return t;
  const mid = t.slice(a, b + 1);
  try { JSON.parse(mid); return mid; } catch (e) { return t; }
}

function corsHeaders(origin) {
  const ok = ALLOWED_ORIGINS.indexOf(origin) !== -1;
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Key, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

/* هيدرز أمان على كل ردود الـWorker (نقاط ١٠ و١١ في فيديو الأمان) */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }, SEC_HEADERS, cors)
  });
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/* فحص السقف من غير ما نزوّد العدّاد (العدّ بيتزوّد بس لما التحليل ينجح) */
async function capState(env, ip) {
  const out = { total: 0, ip: 0, totalBlocked: false, ipBlocked: false };
  if (!env.RATE_KV) return out;
  try { out.total = parseInt((await env.RATE_KV.get('g:' + today())) || '0', 10) || 0; } catch (e) {}
  try { out.ip = parseInt((await env.RATE_KV.get('r:' + today() + ':' + ip)) || '0', 10) || 0; } catch (e) {}
  out.totalBlocked = out.total >= DAILY_TOTAL_CAP;
  out.ipBlocked = out.ip >= PER_IP_PER_DAY;
  return out;
}
async function countUse(env, ip) {
  if (!env.RATE_KV) return;
  try {
    const k = 'g:' + today();
    const cur = parseInt((await env.RATE_KV.get(k)) || '0', 10) || 0;
    await env.RATE_KV.put(k, String(cur + 1), { expirationTtl: 172800 });
  } catch (e) {}
  try {
    const k2 = 'r:' + today() + ':' + ip;
    const cur2 = parseInt((await env.RATE_KV.get(k2)) || '0', 10) || 0;
    await env.RATE_KV.put(k2, String(cur2 + 1), { expirationTtl: 172800 });
  } catch (e) {}
}

/* ---------- سقف تحليل الفيديو: ٣ لكل مستخدم في اليوم ---------- */
const VIDEO_PER_USER_DAY = 3;
const VIDEO_MAX_FRAMES = 6;
function vKey(u) { return 'vc:' + String(u || '').toLowerCase() + ':' + today(); }
async function videoUsed(env, u) {
  try { return parseInt((await env.USERS_KV.get(vKey(u))) || '0', 10) || 0; } catch (e) { return 0; }
}
async function videoTake(env, u) {
  const used = await videoUsed(env, u);
  if (used >= VIDEO_PER_USER_DAY) return { ok: false, used: used, left: 0 };
  try { await env.USERS_KV.put(vKey(u), String(used + 1), { expirationTtl: 172800 }); } catch (e) {}
  return { ok: true, used: used + 1, left: Math.max(0, VIDEO_PER_USER_DAY - used - 1) };
}
async function videoBack(env, u) {
  const used = await videoUsed(env, u);
  if (used <= 0) return;
  try { await env.USERS_KV.put(vKey(u), String(used - 1), { expirationTtl: 172800 }); } catch (e) {}
}

/* ===================== إشعارات الويب (Web Push / VAPID) ===================== */
const PUSH_HOUR_UTC = 16;          // ٦ مساءً بتوقيت القاهرة
const PUSH_TTL = 43200;
function b64uBytes(v) {
  const s = String(v || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesB64u(buf) {
  const b = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
let vapidCache = null;
async function vapidSign(env, aud) {
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return null;
  if (!vapidCache || vapidCache.priv !== env.VAPID_PRIVATE) {
    const pub = b64uBytes(env.VAPID_PUBLIC);
    if (pub.length !== 65) return null;
    const jwk = { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: bytesB64u(pub.slice(1, 33)), y: bytesB64u(pub.slice(33, 65)), ext: true };
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    vapidCache = { priv: env.VAPID_PRIVATE, key: key };
  }
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = { aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:yossefgg6688@gmail.com' };
  const data = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidCache.key, new TextEncoder().encode(data));
  return data + '.' + bytesB64u(sig);
}
async function encryptPush(sub, text) {
  const enc = new TextEncoder();
  const uaPub = b64uBytes(sub.keys.p256dh);
  const auth = b64uBytes(sub.keys.auth);
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const info1 = new Uint8Array([].concat(Array.from(enc.encode('WebPush: info\u0000')), Array.from(uaPub), Array.from(ephPub)));
  const k1 = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const ikm = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: auth, info: info1 }, k1, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k2 = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cek = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: enc.encode('Content-Encoding: aes128gcm\u0000') }, k2, 128));
  const nonce = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: enc.encode('Content-Encoding: nonce\u0000') }, k2, 96));
  const pt = new Uint8Array([].concat(Array.from(enc.encode(text)), [2]));
  const ck = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, ck, pt));
  return new Uint8Array([].concat(Array.from(salt), [0, 0, 0x10, 0], [65], Array.from(ephPub), Array.from(ct)));
}
async function sendPush(env, sub, title, bodyText, url) {
  const jwt = await vapidSign(env, new URL(sub.endpoint).origin);
  if (!jwt) return { ok: false, status: 0, reason: 'no_vapid' };
  const payload = JSON.stringify({ title: title, body: bodyText, url: url || './' });
  const bytes = await encryptPush(sub, payload);
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': 'vapid t=' + jwt + ', k=' + env.VAPID_PUBLIC,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'TTL': String(PUSH_TTL),
        'Urgency': 'normal'
      },
      body: bytes
    });
    return { ok: r.ok || r.status === 201, status: r.status };
  } catch (e) { return { ok: false, status: 0, reason: String((e && e.message) || e).slice(0, 120) }; }
}
async function pushIndex(env) {
  try { return JSON.parse((await env.USERS_KV.get('push:all')) || '[]') || []; } catch (e) { return []; }
}
async function pushIndexSave(env, list) {
  try { await env.USERS_KV.put('push:all', JSON.stringify(Array.from(new Set(list)).slice(0, 5000))); } catch (e) {}
}
async function pushReminders(env) {
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return { sent: 0, reason: 'no_vapid' };
  if (new Date().getUTCHours() !== PUSH_HOUR_UTC) return { sent: 0, reason: 'not_hour' };
  const k = bk(env) || env.USERS_KV;
  const flag = 'pushsent:' + today();
  try { if (k && (await k.get(flag))) return { sent: 0, reason: 'done' }; } catch (e) {}
  const list = await pushIndex(env);
  let sent = 0; const dead = [];
  for (const u of list) {
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('push:' + u)) || 'null'); } catch (e) { rec = null; }
    if (!rec || !rec.sub || !rec.sub.endpoint) { dead.push(u); continue; }
    const r = await sendPush(env, rec.sub, 'تمرين 💪', 'لسه فاضل تمرينك النهاردة — افتح التطبيق وابدأ.', './');
    if (r.ok) sent++;
    else if (r.status === 404 || r.status === 410) dead.push(u);
  }
  if (dead.length) await pushIndexSave(env, list.filter((x) => dead.indexOf(x) === -1));
  try { if (k) await k.put(flag, '1', { expirationTtl: 172800 }); } catch (e) {}
  return { sent: sent, dead: dead.length };
}

/* عدّاد يومي إجمالي في KV */
async function bumpGlobal(env) {
  if (!env.RATE_KV) return { ok: true, used: 0 };
  const k = 'g:' + today();
  let cur = 0;
  try { cur = parseInt((await env.RATE_KV.get(k)) || '0', 10) || 0; }
  catch (e) { return { ok: true, used: 0 }; }
  if (cur >= DAILY_TOTAL_CAP) return { ok: false, used: cur };
  try { await env.RATE_KV.put(k, String(cur + 1), { expirationTtl: 172800 }); } catch (e) {}
  return { ok: true, used: cur + 1 };
}

/* عدّاد يومي لكل IP */
async function bumpIp(env, ip) {
  if (!env.RATE_KV) return { ok: true, used: 0 };
  const k = 'r:' + today() + ':' + ip;
  let cur = 0;
  try { cur = parseInt((await env.RATE_KV.get(k)) || '0', 10) || 0; }
  catch (e) { return { ok: true, used: 0 }; }
  if (cur >= PER_IP_PER_DAY) return { ok: false, used: cur };
  try { await env.RATE_KV.put(k, String(cur + 1), { expirationTtl: 172800 }); } catch (e) {}
  return { ok: true, used: cur + 1 };
}

async function oneCall(key, model, image, mode, promptText, timeoutMs) {
  const P = promptText || PROMPT;
  const imgs = Array.isArray(image) ? image : [image];
  const parts = [{ text: P }].concat(imgs.map((im) => ({ inlineData: { mimeType: 'image/jpeg', data: im } })));
  let url, headers, payload;
  if (mode === 'openai') {
    url = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
    headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key };
    payload = {
      model: model,
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: P }].concat(imgs.map((im) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + im } })))
      }]
    };
  } else {
    url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    headers = { 'Content-Type': 'application/json' };
    if (mode === 'bearer') headers['Authorization'] = 'Bearer ' + key;
    else headers['x-goog-api-key'] = key;
    payload = {
      contents: [{ role: 'user', parts: parts }],
      generationConfig: { temperature: 0.2 }
    };
  }

  let res;
  const ctrl = new AbortController();
  const capMs = timeoutMs || MODEL_TIMEOUT_MS;
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, capMs);
  try {
    res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(payload), signal: ctrl.signal });
    clearTimeout(timer);
  } catch (e) {
    clearTimeout(timer);
    const aborted = !!(e && (e.name === 'AbortError' || /abort/i.test(String(e))));
    return { ok: false, status: aborted ? 504 : 502, detail: aborted ? 'timeout ' + capMs + 'ms' : 'network: ' + ((e && e.message) || e) };
  }

  const raw = await res.text();
  if (!res.ok) {
    let detail = raw.slice(0, 400);
    try {
      const j = JSON.parse(raw);
      if (j && j.error && j.error.message) detail = j.error.message;
    } catch (e) {}
    return { ok: false, status: res.status, detail: detail };
  }

  let text = '';
  try {
    const j = JSON.parse(raw);
    if (mode === 'openai') {
      const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (typeof c === 'string') text = c;
      else if (Array.isArray(c)) text = c.map((p) => (p && p.text) || '').join('');
    } else {
      const cand = j && j.candidates && j.candidates[0];
      const p = (cand && cand.content && cand.content.parts) || [];
      text = p.map((x) => (x && x.text) || '').join('');
    }
  } catch (e) {}

  if (!text) return { ok: false, status: 502, detail: 'empty reply from Gemini' };
  return { ok: true, status: 200, text: text };
}

/* ---------- مزوّد تاني: Cloudflare Workers AI (مجاني على نفس الحساب) ---------- */
const CF_VISION_MODELS = [
  '@cf/moondream/moondream3.1-9B-A2B'
];
async function callWorkersAI(env, image, promptText, modelIdx) {
  if (!env.AI) return { ok: false, status: 503, detail: 'no_ai_binding' };
  const model = CF_VISION_MODELS[modelIdx || 0];
  if (!model) return { ok: false, status: 404, detail: 'no_model' };
  try {
    const out = await Promise.race([
      env.AI.run(model, {
        task: 'query',
        image: 'data:image/jpeg;base64,' + image,
        question: promptText || PROMPT,
        reasoning: false,
        temperature: 0.2,
        max_tokens: 700
      }),
      new Promise((res) => setTimeout(() => res({ __timeout: true }), 10000))
    ]);
    if (out && out.__timeout) return { ok: false, status: 504, detail: 'ai_timeout', model: model };
    let text = '';
    if (typeof out === 'string') text = out;
    else if (out && typeof out.answer === 'string') text = out.answer;
    else if (out && typeof out.caption === 'string') text = out.caption;
    else if (out && typeof out.response === 'string') text = out.response;
    else if (out && out.choices && out.choices[0] && out.choices[0].message) text = out.choices[0].message.content || '';
    if (!text) return { ok: false, status: 502, detail: 'empty: ' + JSON.stringify(out).slice(0, 200), model: model };
    return { ok: true, status: 200, text: text, model: model };
  } catch (e) {
    return { ok: false, status: 502, detail: String((e && e.message) || e).slice(0, 240), model: model };
  }
}

async function callGemini(key, model, image, promptText, timeoutMs) {
  const modes = key.indexOf('AQ.') === 0 ? ['bearer', 'header', 'openai'] : ['header', 'bearer'];
  let last = { ok: false, status: 0, detail: '' };
  for (const mode of modes) {
    const r = await oneCall(key, model, image, mode, promptText, timeoutMs);
    if (r.ok) return r;
    last = r;
    if (r.status === 504) return r;   // موديل بطيء: مش مشكلة توقيع، فمفيش فايدة نعيد بطريقة تانية
    // 404 (موديل مش موجود) أو 429 (حد الاستخدام): مفيش فايدة من طريقة توقيع تانية
    if (r.status === 404 || r.status === 429) return r;
    if (r.status !== 400 && r.status !== 401 && r.status !== 403) return r;
  }
  return last;
}


/* ===================== حسابات المستخدمين (KV) =====================
   كل مستخدم متخزّن تحت user:<اسم> ومعه salt + hash (PBKDF2-SHA256)،
   والباسورد نفسه مش بيتخزن أبداً. الجلسة توكن عشوائي في sess:<token>.
*/
const USER_MIN = 3, USER_MAX = 40, PASS_MIN = 8, DATA_MAX = 200000;
const API_BODY_MAX = 320000;   // أقصى حجم جسم طلب على /api/* (حماية من أجسام ضخمة)
const SESSION_TTL = 60 * 24 * 60 * 60;   // 60 يوم

// ===== حماية التسجيل من السبام =====
const SIGNUP_PER_MONTH = 1;   // حساب واحد بس في الشهر من نفس الـIP
const MIN_PASS = 8;
const BAD_DOMAINS = ['mailinator.com','guerrillamail.com','10minutemail.com','tempmail.com','temp-mail.org','yopmail.com','sharklasers.com','getnada.com','dispostable.com','trashmail.com','throwawaymail.com','maildrop.cc','mohmal.com','fakeinbox.com','mailnesia.com','spam4.me','grr.la','guerrillamail.info','tempmailo.com','burnermail.io'];
const COMMON_PASS = ['12345678','123456789','1234567890','password','password1','qwerty123','11111111','00000000','iloveyou','admin123','welcome1','abc12345','1234abcd','pass1234','test1234','qwertyui','1q2w3e4r','aa123456','letmein1','football'];
function todayStr() { return new Date().toISOString().slice(0, 10); }
function monthStr() { return new Date().toISOString().slice(0, 7); }
async function bump(env, key, ttl) {
  let n = 0;
  try { n = Number(await env.USERS_KV.get(key)) || 0; } catch (e) { n = 0; }
  n += 1;
  try { await env.USERS_KV.put(key, String(n), { expirationTtl: ttl || 172800 }); } catch (e) {}
  return n;
}
async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return 'off';
  if (!token) return 'missing';
  try {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', String(token).slice(0, 2048));
    if (ip && ip !== 'unknown') form.append('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const j = await r.json();
    return j && j.success ? 'ok' : 'bad';
  } catch (e) { return 'error'; }
}
function passProblem(p) {
  if (p.length < MIN_PASS) return 'weak_pass';
  if (!/[A-Za-z\u0600-\u06FF]/.test(p) || !/[0-9]/.test(p)) return 'weak_pass';
  if (COMMON_PASS.indexOf(p.toLowerCase()) > -1) return 'common_pass';
  return '';
}
const PBKDF2_ITER = 100000;

function bufToB64(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
function b64ToBuf(s) {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
async function hashPass(pass, saltB64) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64ToBuf(saltB64), iterations: PBKDF2_ITER, hash: 'SHA-256' },
    key, 256
  );
  return bufToB64(bits);
}
function randB64(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return bufToB64(b);
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
function normUser(u) { return String(u || '').trim().toLowerCase(); }
/* الإيميل: بنخزنه lowercase ومحدود بـ١٢٠ حرف، وبنستخدمه للتحقق وللتحديثات */
function normEmail(e) { return String(e || '').trim().toLowerCase().slice(0, 120); }
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genRecovery() {
  let s = '';
  for (let i = 0; i < 10; i++) s += RC_ALPHABET[Math.floor(Math.random() * RC_ALPHABET.length)];
  return 'TAMR-' + s.slice(0, 5) + '-' + s.slice(5);
}
function normCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
async function setRecovery(rec, code) {
  const salt = randB64(16);
  rec.rcSalt = salt;
  rec.rcHash = await hashPass(normCode(code), salt);
  rec.rcAt = new Date().toISOString();
}
function daysLeftOf(expires) {
  if (!expires) return null;
  const ms = new Date(expires).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
}
/* ===================== تفعيل الإيميل بكود ٦ أرقام =====================
   التسجيل بيقف على «معلّق» لحد ما الكود يتأكد. المستخدم مش بيتعمل له
   user:<u> غير بعد التأكيد، فكل المستخدمين القدام مابيتأثروش خالص.
*/
const CODE_TTL = 600;             // الكود صالح ١٠ دقايق
const CODE_TRIES = 3;             // أقصى ٣ محاولات إدخال للكود
const CODE_SENDS = 3;             // أقصى ٣ أكواد في الساعة لكل إيميل / IP
const CODE_RESEND_GAP = 45;       // ثانية بين كل إرسال والتاني
const PEND_TTL = 3 * 24 * 3600;   // التسجيل المعلّق بيتمسح لوحده بعد ٣ أيام
const MAIL_FROM_DEFAULT = 'yossefgg6688@gmail.com';

function gen6() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  const n = (((b[0] & 0x7f) << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  return String(n % 1000000).padStart(6, '0');
}
function hourKey() { return new Date().toISOString().slice(0, 13); }
function maskEmail(e) {
  const s = normEmail(e);
  const at = s.indexOf('@');
  if (at < 1) return s;
  const nm = s.slice(0, at), dom = s.slice(at + 1);
  return nm.slice(0, Math.min(2, nm.length)) + '***@' + dom;
}
function codeMailHtml(code) {
  return '<div style="font-family:Arial,Helvetica,sans-serif;direction:rtl;text-align:right;background:#f4f7fb;padding:26px;border-radius:16px;color:#0d1c33">' +
    '<h2 style="margin:0 0 4px;font-size:22px">تمرين</h2>' +
    '<p style="margin:0 0 18px;color:#5b6b82">كود تفعيل حسابك:</p>' +
    '<div dir="ltr" style="font-size:34px;letter-spacing:10px;font-weight:bold;background:#0d1c33;padding:14px 20px;border-radius:12px;display:inline-block;color:#3ddc97">' + code + '</div>' +
    '<p style="margin:18px 0 0;color:#5b6b82;font-size:14px">الكود صالح ١٠ دقايق. لو مش انت اللي سجلت، اتجاهل الرسالة دي.</p>' +
  '</div>';
}
function codeMailText(code) {
  return 'كود تفعيل حسابك في تمرين: ' + code + '\n\nالكود صالح ١٠ دقايق. لو مش انت اللي سجلت، اتجاهل الرسالة دي.';
}
/* إرسال إيميل عن طريق Brevo (API).
   المفتاح: env.BREVO_KEY لو متظبط، وإلا من KV (cfg:brevo) عشان ما يضيعش مع أي نشر تاني. */
async function mailCfg(env, name) {
  try { return (await env.USERS_KV.get(name)) || ''; } catch (e) { return ''; }
}
async function sendMailResend(env, key, from, fromName, to, subject, html, text) {
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: (fromName || 'تمرين') + ' <' + (env.MAIL_FROM_RESEND || from) + '>',
        to: [to], subject: subject, html: html, text: text
      })
    });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { ok: r.ok, status: r.status, id: (j && j.id) || '', detail: (j && (j.message || j.error)) || '' };
  } catch (e) { return { ok: false, status: 0, detail: 'resend_fail' }; }
}
async function sendMail(env, to, subject, html, text) {
  const key = env.BREVO_KEY || (await mailCfg(env, 'cfg:brevo'));
  const from = env.MAIL_FROM || (await mailCfg(env, 'cfg:mailfrom')) || MAIL_FROM_DEFAULT;
  const fromName = env.MAIL_FROM_NAME || 'تمرين';
  const tried = [];
  const alt = env.RESEND_KEY || (await mailCfg(env, 'cfg:resend'));
  if (alt) {
    const r2 = await sendMailResend(env, alt, from, fromName, to, subject, html, text);
    if (r2.ok) return { ok: true, via: 'resend', id: r2.id };
    tried.push('resend:' + r2.status + ' ' + (r2.detail || ''));
  }
  if (!key) return { ok: false, error: tried.length ? 'mailer_down' : 'no_mailer', detail: tried.join(' | ') };
  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': key, 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({
        sender: { name: fromName, email: from },
        to: [{ email: to }],
        subject: subject,
        htmlContent: html,
        textContent: text
      })
    });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (r.ok) return { ok: true, via: 'brevo', status: r.status, id: (j && j.messageId) || '' };
    tried.push('brevo:' + r.status + ' ' + ((j && (j.message || j.code)) || ''));
    return { ok: false, error: 'mailer_down', status: r.status, detail: tried.join(' | ').slice(0, 300) };
  } catch (e) {
    tried.push('brevo:net ' + (e && e.message ? e.message : 'fail'));
    return { ok: false, error: 'mailer_down', detail: tried.join(' | ').slice(0, 300) };
  }
}
/* توليد كود جديد وحفظه مشفّر + حدود الإرسال (٣/ساعة للإيميل و٣/ساعة للـIP) */
async function issueCode(env, pend, ip) {
  const eKey = 'rl:code:e:' + pend.email + ':' + hourKey();
  const iKey = 'rl:code:ip:' + ip + ':' + hourKey();
  let eN = 0, iN = 0;
  try { eN = Number(await env.USERS_KV.get(eKey)) || 0; } catch (e) { eN = 0; }
  try { iN = Number(await env.USERS_KV.get(iKey)) || 0; } catch (e) { iN = 0; }
  if (eN >= CODE_SENDS || iN >= CODE_SENDS) return { ok: false, error: 'code_rate' };
  const code = gen6();
  pend.codeSalt = randB64(16);
  pend.codeHash = await hashPass(code, pend.codeSalt);
  pend.codeExp = Date.now() + CODE_TTL * 1000;
  pend.tries = 0;
  pend.lastSentAt = Date.now();
  pend.sentCount = (pend.sentCount || 0) + 1;
  const sent = await sendMail(env, pend.email, 'كود تفعيل حسابك في تمرين: ' + code, codeMailHtml(code), codeMailText(code));
  if (!sent.ok) return { ok: false, error: sent.error || 'mail_fail', status: sent.status, detail: sent.detail };
  try {
    await env.USERS_KV.put(eKey, String(eN + 1), { expirationTtl: 3700 });
    await env.USERS_KV.put(iKey, String(iN + 1), { expirationTtl: 3700 });
  } catch (e) {}
  return { ok: true };
}
async function savePending(env, pend) {
  try { await env.USERS_KV.put('pend:' + pend.u, JSON.stringify(pend), { expirationTtl: PEND_TTL }); } catch (e) {}
  try { await env.USERS_KV.put('pendeidx:' + pend.email, pend.u, { expirationTtl: PEND_TTL }); } catch (e) {}
}
async function loadPending(env, u) {
  try { return JSON.parse((await env.USERS_KV.get('pend:' + u)) || 'null'); } catch (e) { return null; }
}
/* ترقية الحساب المعلّق لحساب حقيقي بعد تأكيد الكود */
async function promotePending(env, pend, isOwnerReq) {
  const u = pend.u;
  const rec = {
    u: u, name: pend.name || u, email: pend.email, salt: pend.salt, hash: pend.hash, iter: pend.iter || PBKDF2_ITER,
    created: pend.created || new Date().toISOString(), updated: null, data: null,
    verified: new Date().toISOString()
  };
  const rc = genRecovery();
  await setRecovery(rec, rc);
  await env.USERS_KV.put('user:' + u, JSON.stringify(rec));
  try { await env.USERS_KV.put('eidx:' + pend.email, u); } catch (e) {}
  try {
    let uidx = [];
    try { uidx = JSON.parse((await env.USERS_KV.get('u:idx')) || '[]'); } catch (e) { uidx = []; }
    if (!Array.isArray(uidx)) uidx = [];
    if (uidx.indexOf(u) === -1) uidx.push(u);
    await env.USERS_KV.put('u:idx', JSON.stringify(uidx.slice(-2000)));
  } catch (e) {}
  try { await env.USERS_KV.delete('pend:' + u); } catch (e) {}
  try { await env.USERS_KV.delete('pendeidx:' + pend.email); } catch (e) {}
  await bump(env, 'ok:' + todayStr(), 172800);
  return { rec: rec, rc: rc };
}

function publicUser(rec) {
  return { u: rec.u, name: rec.name || rec.u, email: rec.email || '', created: rec.created, updated: rec.updated || null, tier: effTier(rec), expires: rec.expires || '', owner: !!rec.owner, emailUnverified: !!rec.emailUnverified, data: rec.data || null };
}
async function newSession(env, u) {
  const token = randB64(36).replace(/[^A-Za-z0-9]/g, '').slice(0, 48);
  await env.USERS_KV.put('sess:' + token, JSON.stringify({ u: u, exp: Date.now() + SESSION_TTL * 1000 }), { expirationTtl: SESSION_TTL });
  return token;
}
async function sessionUser(env, request) {
  const h = request.headers.get('Authorization') || '';
  const token = h.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  let rec = null;
  try { rec = JSON.parse((await env.USERS_KV.get('sess:' + token)) || 'null'); } catch (e) { return null; }
  if (!rec || !rec.u) return null;
  if (rec.exp && rec.exp < Date.now()) return null;
  let user = null;
  try { user = JSON.parse((await env.USERS_KV.get('user:' + rec.u)) || 'null'); } catch (e) { return null; }
  return user ? { user: user, token: token } : null;
}
async function authBurst(env, request, tag) {
  if (!env.BURST_LIMIT) return true;
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const r = await env.BURST_LIMIT.limit({ key: tag + ':' + ip });
    return !r || r.success;
  } catch (e) { return true; }
}

/* قفل مؤقت بعد محاولات دخول غلط متكررة (نقطة ٥ في الفيديو: 429 مش محاولات مفتوحة) */
const LOGIN_MAX_FAILS = 5;      // ٥ غلط على نفس الحساب
const LOGIN_IP_FAILS = 20;      // أو ٢٠ غلط من نفس الـIP على أي حساب
const LOGIN_LOCK_SEC = 900;     // يتقفل ١٥ دقيقة
async function kvBump(ns, key, ttl) {
  let n = 0;
  try { n = parseInt((await ns.get(key)) || '0', 10) || 0; } catch (e) { n = 0; }
  n += 1;
  try { await ns.put(key, String(n), { expirationTtl: ttl }); } catch (e) {}
  return n;
}
async function loginLock(env, u, ip) {
  if (!env.RATE_KV) return null;
  let f = 0, g = 0;
  try { f = parseInt((await env.RATE_KV.get('lf:' + u)) || '0', 10) || 0; } catch (e) {}
  try { g = parseInt((await env.RATE_KV.get('lfi:' + ip)) || '0', 10) || 0; } catch (e) {}
  if (f >= LOGIN_MAX_FAILS || g >= LOGIN_IP_FAILS) return { retry: LOGIN_LOCK_SEC };
  return null;
}
async function loginFail(env, u, ip) {
  if (!env.RATE_KV) return;
  await kvBump(env.RATE_KV, 'lf:' + u, LOGIN_LOCK_SEC);
  await kvBump(env.RATE_KV, 'lfi:' + ip, LOGIN_LOCK_SEC);
}
async function loginClear(env, u) {
  if (!env.RATE_KV) return;
  try { await env.RATE_KV.delete('lf:' + u); } catch (e) {}
}

async function pendingRequests(env) {
  let ids = [];
  let orig = [];
  try {
    const idx = JSON.parse((await env.USERS_KV.get('reqidx')) || '[]');
    if (Array.isArray(idx)) { ids = idx.slice(); orig = idx.slice(); }
  } catch (e) {}
  try {
    const list = await env.USERS_KV.list({ prefix: 'req:', limit: 200 });
    const more = ((list && list.keys) || []).map((k) => String(k.name).replace('req:', ''));
    for (const id of more) if (ids.indexOf(id) === -1) ids.push(id);
  } catch (e) {}
  const out = [];
  const alive = [];
  for (const rid of ids) {
    let r = null;
    try { r = JSON.parse((await env.USERS_KV.get('req:' + rid)) || 'null'); } catch (e) { r = null; }
    if (!r) continue;
    if (r.status && r.status !== 'pending') continue;
    let u = null;
    try { u = JSON.parse((await env.USERS_KV.get('user:' + String(r.u || ''))) || 'null'); } catch (e) { u = null; }
    if (!u) continue;
    alive.push(rid);
    out.push(r);
  }
  if (JSON.stringify(alive) !== JSON.stringify(orig)) {
    try { await env.USERS_KV.put('reqidx', JSON.stringify(alive.slice(0, 200))); } catch (e) {}
  }
  out.sort((a, b) => (a.ts < b.ts ? 1 : -1));
  return out;
}

async function handleAuth(request, env, url, cors, origin) {
  const path = url.pathname.replace(/\/+$/, '');
  const adminKey = request.headers.get('X-Admin-Key') || '';
  const isAdmin = !!(adminKey && env.ADMIN_KEY && adminKey === env.ADMIN_KEY);
  if (!isAdmin) {
    if (ALLOWED_ORIGINS.indexOf(origin) === -1) return json({ error: 'forbidden_origin' }, 403, cors);
    if (!appKeyOk(request.headers.get('X-App-Key'))) return json({ error: 'app_key' }, 401, cors);
  }
  if (!env.USERS_KV) return json({ error: 'no_store' }, 503, cors);

  let body = {};
  if (request.method === 'POST') {
    const declared = parseInt(request.headers.get('Content-Length') || '0', 10) || 0;
    const bodyCap = path === '/api/form-video' ? 2400000 : API_BODY_MAX;
    if (declared > bodyCap) return json({ error: 'too_large' }, 413, cors);
    try { body = (await request.json()) || {}; } catch (e) { return json({ error: 'bad_json' }, 400, cors); }
  }

  if (path === '/api/err') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    try { await logError(env, body || {}); } catch (e) {}
    return json({ ok: true }, 200, cors);
  }

  if (path === '/api/signup') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!(await authBurst(env, request, 'signup'))) return json({ error: 'burst' }, 429, cors);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const u = normUser(body.u), p = String(body.p || ''), name = String(body.name || '').trim().slice(0, 60);
    const email = normEmail(body.email);
    const blocked = async (code, extra) => {
      await bump(env, 'bad:' + todayStr(), 172800);
      await bump(env, 'bad:' + code + ':' + todayStr(), 172800);
      return json(Object.assign({ error: code }, extra || {}), 429, cors);
    };
    // تحقق بشري (Turnstile) لو المفتاح متظبط على السيرفر
    const ts = await turnstileOk(env, body.turnstile, ip);
    if (ts === 'missing' || ts === 'bad' || ts === 'error') return blocked('captcha');
    // حساب واحد في الشهر من نفس الـIP — المالك مستثنى
    let isOwnerReq = isAdmin;
    if (!isOwnerReq) {
      const maybe = await sessionUser(env, request);
      isOwnerReq = !!(maybe && maybe.user && maybe.user.owner);
    }
    if (!isOwnerReq) {
      let monthCount = 0;
      try { monthCount = Number(await env.USERS_KV.get('rl:su:m:' + ip + ':' + monthStr())) || 0; } catch (e) {}
      if (monthCount >= SIGNUP_PER_MONTH) return blocked('rate_month', { limit: SIGNUP_PER_MONTH });
    }
    if (u.length < USER_MIN || u.length > USER_MAX || !/^[a-z0-9._@+-]+$/.test(u)) return json({ error: 'bad_user' }, 400, cors);
    // إيميلات مؤقتة (لو المستخدم دخل إيميل كاسم مستخدم)
    if (u.indexOf('@') > -1) {
      const dom = u.split('@').pop();
      if (BAD_DOMAINS.indexOf(dom) > -1) return blocked('bad_domain');
    }
    if (!email) return json({ error: 'need_email' }, 400, cors);
    if (!EMAIL_RE.test(email)) return json({ error: 'bad_email' }, 400, cors);
    const edom = email.split('@').pop();
    if (BAD_DOMAINS.indexOf(edom) > -1) return blocked('bad_domain');
    try {
      const takenBy = await env.USERS_KV.get('eidx:' + email);
      if (takenBy && takenBy !== u) return json({ error: 'email_taken' }, 409, cors);
    } catch (e) {}
    const pp = passProblem(p);
    if (pp) return json({ error: pp }, 400, cors);
    if (p.length > 200) return json({ error: 'bad_pass' }, 400, cors);
    if (await env.USERS_KV.get('user:' + u)) return json({ error: 'exists' }, 409, cors);
    // اسم مستخدم عنده تسجيل معلّق بالفعل — يكمّل التأكيد بدل ما نعمل واحد جديد
    const already = await loadPending(env, u);
    if (already) {
      if (normEmail(already.email) !== email) return json({ error: 'pending_exists', u: u }, 409, cors);
      const again = await issueCode(env, already, ip);
      if (!again.ok) return json({ error: again.error }, again.error === 'code_rate' ? 429 : 503, cors);
      await savePending(env, already);
      return json({ ok: true, need_verify: true, u: u, email_masked: maskEmail(email), resent: true }, 200, cors);
    }
    // إيميل عنده تسجيل معلّق باسم تاني
    try {
      const pendByMail = await env.USERS_KV.get('pendeidx:' + email);
      if (pendByMail && pendByMail !== u) return json({ error: 'email_pending', u: pendByMail }, 409, cors);
    } catch (e) {}
    // حد أقصى ١٠ تسجيلات معلّقة في اليوم من نفس الـIP (حماية من سبام الإيميل)
    const pKey = 'rl:pend:' + ip + ':' + todayStr();
    let pN = 0;
    try { pN = Number(await env.USERS_KV.get(pKey)) || 0; } catch (e) { pN = 0; }
    if (!isOwnerReq && pN >= 10) return blocked('rate_month', { limit: 10 });
    const salt = randB64(16);
    const hash = await hashPass(p, salt);
    const pend = {
      u: u, name: name || u, email: email, salt: salt, hash: hash, iter: PBKDF2_ITER,
      created: new Date().toISOString(), tries: 0, sentCount: 0
    };
    const sent1 = await issueCode(env, pend, ip);
    if (!sent1.ok && sent1.error === 'code_rate') return json({ error: 'code_rate' }, 429, cors);
    if (!sent1.ok) {
      /* الإرسال واقع عندنا (مزوّد الإيميل مش شغال): مش بنوقف التسجيل.
         بنعمل الحساب وبنعلّمه إن إيميله لسه مش متأكد، ويقدر يبعت الكود من الإعدادات بعدين. */
      const doneMail = await promotePending(env, pend, isOwnerReq);
      if (!isOwnerReq) await bump(env, 'rl:su:m:' + ip + ':' + monthStr(), 3456000);
      try {
        const rr = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null');
        if (rr) { rr.emailUnverified = true; delete rr.verified; await env.USERS_KV.put('user:' + u, JSON.stringify(rr)); doneMail.rec = rr; }
      } catch (e) {}
      try { await logError(env, { kind: 'mail', msg: 'mailer_down on signup: ' + (sent1.detail || sent1.error || ''), page: '/api/signup' }); } catch (e) {}
      const tokenMail = await newSession(env, u);
      return json({ ok: true, mail_failed: true, token: tokenMail, user: publicUser(doneMail.rec), recovery: doneMail.rc }, 200, cors);
    }
    await savePending(env, pend);
    try { await env.USERS_KV.put(pKey, String(pN + 1), { expirationTtl: 172800 }); } catch (e) {}
    // الحساب مش بيتعمل غير بعد تأكيد الكود
    return json({ ok: true, need_verify: true, u: u, email_masked: maskEmail(email), ttl: CODE_TTL }, 200, cors);
  }

  /* ---------- تأكيد الكود اللي وصل على الإيميل ---------- */
  if (path === '/api/verify') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!(await authBurst(env, request, 'verify'))) return json({ error: 'burst' }, 429, cors);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const u = normUser(body.u);
    const code = String(body.code || '').replace(/[^0-9]/g, '');
    if (!u) return json({ error: 'bad_user' }, 400, cors);
    if (code.length !== 6) return json({ error: 'bad_code' }, 400, cors);
    const pend = await loadPending(env, u);
    if (!pend) return json({ error: 'no_pending' }, 404, cors);
    if (!pend.codeExp || pend.codeExp < Date.now()) return json({ error: 'code_expired' }, 400, cors);
    if ((pend.tries || 0) >= CODE_TRIES) return json({ error: 'code_tries' }, 429, cors);
    const h = await hashPass(code, pend.codeSalt || '');
    if (!safeEqual(h, pend.codeHash || '')) {
      pend.tries = (pend.tries || 0) + 1;
      await savePending(env, pend);
      const left = CODE_TRIES - pend.tries;
      return json({ error: left > 0 ? 'code_wrong' : 'code_tries', tries_left: left > 0 ? left : 0 }, 401, cors);
    }
    // تأكيد ناجح
    if (await env.USERS_KV.get('user:' + u)) return json({ error: 'exists' }, 409, cors);
    try {
      const takenBy = await env.USERS_KV.get('eidx:' + pend.email);
      if (takenBy && takenBy !== u) return json({ error: 'email_taken' }, 409, cors);
    } catch (e) {}
    let isOwnerReq2 = isAdmin;
    if (!isOwnerReq2) {
      const maybe2 = await sessionUser(env, request);
      isOwnerReq2 = !!(maybe2 && maybe2.user && maybe2.user.owner);
    }
    const done = await promotePending(env, pend, isOwnerReq2);
    if (!isOwnerReq2) await bump(env, 'rl:su:m:' + ip + ':' + monthStr(), 3456000);
    const token = await newSession(env, u);
    return json({ ok: true, token: token, user: publicUser(done.rec), recovery: done.rc }, 200, cors);
  }

  /* ---------- «ابعت الكود تاني» ---------- */
  if (path === '/api/resend') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!(await authBurst(env, request, 'resend'))) return json({ error: 'burst' }, 429, cors);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const u = normUser(body.u);
    if (!u) return json({ error: 'bad_user' }, 400, cors);
    const pend = await loadPending(env, u);
    if (!pend) return json({ error: 'no_pending' }, 404, cors);
    const gap = CODE_RESEND_GAP * 1000;
    if (pend.lastSentAt && Date.now() - pend.lastSentAt < gap) {
      return json({ error: 'too_soon', retry: Math.ceil((gap - (Date.now() - pend.lastSentAt)) / 1000) }, 429, cors);
    }
    const r2 = await issueCode(env, pend, ip);
    if (!r2.ok) {
      if (r2.error === 'code_rate') return json({ error: 'code_rate' }, 429, cors);
      try { await logError(env, { kind: 'mail', msg: 'mailer_down on resend: ' + (r2.detail || r2.error || ''), page: '/api/resend' }); } catch (e) {}
      return json({ error: 'mail_fail', mailer_down: true }, 503, cors);
    }
    await savePending(env, pend);
    return json({ ok: true, sent: true, ttl: CODE_TTL, email_masked: maskEmail(pend.email) }, 200, cors);
  }

  if (path === '/api/recover') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!(await authBurst(env, request, 'rec'))) return json({ error: 'burst' }, 429, cors);
    const u = normUser(body.u), code = normCode(body.code), p = String(body.p || '');
    if (!u) return json({ error: 'bad_user' }, 400, cors);
    if (p.length < PASS_MIN || p.length > 200) return json({ error: 'bad_pass' }, 400, cors);
    if (code.length < 8) return json({ error: 'bad_code' }, 400, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { rec = null; }
    if (!rec) return json({ error: 'bad_code' }, 401, cors);
    if (!rec.rcSalt || !rec.rcHash) return json({ error: 'no_recovery' }, 404, cors);
    const h = await hashPass(code, rec.rcSalt);
    if (!safeEqual(h, rec.rcHash)) return json({ error: 'bad_code' }, 401, cors);
    rec.salt = randB64(16);
    rec.hash = await hashPass(p, rec.salt);
    rec.iter = PBKDF2_ITER;
    const nrc = genRecovery();
    await setRecovery(rec, nrc);
    await env.USERS_KV.put('user:' + u, JSON.stringify(rec));
    const token = await newSession(env, u);
    return json({ ok: true, token: token, user: publicUser(rec), recovery: nrc }, 200, cors);
  }

  if (path === '/api/signin') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!(await authBurst(env, request, 'signin'))) return json({ error: 'burst' }, 429, cors);
    let u = normUser(body.u);
    const p = String(body.p || '');
    if (!u || !p) return json({ error: 'bad_credentials' }, 400, cors);
    if (u.indexOf('@') > -1) {                     // دخل بالإيميل بدل اسم المستخدم
      try { const byMail = await env.USERS_KV.get('eidx:' + normEmail(u)); if (byMail) u = byMail; } catch (e) {}
    }
    const sip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const locked = await loginLock(env, u, sip);
    if (locked) return json({ error: 'locked', retry: locked.retry }, 429, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { rec = null; }
    if (!rec || !rec.salt || !rec.hash) {
      const pend0 = await loadPending(env, u);
      if (pend0) return json({ error: 'not_verified', u: u, email_masked: maskEmail(pend0.email) }, 403, cors);
      await loginFail(env, u, sip);
      return json({ error: 'bad_credentials' }, 401, cors);
    }
    const hash = await hashPass(p, rec.salt);
    if (!safeEqual(hash, rec.hash)) { await loginFail(env, u, sip); return json({ error: 'bad_credentials' }, 401, cors); }
    await loginClear(env, u);
    const token = await newSession(env, u);
    return json({ ok: true, token: token, user: publicUser(rec) }, 200, cors);
  }

  if (path === '/api/set-email') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const email = normEmail(body.email);
    if (!email) return json({ error: 'need_email' }, 400, cors);
    if (!EMAIL_RE.test(email)) return json({ error: 'bad_email' }, 400, cors);
    const edom2 = email.split('@').pop();
    if (BAD_DOMAINS.indexOf(edom2) > -1) return json({ error: 'bad_domain' }, 400, cors);
    try {
      const takenBy = await env.USERS_KV.get('eidx:' + email);
      if (takenBy && takenBy !== sess.user.u) return json({ error: 'email_taken' }, 409, cors);
    } catch (e) {}
    const rec = sess.user;
    const oldEmail = normEmail(rec.email);
    rec.email = email;
    rec.updated = new Date().toISOString();
    await env.USERS_KV.put('user:' + rec.u, JSON.stringify(rec));
    try {
      await env.USERS_KV.put('eidx:' + email, rec.u);
      if (oldEmail && oldEmail !== email) await env.USERS_KV.delete('eidx:' + oldEmail);
    } catch (e) {}
    return json({ ok: true, user: publicUser(rec) }, 200, cors);
  }

  if (path === '/api/save') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const data = (body.data && typeof body.data === 'object') ? body.data : null;
    if (!data) return json({ error: 'no_data' }, 400, cors);
    const raw = JSON.stringify(data);
    if (raw.length > DATA_MAX) return json({ error: 'too_large' }, 413, cors);
    const rec = sess.user;
    rec.data = data;
    rec.updated = new Date().toISOString();
    await env.USERS_KV.put('user:' + rec.u, JSON.stringify(rec));
    return json({ ok: true, updated: rec.updated }, 200, cors);
  }

  if (path === '/api/load') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    return json({ ok: true, user: publicUser(sess.user) }, 200, cors);
  }

const VIDEO_PROMPT = [
  'انت مدرب جيم محترف. اللي جاي ٤–٦ لقطات من فيديو واحد لنفس المجموعة (بداية الحركة، نصها، وآخرها).',
  'حلّل الأداء على مدار الحركة مش لقطة واحدة: المسار، الثبات، المدى، وسرعة النزول والطلوع.',
  'لو اللقطات مش واضحة أو مش فيها تمرين، قول كده بصراحة.',
  'رد بـJSON فقط بدون أي كلام تاني وبدون ```، بالشكل ده:',
  '{"exercise":"اسم التمرين لو باين","verdict":"سليم|فيه أخطاء|مش واضح","score":0-100,',
  '"good":["حاجة صح"],"fix":["تصحيح عملي قصير"],"cue":"نصيحة واحدة يفتكرها",',
  '"tempo":"ملاحظة عن سرعة الحركة لو باين"}',
  'التصحيحات عن الجسم: الضهر، الركبة، الكوع، المدى، ثبات الكتف، سرعة النزول.',
  'اتكلم بالمصري وباختصار شديد.'
].join('\n');

const FORM_PROMPT = [
  'انت مدرب جيم محترف بتبص على صورة أو لقطة من فيديو لواحد بيعمل تمرين.',
  'لو الصورة مش واضحة أو مش فيها تمرين، قول كده بصراحة.',
  'رد بـJSON فقط بدون أي كلام تاني وبدون ```، بالشكل ده:',
  '{"exercise":"اسم التمرين لو باين","verdict":"سليم|فيه أخطاء|مش واضح","score":0-100,',
  '"good":["حاجة صح واحدة أو اتنين"],"fix":["تصحيح واحد لثلاثة، كل واحد جملة قصيرة عملية"],',
  '"cue":"نصيحة واحدة قصيرة يفتكرها وهو بيعمل التمرين"}',
  'التصحيحات لازم تكون عن الجسم: الضهر، الركبة، الكوع، المدى، سرعة النزول، ثبات الكتف.',
  'اتكلم بالمصري وباختصار شديد.'
].join('\n');

  if (path === '/api/probe-ai') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) return json({ error: 'forbidden' }, 403, cors);
    if (!env.AI) return json({ error: 'no_binding' }, 503, cors);
    const model = String(body.model || CF_VISION_MODELS[0]);
    const t0 = Date.now();
    let out = null, err = null;
    try {
      const q = String(body.question || 'What food is in this image?');
      const img = String(body.image || '');
      const bytes = img ? Array.from(b64ToBuf(img)) : null;
      const variant = String(body.variant || 'a');
      let inp;
      if (!img) inp = { prompt: q };
      else if (variant === 'a') inp = { task: 'query', image: 'data:image/jpeg;base64,' + img, question: q, max_tokens: 300 };
      else if (variant === 'b') inp = { task: 'query', image: bytes, question: q, max_tokens: 300 };
      else if (variant === 'c') inp = { image: bytes, prompt: q, max_tokens: 300 };
      else inp = { messages: [{ role: 'user', content: [{ type: 'text', text: q }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + img } }] }], max_tokens: 300 };
      const p = env.AI.run(model, inp);
      out = await Promise.race([p, new Promise((r) => setTimeout(() => r({ timeout: true }), 25000))]);
    } catch (e) { err = String((e && e.message) || e).slice(0, 300); }
    return json({ ok: !err, ms: Date.now() - t0, raw: JSON.stringify(out).slice(0, 600), err: err }, 200, cors);
  }

  if (path === '/api/admin/models') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) return json({ error: 'forbidden' }, 403, cors);
    const key = env.GEMINI_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(key) + '&pageSize=200');
      const j = await r.json();
      const list = ((j && j.models) || []).map((m) => ({
        id: String(m.name || '').replace(/^models\//, ''),
        methods: m.supportedGenerationMethods || []
      })).filter((m) => m.methods.indexOf('generateContent') !== -1);
      return json({ ok: true, status: r.status, count: list.length, models: list }, 200, cors);
    } catch (e) {
      return json({ ok: false, detail: String((e && e.message) || e).slice(0, 200) }, 200, cors);
    }
  }

  if (path === '/api/probe') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) return json({ error: 'forbidden' }, 403, cors);
    const image = String(body.image || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    const model = String(body.model || MODELS[0]);
    const cap = Math.min(120000, Math.max(5000, parseInt(body.timeout || '90000', 10) || 90000));
    const t0 = Date.now();
    const out = await callGemini(env.GEMINI_KEY, model, image, null, cap);
    return json({ ok: out.ok, model: model, status: out.status, detail: out.detail || null, ms: Date.now() - t0, text: (out.text || '').slice(0, 400) }, 200, cors);
  }

  if (path === '/api/form') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    if ((sess.user.tier || 'free') !== 'premium') return json({ error: 'premium' }, 403, cors);
    const image = String(body.image || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!image) return json({ error: 'no_image' }, 400, cors);
    if (image.length > MAX_IMAGE_CHARS) return json({ error: 'too_large' }, 413, cors);
    const key = env.GEMINI_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const caps = await capState(env, ip);
    if (caps.totalBlocked) return json({ error: 'daily_cap', limit: DAILY_TOTAL_CAP, used: caps.total }, 429, cors);
    if (caps.ipBlocked) return json({ error: 'ip_cap', limit: PER_IP_PER_DAY, used: caps.ip }, 429, cors);
    const exName = String(body.exercise || '').slice(0, 80);
    const prompt = FORM_PROMPT + (exName ? '\nالتمرين المفروض: ' + exName : '');
    let last = { ok: false, status: 502, detail: 'no model tried' };
    const startedAt2 = Date.now();
    for (const model of MODELS) {
      if (Date.now() - startedAt2 > 80000) break;
      const out = await callGemini(key, model, image, prompt, 25000);
      if (out.ok) { await countUse(env, ip); return json({ ok: true, model: model, provider: 'google', text: onlyJson(out.text) }, 200, cors); }
      last = out;
    }
    for (let mi = 0; mi < CF_VISION_MODELS.length; mi++) {
      const alt = await callWorkersAI(env, image, prompt, mi);
      if (alt.ok) { await countUse(env, ip); return json({ ok: true, model: alt.model, provider: 'cloudflare', text: onlyJson(alt.text) }, 200, cors); }
      last = alt;
    }
    const st = (last.status >= 400 && last.status < 600) ? last.status : 502;
    return json({ error: 'gemini_failed', status: last.status, detail: last.detail }, st, cors);
  }

  if (path === '/api/video-quota') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const used = await videoUsed(env, sess.user.u);
    return json({ ok: true, limit: VIDEO_PER_USER_DAY, used: used, left: Math.max(0, VIDEO_PER_USER_DAY - used) }, 200, cors);
  }

  if (path === '/api/form-video') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    if ((sess.user.tier || 'free') !== 'premium') return json({ error: 'premium' }, 403, cors);
    const frames = (Array.isArray(body.frames) ? body.frames : [])
      .map((f) => String(f || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, ''))
      .filter(Boolean).slice(0, VIDEO_MAX_FRAMES);
    if (frames.length < 2) return json({ error: 'no_frames' }, 400, cors);
    let total = 0;
    for (const f of frames) total += f.length;
    if (total > 2200000) return json({ error: 'too_large' }, 413, cors);
    const key = env.GEMINI_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const caps = await capState(env, ip);
    if (caps.totalBlocked) return json({ error: 'daily_cap', limit: DAILY_TOTAL_CAP, used: caps.total }, 429, cors);
    if (caps.ipBlocked) return json({ error: 'ip_cap', limit: PER_IP_PER_DAY, used: caps.ip }, 429, cors);
    const slot = await videoTake(env, sess.user.u);
    if (!slot.ok) return json({ error: 'video_cap', limit: VIDEO_PER_USER_DAY, left: 0 }, 429, cors);
    const exName = String(body.exercise || '').slice(0, 80);
    const prompt = VIDEO_PROMPT + (exName ? '\nالتمرين المفروض: ' + exName : '');
    let last = { ok: false, status: 502, detail: 'no model tried' };
    const startedAt = Date.now();
    for (const model of MODELS) {
      if (Date.now() - startedAt > 80000) break;
      const out = await callGemini(key, model, frames, prompt, 30000);
      if (out.ok) {
        await countUse(env, ip);
        return json({ ok: true, model: model, provider: 'google', text: onlyJson(out.text), limit: VIDEO_PER_USER_DAY, left: slot.left }, 200, cors);
      }
      last = out;
    }
    await videoBack(env, sess.user.u);
    const st = (last.status >= 400 && last.status < 600) ? last.status : 502;
    return json({ error: 'gemini_failed', status: last.status, detail: last.detail, left: slot.left + 1 }, st, cors);
  }

  if (path === '/api/push/subscribe') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const sub = body.subscription || {};
    if (!sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json({ error: 'bad_sub' }, 400, cors);
    const rec = { sub: { endpoint: String(sub.endpoint).slice(0, 900), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 60) } }, at: Date.now(), ua: String(request.headers.get('User-Agent') || '').slice(0, 160) };
    try { await env.USERS_KV.put('push:' + sess.user.u, JSON.stringify(rec)); } catch (e) { return json({ error: 'store' }, 503, cors); }
    const list = await pushIndex(env);
    if (list.indexOf(sess.user.u) === -1) { list.push(sess.user.u); await pushIndexSave(env, list); }
    return json({ ok: true }, 200, cors);
  }

  if (path === '/api/push/unsubscribe') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    try { await env.USERS_KV.delete('push:' + sess.user.u); } catch (e) {}
    const list = await pushIndex(env);
    await pushIndexSave(env, list.filter((x) => x !== sess.user.u));
    return json({ ok: true }, 200, cors);
  }

  if (path === '/api/push/status') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    let has = false;
    try { has = !!(await env.USERS_KV.get('push:' + sess.user.u)); } catch (e) {}
    return json({ ok: true, subscribed: has, ready: !!(env.VAPID_PRIVATE && env.VAPID_PUBLIC), key: env.VAPID_PUBLIC || '' }, 200, cors);
  }

  if (path === '/api/push/test') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('push:' + sess.user.u)) || 'null'); } catch (e) { rec = null; }
    if (!rec || !rec.sub) return json({ error: 'not_subscribed' }, 400, cors);
    const r = await sendPush(env, rec.sub, 'تمرين 💪', 'الإشعارات شغالة — ده اختبار من التطبيق.', './');
    if (!r.ok && (r.status === 404 || r.status === 410)) {
      try { await env.USERS_KV.delete('push:' + sess.user.u); } catch (e) {}
      return json({ error: 'gone', status: r.status }, 410, cors);
    }
    return json({ ok: !!r.ok, status: r.status || 0 }, r.ok ? 200 : 502, cors);
  }

  if (path === '/api/anatomy-ticket') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    if (effTier(sess.user) !== 'premium') return json({ error: 'premium' }, 403, cors);
    const key = env.ANATOMY_KEY || env.ADMIN_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);
    const exp = Date.now() + 30 * 60 * 1000;
    const payload = b64url(JSON.stringify({ u: sess.user.u, exp: exp }));
    const sig = await hmacSign(payload, key);
    return json({ ok: true, ticket: payload + '.' + sig, exp: exp }, 200, cors);
  }

  if (path === '/api/anatomy') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    const key = env.ANATOMY_KEY || env.ADMIN_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);
    const ticket = String(url.searchParams.get('t') || '');
    const parts = ticket.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return json({ error: 'no_ticket' }, 401, cors);
    const good = await hmacSign(parts[0], key);
    if (!safeEqual(good, parts[1])) return json({ error: 'bad_ticket' }, 401, cors);
    let info = null;
    try { info = JSON.parse(b64urlDecode(parts[0])); } catch (e) { return json({ error: 'bad_ticket' }, 401, cors); }
    if (!info || !info.exp || Number(info.exp) < Date.now()) return json({ error: 'expired' }, 401, cors);
    let data = null;
    try { data = await env.USERS_KV.get('anatomy:data'); } catch (e) { data = null; }
    if (!data) return json({ error: 'no_data' }, 503, cors);
    const h = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, SEC_HEADERS, cors);
    return new Response(data, { status: 200, headers: h });
  }

  if (path === '/api/request-sub') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    if (!(await authBurst(env, request, 'req'))) return json({ error: 'burst' }, 429, cors);
    const phone = String(body.phone || '').replace(/[^0-9+]/g, '').slice(0, 20);
    if (phone.length < 8) return json({ error: 'bad_phone' }, 400, cors);
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const planId = String(body.planId || 'm1').slice(0, 4);
    const plan = planOf(planId);
    const txn = String(body.txn || '').replace(/[^0-9A-Za-z-]/g, '').slice(0, 32);
    const rec = {
      id: id, u: sess.user.u, name: sess.user.name || sess.user.u, phone: phone,
      note: String(body.note || '').slice(0, 200), plan: planId, planName: plan.name,
      months: plan.months, amount: plan.price, txn: txn,
      ts: new Date().toISOString(), status: 'pending'
    };
    await env.USERS_KV.put('req:' + id, JSON.stringify(rec));
    try {
      let idx = [];
      try { idx = JSON.parse((await env.USERS_KV.get('reqidx')) || '[]'); } catch (e) { idx = []; }
      if (!Array.isArray(idx)) idx = [];
      idx.unshift(id);
      await env.USERS_KV.put('reqidx', JSON.stringify(idx.slice(0, 200)));
    } catch (e) {}
    return json({ ok: true, request: { id: id, ts: rec.ts } }, 200, cors);
  }

  if (path === '/api/req-status') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const id = String(body.id || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 40);
    if (!id) return json({ error: 'bad_id' }, 400, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('req:' + id)) || 'null'); } catch (e) { rec = null; }
    if (!rec || rec.u !== sess.user.u) return json({ error: 'not_found' }, 404, cors);
    return json({ ok: true, request: { id: rec.id, status: rec.status || 'pending', planName: rec.planName || '', amount: rec.amount || 0, months: rec.months || 1, ts: rec.ts } }, 200, cors);
  }

  if (path === '/api/site') {
    if (request.method === 'GET') {
      let cfg = null;
      try { cfg = JSON.parse((await env.USERS_KV.get('site:cfg')) || 'null'); } catch (e) { cfg = null; }
      const out = {
        price: (cfg && cfg.price) || '',
        currency: (cfg && cfg.currency) || 'ج.م',
        priceNote: (cfg && cfg.priceNote) || '',
        videoId: (cfg && cfg.videoId) || ''
      };
      return json({ ok: true, site: out }, 200, cors);
    }
    if (request.method === 'POST') {
      if (!isAdmin) {
        const sess = await sessionUser(env, request);
        if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
      }
      let cfg = {};
      try { cfg = JSON.parse((await env.USERS_KV.get('site:cfg')) || '{}'); } catch (e) { cfg = {}; }
      if (body.price !== undefined) cfg.price = String(body.price).slice(0, 20);
      if (body.currency !== undefined) cfg.currency = String(body.currency).slice(0, 10);
      if (body.priceNote !== undefined) cfg.priceNote = String(body.priceNote).slice(0, 120);
      if (body.videoId !== undefined) cfg.videoId = String(body.videoId).slice(0, 40);
      await env.USERS_KV.put('site:cfg', JSON.stringify(cfg));
      return json({ ok: true, site: cfg }, 200, cors);
    }
    return json({ error: 'method_not_allowed' }, 405, cors);
  }

  if (path === '/api/admin/stats') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    let uidx = [];
    try { uidx = JSON.parse((await env.USERS_KV.get('u:idx')) || '[]'); } catch (e) { uidx = []; }
    if (!Array.isArray(uidx)) uidx = [];
    let premium = 0, users = 0, collected = 0;
    const recent = [];
    for (const u of uidx) {
      let r = null;
      try { r = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { r = null; }
      if (!r) continue;
      users++;
      if ((r.tier || 'free') === 'premium') premium++;
      if (r.paid) collected += Number(r.paid) || 0;
      recent.push({ u: r.u, name: r.name || r.u, tier: r.tier || 'free', created: r.created || '', paid: r.paid || 0 });
    }
    recent.sort((a, b) => (a.created < b.created ? 1 : -1));
    let pending = 0;
    try { pending = (await pendingRequests(env)).length; } catch (e) { pending = 0; }
    let cfg = null;
    try { cfg = JSON.parse((await env.USERS_KV.get('site:cfg')) || 'null'); } catch (e) { cfg = null; }
    let signupsToday = 0, blockedToday = 0, captchaToday = 0, rateToday = 0;
    try { signupsToday = Number(await env.USERS_KV.get('ok:' + todayStr())) || 0; } catch (e) {}
    try { blockedToday = Number(await env.USERS_KV.get('bad:' + todayStr())) || 0; } catch (e) {}
    try { captchaToday = Number(await env.USERS_KV.get('bad:captcha:' + todayStr())) || 0; } catch (e) {}
    try { rateToday = Number(await env.USERS_KV.get('bad:rate_month:' + todayStr())) || 0; } catch (e) {}
    return json({
      ok: true,
      signupsToday: signupsToday, blockedToday: blockedToday, captchaToday: captchaToday, rateToday: rateToday,
      users: users, premium: premium, pending: pending,
      collected: collected,
      price: (cfg && cfg.price) || '',
      currency: (cfg && cfg.currency) || 'ج.م',
      recent: recent.slice(0, 30)
    }, 200, cors);
  }

  if (path === '/api/admin/reset') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    const u = normUser(body.u || '');
    if (!u) return json({ error: 'no_user' }, 400, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { rec = null; }
    if (!rec) return json({ error: 'no_user' }, 404, cors);
    const rc = genRecovery();
    await setRecovery(rec, rc);
    await env.USERS_KV.put('user:' + u, JSON.stringify(rec));
    return json({ ok: true, u: u, recovery: rc }, 200, cors);
  }

  if (path === '/api/admin/backup') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    const cursor = String(url.searchParams.get('cursor') || '');
    const opts = { prefix: 'user:', limit: 40 };
    if (cursor) opts.cursor = cursor;
    let page = { keys: [], list_complete: true, cursor: '' };
    try { page = await env.USERS_KV.list(opts); } catch (e) { page = { keys: [], list_complete: true, cursor: '' }; }
    const users = [];
    for (const k of (page.keys || [])) {
      let r = null;
      try { r = JSON.parse((await env.USERS_KV.get(k.name)) || 'null'); } catch (e) { r = null; }
      if (!r) continue;
      users.push({
        u: r.u, name: r.name, created: r.created, updated: r.updated || null,
        tier: effTier(r), expires: r.expires || '', paid: r.paid || 0,
        subscribed: r.subscribed || '', owner: !!r.owner, data: r.data || null
      });
    }
    let pending = [];
    try { pending = await pendingRequests(env); } catch (e) { pending = []; }
    return json({
      ok: true, ts: new Date().toISOString(), count: users.length,
      next_cursor: page.list_complete ? '' : (page.cursor || ''),
      users: users, pending: pending
    }, 200, cors);
  }

  if (path === '/api/admin/users') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    let uidx = [];
    try { uidx = JSON.parse((await env.USERS_KV.get('u:idx')) || '[]'); } catch (e) { uidx = []; }
    if (!Array.isArray(uidx)) uidx = [];
    const out = [];
    for (const u of uidx) {
      let r = null;
      try { r = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { r = null; }
      if (!r) continue;
      out.push({
        u: r.u, name: r.name || r.u, tier: r.tier || 'free', owner: !!r.owner,
        created: r.created || '', updated: r.updated || '', paid: r.paid || 0,
        subscribed: r.subscribed || '', hasData: !!r.data
      });
    }
    out.sort((a, b) => (a.created < b.created ? 1 : -1));
    return json({ ok: true, count: out.length, users: out }, 200, cors);
  }

  if (path === '/api/admin/user') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    const u = normUser(url.searchParams.get('u') || '');
    if (!u) return json({ error: 'bad_user' }, 400, cors);
    let r = null;
    try { r = JSON.parse((await env.USERS_KV.get('user:' + u)) || 'null'); } catch (e) { r = null; }
    if (!r) return json({ error: 'no_user' }, 404, cors);
    return json({
      ok: true,
      user: {
        u: r.u, name: r.name || r.u, created: r.created || '', updated: r.updated || '',
        tier: r.tier || 'free', owner: !!r.owner, paid: r.paid || 0,
        subscribed: r.subscribed || '', data: r.data || null
      }
    }, 200, cors);
  }

  if (path === '/api/requests') {
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
    let isOwner = false;
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      isOwner = !!(sess && sess.user && sess.user.owner);
      if (!isOwner) return json({ error: 'forbidden' }, 403, cors);
    }
    const out = await pendingRequests(env);
    return json({ ok: true, count: out.length, requests: out }, 200, cors);
  }

  if (path === '/api/approve') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    const reqId = String(body.id || '');
    const uname = normUser(body.u || '');
    let target = uname;
    let reqInfo = null;
    if (reqId) {
      let r = null;
      try { r = JSON.parse((await env.USERS_KV.get('req:' + reqId)) || 'null'); } catch (e) { r = null; }
      if (!r) return json({ error: 'no_request' }, 404, cors);
      target = r.u;
      reqInfo = r;
      r.status = 'approved';
      r.approvedAt = new Date().toISOString();
      try { await env.USERS_KV.put('req:' + reqId, JSON.stringify(r)); } catch (e) {}
    }
    if (!target) return json({ error: 'no_user' }, 400, cors);
    let rec = null;
    try { rec = JSON.parse((await env.USERS_KV.get('user:' + target)) || 'null'); } catch (e) { rec = null; }
    if (!rec) return json({ error: 'no_user' }, 404, cors);
    const months = (reqInfo && reqInfo.months) ? Number(reqInfo.months) : (Number(body.months) || 1);
    const curExp = rec.expires ? new Date(rec.expires).getTime() : 0;
    const base = curExp > Date.now() ? new Date(curExp) : new Date();
    rec.tier = 'premium';
    rec.subscribed = new Date().toISOString();
    rec.expires = addMonths(months, base);
    rec.plan = (reqInfo && reqInfo.plan) || String(body.plan || 'm1');
    rec.paid = (reqInfo && reqInfo.amount) ? Number(reqInfo.amount) : (Number(body.amount) || 0);
    await env.USERS_KV.put('user:' + target, JSON.stringify(rec));
    return json({ ok: true, u: target, tier: rec.tier, expires: rec.expires, months: months }, 200, cors);
  }

  if (path === '/api/subscribe') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    if (!(await authBurst(env, request, 'sub'))) return json({ error: 'burst' }, 429, cors);
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return json({ error: 'no_code' }, 400, cors);
    let valid = false;
    try { valid = !!(await env.USERS_KV.get('code:' + code)); } catch (e) { valid = false; }
    if (!valid) return json({ error: 'bad_code' }, 400, cors);
    const rec = sess.user;
    rec.tier = 'premium';
    rec.subscribed = new Date().toISOString();
    await env.USERS_KV.put('user:' + rec.u, JSON.stringify(rec));
    return json({ ok: true, user: publicUser(rec) }, 200, cors);
  }

  if (path === '/api/signout') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const h = request.headers.get('Authorization') || '';
    const token = h.replace(/^Bearer\s+/i, '').trim();
    if (token) { try { await env.USERS_KV.delete('sess:' + token); } catch (e) {} }
    return json({ ok: true }, 200, cors);
  }

  // مسح الحساب وكل بياناته نهائيًا (حق المستخدم في المسح)
  if (path === '/api/delete') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const sess = await sessionUser(env, request);
    if (!sess) return json({ error: 'auth' }, 401, cors);
    const u = sess.user.u;
    // 1) طلبات الاشتراك المعلّقة بتاعته
    try {
      const list = await env.USERS_KV.list({ prefix: 'req:', limit: 200 });
      for (const k of ((list && list.keys) || [])) {
        let r = null;
        try { r = JSON.parse((await env.USERS_KV.get(k.name)) || 'null'); } catch (e) { r = null; }
        if (r && normUser(r.u) === u) await env.USERS_KV.delete(k.name);
      }
    } catch (e) {}
    // 2) فهرس المستخدمين
    try {
      let uidx = [];
      try { uidx = JSON.parse((await env.USERS_KV.get('u:idx')) || '[]'); } catch (e) { uidx = []; }
      if (Array.isArray(uidx) && uidx.indexOf(u) !== -1) {
        await env.USERS_KV.put('u:idx', JSON.stringify(uidx.filter((x) => x !== u)));
      }
    } catch (e) {}
    // 3) الجلسة الحالية
    try { await env.USERS_KV.delete('sess:' + sess.token); } catch (e) {}
    // 4) الحساب نفسه (فيه الوزن والأكل والتمارين)
    await env.USERS_KV.delete('user:' + u);
    return json({ ok: true, deleted: u }, 200, cors);
  }

  /* ---------- النسخ الاحتياطي ---------- */
  if (path.indexOf('/api/admin/backup') === 0 || path === '/api/admin/backups' || path === '/api/admin/monitor' || path === '/api/admin/errors') {
    if (!isAdmin) {
      const sess = await sessionUser(env, request);
      if (!(sess && sess.user && sess.user.owner)) return json({ error: 'forbidden' }, 403, cors);
    }
    if (!bk(env)) return json({ error: 'no_backup_kv' }, 503, cors);

    if (path === '/api/admin/backups' && request.method === 'GET') {
      const index = await readBackupIndex(bk(env));
      let last = null, mon = null, alerted = null;
      try { last = JSON.parse((await bk(env).get('b:last-restore')) || 'null'); } catch (e) {}
      try { mon = JSON.parse((await bk(env).get('mon:last')) || 'null'); } catch (e) {}
      try { alerted = (await bk(env).get('mon:alerted')) || null; } catch (e) {}
      return json({ ok: true, backups: index, last_restore: last, monitor: mon, alert: alerted && alerted !== '0' ? alerted : null }, 200, cors);
    }

    if (path === '/api/admin/backup/run' && request.method === 'POST') {
      const out = await runBackup(env, 'manual');
      return json(out, out.ok ? 200 : 500, cors);
    }

    if (path === '/api/admin/backup/preview' && request.method === 'POST') {
      const b = body || {};
      const meta = await backupMeta(env, String(b.id || ''));
      if (!meta) return json({ error: 'backup_not_found' }, 404, cors);
      const diff = await backupDiff(env, meta);
      return json({ ok: true, id: meta.id, ts: meta.ts, reason: meta.reason, count: meta.count, bytes: meta.bytes, pending: (meta.pending || []).length, diff: diff }, 200, cors);
    }

    if (path === '/api/admin/backup/restore' && request.method === 'POST') {
      const b = body || {};
      if (String(b.confirm || '') !== 'RESTORE') return json({ error: 'confirm_required' }, 400, cors);
      const out = await restoreBackup(env, String(b.id || ''));
      return json(out, out.ok ? 200 : 404, cors);
    }

    if (path === '/api/admin/errors' && request.method === 'GET') {
      let list = [];
      try { list = JSON.parse((await bk(env).get('errors:recent')) || '[]'); } catch (e) { list = []; }
      return json({ ok: true, errors: Array.isArray(list) ? list : [] }, 200, cors);
    }

    if (path === '/api/admin/monitor' && request.method === 'GET') {
      let mon = null, alerted = null;
      try { mon = JSON.parse((await bk(env).get('mon:last')) || 'null'); } catch (e) {}
      try { alerted = (await bk(env).get('mon:alerted')) || null; } catch (e) {}
      return json({ ok: true, monitor: mon, alert: alerted && alerted !== '0' ? { since: alerted } : null }, 200, cors);
    }
    return json({ error: 'not_found' }, 404, cors);
  }

  return json({ error: 'not_found' }, 404, cors);
}

/* ================= النسخ الاحتياطي + الاسترجاع + المراقبة ================= */
const BACKUP_KEEP = 14;
const SITE_URL = 'https://yossef-store.github.io/gym/';
const SELF_STATUS = 'https://gym-ai.yossefgg6688.workers.dev/status';

function bk(env) { return env.BACKUP_KV || null; }

async function listAllUserKeys(env) {
  const out = []; let cursor = '';
  for (let i = 0; i < 40; i++) {
    const opts = { prefix: 'user:', limit: 200 };
    if (cursor) opts.cursor = cursor;
    let page;
    try { page = await env.USERS_KV.list(opts); } catch (e) { break; }
    for (const k of (page.keys || [])) out.push(k.name);
    if (page.list_complete) break;
    cursor = page.cursor || '';
    if (!cursor) break;
  }
  return out;
}

async function readBackupIndex(kv) {
  try { const raw = await kv.get('b:index'); const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}

async function pruneBackups(kv, index) {
  const daily = index.filter(function (e) { return e.reason !== 'pre-restore' && e.reason !== 'manual'; });
  const keep = index.slice(0, 40);
  const drop = daily.slice(BACKUP_KEEP);
  for (const e of drop) {
    try {
      await kv.delete('b:' + e.id + ':meta');
      const meta = JSON.parse((await kv.get('b:' + e.id + ':meta')) || 'null');
      const users = (meta && meta.users) || [];
      for (const u of users) await kv.delete('b:' + e.id + ':u:' + u);
    } catch (err) {}
  }
  if (drop.length) {
    const ids = drop.map(function (e) { return e.id; });
    const left = index.filter(function (e) { return ids.indexOf(e.id) === -1; });
    await kv.put('b:index', JSON.stringify(left.slice(0, 40)));
  }
  return drop.length;
}

async function runBackup(env, reason) {
  const kv = bk(env);
  if (!kv) return { ok: false, error: 'no_backup_kv' };
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const stamp = now.toISOString().slice(11, 19).replace(/:/g, '');
  const id = (reason === 'pre-restore') ? ('safety-' + date + '-' + stamp) : date;
  const keys = await listAllUserKeys(env);
  const users = []; let bytes = 0;
  for (const name of keys) {
    const u = name.slice(5);
    let raw = null;
    try { raw = await env.USERS_KV.get(name); } catch (e) { raw = null; }
    if (!raw) continue;
    await kv.put('b:' + id + ':u:' + u, raw);
    bytes += raw.length; users.push(u);
  }
  let pending = [];
  try { pending = await pendingRequests(env); } catch (e) { pending = []; }
  const meta = { id: id, ts: now.toISOString(), reason: reason || 'cron', count: users.length, bytes: bytes, users: users, pending: pending };
  await kv.put('b:' + id + ':meta', JSON.stringify(meta));
  const index = await readBackupIndex(kv);
  const entry = { id: id, date: date, at: now.toISOString(), count: users.length, bytes: bytes, reason: reason || 'cron' };
  const next = [entry].concat(index.filter(function (e) { return e.id !== id; }));
  await kv.put('b:index', JSON.stringify(next.slice(0, 40)));
  const pruned = await pruneBackups(kv, next);
  return { ok: true, entry: entry, pruned: pruned };
}

async function backupMeta(env, id) {
  const kv = bk(env); if (!kv) return null;
  try { return JSON.parse((await kv.get('b:' + id + ':meta')) || 'null'); } catch (e) { return null; }
}

async function backupDiff(env, meta) {
  const current = await listAllUserKeys(env);
  const cur = {}; current.forEach(function (k) { cur[k.slice(5)] = true; });
  const old = {}; (meta.users || []).forEach(function (u) { old[u] = true; });
  const added = Object.keys(old).filter(function (u) { return !cur[u]; });
  const removed = Object.keys(cur).filter(function (u) { return !old[u]; });
  const common = Object.keys(old).filter(function (u) { return cur[u]; });
  let changed = 0;
  for (const u of common) {
    try {
      const a = await env.USERS_KV.get('user:' + u);
      const b = await bk(env).get('b:' + meta.id + ':u:' + u);
      if ((a || '') !== (b || '')) changed++;
    } catch (e) {}
  }
  return { restore_adds: added.length, restore_removes: removed.length, restore_changes: changed, current_users: current.length, backup_users: (meta.users || []).length, added_sample: added.slice(0, 10), removed_sample: removed.slice(0, 10) };
}

async function restoreBackup(env, id) {
  const meta = await backupMeta(env, id);
  if (!meta) return { ok: false, error: 'backup_not_found' };
  const safety = await runBackup(env, 'pre-restore');
  const kv = bk(env);
  let written = 0;
  for (const u of (meta.users || [])) {
    const raw = await kv.get('b:' + id + ':u:' + u);
    if (!raw) continue;
    await env.USERS_KV.put('user:' + u, raw);
    written++;
  }
  if (Array.isArray(meta.pending)) {
    try { await env.USERS_KV.put('pending', JSON.stringify(meta.pending)); } catch (e) {}
  }
  await kv.put('b:last-restore', JSON.stringify({ id: id, at: new Date().toISOString(), written: written, safety: safety && safety.entry ? safety.entry.id : '' }));
  return { ok: true, written: written, safety: safety && safety.entry ? safety.entry.id : '' };
}

async function monitorOnce(env) {
  const kv = bk(env);
  const started = Date.now();
  const result = { at: new Date().toISOString(), site: null, api: null, ok: false, ms: 0 };
  async function probe(u) {
    try {
      const r = await fetch(u, { cf: { cacheTtl: 0 } });
      return { status: r.status, ok: r.status >= 200 && r.status < 400 };
    } catch (e) { return { status: 0, ok: false }; }
  }
  result.site = await probe(SITE_URL);
  result.api = await probe(SELF_STATUS);
  result.ms = Date.now() - started;
  // الـAPI بيتقري من نفس الـWorker: أي رد أقل من 500 معناه إنه شغال
  const apiUp = result.api.status > 0 && result.api.status < 500;
  result.ok = !!(result.site.ok && apiUp);
  if (kv) {
    let prev = { fail: 0 };
    try { prev = JSON.parse((await kv.get('mon:last')) || '{}'); } catch (e) {}
    result.fail = result.ok ? 0 : ((prev.fail || 0) + 1);
    // توفير في حد الكتابة اليومي: نكتب عند تغيّر الحالة أو كل ١٥ دقيقة
    const changed = (typeof prev.ok !== 'boolean') || (prev.ok !== result.ok);
    const stale = !prev.at || (Date.now() - new Date(prev.at).getTime() > 15 * 60 * 1000);
    if (changed || stale) { try { await kv.put('mon:last', JSON.stringify(result)); } catch (e) {} }
    if (!result.ok && result.fail >= 2) {
      let alerted = 0;
      try { alerted = parseInt((await kv.get('mon:alerted')) || '0', 10) || 0; } catch (e) {}
      if (!alerted) {
        await kv.put('mon:alerted', String(Date.now()));
        await sendAlert(env, 'الموقع واقع أو بطيء', 'الفحص فشل ' + result.fail + ' مرات. الموقع: ' + (result.site.status || 'timeout') + ' — الـAPI: ' + (result.api.status || 'timeout'));
      }
    }
    if (result.ok) { try { await kv.put('mon:alerted', '0'); } catch (e) {} }
  }
  return result;
}

async function logError(env, body) {
  const kv = bk(env); if (!kv) return { ok: false, error: 'no_backup_kv' };
  const msg = String(body.msg || '').slice(0, 300);
  const kind = String(body.kind || 'error').slice(0, 40);
  const page = String(body.page || '').slice(0, 80);
  const ua = String(body.ua || '').slice(0, 120);
  const at = new Date().toISOString();
  let list = [];
  try { list = JSON.parse((await kv.get('errors:recent')) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  const k = kind + '|' + msg;
  const i = list.findIndex(function (e) { return e && e.k === k; });
  if (i >= 0) { list[i].n = (list[i].n || 1) + 1; list[i].at = at; }
  else list.unshift({ k: k, kind: kind, msg: msg, page: page, ua: ua, at: at, n: 1 });
  await kv.put('errors:recent', JSON.stringify(list.slice(0, 50)));
  return { ok: true };
}

async function sendAlert(env, subject, text) {
  const key = env.RESEND_KEY;
  if (!key) return { sent: false, reason: 'no_resend_key' };
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.ALERT_FROM || 'onboarding@resend.dev', to: ['yossefgg6688@gmail.com'], subject: 'تمرين — ' + subject, text: text })
    });
    return { sent: r.ok, status: r.status };
  } catch (e) { return { sent: false, error: String(e && e.message || e) }; }
}

export default {
  async scheduled(event, env, ctx) {
    const cron = (event && event.cron) || '';
    try { if (bk(env)) await bk(env).put('cron:last', JSON.stringify({ cron: cron, at: new Date().toISOString() })); } catch (e) {}
    const wait = (p) => (event && event.waitUntil) ? event.waitUntil(p) : (ctx && ctx.waitUntil ? ctx.waitUntil(p) : p);
    if (cron === '*/5 * * * *') {
      return wait((async function () {
        try {
          const k = bk(env);
          if (k) {
            const today = new Date().toISOString().slice(0, 10);
            const have = await k.get('b:' + today + ':meta');
            const hour = new Date().getUTCHours();
            if (!have && hour >= 1) await runBackup(env, 'cron');
          }
        } catch (e) {}
        await monitorOnce(env);
        try { await pushReminders(env); } catch (e) {}
      })());
    }
    return wait(runBackup(env, 'cron'));
  },
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: Object.assign({}, SEC_HEADERS, cors) });

    // حالة السيرفر: التطبيق بيسأل عشان ميوعدش بحاجة مش شغالة
    if (request.method === 'GET' && url.pathname.replace(/\/+$/, '') === '/status') {
      let mon = null;
      try { if (bk(env)) mon = JSON.parse((await bk(env).get('mon:last')) || 'null'); } catch (e) { mon = null; }
      return json({ ready: !!env.GEMINI_KEY, cap: DAILY_TOTAL_CAP, mon: mon && { ok: mon.ok, at: mon.at } }, 200, cors);
    }

    // الحسابات: /api/signup /api/signin /api/save /api/load /api/signout
    if (url.pathname.indexOf('/api/') === 0) {
      try { return await handleAuth(request, env, url, cors, origin); }
      catch (e) { return json({ error: 'server_error' }, 500, cors); }
    }

    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    if (ALLOWED_ORIGINS.indexOf(origin) === -1) return json({ error: 'forbidden_origin' }, 403, cors);
    if (!appKeyOk(request.headers.get('X-App-Key'))) return json({ error: 'app_key' }, 401, cors);

    // Rate Limiting binding (لو متاح على الحساب): حد قصير المدى لكل IP
    if (env.BURST_LIMIT) {
      try {
        const ipBurst = request.headers.get('CF-Connecting-IP') || 'unknown';
        const burst = await env.BURST_LIMIT.limit({ key: ipBurst });
        if (!burst || !burst.success) return json({ error: 'burst', limit: 10 }, 429, cors);
      } catch (e) {}
    }

    const declared = parseInt(request.headers.get('Content-Length') || '0', 10) || 0;
    if (declared > MAX_IMAGE_CHARS + 4096) return json({ error: 'too_large' }, 413, cors);

    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: 'bad_json' }, 400, cors); }

    let image = typeof body.image === 'string' ? body.image : '';
    image = image.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!image) return json({ error: 'no_image' }, 400, cors);
    if (image.length > MAX_IMAGE_CHARS) return json({ error: 'too_large' }, 413, cors);

    const key = env.GEMINI_KEY;
    if (!key) return json({ error: 'no_key' }, 503, cors);

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const caps = await capState(env, ip);
    if (caps.totalBlocked) return json({ error: 'daily_cap', limit: DAILY_TOTAL_CAP, used: caps.total }, 429, cors);
    if (caps.ipBlocked) return json({ error: 'ip_cap', limit: PER_IP_PER_DAY, used: caps.ip }, 429, cors);

    let last = { ok: false, status: 502, detail: 'no model tried' };
    const startedAt = Date.now();
    for (const model of MODELS) {
      if (Date.now() - startedAt > 80000) break;   // سقف كلي للطلب
      const out = await callGemini(key, model, image, null, 25000);
      if (out.ok) { await countUse(env, ip); return json({ ok: true, model: model, provider: 'google', text: onlyJson(out.text) }, 200, cors); }
      last = out;
    }
    // المزوّد التاني: Cloudflare Workers AI
    for (let mi = 0; mi < CF_VISION_MODELS.length; mi++) {
      const alt = await callWorkersAI(env, image, PROMPT, mi);
      if (alt.ok) { await countUse(env, ip); return json({ ok: true, model: alt.model, provider: 'cloudflare', text: alt.text }, 200, cors); }
      last = alt;
    }

    const status = (last.status >= 400 && last.status < 600) ? last.status : 502;
    return json({ error: 'gemini_failed', status: last.status, detail: last.detail }, status, cors);
  }
};
