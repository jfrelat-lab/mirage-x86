// browser.js — an Android WebView's page in the page's own browser: an <iframe> over the canvas, where the view is.
// It runs sandboxed (allow-scripts, its alerts, no same origin): the page's HTML, from the application, reaches neither this site's
// storage nor the network (its Content-Security-Policy). Its localStorage is the application's, kept in its data dir
// (src/android/web.js); evaluateJavascript and the application's JavaScript interfaces go by postMessage, and so do the
// files the page asks for and its other pages (a WebView's shouldInterceptRequest, its assets), its relative addresses
// read against its own (a <base>).

/** The script put before a page's own: storage, interfaces, answers to the application. `kept`: its localStorage;
 *  `base`: the page's own address, what its relative addresses are read against. */
const prelude = (kept, names, base) => `${/^(https?|file):/i.test(base) ? `<base href="${base.replace(/[&"<]/g, (c) => `&#${c.charCodeAt(0)};`)}">` : ''}<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src data: blob:; worker-src blob: data:"><script>(() => {
  const up = (m) => parent.postMessage(m, '*'), all = new Map(Object.entries(${JSON.stringify(kept).replace(/</g, '\\u003c')}));
  const storage = (own) => { const map = own ? all : new Map(), told = () => own && up({ t: 'store', data: Object.fromEntries(map) });
    const s = { getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null), setItem: (k, v) => { map.set(String(k), String(v)); told(); }, removeItem: (k) => { map.delete(String(k)); told(); }, clear: () => { map.clear(); told(); }, key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
    return new Proxy(s, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && map.has(k) ? map.get(k) : undefined), set: (o, k, v) => { if (k in o) return false; s.setItem(k, v); return true; }, deleteProperty: (o, k) => { s.removeItem(k); return true; }, has: (o, k) => k in o || map.has(k), ownKeys: () => [...map.keys()], getOwnPropertyDescriptor: (o, k) => (map.has(k) ? { value: map.get(k), enumerable: true, configurable: true, writable: true } : undefined) }); };
  for (const [n, own] of [['localStorage', true], ['sessionStorage', false]]) { const s = storage(own); try { Object.defineProperty(window, n, { get: () => s, configurable: true }); } catch {} }
  for (const [n, methods] of Object.entries(${JSON.stringify(names)})) window[n] = Object.fromEntries(methods.map((m) => [m, (...a) => { up({ t: 'call', name: n, m, args: a.map((v) => (v === undefined ? null : v)) }); }]));
  addEventListener('message', (e) => { if (e.source !== parent || !e.data || e.data.t !== 'eval') return; let v; try { v = (0, eval)(e.data.src); } catch (x) { v = null; } let j; try { j = JSON.stringify(v); } catch { j = undefined; } up({ t: 'val', id: e.data.id, v: j === undefined ? 'null' : j }); });
  // The application's files, as a WebView asks its application for each (shouldInterceptRequest, then its assets): an address
  // of the page's asked of the application by postMessage, its bytes a blob here. Each asked once; null where it has none.
  const files = new Map(), waits = new Map(); let asks = 0;
  const own = (u) => { try { const x = new URL(String(u), document.baseURI); return /^(data|blob|javascript|about):$/.test(x.protocol) ? null : x.href; } catch { return null; } };
  const fileOf = (u) => { if (!files.has(u)) files.set(u, new Promise((go) => { const id = ++asks; waits.set(id, go); up({ t: 'get', id, url: u }); })); return files.get(u); };
  addEventListener('message', (e) => { if (e.source !== parent || !e.data || e.data.t !== 'file') return; const go = waits.get(e.data.id); waits.delete(e.data.id); if (go) go(e.data.data ? URL.createObjectURL(new Blob([e.data.data], { type: e.data.type || '' })) : null); });
  // What asks for an address: an element's src or href as set, or as the page's HTML wrote it (seen as it is added).
  const SET = [[HTMLImageElement, 'src'], [HTMLMediaElement, 'src'], [HTMLSourceElement, 'src'], [HTMLScriptElement, 'src'], [HTMLLinkElement, 'href'], [HTMLInputElement, 'src'], [HTMLEmbedElement, 'src'], [HTMLTrackElement, 'src']], setters = new Map();
  const through = (el, set, v) => { const a = own(v); if (!a) { el.__asked = null; set.call(el, v); return; } el.__asked = a; fileOf(a).then((b) => { if (el.__asked === a) set.call(el, b || a); }); };
  for (const [K, n] of SET) { const d = Object.getOwnPropertyDescriptor(K.prototype, n); if (!d || !d.set) continue; setters.set(K, d.set); Object.defineProperty(K.prototype, n, { ...d, set(v) { through(this, d.set, v); } }); }
  const setterOf = (el, n) => { for (const [K, m] of SET) if (m === n && el instanceof K) return setters.get(K); return null; };
  const setAttr = Element.prototype.setAttribute; Element.prototype.setAttribute = function (n, v) { const s = typeof n === 'string' && setterOf(this, n.toLowerCase()); if (s) return through(this, s, v); return setAttr.call(this, n, v); };
  const seen = (el) => { if (!(el instanceof HTMLLinkElement) || el.relList.contains('stylesheet')) for (const n of ['src', 'href']) { const s = el.hasAttribute && el.hasAttribute(n) && setterOf(el, n); if (s && !el.__asked) { const v = el.getAttribute(n); if (own(v)) through(el, s, v); } } if (el.querySelectorAll) for (const k of el.querySelectorAll('[src],link[href]')) seen(k); };
  new MutationObserver((l) => { for (const r of l) for (const el of r.addedNodes) if (el.nodeType === 1) seen(el); }).observe(document.documentElement, { childList: true, subtree: true });
  const Au = window.Audio; if (Au) { window.Audio = function (u) { const a = new Au(); if (u !== undefined) a.src = u; return a; }; window.Audio.prototype = Au.prototype; }
  const fetch0 = window.fetch; window.fetch = function (r, o) { const a = own(typeof r === 'string' || r instanceof URL ? r : r && r.url); if (!a) return fetch0.call(this, r, o); return fileOf(a).then((b) => (b ? fetch0(b, o && { method: 'GET', headers: o.headers }) : Promise.reject(new TypeError('Failed to fetch')))); };
  const X = XMLHttpRequest.prototype, open0 = X.open, send0 = X.send, head0 = X.setRequestHeader;
  X.open = function (m, u, as = true, ...r) { const a = as === false ? null : own(u); this.__x = a ? { m, a, r, heads: [] } : null; return a ? undefined : open0.call(this, m, u, as, ...r); };
  X.setRequestHeader = function (k, v) { if (this.__x && !this.__x.opened) { this.__x.heads.push([k, v]); return; } return head0.call(this, k, v); };
  X.send = function (body) { const x = this.__x; if (!x) return send0.call(this, body); fileOf(x.a).then((b) => { open0.call(this, 'GET', b || 'data:,', true, ...x.r); x.opened = true; for (const [k, v] of x.heads) head0.call(this, k, v); send0.call(this, b ? body : null); }); };
  // A font a script makes of an address: its bytes asked as it is loaded, the one made of them added in its place.
  const Face = window.FontFace, add0 = document.fonts.add;
  window.FontFace = function (name, src, d) { const m = typeof src === 'string' && /url\\(\\s*["']?([^"')]+?)["']?\\s*\\)/.exec(src), a = m && own(m[1]), f = new Face(name, a ? 'local("-")' : src, d || {}); if (!a) return f;
    let got = null; f.load = () => (got ||= fileOf(a).then((b) => { if (!b) throw new DOMException('A network error occurred.', 'NetworkError'); return new Face(name, 'url(' + b + ')', d || {}).load(); }).then((r) => { f.__real = r; return f; })); return f; };
  window.FontFace.prototype = Face.prototype;
  document.fonts.add = function (f) { if (f.load === Face.prototype.load) return add0.call(this, f); f.load().then(() => add0.call(this, f.__real), () => {}); if (f.__real) add0.call(this, f.__real); return this; };
  // Where the page is, as its scripts read and set it (\`located\` has them say __location): its address in the application, not
  // this blob's. Another page is the WebView's to load, from a link as from a script; a part of this one, here.
  let page = new URL(${JSON.stringify(base || 'about:blank').replace(/</g, '\\u003c')});
  const here = () => { const u = new URL(page); u.hash = location.hash; return u; }, go = (u, again = false) => up({ t: 'go', url: String(u), again });
  const to = (v) => { const u = new URL(String(v), document.baseURI), was = here(); if (u.protocol === 'javascript:') { location.href = u.href; return; } if (u.href.includes('#') && u.href.split('#')[0] === was.href.split('#')[0]) location.hash = u.hash; else go(u.href); };
  const loc = { assign: to, replace: to, reload: () => go(here().href, true), toString: () => here().href, get ancestorOrigins() { return location.ancestorOrigins; } };
  for (const k of ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']) Object.defineProperty(loc, k, { enumerable: true, get: () => here()[k], set: k === 'origin' ? undefined : (v) => { if (k === 'href') to(v); else if (k === 'hash') location.hash = v; else { const u = here(); u[k] = v; to(u.href); } } });
  for (const o of [window, document]) Object.defineProperty(o, '__location', { get: () => loc, set: to });
  for (const n of ['pushState', 'replaceState']) { const was = history[n]; history[n] = function (d, t, u) { was.call(this, d, t); if (u !== undefined && u !== null) page = new URL(String(u), document.baseURI); }; }
  addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href]'); if (!a || e.defaultPrevented || a.hasAttribute('download') || /^(blob|data|javascript|about):/.test(a.href)) return; e.preventDefault(); to(a.href); });
  addEventListener('error', (e) => { if (e.message) up({ t: 'err', text: e.message + ' (' + e.lineno + ':' + e.colno + ')' }); }); addEventListener('unhandledrejection', (e) => up({ t: 'err', text: String(e.reason && e.reason.stack || e.reason).slice(0, 300) }));
  const title = () => up({ t: 'title', title: document.title });
  addEventListener('DOMContentLoaded', title); addEventListener('load', () => { title(); up({ t: 'loaded' }); });
})();</script>`;

/** A script (or a page's HTML) whose `location` is __location: a sandboxed page can't give its own another address, nor be
 *  told of a change of it. Left alone: another object's .location, the bare word in a script that has its own, a shader's `layout(location = 0)`. */
export const located = (src) => { const own = /\b(?:var|let|const|function)\s+location\b/.test(src); const s = src.replace(/\b(window|document|self|globalThis|top|parent)\.location\b/g, '$1.__location');
  return own ? s : s.replace(/(^|[^\w$.'"`-])location(?=\s*\.\s*(?:href|assign|replace|reload|hash|search|pathname|host|hostname|origin|protocol|port|toString)\b|\s*=(?!\s*[=>\d]))/g, '$1__location'); };

