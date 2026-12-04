// macos/ls-misc.js — the rest of libSystem's C library: time, qsort and bsearch (calls into the program),
// character classes (the C locale's _DefaultRuneLocale), number conversions, strerror, rand, abs/div, sleep
// and a first part of libm.

import { scanDouble, scanInt } from './format.js';
import { ERRSTR } from './errstr.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Days since 1970-01-01 -> [year, month 0-11, day 1-31] (proleptic Gregorian). */
function civil(z) {
  z += 719468;
  const era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m - 1, d];
}
/** [year, month 0-11, day] -> days since 1970-01-01. */
function days(y, m, d) {
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  if (m < 2) y--;
  const era = Math.floor(y / 400), yoe = y - era * 400, mp = (m + 10) % 12;   // March is 0
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1, doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function addMisc(x, L) {
  // ---- time: UTC only (TZ is not read: the zone is "UTC") ----
  const ts = (clk, at) => {                                                   // clock_gettime into a guest timespec
    const linux = { 0: 0, 6: 1, 4: 4, 5: 1, 8: 1, 9: 1, 12: 2, 16: 3 }[clk];
    if (linux === undefined) return x.errno(22);
    return x.sysc(228, linux, at);
  };
  const tmOf = (t) => {
    const dd = Math.floor(t / 86400), sec = t - dd * 86400, [y, mo, d] = civil(dd);
    return { sec: sec % 60, min: Math.floor(sec / 60) % 60, hour: Math.floor(sec / 3600), mday: d, mon: mo, year: y - 1900,
      wday: ((dd % 7) + 11) % 7, yday: dd - days(y, 0, 1), isdst: 0, gmtoff: 0 };
  };
  const putTm = (a, tm) => {
    [tm.sec, tm.min, tm.hour, tm.mday, tm.mon, tm.year, tm.wday, tm.yday, tm.isdst].forEach((v, i) => x.w32(a + 4 * i, v));
    x.w64(a + 40, 0); x.w64(a + 48, x.utcName);
    return a;
  };
  const getTm = (a) => { const v = (i) => x.i32(a + 4 * i); return { sec: v(0), min: v(1), hour: v(2), mday: v(3), mon: v(4), year: v(5), wday: v(6), yday: v(7) }; };
  const timeOf = (tm) => days(tm.year + 1900, tm.mon, tm.mday) * 86400 + tm.hour * 3600 + tm.min * 60 + tm.sec;
  const now = () => { x.sys(228, 0, x.scratch); return x.r64(x.scratch); };
  const asctime = (tm) => `${DAYS[tm.wday].slice(0, 3)} ${MONTHS[tm.mon].slice(0, 3)} ${String(tm.mday).padStart(2)} ${p2(tm.hour)}:${p2(tm.min)}:${p2(tm.sec)} ${tm.year + 1900}\n`;
  const p2 = (v) => String(v).padStart(2, '0');
  const strftime = (f, tm) => f.replace(/%([EO]?)(.)/g, (all, _, c) => {
    const y = tm.year + 1900, h12 = tm.hour % 12 || 12, t = timeOf(tm);
    const wk = (start) => Math.floor((tm.yday + 7 - ((tm.wday + 7 - start) % 7)) / 7);
    switch (c) {
      case 'a': return DAYS[tm.wday].slice(0, 3); case 'A': return DAYS[tm.wday];
      case 'b': case 'h': return MONTHS[tm.mon].slice(0, 3); case 'B': return MONTHS[tm.mon];
      case 'c': return asctime(tm).slice(0, -1);
      case 'C': return p2(Math.floor(y / 100)); case 'd': return p2(tm.mday); case 'D': return `${p2(tm.mon + 1)}/${p2(tm.mday)}/${p2(y % 100)}`;
      case 'e': return String(tm.mday).padStart(2); case 'F': return `${y}-${p2(tm.mon + 1)}-${p2(tm.mday)}`;
      case 'H': return p2(tm.hour); case 'I': return p2(h12); case 'j': return String(tm.yday + 1).padStart(3, '0');
      case 'k': return String(tm.hour).padStart(2); case 'l': return String(h12).padStart(2);
      case 'm': return p2(tm.mon + 1); case 'M': return p2(tm.min); case 'n': return '\n'; case 'p': return tm.hour < 12 ? 'AM' : 'PM';
      case 'r': return `${p2(h12)}:${p2(tm.min)}:${p2(tm.sec)} ${tm.hour < 12 ? 'AM' : 'PM'}`; case 'R': return `${p2(tm.hour)}:${p2(tm.min)}`;
      case 's': return String(t); case 'S': return p2(tm.sec); case 't': return '\t'; case 'T': return `${p2(tm.hour)}:${p2(tm.min)}:${p2(tm.sec)}`;
      case 'u': return String(tm.wday || 7); case 'U': return p2(wk(0)); case 'w': return String(tm.wday); case 'W': return p2(wk(1));
      case 'x': return `${p2(tm.mon + 1)}/${p2(tm.mday)}/${p2(y % 100)}`; case 'X': return `${p2(tm.hour)}:${p2(tm.min)}:${p2(tm.sec)}`;
      case 'y': return p2(y % 100); case 'Y': return String(y); case 'z': return '+0000'; case 'Z': return 'UTC'; case '%': return '%';
      default: return all;
    }
  });
  Object.assign(L, {
    time: (A) => { const t = now(); if (A.p(0)) x.w64(A.p(0), t); return t; },
    gettimeofday: (A) => { if (A.p(0)) { x.sys(228, 0, x.scratch); x.w64(A.p(0), x.r64(x.scratch)); x.w32(A.p(0) + 8, Math.floor(x.r64(x.scratch + 8) / 1000)); } return 0; },
    clock_gettime: (A) => ts(A.i(0), A.p(1)),
    clock_gettime_nsec_np: (A) => { if (ts(A.i(0), x.scratch) < 0) return 0; return BigInt(x.r64(x.scratch)) * 1000000000n + BigInt(x.r64(x.scratch + 8)); },
    clock: () => { x.sys(228, 2, x.scratch); return x.r64(x.scratch) * 1e6 + Math.floor(x.r64(x.scratch + 8) / 1000); },
    mach_absolute_time: () => { x.sys(228, 1, x.scratch); return BigInt(x.r64(x.scratch)) * 1000000000n + BigInt(x.r64(x.scratch + 8)); },
    mach_timebase_info: (A) => { x.w32(A.p(0), 1); x.w32(A.p(0) + 4, 1); return 0; },
    gmtime: (A) => putTm(x.tmBuf, tmOf(x.r64(A.p(0)))), localtime: (A) => putTm(x.tmBuf, tmOf(x.r64(A.p(0)))),
    gmtime_r: (A) => putTm(A.p(1), tmOf(x.r64(A.p(0)))), localtime_r: (A) => putTm(A.p(1), tmOf(x.r64(A.p(0)))),
    mktime: (A) => { const t = timeOf(getTm(A.p(0))); putTm(A.p(0), tmOf(t)); return t; },
    timegm: (A) => { const t = timeOf(getTm(A.p(0))); putTm(A.p(0), tmOf(t)); return t; },
    difftime: (A) => ({ d: A.p(0) - A.p(1) }),
    tzset: () => 0,
    asctime: (A) => { x.putStr(x.strBuf, asctime(getTm(A.p(0)))); return x.strBuf; },
    asctime_r: (A) => { x.putStr(A.p(1), asctime(getTm(A.p(0)))); return A.p(1); },
    ctime: (A) => { x.putStr(x.strBuf, asctime(tmOf(x.r64(A.p(0))))); return x.strBuf; },
    ctime_r: (A) => { x.putStr(A.p(1), asctime(tmOf(x.r64(A.p(0))))); return A.p(1); },
    strftime: (A) => {
      const s = strftime(x.str(A.p(2)), getTm(A.p(3)));
      if (s.length >= A.p(1)) return 0;
      x.putStr(A.p(0), s); return s.length;
    },
    sleep: (A) => { x.w64(x.scratch + 64, A.u(0)); x.w64(x.scratch + 72, 0); const r = x.sys(35, x.scratch + 64, 0); return r === x.BLOCK ? r : 0; },
    usleep: (A) => { const u = A.u(0); x.w64(x.scratch + 64, Math.floor(u / 1e6)); x.w64(x.scratch + 72, (u % 1e6) * 1000); const r = x.sys(35, x.scratch + 64, 0); return r === x.BLOCK ? r : 0; },
    nanosleep: (A) => x.sysc(35, A.p(0), A.p(1)),
  });

  // ---- qsort (FreeBSD's: Bentley & McIlroy; insertion sort up to 7, and after a pass without exchanges) and bsearch ----
  function* qsort(a, n, es, cmp) {
    const swap = (p, q, k) => { if (p === q || k <= 0) return; const P = x.bytes(p, k), Q = x.bytes(q, k); x.write(p, Q); x.write(q, P); };
    const vecswap = (p, q, k) => swap(p, q, k);
    const c = function* (p, q) { return (yield { fn: cmp, args: [p, q] }).i; };
    const med3 = function* (p, q, r) {
      return (yield* c(p, q)) < 0 ? ((yield* c(q, r)) < 0 ? q : (yield* c(p, r)) < 0 ? r : p) : ((yield* c(q, r)) > 0 ? q : (yield* c(p, r)) < 0 ? p : r);
    };
    for (;;) {
      let swapCnt = 0;
      if (n <= 7) {
        for (let pm = a + es; pm < a + n * es; pm += es) for (let pl = pm; pl > a && (yield* c(pl - es, pl)) > 0; pl -= es) swap(pl, pl - es, es);
        return;
      }
      let pm = a + Math.floor(n / 2) * es;
      if (n > 7) {
        let pl = a, pn = a + (n - 1) * es;
        if (n > 40) {
          const d = Math.floor(n / 8) * es;
          pl = yield* med3(pl, pl + d, pl + 2 * d); pm = yield* med3(pm - d, pm, pm + d); pn = yield* med3(pn - 2 * d, pn - d, pn);
        }
        pm = yield* med3(pl, pm, pn);
      }
      swap(a, pm, es);
      let pa = a + es, pb = pa, pc = a + (n - 1) * es, pd = pc;
      for (;;) {
        let r;
        while (pb <= pc && (r = yield* c(pb, a)) <= 0) { if (r === 0) { swapCnt = 1; swap(pa, pb, es); pa += es; } pb += es; }
        while (pb <= pc && (r = yield* c(pc, a)) >= 0) { if (r === 0) { swapCnt = 1; swap(pc, pd, es); pd -= es; } pc -= es; }
        if (pb > pc) break;
        swap(pb, pc, es); swapCnt = 1; pb += es; pc -= es;
      }
      const pn = a + n * es;
      let r = Math.min(pa - a, pb - pa); vecswap(a, pb - r, r);
      r = Math.min(pd - pc, pn - pd - es); vecswap(pb, pn - r, r);
      if (!swapCnt) {
        // Nothing exchanged around the pivot: an insertion sort, given up after 1 + n/4 exchanges (the pivot back in
        // place first, so an ordered array is ordered again). The comparison counts on this Mac settled the order.
        let moves = 0, gaveUp = false;
        const limit = 1 + Math.floor(n / 4);
        outer: for (let q = a + es; q < a + n * es; q += es) {
          for (let pl = q; pl > a && (yield* c(pl - es, pl)) > 0; pl -= es) { swap(pl, pl - es, es); if (++moves > limit) { gaveUp = true; break outer; } }
        }
        if (!gaveUp) return;
      }
      if ((r = pb - pa) > es) yield* qsort(a, r / es, es, cmp);
      if ((r = pd - pc) > es) { a = pn - r; n = r / es; continue; }
      return;
    }
  }
  Object.assign(L, {
    qsort: function* (A) { const [a, n, es, cmp] = [A.p(0), A.p(1), A.p(2), A.p(3)]; yield* qsort(a, n, es, cmp); return 0; },
    bsearch: function* (A) {
      const [key, base, n0, es, cmp] = [A.p(0), A.p(1), A.p(2), A.p(3), A.p(4)];
      let b = base;
      for (let lim = n0; lim; lim >>= 1) {
        const p = b + (lim >> 1) * es, r = (yield { fn: cmp, args: [key, p] }).i;
        if (r === 0) return p;
        if (r > 0) { b = p + es; lim--; }
      }
      return 0;
    },
  });

  // ---- ctype: the C locale ----
  const runetype = (c) => {
    if (c < 0 || c > 127) return 0;
    const ch = String.fromCharCode(c);
    let t = 0;
    if (/[A-Za-z]/.test(ch)) t |= 0x100; if (c < 32 || c === 127) t |= 0x200; if (/[0-9]/.test(ch)) t |= 0x400 | (c - 48);
    if (c > 32 && c < 127) t |= 0x800; if (/[a-z]/.test(ch)) t |= 0x1000; if (/[!-/:-@[-`{-~]/.test(ch)) t |= 0x2000;
    if (/[ \t\n\v\f\r]/.test(ch)) t |= 0x4000; if (/[A-Z]/.test(ch)) t |= 0x8000;
    if (/[0-9A-Fa-f]/.test(ch)) { t |= 0x10000; if (!/[0-9]/.test(ch)) t |= /[a-f]/.test(ch) ? c - 87 : c - 55; }
    if (c === 32 || c === 9) t |= 0x20000; if (c >= 32 && c < 127) t |= 0x40000 | 0x40000000;
    return t >>> 0;
  };
  x.runeLocale = () => {
    const a = x.data(3200, 16);
    x.putStr(a, 'RuneMagi'); x.putStr(a + 8, 'NONE');
    for (let c = 0; c < 256; c++) {
      x.w32(a + 60 + 4 * c, runetype(c));
      x.w32(a + 1084 + 4 * c, c >= 65 && c <= 90 ? c + 32 : c);
      x.w32(a + 2108 + 4 * c, c >= 97 && c <= 122 ? c - 32 : c);
    }
    return a;
  };
  const up = (c) => (c >= 97 && c <= 122 ? c - 32 : c), down = (c) => (c >= 65 && c <= 90 ? c + 32 : c);
  const is = (mask) => (A) => (runetype(A.i(0)) & mask ? 1 : 0);
  Object.assign(L, {
    __toupper: (A) => up(A.i(0)), __tolower: (A) => down(A.i(0)), toupper: (A) => up(A.i(0)), tolower: (A) => down(A.i(0)),
    __maskrune: (A) => runetype(A.i(0)) & A.u(1), ___runetype: (A) => runetype(A.i(0)),
    isalpha: is(0x100), isdigit: is(0x400), isalnum: is(0x500), isspace: is(0x4000), isupper: is(0x8000), islower: is(0x1000),
    ispunct: is(0x2000), isxdigit: is(0x10000), isprint: is(0x40000), isgraph: is(0x800), iscntrl: is(0x200), isblank: is(0x20000),
    isascii: (A) => (A.i(0) >= 0 && A.i(0) < 128 ? 1 : 0),
  });

  // ---- numbers ----
  const conv = (signed, bits) => (A) => {
    const s = x.str(A.p(0)), [v, n, range] = scanInt(s, A.i(2), signed, bits);
    if (A.p(1)) x.w64(A.p(1), A.p(0) + n);
    if (range) x.errno(34);
    else if (!n) x.errno(22);                                                // nothing converted: EINVAL, as FreeBSD's strtol
    return v;
  };
  const strtod = (single) => (A) => {
    const [v, n, range] = scanDouble(x.str(A.p(0)));
    if (A.p(1)) x.w64(A.p(1), A.p(0) + n);
    const r = single ? Math.fround(v) : v;
    if (range || (single && ((!Number.isFinite(r) && Number.isFinite(v)) || (r === 0 && v !== 0)))) x.errno(34);
    if (single) { const c = A.cpu; c.xf32[0] = r; c.x32[1] = 0; c.x32[2] = 0; c.x32[3] = 0; return x.KEEP; }
    return { d: r };
  };
  Object.assign(L, {
    strtol: conv(true, 64), strtoll: conv(true, 64), strtoq: conv(true, 64), strtoimax: conv(true, 64),
    strtoul: conv(false, 64), strtoull: conv(false, 64), strtouq: conv(false, 64), strtoumax: conv(false, 64),
    atoi: (A) => Number(BigInt.asIntN(32, scanInt(x.str(A.p(0)), 10, true, 64)[0])),
    atol: (A) => scanInt(x.str(A.p(0)), 10, true, 64)[0], atoll: (A) => scanInt(x.str(A.p(0)), 10, true, 64)[0],
    strtod: strtod(false), strtof: strtod(true),
    atof: (A) => ({ d: scanDouble(x.str(A.p(0)))[0] }),
    abs: (A) => Math.abs(A.i(0)) | 0, labs: (A) => { const v = A.L(0); return v < 0n ? -v : v; }, llabs: (A) => { const v = A.L(0); return v < 0n ? -v : v; },
    div: (A) => { const n = A.i(0), d = A.i(1), q = Math.trunc(n / d), r = n - q * d; return BigInt(q >>> 0) | (BigInt(r >>> 0) << 32n); },
    ldiv: (A) => { const n = A.L(0), d = A.L(1); A.cpu.set64(2, Number(n % d)); return n / d; },
    lldiv: (A) => { const n = A.L(0), d = A.L(1); A.cpu.set64(2, Number(n % d)); return n / d; },
    strerror: (A) => { x.putStr(x.strBuf, strerror(A.i(0))); return x.strBuf; },
    strerror_r: (A) => { const s = strerror(A.i(0)); if (s.length >= A.p(2)) return 34; x.putStr(A.p(1), s); return A.i(0) in ERRSTR ? 0 : 22; },
  });
  const strerror = x.strerror = (e) => (e in ERRSTR ? ERRSTR[e] : `Unknown error: ${e}`);

  // ---- rand: FreeBSD's do_rand (Park-Miller), arc4random from the host's generator ----
  Object.assign(L, {
    srand: (A) => { x.st().seed = A.u(0); return 0; },
    rand: () => {                                                             // do_rand: Park-Miller, 0 seeded as 123459876
      const s = x.st(); let v = s.seed ?? 1;
      if (v === 0) v = 123459876;
      const hi = Math.floor(v / 127773), lo = v % 127773;
      v = 16807 * lo - 2836 * hi; if (v < 0) v += 0x7fffffff;
      s.seed = v; return v % 0x80000000;
    },
    arc4random: () => (Math.random() * 4294967296) >>> 0,
    arc4random_uniform: (A) => Math.floor(Math.random() * A.u(0)) >>> 0,
  });

  // ---- libm (JavaScript's Math: exact where IEEE says so, otherwise within an ulp of Apple's) ----
  /** rint and nearbyint under the default rounding: to nearest, ties to even; a zero keeps the sign. */
  const rintEven = (v) => {
    if (!(Math.abs(v) < 4503599627370496)) return v;
    const f = Math.floor(v), d = v - f, r = d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
    return r === 0 ? (v < 0 || Object.is(v, -0) ? -0 : 0) : r;
  };
  const m1 = (f) => (A) => ({ d: f(A.d(0)) }), m2 = (f) => (A) => ({ d: f(A.d(0), A.d(1)) });
  Object.assign(L, {
    sqrt: m1(Math.sqrt), fabs: m1(Math.abs), floor: m1(Math.floor), ceil: m1(Math.ceil), trunc: m1(Math.trunc),
    round: m1((v) => { const t = Math.trunc(v); return Math.abs(v - t) >= 0.5 ? t + Math.sign(v) : t; }),
    fmod: m2((a, b) => a % b), pow: m2(Math.pow), atan2: m2(Math.atan2), hypot: m2(Math.hypot), fmin: m2(Math.min), fmax: m2(Math.max),
    exp: m1(Math.exp), log: m1(Math.log), log10: m1(Math.log10), log2: m1(Math.log2), sin: m1(Math.sin), cos: m1(Math.cos), tan: m1(Math.tan),
    asin: m1(Math.asin), acos: m1(Math.acos), atan: m1(Math.atan), sinh: m1(Math.sinh), cosh: m1(Math.cosh), tanh: m1(Math.tanh),
    exp2: m1((v) => 2 ** v), expm1: m1(Math.expm1), log1p: m1(Math.log1p), cbrt: m1(Math.cbrt),
    rint: m1(rintEven), nearbyint: m1(rintEven),
  });
  // The float forms: the argument in XMM0's low single, the result there (Math.fround: one rounding).
  const f1 = (f) => (A) => { const c = A.cpu; c.xf32[0] = Math.fround(f(c.xf32[0])); c.x32[1] = 0; c.x32[2] = 0; c.x32[3] = 0; return x.KEEP; };
  Object.assign(L, {
    floorf: f1(Math.floor), ceilf: f1(Math.ceil), truncf: f1(Math.trunc), rintf: f1(rintEven), nearbyintf: f1(rintEven),
    sqrtf: f1(Math.sqrt), fabsf: f1(Math.abs),
    roundf: f1((v) => { const t = Math.trunc(v); return Math.abs(v - t) >= 0.5 ? t + Math.sign(v) : t; }),
  });
  void leap;
}
