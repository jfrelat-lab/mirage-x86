// gljava.js — OpenGL ES as Java calls it: GL10 and its kin, GLES10, GLES11, GLES20, each function made when a method that
// calls it is; GLU, android.opengl.Matrix and GLUtils. What it takes in Java's arrays and strings crosses the process's memory.

const S = 'Ljava/lang/String;', GL = 'Lmirage/GL;', BM = 'Landroid/graphics/Bitmap;', KH = 'Ljavax/microedition/khronos/opengles/';
export const GL_INTERFACES = ['GL', 'GL10', 'GL10Ext', 'GL11', 'GL11Ext', 'GL11ExtensionPack'].map((n) => `javax.microedition.khronos.opengles.${n}`);

/** GLSL ES 1.00 as PRISM's translator reads it: without its precisions. */
export const essl = (s) => s.replace(/^\s*#version\s+100[^\n]*/m, '').replace(/\bprecision\s+(?:lowp|mediump|highp)\s+\w+\s*;/g, '').replace(/\b(?:lowp|mediump|highp)\b/g, '');

export function glJava(vm, { es, guest, state }) {
  const { define, find } = vm, writes = /^gl(Gen|Get|ReadPixels|Is)/;
  const bytes = (a, from = 0) => new Uint8Array(a.buffer, a.byteOffset + from * a.BYTES_PER_ELEMENT, a.byteLength - from * a.BYTES_PER_ELEMENT), cstr = (s) => guest.string(s);
  const text = (p) => { let s = ''; for (let c; p && (c = guest.get8(p)); p++) s += String.fromCharCode(c); return s; };
  const raw = (name, ...a) => { const f = es[name]; if (!f) throw new Error(`mirage-android: OpenGL ES has no ${name} here`); return f[1](...a.map((v, i) => { const t = f[0][i]; return t === 'i' ? v | 0 : t === 'u' || t === 'p' ? v >>> 0 : v; })); };
  const special = {
    [`glShaderSource(I${S})V`]: (n, s) => { const p = cstr(essl(s)), pp = guest.malloc(4); guest.set32(pp, p); raw('glShaderSource', n, 1, pp, 0); guest.free(pp); },
    [`glGetString(I)${S}`]: (n) => (state.es === 2 ? { 0x1f00: 'MIRAGE', 0x1f01: 'PRISM', 0x1f02: 'OpenGL ES 2.0', 0x8b8c: 'OpenGL ES GLSL ES 1.00', 0x1f03: 'GL_OES_rgb8_rgba8 GL_OES_element_index_uint GL_OES_texture_npot' }[n] ?? null : text(raw('glGetString', n)) || null),
    ...Object.fromEntries(['Shader', 'Program'].map((k) => [`glGet${k}InfoLog(I)${S}`, (n) => { const p = guest.malloc(4096); guest.set8(p, 0); raw(`glGet${k}InfoLog`, n, 4096, 0, p); const s = text(p); guest.free(p); return s; }])),
    ...Object.fromEntries(['Attrib', 'Uniform'].flatMap((k) => { const f = (n, i, size, a, type, b) => { const p = guest.malloc(264); raw(`glGetActive${k}`, n, i, 256, 0, p, p + 4, p + 8); size[a] = guest.get32(p); type[b] = guest.get32(p + 4); const s = text(p + 8); guest.free(p); return s; }; return [[`glGetActive${k}(II[II[II)${S}`, f], [`glGetActive${k}(IILjava/nio/IntBuffer;Ljava/nio/IntBuffer;)${S}`, (n, i, x, y) => f(n, i, x.a, x.pos, y.a, y.pos)]]; })),
    'glGenBuffer()I': () => one('glGenBuffers'), 'glGenTexture()I': () => one('glGenTextures'),
  };
  const one = (name) => { const p = guest.malloc(4); raw(name, 1, p); const v = guest.get32(p); guest.free(p); return v; };
  /** The function a Java method is: its arguments as OpenGL has them, by the method's signature. */
  const bound = (m) => {
    if (special[m.name + m.sig]) return special[m.name + m.sig]; const name = m.name, out = writes.test(name), f = es[name]; if (!f) return null;
    const plan = []; for (let i = 0; i < m.args.length; i++) { const t = m.args[i]; if (t[0] === '[') { plan.push(['array', i, i + 1]); i++; } else plan.push([t === S ? 'string' : t.startsWith('Ljava/nio/') ? 'buffer' : 'value', i]); }
    const kinds = f[0], back = m.ret === 'Z' ? (r) => (r & 255 ? 1 : 0) : m.ret === 'V' ? () => undefined : m.ret === S ? text : (r) => r | 0;
    return (...a) => {
      const lent = [], lend = (u8, copyBack) => { const p = guest.malloc(u8.length || 4); if (u8.length) guest.copyOut(p, u8); lent.push([p, copyBack ? u8 : null]); return p; };
      const words = plan.map(([how, i, j], k) => {
        const v = a[i]; if (how === 'value') return kinds[k] === 'i' ? v | 0 : kinds[k] === 'f' || kinds[k] === 'd' ? v : v >>> 0; if (v === null) return 0;
        if (how === 'string') return cstr(v); if (how === 'array') return lend(bytes(v, a[j]), out);
        return v.ptr ? v.ptr + v.pos * v.size : lend(v.u8.subarray(v.off + v.pos * v.size, v.off + v.lim * v.size), out);
      });
      const r = f[1](...words); for (const [p, u8] of lent) { if (u8) u8.set(guest.copyIn(p, u8.length)); guest.free(p); } return back(r);
    };
  };
  const auto = (table) => (p, m) => { const t = table(); if (!(p in t)) t[p] = bound(m) || (() => { throw new Error(`mirage-android: OpenGL ES has no ${m.name}${m.sig} here`); }); return t; };
  define(GL, { implements: GL_INTERFACES.map((n) => `L${n.replace(/\./g, '/')};`) }); for (const n of ['GL10', 'GL10Ext', 'GL11', 'GL11Ext', 'GL11ExtensionPack']) find(`${KH}${n};`).auto = auto(() => find(GL).proto);
  for (const n of ['GLES10', 'GLES10Ext', 'GLES11', 'GLES11Ext', 'GLES20']) { const c = define(`Landroid/opengl/${n};`); c.auto = auto(() => c.statics); }

  // ---- android.opengl.Matrix: columns first, in the arrays' own places ----
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], take = (a, i, n = 16) => Array.from(a.subarray(i, i + n)), mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[4 * c + r] = a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] + a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3]; return o; };
  const ortho = (l, r, b, t, n, f) => [2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1], frustum = (l, r, b, t, n, f) => [(2 * n) / (r - l), 0, 0, 0, 0, (2 * n) / (t - b), 0, 0, (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1, 0, 0, (-2 * f * n) / (f - n), 0], perspective = (fov, k, n, f) => { const h = Math.tan((fov * Math.PI) / 360) * n; return frustum(-h * k, h * k, -h, h, n, f); };
  const turn = (deg, x, y, z) => { const n = Math.hypot(x, y, z) || 1, a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a), d = 1 - c; x /= n; y /= n; z /= n; return [x * x * d + c, x * y * d + z * s, x * z * d - y * s, 0, x * y * d - z * s, y * y * d + c, y * z * d + x * s, 0, x * z * d + y * s, y * z * d - x * s, z * z * d + c, 0, 0, 0, 0, 1]; };
  const moved = (m, x, y, z) => { for (let i = 0; i < 4; i++) m[12 + i] += m[i] * x + m[4 + i] * y + m[8 + i] * z; return m; }, look = (ex, ey, ez, cx, cy, cz, ux, uy, uz) => { let fx = cx - ex, fy = cy - ey, fz = cz - ez, k = 1 / Math.hypot(fx, fy, fz); fx *= k; fy *= k; fz *= k; let sx = fy * uz - fz * uy, sy = fz * ux - fx * uz, sz = fx * uy - fy * ux; k = 1 / Math.hypot(sx, sy, sz); sx *= k; sy *= k; sz *= k; return moved([sx, sy * fz - sz * fy, -fx, 0, sy, sz * fx - sx * fz, -fy, 0, sz, sx * fy - sy * fx, -fz, 0, 0, 0, 0, 1], -ex, -ey, -ez); };
  const inverse = (m) => { const a = Array.from({ length: 4 }, (_, r) => [m[r], m[4 + r], m[8 + r], m[12 + r], ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]); for (let c = 0; c < 4; c++) { let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r; if (!a[p][c]) return null; [a[c], a[p]] = [a[p], a[c]]; const d = a[c][c]; for (let k = 0; k < 8; k++) a[c][k] /= d; for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; } } const o = []; for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o.push(a[r][4 + c]); return o; };
  const scaled = (m, x, y, z) => m.map((v, i) => (i < 4 ? v * x : i < 8 ? v * y : i < 12 ? v * z : v)), F = 'F';
  define('Landroid/opengl/Matrix;', { methods: { 'static setIdentityM([FI)V': (m, i) => m.set(I(), i), 'static multiplyMM([FI[FI[FI)V': (o, i, a, j, b, k) => o.set(mul(take(a, j), take(b, k)), i), 'static multiplyMV([FI[FI[FI)V': (o, i, m, j, v, k) => { const a = take(m, j), [x, y, z, w] = take(v, k, 4); for (let r = 0; r < 4; r++) o[i + r] = a[r] * x + a[4 + r] * y + a[8 + r] * z + a[12 + r] * w; }, 'static orthoM([FIFFFFFF)V': (m, i, ...a) => m.set(ortho(...a), i), 'static frustumM([FIFFFFFF)V': (m, i, ...a) => m.set(frustum(...a), i), 'static perspectiveM([FIFFFF)V': (m, i, ...a) => m.set(perspective(...a), i), [`static setLookAtM([FI${F.repeat(9)})V`]: (m, i, ...a) => m.set(look(...a), i), 'static translateM([FIFFF)V': (m, i, x, y, z) => m.set(moved(take(m, i), x, y, z), i), 'static translateM([FI[FIFFF)V': (o, i, m, j, x, y, z) => o.set(moved(take(m, j), x, y, z), i), 'static scaleM([FIFFF)V': (m, i, x, y, z) => m.set(scaled(take(m, i), x, y, z), i), 'static scaleM([FI[FIFFF)V': (o, i, m, j, x, y, z) => o.set(scaled(take(m, j), x, y, z), i), 'static rotateM([FIFFFF)V': (m, i, ...a) => m.set(mul(take(m, i), turn(...a)), i), 'static rotateM([FI[FIFFFF)V': (o, i, m, j, ...a) => o.set(mul(take(m, j), turn(...a)), i), 'static setRotateM([FIFFFF)V': (m, i, ...a) => m.set(turn(...a), i), 'static invertM([FI[FI)Z': (o, i, m, j) => { const r = inverse(take(m, j)); if (r) o.set(r, i); return !!r; }, 'static transposeM([FI[FI)V': (o, i, m, j) => { const a = take(m, j); for (let k = 0; k < 16; k++) o[i + k] = a[((k & 3) << 2) | (k >> 2)]; }, 'static length(FFF)F': (...a) => Math.fround(Math.hypot(...a)) } });
  const times = (m) => { const p = guest.malloc(64); m.forEach((v, i) => guest.setf32(p + 4 * i, v)); raw('glMultMatrixf', p); guest.free(p); }, G10 = `${KH}GL10;`;
  define('Landroid/opengl/GLU;', { methods: { [`static gluOrtho2D(${G10}FFFF)V`]: (g, l, r, b, t) => times(ortho(l, r, b, t, -1, 1)), [`static gluPerspective(${G10}FFFF)V`]: (g, ...a) => times(perspective(...a)), [`static gluLookAt(${G10}${F.repeat(9)})V`]: (g, ...a) => times(look(...a)), [`static gluErrorString(I)${S}`]: (n) => ({ 0: 'no error', 0x500: 'invalid enum', 0x501: 'invalid value', 0x502: 'invalid operation' })[n] ?? null } });
  // A picture as a texture: its colours by their opacity, as Android's bitmaps have them.
  const texels = (b) => { const { width: w, height: h } = b.canvas, d = new Uint8Array(b.canvas.getContext('2d').getImageData(0, 0, w, h).data.buffer); for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a < 255) for (let k = 0; k < 3; k++) d[i + k] = Math.round((d[i + k] * a) / 255); } const p = guest.malloc(d.length); guest.copyOut(p, d); return [w, h, p]; };
  define('Landroid/opengl/GLUtils;', { methods: { [`static texImage2D(II${BM}I)V`]: (t, l, b) => { const [w, h, p] = texels(b); raw('glTexImage2D', t, l, 0x1908, w, h, 0, 0x1908, 0x1401, p); guest.free(p); }, [`static texImage2D(III${BM}I)V`]: (t, l, f, b) => { const [w, h, p] = texels(b); raw('glTexImage2D', t, l, 0x1908, w, h, 0, 0x1908, 0x1401, p); guest.free(p); }, [`static texSubImage2D(IIII${BM})V`]: (t, l, x, y, b) => { const [w, h, p] = texels(b); raw('glTexSubImage2D', t, l, x, y, w, h, 0x1908, 0x1401, p); guest.free(p); }, [`static getInternalFormat(${BM})I`]: () => 0x1908, [`static getEGLErrorString(I)${S}`]: (n) => `0x${n.toString(16)}` } });
}
