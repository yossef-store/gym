/* بيانات العضلات والتمارين — بتتجاب من السيرفر بعد التحقق من الاشتراك.
   المحتوى نفسه مش موجود في الملف ده، فمفيش حد يقدر ياخده من غير تذكرة سارية. */
const API = 'https://gym-ai.yossefgg6688.workers.dev';
const APP_KEY = 'gym-8f3q-t7zk-2m9v';

function ticketFromHash() {
  const m = /[#&]t=([^&]+)/.exec(location.hash || '');
  return m ? decodeURIComponent(m[1]) : '';
}

export async function loadMuscles() {
  const t = ticketFromHash();
  if (!t) throw new Error('no_ticket');
  const res = await fetch(API + '/api/anatomy?t=' + encodeURIComponent(t), {
    headers: { 'X-App-Key': APP_KEY },
    cache: 'no-store'
  });
  if (!res.ok) throw new Error(res.status === 401 ? 'denied' : 'error');
  const j = await res.json();
  return (j && j.muscles) || {};
}
