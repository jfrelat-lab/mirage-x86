// time.js — asctime, strftime and mktime on bionic's struct tm (nine ints, then tm_gmtoff and tm_zone), in English and UTC.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function ctime() {
  const read = (x, p) => { const [s, mi, h, d, mo, y, w, yd] = Array.from({ length: 8 }, (_, i) => x.r32(p + 4 * i) | 0); return { s, mi, h, d, mo, y: y + 1900, w, yd }; };
  const seconds = (x, p) => { const t = read(x, p), d = new Date(0); d.setUTCFullYear(t.y, t.mo, t.d); d.setUTCHours(t.h, t.mi, t.s); return Math.floor(d / 1000); };
  const pad = (v, n = 2, c = '0') => String(v).padStart(n, c);
  /** ISO 8601's week: [year, week]. */
  const iso = (t) => {
    const leap = (y) => (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) | 0, wd = (t.w + 6) % 7;
    let y = t.y, k = Math.floor((t.yd - wd + 10) / 7);
    const weeks = (yy) => { const j1 = (new Date(Date.UTC(yy, 0, 1)).getUTCDay() + 6) % 7; return j1 === 3 || (j1 === 2 && leap(yy)) ? 53 : 52; };
    if (k < 1) k = weeks(--y); else if (k > weeks(y)) { k = 1; y++; }
    return [y, k];
  };
  const strftime = (x, fmt, p) => {
    const t = read(x, p), h12 = t.h % 12 || 12, day = DAYS[t.w] || '?', month = MONTHS[t.mo] || '?', off = x.r32(p + 36) | 0, zone = x.r32(p + 40);
    const one = (c) => {
      switch (c) {
        case 'a': return day.slice(0, 3); case 'A': return day; case 'b': case 'h': return month.slice(0, 3); case 'B': return month;
        case 'C': return pad(Math.floor(t.y / 100)); case 'd': return pad(t.d); case 'e': return pad(t.d, 2, ' '); case 'j': return pad(t.yd + 1, 3);
        case 'H': return pad(t.h); case 'I': return pad(h12); case 'k': return pad(t.h, 2, ' '); case 'l': return pad(h12, 2, ' '); case 'M': return pad(t.mi); case 'S': return pad(t.s);
        case 'm': return pad(t.mo + 1); case 'y': return pad(t.y % 100); case 'Y': return String(t.y); case 'p': return t.h < 12 ? 'AM' : 'PM'; case 'P': return t.h < 12 ? 'am' : 'pm';
        case 'u': return String(t.w || 7); case 'w': return String(t.w); case 'U': return pad(Math.floor((t.yd + 7 - t.w) / 7)); case 'W': return pad(Math.floor((t.yd + 7 - ((t.w + 6) % 7)) / 7));
        case 'V': return pad(iso(t)[1]); case 'G': return String(iso(t)[0]); case 'g': return pad(iso(t)[0] % 100);
        case 'n': return '\n'; case 't': return '\t'; case '%': return '%'; case 's': return String(seconds(x, p));
        case 'z': return `${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 3600))}${pad(Math.floor(Math.abs(off) / 60) % 60)}`; case 'Z': return zone ? x.str(zone, 16) : '';
        case 'c': return all('%a %b %e %H:%M:%S %Y'); case 'D': case 'x': return all('%m/%d/%y'); case 'T': case 'X': return all('%H:%M:%S'); case 'R': return all('%H:%M'); case 'F': return all('%Y-%m-%d'); case 'r': return all('%I:%M:%S %p');
        default: return c;
      }
    };
    const all = (f) => f.replace(/%[EO_0^#-]?([\s\S])/g, (_, c) => one(c));
    return all(fmt);
  };
  return { seconds, strftime, asctime: (x, p) => strftime(x, '%a %b %e %H:%M:%S %Y\n', p) };
}
