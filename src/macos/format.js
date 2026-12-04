// macos/format.js — C's printf conversions and number parsing for the HLE libSystem (src/macos), exact.
//
// Floats are formatted from their exact binary value (m * 2^e, BigInt arithmetic), rounded once, ties to
// even, as Apple's libc does (FreeBSD's vfprintf over gdtoa): JavaScript's toFixed rounds ties away from
// zero and stops at 100 digits, so it is not used. NaN prints without a sign and inf/nan are never
// zero-padded (vfprintf.c). Strings are byte strings: one JavaScript character per byte (latin1).

const TWO32 = 4294967296;
const f64 = new DataView(new ArrayBuffer(8));

/** A finite double's exact value as [sign, m (BigInt), e]: |d| = m * 2^e. */
export function decompose(d) {
  f64.setFloat64(0, d);
  const hi = f64.getUint32(0), lo = f64.getUint32(4), sign = hi >>> 31, bexp = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (bexp) m |= 1n << 52n;
  return [sign, m, (bexp || 1) - 1075];
}

/** round(m * 2^e * 10^p), ties to even. */
function scaled(m, e, p) {
  let num = m, den = 1n;
  if (e >= 0) num <<= BigInt(e); else den <<= BigInt(-e);
  if (p >= 0) num *= 10n ** BigInt(p); else den *= 10n ** BigInt(-p);
  let q = num / den;
  const r2 = (num - q * den) * 2n;
  if (r2 > den || (r2 === den && (q & 1n))) q++;
  return q;
}

/** %f's digits of m*2^e with `p` decimals. */
function fixed(m, e, p, alt) {
  const s = scaled(m, e, p).toString().padStart(p + 1, '0');
  const int = s.slice(0, s.length - p), frac = s.slice(s.length - p);
  return p || alt ? `${int}.${frac}` : int;
}

/** %e's [digits (P+1 of them), exponent] of m*2^e (m > 0). */
function expDigits(m, e, P) {
  let x = Math.floor(Math.log10(Number(m)) + e * Math.LOG10E * Math.LN2);
  for (let tries = 0; tries < 4; tries++) {
    const n = scaled(m, e, P - x), s = n.toString();
    if (s.length > P + 1) { x++; continue; }
    if (s.length < P + 1) { x--; continue; }
    return [s, x];
  }
  throw new Error('format: exponent estimate did not settle');
}

function expo(m, e, P, alt, E) {
  if (m === 0n) return (P || alt ? '0.' + '0'.repeat(P) : '0') + (E ? 'E' : 'e') + '+00';
  const [s, x] = expDigits(m, e, P);
  const mant = P || alt ? `${s[0]}.${s.slice(1)}` : s;
  return `${mant}${E ? 'E' : 'e'}${x < 0 ? '-' : '+'}${String(Math.abs(x)).padStart(2, '0')}`;
}

function general(m, e, prec, alt, E) {
  const P = prec === 0 ? 1 : prec;
  let x = 0;
  if (m !== 0n) x = expDigits(m, e, P - 1)[1];
  let s = P > x && x >= -4 ? fixed(m, e, P - 1 - x, alt) : expo(m, e, P - 1, alt, E);
  if (!alt) {
    const at = s.search(/[eE]/), mant = at < 0 ? s : s.slice(0, at), tail = at < 0 ? '' : s.slice(at);
    s = (mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant) + tail;
  }
  return s;
}

/** %a: 0x1.hhhp+e (normalised, subnormals too), the shortest exact digits without a precision. */
function hexf(m, e, prec, alt, upper) {
  let s;
  if (m === 0n) s = prec > 0 || alt ? '0x0.' + '0'.repeat(prec > 0 ? prec : 0) + 'p+0' : '0x0p+0';
  else {
    let shift = 52 - (m.toString(2).length - 1);                             // normalise: the leading bit at 2^52
    m <<= BigInt(shift); e -= shift;
    let x = e + 52, frac = m & ((1n << 52n) - 1n), lead = 1n;
    let digits;
    if (prec === undefined) digits = frac.toString(16).padStart(13, '0').replace(/0+$/, '');
    else {
      if (prec < 13) {
        const drop = BigInt(4 * (13 - prec)), half = 1n << (drop - 1n);
        let q = frac >> drop; const r = frac & ((1n << drop) - 1n);
        if (r > half || (r === half && (q & 1n))) q++;
        if (q >> BigInt(4 * prec)) { lead++; q &= (1n << BigInt(4 * prec)) - 1n; }
        digits = prec ? q.toString(16).padStart(prec, '0') : '';
      } else digits = frac.toString(16).padStart(13, '0') + '0'.repeat(prec - 13);
    }
    s = `0x${lead}${digits || alt ? '.' : ''}${digits}p${x < 0 ? '-' : '+'}${Math.abs(x)}`;
  }
  return upper ? s.toUpperCase() : s;
}

