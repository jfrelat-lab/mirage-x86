// format.js — C's printf and scanf formats for the libc made in JavaScript (bionic.js): the arguments read from a
// va_list in guest memory, as the i386 convention lays them out (4 bytes each, 8 for a double or a long long); or, for an
// x86-64 library, from a cursor (abi.js's ABI64.rest or list) as LP64 sizes them: a long, a size_t, a pointer 8 bytes.

/** The number at the start of `s` as C reads it: { text, value, range } (range: past what a double holds), or null. */
export function cfloat(s) {
  const m = /^\s*([-+]?)(?:(inf(?:inity)?)|(nan(?:\(\w*\))?)|0x(?=\.?[\da-f])([\da-f]*)(?:\.([\da-f]*))?(?:p([-+]?\d+))?|((?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?))/i.exec(s);
  if (!m) return null;
  const [text, sign, inf, nan, whole, part = '', exp, dec] = m;
  const v = inf ? Infinity : nan ? NaN : whole !== undefined ? scale(Number(`0x${whole}${part}` === '0x' ? 0 : BigInt(`0x${whole}${part}`)), Number(exp || 0) - 4 * part.length) : Number(dec);
  return { text, value: sign === '-' ? -v : v, range: !inf && (v === Infinity || (v === 0 && /[1-9]/.test(dec ? dec.split(/e/i)[0] : ''))) };
}
/** a * 2^n, where 2^n itself may be past a double. */
export function scale(a, n) {
  for (; n > 1000 && a; n -= 1000) { a *= 2 ** 1000; if (!Number.isFinite(a)) return a; }
  for (; n < -1000 && a; n += 1000) a *= 2 ** -1000;
  return a && Number.isFinite(a) ? a * 2 ** n : a;
}
/** %a: the 53 bits in hexadecimal, `q` digits after the point (-1: as many as it takes). */
function hexFloat(n, q) {
  if (!n) return `0x0${q > 0 ? '.' + '0'.repeat(q) : ''}p+0`;
  const w = new DataView(new ArrayBuffer(8)); let e = 0; if (n < 2 ** -1022) { n *= 2 ** 60; e = -60; } w.setFloat64(0, n);
  e += (w.getUint16(0) >> 4) - 1023; let bits = (w.getBigUint64(0) & 0xfffffffffffffn) | (1n << 52n);
  if (q >= 0 && q < 13) { const cut = BigInt(52 - 4 * q), half = 1n << (cut - 1n), rest = bits & ((1n << cut) - 1n); bits >>= cut; if (rest > half || (rest === half && bits & 1n)) bits++; bits <<= cut; }
  let digits = (bits & 0xfffffffffffffn).toString(16).padStart(13, '0'); digits = q < 0 ? digits.replace(/0+$/, '') : digits.slice(0, q).padEnd(q, '0');
  return `0x${bits >> 52n}${digits && '.' + digits}p${e < 0 ? '-' : '+'}${Math.abs(e)}`;
}

/** The text `fmt` makes of the arguments at `ap`: an address (i386), or a cursor (LP64). */
export function cformat(x, fmt, ap) {
  const cur = typeof ap === 'object' ? ap : null;            // (`c` below is the conversion's letter)
  let out = '', a = cur ? 0 : ap >>> 0;
  const u = cur ? () => cur.i() >>> 0 : () => { a += 4; return x.r32(a - 4); }, d = cur ? () => cur.d() : () => { a += 8; return x.f64(a - 8); };
  const u64 = cur ? () => BigInt.asUintN(64, cur.l()) : () => { const lo = u(), hi = u(); return (BigInt(hi) << 32n) | BigInt(lo); };
  const re = /%(?:(\d+)\$)?([-+ #0]*)(\*|\d+)?(?:\.(\*|-?\d+)?)?(hh|h|ll|l|L|q|j|z|t)?([diouxXcsfFeEgGaApn%])/g;
  const long = (size, k) => size === 'll' || size === 'q' || size === 'j' || (cur && (size === 'l' || size === 'z' || size === 't')) || 'fFeEgGaA'.includes(k);
  // Arguments taken by number (%2$s): where each is depends on the size of those before it.
  const size = [], where = (n) => { let p = ap >>> 0; for (let i = 1; i < n; i++) p += size[i] || 4; return p; };
  if (/%\d+\$/.test(fmt)) { if (cur) throw new Error('mirage-android: printf\'s numbered arguments (%n$) are not made for x86-64 yet'); for (const [, n, , , , sz, k] of fmt.matchAll(re)) if (n) size[n] = long(sz, k) ? 8 : 4; }
  let at = 0, m;
  while ((m = re.exec(fmt))) {
    out += fmt.slice(at, m.index); at = re.lastIndex;
    let [all, nth, flags, width, prec, size, c] = m;
    if (nth) a = where(Number(nth));
    if (width === '*') { width = u() | 0; if (width < 0) { flags += '-'; width = -width; } }
    width = Number(width) || 0;
    let p = prec === '*' ? u() | 0 : prec !== undefined ? Number(prec) : all.includes('.') ? 0 : -1;
    const wide = long(size, 'd');
    let sign = '', body, zero = flags.includes('0') && !flags.includes('-');
    const signed = (neg) => (neg ? '-' : flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '');
    const digits = (s) => { if (p >= 0) { zero = false; s = s.padStart(p, '0'); if (!p && /^0+$/.test(s)) s = ''; } return s; };
    if (c === 'd' || c === 'i') {
      let v = wide ? BigInt.asIntN(64, u64()) : BigInt(u() | 0);
      if (size === 'h') v = BigInt.asIntN(16, v); if (size === 'hh') v = BigInt.asIntN(8, v);
      sign = signed(v < 0n); body = digits((v < 0n ? -v : v).toString());
    } else if ('ouxX'.includes(c)) {
      let v = wide ? u64() : BigInt(u());
      if (size === 'h') v &= 0xffffn; if (size === 'hh') v &= 0xffn;
      body = v.toString(c === 'o' ? 8 : c === 'u' ? 10 : 16); if (c === 'X') body = body.toUpperCase();
      body = digits(body);
      if (flags.includes('#') && v) { if (c === 'o') body = '0' + body; else if (c !== 'u') sign = '0' + c; }
    } else if (c === 'p') body = '0x' + (cur ? u64() : u()).toString(16);
    else if (c === 'c') { body = String.fromCharCode(u() & 255); zero = false; }
    else if (c === 's') { const q = u(); body = q ? x.str(q, p >= 0 ? p : 1 << 20) : '(null)'.slice(0, p < 0 ? undefined : p); }
    else if (c === '%') { body = '%'; zero = false; }
    else if (c === 'n') { x.w32(u(), out.length); continue; }
    else {
      const v = d(), low = c.toLowerCase(), n = Math.abs(v);
      sign = signed(v < 0 || Object.is(v, -0));
      if (!Number.isFinite(v)) { body = Number.isNaN(v) ? 'nan' : 'inf'; zero = false; if (Number.isNaN(v)) sign = signed(false); }
      else {
        const exp = (s) => s.replace(/e([+-])(\d)$/, 'e$10$2'), q = p < 0 ? 6 : p;
        if (low === 'f') body = fixed(n, q);
        else if (low === 'a') { body = hexFloat(n, p); if (zero) { sign += '0x'; body = body.slice(2); } }
        else if (low === 'e') body = exp(expo(n, q));
        else {
          const g = Math.max(1, q), e = n ? Number(expo(n, g - 1).split('e')[1]) : 0;
          body = e < -4 || e >= g ? exp(expo(n, g - 1)) : fixed(n, g - 1 - e);
          if (!flags.includes('#')) body = body.includes('e') ? body.replace(/\.?0+e/, 'e') : body.includes('.') ? body.replace(/\.?0+$/, '') : body;
        }
      }
      if (flags.includes('#') && Number.isFinite(v) && !body.includes('.')) body = body.replace(/(?=e|$)/, '.');
      if (c !== low) { body = body.toUpperCase(); sign = sign.toUpperCase(); }
    }
    const pad = width - sign.length - body.length;
    out += pad <= 0 ? sign + body : flags.includes('-') ? sign + body + ' '.repeat(pad) : zero ? sign + '0'.repeat(pad) + body : ' '.repeat(pad) + sign + body;
  }
  return out + fmt.slice(at);
}

// A value halfway between two of the texts takes the even digit in C, the larger in JavaScript. `more`: with a digit more.
const even = (up, more, halfway) => (halfway && /^[\d.]*5(e|$)/.test(more) && '13579'.includes(up.match(/(\d)(e|$)/)[1]) ? more.replace(/\.?5(e|$)/, '$1') : up);
/** toFixed for any size: past 1e21 JavaScript's own turns to an exponent. */
const fixed = (n, q) => (n >= 1e21 ? BigInt(n).toString() + (q ? '.' + '0'.repeat(q) : '') : q > 99 ? n.toFixed(100) : even(n.toFixed(q), n.toFixed(q + 1), Number.isInteger(n * 2 ** (q + 1))));
const expo = (n, q) => {
  if (q > 99) return n.toExponential(100);
  const up = n.toExponential(q), left = q - Number(up.split('e')[1]);      // the decimals its last digit is at
  return even(up, n.toExponential(q + 1), left >= 0 ? Number.isInteger(n * 2 ** (left + 1)) : n < 2 ** 53 && Number.isInteger(n) && n % 10 ** (-left - 1) === 0);
};

/** sscanf: what `fmt` finds in `s`, written where the va_list at `ap` points; the count, -1 at the end of the text; `end.at`: how far it read. */
export function cscan(x, s, fmt, ap, end = {}) {
  const lp64 = typeof ap === 'object';
  let i = 0, n = 0, a = lp64 ? 0 : ap >>> 0;
  try {
  const arg = lp64 ? () => ap.i() >>> 0 : () => { a += 4; return x.r32(a - 4); }, space = () => { while (/\s/.test(s[i] || '')) i++; };
  const tmp = new DataView(new ArrayBuffer(8));
  for (let f = 0; f < fmt.length;) {
    const c = fmt[f];
    if (/\s/.test(c)) { space(); f++; continue; }
    if (c !== '%') { if (s[i] !== c) return n || (i >= s.length ? -1 : 0); i++; f++; continue; }
    const m = /^%(\*)?(\d+)?(hh|h|ll|l|L|q|j|z|t)?(\[\^?\]?[^\]]*\]|[a-zA-Z%])/.exec(fmt.slice(f));
    if (!m) return n;
    f += m[0].length;
    const [, skip, width, size, conv] = m, k = conv[0];
    if (k === '%') { space(); if (s[i] !== '%') return n; i++; continue; }
    if (k === 'n') { x.w32(arg(), i); continue; }
    if (k !== 'c' && k !== '[') space();
    if (i >= s.length) return n || -1;
    const max = Number(width) || Infinity, rest = s.slice(i, max === Infinity ? undefined : i + max);
    let t;
    if (k === 'c') t = rest.slice(0, Number(width) || 1);
    else if (k === 's') t = /^\S+/.exec(rest)?.[0];
    else if (k === '[') { const neg = conv[1] === '^', set = new Set(expand(conv.slice(neg ? 2 : 1, -1))); let j = 0; while (j < rest.length && set.has(rest[j]) !== neg) j++; t = rest.slice(0, j) || undefined; }
    else if (k === 'd' || k === 'u') t = /^[-+]?\d+/.exec(rest)?.[0];
    else if (k === 'i') t = /^[-+]?(0[xX][\da-fA-F]+|0[0-7]*|[1-9]\d*)/.exec(rest)?.[0];
    else if (k === 'x' || k === 'X' || k === 'p') t = /^[-+]?(0[xX])?[\da-fA-F]+/.exec(rest)?.[0];
    else if (k === 'o') t = /^[-+]?[0-7]+/.exec(rest)?.[0];
    else t = cfloat(rest)?.text;
    if (t === undefined) return n;
    i += t.length;
    if (skip) continue;
    const p = arg(); n++;
    if (k === 'c' || k === 's' || k === '[') { x.write(p, Uint8Array.from(k === 'c' ? t : t + '\0', (ch) => ch.charCodeAt(0))); continue; }
    if ('fFeEgGaA'.includes(k)) {
      if (size === 'l') { tmp.setFloat64(0, cfloat(t).value, true); x.w32(p, tmp.getUint32(0, true)); x.w32(p + 4, tmp.getUint32(4, true)); }
      else { tmp.setFloat32(0, cfloat(t).value, true); x.w32(p, tmp.getUint32(0, true)); }
      continue;
    }
    const neg = t[0] === '-', u = t.replace(/^[-+]/, '');
    const v = BigInt(k === 'x' || k === 'X' || k === 'p' ? (/^0x/i.test(u) ? u : '0x' + u) : k === 'o' || (k === 'i' && /^0\d/.test(u)) ? '0o' + u.replace(/^0+(?=\d)/, '') : u), w = neg ? -v : v;
    const lo = Number(BigInt.asUintN(32, w));
    if (size === 'hh') x.w8(p, lo & 255); else if (size === 'h') x.w16(p, lo & 0xffff); else x.w32(p, lo);
    if (size === 'll' || size === 'q' || size === 'j' || (lp64 && (size === 'l' || size === 'z' || size === 't'))) x.w32(p + 4, Number(BigInt.asUintN(32, w >> 32n)));
  }
  return n;
  } finally { end.at = i; }
}
const expand = (set) => set.replace(/(.)-(.)/g, (_, a, b) => { let r = ''; for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c); return r; });
