// preview.js — a server inside the machine, previewed in the page: the service worker (mirage-sw.js) hands
// each request for /__mirage/<port>/<path> to the page, which makes it a connection to that port of the
// machine's loopback (lx.connectPort, src/linux.js), writes the request, reads the answer to its end and
// sends it back. The server sees an ordinary client: node's http.Server, BusyBox's httpd, any x86 one.

const enc = new TextEncoder(), latin1 = new TextDecoder('latin1');
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer']);

const indexOf = (b, seq, from = 0) => {
  outer: for (let i = from; i <= b.length - seq.length; i++) { for (let k = 0; k < seq.length; k++) if (b[i + k] !== seq[k]) continue outer; return i; }
  return -1;
};
const CRLF = [13, 10], CRLF2 = [13, 10, 13, 10];

/** A chunked body undone; what is not a whole chunk is dropped. */
function dechunk(b) {
  const parts = []; let at = 0;
  for (;;) {
    const e = indexOf(b, CRLF, at); if (e < 0) break;
    const n = parseInt(latin1.decode(b.subarray(at, e)), 16);
    if (!(n > 0) || e + 2 + n > b.length) break;
    parts.push(b.subarray(e + 2, e + 2 + n)); at = e + 2 + n + 2;
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * One HTTP exchange over a connection to the machine (lx.connectPort's): { method, path, headers: [[k, v]],
 * body } written as HTTP/1.1 with Connection: close, the answer read until the server ends it, between
 * reads `wait()` (the page: a few milliseconds while the machine runs). Gives { status, statusText,
 * headers: [[k, v]], body } -- hop-by-hop headers left out, a chunked body undone -- or throws.
 */
export async function exchange(conn, { method = 'GET', path = '/', headers = [], body = null }, wait, limitMs = 30000) {
  const lines = [`${method} ${path} HTTP/1.1`];
  for (const [k, v] of headers) if (!HOP.has(k.toLowerCase()) && k.toLowerCase() !== 'content-length') lines.push(`${k}: ${v}`);
  if (body && body.length) lines.push(`Content-Length: ${body.length}`);
  lines.push('Connection: close');
  conn.write(enc.encode(lines.join('\r\n') + '\r\n\r\n')); if (body && body.length) conn.write(body);
  const got = []; let size = 0;
  const t0 = Date.now();
  for (;;) {
    const b = conn.read(); if (b.length) { got.push(b); size += b.length; }
    if (conn.ended()) break;
    if (Date.now() - t0 > limitMs) { conn.close(); throw new Error(`no answer in ${limitMs / 1000} s`); }
    await wait();
  }
  conn.close();
  const all = new Uint8Array(size); let o = 0; for (const b of got) { all.set(b, o); o += b.length; }
  const h = indexOf(all, CRLF2); if (h < 0) throw new Error('the server ended without an answer');
  const head = latin1.decode(all.subarray(0, h)).split('\r\n');
  const m = /^HTTP\/1\.[01] (\d{3}) ?(.*)$/.exec(head[0]); if (!m) throw new Error(`not an HTTP answer: ${head[0].slice(0, 60)}`);
  const hs = head.slice(1).map((l) => { const k = l.indexOf(':'); return [l.slice(0, k).trim(), l.slice(k + 1).trim()]; }).filter(([k]) => k);
  const chunked = hs.some(([k, v]) => k.toLowerCase() === 'transfer-encoding' && /chunked/i.test(v));
  let rest = all.subarray(h + 4);
  if (chunked) rest = dechunk(rest);
  else { const cl = hs.find(([k]) => k.toLowerCase() === 'content-length'); if (cl) rest = rest.subarray(0, +cl[1]); }
  return { status: +m[1], statusText: m[2], headers: hs.filter(([k]) => !HOP.has(k.toLowerCase())), body: rest };
}

/**
 * The page's side: the service worker registered, its requests answered from the machine `getLx()` gives
 * (null: none runs). The preview of port P is at previewUrl(P).
 */
/*
 * Between reads, the machine is woken and the page yields through a MessageChannel, not a timer: the
 * preview's tab is in front, so this page is hidden, and a hidden page's timers wait up to a second each
 * -- the machine's own when it waits, and this one's. After a while of nothing, a timer again.
 */
const yieldNow = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); res(); }; c.port2.postMessage(0); });
export const waker = (wake) => { let n = 0; return () => { if (wake) wake(); return ++n < 2000 ? yieldNow() : new Promise((res) => setTimeout(res, 4)); }; };

export async function installPreview(getLx, wake = null) {
  if (!('serviceWorker' in navigator)) return false;
  navigator.serviceWorker.addEventListener('message', async (ev) => {
    const q = ev.data, reply = ev.ports[0];
    if (!q || q.type !== 'mirage-preview' || !reply) return;
    const lx = getLx(), conn = lx && lx.connectPort(q.port);
    if (!conn) { reply.postMessage({ status: 502, statusText: 'Bad Gateway', headers: [['content-type', 'text/plain']], body: enc.encode(`nothing listens on port ${q.port} in the machine\n`) }); return; }
    try {
      const r = await exchange(conn, q, waker(wake));
      reply.postMessage(r, [r.body.buffer]);
    } catch (e) { reply.postMessage({ status: 502, statusText: 'Bad Gateway', headers: [['content-type', 'text/plain']], body: enc.encode(String(e.message || e) + '\n') }); }
  });
  const reg = await navigator.serviceWorker.register('mirage-sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  // This page runs the machine: the worker asks it first (another page of the site may be open too).
  (navigator.serviceWorker.controller || reg.active).postMessage({ type: 'mirage-owner' });
  return true;
}
export const previewUrl = (port) => new URL(`__mirage/${port}/`, location.href).href;