/** A finite or not double's text for conversion `c` (f F e E g G a A) without sign handling: [text, negative, special]. */
export function formatDouble(d, c, prec, alt) {
  if (Number.isNaN(d)) return ['nan', false, true];
  const neg = d < 0 || Object.is(d, -0);
  if (!Number.isFinite(d)) return ['inf', neg, true];
  const [, m, e] = decompose(d);
  const lc = c.toLowerCase(), E = c !== lc;
  let s;
  if (lc === 'f') s = fixed(m, e, prec ?? 6, alt);
  else if (lc === 'e') s = expo(m, e, prec ?? 6, alt, E);
  else if (lc === 'g') s = general(m, e, prec ?? 6, alt, E);
  else s = hexf(m, e, prec, alt, E);
  return [s, neg, false];
}

/**
 * printf: `fmt` a byte string, `arg` the argument source: { int(size, signed) -> BigInt, dbl() -> number,
 * str(p, max) -> byte string, ptr() -> number, store(p, size, n) for %n }. Returns the byte string.
 */
export function cformat(fmt, arg) {
  let out = '';
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch !== '%') { out += ch; continue; }
    const m = /^([-+ 0#']*)(\*|\d*)(?:\.(\*|\d*))?(hh|h|ll|l|L|q|j|z|t)?([diouxXDOUcsSCpeEfFgGaAn%])/.exec(fmt.slice(i + 1, i + 64));
    if (!m) { out += '%'; continue; }
    i += m[0].length;
    let [, flags, width, precS, len, c] = m;
    let w = 0, prec;
    if (width === '*') { w = Number(arg.int(4, true)); if (w < 0) { flags += '-'; w = -w; } } else w = width ? +width : 0;
    if (precS === '*') { const p = Number(arg.int(4, true)); prec = p < 0 ? undefined : p; } else if (precS !== undefined) prec = precS === '' ? 0 : +precS;
    if (c === 'D' || c === 'O' || c === 'U') { len = 'l'; c = c.toLowerCase(); }
    let body, sign = '', prefix = '', num = false, zeroOK = true;
    if (c === '%') body = '%';
    else if (c === 'n') { const p = arg.ptr(); arg.store(p, len === 'hh' ? 1 : len === 'h' ? 2 : len === 'l' || len === 'll' || len === 'q' || len === 'j' || len === 'z' || len === 't' ? 8 : 4, out.length); continue; }
    else if (c === 'c' || c === 'C') body = String.fromCharCode(Number(arg.int(4, false)) & 0xff);
    else if (c === 's' || c === 'S') { const p = arg.ptr(); body = p ? arg.str(p, prec) : '(null)'; }
    else if (c === 'p') { const v = arg.int(8, false); body = v.toString(16); prefix = '0x'; num = true; if (prec !== undefined) body = body.padStart(prec, '0'); }
    else if ('eEfFgGaA'.includes(c)) {
      if (len === 'L') throw new Error('printf: long double (%L) is not supported yet');
      const [t, neg, special] = formatDouble(arg.dbl(), c, prec, flags.includes('#'));
      body = c === c.toUpperCase() ? t.toUpperCase() : t; num = true; zeroOK = !special;
      if (special && neg) sign = '-';                                     // -inf; nan has no sign
      else if (!special && neg) sign = '-';
      if (!sign && !(special && body.toLowerCase() === 'nan')) sign = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
      if (body.startsWith('0x') || body.startsWith('0X')) { prefix = body.slice(0, 2); body = body.slice(2); }
    } else {
      const size = len === 'hh' ? 1 : len === 'h' ? 2 : len === 'l' || len === 'll' || len === 'q' || len === 'j' || len === 'z' || len === 't' ? 8 : 4;
      const signed = c === 'd' || c === 'i';
      let v = arg.int(size, signed);
      num = true;
      if (signed && v < 0n) { sign = '-'; v = -v; } else if (signed) sign = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
      body = c === 'o' ? v.toString(8) : c === 'x' ? v.toString(16) : c === 'X' ? v.toString(16).toUpperCase() : v.toString();
      if (prec !== undefined) { body = prec === 0 && v === 0n ? '' : body.padStart(prec, '0'); zeroOK = false; }
      if (flags.includes('#')) {
        if (c === 'o' && body[0] !== '0') body = '0' + body;
        else if ((c === 'x' || c === 'X') && v !== 0n) prefix = c === 'x' ? '0x' : '0X';
      }
    }
    let s = sign + prefix + body;
    if (s.length < w) {
      if (flags.includes('-')) s = s.padEnd(w);
      else if (flags.includes('0') && num && zeroOK) s = sign + prefix + body.padStart(w - sign.length - prefix.length, '0');
      else s = s.padStart(w);
    }
    out += s;
  }
  return out;
}

