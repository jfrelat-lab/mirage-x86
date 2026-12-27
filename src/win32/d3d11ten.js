// d3d11ten.js — the methods of d3d11.js's objects that differ on a device of feature level 10_0: its resources,
// shaders and draws go to src/win32/d3d11gl.js instead of PRISM's Direct3D 9 model. d3d11.js calls these for an object
// marked `ten`, its own for the others. The context's state keeps the pointers the program bound (what Get... answers)
// and, in `g`, the objects themselves, as d3d11gl.js's draw takes them.
import { createD3D11GL, vertexFormatSize } from './d3d11gl.js';

const S_OK = 0, E_INVALIDARG = 0x80070057, E_OUTOFMEMORY = 0x8007000e;
const TYPELESS = new Set([1, 9, 15, 19, 21, 23, 27, 33, 39, 44, 46, 48, 53, 60, 70, 73, 76, 79, 82, 90, 92]);

export function level10({ o, make, addRef, st, unknown, chunksOf, signature, levelsOf }) {
  let gl = null;
  const G = (x) => gl || (gl = createD3D11GL(x.backend.webgl2(), (m) => x.win.say(m)));
  const fresh = () => ({ vs: null, ps: null, layout: null, vb: [], ib: null, vsCb: [], psCb: [], srv: [], vsSrv: [], samplers: [], vsSamplers: [], rtv: [], dsv: null,
    topology: 0, blend: null, depth: null, raster: null, viewport: null, scissor: null, stencilRef: 0, blendFactor: [1, 1, 1, 1] });
  const S = (self) => { const s = o(self).state; return (s.g ||= fresh()); };

  // ---- buffers ---------------------------------------------------------------------------------------------
  const createBuffer = (x, self, desc, init, pp) => {
    const r = (k) => x.r32(desc + 4 * k), size = r(0);
    if (!pp) return 1;                                                  // S_FALSE: the desc is good
    const b = { dev: self, size, usage: r(1), bind: r(2), cpu: r(3), misc: r(4), bytes: new Uint8Array(size), drop: (y, ob) => { G(y).dropBuffer(ob); freeMaps(y, ob); } };
    if (init) b.bytes.set(x.bytes(x.r32(init), size));
    x.w32(pp, make(x, 'ID3D11Buffer', b));
    return S_OK;
  };
  const freeMaps = (x, ob) => { if (ob.maps) for (const p of Object.values(ob.maps)) x.win.heapFree(p); ob.maps = null; };

  // ---- textures: a staging one is bytes here; the others are WebGL's --------------------------------------
  // A typeless texture is made when its first view says what it holds; what is written until then waits.
  const realize = (x, t, format) => {
    if (t.h || t.failed || t.usage === 3) return;
    if (format && TYPELESS.has(t.format)) t.seen = format;
    const own = t.format; t.format = t.seen || own; G(x).makeTexture(t); t.format = own;
    if (!t.h) { t.failed = true; return; }
    for (const w of t.waiting || []) G(x).writeTexture(t, ...w); t.waiting = null;
  };
  const sizeOf = (t, l) => [Math.max(1, t.w >> l), Math.max(1, t.ht >> l), Math.max(1, (t.depth3 || 1) >> l)];
  const rowOf = (f, w) => (f.b ? Math.ceil(w / 4) * f.n : w * f.n), rowsOf = (f, h) => (f.b ? Math.ceil(h / 4) : h);
  const writeSub = (x, t, sub, box, src, pitch, slicePitch) => {
    const f = t.fmt, level = sub % t.levels, slice = Math.floor(sub / t.levels), [w, h, d] = sizeOf(t, level);
    const [x0, y0, z0, x1, y1, z1] = box || [0, 0, 0, w, h, d]; if (x1 <= x0 || y1 <= y0 || z1 <= z0 || !src) return;
    const n = rowOf(f, x1 - x0), rows = rowsOf(f, y1 - y0), px = new Uint8Array(n * rows * (z1 - z0));
    for (let z = 0; z < z1 - z0; z++) {
      if (pitch === n) px.set(x.bytes(src + z * slicePitch, n * rows), z * n * rows);
      else for (let y = 0; y < rows; y++) px.set(x.bytes(src + z * slicePitch + y * pitch, n), (z * rows + y) * n);
    }
    putBytes(x, t, level, slice, x0, y0, z0, x1 - x0, y1 - y0, z1 - z0, px);
  };
  const levelBytes = (t, level, slice) => { const [w, h, d] = sizeOf(t, level); return (t.lv[level + slice * t.levels] ||= new Uint8Array(rowOf(t.fmt, w) * rowsOf(t.fmt, h) * d)); };
  const boxCopy = (f, w, h, x0, y0, bw, bh, big, small, out) => {
    const row = rowOf(f, w), n = rowOf(f, bw), left = f.b ? (x0 >> 2) * f.n : x0 * f.n, top = f.b ? y0 >> 2 : y0;
    for (let y = 0; y < rowsOf(f, bh); y++) { const at = (top + y) * row + left; if (out) small.set(big.subarray(at, at + n), y * n); else big.set(small.subarray(y * n, y * n + n), at); }
  };
  const putBytes = (x, t, level, slice, x0, y0, z0, w, h, d, px) => {
    if (t.usage === 3) {
      const [tw, th] = sizeOf(t, level), all = levelBytes(t, level, slice), one = rowOf(t.fmt, tw) * rowsOf(t.fmt, th), n = px.length / d;
      for (let z = 0; z < d; z++) boxCopy(t.fmt, tw, th, x0, y0, w, h, all.subarray((z0 + z) * one, (z0 + z + 1) * one), px.subarray(z * n, z * n + n), false);
      return;
    }
    const args = [level, x0, y0, t.depth3 ? z0 : slice, w, h, d, px];
    if (t.h) G(x).writeTexture(t, ...args); else if (!t.failed) (t.waiting ||= []).push(args);
  };
  const texture = (x, self, iface, t, init, pp) => {
    t.fmt = G(x).formatOf(t.format, t.bind & 0x40);
    if (!t.fmt) { x.win.say(`d3d11: a texture of DXGI format ${t.format} is not drawn yet`); if (pp) x.w32(pp, 0); return E_INVALIDARG; }
    if (!pp) return 1;
    Object.assign(t, { dev: self, lv: [], drop: (y, ob) => { G(y).dropTexture(ob); freeMaps(y, ob); } });
    const p = make(x, iface, t), ob = o(p); x.w32(pp, p);
    if (!TYPELESS.has(t.format)) realize(x, ob);
    if (init) for (let i = 0; i < t.levels * (t.array || 1); i++) writeSub(x, ob, i, null, x.r32(init + 12 * i), x.r32(init + 12 * i + 4), x.r32(init + 12 * i + 8));
    return ob.failed ? E_OUTOFMEMORY : S_OK;
  };
  const createTexture2D = (x, self, desc, init, pp) => {
    const r = (k) => x.r32(desc + 4 * k); if (r(5) > 1) return E_INVALIDARG;
    return texture(x, self, 'ID3D11Texture2D', { w: r(0), ht: r(1), levels: levelsOf(r(0), r(1), r(2)), array: r(3), format: r(4), usage: r(7), bind: r(8), cpu: r(9), misc: r(10) }, init, pp);
  };
  const createTexture3D = (x, self, desc, init, pp) => {
    const r = (k) => x.r32(desc + 4 * k);
    return texture(x, self, 'ID3D11Texture3D', { w: r(0), ht: r(1), depth3: r(2), array: 1, levels: levelsOf(Math.max(r(0), r(2)), r(1), r(3)), format: r(4), usage: r(5), bind: r(6), cpu: r(7), misc: r(8) }, init, pp);
  };

  // ---- views: which levels, which slice --------------------------------------------------------------------
  // Shader resource: Format, dimension (4 2D, 5 2D array, 8 3D, 9 a cube), MostDetailedMip, MipLevels. Render target:
  // Format, dimension, MipSlice, first slice (4 2D, 5 array, 8 3D). Depth stencil: a Flags before them (3 2D, 4 array).
  const createView = (iface, size, what) => (x, self, res, desc, pp) => {
    const t = o(res); if (!t || !t.fmt) { if (pp) x.w32(pp, 0); return E_INVALIDARG; }
    const u = (k) => x.r32(desc + 4 * k), v = { dev: self, res, t, desc: desc ? x.bytes(desc, size).slice() : null, level: 0, count: t.levels, slice: 0, format: (desc && u(0)) || t.format };
    if (desc && what === 'srv') { v.level = u(2); v.count = u(3) === 0xffffffff ? t.levels - v.level : u(3); }
    if (desc && what === 'rtv') { v.level = u(2); if (u(1) === 5 || u(1) === 8) v.slice = u(3); }
    if (desc && what === 'dsv') { v.level = u(3); if (u(1) === 4) v.slice = u(4); }
    realize(x, t, v.format);
    if (!pp) return 1;
    v.drop = (y, ob) => unknown.Release(y, ob.res);
    addRef(res); x.w32(pp, make(x, iface, v));
    return S_OK;
  };

  // ---- shaders and input layouts -----------------------------------------------------------------------------
  const createShader = (iface, stage) => (x, self, code, n, linkage, pp) => {
    const c = chunksOf(x.bytes(code, n).slice()); if (!c || !(c.SHDR || c.SHEX)) { if (pp) x.w32(pp, 0); return E_INVALIDARG; }
    if (pp) x.w32(pp, make(x, iface, { dev: self, sh: G(x).makeShader(c, stage) }));
    return S_OK;
  };
  let layouts = 0;
  const createInputLayout = (x, self, els, n, code, size, pp) => {
    const isgn = signature(chunksOf(x.bytes(code, size).slice())?.ISGN), list = [], offs = new Map();
    for (let i = 0; i < n; i++) {
      const e = els + 28 * i, name = x.str(x.r32(e), 64).toUpperCase(), index = x.r32(e + 4), fmt = x.r32(e + 8), slot = x.r32(e + 12), len = vertexFormatSize(fmt);
      if (!len) { x.win.say(`d3d11: CreateInputLayout: ${name}${index}: DXGI format ${fmt} is not a vertex element yet`); if (pp) x.w32(pp, 0); return E_INVALIDARG; }
      let at = x.r32(e + 16); if (at === 0xffffffff) { at = offs.get(slot) || 0; const a = Math.min(4, len); at = Math.ceil(at / a) * a; }
      offs.set(slot, at + len);
      const sig = isgn.find((s) => s.name === name && s.index === index); if (!sig) continue;
      list.push({ register: sig.register, slot, offset: at, fmt, rate: x.r32(e + 20) ? x.r32(e + 24) : null });
    }
    if (pp) x.w32(pp, make(x, 'ID3D11InputLayout', { dev: self, els: list, key: `L${++layouts}` }));
    return S_OK;
  };

  // ---- what the program wrote through Map, given to the buffer when it is next used -------------------------
  // Unity's interface maps a megabyte of vertices for each of its draws, which reads a hundred bytes: a draw gives what
  // it reads, [from, to), and b.seen is what was compared since the last Unmap.
  const sync = (x, b, from = 0, to = b ? b.size : 0) => {
    if (!b || !b.dirty) return b;
    let lo = Math.max(0, from & ~3), hi = Math.min(b.size, to + 3 & ~3); const seen = b.seen;
    if (hi <= lo || (seen && lo >= seen[0] && hi <= seen[1])) return b;
    b.seen = seen && lo <= seen[1] && hi >= seen[0] ? [Math.min(lo, seen[0]), Math.max(hi, seen[1])] : [lo, hi];
    if (b.seen[0] === 0 && b.seen[1] === b.size) b.dirty = false;
    const now = x.bytes(b.maps[0] + lo, hi - lo), was = b.bytes.subarray(lo, hi); let i = 0, j = hi - lo;
    if (!(now.byteOffset & 3)) {                                       // by words first
      const n = j >> 2, u = new Int32Array(now.buffer, now.byteOffset, n), v = new Int32Array(was.buffer, was.byteOffset, n); let k = 0;
      while (k < n && u[k] === v[k]) k++;
      i = 4 * k;
      if (!(j & 3)) { k = n; while (4 * k > i && u[k - 1] === v[k - 1]) k--; j = 4 * k; }
    }
    while (i < j && now[i] === was[i]) i++;
    while (j > i && now[j - 1] === was[j - 1]) j--;
    if (i < j) { was.set(now.subarray(i, j), i); G(x).touched(b, lo + i, lo + j); }
    return b;
  };
  // The vertices a draw reads: [first, last]. An indexed one's are in its indices, FFFFh in a strip being none.
  const verticesOf = (s, d) => {
    if (!d.indexed) return [d.start, d.start + d.n - 1];
    const { b, fmt, offset } = s.ib, wide = fmt === 42, size = wide ? 4 : 2, at = offset + d.start * size, n = Math.min(d.n, Math.floor((b.size - at) / size));
    if (n <= 0 || at % size) return null;
    const ix = new (wide ? Uint32Array : Uint16Array)(b.bytes.buffer, b.bytes.byteOffset + at, n), cut = wide ? 0xffffffff : 0xffff; let lo = Infinity, hi = -1;
    for (let i = 0; i < n; i++) { const v = ix[i]; if (v === cut) continue; if (v < lo) lo = v; if (v > hi) hi = v; }
    return hi < 0 ? null : [lo + d.base, hi + d.base];
  };
  const map = (x, self, res, sub, type, flags, pm) => {
    const r = o(res); if (!r) return E_INVALIDARG;
    const m = (r.maps ||= {}), first = !m[sub];
    if (r.bytes) {
      if (first) m[sub] = x.win.heapAlloc(r.size);   // what no draw has read yet stays in it
      if (type !== 4 && (first || r.newer)) x.write(m[sub], r.bytes); r.newer = false;
      x.w32(pm, m[sub]); x.w32(pm + 4, r.size); x.w32(pm + 8, r.size);
    } else {
      const [w, h, d] = sizeOf(r, sub % r.levels), row = rowOf(r.fmt, w), one = row * rowsOf(r.fmt, h);
      if (first) m[sub] = x.win.heapAlloc(one * d);
      if (r.usage === 3 && type !== 2) x.write(m[sub], levelBytes(r, sub % r.levels, Math.floor(sub / r.levels)));
      x.w32(pm, m[sub]); x.w32(pm + 4, row); x.w32(pm + 8, one);
    }
    r.mapped = { type }; return S_OK;
  };
  const unmap = (x, self, res, sub) => {
    const r = o(res); if (!r || !r.mapped) return 0;
    const { type } = r.mapped; r.mapped = null; if (type === 1) return 0;   // read alone
    if (r.bytes) { r.dirty = true; r.seen = null; return 0; }
    const [w, h] = sizeOf(r, sub % r.levels), row = rowOf(r.fmt, w); writeSub(x, r, sub, null, r.maps[sub], row, row * rowsOf(r.fmt, h));
    return 0;
  };
  const boxOf = (x, p) => (p ? [0, 1, 2, 3, 4, 5].map((k) => x.r32(p + 4 * k)) : null);
  const update = (x, self, res, sub, pBox, src, pitch, slicePitch) => {
    const r = o(res); if (!r) return 0; const box = boxOf(x, pBox);
    if (!r.bytes) { writeSub(x, r, sub, box, src, pitch, slicePitch); return 0; }
    const a = box ? box[0] : 0, n = Math.min(r.size, box ? box[3] : r.size) - a; if (n <= 0) return 0;
    sync(x, r); r.newer = true; r.bytes.set(x.bytes(src, n), a); G(x).touched(r, a, a + n);
    return 0;
  };
  const copyRegion = (x, self, dst, dsub, dx, dy, dz, src, ssub, pBox) => {
    const d = o(dst), s = o(src); if (!d || !s) return 0;
    const box = boxOf(x, pBox);
    if (s.bytes) {
      if (!d.bytes) return 0; sync(x, s); sync(x, d); const [a, b] = box ? [box[0], box[3]] : [0, s.size];
      d.bytes.set(s.bytes.subarray(a, Math.min(b, a + d.size - dx)), dx); d.newer = true; G(x).touched(d, dx, Math.min(d.size, dx + b - a)); return 0;
    }
    const sl = ssub % s.levels, ss = Math.floor(ssub / s.levels), dl = dsub % d.levels, ds = Math.floor(dsub / d.levels), [w, h, deep] = sizeOf(s, sl);
    const [x0, y0, z0, x1, y1, z1] = box || [0, 0, 0, w, h, deep];
    for (let z = z0; z < z1; z++) {
      let px = null;
      if (s.usage === 3) { const all = levelBytes(s, sl, ss), one = all.length / deep; px = new Uint8Array(rowOf(s.fmt, x1 - x0) * rowsOf(s.fmt, y1 - y0)); boxCopy(s.fmt, w, h, x0, y0, x1 - x0, y1 - y0, all.subarray(z * one, (z + 1) * one), px, true); }
      else if (d.usage === 3) { const all = G(x).read(s, sl, s.depth3 ? z : ss, w, h); if (!all) { x.win.say(`d3d11: a texture of DXGI format ${s.format} is not read back yet`); return 0; } px = new Uint8Array(rowOf(s.fmt, x1 - x0) * rowsOf(s.fmt, y1 - y0)); boxCopy(s.fmt, w, h, x0, y0, x1 - x0, y1 - y0, all, px, true); }
      if (px) putBytes(x, d, dl, ds, dx, dy, dz + z - z0, x1 - x0, y1 - y0, 1, px);
      else if (s.fmt.b) { x.win.say('d3d11: a copy between compressed textures is not drawn yet'); return 0; }
      else { realize(x, s); realize(x, d); G(x).copy(d, dl, d.depth3 ? dz + z - z0 : ds, dx, dy, s, sl, s.depth3 ? z : ss, [x0, y0, x1, y1]); }
    }
    return 0;
  };

  // ---- the context -------------------------------------------------------------------------------------------
  const both = (key, g = key) => (x, self, start, n, p) => { const s = o(self).state, k = S(self)[g], q = (s[key] ||= []); for (let i = 0; i < n; i++) { const v = p ? x.r32(p + 4 * i) : 0; q[start + i] = v; k[start + i] = v ? o(v) : null; } return 0; };
  const one = (key, get = (v) => v) => (x, self, p) => { o(self).state[key] = p; const v = p ? o(p) : null; S(self)[key] = v ? get(v) : null; return 0; };
  const floats = (x, p, n) => Array.from({ length: n }, (_, i) => x.f32(p + 4 * i));
  const draw = (x, self, d) => {
    const s = S(self), gg = G(x);
    if (!s.vs) return 0;
    if (d.indexed && s.ib && s.ib.b.dirty) { const size = s.ib.fmt === 42 ? 4 : 2, at = s.ib.offset + d.start * size; sync(x, s.ib.b, at, at + d.n * size); }
    let read;
    for (const e of s.layout ? s.layout.els : []) {
      const v = s.vb[e.slot]; if (!v || !v.b.dirty) continue;
      if (e.rate !== null || !v.stride || (d.indexed && !s.ib)) { sync(x, v.b); continue; }        // one for each instance, or for all
      if (read === undefined) read = verticesOf(s, d);
      if (read) sync(x, v.b, v.offset + read[0] * v.stride, v.offset + (read[1] + 1) * v.stride); else sync(x, v.b);
    }
    for (const k of s.vs.refl.cbs.keys()) if (s.vsCb[k] && s.vsCb[k].dirty) sync(x, s.vsCb[k]);
    if (s.ps) for (const k of s.ps.refl.cbs.keys()) if (s.psCb[k] && s.psCb[k].dirty) sync(x, s.psCb[k]);
    gg.draw(s, d); return 0;
  };
  const context = {
    VSSetConstantBuffers: both('vsCb'), PSSetConstantBuffers: both('psCb'), PSSetShaderResources: both('srv'), VSSetShaderResources: both('vsSrv'), PSSetSamplers: both('samplers'), VSSetSamplers: both('vsSamplers'),
    VSSetShader: one('vs', (v) => v.sh), PSSetShader: one('ps', (v) => v.sh), IASetInputLayout: one('layout'),
    IASetVertexBuffers: (x, self, start, n, pb, pstr, poff) => {
      const s = o(self).state, k = S(self);
      for (let i = 0; i < n; i++) { const v = { buf: x.r32(pb + 4 * i), stride: x.r32(pstr + 4 * i), offset: x.r32(poff + 4 * i) }, b = v.buf ? o(v.buf) : null; s.vb[start + i] = v; k.vb[start + i] = b ? { b, stride: v.stride, offset: v.offset } : null; }
      return 0;
    },
    IASetIndexBuffer: (x, self, p, fmt, offset) => { const b = p ? o(p) : null; o(self).state.ib = p ? { buf: p, fmt, offset } : null; S(self).ib = b ? { b, fmt, offset } : null; return 0; },
    IASetPrimitiveTopology: (x, self, t) => { o(self).state.topology = S(self).topology = t; return 0; },
    OMSetRenderTargets: (x, self, n, prt, dsv) => {
      const s = o(self).state, k = S(self); s.rtv = Array.from({ length: n }, (_, i) => (prt ? x.r32(prt + 4 * i) : 0)); s.dsv = dsv;
      k.rtv = s.rtv.map((p) => (p ? o(p) : null)); k.dsv = dsv ? o(dsv) : null; return 0;
    },
    OMSetRenderTargetsAndUnorderedAccessViews: (x, self, n, prt, dsv) => (n !== 0xffffffff ? context.OMSetRenderTargets(x, self, n, prt, dsv) : 0),
    OMSetBlendState: (x, self, b, pf) => { const s = o(self).state, k = S(self); s.blend = b; k.blend = b ? o(b) : null; s.blendFactor = k.blendFactor = pf ? floats(x, pf, 4) : [1, 1, 1, 1]; return 0; },
    OMSetDepthStencilState: (x, self, d, ref) => { const s = o(self).state, k = S(self); s.depth = d; k.depth = d ? o(d) : null; s.stencilRef = k.stencilRef = ref; return 0; },
    RSSetState: one('raster'),
    RSSetViewports: (x, self, n, p) => { if (n) o(self).state.viewport = S(self).viewport = floats(x, p, 6); return 0; },
    RSSetScissorRects: (x, self, n, p) => { o(self).state.scissor = S(self).scissor = n ? [0, 1, 2, 3].map((k) => x.r32(p + 4 * k) | 0) : null; return 0; },
    Draw: (x, self, n, start) => draw(x, self, { n, start }),
    DrawIndexed: (x, self, n, start, base) => draw(x, self, { n, start, base: base | 0, indexed: true }),
    DrawInstanced: (x, self, n, inst, start, startInst) => draw(x, self, { n, start, inst, startInst }),
    DrawIndexedInstanced: (x, self, n, inst, start, base, startInst) => draw(x, self, { n, start, inst, startInst, base: base | 0, indexed: true }),
    Map: map, Unmap: unmap, UpdateSubresource: update, CopySubresourceRegion: copyRegion,
    CopyResource: (x, self, dst, src) => { const s = o(src); if (s) for (let i = 0; i < (s.bytes ? 1 : s.levels * (s.array || 1)); i++) copyRegion(x, self, dst, i, 0, 0, 0, src, i, 0); return 0; },
    ResolveSubresource: (x, self, dst, dsub, src, ssub) => copyRegion(x, self, dst, dsub, 0, 0, 0, src, ssub, 0),
    ClearRenderTargetView: (x, self, v, pc) => { if (o(v)) G(x).clearColor(o(v), floats(x, pc, 4)); return 0; },
    ClearDepthStencilView: (x, self, v, flags, z, stencil) => { if (o(v)) G(x).clearDepth(o(v), z, stencil & 255, flags); return 0; },
    GenerateMips: (x, self, v) => { if (o(v)) G(x).generateMips(o(v)); return 0; },
  };

  // ---- the swap chain's buffer: a texture, shown on the canvas by Present ------------------------------------
  const bufferOf = (x, sc) => {
    if (!sc.buffer) {
      const t = { ten: true, dev: sc.dev, implicit: true, w: sc.w, ht: sc.h, levels: 1, array: 1, format: sc.format, usage: 0, bind: 0x28, lv: [] };
      t.fmt = G(x).formatOf(sc.format); sc.buffer = make(x, 'ID3D11Texture2D', t); o(sc.buffer).ref = 0; realize(x, o(sc.buffer), sc.format);
    }
    return o(sc.buffer);
  };
  const swapChain = {
    GetBuffer: (x, self, i, riid, pp) => { const sc = o(self); bufferOf(x, sc); return unknown.QueryInterface(x, sc.buffer, riid, pp); },
    ResizeBuffers: (x, self, n, w, h, fmt) => {
      const sc = o(self); w ||= sc.w; h ||= sc.h; if (sc.w === w && sc.h === h && (!fmt || fmt === sc.format)) return S_OK;
      sc.w = w; sc.h = h; if (fmt) sc.format = fmt;
      if (sc.buffer) { const t = o(sc.buffer); G(x).dropTexture(t); Object.assign(t, { w, ht: h, format: sc.format, seen: 0, fmt: G(x).formatOf(sc.format) }); realize(x, t, sc.format); }
      if (x.backend.setVideoMode) x.backend.setVideoMode(w, h, false);
      return S_OK;
    },
  };
  return {
    show: (x, sc) => G(x).present(bufferOf(x, sc), sc.w, sc.h),
    ID3D11Device: {
      CreateBuffer: createBuffer, CreateTexture2D: createTexture2D, CreateTexture3D: createTexture3D, CreateInputLayout: createInputLayout,
      CreateShaderResourceView: createView('ID3D11ShaderResourceView', 24, 'srv'), CreateRenderTargetView: createView('ID3D11RenderTargetView', 20, 'rtv'), CreateDepthStencilView: createView('ID3D11DepthStencilView', 24, 'dsv'),
      CreateVertexShader: createShader('ID3D11VertexShader', 'vs'), CreatePixelShader: createShader('ID3D11PixelShader', 'ps'),
      CheckFormatSupport: (x, self, fmt, p) => { const s = G(x).support(fmt); x.w32(p, s); return s ? S_OK : 0x80004005; },
    },
    ID3D11DeviceContext: context, IDXGISwapChain: swapChain,
  };
}
