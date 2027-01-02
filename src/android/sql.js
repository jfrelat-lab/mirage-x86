// sql.js — a small SQL database after SQLite's own rules, for the applications that keep their scores and settings in one:
// tables in memory, statements read into functions. Values: null, BigInt (INTEGER), number (REAL), string, Uint8Array (BLOB).
// tools/test-sql.mjs holds it against the real SQLite that Node has.
export class SqlError extends Error { constructor(m, code = 1) { super(m); this.code = code; } }
const fail = (m, code) => { throw new SqlError(m, code); };

// ---- words ----
const WORD = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|(x'[0-9a-f]*')|('(?:[^']|'')*')|("(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])|(0x[0-9a-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|([a-z_\u0080-\uffff][\w$\u0080-\uffff]*)|(\?\d*|[:@$][\w]+)|(\|\||<<|>>|<=|>=|<>|!=|==|->>?|[-+*\/%&|~<>=(),.;])/giy;
function words(s) {
  const out = []; WORD.lastIndex = 0;
  while (WORD.lastIndex < s.length) { const at = WORD.lastIndex, m = WORD.exec(s), had = out.length; if (!m) fail(`near "${s.slice(at, at + 12).split(/\s/)[0]}": syntax error`); if (m[1]) out.push({ k: 'v', v: Uint8Array.from(m[1].slice(2, -1).match(/../g) || [], (h) => parseInt(h, 16)) }); else if (m[2]) out.push({ k: 'v', v: m[2].slice(1, -1).replaceAll("''", "'"), t: m[2] }); else if (m[3]) { const q = m[3][0]; out.push({ k: 'n', v: q === '[' ? m[3].slice(1, -1) : m[3].slice(1, -1).replaceAll(q + q, q), quoted: q === '"' }); } else if (m[4]) out.push({ k: 'v', v: number(m[4]), t: m[4] }); else if (m[5]) out.push({ k: 'n', v: m[5], up: m[5].toUpperCase() }); else if (m[6]) out.push({ k: '?', v: m[6] }); else if (m[7]) out.push({ k: 'o', v: m[7] }); if (out.length > had) { out.at(-1).from = at; out.at(-1).to = WORD.lastIndex; } }
  return out;
}
const MAX = (1n << 63n) - 1n, MIN = -(1n << 63n), whole = (n) => (n > MAX || n < MIN ? Number(n) : n);
const number = (t) => { if (/^0x/i.test(t)) return BigInt.asIntN(64, BigInt(t)); if (/^\d+$/.test(t)) return whole(BigInt(t)); return Number(t); };

