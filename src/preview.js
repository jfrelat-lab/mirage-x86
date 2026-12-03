// preview.js — a server inside the machine, previewed in the page: the service worker (mirage-sw.js) hands
// each request for /__mirage/<port>/<path> to the page, which makes it a connection to that port of the
// machine's loopback (lx.connectPort, src/linux.js), writes the request, and streams the answer back as
// it comes -- a page as soon as its head is written, Server-Sent Events event by event. The server sees
// an ordinary client: node's http.Server, BusyBox's httpd, any x86 one.

import { connect as wsConnect } from './preview-ws.js';

const enc = new TextEncoder(), latin1 = new TextDecoder('latin1');
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'te', 'trailer']);

const indexOf = (b, seq, from = 0) => {
  outer: for (let i = from; i <= b.length - seq.length; i++) { for (let k = 0; k < seq.length; k++) if (b[i + k] !== seq[k]) continue outer; return i; }
  return -1;
};
const CRLF = [13, 10], CRLF2 = [13, 10, 13, 10];

const concat = (x, y) => { if (!x.length) return y; const o = new Uint8Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };

/**
 * One HTTP exchange over a connection to the machine (lx.connectPort's), streamed: { method, path, headers:
 * [[k, v]], body } written as HTTP/1.1 with Connection: close; the answer's head handed to onHead({ status,
 * statusText, headers }) as soon as it has come -- hop-by-hop headers left out -- and its body to onData
 * (bytes) piece by piece as the server writes it, a chunked body undone as it comes. It ends where the body
 * does (its length, its last chunk, or the server closing), or when cancelled() says the reader has gone.
 * Between reads `wait(active)` (the page: a moment while the machine runs; active: something just came). Throws if no head comes within
 * limitMs; after the head, a server may take as long as it likes (Server-Sent Events, a long poll).
 */
export async function stream(conn, { method = 'GET', path = '/', headers = [], body = null }, wait, { onHead, onData, cancelled = () => false }, limitMs = 30000) {
  const lines = [`${method} ${path} HTTP/1.1`];
  for (const [k, v] of headers) if (!HOP.has(k.toLowerCase()) && k.toLowerCase() !== 'content-length') lines.push(`${k}: ${v}`);
  if (body && body.length) lines.push(`Content-Length: ${body.length}`);
  lines.push('Connection: close');
  conn.write(enc.encode(lines.join('\r\n') + '\r\n\r\n')); if (body && body.length) conn.write(body);
  const t0 = Date.now();
  let buf = new Uint8Array(0), head = null, mode = '', left = 0, chunk = 'size';
  // What came: the head first, then the body by its framing. True when the body is complete.
  const take = () => {
    if (!head) {
      const h = indexOf(buf, CRLF2); if (h < 0) return false;
      const lines = latin1.decode(buf.subarray(0, h)).split('\r\n');
      const m = /^HTTP\/1\.[01] (\d{3}) ?(.*)$/.exec(lines[0]); if (!m) throw new Error(`not an HTTP answer: ${lines[0].slice(0, 60)}`);
      buf = buf.subarray(h + 4);
      if (m[1][0] === '1') return take();                                  // 100 Continue: the answer follows
      const hs = lines.slice(1).map((l) => { const k = l.indexOf(':'); return [l.slice(0, k).trim(), l.slice(k + 1).trim()]; }).filter(([k]) => k);
      const status = +m[1], cl = hs.find(([k]) => k.toLowerCase() === 'content-length');
      head = { status, statusText: m[2], headers: hs.filter(([k]) => !HOP.has(k.toLowerCase())) };
      if (method === 'HEAD' || status === 204 || status === 304) mode = 'none';
      else if (hs.some(([k, v]) => k.toLowerCase() === 'transfer-encoding' && /chunked/i.test(v))) mode = 'chunked';
      else if (cl) { mode = 'length'; left = +cl[1]; }
      else mode = 'close';
      onHead(head);
    }
    if (mode === 'none') return true;
    if (mode === 'close') { if (buf.length) onData(buf.slice()); buf = new Uint8Array(0); return false; }
    if (mode === 'length') {
      const n = Math.min(left, buf.length);
      if (n) { onData(buf.slice(0, n)); left -= n; buf = buf.subarray(n); }
      return left === 0;
    }
    for (;;) {                                                              // chunked: size line, data, CRLF
      if (chunk === 'size') {
        const e = indexOf(buf, CRLF); if (e < 0) return false;
        left = parseInt(latin1.decode(buf.subarray(0, e)), 16); buf = buf.subarray(e + 2);
        if (!(left > 0)) return true;                                       // the last chunk (trailers ignored)
        chunk = 'data';
      }
      if (chunk === 'data') {
        const n = Math.min(left, buf.length); if (!n) return false;
        onData(buf.slice(0, n)); left -= n; buf = buf.subarray(n);
        if (left) return false;
        chunk = 'crlf';
      }
      if (buf.length < 2) return false;
      buf = buf.subarray(2); chunk = 'size';
    }
  };
  try {
    for (;;) {
      const b = conn.read(); if (b.length) buf = concat(buf, b);
      if (take()) return;
      if (conn.ended()) { if (!head) throw new Error('the server ended without an answer'); return; }
      if (cancelled()) return;
      if (!head && Date.now() - t0 > limitMs) throw new Error(`no answer in ${limitMs / 1000} s`);
      await wait(b.length > 0);
    }
  } finally { conn.close(); }
}

