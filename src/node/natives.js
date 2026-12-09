// natives.js — packages whose native binary cannot run on MIRAGE, installed as their WebAssembly build.
// A part of the HLE node (src/node/kernel.js), after http.js (it wraps N.fetch).
//
// Rollup, SWC, lightningcss, @parcel/watcher and others publish no binary for linux-ia32: on MIRAGE they fail at
// install or at the first require. esbuild's i386 binary runs (on the images' pentium4 profile, SSE2; its output
// the host's byte for byte), but ten times slower than esbuild-wasm in the host's engine (2026-12-09: a 3000-function
// file minified, 5.2 s a build against 0.5 s), so it is swapped too. Each has a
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
    lightningcss: 'lightningcss-wasm',        // transform, bundle and their kin; instantiated synchronously
    '@parcel/watcher': '@parcel/watcher-wasm', // subscribe, unsubscribe, writeSnapshot, getEventsSince over fs
  };
  N.wasmSwaps = SWAPS;
  // WebAssembly builds that fail to load on Node itself: @parcel/watcher-wasm 2.5.4, 2.5.6 and 2.6.0 export no function
  // table, which their napi-wasm needs for every callback. Those versions get the newest working build before
  // them, of the same major (2.5.1: the same four calls).
  const BROKEN = { '@parcel/watcher-wasm': ['2.5.4', '2.5.6', '2.6.0'] };
  const nums = (v) => v.split('.').map(Number);
  const older = (a, b) => { const x = nums(a), y = nums(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
  /** The WebAssembly build's version to install for the original's version v, or undefined. */
  const pick = (wasm, v) => {
    const bad = BROKEN[wasm.name] || [];
    if (wasm.versions[v] && !bad.includes(v)) return v;
    if (!bad.includes(v)) return undefined;
    let best;
    for (const w of Object.keys(wasm.versions)) {
      if (w.includes('-') || bad.includes(w) || nums(w)[0] !== nums(v)[0] || !older(w, v)) continue;
      if (!best || older(best, w)) best = w;
    }
    return best;
  };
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
      const p = pick(wasm, v), w = p && wasm.versions[p];
      versions[v] = w ? { ...w, name: orig.name, version: v, _mirageWasm: `${wasm.name}@${p}` } : m;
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
