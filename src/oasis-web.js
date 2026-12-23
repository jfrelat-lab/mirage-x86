// oasis-web.js — what src/oasis-layers.js needs from a page: archives fetched through a CORS relay,
// and a cache that keeps them, and the results of run layers, between visits.
//
// Debian's archive and idgames' mirrors send no Access-Control-Allow-Origin, so a page cannot read
// them itself. The relay is `oasis-fetch?url=<url>` beside the page: tools/oasis.mjs serve answers it
// on a computer, functions/oasis-fetch.js on Cloudflare Pages — the same allowlist of hosts in both
// (OASIS_HOSTS), the bytes relayed as their authors publish them, nothing stored but in the browser.
// The repository's own files (oasis/files/...) are fetched as they are.
//
// The cache is the browser's Cache Storage: an archive is fetched once; a run layer (DOOM's build,
// minutes of gcc) is built once and kept as a tar under the hash of every layer up to it.

const CACHE = 'oasis-layers-v1';
const keyUrl = (key) => new URL(`__oasis-cache/${encodeURIComponent(key)}`, location.href).href;

async function openCache() {
  try { return await caches.open(CACHE); } catch { return null; }      // no Cache Storage (an insecure origin)
}

/** The home directories kept in this browser (src/oasis-home.js): [{ name, bytes }], an image's name each. */
export async function keptHomes() {
  const c = await openCache(); if (!c) return [];
  const pre = keyUrl('home:'), out = [];
  for (const r of await c.keys()) {
    if (!r.url.startsWith(pre)) continue;
    const res = await c.match(r), bytes = res ? (await res.arrayBuffer()).byteLength : 0;
    out.push({ name: decodeURIComponent(r.url.slice(pre.length)), bytes });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
/** Forget an image's kept home directory. */
export async function forgetHome(name) { const c = await openCache(); if (c) await c.delete(keyUrl('home:' + name)); }

/**
 * xz unpacked in Workers (src/xz-worker.js): unxz(bytes) -> Promise<Uint8Array>, on the least busy of a few, made as
 * they are needed and ended once idle; null where there are no Workers. A Worker that does not start leaves its work
 * to this thread.
 */
export function xzPool({ size = Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency || 2) - 1)), idle = 3000,
  make = typeof Worker === 'undefined' ? null : () => new Worker(new URL('./xz-worker.js', import.meta.url), { type: 'module' }) } = {}) {
  if (!make) return null;
  const pool = []; let id = 0, timer = null;
  const here = async (bytes) => (await import('./xz.js')).xzDecompress(bytes);
  const add = () => {
    const w = { worker: make(), jobs: new Map() };
    w.worker.onmessage = ({ data }) => { const j = w.jobs.get(data.id); w.jobs.delete(data.id); if (data.error) j.reject(new Error(data.error)); else j.resolve(data.bytes); rest(); };
    w.worker.onerror = () => { pool.splice(pool.indexOf(w), 1); w.worker.terminate(); size = 0; for (const j of w.jobs.values()) here(j.bytes).then(j.resolve, j.reject); w.jobs.clear(); };
    pool.push(w); return w;
  };
  const rest = () => { clearTimeout(timer); if (pool.every((w) => !w.jobs.size)) timer = setTimeout(() => { for (const w of pool.splice(0)) w.worker.terminate(); }, idle); };
  return (bytes) => {
    clearTimeout(timer);
    let w = pool.reduce((a, b) => (!a || b.jobs.size < a.jobs.size ? b : a), null);
    if ((!w || w.jobs.size) && pool.length < size) try { w = add(); } catch { size = 0; }
    if (!w) return here(bytes);
    return new Promise((resolve, reject) => { const n = ++id; w.jobs.set(n, { resolve, reject, bytes }); const b = bytes.slice(); w.worker.postMessage({ id: n, bytes: b }, [b.buffer]); });
  };
}

export function webIO({ relay = 'oasis-fetch', onProgress = () => {} } = {}) {
  const cachePromise = openCache();
  const get = async (key) => {
    const c = await cachePromise; if (!c) return null;
    const r = await c.match(keyUrl(key));
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  };
  const put = async (key, bytes) => {
    const c = await cachePromise; if (!c) return;
    try { await c.put(keyUrl(key), new Response(bytes)); } catch { /* full: the next visit fetches again */ }
  };
  const del = async (key) => { const c = await cachePromise; if (c) await c.delete(keyUrl(key)); };
  const fetchBytes = async (src) => {
    const remote = /^https?:\/\//.test(src);
    const hit = remote ? await get('url:' + src) : null;
    if (hit) return hit;
    const url = remote ? `${relay}?url=${encodeURIComponent(src)}` : src;
    if (remote) onProgress(`fetching ${src.split('/').pop()}`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`oasis: ${src}: HTTP ${r.status}${remote && r.status === 404 ? ' (this server has no oasis-fetch relay: serve with python3 tools/serve.py or node tools/oasis.mjs serve)' : ''}`);
    const b = new Uint8Array(await r.arrayBuffer());
    if (remote) await put('url:' + src, b);
    return b;
  };
  // Docker Hub's i386 images through the same relay (?docker=...): src/oasis-docker.js.
  const docker = { manifest: async (...a) => (await import('./oasis-docker.js')).relayClient(relay).manifest(...a),
    blob: async (...a) => (await import('./oasis-docker.js')).relayClient(relay).blob(...a) };
  return { fetchBytes, cache: { get, put, del }, onProgress, docker, unxz: xzPool() };
}
