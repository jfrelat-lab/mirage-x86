// mirage-sw.js — the service worker of a server's preview (src/preview.js): a request for
// /__mirage/<port>/<path> goes to the page running the machine, which asks the server inside it; the
// answer comes back as the response, streamed as the server writes it. Its headers isolate it as the page
// is (COOP and COEP), so the preview can sit in the page's iframe.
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
});
self.addEventListener('fetch', route);
function route(ev) {
  const u = new URL(ev.request.url);
  if (u.origin !== location.origin) return;
  let m = PREVIEW.exec(u.pathname), port, path;
  if (m) { port = +m[1]; path = (m[2] || '/') + u.search; }
  else {
    // A path absolute to the site's root, asked from a preview (a link to /users, a script's fetch('/api')):
    // the server's, not the site's. A page's request is redirected into the preview's prefix, so the tab's
    // address stays there; anything else is answered as it is.
    const from = ev.request.referrer && new URL(ev.request.referrer, location.href);
    const p = from && from.origin === location.origin && PREVIEW.exec(from.pathname);
    if (!p) return;
    const into = from.pathname.slice(0, from.pathname.indexOf('/__mirage/')) + `/__mirage/${p[1]}`;
    if (ev.request.mode === 'navigate') { ev.respondWith(Response.redirect(into + u.pathname + u.search, 302)); return; }
    port = +p[1]; path = u.pathname + u.search;
  }
  ev.respondWith((async () => {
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
    return new Response(r.status === 204 || r.status === 304 || none ? null : body, { status: r.status, statusText: r.statusText, headers: h });
  })());
}
