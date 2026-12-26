// d3d11gl.js — a Direct3D 11 device of feature level 10_0 on a WebGL2 context, for programs that accept no
// level 9 card (Unity since 2017.3). src/win32/d3d11.js has the COM objects and sends the resources, the shaders and
// the draws of such a device here; its shaders are Shader Model 4 (src/win32/sm4.js).
//
// A texture's first row is Direct3D's top row, whether uploaded or drawn into (sm4.js turns the clip space over), so
// that a texture drawn into is read as any other; `present` turns the back buffer over onto the canvas. No unordered
// access, geometry, hull, domain or compute shaders: WebGL2 has none, and level 10_0 lets a card refuse the last ones.
import { decodeSM4, reflectSM4, glslOfSM4 } from './sm4.js';

// DXGI_FORMATs: internal format, format, type, bytes a texel (a block, for the compressed ones: `b`). `d`: a depth
// format (`ds`: with a stencil); `x`: what the upload does (bgra: red and blue exchanged; bgrx: and opaque; a8: alpha
// alone); `int`: an integer one, `nf`: not filtered. A typeless format is the one its views read it as.
const F = (i, f, t, n, o = {}) => ({ i, f, t, n, ...o });
const FORMATS = {
  2: F('RGBA32F', 'RGBA', 'FLOAT', 16, { nf: 1 }), 3: F('RGBA32UI', 'RGBA_INTEGER', 'UNSIGNED_INT', 16, { int: 'u' }), 4: F('RGBA32I', 'RGBA_INTEGER', 'INT', 16, { int: 'i' }),
  6: F('RGB32F', 'RGB', 'FLOAT', 12, { nf: 1 }), 10: F('RGBA16F', 'RGBA', 'HALF_FLOAT', 8), 11: F('RGBA16_EXT', 'RGBA', 'UNSIGNED_SHORT', 8, { ext: 1 }),
  12: F('RGBA16UI', 'RGBA_INTEGER', 'UNSIGNED_SHORT', 8, { int: 'u' }), 14: F('RGBA16I', 'RGBA_INTEGER', 'SHORT', 8, { int: 'i' }),
  16: F('RG32F', 'RG', 'FLOAT', 8, { nf: 1 }), 17: F('RG32UI', 'RG_INTEGER', 'UNSIGNED_INT', 8, { int: 'u' }), 18: F('RG32I', 'RG_INTEGER', 'INT', 8, { int: 'i' }),
  20: F('DEPTH32F_STENCIL8', 'DEPTH_STENCIL', 'FLOAT_32_UNSIGNED_INT_24_8_REV', 8, { d: 1, ds: 1 }),
  24: F('RGB10_A2', 'RGBA', 'UNSIGNED_INT_2_10_10_10_REV', 4), 26: F('R11F_G11F_B10F', 'RGB', 'UNSIGNED_INT_10F_11F_11F_REV', 4),
  28: F('RGBA8', 'RGBA', 'UNSIGNED_BYTE', 4), 29: F('SRGB8_ALPHA8', 'RGBA', 'UNSIGNED_BYTE', 4), 30: F('RGBA8UI', 'RGBA_INTEGER', 'UNSIGNED_BYTE', 4, { int: 'u' }),
  31: F('RGBA8_SNORM', 'RGBA', 'BYTE', 4), 32: F('RGBA8I', 'RGBA_INTEGER', 'BYTE', 4, { int: 'i' }), 34: F('RG16F', 'RG', 'HALF_FLOAT', 4), 35: F('RG16_EXT', 'RG', 'UNSIGNED_SHORT', 4, { ext: 1 }),
  36: F('RG16UI', 'RG_INTEGER', 'UNSIGNED_SHORT', 4, { int: 'u' }), 38: F('RG16I', 'RG_INTEGER', 'SHORT', 4, { int: 'i' }), 40: F('DEPTH_COMPONENT32F', 'DEPTH_COMPONENT', 'FLOAT', 4, { d: 1 }),
  41: F('R32F', 'RED', 'FLOAT', 4, { nf: 1 }), 42: F('R32UI', 'RED_INTEGER', 'UNSIGNED_INT', 4, { int: 'u' }), 43: F('R32I', 'RED_INTEGER', 'INT', 4, { int: 'i' }),
  45: F('DEPTH24_STENCIL8', 'DEPTH_STENCIL', 'UNSIGNED_INT_24_8', 4, { d: 1, ds: 1 }), 49: F('RG8', 'RG', 'UNSIGNED_BYTE', 2), 50: F('RG8UI', 'RG_INTEGER', 'UNSIGNED_BYTE', 2, { int: 'u' }), 51: F('RG8_SNORM', 'RG', 'BYTE', 2),
  54: F('R16F', 'RED', 'HALF_FLOAT', 2), 55: F('DEPTH_COMPONENT16', 'DEPTH_COMPONENT', 'UNSIGNED_SHORT', 2, { d: 1 }), 56: F('R16_EXT', 'RED', 'UNSIGNED_SHORT', 2, { ext: 1 }),
  57: F('R16UI', 'RED_INTEGER', 'UNSIGNED_SHORT', 2, { int: 'u' }), 59: F('R16I', 'RED_INTEGER', 'SHORT', 2, { int: 'i' }), 61: F('R8', 'RED', 'UNSIGNED_BYTE', 1), 62: F('R8UI', 'RED_INTEGER', 'UNSIGNED_BYTE', 1, { int: 'u' }), 63: F('R8_SNORM', 'RED', 'BYTE', 1),
  65: F('RGBA8', 'RGBA', 'UNSIGNED_BYTE', 1, { x: 'a8' }), 67: F('RGB9_E5', 'RGB', 'UNSIGNED_INT_5_9_9_9_REV', 4),
  71: F('COMPRESSED_RGBA_S3TC_DXT1_EXT', 0, 0, 8, { b: 's3tc' }), 72: F('COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT', 0, 0, 8, { b: 's3srgb' }),
  74: F('COMPRESSED_RGBA_S3TC_DXT3_EXT', 0, 0, 16, { b: 's3tc' }), 75: F('COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT', 0, 0, 16, { b: 's3srgb' }),
  77: F('COMPRESSED_RGBA_S3TC_DXT5_EXT', 0, 0, 16, { b: 's3tc' }), 78: F('COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT', 0, 0, 16, { b: 's3srgb' }),
  80: F('COMPRESSED_RED_RGTC1_EXT', 0, 0, 8, { b: 'rgtc' }), 83: F('COMPRESSED_RED_GREEN_RGTC2_EXT', 0, 0, 16, { b: 'rgtc' }),
  87: F('RGBA8', 'RGBA', 'UNSIGNED_BYTE', 4, { x: 'bgra' }), 88: F('RGBA8', 'RGBA', 'UNSIGNED_BYTE', 4, { x: 'bgrx' }), 91: F('SRGB8_ALPHA8', 'RGBA', 'UNSIGNED_BYTE', 4, { x: 'bgra' }), 93: F('SRGB8_ALPHA8', 'RGBA', 'UNSIGNED_BYTE', 4, { x: 'bgrx' }),
};
const TYPELESS = { 1: 2, 9: 10, 15: 16, 19: 20, 21: 20, 23: 24, 27: 28, 33: 34, 39: 41, 44: 45, 46: 45, 48: 49, 53: 56, 60: 61, 70: 71, 73: 74, 76: 77, 79: 80, 82: 83, 90: 87, 92: 88 };
const DEPTH_OF = { 39: 40, 41: 40, 53: 55, 56: 55 };
const EXTS = { s3tc: 'WEBGL_compressed_texture_s3tc', s3srgb: 'WEBGL_compressed_texture_s3tc_srgb', rgtc: 'EXT_texture_compression_rgtc' };
// A vertex element's: components, type, normalized, integer (its GLSL type), bytes; bgra: read in that order.
const V = (n, t, norm, int, size, bgra) => ({ n, t, norm: !!norm, int: int || 'f', size, bgra: !!bgra });
const VERTEX = {
  2: V(4, 'FLOAT', 0, 0, 16), 3: V(4, 'UNSIGNED_INT', 0, 'u', 16), 4: V(4, 'INT', 0, 'i', 16), 6: V(3, 'FLOAT', 0, 0, 12), 7: V(3, 'UNSIGNED_INT', 0, 'u', 12), 8: V(3, 'INT', 0, 'i', 12),
  10: V(4, 'HALF_FLOAT', 0, 0, 8), 11: V(4, 'UNSIGNED_SHORT', 1, 0, 8), 12: V(4, 'UNSIGNED_SHORT', 0, 'u', 8), 13: V(4, 'SHORT', 1, 0, 8), 14: V(4, 'SHORT', 0, 'i', 8),
  16: V(2, 'FLOAT', 0, 0, 8), 17: V(2, 'UNSIGNED_INT', 0, 'u', 8), 18: V(2, 'INT', 0, 'i', 8), 24: V(4, 'UNSIGNED_INT_2_10_10_10_REV', 1, 0, 4),
  28: V(4, 'UNSIGNED_BYTE', 1, 0, 4), 30: V(4, 'UNSIGNED_BYTE', 0, 'u', 4), 31: V(4, 'BYTE', 1, 0, 4), 32: V(4, 'BYTE', 0, 'i', 4), 34: V(2, 'HALF_FLOAT', 0, 0, 4), 35: V(2, 'UNSIGNED_SHORT', 1, 0, 4),
  36: V(2, 'UNSIGNED_SHORT', 0, 'u', 4), 37: V(2, 'SHORT', 1, 0, 4), 38: V(2, 'SHORT', 0, 'i', 4), 41: V(1, 'FLOAT', 0, 0, 4), 42: V(1, 'UNSIGNED_INT', 0, 'u', 4), 43: V(1, 'INT', 0, 'i', 4),
  49: V(2, 'UNSIGNED_BYTE', 1, 0, 2), 50: V(2, 'UNSIGNED_BYTE', 0, 'u', 2), 51: V(2, 'BYTE', 1, 0, 2), 54: V(1, 'HALF_FLOAT', 0, 0, 2), 56: V(1, 'UNSIGNED_SHORT', 1, 0, 2), 57: V(1, 'UNSIGNED_SHORT', 0, 'u', 2),
  58: V(1, 'SHORT', 1, 0, 2), 59: V(1, 'SHORT', 0, 'i', 2), 61: V(1, 'UNSIGNED_BYTE', 1, 0, 1), 62: V(1, 'UNSIGNED_BYTE', 0, 'u', 1), 63: V(1, 'BYTE', 1, 0, 1), 87: V(4, 'UNSIGNED_BYTE', 1, 0, 4, 1),
};
export const vertexFormatSize = (fmt) => (VERTEX[fmt] ? VERTEX[fmt].size : 0);
const BLEND = { 1: 'ZERO', 2: 'ONE', 3: 'SRC_COLOR', 4: 'ONE_MINUS_SRC_COLOR', 5: 'SRC_ALPHA', 6: 'ONE_MINUS_SRC_ALPHA', 7: 'DST_ALPHA', 8: 'ONE_MINUS_DST_ALPHA', 9: 'DST_COLOR', 10: 'ONE_MINUS_DST_COLOR', 11: 'SRC_ALPHA_SATURATE', 14: 'CONSTANT_COLOR', 15: 'ONE_MINUS_CONSTANT_COLOR' };
const BLENDOP = { 1: 'FUNC_ADD', 2: 'FUNC_SUBTRACT', 3: 'FUNC_REVERSE_SUBTRACT', 4: 'MIN', 5: 'MAX' };
const CMP = ['LESS', 'NEVER', 'LESS', 'EQUAL', 'LEQUAL', 'GREATER', 'NOTEQUAL', 'GEQUAL', 'ALWAYS'];
const STENCIL = ['KEEP', 'KEEP', 'ZERO', 'REPLACE', 'INCR', 'DECR', 'INVERT', 'INCR_WRAP', 'DECR_WRAP'];
const PRIMS = { 1: 'POINTS', 2: 'LINES', 3: 'LINE_STRIP', 4: 'TRIANGLES', 5: 'TRIANGLE_STRIP' };
const TARGETS = { '2D': 'TEXTURE_2D', '3D': 'TEXTURE_3D', '2DArray': 'TEXTURE_2D_ARRAY', Cube: 'TEXTURE_CUBE_MAP' };