// ---- values ----
const rank = (v) => (v === null ? 0 : typeof v === 'bigint' || typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3);
const CI = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const points = (a, b) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { const x = a.charCodeAt(i), y = b.charCodeAt(i); if (x !== y) { const p = x >= 0xd800 && x < 0xe000, q = y >= 0xd800 && y < 0xe000; return p === q ? x - y : p ? 1 : -1; } } return a.length - b.length; };
/** How two values are ordered: null, numbers, text, blobs. */
export function order(a, b, nocase = false) { const r = rank(a), s = rank(b); if (r !== s) return r - s; if (r === 1) return a < b ? -1 : a > b ? 1 : 0; if (r === 2) return nocase ? points(CI(a), CI(b)) : points(a, b); if (r === 3) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; } return 0; }
/** A REAL as SQLite writes it: 15 digits. */
export const real = (n) => { if (Number.isNaN(n)) return ''; if (!Number.isFinite(n)) return n > 0 ? 'Inf' : '-Inf'; if (n === 0) return '0.0'; let [m, e] = n.toExponential(14).split('e'); e = Number(e); if (e < -4 || e >= 15) { m = m.includes('.') ? m.replace(/0+$/, '') : m; if (m.endsWith('.')) m += '0'; return `${m}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`; } const t = n.toFixed(Math.max(0, 14 - e)).replace(/0+$/, ''); return t.endsWith('.') ? `${t}0` : t.includes('.') ? t : `${t}.0`; };
export const asText = (v) => (v === null ? null : typeof v === 'string' ? v : typeof v === 'bigint' ? String(v) : typeof v === 'number' ? real(v) : new TextDecoder().decode(v));
/** The number a text starts with, as arithmetic and CAST take it. */
const asNumber = (v) => { if (v === null || typeof v === 'bigint' || typeof v === 'number') return v; const m = /^\s*([+-]?(?:\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?)/i.exec(asText(v)); return !m ? 0n : /^[+-]?\d+$/.test(m[1]) ? whole(BigInt(m[1].replace('+', ''))) : Number(m[1]); };
const asInt = (v) => { if (typeof v === 'string' || v instanceof Uint8Array) { const m = /^\s*([+-]?\d+)/.exec(asText(v)); v = m ? BigInt(m[1].replace('+', '')) : 0n; return v > MAX ? MAX : v < MIN ? MIN : v; } return typeof v === 'number' ? (Number.isNaN(v) ? 0n : v >= 9.223372036854775807e18 ? MAX : v <= -9.223372036854775808e18 ? MIN : BigInt(Math.trunc(v))) : v; };
export const truth = (v) => (v === null ? null : Number(asNumber(v)) !== 0), bool = (b) => (b === null ? null : b ? 1n : 0n);
const affinity = (t) => { t = (t || '').toUpperCase(); return /INT/.test(t) ? 'I' : /CHAR|CLOB|TEXT/.test(t) ? 'T' : !t || /BLOB/.test(t) ? 'B' : /REAL|FLOA|DOUB/.test(t) ? 'R' : 'N'; };
const exact = (n) => (Number.isInteger(n) && Math.abs(n) < 9.2e18 ? BigInt(n) : n);
/** A value as a column of an affinity keeps it. */
const kept = (v, a) => { if (v === null || a === 'B' || v instanceof Uint8Array) return v; if (a === 'T') return typeof v === 'string' ? v : asText(v); if (typeof v === 'string') { const t = v.trim(); if (!/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(t)) return v; v = asNumber(t); } return a === 'R' ? Number(v) : typeof v === 'number' ? exact(v) : v; };

// ---- a statement read ----
const STOP = new Set('SELECT FROM WHERE GROUP ORDER BY HAVING LIMIT OFFSET UNION EXCEPT INTERSECT ON USING JOIN LEFT INNER CROSS NATURAL AS AND OR NOT IN IS LIKE GLOB BETWEEN CASE WHEN THEN ELSE END ASC DESC SET VALUES ESCAPE COLLATE ISNULL NOTNULL DISTINCT ALL EXISTS INTO DEFAULT NULL'.split(' '));
class Reader {
  constructor(s) { this.s = s; this.w = words(s); this.i = 0; this.n = 0; this.names = new Map(); }
  get end() { return this.i >= this.w.length; }
  is(...k) { return k.every((x, j) => { const w = this.w[this.i + j]; return w && (w.k === 'o' ? w.v === x : w.k === 'n' && w.up === x); }); }
  take(...k) { if (!this.is(...k)) return false; this.i += k.length; return true; }
  need(...k) { if (!this.take(...k)) this.bad(); }
  bad() { const w = this.w[this.i]; fail(w ? `near "${w.t ?? w.v}": syntax error` : 'incomplete input'); }
  name() { const w = this.w[this.i]; if (!w || (w.k !== 'n' && !(w.k === 'v' && typeof w.v === 'string'))) this.bad(); this.i++; return w.v; }
  list(f) { const out = [f()]; while (this.take(',')) out.push(f()); return out; }
  names_() { this.need('('); const l = this.list(() => { const n = this.name(); if (this.take('COLLATE')) this.name(); this.take('ASC') || this.take('DESC'); return n; }); this.need(')'); return l; }
  // ---- expressions ----
  expr(p = 0) {
    let a = this.unary();
    for (;;) {
      const was = this.i, not = p <= 3 && this.take('NOT');
      if (p <= 1 && !not && this.take('OR')) a = { op: 'or', a, b: this.expr(2) }; else if (p <= 2 && !not && this.take('AND')) a = { op: 'and', a, b: this.expr(3) };
      else if (p <= 3 && (this.is('LIKE') || this.is('GLOB'))) { const k = this.w[this.i++].up; a = { op: k, a, b: this.expr(4), esc: this.take('ESCAPE') ? this.expr(4) : null, not }; }
      else if (p <= 3 && this.take('BETWEEN')) { const lo = this.expr(4); this.need('AND'); a = { op: 'between', a, lo, hi: this.expr(4), not }; }
      else if (p <= 3 && this.take('IN')) { if (this.take('(')) { if (this.is('SELECT') || this.is('VALUES')) a = { op: 'in', a, q: this.select(), not }; else a = { op: 'in', a, l: this.is(')') ? [] : this.list(() => this.expr()), not }; this.need(')'); } else a = { op: 'in', a, q: { parts: [{ cols: [{ star: true }], from: [{ table: this.name() }], ons: [] }], ops: [], order: [] }, not }; }
      else if (not && this.take('NULL')) a = { op: 'isnull', a, not: true }; else if (not) { this.i = was; return a; }
      else if (p <= 3 && this.take('ISNULL')) a = { op: 'isnull', a }; else if (p <= 3 && this.take('NOTNULL')) a = { op: 'isnull', a, not: true };
      else if (p <= 3 && this.take('IS')) { const n = this.take('NOT'); if (this.take('DISTINCT')) { this.need('FROM'); a = { op: 'is', a, b: this.expr(4), not: !n }; } else a = { op: 'is', a, b: this.expr(4), not: n }; }
      else if (p <= 3 && ['=', '==', '<>', '!='].some((o) => this.is(o))) { const o = this.w[this.i++].v; a = { op: 'cmp', o: o === '=' || o === '==' ? '=' : '<>', a, b: this.expr(4) }; }
      else if (p <= 4 && ['<', '<=', '>', '>='].some((o) => this.is(o))) a = { op: 'cmp', o: this.w[this.i++].v, a, b: this.expr(5) };
      else if (p <= 5 && ['<<', '>>', '&', '|'].some((o) => this.is(o))) a = { op: 'num', o: this.w[this.i++].v, a, b: this.expr(6) };
      else if (p <= 6 && ['+', '-'].some((o) => this.is(o))) a = { op: 'num', o: this.w[this.i++].v, a, b: this.expr(7) };
      else if (p <= 7 && ['*', '/', '%'].some((o) => this.is(o))) a = { op: 'num', o: this.w[this.i++].v, a, b: this.expr(8) };
      else if (p <= 8 && this.take('||')) a = { op: 'join', a, b: this.expr(9) }; else if (this.take('COLLATE')) a = { op: 'collate', a, n: this.name().toUpperCase() };
      else return a;
    }
  }
  unary() {
    const w = this.w[this.i]; if (!w) this.bad();
    if (w.k === 'v') { this.i++; return { op: 'v', v: w.v }; }
    if (w.k === '?') { this.i++; let n; if (w.v === '?') n = this.n++; else if (w.v[0] === '?') { n = Number(w.v.slice(1)) - 1; this.n = Math.max(this.n, n + 1); } else { if (!this.names.has(w.v)) this.names.set(w.v, this.n++); n = this.names.get(w.v); } return { op: '?', n }; }
    if (w.k === 'o') {
      if (this.take('(')) { if (this.is('SELECT') || this.is('VALUES')) { const q = this.select(); this.need(')'); return { op: 'one', q }; } const l = this.list(() => this.expr()); this.need(')'); return l.length > 1 ? { op: 'row', l } : { op: 'paren', a: l[0] }; }
      if (this.take('-')) { const n = this.w[this.i]; if (n && n.k === 'v' && n.t === '9223372036854775808') { this.i++; return { op: 'v', v: MIN }; } return { op: 'neg', a: this.expr(9) }; } if (this.take('+')) return { op: 'plus', a: this.expr(9) }; if (this.take('~')) return { op: 'inv', a: this.expr(9) }; this.bad();
    }
    if (this.take('NOT')) return this.is('EXISTS') ? { op: 'not', a: this.unary() } : { op: 'not', a: this.expr(3) }; if (this.take('NULL')) return { op: 'v', v: null };
    if (this.take('EXISTS')) { this.need('('); const q = this.select(); this.need(')'); return { op: 'exists', q }; }
    if (this.take('CAST')) { this.need('('); const a = this.expr(); this.need('AS'); const t = this.type(); this.need(')'); return { op: 'cast', a, t: affinity(t) }; }
    if (this.take('CASE')) { const a = this.is('WHEN') ? null : this.expr(), l = []; while (this.take('WHEN')) { const c = this.expr(); this.need('THEN'); l.push([c, this.expr()]); } const e = this.take('ELSE') ? this.expr() : null; this.need('END'); return { op: 'case', a, l, e }; }
    if (!w.quoted && STOP.has(w.up)) this.bad(); this.i++;
    if (w.up && this.take('(')) { if (this.take('*')) { this.need(')'); return { op: 'fn', f: w.up, said: w.v, l: [], star: true }; } const one = this.take('DISTINCT'), l = this.is(')') ? [] : this.list(() => this.expr()); this.need(')'); return { op: 'fn', f: w.up, said: w.v, l, one }; }
    if (this.take('.')) { const b = this.name(); if (this.take('.')) return { op: 'col', t: b, n: this.name() }; return { op: 'col', t: w.v, n: b }; }
    return { op: 'col', n: w.v, quoted: w.quoted };
  }
  type() { let t = ''; while (this.w[this.i] && this.w[this.i].k === 'n' && !/^(PRIMARY|NOT|NULL|UNIQUE|DEFAULT|CHECK|REFERENCES|COLLATE|CONSTRAINT|GENERATED|AS)$/.test(this.w[this.i].up)) t += `${t && ' '}${this.w[this.i++].v}`; if (this.take('(')) { t += '('; while (!this.take(')')) t += String(this.w[this.i++].t ?? this.w[this.i - 1].v); t += ')'; } return t; }
  // ---- SELECT ----
  select() {
    if (this.take('WITH')) fail('WITH is not made here');
    const parts = [this.core()], ops = []; for (;;) { if (this.take('UNION', 'ALL')) ops.push('all'); else if (this.take('UNION')) ops.push('union'); else if (this.take('EXCEPT')) ops.push('except'); else if (this.take('INTERSECT')) ops.push('both'); else break; parts.push(this.core()); }
    const q = { parts, ops, order: this.take('ORDER', 'BY') ? this.sorting() : [] }; if (this.take('LIMIT')) { q.limit = this.expr(); if (this.take('OFFSET')) q.skip = this.expr(); else if (this.take(',')) { q.skip = q.limit; q.limit = this.expr(); } } return q;
  }
  sorting() { return this.list(() => { const e = this.expr(), down = !this.take('ASC') && this.take('DESC'); let nulls = null; if (this.take('NULLS')) nulls = this.name().toUpperCase(); return { e, down, nulls }; }); }
  core() {
    if (this.take('VALUES')) return { rows: this.list(() => { this.need('('); const l = this.list(() => this.expr()); this.need(')'); return l; }) };
    this.need('SELECT'); const one = this.take('DISTINCT'); this.take('ALL');
    const cols = this.list(() => { if (this.take('*')) return { star: true }; const w = this.w[this.i], n = this.w[this.i + 1], m = this.w[this.i + 2]; if (w && w.k === 'n' && n && n.v === '.' && m && m.v === '*') { this.i += 3; return { star: true, of: w.v }; } const at = this.i, e = this.expr(), to = this.i; let as = null; const x = this.w[this.i]; if (this.take('AS')) as = this.name(); else if (x && ((x.k === 'n' && !STOP.has(x.up)) || (x.k === 'v' && typeof x.v === 'string'))) as = this.name(); return { e, as, said: this.s.slice(this.w[at].from, this.w[to - 1].to) }; });
    const c = { cols, one, from: [], ons: [] };
    if (this.take('FROM')) { c.from.push(this.source()); for (;;) { let left = false; if (this.take(',')) { c.from.push(this.source()); c.ons.push({}); continue; } const nat = this.take('NATURAL'); if (this.take('LEFT')) { this.take('OUTER'); left = true; } else this.take('INNER') || this.take('CROSS'); if (!this.take('JOIN')) { if (nat || left) this.bad(); break; } c.from.push(this.source()); const o = { left, nat }; if (this.take('ON')) o.on = this.expr(); else if (this.take('USING')) o.using = this.names_(); c.ons.push(o); } }
    if (this.take('WHERE')) c.where = this.expr(); if (this.take('GROUP', 'BY')) c.group = this.list(() => this.expr()); if (this.take('HAVING')) c.having = this.expr(); return c;
  }
  source() { const s = {}; if (this.take('(')) { s.q = this.select(); this.need(')'); } else { s.table = this.name(); if (this.take('.')) s.table = this.name(); } const w = this.w[this.i]; if (this.take('AS')) s.as = this.name(); else if (w && w.k === 'n' && !STOP.has(w.up) && w.up !== 'INDEXED') s.as = this.name(); if (this.take('INDEXED', 'BY')) this.name(); else this.take('NOT', 'INDEXED'); return s; }
}

// ---- functions ----
const chars = (s) => [...s], like = (p, esc, glob) => { let r = ''; const c = chars(p); for (let i = 0; i < c.length; i++) { const x = c[i]; if (esc && x === esc) { r += (c[++i] ?? '').replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'); continue; } if (glob && x === '[') { let j = i + 1, neg = c[j] === '^'; if (neg) j++; let k = j; if (c[k] === ']') k++; while (k < c.length && c[k] !== ']') k++; r += `[${neg ? '^' : ''}${c.slice(j, k).join('').replace(/[\\\]^]/g, '\\$&')}]`; i = k; continue; } r += x === (glob ? '*' : '%') ? '[^]*' : x === (glob ? '?' : '_') ? '[^]' : x.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'); } return new RegExp(`^${glob ? r : r.replace(/[a-z]/gi, (l) => (/[a-z]/i.test(l) ? `[${l.toLowerCase()}${l.toUpperCase()}]` : l))}$`, 'u'); };
const matches = new Map(), match = (p, s, esc, glob) => { const k = `${glob}${esc}\0${p}`; let r = matches.get(k); if (!r) { if (matches.size > 200) matches.clear(); try { r = glob ? like(p, esc, true) : new RegExp(like(p, esc, false).source, 'u'); } catch { r = /$^/; } matches.set(k, r); } return r.test(s); };
const FN = {
  LENGTH: (v) => (v === null ? null : BigInt(v instanceof Uint8Array ? v.length : chars(asText(v)).length)), LOWER: (v) => (v === null ? null : CI(asText(v))), UPPER: (v) => (v === null ? null : asText(v).replace(/[a-z]/g, (c) => c.toUpperCase())), ABS: (v) => { const word = typeof v === 'string' || v instanceof Uint8Array; v = asNumber(v); if (word) v = Number(v); if (v === MIN) fail('integer overflow'); return v === null ? null : v < 0 ? -v : v; }, COALESCE: (...l) => l.find((v) => v !== null) ?? null, IFNULL: (a, b) => a ?? b, NULLIF: (a, b) => (a !== null && b !== null && order(a, b) === 0 ? null : a), TYPEOF: (v) => ({ object: v === null ? 'null' : 'blob', bigint: 'integer', number: 'real', string: 'text' })[typeof v],
  ROUND: (v, n = 0n) => { if (v === null || n === null) return null; v = Number(asNumber(v)); const d = Math.min(30, Math.max(0, Number(asInt(n)))); return d === 0 ? Math.sign(v) * Math.floor(Math.abs(v) + 0.5) + 0 : Number((v + Math.sign(v) * Math.abs(v) * 1e-16).toFixed(d)); }, RANDOM: () => BigInt.asIntN(64, (BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n) | BigInt(Math.floor(Math.random() * 2 ** 32))), HEX: (v) => { const b = v instanceof Uint8Array ? v : new TextEncoder().encode(asText(v) ?? ''); return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase(); }, QUOTE: (v) => (v === null ? 'NULL' : typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : v instanceof Uint8Array ? `X'${FN.HEX(v)}'` : asText(v)),
  SUBSTR: (v, a, n) => { if (v === null || a === null || n === null) return null; const c = v instanceof Uint8Array ? v : chars(asText(v)), l = c.length; let p = Number(asInt(a)), k = n === undefined ? l + Math.abs(p) + 1 : Number(asInt(n)), back = false; if (k < 0) { k = -k; back = true; } if (p < 0) { p += l; if (p < 0) { k = Math.max(0, k + p); p = 0; } } else if (p > 0) p--; else if (k > 0) k--; if (back) { p -= k; if (p < 0) { k += p; p = 0; } } k = Math.max(0, k); return v instanceof Uint8Array ? v.slice(p, p + k) : c.slice(p, p + k).join(''); }, REPLACE: (s, a, b) => (s === null || a === null || b === null ? null : asText(a) === '' ? asText(s) : asText(s).replaceAll(asText(a), () => asText(b))),
  TRIM: (s, c) => FN.LTRIM(FN.RTRIM(s, c), c), LTRIM: (s, c = ' ') => { if (s === null || c === null) return null; const l = chars(asText(s)), k = new Set(chars(asText(c))); while (l.length && k.has(l[0])) l.shift(); return l.join(''); }, RTRIM: (s, c = ' ') => { if (s === null || c === null) return null; const l = chars(asText(s)), k = new Set(chars(asText(c))); while (l.length && k.has(l.at(-1))) l.pop(); return l.join(''); }, INSTR: (s, p) => (s === null || p === null ? null : BigInt((() => { const i = asText(s).indexOf(asText(p)); return i < 0 ? 0 : chars(asText(s).slice(0, i)).length + 1; })())), CHAR: (...l) => String.fromCodePoint(...l.map((v) => Number(asInt(v)))), UNICODE: (v) => (v ? BigInt(asText(v).codePointAt(0)) : null), CHANGES: null, LAST_INSERT_ROWID: null,
  STRFTIME: (f, ...t) => { const d = moment(t); return d === null || f === null ? null : asText(f).replace(/%([a-zA-Z%])/g, (all, c) => { const p = (n, w = 2) => String(n).padStart(w, '0'), day = Math.floor((d - Date.UTC(new Date(d).getUTCFullYear(), 0, 1)) / 864e5), D = new Date(d); return { Y: p(D.getUTCFullYear(), 4), m: p(D.getUTCMonth() + 1), d: p(D.getUTCDate()), H: p(D.getUTCHours()), M: p(D.getUTCMinutes()), S: p(D.getUTCSeconds()), f: `${p(D.getUTCSeconds())}.${p(D.getUTCMilliseconds(), 3)}`, s: String(Math.floor(d / 1000)), j: p(day + 1, 3), w: String(D.getUTCDay()), J: String(d / 864e5 + 2440587.5), W: p(Math.floor((day + 7 - ((D.getUTCDay() + 6) % 7)) / 7)), '%': '%' }[c] ?? all; }); }, DATE: (...t) => FN.STRFTIME('%Y-%m-%d', ...t), TIME: (...t) => FN.STRFTIME('%H:%M:%S', ...t), DATETIME: (...t) => FN.STRFTIME('%Y-%m-%d %H:%M:%S', ...t), JULIANDAY: (...t) => { const d = moment(t); return d === null ? null : d / 864e5 + 2440587.5; },
};
FN.SUBSTRING = FN.SUBSTR;
/** The moment date functions are asked of: a time and what is added to it, in milliseconds; null when it is none. */
function moment([t = 'now', ...more]) {
  if (t === null) return null; let d; const s = asText(t).trim(), m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?)?(?:Z|([+-])(\d\d):(\d\d))?$/.exec(s), h = /^(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?$/.exec(s);
  if (s === 'now') d = Date.now(); else if (m) d = Date.UTC(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0, m[6] || 0) + Math.round((m[7] || 0) * 1000) - (m[8] ? (m[8] === '-' ? -1 : 1) * (m[9] * 60 + Number(m[10])) * 6e4 : 0); else if (h) d = Date.UTC(2000, 0, 1, h[1], h[2], h[3] || 0) + Math.round((h[4] || 0) * 1000); else if (/^[+-]?\d+(\.\d+)?$/.test(s)) { if (more.some((x) => asText(x) === 'unixepoch')) d = Number(s) * 1000; else d = Math.round((Number(s) - 2440587.5) * 864e5); } else return null;
  for (const x of more) { if (x === null) return null; const w = asText(x).toLowerCase().trim(), D = new Date(d), k = /^([+-]?\d+(?:\.\d+)?) (second|minute|hour|day|month|year)s?$/.exec(w); if (w === 'unixepoch' || w === 'localtime' || w === 'utc' || w === 'auto') continue; if (w === 'start of day') D.setUTCHours(0, 0, 0, 0); else if (w === 'start of month') { D.setUTCHours(0, 0, 0, 0); D.setUTCDate(1); } else if (w === 'start of year') { D.setUTCHours(0, 0, 0, 0); D.setUTCMonth(0, 1); } else if (/^weekday [0-6]$/.test(w)) D.setUTCDate(D.getUTCDate() + ((Number(w[8]) - D.getUTCDay() + 7) % 7)); else if (k) { const n = Number(k[1]), ms = { second: 1000, minute: 6e4, hour: 36e5, day: 864e5 }[k[2]]; if (ms) D.setTime(d + n * ms); else if (k[2] === 'month') D.setUTCMonth(D.getUTCMonth() + n); else D.setUTCFullYear(D.getUTCFullYear() + n); } else return null; d = D.getTime(); }
  return d;
}
const TOTALS = { COUNT: (l) => BigInt(l.length), SUM: (l) => (l.length ? TOTALS.add(l) : null), TOTAL: (l) => Number(TOTALS.add(l)), AVG: (l) => (l.length ? Number(TOTALS.add(l.map((v) => Number(asNumber(v))))) / l.length : null), MIN: (l, n) => l.reduce((a, b) => (order(b, a, n) < 0 ? b : a), l[0] ?? null), MAX: (l, n) => l.reduce((a, b) => (order(b, a, n) > 0 ? b : a), l[0] ?? null), GROUP_CONCAT: (l, n, sep = ',') => (l.length ? l.map(asText).join(sep) : null), add: (l) => { l = l.map((v) => { const n = asNumber(v); return typeof v === 'bigint' || typeof v === 'number' || /^\s*[+-]?\d+\s*$/.test(asText(v)) ? n : Number(n); }); if (l.every((v) => typeof v === 'bigint')) { const n = l.reduce((a, b) => a + b, 0n); if (n > MAX || n < MIN) fail('integer overflow'); return n; } return l.reduce((a, b) => a + Number(b), 0); } };

