// sm4.js — Shader Model 4 bytecode (a DXBC container's SHDR or SHEX chunk) as GLSL ES 3.00, for the Direct3D 11
// device on WebGL2 (src/win32/d3d11gl.js). Vertex and pixel shaders; the instructions of Shader Model 4.0 and those
// of 5.0 that need nothing WebGL2 has not.
//
// The bytecode's registers have no type: each instruction reads them as floats, signed or unsigned integers. A
// temporary is so a uvec4 here, its bits, read through uintBitsToFloat where a float is meant (a bit cast, no work on
// a GPU); an integer kept in a float could be a NaN or a denormal, which a GPU may change. The token layouts and
// opcode numbers are d3d10tokenizedprogramformat.hpp's and d3d11tokenizedprogramformat.hpp's.
//
// Direct3D's conventions into OpenGL's: a picture's first row is its top one, in a texture drawn into as in one
// uploaded, so that the vertical clip coordinate is negated (the device turns its picture over when it presents, and
// the winding with it), and the depth goes from 0..w to -w..w.

const T = { TEMP: 0, INPUT: 1, OUTPUT: 2, XTEMP: 3, IMM32: 4, SAMPLER: 6, RESOURCE: 7, CB: 8, ICB: 9, ODEPTH: 12, NULL: 13, ODEPTH_GE: 38, ODEPTH_LE: 39 };
const XYZW = 'xyzw';
const NAMES = ('add and break breakc call callc case continue continuec cut default deriv_rtx deriv_rty discard div dp2 dp3 dp4 else ' +
  'emit emitthencut endif endloop endswitch eq exp frc ftoi ftou ge iadd if ieq ige ilt imad imax imin imul ine ineg ishl ishr ' +
  'itof label ld ld_ms log loop lt mad min max customdata mov movc mul ne nop not or resinfo ret retc round_ne round_ni round_pi ' +
  'round_z rsq sample sample_c sample_c_lz sample_l sample_d sample_b sqrt switch sincos udiv ult uge umul umad umax umin ushr ' +
  'utof xor dcl_resource dcl_constant_buffer dcl_sampler dcl_index_range dcl_gs_output dcl_gs_input dcl_max_output dcl_input ' +
  'dcl_input_sgv dcl_input_siv dcl_input_ps dcl_input_ps_sgv dcl_input_ps_siv dcl_output dcl_output_sgv dcl_output_siv dcl_temps ' +
  'dcl_indexable_temp dcl_global_flags reserved lod gather4 sample_pos sample_info').split(' ');
Object.assign(NAMES, { 122: 'deriv_rtx', 123: 'deriv_rtx', 124: 'deriv_rty', 125: 'deriv_rty', 129: 'rcp', 142: 'swapc' });
// A resource's dimension: GLSL's sampler, its coordinates, those a texel offset has.
const DIMS = { 2: ['2D', 1, 1], 3: ['2D', 2, 2], 5: ['3D', 3, 3], 6: ['Cube', 3, 0], 7: ['2DArray', 2, 1], 8: ['2DArray', 3, 2] };