/** The device on `g`; `say(message)`: what it does not draw, once each. */
export function createD3D11GL(g, say = () => {}) {
  const ext = {}, told = new Set();
  const tell = (m) => { if (!told.has(m)) { told.add(m); say(`d3d11: ${m}`); } };
  for (const [k, n] of Object.entries(EXTS)) ext[k] = g.getExtension(n);
  const norm16 = g.getExtension('EXT_texture_norm16'), floatRT = !!g.getExtension('EXT_color_buffer_float'), floatLinear = !!g.getExtension('OES_texture_float_linear');
  const anisotropy = g.getExtension('EXT_texture_filter_anisotropic');
  const enumOf = (f, k) => { const o = f.b ? ext[f.b] : f.ext && k === 'i' ? norm16 : g; return (o && o[f[k]]) ?? g[f[k]]; };
  // The format a texture is stored in, by its DXGI format and what it is bound as (a typeless depth buffer).
  const formatOf = (dxgi, depth) => {
    const k = (depth && DEPTH_OF[dxgi]) || TYPELESS[dxgi] || dxgi, f = FORMATS[k];
    return f && !(f.b && !ext[f.b]) && !(f.ext && !norm16) ? f : null;
  };

  // ---- buffers: one WebGL buffer for each use of it (an element array buffer can be nothing else) ----------
  const use = (b, target, size = b.size) => {
    const u = (b.gl ||= {}), had = u[target];
    if (had && had.size >= size) {
      if (had.lo < had.hi) { bindFor(target, had.h); g.bufferSubData(g[target], had.lo, b.bytes, had.lo, had.hi - had.lo); had.lo = b.size; had.hi = 0; }
      return had.h;
    }
    if (had) g.deleteBuffer(had.h);
    const h = g.createBuffer(); bindFor(target, h);
    if (size === b.size) g.bufferData(g[target], b.bytes, b.usage === 0 || b.usage === 1 ? g.STATIC_DRAW : g.DYNAMIC_DRAW);
    else { g.bufferData(g[target], size, g.DYNAMIC_DRAW); g.bufferSubData(g[target], 0, b.bytes); }
    u[target] = { h, size, lo: b.size, hi: 0 };
    return h;
  };
  const bindFor = (target, h) => { if (target === 'ELEMENT_ARRAY_BUFFER') vaoReset(); g.bindBuffer(g[target], h); };
  const touched = (b, lo, hi) => { if (b.gl) for (const u of Object.values(b.gl)) { u.lo = Math.min(u.lo, lo); u.hi = Math.max(u.hi, hi); } };
  const dropBuffer = (b) => { if (b.gl) for (const u of Object.values(b.gl)) g.deleteBuffer(u.h); b.gl = null; };

  // ---- textures ------------------------------------------------------------------------------------------
  let scratch = null;
  const bindT = (t) => { g.activeTexture(g.TEXTURE0 + 15); g.bindTexture(t.target, t.h); units[15] = null; };
  const makeTexture = (t) => {
    const f = t.f = formatOf(t.format, t.bind & 0x40);
    if (!f) { tell(`a texture of DXGI format ${t.format} is not drawn yet`); return; }
    t.kind = t.depth3 ? '3D' : t.misc & 4 && t.array === 6 ? 'Cube' : t.array > 1 ? '2DArray' : '2D'; t.target = g[TARGETS[t.kind]];
    t.h = g.createTexture(); bindT(t);
    if (t.kind === '3D' || t.kind === '2DArray') g.texStorage3D(t.target, t.levels, enumOf(f, 'i'), t.w, t.ht, t.depth3 || t.array);
    else g.texStorage2D(t.target, t.levels, enumOf(f, 'i'), t.w, t.ht);
    t.baseLevel = 0; t.maxLevel = 1000;
  };
  const converted = (f, b, n) => {
    if (f.x === 'a8') { const o = new Uint8Array(4 * n); for (let i = 0; i < n; i++) o[4 * i + 3] = b[i]; return o; }
    const o = new Uint8Array(4 * n);
    for (let i = 0; i < 4 * n; i += 4) { o[i] = b[i + 2]; o[i + 1] = b[i + 1]; o[i + 2] = b[i]; o[i + 3] = f.x === 'bgrx' ? 255 : b[i + 3]; }
    return o;
  };
  const VIEW = { UNSIGNED_BYTE: Uint8Array, BYTE: Int8Array, UNSIGNED_SHORT: Uint16Array, SHORT: Int16Array, HALF_FLOAT: Uint16Array, UNSIGNED_INT: Uint32Array, INT: Int32Array, FLOAT: Float32Array };
  const typed = (f, b) => { const C = VIEW[f.t] || Uint32Array; return C === Uint8Array ? b : new C(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  /** Tightly packed rows of texels (or blocks) into a box of a level: `z` the slice, face or depth. */
  const writeTexture = (t, level, x, y, z, w, h, d, bytes) => {
    const f = t.f; if (!t.h || !w || !h) return;
    if (f.d) return tell('writing texels of a depth buffer is not drawn yet');
    bindT(t); g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    const deep = t.kind === '3D' || t.kind === '2DArray', tg = t.kind === 'Cube' ? g.TEXTURE_CUBE_MAP_POSITIVE_X + z : t.target;
    if (f.b) { if (deep) g.compressedTexSubImage3D(tg, level, x, y, z, w, h, d, enumOf(f, 'i'), bytes); else g.compressedTexSubImage2D(tg, level, x, y, w, h, enumOf(f, 'i'), bytes); return; }
    const px = f.x ? converted(f, bytes, w * h * d) : typed(f, bytes);
    if (deep) g.texSubImage3D(tg, level, x, y, z, w, h, d, g[f.f], g[f.t], px); else g.texSubImage2D(tg, level, x, y, w, h, g[f.f], g[f.t], px);
  };
  const dropTexture = (t) => {
    if (t.h) g.deleteTexture(t.h);
    for (const [k, fb] of fbos) if (fb.of.includes(t)) { g.deleteFramebuffer(fb.h); fbos.delete(k); if (bound === fb.h) bound = undefined; }
    t.h = null;
  };
  // The levels a view shows: a level drawn into while others are read (a chain of blurs) is not read then.
  const showLevels = (t, first, n) => {
    const last = Math.min(t.levels, first + n) - 1;
    if (t.baseLevel === first && t.maxLevel === last) return;
    g.texParameteri(t.target, g.TEXTURE_BASE_LEVEL, first); g.texParameteri(t.target, g.TEXTURE_MAX_LEVEL, last); t.baseLevel = first; t.maxLevel = last;
  };

  // ---- framebuffers ----------------------------------------------------------------------------------------
  const fbos = new Map(); let bound, seq = 0;
  const idOf = (t) => (t.id ||= ++seq);
  const attach = (at, v) => {
    if (v.t.kind === '2D') g.framebufferTexture2D(g.FRAMEBUFFER, at, g.TEXTURE_2D, v.t.h, v.level);
    else if (v.t.kind === 'Cube') g.framebufferTexture2D(g.FRAMEBUFFER, at, g.TEXTURE_CUBE_MAP_POSITIVE_X + v.slice, v.t.h, v.level);
    else g.framebufferTextureLayer(g.FRAMEBUFFER, at, v.t.h, v.level, v.slice);
  };
  const bindFbo = (h) => { if (bound !== h) { g.bindFramebuffer(g.FRAMEBUFFER, h); bound = h; } };
  /** A framebuffer of views { t, level, slice } (or null), made once; null when WebGL2 cannot draw into it. */
  const framebuffer = (colors, depth) => {
    const key = [...colors, depth].map((v) => (v ? `${idOf(v.t)}.${v.level}.${v.slice}` : '-')).join('|');
    let fb = fbos.get(key);
    if (!fb) {
      fb = { h: g.createFramebuffer(), of: [...colors, depth].filter(Boolean).map((v) => v.t), n: colors.length }; fbos.set(key, fb); bindFbo(fb.h);
      colors.forEach((v, i) => { if (v) attach(g.COLOR_ATTACHMENT0 + i, v); });
      if (depth) attach(depth.t.f.ds ? g.DEPTH_STENCIL_ATTACHMENT : g.DEPTH_ATTACHMENT, depth);
      const s = g.checkFramebufferStatus(g.FRAMEBUFFER);
      if (s !== g.FRAMEBUFFER_COMPLETE) { fb.bad = true; tell(`render targets of DXGI formats ${colors.map((v) => v && v.t.format)} with ${depth ? depth.t.format : 'none'} are not drawn (${s})`); }
    }
    if (fb.bad) return null;
    bindFbo(fb.h);
    return fb;
  };
  const buffersOf = (fb, wanted) => { const k = wanted.join(); if (fb.draw !== k) { g.drawBuffers(wanted.map((on, i) => (on ? g.COLOR_ATTACHMENT0 + i : g.NONE))); fb.draw = k; } };

  // ---- shaders and programs ------------------------------------------------------------------------------
  const makeShader = (chunks, stage) => { const prog = decodeSM4(chunks.SHDR || chunks.SHEX); return { prog, refl: reflectSM4(prog), stage, id: ++seq }; };
  const programs = new Map();
  const compile = (type, src) => {
    const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(`d3d11: a translated shader does not compile: ${g.getShaderInfoLog(s)}\n${src}`);
    return s;
  };
  const program = (vs, ps, attr, attrKey, out, outKey) => {
    const key = `${vs.id}|${ps ? ps.id : 0}|${attrKey}|${outKey}`; let p = programs.get(key);
    if (p) return p;
    const flat = new Set(), centroid = new Set();
    if (ps) for (const [k, d] of ps.refl.inputs) { if (d.interp === 1) flat.add(k); if (d.interp === 3 || d.interp === 5) centroid.add(k); }
    const h = g.createProgram(), v = glslOfSM4(vs.prog, vs.refl, { attr, flat, centroid });
    const from = new Map([...vs.refl.outputs].filter(([, d]) => !d.sys.some((s) => s.sys === 1)));
    const f = ps ? glslOfSM4(ps.prog, ps.refl, { from, out }).glsl : '#version 300 es\nvoid main() {}\n';
    g.attachShader(h, compile(g.VERTEX_SHADER, v.glsl)); g.attachShader(h, compile(g.FRAGMENT_SHADER, f)); g.linkProgram(h);
    if (!g.getProgramParameter(h, g.LINK_STATUS) && !g.isContextLost()) throw new Error(`d3d11: translated shaders do not link: ${g.getProgramInfoLog(h)}\n${v.glsl}\n${f}`);
    p = { h, cbs: [], tex: [] }; g.useProgram(h); current = h;
    let unit = 0, point = 0;
    for (const [sh, c] of [[vs, 'V'], [ps, 'P']]) if (sh) {
      for (const [n, size] of sh.refl.cbs) { const i = g.getUniformBlockIndex(h, `${c}cb${n}`); if (i === 0xffffffff) continue; g.uniformBlockBinding(h, i, point); p.cbs.push({ point: point++, slot: n, size: 16 * size, vs: c === 'V' }); }
      for (const [k, q] of sh.refl.pairs) { const l = g.getUniformLocation(h, `${c}t${k}`); if (!l) continue; g.uniform1i(l, unit); const r = sh.refl.res.get(q.tex); p.tex.push({ unit: unit++, ...q, dim: r.dim, int: r.ret === 3 || r.ret === 4, vs: c === 'V' }); }
    }
    programs.set(key, p); return p;
  };

  // ---- the state of the context, as last set ---------------------------------------------------------------
  let current = null, vao = null; const units = [], samplers = new Map(), blank = {}, on = {}, last = {};
  const vaos = new Map(), VAO = g.createVertexArray();
  const vaoReset = () => { if (vao !== VAO) { g.bindVertexArray(VAO); vao = VAO; } };
  const cap = (k, v) => { if (on[k] !== v) { if (v) g.enable(g[k]); else g.disable(g[k]); on[k] = v; } };
  const once = (k, v, f) => { if (last[k] !== v) { last[k] = v; f(); } };
  const blankOf = (kind) => {
    if (blank[kind]) return blank[kind];
    const t = { w: 1, ht: 1, levels: 1, array: kind === 'Cube' ? 6 : kind === '2DArray' ? 2 : 1, depth3: kind === '3D' ? 1 : 0, misc: kind === 'Cube' ? 4 : 0, bind: 8, format: 28 };
    makeTexture(t); return (blank[kind] = t);
  };
  // D3D11_SAMPLER_DESC (its bytes the key), for a texture that filters or does not, compared or not.
  const samplerOf = (desc, key, filters, cmp) => {
    const k = `${key}${filters ? 'l' : 'n'}${cmp ? 'c' : ''}`; let s = samplers.get(k); if (s) return s;
    const d = desc ? new DataView(desc.buffer, desc.byteOffset) : null, u = (o, z) => (d ? d.getUint32(o, true) : z);
    const flt = u(0, 0x15), lin = (b) => filters && !!(flt & b || flt & 0x40), wrap = (o) => g[{ 1: 'REPEAT', 2: 'MIRRORED_REPEAT', 5: 'MIRRORED_REPEAT' }[u(o, 3)] || 'CLAMP_TO_EDGE'];
    s = g.createSampler();
    g.samplerParameteri(s, g.TEXTURE_MIN_FILTER, g[`${lin(0x10) ? 'LINEAR' : 'NEAREST'}_MIPMAP_${lin(1) ? 'LINEAR' : 'NEAREST'}`]);
    g.samplerParameteri(s, g.TEXTURE_MAG_FILTER, lin(4) ? g.LINEAR : g.NEAREST);
    g.samplerParameteri(s, g.TEXTURE_WRAP_S, wrap(4)); g.samplerParameteri(s, g.TEXTURE_WRAP_T, wrap(8)); g.samplerParameteri(s, g.TEXTURE_WRAP_R, wrap(12));
    if (d) { g.samplerParameterf(s, g.TEXTURE_MIN_LOD, Math.max(-1000, d.getFloat32(44, true))); g.samplerParameterf(s, g.TEXTURE_MAX_LOD, Math.min(1000, d.getFloat32(48, true))); }
    if (cmp) { g.samplerParameteri(s, g.TEXTURE_COMPARE_MODE, g.COMPARE_REF_TO_TEXTURE); g.samplerParameteri(s, g.TEXTURE_COMPARE_FUNC, g[CMP[u(24, 4)] || 'LEQUAL']); }
    if (anisotropy && filters && flt & 0x40) g.samplerParameterf(s, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.max(1, Math.min(16, u(20, 1))));
    samplers.set(k, s); return s;
  };
  const DIMKIND = { 2: '2D', 3: '2D', 5: '3D', 6: 'Cube', 7: '2DArray', 8: '2DArray' };
  const bindTextures = (p, s) => {
    for (const q of p.tex) {
      const kind = DIMKIND[q.dim]; let v = (q.vs ? s.vsSrv : s.srv)[q.tex], t = v && v.t;
      if (!t || !t.h || t.kind !== kind || !!t.f.int !== q.int) { if (t && t.h && t.kind !== kind) tell(`a ${t.kind} texture read as ${kind} is not drawn yet`); t = blankOf(kind); v = null; }
      if (units[q.unit] !== t || (v && (t.baseLevel !== v.level || t.maxLevel !== Math.min(t.levels, v.level + v.count) - 1))) {
        g.activeTexture(g.TEXTURE0 + q.unit); g.bindTexture(t.target, t.h); units[q.unit] = t; showLevels(t, v ? v.level : 0, v ? v.count : 1000);
      }
      const smp = q.smp < 0 ? null : (q.vs ? s.vsSamplers : s.samplers)[q.smp], filters = !t.f.int && !(t.f.nf && !floatLinear) && (!t.f.d || q.cmp);
      const so = samplerOf(smp ? smp.desc : null, smp ? (smp.key ||= Array.from(smp.desc).join()) : '', filters, q.cmp);
      once(`s${q.unit}`, so, () => g.bindSampler(q.unit, so));
    }
  };
  const u32 = (d, o) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0;
  const applyStates = (s) => {
    const b = s.blend && s.blend.desc, blending = !!(b && u32(b, 8)); cap('BLEND', blending);
    if (blending) {
      const n = [12, 16, 20, 24, 28, 32].map((o) => u32(b, o)), k = n.join(); if (n.slice(0, 2).concat(n.slice(3, 5)).some((v) => !BLEND[v])) tell(`blend factors ${k} are not drawn yet`);
      once('blend', k, () => { g.blendFuncSeparate(g[BLEND[n[0]] || 'ONE'], g[BLEND[n[1]] || 'ZERO'], g[BLEND[n[3]] || 'ONE'], g[BLEND[n[4]] || 'ZERO']); g.blendEquationSeparate(g[BLENDOP[n[2]] || 'FUNC_ADD'], g[BLENDOP[n[5]] || 'FUNC_ADD']); });
      once('factor', s.blendFactor.join(), () => g.blendColor(...s.blendFactor));
    }
    colorMask(b ? b[36] & 15 : 15);
    const z = s.depth && s.depth.desc, test = z ? !!u32(z, 0) : true;
    cap('DEPTH_TEST', test); depthMask(test && (z ? !!u32(z, 4) : true)); once('zfunc', z ? u32(z, 8) : 2, () => g.depthFunc(g[CMP[z ? u32(z, 8) : 2]]));
    const st = !!(z && u32(z, 12)); cap('STENCIL_TEST', st);
    if (st) {
      const k = `${Array.from(z.subarray(16)).join()}|${s.stencilRef}`;
      once('stencil', k, () => { last.stencilMask = z[17]; g.stencilMask(z[17]); [[g.FRONT, 20], [g.BACK, 36]].forEach(([face, o]) => { g.stencilOpSeparate(face, g[STENCIL[u32(z, o)]], g[STENCIL[u32(z, o + 4)]], g[STENCIL[u32(z, o + 8)]]); g.stencilFuncSeparate(face, g[CMP[u32(z, o + 12)]], s.stencilRef & 255, z[16]); }); });
    }
    const r = s.raster && s.raster.desc, cull = r ? u32(r, 4) : 3;
    cap('CULL_FACE', cull !== 1); if (cull !== 1) once('cull', cull, () => g.cullFace(cull === 2 ? g.FRONT : g.BACK));
    // The picture's rows go down as OpenGL's go up: Direct3D's clockwise is counterclockwise here.
    const ccw = !!(r && u32(r, 8)); once('front', ccw, () => g.frontFace(ccw ? g.CW : g.CCW));
    const f = r ? new DataView(r.buffer, r.byteOffset) : null, bias = r ? u32(r, 12) | 0 : 0, slope = f ? f.getFloat32(20, true) : 0;
    cap('POLYGON_OFFSET_FILL', !!(bias || slope)); if (bias || slope) once('bias', `${bias},${slope}`, () => g.polygonOffset(slope, bias));
    const sc = !!(r && u32(r, 28) && s.scissor); cap('SCISSOR_TEST', sc);
    if (sc) { const [x0, y0, x1, y1] = s.scissor; once('scissor', s.scissor.join(), () => g.scissor(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0))); }
    const v = s.viewport; if (v) once('viewport', v.join(), () => { g.viewport(Math.round(v[0]), Math.round(v[1]), Math.round(v[2]), Math.round(v[3])); g.depthRange(v[4], v[5]); });
  };
  const colorMask = (m) => once('mask', m, () => g.colorMask(!!(m & 1), !!(m & 2), !!(m & 4), !!(m & 8)));
  const depthMask = (w) => once('zmask', w, () => g.depthMask(w));

  // ---- drawing ---------------------------------------------------------------------------------------------
  /** The vertex shader's inputs from the layout's elements, by register: one vertex array, set again when it changes. */
  const bindVertices = (s, layout, base, startInstance, inputs) => {
    vaoReset(); let sig = ''; const calls = [];
    for (const [reg] of inputs) {
      const e = layout && layout.els.find((q) => q.register === reg), vb = e && s.vb[e.slot], b = vb && vb.b;
      if (!b) { calls.push([reg, null]); sig += `${reg}-|`; continue; }
      const h = use(b, 'ARRAY_BUFFER'), at = vb.offset + e.offset + vb.stride * (e.rate === null ? base : startInstance);
      if (at < 0) { tell('a base vertex before the buffer is not drawn yet'); return false; }
      calls.push([reg, h, e, vb.stride, at]); sig += `${reg}:${b.vid ||= ++seq}.${b.gl.ARRAY_BUFFER.no ||= ++seq},${e.fmt},${vb.stride},${at},${e.rate}|`;
    }
    if (last.vertices === sig) return true; last.vertices = sig;
    const live = new Set();
    for (const [reg, h, e, stride, at] of calls) {
      if (!h) { continue; }
      const f = VERTEX[e.fmt]; live.add(reg); g.bindBuffer(g.ARRAY_BUFFER, h);
      if (f.int === 'f') g.vertexAttribPointer(reg, f.n, g[f.t], f.norm, stride, at); else g.vertexAttribIPointer(reg, f.n, g[f.t], stride, at);
      // A stride of 0 is one element for every vertex (Unity's white where a mesh has no colours), where OpenGL's 0 is
      // elements side by side: here an element that steps once in more instances than there are.
      g.vertexAttribDivisor(reg, !stride ? 0x7fffffff : e.rate === null ? 0 : Math.max(1, e.rate));
    }
    for (let k = 0; k < 16; k++) if (live.has(k) !== !!enabled[k]) { if (live.has(k)) g.enableVertexAttribArray(k); else g.disableVertexAttribArray(k); enabled[k] = live.has(k); }
    return true;
  };
  const enabled = [];
  /**
   * One draw. `s`: { vs, ps (makeShader's), layout { els: [{ register, slot, offset, fmt, rate }], key }, vb: [{ b, stride,
   * offset }], ib: { b, fmt, offset }, topology, vsCb, psCb: [buffer], srv, vsSrv: [{ t, level, count }], samplers,
   * vsSamplers, rtv: [{ t, level, slice }], dsv, blend, depth, raster, viewport, scissor, stencilRef, blendFactor };
   * `n` vertices or indices from `start`, `inst` instances from `startInst`, `base` the base vertex (indexed).
   */
  const draw = (s, { n, start, inst = 1, startInst = 0, base = 0, indexed = false }) => {
    const mode = PRIMS[s.topology]; if (!s.vs || !n || !inst) return;
    if (!mode) { tell(`primitive topology ${s.topology} is not drawn yet`); return; }
    const colors = s.rtv.map((v) => (v && v.t.h ? v : null)); while (colors.length && !colors[colors.length - 1]) colors.pop();
    const depth = s.dsv && s.dsv.t.h ? s.dsv : null; if (!colors.length && !depth) return;
    const attr = new Map(), els = s.layout ? s.layout.els : [];
    for (const e of els) attr.set(e.register, { type: VERTEX[e.fmt].int, bgra: VERTEX[e.fmt].bgra });
    const out = new Map(); let outKey = ''; colors.forEach((v, i) => { const t = v && v.t.f.int; if (t) { out.set(i, t); outKey += `${i}${t}`; } });
    const p = program(s.vs, s.ps, attr, s.layout ? s.layout.key : '', out, outKey);
    const fb = framebuffer(colors, depth); if (!fb) return;
    buffersOf(fb, colors.map((v, i) => !!(v && s.ps && s.ps.refl.outputs.has(i))));
    if (!bindVertices(s, s.layout, indexed ? base : 0, startInst, s.vs.refl.inputs)) return;
    if (current !== p.h) { g.useProgram(p.h); current = p.h; }
    for (const c of p.cbs) {
      const b = (c.vs ? s.vsCb : s.psCb)[c.slot] || (scratch ||= { size: 16, bytes: new Uint8Array(16), usage: 2 });
      const h = use(b, 'UNIFORM_BUFFER', Math.max(b.size, c.size)); once(`u${c.point}`, h, () => g.bindBufferBase(g.UNIFORM_BUFFER, c.point, h));
    }
    bindTextures(p, s); applyStates(s);
    if (!indexed) { if (inst > 1) g.drawArraysInstanced(g[mode], start, n, inst); else g.drawArrays(g[mode], start, n); return; }
    if (!s.ib) return;
    const h = use(s.ib.b, 'ELEMENT_ARRAY_BUFFER'); once('index', h, () => g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, h));
    const wide = s.ib.fmt === 42, at = s.ib.offset + start * (wide ? 4 : 2), type = wide ? g.UNSIGNED_INT : g.UNSIGNED_SHORT;
    if (inst > 1) g.drawElementsInstanced(g[mode], n, type, at, inst); else g.drawElements(g[mode], n, type, at);
  };
  const clearColor = (v, c) => {
    const fb = v && v.t.h && framebuffer([v], null); if (!fb) return;
    buffersOf(fb, [true]); cap('SCISSOR_TEST', false); colorMask(15);
    if (v.t.f.int === 'u') g.clearBufferuiv(g.COLOR, 0, Uint32Array.from(c)); else if (v.t.f.int) g.clearBufferiv(g.COLOR, 0, Int32Array.from(c)); else g.clearBufferfv(g.COLOR, 0, Float32Array.from(c));
  };
  const clearDepth = (v, z, stencil, what) => {
    if (!v || !v.t.h || !framebuffer([], v)) return;
    cap('SCISSOR_TEST', false); const st = what & 2 && v.t.f.ds;
    if (what & 1) depthMask(true); if (st) { last.stencil = null; g.stencilMask(255); }
    if (what & 1 && st) g.clearBufferfi(g.DEPTH_STENCIL, 0, z, stencil); else if (what & 1) g.clearBufferfv(g.DEPTH, 0, Float32Array.of(z)); else if (st) g.clearBufferiv(g.STENCIL, 0, Int32Array.of(stencil));
  };
  // A box of one texture's level into another's: through a framebuffer (compressed ones: d3d11.js writes their bytes).
  const copy = (d, dl, dz, dx, dy, s, sl, sz, [x0, y0, x1, y1]) => {
    if (!d.h || !s.h) return;
    if (s.f.d) {                                                       // a depth buffer: whole levels, framebuffer to framebuffer
      const from = framebuffer([], { t: s, level: sl, slice: sz }), to = from && framebuffer([], { t: d, level: dl, slice: dz }); if (!to) return;
      cap('SCISSOR_TEST', false); g.bindFramebuffer(g.READ_FRAMEBUFFER, from.h);
      g.blitFramebuffer(x0, y0, x1, y1, dx, dy, dx + x1 - x0, dy + y1 - y0, g.DEPTH_BUFFER_BIT | (s.f.ds ? g.STENCIL_BUFFER_BIT : 0), g.NEAREST); g.bindFramebuffer(g.FRAMEBUFFER, to.h); return;
    }
    if (!framebuffer([{ t: s, level: sl, slice: sz }], null)) return;
    bindT(d); const w = x1 - x0, h = y1 - y0;
    if (d.kind === '2D') g.copyTexSubImage2D(d.target, dl, dx, dy, x0, y0, w, h); else if (d.kind === 'Cube') g.copyTexSubImage2D(g.TEXTURE_CUBE_MAP_POSITIVE_X + dz, dl, dx, dy, x0, y0, w, h);
    else g.copyTexSubImage3D(d.target, dl, dx, dy, dz, x0, y0, w, h);
  };
  /** A level's texels, as the program's bytes: for a staging texture's Map. */
  const read = (t, level, slice, w, h) => {
    if (!t.h || t.f.b || t.f.d || !framebuffer([{ t, level, slice }], null)) return null;
    g.pixelStorei(g.PACK_ALIGNMENT, 1);
    const f = t.f, n = w * h, C = VIEW[f.t] || Uint32Array, px = new C(f.x === 'a8' ? 4 * n : f.n * n / C.BYTES_PER_ELEMENT);
    g.readPixels(0, 0, w, h, g[f.f], g[f.t], px);
    const b = new Uint8Array(px.buffer);
    if (f.x === 'a8') return Uint8Array.from({ length: n }, (_, i) => b[4 * i + 3]);
    return f.x ? converted(f, b, n) : b;
  };
  const generateMips = (v) => { const t = v.t; if (t.h && !t.f.b) { bindT(t); showLevels(t, v.level, v.count); g.generateMipmap(t.target); } };
  const present = (t, w, h) => {
    const from = framebuffer([{ t, level: 0, slice: 0 }], null); if (!from) return;
    cap('SCISSOR_TEST', false); colorMask(15); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null);
    g.blitFramebuffer(0, 0, t.w, t.ht, 0, h, w, 0, g.COLOR_BUFFER_BIT, t.w === w && t.ht === h ? g.NEAREST : g.LINEAR); bound = undefined;
  };
  // What CheckFormatSupport answers: D3D11_FORMAT_SUPPORT's bits.
  const support = (dxgi) => {
    let s = 0; const f = formatOf(dxgi, false);
    if (f && !TYPELESS[dxgi]) {
      s |= 0x20 | 0x100 | 0x1000 | 0x400000 | (f.d ? 0x10000 : 0x40 | 0x80 | 0x800000);
      const drawn = !f.d && !f.b && f.x !== 'a8' && !['RGB32F', 'RGB9_E5'].includes(f.i) && !/SNORM/.test(f.i) && (floatRT || !/F$/.test(f.i));
      if (!f.int && !f.d && (!f.nf || floatLinear)) s |= 0x200; if (f.int) s |= 0x100;
      if (drawn) s |= 0x4000 | (f.int || f.nf ? 0 : 0x8000 | 0x2000); if ([28, 29, 87, 91].includes(dxgi)) s |= 0x40000;
    }
    if (VERTEX[dxgi]) s |= 2; if (dxgi === 57 || dxgi === 42) s |= 4;
    return s;
  };
  return { formatOf, makeTexture, writeTexture, dropTexture, touched, dropBuffer, makeShader, draw, clearColor, clearDepth, copy, read, generateMips, present, support, programs };
}
