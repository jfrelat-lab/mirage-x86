// mirage-sw.js — the service worker of a server's preview (src/preview.js): a request for
// /__mirage/<port>/<path> goes to the page running the machine, which asks the server inside it; the
// answer comes back as the response. Its headers isolate it as the page is (COOP and COEP), so the
// preview can sit in the page's iframe.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (ev) => {
  const u = new URL(ev.request.url), base = new URL('./', self.registration.scope).pathname;
  const m = u.origin === location.origin && new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}__mirage/(\\d+)(/.*)?$`).exec(u.pathname);
  if (!m) return;
  ev.respondWith((async () => {
    // The page that runs the machine: a window of this origin not itself a preview.
    const wins = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => !new URL(c.url).pathname.includes('/__mirage/'));
    const page = wins.find((c) => c.focused) || wins[0];
    if (!page) return new Response('the page running the machine is closed\n', { status: 502, headers: { 'content-type': 'text/plain' } });
    const body = ev.request.method === 'GET' || ev.request.method === 'HEAD' ? null : new Uint8Array(await ev.request.arrayBuffer());
    const ch = new MessageChannel();
    const answer = new Promise((res) => { ch.port1.onmessage = (e) => res(e.data); });
    page.postMessage({ type: 'mirage-preview', port: +m[1], method: ev.request.method, path: (m[2] || '/') + u.search,
      headers: [...ev.request.headers].concat([['host', `localhost:${m[1]}`]]), body }, [ch.port2]);
    const r = await answer;
    const h = new Headers(r.headers);
    h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(r.status === 204 || r.status === 304 || ev.request.method === 'HEAD' ? null : r.body, { status: r.status, statusText: r.statusText, headers: h });
  })());
});