/** The instructions of a SHDR or SHEX chunk: { type: 'ps' | 'vs' | ..., code: [{ op, t, args, extra, offset }] }. */
export function decodeSM4(bytes) {
  const n = bytes.length >> 2, w = new Uint32Array(n), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < n; i++) w[i] = dv.getUint32(4 * i, true);
  const end = Math.min(n, w[1]), code = [];
  let p = 2;
  const operand = () => {
    const t = w[p++], comps = t & 3, a = { type: t >>> 12 & 255, comps, sel: null, mask: 15, neg: false, abs: false, idx: [] };
    if (comps === 2) {
      const mode = t >>> 2 & 3;
      if (mode === 0) a.mask = t >>> 4 & 15;
      else if (mode === 1) a.sel = [4, 6, 8, 10].map((s) => t >>> s & 3);
      else { const c = t >>> 4 & 3; a.sel = [c, c, c, c]; }
    } else { a.mask = 1; a.sel = [0, 0, 0, 0]; }
    for (let e = t; e >>> 31;) { e = w[p++]; if ((e & 63) === 1) { const m = e >>> 6 & 255; a.neg = !!(m & 1); a.abs = !!(m & 2); } }
    if (a.type === T.IMM32) { a.imm = comps === 2 ? [w[p], w[p + 1], w[p + 2], w[p + 3]] : [w[p], w[p], w[p], w[p]]; p += comps === 2 ? 4 : 1; if (!a.sel || comps === 2) a.sel = [0, 1, 2, 3]; }
    const dim = t >>> 20 & 3;
    for (let i = 0; i < dim; i++) {
      const repr = t >>> (22 + 3 * i) & 7; let imm = 0, rel = null;
      if (repr === 0 || repr === 3) imm = w[p++]; else if (repr === 1 || repr === 4) { p++; imm = w[p++]; }
      if (repr >= 2) rel = operand();
      a.idx.push({ imm, rel });
    }
    return a;
  };
  while (p < end) {
    const at = p, t = w[p], id = t & 0x7ff, op = NAMES[id];
    if (id === 53) {                                                    // custom data: the immediate constant buffer (3)
      const len = w[p + 1]; if ((t >>> 11) === 3) code.push({ op: 'icb', t, args: [], data: Array.from(w.subarray(p + 2, p + len)) });
      p += Math.max(2, len); continue;
    }
    const next = at + (t >>> 24 & 127); p++;
    let offset = null;
    for (let e = t; e >>> 31;) { e = w[p++]; if ((e & 63) === 1) { const s = (k) => (e >>> k & 15) << 28 >> 28; offset = [s(9), s(13), s(17)]; } }
    const i = { op: op || `opcode ${id}`, t, args: [], extra: [], offset };
    if (/^dcl_(temps|indexable_temp|global_flags|gs_|max_)/.test(i.op) || !op) while (p < next) i.extra.push(w[p++]);
    else {
      const dcl = i.op.startsWith('dcl_');
      while (p < next && !(dcl && i.args.length)) i.args.push(operand());
      while (p < next) i.extra.push(w[p++]);
    }
    if (next <= at) throw new Error('sm4: an instruction of no length');
    p = next; code.push(i);
  }
  return { type: ['ps', 'vs', 'gs', 'hs', 'ds', 'cs'][w[0] >>> 16] || '?', version: `${w[0] >>> 4 & 15}.${w[0] & 15}`, code };
}

/** What a shader declares: its constant buffers and their sizes, its textures, its inputs and outputs. */
export function reflectSM4(prog) {
  const r = { cbs: new Map(), res: new Map(), cmp: new Set(), inputs: new Map(), outputs: new Map(), temps: 0, xtemps: new Map(), icb: null, depth: false, pairs: new Map() };
  for (const i of prog.code) {
    const a = i.args[0];
    if (i.op === 'dcl_constant_buffer') r.cbs.set(a.idx[0].imm, Math.max(1, a.idx[1].imm));
    else if (i.op === 'dcl_resource') r.res.set(a.idx[0].imm, { dim: i.t >>> 11 & 31, ret: i.extra[0] & 15 });
    else if (i.op === 'dcl_sampler') { if (i.t >>> 11 & 15) r.cmp.add(a.idx[0].imm); }
    else if (i.op.startsWith('dcl_input')) {
      const k = a.idx.length ? a.idx[a.idx.length - 1].imm : -1, sys = /_s[gi]v$/.test(i.op) ? i.extra[0] & 0xffff : 0;
      const had = r.inputs.get(k) || { mask: 0, interp: 0, sys: [] }; had.mask |= a.mask;
      if (i.op.startsWith('dcl_input_ps')) had.interp = i.t >>> 11 & 15;
      if (sys) had.sys.push({ sys, mask: a.mask }); r.inputs.set(k, had);
    } else if (i.op.startsWith('dcl_output')) {
      if (a.type === T.OUTPUT) { const k = a.idx[0].imm, had = r.outputs.get(k) || { mask: 0, sys: [] }; had.mask |= a.mask; if (i.op !== 'dcl_output') had.sys.push({ sys: i.extra[0] & 0xffff, mask: a.mask }); r.outputs.set(k, had); }
      else if (a.type === T.ODEPTH || a.type === T.ODEPTH_GE || a.type === T.ODEPTH_LE) r.depth = true;
    } else if (i.op === 'dcl_temps') r.temps = i.extra[0];
    else if (i.op === 'dcl_indexable_temp') r.xtemps.set(i.extra[0], i.extra[1]);
    else if (i.op === 'icb') r.icb = i.data;
    else if (/^(sample|lod|gather4|ld$|resinfo)/.test(i.op)) {
      // OpenGL's samplers are a texture with its sampler: each pair the code uses is one (-1: read without a sampler).
      const res = i.args.find((o) => o.type === T.RESOURCE), smp = i.args.find((o) => o.type === T.SAMPLER);
      if (res) { const tx = res.idx[0].imm, s = smp ? smp.idx[0].imm : -1; r.pairs.set(`${tx}_${s < 0 ? 'x' : s}`, { tex: tx, smp: s, cmp: /^sample_c/.test(i.op) }); }
    }
  }
  return r;
}