/**
 * strtod's scan of byte string `s` from its start: [value, length consumed (0: none), ERANGE?]. Decimal
 * (correctly rounded: JavaScript's Number of the same text), hex floats, inf/infinity, nan, nan(...).
 */
export function scanDouble(s) {
  let i = 0;
  while (i < s.length && ' \t\n\v\f\r'.includes(s[i])) i++;
  const start = i;
  let neg = false;
  if (s[i] === '+' || s[i] === '-') { neg = s[i] === '-'; i++; }
  const rest = s.slice(i);
  let m;
  if ((m = /^(inf(inity)?)/i.exec(rest))) return [neg ? -Infinity : Infinity, i + m[0].length, false];
  if ((m = /^nan(\([0-9A-Za-z_]*\))?/i.exec(rest))) return [NaN, i + m[0].length, false];
  if ((m = /^0[xX](?=[0-9a-fA-F]|\.[0-9a-fA-F])([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([-+]?\d+))?/.exec(rest))) {
    const int = m[1] || '', frac = m[2] || '';
    let mant = BigInt('0x0' + int + frac), e2 = (m[3] ? parseInt(m[3], 10) : 0) - 4 * frac.length;
    let v = hexValue(mant, e2);
    const range = (v === Infinity) || (v < 2.2250738585072014e-308 && mant !== 0n);
    return [neg ? -v : v, i + m[0].length, range];
  }
  if ((m = /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(rest))) {
    const v = Number(m[0]);
    const range = v === Infinity || (v < 2.2250738585072014e-308 && /[1-9]/.test(m[1]));   // gdtoa: ERANGE on overflow and underflow, a subnormal too
    return [neg ? -v : v, i + m[0].length, range];
  }
  return [0, 0 * start, false];
}

/** mant * 2^e2 as the nearest double (ties to even), subnormals and overflow included. */
function hexValue(mant, e2) {
  if (mant === 0n) return 0;
  const bits = mant.toString(2).length;
  // Keep 53 significant bits (fewer below the subnormal threshold), rounding the rest to even.
  let exp = e2 + bits - 1;                                                   // the value's binary exponent
  let keep = 53;
  if (exp < -1022) keep = Math.max(0, 53 - (-1022 - exp));
  let drop = bits - keep;
  if (drop > 0) {
    const D = BigInt(drop), half = 1n << (D - 1n), r = mant & ((1n << D) - 1n);
    mant >>= D;
    if (r > half || (r === half && (mant & 1n))) mant++;
    e2 += drop;
  }
  let v = Number(mant) * 2 ** Math.max(e2, -1074);
  if (e2 < -1074) v = Number(mant) / 2 ** (-e2 - 1074) * 2 ** -1074;
  return v;
}

/** strtol's family: [value BigInt (clamped), consumed (0: none), ERANGE?] of byte string `s` in `base` (0: by prefix). */
export function scanInt(s, base, signed, bits) {
  let i = 0;
  while (i < s.length && ' \t\n\v\f\r'.includes(s[i])) i++;
  let neg = false;
  if (s[i] === '+' || s[i] === '-') { neg = s[i] === '-'; i++; }
  if ((base === 0 || base === 16) && s[i] === '0' && (s[i + 1] === 'x' || s[i + 1] === 'X') && /[0-9a-fA-F]/.test(s[i + 2] || '')) { i += 2; base = 16; }
  else if (base === 0) base = s[i] === '0' ? 8 : 10;
  if (base < 2 || base > 36) return [0n, 0, false, true];
  let v = 0n, any = false;
  const B = BigInt(base);
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i), d = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 122 ? c - 87 : c >= 65 && c <= 90 ? c - 55 : 99;
    if (d >= base) break;
    v = v * B + BigInt(d); any = true;
  }
  if (!any) return [0n, 0, false];
  const max = signed ? (1n << BigInt(bits - 1)) - 1n : (1n << BigInt(bits)) - 1n;
  let range = false;
  if (signed) {
    if (neg) { if (v > max + 1n) { v = max + 1n; range = true; } v = -v; }
    else if (v > max) { v = max; range = true; }
  } else {
    if (v > max) { v = max; range = true; }
    else if (neg) v = (1n << BigInt(bits)) - v & max;                       // strtoul("-1") is ULONG_MAX
  }
  return [v, i, range];
}

export { TWO32 };
