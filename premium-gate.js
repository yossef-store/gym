/* تمرين — بوابة صفحة التشريح
   القفل الحقيقي على السيرفر: المحتوى نفسه مش موجود في الصفحة، وبيتجاب من
   /api/anatomy بتذكرة موقّعة بتتاخد من /api/anatomy-ticket بحساب مشترك.
   الملف ده بيعرض رسالة «محتاج بريميم» بس لما مفيش تذكرة في اللينك. */
(function () {
  var hasTicket = /[#&]t=/.test(location.hash || '');
  window.TamreenPremium = { active: hasTicket };
  if (hasTicket) return;

  var css =
    '#premiumGate{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;' +
      'align-items:center;justify-content:center;gap:6px;padding:28px 22px calc(28px + env(safe-area-inset-bottom));' +
      'background:radial-gradient(700px 400px at 80% -10%, rgba(127,216,255,.10), transparent 60%),#061020;' +
      'color:#f2f9ff;font-family:"Cairo","Segoe UI",system-ui,-apple-system,Arial,sans-serif;' +
      'text-align:center;direction:rtl}' +
    '#premiumGate .g-ic{width:66px;height:66px;border-radius:21px;display:grid;place-items:center;' +
      'background:rgba(127,216,255,.12);border:1px solid rgba(127,216,255,.24);color:#7fd8ff;margin-bottom:6px}' +
    '#premiumGate .g-ic svg{width:30px;height:30px}' +
    '#premiumGate h1{font-size:19px;font-weight:800;margin:0}' +
    '#premiumGate p{font-size:12.5px;color:#bcd2e0;line-height:1.7;margin:6px 0 18px;max-width:300px}' +
    '#premiumGate a{display:inline-flex;align-items:center;justify-content:center;width:100%;max-width:320px;' +
      'padding:13px 16px;border-radius:14px;font-size:14px;font-weight:800;text-decoration:none;' +
      'background:linear-gradient(135deg,#7fd8ff,#5ff0d8);color:#04141c;box-shadow:0 8px 22px rgba(127,216,255,.28)}' +
    '#premiumGate a.ghost{background:transparent;color:#f2f9ff;border:1px solid rgba(255,255,255,.16);' +
      'box-shadow:none;margin-top:10px;font-weight:700}' +
    'html,body{overflow:hidden!important}';

  function mount() {
    if (document.getElementById('premiumGate')) return;
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    var box = document.createElement('div');
    box.id = 'premiumGate';
    box.setAttribute('dir', 'rtl');
    box.innerHTML =
      '<div class="g-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg></div>' +
      '<h1>التشريح مع بريميم</h1>' +
      '<p>مجسم العضلات والتحليل بالـAI للمشتركين بس. البرنامج وحسابك مجانين — ارجع للتطبيق وكمّل تمرينك.</p>' +
      '<a href="../#premium">فعّل الاشتراك</a>' +
      '<a class="ghost" href="../">ارجع للتطبيق</a>';
    document.body.appendChild(box);
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
