// dates.js — java.util's Date, Calendar and TimeZone, java.text's SimpleDateFormat, in English; the phone's zone is UTC, as
// its C library's is (time.js).

const S = 'Ljava/lang/String;', O = 'Ljava/lang/Object;', D = 'Ljava/util/Date;', C = 'Ljava/util/Calendar;', G = 'Ljava/util/GregorianCalendar;', TZ = 'Ljava/util/TimeZone;', LC = 'Ljava/util/Locale;', FT = 'Ljava/text/Format;', DF = 'Ljava/text/DateFormat;', SD = 'Ljava/text/SimpleDateFormat;', CMP = 'Ljava/lang/Comparable;';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ERA = 0, YEAR = 1, MONTH = 2, WEEK = 3, IN_MONTH = 4, DATE = 5, DAY = 6, WEEKDAY = 7, NTH = 8, AM = 9, HOUR = 10, HOUR24 = 11, MINUTE = 12, SECOND = 13, MILLI = 14, OFFSET = 15, SUMMER = 16;
const DAY_MS = 864e5, pad = (v, n) => String(v).padStart(n, '0');

export function dates(vm, { now }) {
  const { define, also, constants, create, find, raise } = vm, none = () => {}, ev = (d, o = {}) => Object.assign(create(find(d)), o), day0 = (y) => Date.UTC(2000, 0, 1) + (Date.UTC(2000 + (((y - 2000) % 400) + 400) % 400, 0, 1) - Date.UTC(2000, 0, 1)) + Math.floor((y - 2000) / 400) * 146097 * DAY_MS;
  const utc = (y, mo, d, h = 0, mi = 0, s = 0, ms = 0) => { const x = new Date(0); x.setUTCFullYear(y, mo, d); x.setUTCHours(h, mi, s, ms); return x.getTime(); }, at = (t, z) => new Date(t + z.offset);

  // ---- a zone: its name, its distance from UTC ----
  const zone = (id) => { const m = /^GMT([+-])(\d{1,2}):?(\d\d)?$/.exec(id); return m ? ev(TZ, { id: `GMT${m[1]}${pad(m[2], 2)}:${m[3] || '00'}`, offset: (m[1] === '-' ? -1 : 1) * (m[2] * 60 + +(m[3] || 0)) * 60000 }) : ev(TZ, { id: id === 'UTC' ? id : 'GMT', offset: 0 }); };
  define(TZ, { fields: { id: 'UTC', offset: 0 }, methods: { [`static getTimeZone(${S})${TZ}`]: zone, [`static getDefault()${TZ}`]: () => zone('UTC'), [`getID()${S}`]: function () { return this.id; }, 'getRawOffset()I': function () { return this.offset; }, 'getOffset(J)I': function () { return this.offset; }, /* a zone here keeps one offset all year */ [`inDaylightTime(${D})Z`]: () => 0, 'useDaylightTime()Z': () => 0, /* its name, SHORT (0) or LONG (1), as Java gives it */ [`getDisplayName(ZI)${S}`]: function (dst, style) { return this.id === 'UTC' ? (style ? 'Coordinated Universal Time' : 'UTC') : this.id === 'GMT' ? (style ? 'Greenwich Mean Time' : 'GMT') : this.id; }, [`getDisplayName()${S}`]: function () { return this.id === 'UTC' ? 'Coordinated Universal Time' : this.id === 'GMT' ? 'Greenwich Mean Time' : this.id; }, 'getDSTSavings()I': () => 0 } });

  define(D, { implements: [CMP, 'Ljava/io/Serializable;'], fields: { t: 0 }, methods: {
    '<init>()V': function () { this.t = now(); }, '<init>(J)V': function (t) { this.t = Number(t); }, '<init>(III)V': function (y, m, d) { this.t = utc(1900 + y, m, d); }, 'getTime()J': function () { return BigInt(this.t); }, 'setTime(J)V': function (t) { this.t = Number(t); },
    [`after(${D})Z`]: function (o) { return this.t > o.t ? 1 : 0; }, [`before(${D})Z`]: function (o) { return this.t < o.t ? 1 : 0; }, [`compareTo(${D})I`]: function (o) { return Math.sign(this.t - o.t); }, [`compareTo(${O})I`]: function (o) { return Math.sign(this.t - o.t); }, [`equals(${O})Z`]: function (o) { return o && o.cls === this.cls && o.t === this.t ? 1 : 0; }, 'hashCode()I': function () { const v = BigInt.asUintN(64, BigInt(this.t)); return Number(BigInt.asIntN(32, v ^ (v >> 32n))); }, [`toString()${S}`]: function () { return written('EEE MMM dd HH:mm:ss zzz yyyy', this.t, zone('UTC')); },
  } });

  // ---- a calendar: a moment and the fields it has in its zone; a field set waits for the next one read ----
  const get = (c, f) => {
    settle(c); const x = at(c.t, c.zone), y = x.getUTCFullYear(), nth = Math.floor((x.getTime() - day0(y)) / DAY_MS), w = x.getUTCDay();
    const on = (d) => (((d - (c.first - 1)) % 7) + 7) % 7, week = (k) => { const start = on(w - k); return Math.floor((k + start) / 7) + (7 - start >= c.least ? 1 : 0); };   // of a month or a year, `k` days after its first
    switch (f) {
      case ERA: return y > 0 ? 1 : 0; case YEAR: return y > 0 ? y : 1 - y; case MONTH: return x.getUTCMonth(); case DATE: return x.getUTCDate(); case DAY: return nth + 1; case WEEKDAY: return w + 1;
      case WEEK: { const len = Math.round((day0(y + 1) - day0(y)) / DAY_MS), next = on(w + len - nth); if (7 - next >= c.least && nth >= len - next) return 1; return week(nth) || get(ev(G, { t: x.getTime() - (nth + 1) * DAY_MS, first: c.first, least: c.least }), WEEK); }
      case IN_MONTH: return week(x.getUTCDate() - 1); case NTH: return Math.floor((x.getUTCDate() - 1) / 7) + 1; case AM: return x.getUTCHours() < 12 ? 0 : 1; case HOUR: return x.getUTCHours() % 12; case HOUR24: return x.getUTCHours(); case MINUTE: return x.getUTCMinutes(); case SECOND: return x.getUTCSeconds(); case MILLI: return x.getUTCMilliseconds(); case OFFSET: return c.zone.offset; case SUMMER: return 0;
      default: throw raise('Ljava/lang/ArrayIndexOutOfBoundsException;', String(f));
    }
  };
  /** The fields set since the last look, the last of them deciding where two disagree. */
  const settle = (c) => {
    if (!c.set) return; const set = c.set; c.set = null; const has = (f) => set.has(f), v = (f) => (has(f) ? set.get(f) : get(c, f)), latest = (...fs) => { let best = null; for (const f of set.keys()) if (fs.includes(f)) best = f; return best; };
    const hour = latest(HOUR24, HOUR, AM), h = hour === null || hour === HOUR24 ? v(HOUR24) : v(HOUR) + 12 * v(AM), y = v(YEAR), day = latest(MONTH, DATE, DAY, WEEKDAY, WEEK, IN_MONTH, NTH), clock = [h, v(MINUTE), v(SECOND), v(MILLI)];
    const from = get(c, WEEKDAY), toMonth = v(MONTH), toDate = v(DATE); let t;
    if (day === DAY) t = utc(y, 0, v(DAY), ...clock);
    else if (day === WEEKDAY && !has(DATE)) { const on = (d) => (d - c.first + 7) % 7; t = utc(y, toMonth, toDate, ...clock) + (on(v(WEEKDAY)) - on(from)) * DAY_MS; if (has(WEEK)) t += (set.get(WEEK) - get(c, WEEK)) * 7 * DAY_MS; if (has(NTH)) { const one = utc(y, toMonth, 1, ...clock), w1 = new Date(one).getUTCDay() + 1; t = one + (((v(WEEKDAY) - w1 + 7) % 7) + 7 * (set.get(NTH) - 1)) * DAY_MS; } }
    else if (day === WEEK) t = utc(y, toMonth, toDate, ...clock) + (set.get(WEEK) - get(c, WEEK)) * 7 * DAY_MS;
    else t = utc(y, toMonth, toDate, ...clock);
    c.t = t - c.zone.offset;
  };
  const last = (c) => { settle(c); const x = at(c.t, c.zone); return new Date(utc(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); };
  const put = function (f, v) { (this.set ||= new Map()).delete(f); this.set.set(f, v); }, add = function (f, n) {
    settle(this); const unit = { [WEEK]: 7 * DAY_MS, [IN_MONTH]: 7 * DAY_MS, [NTH]: 7 * DAY_MS, [DATE]: DAY_MS, [DAY]: DAY_MS, [WEEKDAY]: DAY_MS, [AM]: DAY_MS / 2, [HOUR]: 36e5, [HOUR24]: 36e5, [MINUTE]: 6e4, [SECOND]: 1e3, [MILLI]: 1 }[f]; if (unit) { this.t += n * unit; return; }
    const x = at(this.t, this.zone), m = x.getUTCMonth() + (f === MONTH ? n : 12 * n), y = x.getUTCFullYear(), end = new Date(utc(y, m + 1, 0)).getUTCDate(); this.t = utc(y, m, Math.min(x.getUTCDate(), end), x.getUTCHours(), x.getUTCMinutes(), x.getUTCSeconds(), x.getUTCMilliseconds()) - this.zone.offset;
  };
  const most = (c, f) => (f === DATE ? last(c) : f === DAY ? Math.round((day0(get(c, YEAR) + 1) - day0(get(c, YEAR))) / DAY_MS) : { [MONTH]: 11, [WEEKDAY]: 7, [HOUR]: 11, [HOUR24]: 23, [MINUTE]: 59, [SECOND]: 59, [MILLI]: 999, [AM]: 1 }[f]);
  const date = function (y, m, d, h, mi, s) { const all = [[YEAR, y], [MONTH, m], [DATE, d], [HOUR24, h], [MINUTE, mi], [SECOND, s]]; for (const [f, v] of all) if (v !== undefined) put.call(this, f, v); };
  define(C, { implements: [CMP], fields: { t: 0, set: null, zone: () => zone('UTC'), first: 1, least: 1 }, methods: {
    '<init>()V': function () { this.t = now(); }, [`static getInstance()${C}`]: () => ev(G, { t: now() }), [`static getInstance(${TZ})${C}`]: (z) => ev(G, { t: now(), zone: z }), [`static getInstance(${LC})${C}`]: () => ev(G, { t: now() }), [`static getInstance(${TZ}${LC})${C}`]: (z) => ev(G, { t: now(), zone: z }),
    'get(I)I': function (f) { return get(this, f); }, 'set(II)V': put, 'set(III)V': date, 'set(IIIII)V': date, 'set(IIIIII)V': date, 'add(II)V': add, 'clear()V': function () { this.t = 0; this.set = null; },
    'getTimeInMillis()J': function () { settle(this); return BigInt(this.t); }, 'setTimeInMillis(J)V': function (t) { this.t = Number(t); this.set = null; }, [`getTime()${D}`]: function () { settle(this); return ev(D, { t: this.t }); }, [`setTime(${D})V`]: function (d) { this.t = d.t; this.set = null; },
    [`getTimeZone()${TZ}`]: function () { return this.zone; }, [`setTimeZone(${TZ})V`]: function (z) { settle(this); this.zone = z; }, 'getActualMaximum(I)I': function (f) { return most(this, f); }, 'getActualMinimum(I)I': (f) => ([YEAR, DATE, DAY, WEEKDAY].includes(f) ? 1 : 0), 'getFirstDayOfWeek()I': function () { return this.first; }, 'setFirstDayOfWeek(I)V': function (d) { this.first = d; },
    [`after(${O})Z`]: function (o) { settle(this); settle(o); return this.t > o.t ? 1 : 0; }, [`before(${O})Z`]: function (o) { settle(this); settle(o); return this.t < o.t ? 1 : 0; }, [`compareTo(${C})I`]: function (o) { settle(this); settle(o); return Math.sign(this.t - o.t); }, 'setLenient(Z)V': none, [`clone()${O}`]: function () { settle(this); return ev(this.cls.desc, { t: this.t, zone: this.zone, first: this.first, least: this.least }); },
  } });
  constants(C, { ERA, YEAR, MONTH, WEEK_OF_YEAR: WEEK, WEEK_OF_MONTH: IN_MONTH, DATE, DAY_OF_MONTH: DATE, DAY_OF_YEAR: DAY, DAY_OF_WEEK: WEEKDAY, DAY_OF_WEEK_IN_MONTH: NTH, AM_PM: AM, HOUR, HOUR_OF_DAY: HOUR24, MINUTE, SECOND, MILLISECOND: MILLI });
  define(G, { extends: C, methods: { '<init>()V': function () { this.t = now(); }, [`<init>(${TZ}${LC})V`]: function (z) { this.t = now(); this.zone = z; }, [`<init>(${TZ})V`]: function (z) { this.t = now(); this.zone = z; }, '<init>(III)V': function (...a) { this.t = 0; date.apply(this, a); }, '<init>(IIIII)V': function (...a) { this.t = 0; date.apply(this, a); }, '<init>(IIIIII)V': function (...a) { this.t = 0; date.apply(this, a); }, 'isLeapYear(I)Z': (y) => (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 1 : 0) } });

  // ---- SimpleDateFormat: letters are fields, quotes keep what they hold ----
  const pieces = (p) => { const all = [], re = /'((?:[^']|'')*)'|([A-Za-z])\2*|[^A-Za-z']+/g; for (let m; (m = re.exec(p));) all.push(m[2] ? { f: m[2], n: m[0].length } : { text: m[1] !== undefined ? m[1].replace(/''/g, "'") || "'" : m[0] }); return all; };
  const written = (p, t, z) => {
    const c = ev(G, { t, zone: z }), g = (f) => get(c, f), sign = z.offset < 0 ? '-' : '+', o = Math.abs(z.offset) / 60000;
    return pieces(p).map(({ f, n, text }) => {
      switch (f) {
        case undefined: return text; case 'G': return g(ERA) ? 'AD' : 'BC'; case 'y': return n === 2 ? pad(g(YEAR) % 100, 2) : pad(g(YEAR), n); case 'M': case 'L': return n > 3 ? MONTHS[g(MONTH)] : n === 3 ? MONTHS[g(MONTH)].slice(0, 3) : pad(g(MONTH) + 1, n);
        case 'd': return pad(g(DATE), n); case 'D': return pad(g(DAY), n); case 'E': return n > 3 ? DAYS[g(WEEKDAY) - 1] : DAYS[g(WEEKDAY) - 1].slice(0, 3); case 'u': return pad(g(WEEKDAY) - 1 || 7, n); case 'a': return g(AM) ? 'PM' : 'AM'; case 'w': return pad(g(WEEK), n); case 'W': return pad(g(IN_MONTH), n); case 'F': return pad(g(NTH), n);
        case 'H': return pad(g(HOUR24), n); case 'k': return pad(g(HOUR24) || 24, n); case 'K': return pad(g(HOUR), n); case 'h': return pad(g(HOUR) || 12, n); case 'm': return pad(g(MINUTE), n); case 's': return pad(g(SECOND), n); case 'S': return pad(g(MILLI), n);
        case 'z': return z.id; case 'Z': return `${sign}${pad(Math.floor(o / 60), 2)}${pad(o % 60, 2)}`; case 'X': return !z.offset ? 'Z' : `${sign}${pad(Math.floor(o / 60), 2)}${n > 1 ? `${n > 2 ? ':' : ''}${pad(o % 60, 2)}` : ''}`;
        default: throw raise('Ljava/lang/IllegalArgumentException;', `Illegal pattern character '${f}'`);
      }
    }).join('');
  };
  const parsed = (p, s, z) => {
    const v = { y: 1970, M: 0, d: 1, H: 0, m: 0, s: 0, S: 0 }; let i = 0, off = z.offset, pm = null; const lost = () => raise('Ljava/text/ParseException;', `Unparseable date: "${s}"`), all = pieces(p);
    all.forEach(({ f, n, text }, k) => {
      if (f === undefined) { if (!s.startsWith(text, i)) throw lost(); i += text.length; return; }
      if (f === 'z' || f === 'Z' || f === 'X') { const m = /^(?:GMT|UTC|Z)?(?:([+-])(\d\d):?(\d\d)?)?/.exec(s.slice(i)); if (!m[0]) throw lost(); i += m[0].length; off = m[1] ? (m[1] === '-' ? -1 : 1) * (m[2] * 60 + +(m[3] || 0)) * 60000 : 0; return; }
      const words = f === 'a' ? ['AM', 'PM'] : f === 'E' ? DAYS : f === 'M' && n > 2 ? MONTHS : null;
      if (words) { const low = s.slice(i).toLowerCase(), w = words.findIndex((x) => low.startsWith(x.toLowerCase()) || low.startsWith(x.slice(0, 3).toLowerCase())); if (w < 0) throw lost(); i += low.startsWith(words[w].toLowerCase()) ? words[w].length : 3; if (f === 'a') pm = w; else if (f === 'M') v.M = w; return; }
      const tight = all[k + 1] && all[k + 1].f && !/[Ea]/.test(all[k + 1].f), m = (tight ? new RegExp(`^\\d{1,${n}}`) : /^-?\d+/).exec(s.slice(i).replace(/^ +/, (b) => { i += b.length; return ''; })); if (!m) throw lost(); i += m[0].length; let x = +m[0];
      if (f === 'y' && n === 2 && m[0].length === 2) { const y = new Date(now()).getUTCFullYear(); x += Math.floor((y - 80) / 100) * 100; if (x < y - 80) x += 100; } if (f === 'M') x--; if (f === 'h') { f = 'H'; x %= 12; } if (f === 'K') f = 'H'; if (f === 'k') { f = 'H'; x %= 24; } if (f === 'D') { v.M = 0; f = 'd'; } v[f] = x;
    });
    return utc(v.y, v.M, v.d, v.H + (pm ? 12 : 0), v.m, v.s, v.S) - off;
  };
  const DATES = ['EEEE, MMMM d, yyyy', 'MMMM d, yyyy', 'MMM d, yyyy', 'M/d/yy'], TIMES = ['h:mm:ss a zzzz', 'h:mm:ss a z', 'h:mm:ss a', 'h:mm a'];
  define(FT, { methods: { [`format(${O})${S}`]: function (d) { return written(this.p, typeof d.value === 'bigint' ? Number(d.value) : d.t, this.zone); } } });
  define(DF, { extends: FT, fields: { p: 'MMM d, yyyy h:mm:ss a', zone: () => zone('UTC') }, methods: { [`format(${D})${S}`]: function (d) { return written(this.p, d.t, this.zone); }, [`parse(${S})${D}`]: function (s) { return ev(D, { t: parsed(this.p, s, this.zone) }); }, [`setTimeZone(${TZ})V`]: function (z) { this.zone = z; }, 'setLenient(Z)V': none, ...Object.fromEntries([['getDateInstance', 'MMM d, yyyy'], ['getTimeInstance', 'h:mm:ss a'], ['getDateTimeInstance', 'MMM d, yyyy h:mm:ss a']].map(([n, p]) => [`static ${n}()${DF}`, () => ev(SD, { p })])),
    // By style (FULL, LONG, MEDIUM, SHORT), as the US English ones: the locale asked for is not looked at.
    [`static getDateInstance(I)${DF}`]: (d) => ev(SD, { p: DATES[d] ?? DATES[2] }), [`static getDateInstance(I${LC})${DF}`]: (d) => ev(SD, { p: DATES[d] ?? DATES[2] }),
    [`static getTimeInstance(I)${DF}`]: (t) => ev(SD, { p: TIMES[t] ?? TIMES[2] }), [`static getTimeInstance(I${LC})${DF}`]: (t) => ev(SD, { p: TIMES[t] ?? TIMES[2] }),
    [`static getDateTimeInstance(II)${DF}`]: (d, t) => ev(SD, { p: `${DATES[d] ?? DATES[2]} ${TIMES[t] ?? TIMES[2]}` }), [`static getDateTimeInstance(II${LC})${DF}`]: (d, t) => ev(SD, { p: `${DATES[d] ?? DATES[2]} ${TIMES[t] ?? TIMES[2]}` }) },
    statics: { FULL: 0, LONG: 1, MEDIUM: 2, SHORT: 3, DEFAULT: 2 } });
  define(SD, { extends: DF, methods: { '<init>()V': none, [`<init>(${S})V`]: function (p) { this.p = p; }, [`<init>(${S}${LC})V`]: function (p) { this.p = p; }, [`applyPattern(${S})V`]: function (p) { this.p = p; }, [`toPattern()${S}`]: function () { return this.p; } } });
}