// ---- the database ----
export class Database {
  constructor() { this.tables = new Map(); this.indexes = new Map(); this.views = new Map(); this.pragmas = new Map([['user_version', 0n], ['foreign_keys', 0n], ['page_size', 4096n], ['max_page_count', 1073741823n]]); this.changes = 0; this.last = 0n; this.saved = []; this.plans = new Map(); }
  table(n) { const k = n.toLowerCase(), t = this.tables.get(k); if (t) return t; if (k === 'sqlite_master' || k === 'sqlite_schema') return this.master(); fail(`no such table: ${n}`); }
  master() { const t = shape('sqlite_master', ['type', 'name', 'tbl_name', 'rootpage', 'sql'].map((n) => ({ n, t: n === 'rootpage' ? 'INT' : 'TEXT' }))); let id = 1n; for (const [k, m] of [['table', this.tables], ['index', this.indexes], ['view', this.views]]) for (const o of m.values()) t.rows.set(id++, [k, o.name, o.of ?? o.name, id, o.sql]); return t; }
  /** Run one statement with its values: { cols, rows, changes, last }. */
  run(sql, args = []) {
    let plan = this.plans.get(sql); if (!plan) { const r = new Reader(sql); plan = this.statement(r, sql); r.take(';'); if (!r.end) { if (r.is(';')) { while (r.take(';')); } if (!r.end) plan.rest = true; } if (this.plans.size > 300) this.plans.clear(); this.plans.set(sql, plan); }
    if (args.length > plan.n) fail('bind or column index out of range', 25); if (!plan.reads) { this.touched = true; this.heard?.(); } return plan.go(args);   // (touched: a file of it is to write again)
  }
  statement(r, sql) {
    const done = (go) => ({ go: (a) => ({ cols: [], rows: [], changes: 0, ...go(a) }), n: r.n }), schema = (go) => done((a) => { const was = this.plans; this.plans = new Map(); void was; return go(a); });
    if (r.end) return done(() => ({}));
    if (r.is('SELECT') || r.is('VALUES') || r.is('WITH')) { const q = r.select(), e = this.env(null); let c = null; return { reads: true, go: (a) => { c ||= this.query(q, e); const rows = c.run({ args: a, up: null, row: null }); return { cols: c.cols, rows, changes: 0 }; }, get n() { return r.n; } }; }
    if (r.take('EXPLAIN')) fail('EXPLAIN is not made here');
    if (r.take('PRAGMA')) { let n = r.name().toLowerCase(); if (r.take('.')) n = r.name().toLowerCase(); let v; if (r.take('=')) { const neg = r.take('-'); v = r.w[r.i++]?.v; if (neg) v = -v; } else if (r.take('(')) { v = r.w[r.i++]?.v; r.need(')'); } return done(() => this.pragma(n, v)); }
    if (r.take('BEGIN')) { r.take('IMMEDIATE') || r.take('EXCLUSIVE') || r.take('DEFERRED'); r.take('TRANSACTION'); return done(() => { this.begin(); return {}; }); } if (r.take('COMMIT') || r.take('END')) { r.take('TRANSACTION'); return done(() => { this.commit(); return {}; }); }
    if (r.take('ROLLBACK')) { r.take('TRANSACTION'); if (r.take('TO')) { r.take('SAVEPOINT'); r.name(); return done(() => { const s = this.saved.at(-1); if (s) this.restore(s); return {}; }); } return done(() => { this.rollback(); return {}; }); } if (r.take('SAVEPOINT')) { r.name(); return done(() => { this.saved.push(this.snapshot()); return {}; }); } if (r.take('RELEASE')) { r.take('SAVEPOINT'); r.name(); return done(() => { this.commit(); return {}; }); }
    if (['VACUUM', 'ANALYZE', 'REINDEX', 'ATTACH', 'DETACH'].some((k) => r.is(k))) { r.i = r.w.length; return done(() => ({})); }
    if (r.take('CREATE')) return this.create(r, sql, schema);
    if (r.take('DROP')) { const k = r.name().toUpperCase(), maybe = r.take('IF', 'EXISTS'); let n = r.name(); if (r.take('.')) n = r.name(); return schema(() => { const m = { TABLE: this.tables, INDEX: this.indexes, VIEW: this.views, TRIGGER: new Map() }[k], key = n.toLowerCase(); if (!m.has(key) && !maybe) fail(`no such ${k.toLowerCase()}: ${n}`); m.delete(key); if (k === 'TABLE') for (const [i, x] of this.indexes) if (x.of.toLowerCase() === key) this.indexes.delete(i); return {}; }); }
    if (r.take('ALTER', 'TABLE')) { let n = r.name(); if (r.take('.')) n = r.name(); if (r.take('RENAME', 'TO')) { const to = r.name(); return schema(() => { const t = this.table(n); this.tables.delete(n.toLowerCase()); t.name = to; this.tables.set(to.toLowerCase(), t); for (const x of this.indexes.values()) if (x.of.toLowerCase() === n.toLowerCase()) x.of = to; return {}; }); } if (r.take('RENAME')) { r.take('COLUMN'); const a = r.name(); r.need('TO'); const b = r.name(); return schema(() => { const t = this.table(n), c = t.cols[at(t, a)]; c.n = b; return {}; }); } if (r.take('DROP')) { r.take('COLUMN'); const a = r.name(); return schema(() => { const t = this.table(n), i = at(t, a); t.cols.splice(i, 1); for (const w of t.rows.values()) w.splice(i, 1); if (t.key > i) t.key--; return {}; }); } r.need('ADD'); r.take('COLUMN'); const c = this.column(r, []); return schema(() => { const t = this.table(n); if (t.cols.some((x) => x.n.toLowerCase() === c.n.toLowerCase())) fail(`duplicate column name: ${c.n}`); const v = c.def ? kept(this.value(c.def, this.env(null))({ args: [] }), affinity(c.t)) : null; if (c.not && v === null) fail('Cannot add a NOT NULL column with default value NULL'); t.cols.push(c); for (const w of t.rows.values()) w.push(v); return {}; }); }
    if (r.is('INSERT') || r.is('REPLACE')) return this.insert(r, done); if (r.is('UPDATE')) return this.update(r, done); if (r.take('DELETE', 'FROM')) { const s = r.source(), w = r.take('WHERE') ? r.expr() : null; const f = this.rows(s, w, r); return done((a) => { const { t, ids } = f(a); for (const i of ids) t.rows.delete(i); return this.changed(ids.length); }); }
    r.bad();
  }
  changed(n) { this.changes = n; return { changes: n, last: this.last }; }
  pragma(n, v) { const one = (c, x) => ({ cols: [c], rows: [[x]] }); if (n === 'table_info') { const t = this.tables.get(String(v).toLowerCase()); return { cols: ['cid', 'name', 'type', 'notnull', 'dflt_value', 'pk'], rows: t ? t.cols.map((c, i) => [BigInt(i), c.n, c.t, c.not ? 1n : 0n, c.said ?? null, BigInt(t.pk.indexOf(i) + 1)]) : [] }; } if (n === 'integrity_check' || n === 'quick_check') return one(n, 'ok'); if (n === 'journal_mode') return one(n, typeof v === 'string' ? v.toLowerCase() : 'memory'); if (n === 'page_count') return one(n, BigInt(1 + this.tables.size + this.indexes.size)); if (n === 'database_list') return { cols: ['seq', 'name', 'file'], rows: [[0n, 'main', '']] }; if (v === undefined) return this.pragmas.has(n) ? one(n, this.pragmas.get(n)) : {}; this.pragmas.set(n, typeof v === 'string' ? (/^(on|yes|true)$/i.test(v) ? 1n : /^(off|no|false)$/i.test(v) ? 0n : v) : BigInt(v)); return {}; }
  // ---- transactions: what was there, taken back ----
  snapshot() { return { tables: new Map([...this.tables].map(([k, t]) => [k, { ...t, cols: t.cols.map((c) => ({ ...c })), rows: new Map([...t.rows].map(([i, r]) => [i, [...r]])) }])), indexes: new Map(this.indexes), views: new Map(this.views), pragmas: new Map(this.pragmas) }; }
  restore(s) { const c = this.snapshot.call(s); Object.assign(this, c); this.plans = new Map(); }
  begin() { if (this.saved.length) fail('cannot start a transaction within a transaction'); this.saved.push(this.snapshot()); } commit() { if (!this.saved.length) fail('cannot commit - no transaction is active'); this.saved.pop(); } rollback() { if (!this.saved.length) fail('cannot rollback - no transaction is active'); this.restore(this.saved[0]); this.saved.length = 0; }
  get within() { return this.saved.length > 0; }
  // ---- what tables are made of ----
  column(r, pk) { const c = { n: r.name(), t: r.type(), not: false, def: null, unique: false, nocase: false }; for (;;) { if (r.take('CONSTRAINT')) r.name(); else if (r.take('PRIMARY', 'KEY')) { c.down = !r.take('ASC') && r.take('DESC'); pk.push(c.n); this.clash(r); if (r.take('AUTOINCREMENT')) c.auto = true; } else if (r.take('NOT', 'NULL')) { c.not = true; this.clash(r); } else if (r.take('NULL')); else if (r.take('UNIQUE')) { c.unique = true; this.clash(r); } else if (r.take('DEFAULT')) { const i = r.i; c.def = r.unary(); c.said = r.w.slice(i, r.i).map((w) => w.t ?? w.v).join(''); if (c.def.op === 'col') c.def = /^CURRENT_/i.test(c.def.n) ? c.def : { op: 'v', v: c.def.n }; } else if (r.take('CHECK')) { r.need('('); c.check = r.expr(); r.need(')'); } else if (r.take('COLLATE')) c.nocase = r.name().toUpperCase() === 'NOCASE'; else if (r.take('REFERENCES')) this.refers(r); else return c; } }
  clash(r) { if (r.take('ON', 'CONFLICT')) return r.name().toUpperCase(); return null; }
  refers(r) { r.name(); if (r.is('(')) r.names_(); for (;;) { if (r.take('ON')) { r.name(); if (r.take('SET')) r.i++; else if (r.take('NO')) r.name(); else r.name(); } else if (r.take('MATCH')) r.name(); else if (r.take('DEFERRABLE') || r.take('NOT', 'DEFERRABLE')) { if (r.take('INITIALLY')) r.name(); } else return; } }
  create(r, sql, schema) {
    const temp = r.take('TEMP') || r.take('TEMPORARY'), unique = r.take('UNIQUE'), kind = r.name().toUpperCase(), maybe = r.take('IF', 'NOT', 'EXISTS'); let n = r.name(); if (r.take('.')) n = r.name(); const key = n.toLowerCase(), said = sql.trim().replace(/;\s*$/, '');
    if (kind === 'INDEX') { r.need('ON'); const of = r.name(), list = []; r.need('('); r.list(() => { const e = r.expr(); r.take('ASC') || r.take('DESC'); list.push(e.op === 'collate' ? e.a : e); }); r.need(')'); const where = r.take('WHERE') ? r.expr() : null; return schema(() => { if (this.indexes.has(key)) { if (maybe) return {}; fail(`index ${n} already exists`); } const t = this.table(of); const x = { name: n, of, sql: said, unique, temp: !!temp || !!t.temp }; if (unique && !where) { x.cols = list.map((e) => at(t, e.n)); const seen = new Set(); for (const w of t.rows.values()) { const k = x.cols.map((i) => w[i]); if (k.includes(null)) continue; const s = mark(k, t, x.cols); if (seen.has(s)) fail(`UNIQUE constraint failed: ${x.cols.map((i) => `${t.name}.${t.cols[i].n}`).join(', ')}`, 19); seen.add(s); } } this.indexes.set(key, x); return {}; }); }
    if (kind === 'VIEW') { r.need('AS'); const q = r.select(); return schema(() => { if (this.views.has(key)) { if (maybe) return {}; fail(`table ${n} already exists`); } this.views.set(key, { temp: !!temp, name: n, sql: said, q }); return {}; }); }
    if (kind !== 'TABLE') fail(`CREATE ${kind} is not made here`);
    if (r.take('AS')) { const q = r.select(), e = this.env(null); return schema((args) => { if (this.tables.has(key)) { if (maybe) return {}; fail(`table ${n} already exists`); } const c = this.query(q, e), t = shape(n, c.cols.map((x) => ({ n: x, t: '' }))); t.sql = said; let id = 1n; for (const w of c.run({ args })) t.rows.set(id++, w); this.tables.set(key, t); return {}; }); }
    r.need('('); const cols = [], pk = [], sets = []; do { if (r.take('CONSTRAINT')) r.name(); if (r.take('PRIMARY', 'KEY')) { pk.push(...r.names_()); this.clash(r); } else if (r.take('UNIQUE')) { sets.push(r.names_()); this.clash(r); } else if (r.take('FOREIGN', 'KEY')) { r.names_(); r.need('REFERENCES'); this.refers(r); } else if (r.take('CHECK')) { r.need('('); r.expr(); r.need(')'); } else cols.push(this.column(r, pk)); } while (r.take(',')); r.need(')'); while (r.take('WITHOUT', 'ROWID') || r.take('STRICT') || r.take(','));
    return schema(() => { if (this.tables.has(key)) { if (maybe) return {}; fail(`table ${n} already exists`); } const t = shape(n, cols); t.sql = said; t.temp = !!temp; t.pk = pk.map((c) => at(t, c)); if (t.pk.length === 1 && /^INTEGER$/i.test(cols[t.pk[0]].t) && !cols[t.pk[0]].down) t.key = t.pk[0]; else if (t.pk.length) t.sets.push(t.pk); for (const [i, c] of cols.entries()) if (c.unique && i !== t.key) t.sets.push([i]); for (const s of sets) t.sets.push(s.map((c) => at(t, c))); this.tables.set(key, t); return {}; });
  }
  uniques(t) { return [...t.sets, ...[...this.indexes.values()].filter((x) => x.cols && x.of.toLowerCase() === t.name.toLowerCase()).map((x) => x.cols)]; }
  /** A row checked and put in its table: false when a clash says to leave it. */
  put(t, id, row, how, was = null) {
    const no = (i) => fail(`NOT NULL constraint failed: ${t.name}.${t.cols[i].n}`, 19), hit = [];
    for (const [i, c] of t.cols.entries()) if (c.not && row[i] === null && i !== t.key) { if (how === 'IGNORE') return false; if (how === 'REPLACE' && c.def) row[i] = kept(this.value(c.def, this.env(null))({ args: [] }), c.a); if (row[i] === null) no(i); }
    if (id !== was && t.rows.has(id)) hit.push([id, [t.key]]);
    for (const s of this.uniques(t)) { const k = s.map((i) => row[i]); if (k.includes(null)) continue; for (const [j, w] of t.rows) if (j !== was && s.every((i, n) => order(w[i], k[n], t.cols[i].nocase) === 0)) { hit.push([j, s]); break; } }
    if (hit.length) { if (how === 'IGNORE') return false; if (how !== 'REPLACE') fail(`UNIQUE constraint failed: ${hit[0][1].map((i) => `${t.name}.${i < 0 ? 'rowid' : t.cols[i].n}`).join(', ')}`, 19); for (const [j] of hit) t.rows.delete(j); }
    if (was !== null) t.rows.delete(was); const late = id < t.high; t.rows.set(id, row); if (late) t.rows = new Map([...t.rows].sort(([a], [b]) => (a < b ? -1 : 1))); else t.high = id; if (id > t.top) t.top = id; return true;
  }
  insert(r, done) {
    let how = null; if (r.take('REPLACE')) how = 'REPLACE'; else { r.need('INSERT'); if (r.take('OR')) how = r.name().toUpperCase(); } r.need('INTO'); let n = r.name(); if (r.take('.')) n = r.name(); if (r.take('AS')) r.name(); const names = r.is('(') ? r.names_() : null, bare = r.take('DEFAULT', 'VALUES'), q = bare ? null : r.select(); if (r.is('ON')) fail('ON CONFLICT is not made here'); const e = this.env(null); let c = null;
    return done((args) => {
      const t = this.table(n), to = names ? names.map((x) => (at(t, x, true))) : t.cols.map((x, i) => i); c ||= q && this.query(q, e); const rows = bare ? [[]] : c.run({ args }); if (!bare && c.cols.length !== to.length) fail(names ? `${c.cols.length} values for ${to.length} columns` : `table ${t.name} has ${to.length} columns but ${c.cols.length} values were supplied`); let k = 0;
      const undo = rows.length > 1 && !this.within ? this.snapshot() : null;
      try { for (const v of rows) { const w = t.cols.map((x) => (x.def ? this.value(x.def, e)({ args: [] }) : null)); let id = null; if (!bare) to.forEach((i, j) => { if (i < 0) id = asInt(v[j]); else w[i] = v[j]; }); for (const [i, x] of t.cols.entries()) w[i] = kept(w[i], x.a); if (t.key >= 0) { id = w[t.key]; if (id !== null && typeof id !== 'bigint') fail('datatype mismatch', 20); } if (id === null) id = this.next(t); if (t.key >= 0) w[t.key] = id; if (this.put(t, id, w, how)) { k++; this.last = id; } } } catch (x) { if (undo) this.restore(undo); throw x; }
      return this.changed(k);
    });
  }
  next(t) { if (t.key >= 0 && t.cols[t.key].auto) return t.top + 1n; let m = 0n; for (const i of t.rows.keys()) if (i > m) m = i; return m + 1n; }
  /** The rows of a table that a condition keeps. */
  rows(s, where, r) { void r; let f = null, src; return (args) => { const t = this.table(s.table); if (!f) { src = this.env(null, [{ as: s.as || s.table, cols: t.cols.map((c) => c.n), a: t.cols.map((c) => c.a), nc: t.cols.map((c) => c.nocase), rowid: true, key: t.key }]); f = where ? this.value(where, src) : () => 1n; } const ids = []; for (const [id, w] of t.rows) if (truth(f({ args, row: [w], ids: [id] }))) ids.push(id); return { t, ids, src }; }; }
  update(r, done) {
    r.need('UPDATE'); let how = null; if (r.take('OR')) how = r.name().toUpperCase(); const s = r.source(); r.need('SET'); const sets = r.list(() => { if (r.is('(')) { const l = r.names_(); r.need('='); const e = r.unary(); return l.map((n, i) => [n, e.l ? e.l[i] : e]); } const n = r.name(); r.need('='); return [[n, r.expr()]]; }).flat(), w = r.take('WHERE') ? r.expr() : null, f = this.rows(s, w, r); let v = null;
    return done((args) => { const { t, ids, src } = f(args); v ||= sets.map(([n, e]) => [at(t, n, true), this.value(e, src)]); const undo = ids.length > 1 && !this.within ? this.snapshot() : null; let k = 0; try { for (const id of ids) { const old = t.rows.get(id); if (!old) continue; const w2 = [...old]; let to = id; for (const [i, g] of v) { const x = g({ args, row: [old], ids: [id] }); if (i < 0 || i === t.key) { to = kept(x, 'I'); if (typeof to !== 'bigint') fail('datatype mismatch', 20); if (i >= 0) w2[i] = to; } else w2[i] = kept(x, t.cols[i].a); } if (to === id && !this.uniques(t).length && !t.cols.some((c) => c.not)) t.rows.set(id, w2); else if (!this.put(t, to, w2, how, id)) continue; k++; } } catch (x) { if (undo) this.restore(undo); throw x; } return this.changed(k); });
  }

