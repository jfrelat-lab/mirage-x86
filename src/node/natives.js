// natives.js — packages whose native binary cannot run on MIRAGE, installed as their WebAssembly build.
// A part of the HLE node (src/node/kernel.js), after http.js (it wraps N.fetch).
//
// esbuild's i386 binary needs SSE2, Rollup, SWC and others publish no binary for linux-ia32 at all: on
// MIRAGE they fail at install (esbuild's postinstall runs its binary) or at the first require. Each has a
// build in WebAssembly with the same JavaScript API, published at the same versions -- so, as WebContainers
// does, a package manager running on this node gets it in their place: when the registry is asked for one
// of these packages' document (npm, pnpm and yarn all ask for it before installing), the answer is the
// original's, each version present in both replaced by the WebAssembly build's manifest (its tarball, its
// integrity, its dependencies, no install script, no platform packages), under the original's name. The
// project's package.json is not touched; `require('esbuild')` finds esbuild-wasm's code in
// node_modules/esbuild, at the version asked for. A version the WebAssembly build lacks stays the original.
// MIRAGE_WASM_SWAP=0 in the environment turns it off (the registry's answers as they are).
export function natives(N) {
  /** The original package -> its WebAssembly build (the same API, the same version numbers). */
  const SWAPS = {
    esbuild: 'esbuild-wasm',                  // the same Node API, sync calls included (a worker thread)
    rollup: '@rollup/wasm-node',              // Rollup itself, its native parser compiled to WebAssembly
    '@swc/core': '@swc/wasm',                 // transform, parse, print, minify and their Sync forms
  };
  N.wasmSwaps = SWAPS;
  /** A registry document's URL -> the package it describes, if it is one we swap. */
  const swapped = (url) => {
    const m = /^https:\/\/registry\.npmjs\.org\/((?:@[^/]+(?:\/|%2f))?[^/@?#]+)\/?(?:\?.*)?$/i.exec(url);
    if (!m) return null;
    const name = decodeURIComponent(m[1]);
    return Object.prototype.hasOwnProperty.call(SWAPS, name) ? name : null;
  };
  /** The original's document with the WebAssembly build's manifests in it, version by version. */
  const merge = (orig, wasm) => {
    if (!orig || typeof orig !== 'object' || !orig.versions || !wasm || !wasm.versions) return orig;
    const versions = {};
    for (const [v, m] of Object.entries(orig.versions)) {
      const w = wasm.versions[v];
      versions[v] = w ? { ...w, name: orig.name, _mirageWasm: `${wasm.name}@${v}` } : m;
    }
    return { ...orig, versions };
  };
  N.mergeWasmPackument = merge;

  const fetch0 = N.fetch;
  if (!fetch0) return;
  /** A response's body, whole: cb(err, { res, bytes }). */
  const whole = (url, init, cb) => fetch0(url, init, (err, res) => {
    if (err) { cb(err); return; }
    const parts = [];
    res.body((c) => { if (c) parts.push(c); else cb(null, { res, bytes: N.Buffer.concat(parts) }); }, (e) => cb(e));
  });
  const answer = (res, bytes) => ({ ...res, headers: res.headers.filter(([k]) => k.toLowerCase() !== 'content-length').concat([['content-length', String(bytes.length)]]),
    body: (f) => { N.nextTick(() => { if (bytes.length) f(bytes); f(null); }); } });
  // Yarn's registry (registry.yarnpkg.com, yarn 1's and 4's default) is npm's under another name: asked
  // of npm's, which is the one host a machine reaches.
  N.fetch = (url, init, cb) => {
    url = url.replace(/^https:\/\/registry\.yarnpkg\.com\//i, 'https://registry.npmjs.org/');
    const name = (init.method || 'GET').toUpperCase() === 'GET' && N.process.env.MIRAGE_WASM_SWAP !== '0' ? swapped(url) : null;
    if (!name) { fetch0(url, init, cb); return; }
    const wasmUrl = 'https://registry.npmjs.org/' + SWAPS[name].replace('/', '%2f');
    let left = 2, a = null, b = null;
    const done = () => {
      if (--left) return;
      if (a.err) { cb(a.err); return; }
      let out = a.v.bytes;
      if (a.v.res.status === 200 && !b.err && b.v.res.status === 200) {
        try { out = N.Buffer.from(JSON.stringify(merge(JSON.parse(a.v.bytes.toString('utf8')), JSON.parse(b.v.bytes.toString('utf8'))))); } catch { /* not JSON: as it came */ }
      }
      cb(null, answer(a.v.res, out));
    };
    whole(url, init, (err, v) => { a = { err, v }; done(); });
    whole(wasmUrl, init, (err, v) => { b = { err, v }; done(); });
  };
}
