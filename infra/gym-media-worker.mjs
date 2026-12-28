/* gym-media — بيقدّم فيديو الشرح بدعم Range (اللي iOS محتاجه عشان يشغّل الفيديو) */
const ALLOWED = { 'explainer.mp4': 'video/mp4', 'poster.jpg': 'image/jpeg' };
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges'
};
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('method not allowed', { status: 405, headers: CORS });

    const key = url.pathname.replace(/^\/+/, '');
    const type = ALLOWED[key];
    if (!type) return new Response('not found', { status: 404, headers: CORS });

    let raw;
    try {
      raw = await env.MEDIA.get(key, { type: 'arrayBuffer' });
    } catch (e) {
      return new Response('kv error: ' + (e && e.message ? e.message : String(e)), { status: 500, headers: CORS });
    }
    if (!raw) return new Response('not found', { status: 404, headers: CORS });
    const buf = new Uint8Array(raw);
    const total = buf.byteLength;
    const base = Object.assign({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=604800' }, CORS);

    const range = request.headers.get('Range');
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m && (m[1] !== '' || m[2] !== '')) {
        let start, end;
        if (m[1] === '') { const n = parseInt(m[2], 10); start = Math.max(0, total - n); end = total - 1; }
        else { start = parseInt(m[1], 10); end = m[2] === '' ? total - 1 : Math.min(parseInt(m[2], 10), total - 1); }
        if (!(start >= 0) || start > end || start >= total) {
          return new Response('range not satisfiable', { status: 416, headers: Object.assign({}, base, { 'Content-Range': 'bytes */' + total }) });
        }
        const body = request.method === 'HEAD' ? null : buf.slice(start, end + 1);
        return new Response(body, { status: 206, headers: Object.assign({}, base, {
          'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
          'Content-Length': String(end - start + 1)
        }) });
      }
    }
    return new Response(request.method === 'HEAD' ? null : buf, { status: 200, headers: Object.assign({}, base, { 'Content-Length': String(total) }) });
  }
};