  // ---- names and expressions ----
  env(up, src = []) { return { up, src }; }
  find(e, env) {
    const n = e.n.toLowerCase(), t = e.t && e.t.toLowerCase(); let deep = 0;
    for (let s = env; s; s = s.up, deep++) { const hit = []; s.src.forEach((x, i) => { if (t && x.as.toLowerCase() !== t) return; const j = x.cols.findIndex((c) => c.toLowerCase() === n); if (j >= 0) { if (!(x.hide && x.hide.has(n) && !t)) hit.push([i, j, x.a[j], x.nc && x.nc[j]]); } else if (x.rowid && ['rowid', '_rowid_', 'oid'].includes(n)) hit.push([i, -1, 'I', false]); }); if (hit.length > 1) fail(`ambiguous column name: ${e.t ? `${e.t}.` : ''}${e.n}`); if (hit.length) return { deep, i: hit[0][0], j: hit[0][1], a: hit[0][2], nc: hit[0][3] }; if (s.as && !t && s.as.has(n)) return { deep, as: s.as.get(n) }; }
    return null;
  }
  /** An expression as a function of { args, row, ids, up, group }; what it is of is kept on it: `a` its affinity, `nc` NOCASE. */
  value(e, env) {
    const V = (x) => this.value(x, env), set = (f, a, nc) => { if (a) f.a = a; if (nc) f.nc = true; return f; };
    switch (e.op) {
      case 'v': { const v = e.v; return () => v; } case '?': { const n = e.n; return (c) => c.args[n] ?? null; } case 'paren': return V(e.a);
      case 'col': { const h = this.find(e, env); if (!h) { if (/^current_(date|time|timestamp)$/i.test(e.n)) { const f = { DATE: FN.DATE, TIME: FN.TIME, STAMP: FN.DATETIME }[/STAMP$/i.test(e.n) ? 'STAMP' : e.n.slice(8).toUpperCase()]; return () => f('now'); } if (/^(true|false)$/i.test(e.n)) { const v = /^true$/i.test(e.n) ? 1n : 0n; return () => v; } if (e.quoted) { const v = e.n; return () => v; } fail(`no such column: ${e.t ? `${e.t}.` : ''}${e.n}`); } if (h.as) { const f = this.value(h.as, { ...env, as: null }); return f; } const { deep, i, j, a, nc } = h; if (!deep) return set(j < 0 ? (c) => c.ids[i] : (c) => { const r = c.row[i]; return r ? r[j] : null; }, a, nc); return set((c) => { for (let k = 0; k < deep; k++) c = c.up; if (j < 0) return c.ids[i]; const r = c.row[i]; return r ? r[j] : null; }, a, nc); }
      case 'and': { const a = V(e.a), b = V(e.b); return (c) => { const x = truth(a(c)); if (x === false) return 0n; const y = truth(b(c)); return y === false ? 0n : x === null || y === null ? null : 1n; }; } case 'or': { const a = V(e.a), b = V(e.b); return (c) => { const x = truth(a(c)); if (x) return 1n; const y = truth(b(c)); return y ? 1n : x === null || y === null ? null : 0n; }; }
      case 'not': { const a = V(e.a); return (c) => { const x = truth(a(c)); return x === null ? null : x ? 0n : 1n; }; } case 'isnull': { const a = V(e.a), n = !!e.not; return (c) => bool((a(c) === null) !== n); }
      case 'cmp': { if (e.a.op === 'row') { const l = e.a.l.map((x, i) => this.value({ op: 'cmp', o: '=', a: x, b: e.b.l[i] }, env)); return (c) => { const v = l.map((f) => f(c)); const all = v.includes(0n) ? 0n : v.includes(null) ? null : 1n; return e.o === '=' || all === null ? all : 1n - all; }; } const f = this.pair(V(e.a), V(e.b)), t = { '=': (n) => n === 0, '<>': (n) => n !== 0, '<': (n) => n < 0, '<=': (n) => n <= 0, '>': (n) => n > 0, '>=': (n) => n >= 0 }[e.o]; return (c) => { const n = f(c); return n === null ? null : t(n) ? 1n : 0n; }; }
      case 'is': { const a = V(e.a), b = V(e.b), f = this.pair(a, b), n = !!e.not; return (c) => { const x = a(c), y = b(c); return bool((x === null || y === null ? x === y : f(c) === 0) !== n); }; } case 'between': { const lo = this.pair(V(e.a), V(e.lo)), hi = this.pair(V(e.a), V(e.hi)), n = !!e.not; return (c) => { const x = lo(c), y = hi(c), r = (x !== null && x < 0) || (y !== null && y > 0) ? false : x === null || y === null ? null : true; return r === null ? null : bool(r !== n); }; }
      case 'in': { const a = V(e.a), n = !!e.not; if (e.q) { const q = this.query(e.q, this.env(env)), k = a.a && a.a !== 'B' ? a.a : q.a && q.a[0]; return (c) => { const x = a(c), l = q.run({ args: c.args, up: c }); if (!l.length) return bool(n); if (x === null) return null; const y = numeric(k) ? kept(x, 'N') : x; if (l.some((r) => r[0] !== null && order(y, numeric(k) ? kept(r[0], 'N') : r[0], a.nc) === 0)) return bool(!n); return l.some((r) => r[0] === null) ? null : bool(n); }; } const l = e.l.map((x) => { const g = V(x); return (c) => { const v = g(c); return a.a === undefined || a.a === 'B' ? v : kept(v, a.a === 'T' ? 'T' : 'N'); }; }); return (c) => { const x = a(c); if (!l.length) return bool(n); if (x === null) return null; let none = false; for (const f of l) { const y = f(c); if (y === null) none = true; else if (order(x, y, a.nc) === 0) return bool(!n); } return none ? null : bool(n); }; }
      case 'LIKE': case 'GLOB': { const a = V(e.a), b = V(e.b), s = e.esc && V(e.esc), g = e.op === 'GLOB', n = !!e.not; return (c) => { const x = a(c), y = b(c); return x === null || y === null ? null : bool(match(asText(y), asText(x), s ? asText(s(c)) : '', g) !== n); }; }
      case 'join': { const a = V(e.a), b = V(e.b); return (c) => { const x = a(c), y = b(c); return x === null || y === null ? null : asText(x) + asText(y); }; } case 'collate': { const a = V(e.a), f = (c) => a(c); f.a = a.a; f.nc = e.n === 'NOCASE'; f.own = true; return f; }
      case 'neg': { const a = V(e.a); return (c) => { const v = asNumber(a(c)); return v === null ? null : typeof v === 'bigint' ? whole(-v) : -v; }; } case 'plus': { const a = V(e.a); return (c) => a(c); } case 'inv': { const a = V(e.a); return (c) => { const v = a(c); return v === null ? null : ~asInt(v); }; }
      case 'num': { const a = V(e.a), b = V(e.b), o = e.o; return (c) => { let x = asNumber(a(c)), y = asNumber(b(c)); if (x === null || y === null) return null; if (o === '&' || o === '|' || o === '<<' || o === '>>') { x = asInt(x); y = asInt(y); if (o === '&') return x & y; if (o === '|') return x | y; if (o === '>>') y = -y; return y >= 64n ? 0n : y <= -64n ? (x < 0n ? -1n : 0n) : BigInt.asIntN(64, y >= 0n ? x << y : x >> -y); } if (o === '%') { const real_ = typeof x === 'number' || typeof y === 'number'; x = asInt(x); y = asInt(y); return y === 0n ? null : real_ ? Number(x % y) : x % y; } if (typeof x === 'bigint' && typeof y === 'bigint') { if (o === '/') return y === 0n ? null : whole(x / y); return whole(o === '+' ? x + y : o === '-' ? x - y : x * y); } x = Number(x); y = Number(y); const v = o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : y === 0 ? null : x / y; return Number.isNaN(v) ? null : v; }; }
      case 'cast': { const a = V(e.a), t = e.t; return set((c) => { const v = a(c); if (v === null) return null; return t === 'I' ? asInt(v) : t === 'R' ? Number(asNumber(v)) : t === 'T' ? asText(v) : t === 'B' ? (v instanceof Uint8Array ? v : new TextEncoder().encode(asText(v))) : asNumber(v); }, t); }
      case 'case': { const a = e.a && V(e.a), l = e.l.map(([w, t]) => [a ? this.pair(a, V(w)) : V(w), V(t)]), z = e.e ? V(e.e) : () => null; return (c) => { for (const [w, t] of l) if (a ? w(c) === 0 : truth(w(c))) return t(c); return z(c); }; }
      case 'exists': { const q = this.query(e.q, this.env(env)); return (c) => bool(q.run({ args: c.args, up: c }, 1).length > 0); } case 'one': { const q = this.query(e.q, this.env(env)); return set((c) => { const l = q.run({ args: c.args, up: c }, 1); return l.length ? l[0][0] : null; }, q.a && q.a[0]); }
      case 'row': fail('row value misused');
      case 'fn': { const many = e.f in TOTALS && e.f !== 'add' && !((e.f === 'MIN' || e.f === 'MAX') && e.l.length > 1); if (many) { const l = e.l.map(V), sep = e.f === 'GROUP_CONCAT' && l[1], k = TOTALS[e.f]; if (env.lone) fail(`misuse of aggregate: ${e.f}()`); return (c) => { let v = e.star ? c.group : c.group.map((g) => l[0](g)).filter((x) => x !== null); if (e.one) { const s = new Set(); v = v.filter((x) => { const m = mark([x]); if (s.has(m)) return false; s.add(m); return true; }); } return k(v, l[0] && l[0].nc, sep && c.group.length ? asText(sep(c.group[0])) : undefined); }; } if (e.f === 'CHANGES') return () => BigInt(this.changes); if (e.f === 'LAST_INSERT_ROWID') return () => this.last; const l = e.l.map(V); if (e.f === 'MIN' || e.f === 'MAX') { const s = e.f === 'MIN' ? -1 : 1; return (c) => { const v = l.map((f) => f(c)); return v.includes(null) ? null : v.reduce((a, b) => (order(b, a, l[0].nc) * s > 0 ? b : a)); }; } if (e.f === 'LIKE' || e.f === 'GLOB') return (c) => { const [p, x, q] = l.map((f) => f(c)); return p === null || x === null ? null : bool(match(asText(p), asText(x), q ? asText(q) : '', e.f === 'GLOB')); }; const f = FN[e.f]; if (!f) fail(`no such function: ${e.said}`); return (c) => f(...l.map((g) => g(c))); }
      default: fail(`${e.op} is not made here`);
    }
  }
  /** Two values compared, a column's kind asked of the other side. */
  pair(a, b) { const p = a.a, q = b.a, nc = a.own ? a.nc : b.own ? b.nc : p !== undefined ? a.nc : b.nc, right = numeric(p) && !numeric(q) ? 'N' : p === 'T' && q === undefined ? 'T' : null, left = numeric(q) && !numeric(p) ? 'N' : q === 'T' && p === undefined ? 'T' : null; return (c) => { let x = a(c), y = b(c); if (x === null || y === null) return null; if (left) x = kept(x, left); if (right) y = kept(y, right); return order(x, y, nc); }; }