/** The same exchange whole: { status, statusText, headers, body }, or throws. */
export async function exchange(conn, q, wait, limitMs = 30000) {
  let r = null; const parts = [];
  await stream(conn, q, wait, { onHead: (h) => { r = h; }, onData: (b) => parts.push(b) }, limitMs);
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { body.set(p, o); o += p.length; }
  return { ...r, body };
}

/**
 * The page's side: the service worker registered, its requests answered from the machine `getLx()` gives
 * (null: none runs). The preview of port P is at previewUrl(P).
 */
/*
 * Between reads, the machine is woken and the page yields through a MessageChannel, not a timer: the
 * preview's tab is in front, so this page is hidden, and a hidden page's timers wait up to a second each
 * -- the machine's own when it waits, and this one's. After a while of nothing, a timer again; what comes
 * (a stream's next event) starts the count afresh.
 */
const yieldNow = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); res(); }; c.port2.postMessage(0); });
export const waker = (wake) => { let n = 0; return (active) => { if (active) n = 0; if (wake) wake(); return ++n < 2000 ? yieldNow() : new Promise((res) => setTimeout(res, 4)); }; };

export async function installPreview(getLx, wake = null) {
  if (!('serviceWorker' in navigator)) return false;
  navigator.serviceWorker.addEventListener('message', async (ev) => {
    const q = ev.data, reply = ev.ports[0];
    if (q && q.type === 'mirage-ws' && reply) { relaySocket(getLx(), q, reply, wake); return; }
    if (!q || q.type !== 'mirage-preview' || !reply) return;
    const lx = getLx(), conn = lx && lx.connectPort(q.port);
    if (!conn) { reply.postMessage({ head: { status: 502, statusText: 'Bad Gateway', headers: [['content-type', 'text/plain']] } }); reply.postMessage({ data: enc.encode(`nothing listens on port ${q.port} in the machine\n`) }); reply.postMessage({ end: true }); return; }
    // The answer as it comes: { head }, then { data } piece by piece, then { end } -- or { error } (the
    // worker's reader gone: { cancel } from it ends the connection).
    let gone = false, sent = false; reply.onmessage = () => { gone = true; };
    try {
      await stream(conn, q, waker(wake), {
        onHead: (h) => { sent = true; reply.postMessage({ head: h }); },
        onData: (b) => reply.postMessage({ data: b }, [b.buffer]),
        cancelled: () => gone,
      });
      reply.postMessage({ end: true });
    } catch (e) {
      const msg = String(e.message || e) + '\n';
      if (sent) reply.postMessage({ error: msg });
      else { reply.postMessage({ head: { status: 502, statusText: 'Bad Gateway', headers: [['content-type', 'text/plain']] } }); reply.postMessage({ data: enc.encode(msg) }); reply.postMessage({ end: true }); }
    }
    reply.close();
  });
  const reg = await navigator.serviceWorker.register('mirage-sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  // This page runs the machine: the worker asks it first (another page of the site may be open too).
  (navigator.serviceWorker.controller || reg.active).postMessage({ type: 'mirage-owner' });
  return true;
}
/**
 * A preview's WebSocket (mirage-sw.js's shim in its tab, the port its own): the server's port in the machine
 * connected and upgraded (src/preview-ws.js); { open }, { message } and { close } to the tab, its { send }
 * and { close } to the server.
 */
function relaySocket(lx, q, tab, wake) {
  const conn = lx && lx.connectPort(q.port);
  if (!conn) { tab.postMessage({ close: { code: 1006, reason: '', clean: false } }); tab.close(); return; }
  const ws = wsConnect(conn, q, waker(wake), {
    open: (protocol) => tab.postMessage({ open: protocol }),
    message: (d) => tab.postMessage({ message: d }, typeof d === 'string' ? [] : [d.buffer]),
    close: (code, reason, clean) => { tab.postMessage({ close: { code, reason, clean } }); tab.close(); },
  });
  tab.onmessage = ({ data: m }) => { if (m.send !== undefined) ws.send(m.send); else if (m.close) ws.close(...m.close); };
  tab.addEventListener('close', () => ws.close(1001, ''));                // the tab gone (where a port says so)
}
export const previewUrl = (port) => new URL(`__mirage/${port}/`, location.href).href;
