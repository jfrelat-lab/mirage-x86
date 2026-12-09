// functions/oasis-fetch.js — the OASIS relay on Cloudflare Pages: GET /oasis-fetch?url=<url>, and POST for
// npm's audit (src/oasis-hosts.js relayPost: those URLs alone, never cached).
//
// A page builds an OASIS Linux image itself (src/oasis-layers.js) from archives on Debian's and
// idgames' servers, which send no CORS headers; this Function fetches them for it, from the hosts
// src/oasis-hosts.js names and no other, and hands the bytes on unchanged with the header that lets
// the page read them. Nothing is stored here: Cloudflare's cache keeps a copy a while, the browser
// its own (Cache Storage). The same rule answers on a computer: tools/oasis.mjs serve.
import { relayTarget, relayPost, MAX_POST } from '../src/oasis-hosts.js';
import { relayDocker } from '../src/oasis-docker.js';

export async function onRequestGet({ request }) {
  const params = new URL(request.url).searchParams;
  // Docker Hub's official images, library/<name> (amd64) and i386/<name>, none over 64 MiB of layers
  // (src/oasis-docker.js relayDocker, shared with tools/oasis.mjs serve): an anonymous token, a manifest or a blob, nothing else.
  if (params.has('docker')) {
    // What a digest names never changes: kept at the edge, so Docker Hub and its mirror see it once.
    const fixed = params.has('blob') || /^sha256:/.test(params.get('manifest') || ''), key = new Request(request.url), cache = caches.default;
    if (fixed) { const hit = await cache.match(key); if (hit) return hit; }
    const r = await relayDocker(params);
    const out = new Response(r.body, { status: r.status, headers: { 'Content-Type': r.type || 'text/plain', 'Access-Control-Allow-Origin': '*',
      ...(r.status === 200 && fixed ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}), 'Cross-Origin-Resource-Policy': 'cross-origin' } });
    if (r.status === 200 && fixed) await cache.put(key, out.clone());
    return out;
  }
  const target = relayTarget(new URL(request.url).searchParams.get('url') || '');
  if (!target) return new Response('oasis-fetch: not a host OASIS images use', { status: 403 });
  const r = await fetch(target, { cf: { cacheEverything: true, cacheTtl: 7 * 86400 } });
  if (!r.ok || !relayTarget(r.url)) return new Response(`oasis-fetch: ${target}: HTTP ${r.status}`, { status: 502 });
  const h = new Headers({ 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=604800', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  const len = r.headers.get('Content-Length'); if (len) h.set('Content-Length', len);
  return new Response(r.body, { status: 200, headers: h });
}

// npm's audit from a page's node (src/linux.js lx.fetch): the page's own origin, so no CORS on the way in.
export async function onRequestPost({ request }) {
  const len = +(request.headers.get('Content-Length') || 0);
  if (len > MAX_POST) return new Response('oasis-fetch: too large', { status: 413 });
  const body = new Uint8Array(await request.arrayBuffer());
  const r = await relayPost(new URL(request.url).searchParams.get('url') || '', body, request.headers);
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.type || 'text/plain', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' } });
}
