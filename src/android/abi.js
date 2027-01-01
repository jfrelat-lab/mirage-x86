// abi.js — what an Android library's processor leaves to its C compiler: how `...` and a va_list pass their arguments,
// how a double or a jlong is answered, a pointer's size. jni.js and bionic.js read through it, i386's or x86-64's.

export const long64 = (x, p) => BigInt.asIntN(64, (BigInt(x.r32(p + 4) >>> 0) << 32n) | BigInt(x.r32(p) >>> 0));
/** An array of jvalue, eight bytes each, the A forms' on both ABIs: a cursor whose i, l, d and f read the next one as an int, a jlong, a double, a float. */
export const jvalues = (x, p) => { const at = () => (p += 8) - 8; return { i: () => x.r32(at()) | 0, l: () => long64(x, at()), d: () => x.f64(at()), f: () => x.f32(at()) }; };

/**
 * How the library's processor passes what C's `...` and va_list leave to it (JNI's Call*Method, printf). rest(x, n): a cursor
 * over the arguments after `n` named ones (the trap's, at its stub). i386: on the stack after them, a va_list a pointer to them, each int four bytes, a jlong or a double (a float made one) eight; a double
 * answered on the x87 stack, a jlong in EDX:EAX; the tables' entries four bytes.
 */
export const ABI32 = {
  word: 4,
  rest: (x, n) => ABI32.list(x, (x.cpu.reg[4] >>> 0) + 4 + 4 * n),
  list: (x, p) => { const at = (n) => (p += n) - n; return { i: () => x.r32(at(4)) | 0, l: () => long64(x, at(8)), d: () => x.f64(at(8)), f: () => x.f64(at(8)) }; },
  real: (t, r) => ({ st0: r }),
  long: (r) => { const v = BigInt(r); return { eax: Number(BigInt.asUintN(32, v)), edx: Number(BigInt.asIntN(64, v) >> 32n) }; },
  J: ['pi', (v, hi) => (BigInt(hi) << 32n) | BigInt(v)],       // a jlong argument: its two halves
  // What format.js's printf reads: an address on i386, after `n` named arguments or a va_list's.
  printf: (x, n) => (x.cpu.reg[4] >>> 0) + 4 + 4 * n, vprintf: (x, ap) => ap,
};
const INT = [7, 6, 2, 10, 8, 9];                              // RDI RSI RDX R10 (the caller's RCX: the stub moves it) R8 R9
/**
 * x86-64 (System V AMD64): the `...` arguments in the registers the `n` named integers (and `nf` named doubles) leave
 * (of RDI RSI RDX RCX R8 R9, a double in XMM0-7), then the stack's 8-byte slots; a va_list the structure va_start fills (gp_offset, fp_offset, overflow_arg_area,
 * reg_save_area), read as va_arg does and left where it reads next; a double or a float answered in XMM0, a jlong in RAX
 * (a BigInt, elfso64's installHLE64 puts it whole); the tables' entries eight bytes. Addresses are below 4 GiB (linux64).
 */
export const ABI64 = {
  word: 8,
  rest: (x, n, nf = 0) => {
    const c = x.cpu64; let gi = n, fi = nf, sp = c.get64(4) + 8 * (1 + Math.max(0, n - 6));
    const stack = () => (sp += 8) - 8, reg = () => INT[gi++];
    return { i: () => (gi < 6 ? c.rl[reg()] : x.r32(stack())) | 0, l: () => { if (gi >= 6) return long64(x, stack()); const r = reg(); return BigInt.asIntN(64, (BigInt(c.rh[r] >>> 0) << 32n) | BigInt(c.rl[r] >>> 0)); }, d: () => (fi < 8 ? c.xf64[2 * fi++] : x.f64(stack())), get f() { return this.d; } };
  },
  list: (x, p) => {
    const next = (gp) => {
      const off = x.r32(p + (gp ? 0 : 4)), end = gp ? 48 : 176;
      if (off < end) { x.w32(p + (gp ? 0 : 4), off + (gp ? 8 : 16)); return x.r32(p + 16) + off; }
      const o = x.r32(p + 8); x.w32(p + 8, o + 8); return o;
    };
    return { i: () => x.r32(next(true)) | 0, l: () => long64(x, next(true)), d: () => x.f64(next(false)), get f() { return this.d; } };
  },
  real: (t, r) => (t === 'F' ? { xmmf: r } : { xmm: r }),
  long: (r) => BigInt.asIntN(64, BigInt(r)),
  J: ['q', (v) => v],
  printf: (x, n) => ABI64.rest(x, n), vprintf: (x, ap) => ABI64.list(x, ap),
};
