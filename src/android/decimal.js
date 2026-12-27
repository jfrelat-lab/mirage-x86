// decimal.js — java.math.BigDecimal: a whole number and how many of its digits come after the point.
const S = 'Ljava/lang/String;', O = 'Ljava/lang/Object;', BD = 'Ljava/math/BigDecimal;', BN = 'Ljava/math/BigInteger;', RM = 'Ljava/math/RoundingMode;';
const MODES = ['UP', 'DOWN', 'CEILING', 'FLOOR', 'HALF_UP', 'HALF_DOWN', 'HALF_EVEN', 'UNNECESSARY'];

export function decimal(vm, { enumOf }) {
  const { define, create, find, raise } = vm, ev = (d, o) => Object.assign(create(find(d)), o), ten = (n) => 10n ** BigInt(n), big = (u, s) => ev(BD, { u, s }), abs = (v) => (v < 0n ? -v : v);
  const wrong = (why) => raise('Ljava/lang/ArithmeticException;', why), bad = () => raise('Ljava/lang/NumberFormatException;');
  const read = (t) => { const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(t); if (!m || !(m[2] || m[3])) throw bad(); const f = m[3] || '', u = BigInt(m[2] + f); return { u: m[1] === '-' ? -u : u, s: f.length - Number(m[4] || 0) }; };
  /** A double is a whole number of halvings: written out exactly. */
  const exact = (v) => { if (!Number.isFinite(v)) throw bad(); let s = 0; while (v % 1) { v *= 2; s++; } return { u: BigInt(v) * 5n ** BigInt(s), s }; };
  const shown = (u, s, plain) => {
    const neg = u < 0n ? '-' : '', d = String(abs(u)), high = d.length - 1 - s;
    if (s === 0) return neg + d; if (plain && s < 0) return u ? neg + d + '0'.repeat(-s) : '0';
    if (s > 0 && (plain || high >= -6)) { const p = d.padStart(s + 1, '0'); return `${neg}${p.slice(0, -s)}.${p.slice(-s)}`; }
    return `${neg}${d[0]}${d.length > 1 ? `.${d.slice(1)}` : ''}${high ? `E${high > 0 ? '+' : ''}${high}` : ''}`;
  };
  /** n / d (d not 0) as a whole number, rounded. */
  const share = (n, d, mode) => {
    const q = n / d, r = n % d; if (!r) return q; const sign = (n < 0n) === (d < 0n) ? 1n : -1n, half = abs(r) * 2n - abs(d);
    if (mode === 'UNNECESSARY') throw wrong('Rounding necessary');
    const up = mode === 'UP' || (mode === 'CEILING' && sign > 0n) || (mode === 'FLOOR' && sign < 0n) || (mode.startsWith('HALF') && (half > 0n || (half === 0n && (mode === 'HALF_UP' || (mode === 'HALF_EVEN' && (q & 1n))))));
    return up ? q + sign : q;
  };
  const scaled = (o, s, mode) => big(s >= o.s ? o.u * ten(s - o.s) : share(o.u, ten(o.s - s), mode), s), level = (a, b) => { const s = Math.max(a.s, b.s); return [a.u * ten(s - a.s), b.u * ten(s - b.s), s]; };
  const divided = (a, b, s, mode) => { if (!b.u) throw wrong(BigInt.asIntN(64, a.u) === a.u ? '/ by zero' : 'BigInteger divide by zero'); const k = s - a.s + b.s; return big(k >= 0 ? share(a.u * ten(k), b.u, mode) : share(a.u, b.u * ten(-k), mode), s); };
  const whole = (o) => (o.s <= 0 ? o.u * ten(-o.s) : o.u / ten(o.s)), named = (m) => (typeof m === 'number' ? MODES[m] : m.called), order = (a, b) => { const [x, y] = level(a, b); return x < y ? -1 : x > y ? 1 : 0; };
  /** Zeros at the end taken off, down to a scale. */
  const stripped = (u, s, least = -Infinity) => { if (!u) return big(0n, least === -Infinity ? 0 : least); while (s > least && u % 10n === 0n) { u /= 10n; s--; } return big(u, s); };
  enumOf(RM, MODES);
  const init = (f) => function (v) { Object.assign(this, f(v)); }, modes = {};
  for (const t of ['I', RM]) { modes[`setScale(I${t})${BD}`] = function (s, m) { return scaled(this, s, named(m)); }; modes[`divide(${BD}I${t})${BD}`] = function (o, s, m) { return divided(this, o, s, named(m)); }; modes[`divide(${BD}${t})${BD}`] = function (o, m) { return divided(this, o, this.s, named(m)); }; }
  define(BD, { extends: 'Ljava/lang/Number;', implements: ['Ljava/lang/Comparable;'], fields: { u: () => 0n, s: 0 }, methods: {
    [`<init>(${S})V`]: init(read), '<init>(D)V': init(exact), '<init>(I)V': init((v) => ({ u: BigInt(v), s: 0 })), '<init>(J)V': init((v) => ({ u: v, s: 0 })), [`<init>(${BN})V`]: init((v) => ({ u: v.v, s: 0 })), [`<init>(${BN}I)V`]: function (v, s) { this.u = v.v; this.s = s; },
    [`static valueOf(J)${BD}`]: (v) => big(v, 0), [`static valueOf(JI)${BD}`]: big, [`static valueOf(D)${BD}`]: (v) => { const { u, s } = read(vm.callStatic(find('Ljava/lang/Double;'), 'toString', `(D)${S}`, v)); return big(u, s); }, ...modes,
    [`setScale(I)${BD}`]: function (s) { return scaled(this, s, 'UNNECESSARY'); }, [`add(${BD})${BD}`]: function (o) { const [a, b, s] = level(this, o); return big(a + b, s); }, [`subtract(${BD})${BD}`]: function (o) { const [a, b, s] = level(this, o); return big(a - b, s); }, [`multiply(${BD})${BD}`]: function (o) { return big(this.u * o.u, this.s + o.s); },
    [`divide(${BD})${BD}`]: function (o) { if (!o.u) throw wrong(this.u ? 'Division by zero' : 'Division undefined'); const want = this.s - o.s; if (!this.u) return big(0n, want); let a = abs(this.u), b = abs(o.u); for (let x = a, y = b; ;) { [x, y] = [y, x % y]; if (!y) { a /= x; b /= x; break; } } let twos = 0, fives = 0; while (b % 2n === 0n) { b /= 2n; twos++; } while (b % 5n === 0n) { b /= 5n; fives++; } if (b !== 1n) throw wrong('Non-terminating decimal expansion; no exact representable decimal result.'); const k = Math.max(twos, fives), u = a * 2n ** BigInt(k - twos) * 5n ** BigInt(k - fives); const r = stripped((this.u < 0n) === (o.u < 0n) ? u : -u, k + want, want); return r.s < want ? scaled(r, want) : r; },
    [`remainder(${BD})${BD}`]: function (o) { if (!o.u) throw wrong('Division by zero'); const [a, b, s] = level(this, o), q = stripped(a / b, 0, Math.min(0, this.s - o.s)); return scaled(big(a % b, s), Math.max(this.s, q.s + o.s), 'DOWN'); }, [`pow(I)${BD}`]: function (n) { return big(this.u ** BigInt(n), this.s * n); }, [`negate()${BD}`]: function () { return big(-this.u, this.s); }, [`abs()${BD}`]: function () { return big(abs(this.u), this.s); }, [`max(${BD})${BD}`]: function (o) { return order(this, o) >= 0 ? this : o; }, [`min(${BD})${BD}`]: function (o) { return order(this, o) <= 0 ? this : o; },
    'signum()I': function () { return this.u > 0n ? 1 : this.u < 0n ? -1 : 0; }, 'scale()I': function () { return this.s; }, 'precision()I': function () { return String(abs(this.u)).length; }, [`unscaledValue()${BN}`]: function () { return ev(BN, { v: this.u }); }, [`toBigInteger()${BN}`]: function () { return ev(BN, { v: whole(this) }); }, [`stripTrailingZeros()${BD}`]: function () { return stripped(this.u, this.s); }, [`movePointLeft(I)${BD}`]: function (n) { const r = big(this.u, this.s + n); return r.s < 0 ? scaled(r, 0) : r; }, [`movePointRight(I)${BD}`]: function (n) { const r = big(this.u, this.s - n); return r.s < 0 ? scaled(r, 0) : r; },
    [`compareTo(${BD})I`]: function (o) { return order(this, o); }, [`compareTo(${O})I`]: function (o) { return order(this, o); }, [`equals(${O})Z`]: function (o) { return !!o && o.cls === this.cls && o.u === this.u && o.s === this.s; }, 'hashCode()I': function () { let h = 0; const d = abs(this.u).toString(16), w = d.padStart(Math.ceil(d.length / 8) * 8, '0'); for (let i = 0; i < w.length; i += 8) h = (Math.imul(31, h) + parseInt(w.slice(i, i + 8), 16)) | 0; return (Math.imul(31, this.u < 0n ? -h : h) + this.s) | 0; },
    'intValue()I': function () { return Number(BigInt.asIntN(32, whole(this))); }, 'longValue()J': function () { return BigInt.asIntN(64, whole(this)); }, 'doubleValue()D': function () { return Number(`${this.u}e${-this.s}`); }, 'floatValue()F': function () { return Math.fround(Number(`${this.u}e${-this.s}`)); }, [`toString()${S}`]: function () { return shown(this.u, this.s); }, [`toPlainString()${S}`]: function () { return shown(this.u, this.s, true); } } });
  vm.constants(BD, { ZERO: big(0n, 0), ONE: big(1n, 0), TEN: big(10n, 0), ...Object.fromEntries(MODES.map((n, i) => [`ROUND_${n}`, i])) });
}