const VEC = { f: ['float', 'vec2', 'vec3', 'vec4'], i: ['int', 'ivec2', 'ivec3', 'ivec4'], u: ['uint', 'uvec2', 'uvec3', 'uvec4'] };
const ty = (t, n) => VEC[t][n - 1];
const fl = new Float32Array(1), flu = new Uint32Array(fl.buffer);
const lit = (bits, t) => {
  if (t === 'u') return `${bits >>> 0}u`;
  if (t === 'i') return (bits | 0) === -2147483648 ? '(-2147483647 - 1)' : `${bits | 0}`;
  flu[0] = bits; const v = fl[0];
  if (!Number.isFinite(v) || (v !== 0 && Math.abs(v) < 1.2e-38) || Object.is(v, -0)) return `uintBitsToFloat(${bits >>> 0}u)`;
  const s = String(v); return /[.e]/.test(s) ? s : `${s}.0`;
};
const cast = (e, from, to, n) => (from === to ? e : from === 'f' ? (to === 'u' ? `floatBitsToUint(${e})` : `floatBitsToInt(${e})`)
  : to === 'f' ? (from === 'u' ? `uintBitsToFloat(${e})` : `intBitsToFloat(${e})`) : `${ty(to, n)}(${e})`);

/**
 * GLSL for a shader. `link`: a vertex shader's { flat: Set of output registers its pixel shader takes unchanged, attr:
 * Map(register -> { type: 'f' | 'i' | 'u', bgra }) }; a pixel shader's { from: Map of the vertex shader's outputs,
 * out: Map(output -> type) }. Returns { glsl, refl }.
 */
