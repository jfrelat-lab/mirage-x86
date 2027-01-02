// browser.js — an Android WebView's page in the page's own browser: an <iframe> over the canvas, where the view is.
// It runs sandboxed (allow-scripts, no same origin): the page's HTML, from the application, reaches neither this site's
// storage nor the network (its Content-Security-Policy). Its localStorage is the application's, kept in its data dir
// (src/android/web.js); evaluateJavascript and the application's JavaScript interfaces go by postMessage.

/** The script put before a page's own: storage, interfaces, answers to the application. `kept`: its localStorage. */
const prelude = (kept, names) => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src data: blob:; worker-src blob: data:"><script>(() => {
  const up = (m) => parent.postMessage(m, '*'), all = new Map(Object.entries(${JSON.stringify(kept).replace(/</g, '\\u003c')}));
  const storage = (own) => { const map = own ? all : new Map(), told = () => own && up({ t: 'store', data: Object.fromEntries(map) });
    const s = { getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null), setItem: (k, v) => { map.set(String(k), String(v)); told(); }, removeItem: (k) => { map.delete(String(k)); told(); }, clear: () => { map.clear(); told(); }, key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
    return new Proxy(s, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && map.has(k) ? map.get(k) : undefined), set: (o, k, v) => { if (k in o) return false; s.setItem(k, v); return true; }, deleteProperty: (o, k) => { s.removeItem(k); return true; }, has: (o, k) => k in o || map.has(k), ownKeys: () => [...map.keys()], getOwnPropertyDescriptor: (o, k) => (map.has(k) ? { value: map.get(k), enumerable: true, configurable: true, writable: true } : undefined) }); };
  for (const [n, own] of [['localStorage', true], ['sessionStorage', false]]) { const s = storage(own); try { Object.defineProperty(window, n, { get: () => s, configurable: true }); } catch {} }
  for (const [n, methods] of Object.entries(${JSON.stringify(names)})) window[n] = Object.fromEntries(methods.map((m) => [m, (...a) => { up({ t: 'call', name: n, m, args: a.map((v) => (v === undefined ? null : v)) }); }]));
  addEventListener('message', (e) => { if (e.source !== parent || !e.data || e.data.t !== 'eval') return; let v; try { v = (0, eval)(e.data.src); } catch (x) { v = null; } let j; try { j = JSON.stringify(v); } catch { j = undefined; } up({ t: 'val', id: e.data.id, v: j === undefined ? 'null' : j }); });
  const title = () => up({ t: 'title', title: document.title });
  addEventListener('DOMContentLoaded', title); addEventListener('load', () => { title(); up({ t: 'loaded' }); });
})();</script>`;

/** The page's HTML with the prelude first in its head. */
const framed = (html, kept, names) => { const p = prelude(kept, names), m = /<head\b[^>]*>/i.exec(html); if (m) return html.slice(0, m.index + m[0].length) + p + html.slice(m.index + m[0].length); const d = /<!doctype[^>]*>/i.exec(html); return d ? html.slice(0, d.index + d[0].length) + p + html.slice(d.index + d[0].length) : p + html; };

/**
 * The page's browser for a machine drawn on `canvas` (its pixels the application's screen, letterboxed): `open(o)`
 * gives a frame: `load(html, url, kept, names)`, `eval(src)` (a promise of its JSON), `close()`. `o.where()`: the view's
 * [x, y, w, h] in screen pixels, or null when it is not shown; `o.scale`: CSS pixels of the page per screen pixel
 * (Android's density); `o.heard(m)`: what the page tells ({ t: 'store' | 'call' | 'title' | 'loaded' }).
 */
export function pageBrowser(canvas) {
  const room = canvas.parentElement; if (room && getComputedStyle(room).position === 'static') room.style.position = 'relative';
  return {
    open({ where, scale = 1, heard = () => {} }) {
      const f = document.createElement('iframe'), asked = new Map(); let n = 0, live = true, was = '', blob = null;
      f.setAttribute('sandbox', 'allow-scripts'); f.setAttribute('allow', 'autoplay; fullscreen'); f.setAttribute('title', 'WebView');
      Object.assign(f.style, { position: 'absolute', border: '0', margin: '0', padding: '0', transformOrigin: '0 0', display: 'none', background: 'transparent', zIndex: '1' });
      room.appendChild(f);
      const hear = (e) => { if (e.source !== f.contentWindow || !e.data || typeof e.data !== 'object') return; const m = e.data; if (m.t === 'val') { const r = asked.get(m.id); asked.delete(m.id); if (r) r(String(m.v)); } else heard(m); };
      addEventListener('message', hear);
      // Where the view is now, as the canvas is shown: its box scaled as the canvas is (object-fit: contain).
      const follow = () => { if (!live) return; requestAnimationFrame(follow); const r = where(); if (!r || !canvas.width) { if (was !== 'none') { f.style.display = 'none'; was = 'none'; } return; }
        const c = canvas.getBoundingClientRect(), o = room.getBoundingClientRect(), k = Math.min(c.width / canvas.width, c.height / canvas.height) || 1, x0 = c.left - o.left + (c.width - canvas.width * k) / 2, y0 = c.top - o.top + (c.height - canvas.height * k) / 2;
        const key = [r, k, x0, y0].join(); if (key === was) return; was = key;
        Object.assign(f.style, { display: 'block', left: `${x0 + r[0] * k}px`, top: `${y0 + r[1] * k}px`, width: `${r[2] / scale}px`, height: `${r[3] / scale}px`, transform: `scale(${k * scale})` }); };
      requestAnimationFrame(follow);
      return {
        // A blob of the page's HTML, its address's query kept as its fragment: a page can't have the application's file:// address,
        // but what it asks of its own (Breakout 71: location.href.includes("isInWebView=true")) it finds there.
        load(html, url = '', kept = {}, names = {}) { if (blob) URL.revokeObjectURL(blob); blob = URL.createObjectURL(new Blob([framed(html, kept, names)], { type: 'text/html' })); const q = /\?([^#]*)/.exec(url), h = /#(.*)$/.exec(url); f.src = blob + (q ? `#${q[1]}${h ? `#${h[1]}` : ''}` : h ? `#${h[1]}` : ''); },
        eval(src) { const id = ++n; return new Promise((go) => { asked.set(id, go); f.contentWindow && f.contentWindow.postMessage({ t: 'eval', id, src }, '*'); }); },
        close() { live = false; if (blob) URL.revokeObjectURL(blob); removeEventListener('message', hear); f.remove(); for (const go of asked.values()) go('null'); asked.clear(); },
      };
    },
  };
}