  // ---- SELECT ----
  query(q, env) {
    const parts = q.parts.map((p) => this.part(p, { ...env, src: [] }, q)), cols = parts[0].cols; for (const p of parts) if (p.cols.length !== cols.length) fail('SELECTs to the left and right of a compound operator do not have the same number of result columns');
    const limit = q.limit && this.value(q.limit, this.env(null)), skip = q.skip && this.value(q.skip, this.env(null)), one = parts.length === 1, sorts = q.order.map((o) => { const n = o.e.op === 'v' && typeof o.e.v === 'bigint' ? Number(o.e.v) - 1 : o.e.op === 'col' && !o.e.t ? cols.findIndex((c, i) => (parts[0].named[i] || (one ? null : c) || '').toLowerCase() === o.e.n.toLowerCase()) : -1; if (n >= cols.length) fail('ORDER BY term out of range - should be between 1 and ' + cols.length); const f = n >= 0 ? null : one ? parts[0].sort(o.e) : fail('1st ORDER BY term does not match any column in the result set'); return { n, f, nc: f ? f.nc : parts[0].nc[n], s: o.down ? -1 : 1, nulls: o.nulls }; });
    const run = (c, most = Infinity) => {
      let rows = parts[0].run(c, sorts.length || !one ? Infinity : most + (skip ? 1e9 : 0), sorts); parts.slice(1).forEach((p, i) => { const more = p.run(c, Infinity, []), k = q.ops[i]; if (k === 'all') rows = rows.concat(more); else { const has = new Set(more.map((r) => mark(r.v))); const seen = new Set(), pick = (l) => l.filter((r) => { const m = mark(r.v); if (seen.has(m)) return false; seen.add(m); return true; }); rows = k === 'union' ? pick(rows.concat(more)) : pick(rows).filter((r) => has.has(mark(r.v)) === (k === 'both')); rows.sort((x, y) => { for (let j = 0; j < x.v.length; j++) { const n = order(x.v[j], y.v[j]); if (n) return n; } return 0; }); } });
      if (sorts.length) rows.sort((x, y) => { for (let i = 0; i < sorts.length; i++) { const s = sorts[i], a = s.n >= 0 ? x.v[s.n] : x.k[i], b = s.n >= 0 ? y.v[s.n] : y.k[i]; if (s.nulls && (a === null) !== (b === null)) return (a === null) === (s.nulls === 'FIRST') ? -1 : 1; const n = order(a, b, s.nc); if (n) return n * s.s; } return 0; });
      let from = 0, to = most; if (skip) from = Math.max(0, Number(asInt(skip(c)) ?? 0n)); if (limit) { const n = Number(asInt(limit(c)) ?? -1n); if (n >= 0) to = Math.min(to, n); } return rows.slice(from, to === Infinity ? undefined : from + to).map((r) => r.v);
    };
    return { cols, a: parts[0].a, run };
  }
  part(p, env, q) {
    if (p.rows) { const l = p.rows.map((r) => r.map((e) => this.value(e, env))); return { cols: l[0].map((x, i) => `column${i + 1}`), named: l[0].map(() => null), nc: [], a: [], sort: () => fail('no such column'), run: (c) => l.map((r) => ({ v: r.map((f) => f({ ...c, row: [], ids: [] })) })) }; }
    const from = p.from.map((s) => { const view = s.table && this.views.get(s.table.toLowerCase()); if (s.q || view) { const x = this.query(s.q || view.q, this.env(env.up)); return { as: s.as || s.table || '', cols: x.cols, a: x.a || x.cols.map(() => 'B'), rows: (c) => x.run({ args: c.args, up: c.up }).map((r) => [null, r]) }; } const t = this.table(s.table); return { as: s.as || s.table, cols: t.cols.map((c) => c.n), a: t.cols.map((c) => c.a), nc: t.cols.map((c) => c.nocase), rowid: true, t, key: t.key, rows: () => this.table(s.table).rows }; });
    env.src = from; const ons = p.ons.map((o, i) => { const right = from[i + 1], same = o.using || (o.nat ? right.cols.filter((c) => from.slice(0, i + 1).some((f) => f.cols.some((d) => d.toLowerCase() === c.toLowerCase()))) : null), all = []; if (same) { right.hide = new Set(same.map((c) => c.toLowerCase())); for (const c of same) { const l = from.slice(0, i + 1).find((f) => f.cols.some((d) => d.toLowerCase() === c.toLowerCase())); if (!l) fail(`cannot join using column ${c} - column not present in both tables`); all.push(this.value({ op: 'cmp', o: '=', a: { op: 'col', t: l.as, n: c }, b: { op: 'col', t: right.as, n: c } }, env)); } } if (o.on) all.push(this.value(o.on, env)); return { left: o.left, ok: (c) => all.every((f) => truth(f(c))) }; });
    const outs = p.cols.flatMap((c) => { if (!c.star) return [{ e: c.e, n: c.as || (c.e.op === 'col' ? this.called(c.e, env) : c.said), as: c.as || (c.e.op === 'col' ? c.e.n : null) }]; if (!from.length) fail('no tables specified'); const l = from.filter((f) => !c.of || f.as.toLowerCase() === c.of.toLowerCase()); if (!l.length) fail(`no such table: ${c.of}`); return l.flatMap((f) => f.cols.filter((x) => c.of || !(f.hide && f.hide.has(x.toLowerCase()))).map((x) => ({ e: { op: 'col', t: f.as, n: x }, n: x, as: x }))); });
    const names = new Map(outs.filter((o) => o.as).map((o) => [o.as.toLowerCase(), o.e])), later = { ...env, as: names }, f = outs.map((o) => this.value(o.e, env)), where = p.where && this.value(p.where, { ...later, lone: true }), group = p.group && p.group.map((e) => this.value(e.op === 'v' && typeof e.v === 'bigint' ? outs[Number(e.v) - 1].e : e, later)), having = p.having && this.value(p.having, later), total = !!group || outs.some((o) => totals(o.e)) || (p.having && totals(p.having)) || q.order.some((o) => totals(o.e));
    /** An index of a table by its key, when the condition asks for one value of it. */
    const pick = p.where && from[0] && from[0].t && !(from.length > 1 && p.ons.some((o) => o.left)) ? this.keyed(p.where, from[0], env) : null;
    return { cols: outs.map((o) => o.n), named: outs.map((o) => o.as), nc: f.map((g) => g.nc), a: f.map((g) => g.a), sort: (e) => this.value(e, later),
      run: (c, most, sorts) => {
        const rows = [], keys = sorts.filter((s) => s.f).length, ctx = { args: c.args, up: c.up, row: [], ids: [] }, sets = []; const seen = p.one && new Set();
        const out = (x) => { if (having && !truth(having(x))) return true; const v = f.map((g) => g(x)); if (seen) { const m = mark(v); if (seen.has(m)) return true; seen.add(m); } rows.push({ v, k: keys ? sorts.map((s) => (s.f ? s.f(x) : null)) : null }); return rows.length < most; };
        const go = (i) => { if (i === from.length) { if (where && !truth(where(ctx))) return true; if (total) { sets.push({ args: ctx.args, up: ctx.up, row: [...ctx.row], ids: [...ctx.ids] }); return true; } return out(ctx); } let any = false; const on = i && ons[i - 1]; if (!i && pick) { const id = kept(pick(ctx), 'I'), w = typeof id === 'bigint' && from[0].rows(ctx).get(id); if (!w) return true; ctx.row[0] = w; ctx.ids[0] = id; return go(1); } for (const [id, w] of from[i].rows(ctx)) { ctx.row[i] = w; ctx.ids[i] = id; if (on && !on.ok(ctx)) continue; any = true; if (!go(i + 1)) return false; } if (!any && on && on.left) { ctx.row[i] = null; ctx.ids[i] = null; if (!go(i + 1)) return false; } return true; };
        go(0);
        if (total) { const by = new Map(); if (!group) by.set('', { ...(sets[0] || { args: c.args, up: c.up, row: from.map(() => null), ids: from.map(() => null) }), group: sets }); else for (const s of sets) { const m = mark(group.map((g) => { const v = g(s); return g.nc && typeof v === 'string' ? CI(v) : v; })); if (!by.has(m)) by.set(m, { ...s, group: [], k: group.map((g) => g(s)) }); by.get(m).group.push(s); } const all = [...by.values()]; if (group) all.sort((x, y) => { for (let i = 0; i < group.length; i++) { const n = order(x.k[i], y.k[i], group[i].nc); if (n) return n; } return 0; }); const low = !group || outs.length ? outs.find((o) => o.e.op === 'fn' && (o.e.f === 'MIN' || o.e.f === 'MAX') && o.e.l.length === 1) : null; for (const x of all) { if (low && x.group.length) { const g = this.value(low.e.l[0], env), s = low.e.f === 'MIN' ? -1 : 1, b = x.group.filter((y) => g(y) !== null).reduce((a, y) => (a === null || order(g(y), g(a)) * s > 0 ? y : a), null); if (b) { x.row = b.row; x.ids = b.ids; } } if (!out(x)) break; } }
        return rows;
      } };
  }
  called(e, env) { const h = this.find(e, env), s = h && !h.deep && !h.as && env.src[h.i], j = s && h.j < 0 ? s.key : h && h.j; return s && j >= 0 ? s.cols[j] : e.n; }
  keyed(w, s, env) { if (w.op === 'paren') return this.keyed(w.a, s, env); if (w.op === 'and') return this.keyed(w.a, s, env) || this.keyed(w.b, s, env); if (w.op !== 'cmp' || w.o !== '=' || s.key === undefined) return null; const k = (e) => { if (e.op !== 'col' || (e.t && e.t.toLowerCase() !== s.as.toLowerCase())) return false; const h = this.find(e, env); return h && !h.deep && h.i === 0 && (h.j === -1 || h.j === s.key); }, v = (e) => (e.op === 'v' || e.op === '?' ? this.value(e, env) : null); return k(w.a) ? v(w.b) : k(w.b) ? v(w.a) : null; }
}
/** The database a file of SQLite's holds: its tables' pages read, its indexes made again. */
export function opened(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), db = new Database(); if (new TextDecoder('latin1').decode(b.subarray(0, 15)) !== 'SQLite format 3') fail('file is not a database', 26); if (b.length < 512) return db;
  const size = v.getUint16(16) === 1 ? 65536 : v.getUint16(16), use = size - b[20], text = new TextDecoder([, 'utf-8', 'utf-16le', 'utf-16be'][v.getUint32(56)] || 'utf-8'); db.pragmas.set('user_version', BigInt(v.getInt32(60)));
  const varint = (d, o) => { let n = 0n; for (let i = 0; i < 9; i++) { const x = d[o++]; if (i === 8) { n = (n << 8n) | BigInt(x); break; } n = (n << 7n) | BigInt(x & 127); if (x < 128) break; } return [BigInt.asIntN(64, n), o]; };
  const row = (d) => { let [n, o] = varint(d, 0), at = Number(n); const end = at, out = [], w = new DataView(d.buffer, d.byteOffset, d.length); while (o < end) { let k; [k, o] = varint(d, o); k = Number(k); if (k === 0) out.push(null); else if (k <= 6) { const l = [1, 2, 3, 4, 6, 8][k - 1]; let x = 0n; for (let i = 0; i < l; i++) x = (x << 8n) | BigInt(d[at + i]); out.push(BigInt.asIntN(8 * l, x)); at += l; } else if (k === 7) { out.push(w.getFloat64(at)); at += 8; } else if (k < 10) out.push(BigInt(k - 8)); else { const l = (k - 12) >> 1, x = d.slice(at, at + l); at += l; out.push(k & 1 ? text.decode(x) : x); } } return out; };
  const read = function* (page) {
    const p = (page - 1) * size, h = page === 1 ? p + 100 : p, kind = b[h], n = v.getUint16(h + 3); if (kind === 5) { for (let i = 0; i < n; i++) yield* read(v.getUint32(p + v.getUint16(h + 12 + 2 * i))); yield* read(v.getUint32(h + 8)); return; } if (kind !== 13) fail('a table WITHOUT ROWID is not read here');
    for (let i = 0; i < n; i++) { let o = p + v.getUint16(h + 8 + 2 * i), len, id; [len, o] = varint(b, o); [id, o] = varint(b, o); len = Number(len); const most = use - 35, least = Math.floor(((use - 12) * 32) / 255) - 23, k = least + ((len - least) % (use - 4)), here = len <= most ? len : k <= most ? k : least, d = new Uint8Array(len); d.set(b.subarray(o, o + here)); let next = here < len ? v.getUint32(o + here) : 0, at = here; while (next && at < len) { const q = (next - 1) * size, c = Math.min(use - 4, len - at); d.set(b.subarray(q + 4, q + 4 + c), at); at += c; next = v.getUint32(q); } yield [id, row(d)]; }
  };
  const all = [...read(1)].map(([, r]) => r); for (const [kind, n, , root, sql] of all) { if (kind !== 'table' || n.startsWith('sqlite_')) continue; db.run(sql); const t = db.table(n); for (const [id, r] of read(Number(root))) { while (r.length < t.cols.length) { const c = t.cols[r.length]; r.push(c.def ? kept(db.value(c.def, db.env(null))({ args: [] }), c.a) : null); } if (t.key >= 0) r[t.key] = id; for (const [i, c] of t.cols.entries()) if (c.a === 'R' && typeof r[i] === 'bigint') r[i] = Number(r[i]); t.rows.set(id, r); t.high = id; if (id > t.top) t.top = id; } }
  for (const [kind, n, , , sql] of all) if (sql && (kind === 'index' || kind === 'view')) { try { db.run(sql); } catch (e) { if (!(e instanceof SqlError)) throw e; void n; } } const seq = all.find((r) => r[1] === 'sqlite_sequence'); if (seq) for (const [, [n, top]] of read(Number(seq[3]))) if (db.tables.has(n.toLowerCase())) db.table(n).top = top; db.plans.clear(); return db;
}
/** A file of SQLite's holding the database: its tables' rows, its indexes' keys (sorted by the database itself), its views,
 *  sqlite_sequence; pages of 4096 bytes, what spills over in overflow pages. opened() reads it back, and so does SQLite. */
