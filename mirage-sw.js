// mirage-sw.js — the service worker of a server's preview (src/preview.js): a request for
// /__mirage/<port>/<path> goes to the page running the machine, which asks the server inside it; the
// answer comes back as the response, streamed as the server writes it. Its headers isolate it as the page
// is (COOP and COEP), so the preview can sit in the page's iframe. A worker sees no WebSocket: a preview's
// HTML gets a WebSocket of MIRAGE's (`shim` below) whose messages go to the page (src/preview-ws.js).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));
// The page that runs the machine says so (src/preview.js); a worker started afresh has forgotten it, and
// then takes a window of the site that is not a preview.
let owner = null;
const PREVIEW = /\/__mirage\/(\d+)(\/.*)?$/;
const ownerPage = async () => {
  const wins = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => !PREVIEW.test(new URL(c.url).pathname));
  return wins.find((c) => c.id === owner) || wins.find((c) => c.focused) || wins[0];
};
self.addEventListener('message', (ev) => {
  const m = ev.data;
  if (m && m.type === 'mirage-owner' && ev.source) owner = ev.source.id;
  // A preview's WebSocket (the shim): its port handed on to the page, which talks to the tab from then on.
  if (m && m.type === 'mirage-ws' && ev.ports[0]) ev.waitUntil(ownerPage().then((page) => {
    if (page) page.postMessage(m, [ev.ports[0]]); else ev.ports[0].postMessage({ close: { code: 1006, reason: '', clean: false } });
  }));
});
self.addEventListener('fetch', route);
// Which preview each tab is: its client id -> the port, or 0 for a tab of the site. A preview's module
// imports its next one by a path absolute to the root (Vite: /@vite/client, then /node_modules/...), and
// that request's referrer is the importing module, not the preview: the tab it comes from says it.
const tabs = new Map();
function route(ev) {
  const u = new URL(ev.request.url);
  if (u.origin !== location.origin) return;
  const m = PREVIEW.exec(u.pathname);
  if (m) {
    if (ev.request.mode === 'navigate' && ev.resultingClientId) tabs.set(ev.resultingClientId, +m[1]);
    ev.respondWith(answer(ev, +m[1], (m[2] || '/') + u.search)); return;
  }
  // A path absolute to the site's root, asked from a preview (a link to /users, a script's fetch('/api')):
  // the server's, not the site's. A page's request is redirected into the preview's prefix, so the tab's
  // address stays there; anything else is answered as it is.
  const from = ev.request.referrer && new URL(ev.request.referrer, location.href);
  const p = from && from.origin === location.origin && PREVIEW.exec(from.pathname);
  if (p) {
    if (ev.request.mode === 'navigate') { ev.respondWith(Response.redirect(from.pathname.slice(0, from.pathname.indexOf('/__mirage/')) + `/__mirage/${p[1]}` + u.pathname + u.search, 302)); return; }
    if (ev.clientId) tabs.set(ev.clientId, +p[1]);
    ev.respondWith(answer(ev, +p[1], u.pathname + u.search)); return;
  }
  if (ev.request.mode === 'navigate' || !ev.clientId) return;
  const known = tabs.get(ev.clientId);
  if (known === 0) return;
  if (known) { ev.respondWith(answer(ev, known, u.pathname + u.search)); return; }
  // A tab this worker has not met (it was started afresh): asked once, then known.
  ev.respondWith(self.clients.get(ev.clientId).then((c) => {
    const q = c && PREVIEW.exec(new URL(c.url).pathname);
    tabs.set(ev.clientId, q ? +q[1] : 0);
    return q ? answer(ev, +q[1], u.pathname + u.search) : fetch(ev.request);
  }));
}
function answer(ev, port, path) {
  return (async () => {
    const page = await ownerPage();
    if (!page) return new Response('the page running the machine is closed\n', { status: 502, headers: { 'content-type': 'text/plain' } });
    const sent = ev.request.method === 'GET' || ev.request.method === 'HEAD' ? null : new Uint8Array(await ev.request.arrayBuffer());
    // The answer as the page sends it: its head, then its body piece by piece (src/preview.js) -- a
    // response begun at the head, its body a stream; the tab gone, the page is told to stop.
    const ch = new MessageChannel(), none = ev.request.method === 'HEAD';
    let ctl = null, done = false;
    const finish = () => { done = true; ch.port1.close(); };
    const body = new ReadableStream({ start: (c) => { ctl = c; }, cancel: () => { if (!done) { ch.port1.postMessage({ cancel: true }); finish(); } } });
    const head = new Promise((res) => {
      ch.port1.onmessage = ({ data: m }) => {
        if (m.head) res(m.head);
        else if (m.data) { if (!none) ctl.enqueue(m.data); }
        else if (m.end) { ctl.close(); finish(); }
        else if (m.error) { ctl.error(new Error(m.error)); finish(); }
      };
    });
    page.postMessage({ type: 'mirage-preview', port, method: ev.request.method, path,
      headers: [...ev.request.headers].concat([['host', `localhost:${port}`]]), body: sent }, [ch.port2]);
    const r = await head;
    const h = new Headers(r.headers);
    h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
    // A page of the preview: its WebSocket MIRAGE's, from its first script on.
    const html = /^text\/html/i.test(h.get('content-type') || '') && !h.has('content-encoding') && (ev.request.mode === 'navigate' || ev.request.destination === 'iframe');
    if (html) h.delete('content-length');
    return new Response(r.status === 204 || r.status === 304 || none ? null : html ? body.pipeThrough(injector()) : body, { status: r.status, statusText: r.statusText, headers: h });
  })();
}

