// glutess.js — GLU's tessellator in glu32.dll: a polygon of any shape, given contour by contour, comes back as
// triangles through the program's own callbacks (fr-041 debris).
//
// The work is GLU's own C, compiled by PRISM (vendor/prism/src/env/glu-tess.js), fetched and compiled when a
// program first makes a tessellator. It records the callbacks instead of making them; here each becomes a call
// into the program (st's send), stdcall as Windows has them, made in order before the entry point returns.
const CELL = 64;   // a combine's arguments: 3 doubles, 4 pointers, 4 floats, and what the program answers

export function gluTessApis({ send }) {
  let make = null, asked = null;
  const states = new WeakMap();                                     // a machine's (its lx) -> { rt, ops, results }
  const of = (x) => {
    let s = states.get(x.lx); if (s) return s;
    s = { rt: {}, ops: [], results: [], x };
    const dv = { getFloat64: (p) => new DataView(Uint8Array.from(s.x.bytes(p, 8)).buffer).getFloat64(0, true),
      setFloat64: (p, v) => s.x.write(p, new Uint8Array(new Float64Array([v]).buffer)) };
    make({ rt: s.rt, mod: { dv } }, { run: (ops) => { s.ops = ops; } });
    states.set(x.lx, s); return s;
  };
  const ptr = (s, x, v) => (typeof v === 'object' ? s.results[v.combined] ?? 0 : v >>> 0);
  const call = (name, pop) => (x, ...a) => {
    const s = of(x); s.x = x; s.ops = [];
    const r = (s.rt[name](...a) ?? 0) >>> 0, ops = s.ops.filter((o) => o.fn);
    if (!ops.length) return r;
    let cell = 0, last = null;                                      // `last`: the combine whose answer is still in the cell
    const settle = () => { if (last !== null) { s.results[last] = x.r32(cell + 56); last = null; } };
    const msgs = ops.map((o) => ({
      fn: o.fn,
      get args() {                                                  // read when the call is made: after the combine before it
        settle();
        const data = o.data === undefined ? [] : [o.data];
        if (o.which !== 'combine') return [...o.args.map((v) => ptr(s, x, v)), ...data];
        cell ||= x.win.heapAlloc(CELL);
        const b = new DataView(new ArrayBuffer(CELL));
        o.coords.forEach((c, i) => b.setFloat64(8 * i, c, true));
        o.vertexData.forEach((d, i) => b.setUint32(24 + 4 * i, ptr(s, x, d), true));
        o.weights.forEach((w, i) => b.setFloat32(40 + 4 * i, w, true));
        x.write(cell, new Uint8Array(b.buffer)); last = o.result;
        return [cell, cell + 24, cell + 40, cell + 56, ...data];
      },
    }));
    return send(x, msgs, () => { settle(); if (cell) x.win.heapFree(cell); return r; }, pop);
  };
  const SIGS = { gluDeleteTess: 'p', gluTessCallback: 'puu', gluTessProperty: 'pud', gluGetTessProperty: 'pup', gluTessNormal: 'pddd',
    gluTessBeginPolygon: 'pu', gluTessBeginContour: 'p', gluTessVertex: 'ppu', gluTessEndContour: 'p', gluTessEndPolygon: 'p',
    gluBeginPolygon: 'p', gluNextContour: 'pu', gluEndPolygon: 'p' };
  const bytes = (sig) => [...sig].reduce((n, c) => n + (c === 'd' ? 8 : 4), 0);
  const fns = Object.fromEntries(Object.entries(SIGS).map(([n, sig]) => [n, [sig, call(n, bytes(sig))]]));
  fns.gluNewTess = ['', (x) => {
    if (make) return of(x).rt.gluNewTess();
    asked ||= import('../../vendor/prism/src/env/glu-tess.js').then((m) => { make = m.installGluTess; });
    x.lx.hostWait = asked;                                          // the machine waits for the page, its clock still
    return x.waitUntil(x.lx.mono() + 0.001);
  }];
  return fns;
}