export function glslOfSM4(prog, refl, link = {}) {
  const vs = prog.type === 'vs', L = [], body = [], flat = link.flat || new Set();
  if (!vs && prog.type !== 'ps') throw new Error(`sm4: a ${prog.type} shader is not drawn`);
  const head = (s) => L.push(s);
  head('#version 300 es\nprecision highp float;\nprecision highp int;');
  const reg = new Map();                                                // a variable's own type, where it is not 'u'
  for (const [n, size] of refl.cbs) head(`layout(std140) uniform ${vs ? 'V' : 'P'}cb${n} { uvec4 ${vs ? 'V' : 'P'}c${n}[${size}]; };`);
  if (refl.icb) head(`const uvec4 icb[${refl.icb.length >> 2}] = uvec4[${refl.icb.length >> 2}](${Array.from({ length: refl.icb.length >> 2 }, (_, i) => `uvec4(${refl.icb.slice(4 * i, 4 * i + 4).map((v) => `${v}u`).join(', ')})`).join(', ')});`);
  const texType = (tx) => ({ 3: 'i', 4: 'u' })[refl.res.get(tx)?.ret] || 'f';
  for (const [key, q] of refl.pairs) {
    const d = DIMS[refl.res.get(q.tex)?.dim]; if (!d) throw new Error(`sm4: a resource of dimension ${refl.res.get(q.tex)?.dim} is not drawn yet`);
    const t = texType(q.tex); head(`uniform highp ${t === 'f' ? '' : t}sampler${d[0]}${q.cmp ? 'Shadow' : ''} ${vs ? 'V' : 'P'}t${key};`);
  }
  const start = [], done = [];
  for (const [k, d] of refl.inputs) {
    if (k < 0) continue;
    if (vs) {
      const at = link.attr?.get(k) || { type: 'f' }, only = d.sys.length && !(d.mask & ~d.sys.reduce((m, s) => m | s.mask, 0));
      head(`uvec4 v${k};`);
      if (!only) { head(`layout(location = ${k}) in ${ty(at.type, 4)} a${k};`); start.push(`v${k} = ${cast(at.bgra ? `a${k}.zyxw` : `a${k}`, at.type, 'u', 4)};`); }
      for (const s of d.sys) start.push(`v${k}.${XYZW[Math.log2(s.mask & -s.mask)]} = uint(${s.sys === 6 ? 'gl_VertexID' : s.sys === 8 ? 'gl_InstanceID' : '0'});`);
      continue;
    }
    const sys = d.sys.find((s) => s.sys === 1), face = d.sys.find((s) => s.sys === 9);
    if (sys) { head(`vec4 v${k};`); reg.set(`v${k}`, 'f'); start.push(`v${k} = vec4(gl_FragCoord.xyz, 1.0 / gl_FragCoord.w);`); continue; }
    const from = link.from?.get(k);
    if (face || !from) { head(`uvec4 v${k};`); start.push(`v${k} = uvec4(0u);`); if (face) start.push(`v${k}.${XYZW[Math.log2(face.mask & -face.mask)]} = gl_FrontFacing ? 0xffffffffu : 0u;`); continue; }
    if (d.interp === 1) head(`flat in uvec4 l${k};\n#define v${k} l${k}`);
    else { head(`${d.interp === 3 || d.interp === 5 ? 'centroid ' : ''}in vec4 l${k};\n#define v${k} l${k}`); reg.set(`v${k}`, 'f'); }
  }
  for (const [k, d] of refl.outputs) {
    head(`uvec4 o${k};`); start.push(`o${k} = uvec4(0u);`);
    if (vs) {
      if (d.sys.some((s) => s.sys === 1)) { done.push(`gl_Position = uintBitsToFloat(o${k}); gl_Position.y = -gl_Position.y; gl_Position.z = 2.0 * gl_Position.z - gl_Position.w;`); continue; }
      if (flat.has(k)) { head(`flat out uvec4 l${k};`); done.push(`l${k} = o${k};`); }
      else { head(`${link.centroid?.has(k) ? 'centroid ' : ''}out vec4 l${k};`); done.push(`l${k} = uintBitsToFloat(o${k});`); }
    } else { const t = link.out?.get(k) || 'f'; head(`layout(location = ${k}) out ${ty(t, 4)} q${k};`); done.push(`q${k} = ${cast(`o${k}`, 'u', t, 4)};`); }
  }
  if (refl.depth) { head('uint oD;'); start.push('oD = 0u;'); done.push('gl_FragDepth = uintBitsToFloat(oD);'); }
  for (let i = 0; i < refl.temps; i++) head(`uvec4 r${i};`);
  for (const [k, n] of refl.xtemps) head(`uvec4 x${k}[${n}];`);

  const index = (i) => (i.rel ? `(int(${src(i.rel, 'u', [0])}) + ${i.imm})` : `${i.imm}`);
  const base = (a) => {
    switch (a.type) {
      case T.TEMP: return `r${a.idx[0].imm}`;
      case T.XTEMP: return `x${a.idx[0].imm}[${index(a.idx[1])}]`;
      case T.INPUT: if (a.idx[a.idx.length - 1].rel) throw new Error('sm4: an input register by a computed number is not drawn yet'); return `v${a.idx[a.idx.length - 1].imm}`;
      case T.OUTPUT: return `o${a.idx[0].imm}`;
      case T.CB: return `${vs ? 'V' : 'P'}c${a.idx[0].imm}[${index(a.idx[1])}]`;
      case T.ICB: return `icb[${index(a.idx[0])}]`;
      default: throw new Error(`sm4: an operand of type ${a.type} is not drawn yet`);
    }
  };
  // An operand as a value of type `t`, one component for each of `comps` (positions the swizzle is applied to).
  const src = (a, t, comps) => {
    const n = comps.length; let e;
    if (a.type === T.IMM32) { const v = comps.map((c) => lit(a.imm[a.sel[c]], t)); e = v.every((k) => k === v[0]) ? (n === 1 ? v[0] : `${ty(t, n)}(${v[0]})`) : `${ty(t, n)}(${v.join(', ')})`; } else {
      const b = base(a), sw = comps.map((c) => XYZW[a.sel ? a.sel[c] : c]).join('');
      e = cast(sw === 'xyzw' ? b : `${b}.${sw}`, reg.get(b) || 'u', t, n);
    }
    if (a.abs) e = `abs(${e})`;
    if (a.neg) e = t === 'u' ? `(0u - ${e})` : `(-${e})`;
    return e;
  };
  // The bits of an operand moved as they are; its sign or absolute value, those of a float.
  const bits = (a, comps) => (a.neg || a.abs ? cast(src(a, 'f', comps), 'f', 'u', comps.length) : src(a, 'u', comps));
  const maskOf = (a) => [0, 1, 2, 3].filter((c) => a.mask >> c & 1);
  const put = (a, t, e, n, sat) => {
    if (a.type === T.NULL) return;
    if (sat) e = `clamp(${e}, 0.0, 1.0)`;
    if ([T.ODEPTH, T.ODEPTH_GE, T.ODEPTH_LE].includes(a.type)) { body.push(`oD = ${cast(e, t, 'u', 1)};`); return; }
    const m = maskOf(a); body.push(`${base(a)}${m.length === 4 ? '' : `.${m.map((c) => XYZW[c]).join('')}`} = ${cast(e, t, 'u', n)};`);
  };
  const bool = (e, n) => (n === 1 ? `(${e} ? 0xffffffffu : 0u)` : `(${ty('u', n)}(${e}) * 0xffffffffu)`);
  const rel = (n, a, b, f, o) => bool(n === 1 ? `(${a} ${o} ${b})` : `${f}(${a}, ${b})`, n);
  const F1 = { exp: 'exp2', log: 'log2', frc: 'fract', sqrt: 'sqrt', rsq: 'inversesqrt', round_ne: 'roundEven', round_ni: 'floor', round_pi: 'ceil', round_z: 'trunc', deriv_rtx: 'dFdx', deriv_rty: 'dFdy' };
  const CMP = { eq: ['f', 'equal', '=='], ne: ['f', 'notEqual', '!='], lt: ['f', 'lessThan', '<'], ge: ['f', 'greaterThanEqual', '>='], ieq: ['i', 'equal', '=='], ine: ['i', 'notEqual', '!='],
    ilt: ['i', 'lessThan', '<'], ige: ['i', 'greaterThanEqual', '>='], ult: ['u', 'lessThan', '<'], uge: ['u', 'greaterThanEqual', '>='] };
  const BIN = { add: ['f', '+'], mul: ['f', '*'], div: ['f', '/'], iadd: ['i', '+'], and: ['u', '&'], or: ['u', '|'], xor: ['u', '^'] };
  const FN2 = { min: ['f', 'min'], max: ['f', 'max'], imin: ['i', 'min'], imax: ['i', 'max'], umin: ['u', 'min'], umax: ['u', 'max'] };
  let tmp = 0;
  const cond = (i, a) => `${src(a, 'u', [0])} ${i.t >>> 18 & 1 ? '!=' : '=='} 0u`;
  for (const i of prog.code) {
    const { op, args } = i, d = args[0], sat = !!(i.t >>> 13 & 1);
    if (op.startsWith('dcl_') || op === 'icb' || op === 'nop' || op === 'label') continue;
    if (op === 'if') { body.push(`if (${cond(i, d)}) {`); continue; }
    if (op === 'else') { body.push('} else {'); continue; }
    if (op === 'endif' || op === 'endloop' || op === 'endswitch') { body.push('}'); continue; }
    if (op === 'loop') { body.push('while (true) {'); continue; }
    if (op === 'break' || op === 'continue') { body.push(`${op};`); continue; }
    if (op === 'breakc' || op === 'continuec') { body.push(`if (${cond(i, d)}) ${op.slice(0, -1)};`); continue; }
    if (op === 'ret') { body.push('return;'); continue; }
    if (op === 'retc') { body.push(`if (${cond(i, d)}) return;`); continue; }
    if (op === 'discard') { body.push(`if (${cond(i, d)}) discard;`); continue; }
    if (op === 'switch') { body.push(`switch (${src(d, 'i', [0])}) {`); continue; }
    if (op === 'case') { body.push(`case ${d.imm[0] | 0}:`); continue; }
    if (op === 'default') { body.push('default:'); continue; }
    const m = d && d.type !== T.NULL ? maskOf(d) : [0], n = m.length, s = (k, t) => src(args[k], t, m);
    if (op === 'mov') { if (sat) put(d, 'f', s(1, 'f'), n, true); else put(d, 'u', bits(args[1], m), n); continue; }
    if (op === 'movc') {
      const v = `t${tmp++}`; body.push(`${ty('u', n)} ${v} = ${n === 1 ? `(${s(1, 'u')} != 0u ? 0xffffffffu : 0u)` : `${ty('u', n)}(notEqual(${s(1, 'u')}, ${ty('u', n)}(0u))) * 0xffffffffu`};`);
      const e = `((${bits(args[2], m)} & ${v}) | (${bits(args[3], m)} & ~${v}))`; if (sat) put(d, 'f', cast(e, 'u', 'f', n), n, true); else put(d, 'u', e, n); continue;
    }
    if (F1[op]) { put(d, 'f', `${F1[op]}(${s(1, 'f')})`, n, sat); continue; }
    if (op === 'rcp') { put(d, 'f', `(1.0 / ${s(1, 'f')})`, n, sat); continue; }
    if (CMP[op]) { const [t, f, o] = CMP[op]; put(d, 'u', rel(n, s(1, t), s(2, t), f, o), n); continue; }
    if (BIN[op]) { const [t, o] = BIN[op]; put(d, t, `(${s(1, t)} ${o} ${s(2, t)})`, n, sat); continue; }
    if (FN2[op]) { const [t, f] = FN2[op]; put(d, t, `${f}(${s(1, t)}, ${s(2, t)})`, n, sat); continue; }
    if (op === 'mad') { put(d, 'f', `(${s(1, 'f')} * ${s(2, 'f')} + ${s(3, 'f')})`, n, sat); continue; }
    if (op === 'imad' || op === 'umad') { put(d, 'i', `(${s(1, 'i')} * ${s(2, 'i')} + ${s(3, 'i')})`, n); continue; }
    if (op === 'dp2' || op === 'dp3' || op === 'dp4') {
      const c = [0, 1, 2, 3].slice(0, +op[2]), e = `dot(${src(args[1], 'f', c)}, ${src(args[2], 'f', c)})`;
      put(d, 'f', n === 1 ? e : `${ty('f', n)}(${e})`, n, sat); continue;
    }
    if (op === 'ineg') { put(d, 'i', `(-${s(1, 'i')})`, n); continue; }
    if (op === 'not') { put(d, 'u', `(~${s(1, 'u')})`, n); continue; }
    if (op === 'ishl' || op === 'ushr') { put(d, 'u', `(${s(1, 'u')} ${op === 'ishl' ? '<<' : '>>'} (${s(2, 'u')} & 31u))`, n); continue; }
    if (op === 'ishr') { put(d, 'i', `(${s(1, 'i')} >> (${s(2, 'i')} & 31))`, n); continue; }
    if (op === 'itof') { put(d, 'f', `${ty('f', n)}(${s(1, 'i')})`, n, sat); continue; }
    if (op === 'utof') { put(d, 'f', `${ty('f', n)}(${s(1, 'u')})`, n, sat); continue; }
    if (op === 'ftoi') { put(d, 'i', `${ty('i', n)}(clamp(${s(1, 'f')}, -2147483648.0, 2147483520.0))`, n); continue; }
    if (op === 'ftou') { put(d, 'u', `${ty('u', n)}(clamp(${s(1, 'f')}, 0.0, 4294967040.0))`, n); continue; }
    // Two results, either of them null: read first, written after.
    if (op === 'sincos' || op === 'udiv' || op === 'imul' || op === 'umul' || op === 'swapc') {
      const two = [];
      args.slice(0, 2).forEach((dd, k) => {
        if (dd.type === T.NULL) return;
        const c = maskOf(dd), v = `t${tmp++}`, g = (q, t) => src(args[q], t, c), nn = c.length;
        let e, t = 'u';
        if (op === 'sincos') { t = 'f'; e = `${k ? 'cos' : 'sin'}(${g(2, 'f')})`; }
        else if (op === 'udiv') { const by = g(3, 'u'), z = nn === 1 ? `(${by} == 0u ? 1u : 0u)` : `${ty('u', nn)}(equal(${by}, ${ty('u', nn)}(0u)))`; e = `((${g(2, 'u')} ${k ? '%' : '/'} (${by} | ${z})) | (${z} * 0xffffffffu))`; }
        else if (op === 'swapc') { const z = nn === 1 ? `(${g(2, 'u')} != 0u ? 0xffffffffu : 0u)` : `(${ty('u', nn)}(notEqual(${g(2, 'u')}, ${ty('u', nn)}(0u))) * 0xffffffffu)`; e = `((${g(k ? 3 : 4, 'u')} & ${z}) | (${g(k ? 4 : 3, 'u')} & ~${z}))`; }
        else { if (!k) throw new Error(`sm4: ${op}'s high half is not drawn yet`); e = `(${g(2, 'u')} * ${g(3, 'u')})`; }
        body.push(`${ty(t, nn)} ${v} = ${e};`); two.push([dd, t, v, nn]);
      });
      for (const [dd, t, v, nn] of two) put(dd, t, v, nn, sat && t === 'f');
      continue;
    }
    const res = args.find((o) => o.type === T.RESOURCE);
    if (res) {
      const smp = args.find((o) => o.type === T.SAMPLER), tx = res.idx[0].imm, r = refl.res.get(tx), [, nc, no] = DIMS[r.dim], t = texType(tx);
      const name = `${vs ? 'V' : 'P'}t${tx}_${smp ? smp.idx[0].imm : 'x'}`, one = r.dim === 2 || r.dim === 7;    // a 1D texture: a 2D one a texel high
      const pick = (e) => { const c = m.map((k) => XYZW[res.sel ? res.sel[k] : k]).join(''); put(d, t, `${e}.${c}`, n, sat && t === 'f'); };
      const vec = (a, ty_) => { const c = src(a, ty_, [0, 1, 2].slice(0, nc)); if (!one) return c; const mid = ty_ === 'f' ? '0.5' : '0'; return r.dim === 2 ? `${ty(ty_, 2)}(${c}, ${mid})` : `${ty(ty_, 3)}(${c}.x, ${mid}, ${c}.y)`; };
      const offN = one ? 2 : no, off = i.offset && no && i.offset.some(Boolean) ? `, ${ty('i', offN)}(${one ? `${i.offset[0]}, 0` : i.offset.slice(0, no).join(', ')})` : '', O = off ? 'Offset' : '';
      if (op === 'ld') { pick(`texelFetch${O}(${name}, ${vec(args[1], 'i')}, ${src(args[1], 'i', [3])}${off})`); continue; }
      if (op === 'resinfo') {
        const size = nc === 3 || one && r.dim === 7 ? 3 : 2, how = i.t >>> 11 & 3, e = `ivec4(textureSize(${name}, ${src(args[1], 'i', [0])}), ${size === 3 ? '' : '0, '}1)`;
        const c = m.map((k) => XYZW[res.sel ? res.sel[k] : k]).join('');
        if (how === 2) put(d, 'i', `${e}.${c}`, n); else put(d, 'f', how === 1 ? `(1.0 / vec4(${e})).${c}` : `vec4(${e}).${c}`, n); continue;
      }
      if (op === 'sample_c' || op === 'sample_c_lz') {
        const at = args[1], ref = src(args[4], 'f', [0]), full = `${ty('f', nc + 1)}(${src(at, 'f', [0, 1, 2].slice(0, nc))}, ${ref})`, g = nc === 3 && r.dim === 6 ? 'vec3(0.0)' : 'vec2(0.0)';
        const e = op === 'sample_c' && !vs ? `texture${O}(${name}, ${full}${off})` : nc === 2 ? `textureLod${O}(${name}, ${full}, 0.0${off})` : `textureGrad(${name}, ${full}, ${g}, ${g})`;
        put(d, 'f', n === 1 ? e : `${ty('f', n)}(${e})`, n, sat); continue;
      }
      if (op === 'sample') { pick(vs ? `textureLod${O}(${name}, ${vec(args[1], 'f')}, 0.0${off})` : `texture${O}(${name}, ${vec(args[1], 'f')}${off})`); continue; }
      if (op === 'sample_b') { pick(`texture${O}(${name}, ${vec(args[1], 'f')}${off}, ${src(args[4], 'f', [0])})`); continue; }
      if (op === 'sample_l') { pick(`textureLod${O}(${name}, ${vec(args[1], 'f')}, ${src(args[4], 'f', [0])}${off})`); continue; }
      if (op === 'sample_d') { const g = (k) => (one ? `vec2(${src(args[k], 'f', [0])}, 0.0)` : src(args[k], 'f', [0, 1, 2].slice(0, r.dim === 8 ? 2 : nc))); pick(`textureGrad${O}(${name}, ${vec(args[1], 'f')}, ${g(4)}, ${g(5)}${off})`); continue; }
    }
    throw new Error(`sm4: ${op} is not drawn yet`);
  }
  const glsl = `${L.join('\n')}\nvoid body() {\n${body.join('\n')}\n}\nvoid main() {\n${start.join('\n')}\nbody();\n${done.join('\n')}\n}\n`;
  return { glsl, refl };
}