/*
 * The script put first in a preview's HTML: after <head ...> (else <html ...>, else the doctype -- before
 * it, a page falls into quirks mode), found in what came before it is passed on.
 */
const latin1 = new TextDecoder('latin1');
function injector() {
  const tag = new TextEncoder().encode(`<script>(${shim})()</script>`);
  let held = new Uint8Array(0), done = false;
  const where = (final) => {
    const s = latin1.decode(held.subarray(0, 16384));
    const m = /<head\b[^>]*>/i.exec(s); if (m) return m.index + m[0].length;
    if (!final && held.length < 16384) return -1;
    const n = /<html\b[^>]*>/i.exec(s) || /<!doctype[^>]*>/i.exec(s);
    return n ? n.index + n[0].length : 0;
  };
  const out = (c, at) => { done = true; c.enqueue(held.slice(0, at)); c.enqueue(tag); c.enqueue(held.slice(at)); held = null; };
  return new TransformStream({
    transform(chunk, c) {
      if (done) { c.enqueue(chunk); return; }
      const x = new Uint8Array(held.length + chunk.length); x.set(held); x.set(chunk, held.length); held = x;
      const at = where(false); if (at >= 0) out(c, at);
    },
    flush(c) { if (!done) out(c, where(true)); },
  });
}

/*
 * MIRAGE's WebSocket, in the preview's tab: a URL of the machine -- this preview's site (its own port, or
 * another's /__mirage/<port>/), or localhost:<port> -- goes through a MessagePort to the page running the
 * machine (the worker hands the port on); any other is the browser's own. The API is the browser's: its
 * states, events and on-handlers, protocols, binaryType, send queued in order (a Blob read first).
 */
function shim() {
  const Native = self.WebSocket, here = /\/__mirage\/(\d+)(\/.*)?$/.exec(location.pathname);
  if (!here || !Native || !navigator.serviceWorker || !navigator.serviceWorker.controller) return;
  const target = (u) => {
    if (u.host === location.host) { const m = /\/__mirage\/(\d+)(\/.*)?$/.exec(u.pathname); return m ? { port: +m[1], path: (m[2] || '/') + u.search } : { port: +here[1], path: u.pathname + u.search }; }
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return { port: +(u.port || 80), path: u.pathname + u.search };
    return null;
  };
  class WebSocket extends EventTarget {
    constructor(url, protocols = []) {
      const u = new URL(url, location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      if (u.protocol !== 'ws:' && u.protocol !== 'wss:') throw new DOMException(`The URL's scheme must be either 'ws' or 'wss'.`, 'SyntaxError');
      const t = target(u);
      if (!t) return new Native(url, protocols);
      super();
      protocols = typeof protocols === 'string' ? [protocols] : [...protocols];
      Object.assign(this, { url: u.href, readyState: 0, protocol: '', extensions: '', bufferedAmount: 0, binaryType: 'blob', onopen: null, onmessage: null, onerror: null, onclose: null });
      const ch = new MessageChannel();
      this._port = ch.port1; this._queue = Promise.resolve();
      ch.port1.onmessage = ({ data: m }) => {
        if (m.open !== undefined) { if (this.readyState !== 0) return; this.readyState = 1; this.protocol = m.open; this._fire(new Event('open')); }
        else if (m.message !== undefined) {
          if (this.readyState !== 1) return;
          const d = typeof m.message === 'string' ? m.message : this.binaryType === 'arraybuffer' ? m.message.buffer : new Blob([m.message]);
          this._fire(new MessageEvent('message', { data: d, origin: u.origin }));
        } else if (m.close) {
          if (this.readyState === 3) return;
          this.readyState = 3; ch.port1.close();
          if (!m.close.clean) this._fire(new Event('error'));
          this._fire(new CloseEvent('close', { code: m.close.code, reason: m.close.reason, wasClean: m.close.clean }));
        }
      };
      const headers = [['Origin', location.origin], ['User-Agent', navigator.userAgent]];
      if (document.cookie) headers.push(['Cookie', document.cookie]);
      navigator.serviceWorker.controller.postMessage({ type: 'mirage-ws', port: t.port, path: t.path, protocols, headers }, [ch.port2]);
    }
    _fire(e) { const h = this['on' + e.type]; if (typeof h === 'function') h.call(this, e); this.dispatchEvent(e); }
    send(data) {
      if (this.readyState === 0) throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", 'InvalidStateError');
      if (this.readyState !== 1) return;
      this._queue = this._queue.then(async () => {
        const d = typeof data === 'string' ? data : data instanceof Blob ? new Uint8Array(await data.arrayBuffer())
          : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) : new Uint8Array(data.slice(0));
        if (this.readyState === 1) this._port.postMessage({ send: d }, typeof d === 'string' ? [] : [d.buffer]);
      });
    }
    close(code = 1000, reason = '') {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      this._queue = this._queue.then(() => this._port.postMessage({ close: [code, reason] }));
    }
  }
  for (const [i, k] of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].entries()) { WebSocket[k] = i; WebSocket.prototype[k] = i; }
  self.WebSocket = WebSocket;
}