export function written(db) {
  const SIZE = 4096, pages = [null, new Uint8Array(4096)], enc = new TextEncoder(), page = () => { pages.push(new Uint8Array(SIZE)); return pages.length - 1; };
  const varint = (n) => { n = BigInt.asUintN(64, BigInt(n)); if (n >> 56n) { const out = [Number(n & 255n)]; n >>= 8n; for (let i = 0; i < 8; i++) { out.unshift(Number(n & 127n) | (i ? 128 : 0)); n >>= 7n; } return out; } const out = [Number(n & 127n)]; for (n >>= 7n; n; n >>= 7n) out.unshift(Number(n & 127n) | 128); return out; };
  const record = (vals) => {
    const types = [], body = [];
    for (const v of vals) {
      if (v === null || v === undefined) { types.push(0); continue; }
      if (typeof v === 'bigint') { if (v === 0n) { types.push(8); continue; } if (v === 1n) { types.push(9); continue; } const [t, n] = v >= -128n && v < 128n ? [1, 1] : v >= -32768n && v < 32768n ? [2, 2] : v >= -8388608n && v < 8388608n ? [3, 3] : v >= -2147483648n && v < 2147483648n ? [4, 4] : v >= -(2n ** 47n) && v < 2n ** 47n ? [5, 6] : [6, 8]; types.push(t); for (let i = n - 1; i >= 0; i--) body.push(Number(BigInt.asUintN(8, v >> BigInt(8 * i)))); continue; }
      if (typeof v === 'number') { types.push(7); const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); body.push(...b); continue; }
      const b = typeof v === 'string' ? enc.encode(v) : v; types.push(b.length * 2 + (typeof v === 'string' ? 13 : 12)); for (const x of b) body.push(x);
    }
    let head = types.flatMap(varint), n = head.length + 1; while (varint(n).length + head.length > n) n++; return Uint8Array.from([...varint(n), ...head, ...body]);
  };
  // A cell's payload: as much here as SQLite keeps, the rest in a chain of overflow pages.
  const U = SIZE, MIN = Math.floor(((U - 12) * 32) / 255) - 23;
  const spilled = (pay, most) => { if (pay.length <= most) return [...pay]; const k = MIN + ((pay.length - MIN) % (U - 4)), here = k <= most ? k : MIN; let first = 0, prev = null;
    for (let at = here; at < pay.length; at += U - 4) { const n = page(); if (prev) new DataView(pages[prev].buffer).setUint32(0, n); else first = n; pages[n].set(pay.subarray(at, at + U - 4), 4); prev = n; }
    return [...pay.subarray(0, here), first >>> 24, (first >> 16) & 255, (first >> 8) & 255, first & 255]; };
  const room = (n) => SIZE - (n === 1 ? 100 : 0), laid = new Map();
  const put = (n, kind, cells, right = 0) => { laid.set(n, { kind, cells, right }); const p = pages[n], h = n === 1 ? 100 : 0, v = new DataView(p.buffer), head = kind === 2 || kind === 5 ? 12 : 8; let end = SIZE;
    p[h] = kind; v.setUint16(h + 3, cells.length); cells.forEach((c, i) => { end -= c.length; p.set(c, end); v.setUint16(h + head + 2 * i, end); }); v.setUint16(h + 5, end); if (head === 12) v.setUint32(h + 8, right); };
  const fits = (n, head, cells, c) => head + 2 * (cells.length + 1) + cells.reduce((a, x) => a + x.length, 0) + c.length <= room(n);
  const be = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  /** A b-tree: a table's (items [rowid, payload], by rowid) or an index's (payloads, sorted); its top page's number. */
  const tree = (index, items) => {
    const most = index ? Math.floor(((U - 12) * 64) / 255) - 23 : U - 35, cellOf = (it) => Uint8Array.from(index ? [...varint(it.length), ...spilled(it, most)] : [...varint(it[1].length), ...varint(it[0]), ...spilled(it[1], most)]);
    // Leaves. A table's parent keys each child by its largest rowid; an index lifts the key between two leaves to its parent.
    let level = [], keys = [], cur = [], curItems = [], n = page();
    const close = () => { put(n, index ? 10 : 13, cur); level.push(n); if (!index) keys.push(curItems.at(-1)?.[0] ?? 0n); cur = []; curItems = []; n = page(); };
    for (let i = 0; i < items.length; i++) {
      const c = cellOf(items[i]);
      if (cur.length && !fits(n, 8, cur, c)) {
        if (index && i < items.length - 1) { close(); keys.push(items[i]); continue; }
        if (index) { const k = curItems.pop(); cur.pop(); close(); keys.push(k); } else close();
      }
      cur.push(c); curItems.push(items[i]);
    }
    put(n, index ? 10 : 13, cur); level.push(n); if (!index) keys.push(curItems.at(-1)?.[0] ?? 0n);
    // The levels above, until one page holds them all.
    while (level.length > 1) {
      const up = [], upKeys = []; let i = 0;
      while (i < level.length) { const m = page(), cells = []; let j = i;
        for (; j < level.length - 1; j++) { const k = keys[j], c = Uint8Array.from([...be(level[j]), ...(index ? [...varint(k.length), ...spilled(k, most)] : varint(k))]); if (cells.length && !fits(m, 12, cells, c)) break; cells.push(c); }
        put(m, index ? 2 : 5, cells, level[j]); up.push(m); if (!index) upKeys.push(keys[j]); else if (j < level.length - 1) upKeys.push(keys[j]); i = j + 1; }
      level = up; keys = upKeys;
    }
    return level[0];
  };
  const quote = (n) => `"${String(n).replace(/"/g, '""')}"`, master = [];
  const keysOf = (t, cols, down, nocase) => [...t.rows].map(([id, r]) => [...cols.map((c) => (c === t.key ? id : r[c] ?? null)), id]).sort((a, b) => { for (let i = 0; i < cols.length; i++) { const o = order(a[i], b[i], nocase[i]); if (o) return down[i] ? -o : o; } return a[cols.length] < b[cols.length] ? -1 : 1; });
  // What is TEMP is the connection's alone, gone with it: never in the file.
  for (const t of db.tables.values()) {
    if (t.temp) continue;
    const root = tree(false, [...t.rows].map(([id, r]) => [id, record(r.map((v, i) => (i === t.key ? null : v)))])); master.push(['table', t.name, t.name, BigInt(root), t.sql]);
    // Its constraints' own indexes, as SQLite makes them: a PRIMARY KEY not the rowid's, each UNIQUE, in the table's order.
    const sets = [], same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    for (const part of constraintsOf(t)) { const cols = part.map((n) => t.cols.findIndex((c) => c.n.toLowerCase() === n.toLowerCase())); if (cols.some((c) => c < 0) || (cols.length === 1 && cols[0] === t.key) || sets.some((x) => same(x, cols))) continue; sets.push(cols); }
    sets.forEach((cols, k) => { const r = tree(true, keysOf(t, cols, cols.map((c) => t.pk.length === 1 && t.pk[0] === c && !!t.cols[c].down), cols.map((c) => !!t.cols[c].nocase)).map(record)); master.push(['index', `sqlite_autoindex_${t.name}_${k + 1}`, t.name, BigInt(r), null]); });
  }
  for (const x of db.indexes.values()) {
    if (x.temp || db.tables.get(x.of.toLowerCase())?.temp) continue;
    // Its keys as the database itself orders them: the index's own terms, as ORDER BY takes them.
    const m = /\bON\s+("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|[\w$]+)\s*\(([\s\S]*)\)\s*(?:WHERE\s+([\s\S]*))?$/i.exec(x.sql); if (!m) continue;
    const terms = split(m[2]), plain = terms.map((e) => e.replace(/\s+(ASC|DESC)\s*$/i, ''));
    const rows = db.run(`SELECT ${[...plain, 'rowid'].join(', ')} FROM ${m[1]}${m[3] ? ` WHERE ${m[3]}` : ''} ORDER BY ${[...terms, 'rowid'].join(', ')}`).rows;
    const r = tree(true, rows.map(record)); master.push(['index', x.name, x.of, BigInt(r), x.sql]);
  }
  for (const w of db.views.values()) if (!w.temp) master.push(['view', w.name, w.name, 0n, w.sql]);
  const auto = [...db.tables.values()].filter((t) => !t.temp && t.cols.some((c) => c.auto));
  if (auto.length) { const r = tree(false, auto.map((t, i) => [BigInt(i + 1), record([t.name, t.top])])); master.push(['table', 'sqlite_sequence', 'sqlite_sequence', BigInt(r), 'CREATE TABLE sqlite_sequence(name,seq)']); }
  // sqlite_master's top on page 1, below the file's header; the page it was on left empty, on the free list.
  const top = tree(false, master.map((row, i) => [BigInt(i + 1), record(row)])), was = laid.get(top), freed = [];
  if (!fits(1, was.kind === 5 ? 12 : 8, was.cells.slice(1), was.cells[0] ?? new Uint8Array(0))) throw new SqlError('too many tables to write');
  put(1, was.kind, was.cells, was.right); pages[top] = new Uint8Array(SIZE); const trunk = page(); new DataView(pages[trunk].buffer).setUint32(4, 1); new DataView(pages[trunk].buffer).setUint32(8, top); freed.push(trunk, top);
  const out = new Uint8Array(SIZE * (pages.length - 1)); pages.slice(1).forEach((p, i) => out.set(p, i * SIZE)); const v = new DataView(out.buffer);
  out.set(enc.encode('SQLite format 3\0')); v.setUint16(16, SIZE); out[18] = 1; out[19] = 1; out[20] = 0; out[21] = 64; out[22] = 32; out[23] = 32;
  v.setUint32(24, 1); v.setUint32(28, pages.length - 1); v.setUint32(32, freed.length ? freed[0] : 0); v.setUint32(36, freed.length); v.setUint32(40, 1); v.setUint32(44, 4); v.setUint32(56, 1); v.setInt32(60, Number(db.pragmas.get('user_version') ?? 0n)); v.setUint32(92, 1); v.setUint32(96, 3045000);
  return out;
}
/** A table's PRIMARY KEY and UNIQUE column lists, in the order its CREATE TABLE says them. */
const constraintsOf = (t) => { const src = (t.sql || '').replace(/'(?:[^']|'')*'/g, "''"), a = src.indexOf('('), b = src.lastIndexOf(')'); if (a < 0 || b < a) return [];
  const out = [], bare = (n) => n.replace(/^["`[]|["`\]]$/g, '').replace(/""/g, '"'), names = (s) => split(s).map((x) => bare(x.trim().split(/\s+/)[0]));
  for (let part of split(src.slice(a + 1, b))) { part = part.trim().replace(/^CONSTRAINT\s+("(?:[^"]|"")*"|\S+)\s+/i, '');
    const table = /^(PRIMARY\s+KEY|UNIQUE)\s*\(([\s\S]*)\)/i.exec(part); if (table) { out.push(names(table[2])); continue; } if (/^(CHECK|FOREIGN)\b/i.test(part)) continue;
    const name = bare(/^("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|\S+)/.exec(part)[1]), flat = part.replace(/\([^()]*\)/g, ' ');
    for (const k of flat.matchAll(/\b(PRIMARY\s+KEY|UNIQUE)\b/gi)) out.push([name]); }
  return out; };
/** A list's items at its top level, split at its commas. */
const split = (s) => { const out = []; let d = 0, q = null, at = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === q) q = null; continue; } if (c === "'" || c === '"' || c === '`') q = c; else if (c === '[') q = ']'; else if (c === '(') d++; else if (c === ')') d--; else if (c === ',' && !d) { out.push(s.slice(at, i).trim()); at = i + 1; } } out.push(s.slice(at).trim()); return out.filter(Boolean); };
const numeric = (a) => a === 'I' || a === 'R' || a === 'N', shape = (name, cols) => { for (const c of cols) c.a = affinity(c.t); return { name, cols, rows: new Map(), sets: [], pk: [], key: -1, top: 0n, high: MIN, sql: '' }; };
const at = (t, n, id = false) => { const i = t.cols.findIndex((c) => c.n.toLowerCase() === n.toLowerCase()); if (i < 0 && id && /^(_?rowid_?|oid)$/i.test(n)) return -1; if (i < 0) fail(id ? `table ${t.name} has no column named ${n}` : `no such column: ${n}`); return i; };
/** A row as a key: equal rows, equal texts. */
const mark = (l, t, cols) => l.map((v, i) => (v === null ? 'n' : typeof v === 'string' ? `s${v.length}:${t && t.cols[cols[i]].nocase ? CI(v) : v}` : v instanceof Uint8Array ? `b${v.join()}` : `i${Number.isInteger(v) || typeof v === 'bigint' ? BigInt(v) : v}`)).join('|');
const totals = (e) => !!e && typeof e === 'object' && !e.parts && ((e.op === 'fn' && e.f in TOTALS && !((e.f === 'MIN' || e.f === 'MAX') && e.l.length > 1)) || Object.values(e).some((x) => (Array.isArray(x) ? x.flat().some(totals) : totals(x))));