/** The page's HTML with the prelude first in its head. */
const framed = (html, kept, names, base) => { const p = prelude(kept, names, base), m = /<head\b[^>]*>/i.exec(html); if (m) return html.slice(0, m.index + m[0].length) + p + html.slice(m.index + m[0].length); const d = /<!doctype[^>]*>/i.exec(html); return d ? html.slice(0, d.index + d[0].length) + p + html.slice(d.index + d[0].length) : p + html; };

/**
 * The page's browser for a machine drawn on `canvas` (its pixels the application's screen, letterboxed): `open(o)`
 * gives a frame: `load(html, url, kept, names)`, `file(id, { data, type } | null)`, `eval(src)` (a promise of its JSON), `close()`. `o.where()`: the view's
 * [x, y, w, h] in screen pixels, or null when it is not shown; `o.scale`: CSS pixels of the page per screen pixel
 * (Android's density); `o.heard(m)`: what the page tells ({ t: 'store' | 'call' | 'title' | 'loaded' | 'get' | 'go' | 'err' }).
 */
export function pageBrowser(canvas) {
  const room = canvas.parentElement; if (room && getComputedStyle(room).position === 'static') room.style.position = 'relative';
  return {
    open({ where, scale = 1, heard = () => {} }) {
      const f = document.createElement('iframe'), asked = new Map(); let n = 0, live = true, was = '', blob = null, placed; const ready = new Promise((go) => { placed = go; setTimeout(go, 1000); });
      f.setAttribute('sandbox', 'allow-scripts allow-modals'); f.setAttribute('allow', 'autoplay; fullscreen'); f.setAttribute('title', 'WebView');
      Object.assign(f.style, { position: 'absolute', border: '0', margin: '0', padding: '0', transformOrigin: '0 0', display: 'block', visibility: 'hidden', background: 'transparent', zIndex: '1' });
      room.appendChild(f);
      const hear = (e) => { if (e.source !== f.contentWindow || !e.data || typeof e.data !== 'object') return; const m = e.data; if (m.t === 'val') { const r = asked.get(m.id); asked.delete(m.id); if (r) r(String(m.v)); } else heard(m); };
      addEventListener('message', hear);
      // Where the view is now, as the canvas is shown: its box scaled as the canvas is (object-fit: contain).
      const follow = () => { if (!live) return; requestAnimationFrame(follow); const r = where(); if (!r || !canvas.width) { if (was !== 'none') { f.style.visibility = 'hidden'; was = 'none'; } return; }
        const c = canvas.getBoundingClientRect(), o = room.getBoundingClientRect(), k = Math.min(c.width / canvas.width, c.height / canvas.height) || 1, x0 = c.left - o.left + (c.width - canvas.width * k) / 2, y0 = c.top - o.top + (c.height - canvas.height * k) / 2;
        const key = [r, k, x0, y0].join(); if (key === was) return; was = key;
        Object.assign(f.style, { visibility: 'visible', left: `${x0 + r[0] * k}px`, top: `${y0 + r[1] * k}px`, width: `${r[2] / scale}px`, height: `${r[3] / scale}px`, transform: `scale(${k * scale})` }); placed(); };
      requestAnimationFrame(follow);
      return {
        // A blob of the page's HTML, loaded once the view has its place (at most a second later): a page measures itself as it
        // starts (Accelerrace puts its car so), and a frame not laid out is 0 by 0.
        load(html, url = '', kept = {}, names = {}) { if (blob) URL.revokeObjectURL(blob); const b = blob = URL.createObjectURL(new Blob([framed(html, kept, names, url)], { type: 'text/html' })), h = /#(.*)$/.exec(url); ready.then(() => { if (live && blob === b) f.src = b + (h ? `#${h[1]}` : ''); }); },
        /** A file the page asked for (its `get`): its bytes and type, or null where the application has none. */
        file(id, got) { const w = f.contentWindow; if (!w) return; if (!got) { w.postMessage({ t: 'file', id, data: null }, '*'); return; } const b = got.data.slice().buffer; w.postMessage({ t: 'file', id, data: b, type: got.type }, '*', [b]); },
        eval(src) { const id = ++n; return new Promise((go) => { asked.set(id, go); ready.then(() => { if (f.contentWindow) f.contentWindow.postMessage({ t: 'eval', id, src: located(src) }, '*'); }); }); },
        close() { live = false; if (blob) URL.revokeObjectURL(blob); removeEventListener('message', hear); f.remove(); for (const go of asked.values()) go('null'); asked.clear(); },
      };
    },
  };
}
