// bionic.js — Android's libc and libm (bionic, i386) in JavaScript, for an application's native library: the functions a
// game calls, on the application's own files (`disk`). Each entry is [signature, fn], as src/hle/index.js reads them; a
// name a library imports and this table has not stops the program, named, when it is called.
import { cformat, cscan } from './format.js';

const E = { ENOENT: 2, EBADF: 9, EACCES: 13, EEXIST: 17, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, ERANGE: 34, ENOSYS: 38 };
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const FILE = 84;                                              // bionic's struct __sFILE on i386: &__sF[1] is stdout

/**
 * The application's files: `host`'s (lstat, list, read: a directory of the image) below `from`, seen at `at`, and those
 * the program writes, kept in memory.
 */
export function appDisk(host, from, at) {
  const own = new Map();                                      // path -> { data } or { dir: true } or { gone: true }
  const norm = (p, cwd = '/') => { const out = []; for (const s of (p.startsWith('/') ? p : `${cwd}/${p}`).split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return '/' + out.join('/'); };
  const there = (p) => (p === at || p.startsWith(at + '/') ? from + p.slice(at.length) : null);
  const above = (p) => p === '/' || at.startsWith(p + '/');
  return {
    norm, own,
    stat(p) {
      const o = own.get(p); if (o) return o.gone ? null : { dir: !!o.dir, size: o.dir ? 0 : o.data.length };
      const h = there(p), s = h && host.lstat(h);
      return s ? { dir: s.type === 'dir', size: s.size || 0 } : above(p) ? { dir: true, size: 0 } : null;
    },
    read(p) { const o = own.get(p); if (o) return o.data || null; const h = there(p); return h ? host.read(h) : null; },
    write(p, data) { own.set(p, { data }); },
    mkdir(p) { own.set(p, { dir: true }); },
    remove(p) { own.set(p, { gone: true }); },
    list(p) {
      const h = there(p), names = new Set(h && this.stat(p) ? host.list(h) : []), pre = p === '/' ? '/' : p + '/';
      for (const [k, o] of own) if (k.startsWith(pre) && !k.slice(pre.length).includes('/')) { if (o.gone) names.delete(k.slice(pre.length)); else names.add(k.slice(pre.length)); }
      return [...names];
    },
  };
}

export function bionic({ lx, guest, disk, cwd = '/', env = {}, log = () => {} }) {
  const fds = new Map(); let nextFd = 3;
  const files = new Map(), dirs = new Map();                  // FILE* -> its descriptor; DIR* -> { names, i, ent }
  const st = { cwd, at: null, sizes: new Map(), keys: new Map(), nextKey: 1, seed: 0, tok: 0, sF: 0 };
  let errnoAt = 0;
  const errno = () => (errnoAt ||= guest.malloc(4));
  const fail = (x, e) => { x.w32(errno(), e); return -1; };
  const path = (x, p) => disk.norm(x.str(p), st.cwd);
  const malloc = (n) => { const p = guest.malloc(n); st.sizes.set(p, n); return p; };
  const free = (p) => { if (p && st.sizes.delete(p)) guest.free(p); };
  const realloc = (x, p, n) => { if (!p) return malloc(n); if (!n) { free(p); return 0; } const old = st.sizes.get(p) || 0; if (n <= old && n > old / 2) return p; const q = malloc(n); x.write(q, x.bytes(p, Math.min(old, n))); free(p); return q; };
  const strdup = (x, s) => { const p = malloc(s.length + 1); x.write(p, latin(s + '\0')); return p; };

  // ---- descriptors: a file's bytes, where it is read, whether it is written back ----
  const open = (x, p, { read = true, write = false, create = false, trunc = false, append = false, excl = false } = {}) => {
    const s = disk.stat(p);
    if (!s && !create) return fail(x, E.ENOENT);
    if (s && excl) return fail(x, E.EEXIST);
    if (s && s.dir && write) return fail(x, E.EISDIR);
    const data = trunc || !s || s.dir ? new Uint8Array(0) : disk.read(p) || new Uint8Array(0);
    const f = { path: p, data, size: data.length, pos: 0, read, write, append, dirty: trunc || !s, eof: false, own: false };
    fds.set(nextFd, f); return nextFd++;
  };
  const save = (f) => { if (f.dirty) { disk.write(f.path, f.data.slice(0, f.size)); f.dirty = false; } };
  const readFd = (f, n) => { const b = f.data.subarray(f.pos, Math.min(f.size, f.pos + n)); f.pos += b.length; if (b.length < n) f.eof = true; return b; };
  const writeFd = (f, b) => {
    if (f.out) { log(String.fromCharCode(...b)); return b.length; }
    if (f.append) f.pos = f.size;
    const end = f.pos + b.length;
    if (end > f.data.length || !f.own) { const d = new Uint8Array(Math.max(end, f.data.length * 2, 256)); d.set(f.data.subarray(0, f.size)); f.data = d; f.own = true; }
    f.data.set(b, f.pos); f.pos = end; f.size = Math.max(f.size, end); f.dirty = true; return b.length;
  };
  const close = (fd) => { const f = fds.get(fd); if (!f) return -1; save(f); fds.delete(fd); return 0; };
  for (const fd of [1, 2]) fds.set(fd, { out: true, data: new Uint8Array(0), size: 0, pos: 0 });
  const fdOf = (F) => (st.sF && F >= st.sF && F < st.sF + 3 * FILE ? (F - st.sF) / FILE : files.get(F));
  const fileOf = (F) => fds.get(fdOf(F));
  const seek = (f, off, whence) => { const p = whence === 0 ? off : whence === 1 ? f.pos + off : f.size + off; if (p < 0) return -1; f.pos = p; f.eof = false; return p; };
  const putStat = (x, p, s) => {                              // struct stat, the kernel's stat64
    x.write(p, new Uint8Array(96));
    x.w32(p + 16, s.dir ? 0o40755 : 0o100644); x.w32(p + 20, 1); x.w32(p + 44, s.size); x.w32(p + 52, 4096); x.w32(p + 56, Math.ceil(s.size / 512));
    for (const o of [64, 72, 80]) x.w32(p + o, Math.floor(lx.now()));
    return 0;
  };
  const tm = (x, p, d) => {
    const f = [d.getUTCSeconds(), d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear() - 1900, d.getUTCDay(), Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5), 0, 0, 0];
    f.forEach((v, i) => x.w32(p + 4 * i, v)); return p;
  };
  const varargs = (x, n) => (x.cpu.reg[4] >>> 0) + 4 + 4 * n;  // after `n` named arguments
  const print = (x, F, s) => { const f = fileOf(F); if (!f) return -1; writeFd(f, latin(s)); return s.length; };
  const into = (x, buf, n, s) => { if (n) x.write(buf, latin(s.slice(0, n - 1) + '\0')); return s.length; };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const strtol = (x, p, end, base, signed) => {
    const s = x.str(p, 256), m = /^\s*([-+]?)(0[xX](?=[\da-fA-F]))?/.exec(s); let i = m[0].length, v = 0;
    if (m[2] && base !== 0 && base !== 16) i -= 2;
    if (!base) base = m[2] ? 16 : s[i] === '0' ? 8 : 10;
    const from = i; for (; i < s.length; i++) { const d = parseInt(s[i], 36); if (!(d < base)) break; v = v * base + d; }
    if (end) x.w32(end, p + (i > from ? i : 0));
    if (m[1] === '-') v = -v;
    if (signed && (v > 0x7fffffff || v < -0x80000000)) { x.w32(errno(), E.ERANGE); return v > 0 ? 0x7fffffff : 0x80000000; }
    if (Math.abs(v) > 0xffffffff) { x.w32(errno(), E.ERANGE); return 0xffffffff; }
    return v >>> 0;
  };
  // qsort: a merge sort whose comparisons are the program's function, one entered after the other.
  const qsort = (x, base, n, size, fn) => {
    if (n < 2) return 0;
    const all = x.bytes(base, n * size), copy = guest.malloc(n * size); x.write(copy, all);
    let order = Array.from({ length: n }, (_, i) => i), width = 1, next = [], i = 0, a = 0, b = 0, aEnd = 0, bEnd = 0;
    const startRun = () => { a = i; aEnd = b = Math.min(i + width, n); bEnd = Math.min(i + 2 * width, n); i = bEnd; };
    startRun();
    const step = () => {
      for (;;) {
        if (a < aEnd && b < bEnd) return guest.callThen(fn, [copy + order[a] * size, copy + order[b] * size], 'i32', (v) => { next.push(v <= 0 ? order[a++] : order[b++]); return step(); });
        while (a < aEnd) next.push(order[a++]); while (b < bEnd) next.push(order[b++]);
        if (i >= n) { order = next; next = []; width *= 2; i = 0; if (width >= n) break; }
        startRun();
      }
      order.forEach((k, j) => x.write(base + j * size, all.subarray(k * size, (k + 1) * size)));
      guest.free(copy); return 0;
    };
    return step();
  };
  const m1 = (f) => ['d', (x, a) => ({ st0: f(a) })], m1f = (f) => ['f', (x, a) => ({ st0: Math.fround(f(a)) })];
  const is = (re) => ['i', (x, c) => (c >= 0 && c < 256 && re.test(String.fromCharCode(c)) ? 1 : 0)];
  const ok = (sig) => [sig, () => 0];
  const math = {};
  for (const n of ['acos', 'asin', 'atan', 'cos', 'cosh', 'exp', 'log', 'log10', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'ceil', 'floor']) { math[n] = m1(Math[n]); math[n + 'f'] = m1f(Math[n]); }
  const fns = {
    ...math,
    fabs: m1(Math.abs), fabsf: m1f(Math.abs),
    atan2: ['dd', (x, a, b) => ({ st0: Math.atan2(a, b) })], atan2f: ['ff', (x, a, b) => ({ st0: Math.fround(Math.atan2(a, b)) })],
    pow: ['dd', (x, a, b) => ({ st0: a === 1 ? 1 : a ** b })], powf: ['ff', (x, a, b) => ({ st0: Math.fround(a === 1 ? 1 : a ** b) })],
    fmod: ['dd', (x, a, b) => ({ st0: a % b })], fmodf: ['ff', (x, a, b) => ({ st0: a % b })], hypot: ['dd', (x, a, b) => ({ st0: Math.hypot(a, b) })],
    ldexp: ['di', (x, a, n) => ({ st0: a * 2 ** n })],
    frexp: ['dp', (x, v, p) => { let e = 0, a = Math.abs(v); if (a && Number.isFinite(a)) { e = Math.floor(Math.log2(a)) + 1; let m = v / 2 ** e; while (Math.abs(m) >= 1) { m /= 2; e++; } while (Math.abs(m) < 0.5) { m *= 2; e--; } v = m; } x.w32(p, e); return { st0: v }; }],
    modf: ['dp', (x, v, p) => { const i = Math.trunc(v); guest.setf64(p, i); return { st0: Number.isFinite(v) ? v - i : 0 }; }],
    // ---- memory ----
    malloc: ['u', (x, n) => malloc(n)], calloc: ['uu', (x, n, s) => malloc(n * s)], realloc: ['pu', realloc], free: ['p', (x, p) => { free(p); return 0; }],
    memcpy: ['ppu', (x, d, s, n) => { x.write(d, x.bytes(s, n)); return d; }], memmove: ['ppu', (x, d, s, n) => { x.write(d, x.bytes(s, n)); return d; }],
    memset: ['piu', (x, d, c, n) => { guest.fill(d, n, c & 255); return d; }],
    memcmp: ['ppu', (x, a, b, n) => { const p = x.bytes(a, n), q = x.bytes(b, n); for (let i = 0; i < n; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; }],
    memchr: ['piu', (x, p, c, n) => { const i = x.bytes(p, n).indexOf(c & 255); return i < 0 ? 0 : p + i; }],
    // ---- strings ----
    strlen: ['p', (x, s) => x.str(s).length], strcpy: ['pp', (x, d, s) => { x.write(d, latin(x.str(s) + '\0')); return d; }],
    strncpy: ['ppu', (x, d, s, n) => { const b = new Uint8Array(n); b.set(latin(x.str(s, n))); x.write(d, b); return d; }],
    strcat: ['pp', (x, d, s) => { x.write(d + x.str(d).length, latin(x.str(s) + '\0')); return d; }],
    strcmp: ['pp', (x, a, b) => cmp(x.str(a), x.str(b))], strncmp: ['ppu', (x, a, b, n) => cmp(x.str(a, n), x.str(b, n))],
    strcasecmp: ['pp', (x, a, b) => cmp(x.str(a).toLowerCase(), x.str(b).toLowerCase())],
    strchr: ['pi', (x, s, c) => { const t = x.str(s), i = (t + '\0').indexOf(String.fromCharCode(c & 255)); return i < 0 ? 0 : s + i; }],
    strrchr: ['pi', (x, s, c) => { const i = (x.str(s) + '\0').lastIndexOf(String.fromCharCode(c & 255)); return i < 0 ? 0 : s + i; }],
    strstr: ['pp', (x, s, t) => { const i = x.str(s).indexOf(x.str(t)); return i < 0 ? 0 : s + i; }],
    strpbrk: ['pp', (x, s, t) => { const a = x.str(s), b = x.str(t); for (let i = 0; i < a.length; i++) if (b.includes(a[i])) return s + i; return 0; }],
    strtok: ['pp', (x, s, sep) => {
      const by = x.str(sep); let p = s || st.tok; if (!p) return 0;
      const t = x.str(p); let i = 0; while (i < t.length && by.includes(t[i])) i++;
      if (i === t.length) { st.tok = 0; return 0; }
      let j = i; while (j < t.length && !by.includes(t[j])) j++;
      st.tok = j < t.length ? p + j + 1 : 0; x.w8(p + j, 0); return p + i;
    }],
    strdup: ['p', (x, s) => strdup(x, x.str(s))], strerror: ['i', (x, e) => guest.string(Object.keys(E).find((k) => E[k] === e) || `error ${e}`)],
    atoi: ['p', (x, s) => strtol(x, s, 0, 10, true) | 0], atol: ['p', (x, s) => strtol(x, s, 0, 10, true) | 0], atof: ['p', (x, s) => ({ st0: parseFloat(x.str(s, 256)) || 0 })],
    strtol: ['ppi', (x, s, e, b) => strtol(x, s, e, b, true)], strtoul: ['ppi', (x, s, e, b) => strtol(x, s, e, b, false)],
    strtod: ['pp', (x, s, e) => { const m = /^\s*[-+]?(inf(inity)?|nan|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)/i.exec(x.str(s, 512)); if (e) x.w32(e, s + (m ? m[0].length : 0)); return { st0: m ? Number(m[0].trim().replace(/^([-+]?)inf.*/i, '$1Infinity')) : 0 }; }],
    isalpha: is(/[A-Za-z]/), islower: is(/[a-z]/), isupper: is(/[A-Z]/), isspace: is(/[ \t-\r]/), isxdigit: is(/[\da-fA-F]/), isdigit: is(/\d/), isalnum: is(/[A-Za-z\d]/), ispunct: is(/[!-/:-@[-`{-~]/), isprint: is(/[ -~]/),
    tolower: ['i', (x, c) => (c >= 65 && c <= 90 ? c + 32 : c)], toupper: ['i', (x, c) => (c >= 97 && c <= 122 ? c - 32 : c)],
    qsort: ['puup', qsort], srand48: ['i', (x, s) => { st.seed = (BigInt(s >>> 0) << 16n) | 0x330en; return 0; }],
    lrand48: ['', () => { st.seed = (BigInt(st.seed) * 0x5deece66dn + 0xbn) & 0xffffffffffffn; return Number(st.seed >> 17n); }],
    // ---- text out and in ----
    printf: ['p', (x, f) => print(x, st.sF + FILE, cformat(x, x.str(f), varargs(x, 1)))], fprintf: ['pp', (x, F, f) => print(x, F, cformat(x, x.str(f), varargs(x, 2)))],
    vprintf: ['pp', (x, f, ap) => print(x, st.sF + FILE, cformat(x, x.str(f), ap))], vfprintf: ['ppp', (x, F, f, ap) => print(x, F, cformat(x, x.str(f), ap))],
    sprintf: ['pp', (x, b, f) => into(x, b, Infinity, cformat(x, x.str(f), varargs(x, 2)))], snprintf: ['pup', (x, b, n, f) => into(x, b, n, cformat(x, x.str(f), varargs(x, 3)))],
    vsnprintf: ['pupp', (x, b, n, f, ap) => into(x, b, n, cformat(x, x.str(f), ap))], vsprintf: ['ppp', (x, b, f, ap) => into(x, b, Infinity, cformat(x, x.str(f), ap))],
    asprintf: ['pp', (x, pp, f) => { const s = cformat(x, x.str(f), varargs(x, 2)); x.w32(pp, strdup(x, s)); return s.length; }],
    vasprintf: ['ppp', (x, pp, f, ap) => { const s = cformat(x, x.str(f), ap); x.w32(pp, strdup(x, s)); return s.length; }],
    sscanf: ['pp', (x, s, f) => cscan(x, x.str(s), x.str(f), varargs(x, 2))],
    puts: ['p', (x, s) => print(x, st.sF + FILE, x.str(s) + '\n')], putchar: ['i', (x, c) => (print(x, st.sF + FILE, String.fromCharCode(c & 255)), c & 255)],
    fputc: ['ip', (x, c, F) => (print(x, F, String.fromCharCode(c & 255)), c & 255)], putc: ['ip', (x, c, F) => (print(x, F, String.fromCharCode(c & 255)), c & 255)],
    fputs: ['pp', (x, s, F) => print(x, F, x.str(s))], perror: ['p', (x, s) => { log(`${x.str(s)}: error ${x.r32(errno())}\n`); return 0; }],
    // ---- files ----
    fopen: ['pp', (x, p, m) => {
      const mode = x.str(m), w = mode[0], plus = mode.includes('+');
      const fd = open(x, path(x, p), { read: w === 'r' || plus, write: w !== 'r' || plus, create: w !== 'r', trunc: w === 'w', append: w === 'a' });
      if (fd < 0) return 0;
      const F = guest.malloc(FILE); files.set(F, fd); return F;
    }],
    fdopen: ['ip', (x, fd) => { if (!fds.has(fd)) { fail(x, E.EBADF); return 0; } const F = guest.malloc(FILE); files.set(F, fd); return F; }],
    fclose: ['p', (x, F) => { const fd = files.get(F); if (fd === undefined) return -1; files.delete(F); guest.free(F); return close(fd); }],
    fread: ['puup', (x, b, s, n, F) => { const f = fileOf(F); if (!f || !s) return 0; const got = readFd(f, s * n); x.write(b, got); return Math.floor(got.length / s); }],
    fwrite: ['puup', (x, b, s, n, F) => { const f = fileOf(F); if (!f || !s) return 0; writeFd(f, x.bytes(b, s * n)); return n; }],
    fgets: ['pip', (x, b, n, F) => { const f = fileOf(F); if (!f || f.pos >= f.size) { if (f) f.eof = true; return 0; } let e = f.data.subarray(0, f.size).indexOf(10, f.pos); e = Math.min(e < 0 ? f.size : e + 1, f.pos + n - 1); x.write(b, f.data.subarray(f.pos, e)); x.w8(b + e - f.pos, 0); f.pos = e; return b; }],
    fgetc: ['p', (x, F) => { const f = fileOf(F), b = f && readFd(f, 1); return b && b.length ? b[0] : -1; }], getc: ['p', (x, F) => { const f = fileOf(F), b = f && readFd(f, 1); return b && b.length ? b[0] : -1; }],
    fseek: ['pii', (x, F, o, w) => { const f = fileOf(F); return f && seek(f, o, w) >= 0 ? 0 : -1; }], ftell: ['p', (x, F) => { const f = fileOf(F); return f ? f.pos : -1; }], rewind: ['p', (x, F) => { const f = fileOf(F); if (f) seek(f, 0, 0); return 0; }],
    feof: ['p', (x, F) => (fileOf(F)?.eof ? 1 : 0)], ferror: ok('p'), fflush: ['p', (x, F) => { const f = fileOf(F); if (f && !f.out) save(f); return 0; }], fileno: ['p', (x, F) => fdOf(F) ?? -1],
    open: ['pii', (x, p, fl) => open(x, path(x, p), { read: (fl & 3) !== 1, write: (fl & 3) !== 0, create: !!(fl & 0x40), excl: !!(fl & 0x80), trunc: !!(fl & 0x200), append: !!(fl & 0x400) })],
    close: ['i', (x, fd) => (close(fd) ? fail(x, E.EBADF) : 0)],
    read: ['ipu', (x, fd, b, n) => { const f = fds.get(fd); if (!f) return fail(x, E.EBADF); const got = readFd(f, n); x.write(b, got); return got.length; }],
    write: ['ipu', (x, fd, b, n) => { const f = fds.get(fd); return f ? writeFd(f, x.bytes(b, n)) : fail(x, E.EBADF); }],
    lseek: ['iii', (x, fd, o, w) => { const f = fds.get(fd); return f ? seek(f, o, w) : fail(x, E.EBADF); }],
    stat: ['pp', (x, p, b) => { const s = disk.stat(path(x, p)); return s ? putStat(x, b, s) : fail(x, E.ENOENT); }], lstat: ['pp', (x, p, b) => { const s = disk.stat(path(x, p)); return s ? putStat(x, b, s) : fail(x, E.ENOENT); }],
    fstat: ['ip', (x, fd, b) => { const f = fds.get(fd); return f ? putStat(x, b, { size: f.size }) : fail(x, E.EBADF); }],
    access: ['pi', (x, p) => (disk.stat(path(x, p)) ? 0 : fail(x, E.ENOENT))],
    mkdir: ['pu', (x, p) => { const q = path(x, p); if (disk.stat(q)) return fail(x, E.EEXIST); disk.mkdir(q); return 0; }],
    unlink: ['p', (x, p) => { const q = path(x, p); if (!disk.stat(q)) return fail(x, E.ENOENT); disk.remove(q); return 0; }], remove: ['p', (x, p) => { const q = path(x, p); if (!disk.stat(q)) return fail(x, E.ENOENT); disk.remove(q); return 0; }],
    rename: ['pp', (x, a, b) => { const p = path(x, a), d = disk.read(p); if (!d) return fail(x, E.ENOENT); disk.write(path(x, b), d); disk.remove(p); return 0; }],
    chdir: ['p', (x, p) => { const q = path(x, p), s = disk.stat(q); if (!s || !s.dir) return fail(x, E.ENOENT); st.cwd = q; return 0; }],
    getcwd: ['pu', (x, b, n) => { const p = b || malloc(n || st.cwd.length + 1); into(x, p, n || st.cwd.length + 1, st.cwd); return p; }],
    realpath: ['pp', (x, p, b) => { const q = path(x, p); if (!disk.stat(q)) { fail(x, E.ENOENT); return 0; } const to = b || malloc(4096); into(x, to, 4096, q); return to; }],
    readlink: ['ppu', (x) => fail(x, E.EINVAL)],
    opendir: ['p', (x, p) => { const q = path(x, p), s = disk.stat(q); if (!s || !s.dir) { fail(x, E.ENOENT); return 0; } const D = guest.malloc(288); dirs.set(D, { names: ['.', '..', ...disk.list(q)], path: q, i: 0 }); return D; }],
    // struct dirent: d_ino and d_off 64 bits, d_reclen, d_type at 18, d_name at 19
    readdir: ['p', (x, D) => { const d = dirs.get(D); if (!d || d.i >= d.names.length) return 0; const n = d.names[d.i++], s = disk.stat(disk.norm(n, d.path)); x.write(D, new Uint8Array(20)); x.w32(D, d.i + 1); x.w16(D + 16, 280); x.w8(D + 18, s && !s.dir ? 8 : 4); x.write(D + 19, latin(n.slice(0, 255) + '\0')); return D; }],
    rewinddir: ['p', (x, D) => { const d = dirs.get(D); if (d) d.i = 0; return 0; }], closedir: ['p', (x, D) => { dirs.delete(D); guest.free(D); return 0; }],
    isatty: ok('i'), umask: ['u', () => 0o22], chmod: ok('pu'), fcntl: ok('iii'), ioctl: ['iup', (x) => fail(x, E.EINVAL)],
    // ---- time ----
    time: ['p', (x, p) => { const t = Math.floor(lx.now()); if (p) x.w32(p, t); return t; }],
    gettimeofday: ['pp', (x, p) => { const t = lx.now(); x.w32(p, Math.floor(t)); x.w32(p + 4, Math.floor((t % 1) * 1e6)); return 0; }],
    clock: ['', () => Math.floor(lx.mono() * 1e6)], tzset: ok(''),
    localtime_r: ['pp', (x, t, p) => tm(x, p, new Date((x.r32(t) | 0) * 1000))], gmtime_r: ['pp', (x, t, p) => tm(x, p, new Date((x.r32(t) | 0) * 1000))],
    localtime: ['p', (x, t) => tm(x, st.tm ||= guest.malloc(44), new Date((x.r32(t) | 0) * 1000))], gmtime: ['p', (x, t) => tm(x, st.tm ||= guest.malloc(44), new Date((x.r32(t) | 0) * 1000))],
    // ---- the process ----
    zlibVersion: ['', () => guest.string('1.2.11')],
    __errno: ['', () => errno()], getenv: ['p', (x, n) => { const v = env[x.str(n)]; return v === undefined ? 0 : guest.string(v); }],
    getpid: ['', () => 1000], getuid: ['', () => 10000], geteuid: ['', () => 10000], getpwuid: ok('u'), getpwnam_r: ['ppppp', (x, n, p, b, l, r) => { x.w32(r, 0); return 0; }],
    getpwuid_r: ['upppp', (x, u, p, b, l, r) => { x.w32(r, 0); return 0; }], setlocale: ['ip', () => guest.string('C')], sysconf: ['i', (x, n) => (n === 39 || n === 40 ? 4096 : n === 96 || n === 97 ? 1 : -1)],
    uname: ['p', (x, p) => { x.write(p, new Uint8Array(390)); ['Linux', 'localhost', '3.10.0', '#1', 'i686'].forEach((s, i) => x.write(p + 65 * i, latin(s))); return 0; }],
    exit: ['i', (x, c) => lx.exit(c)], _exit: ['i', (x, c) => lx.exit(c)], abort: ['', () => { log('abort() called\n'); return lx.exit(134); }],
    __assert2: ['pipp', (x, f, l, fn, e) => { throw new Error(`mirage-android: assertion ${x.str(e)} (${x.str(f)}:${l})`); }], __stack_chk_fail: ['', () => { throw new Error('mirage-android: stack smashed'); }],
    __cxa_atexit: ok('ppp'), __cxa_finalize: ok('p'), pthread_atfork: ok('ppp'), bsd_signal: ok('ip'), dl_iterate_phdr: ok('pp'), dlopen: ok('pi'), dlclose: ok('p'), dlsym: ok('pp'), dlerror: ['', () => guest.string('not found')],
    // ---- one thread: a lock is always free ----
    pthread_mutex_init: ok('pp'), pthread_mutex_destroy: ok('p'), pthread_mutex_lock: ok('p'), pthread_mutex_unlock: ok('p'), pthread_cond_init: ok('pp'), pthread_cond_destroy: ok('p'), pthread_cond_broadcast: ok('p'), pthread_cond_signal: ok('p'),
    pthread_self: ['', () => 1], pthread_key_create: ['pp', (x, k) => { x.w32(k, st.nextKey++); return 0; }], pthread_key_delete: ok('u'),
    pthread_getspecific: ['u', (x, k) => st.keys.get(k) || 0], pthread_setspecific: ['up', (x, k, v) => { st.keys.set(k, v); return 0; }],
    pthread_once: ['pp', (x, once, fn) => { if (x.r32(once)) return 0; x.w32(once, 2); return guest.callThen(fn, [], 'void', () => 0); }],
  };
  /** The variables a library imports: name -> address. */
  const data = {
    __sF: () => (st.sF ||= guest.malloc(3 * FILE)), environ: () => (st.environ ||= (() => { const l = Object.entries(env).map(([k, v]) => guest.string(`${k}=${v}`)), p = guest.malloc(4 * l.length + 8); guest.set32(p, p + 4); l.forEach((q, i) => guest.set32(p + 4 + 4 * i, q)); return p; })()),
    __stack_chk_guard: () => (st.guard ||= (() => { const p = guest.malloc(4); guest.set32(p, 0x5bd1e995); return p; })()),
  };
  data.__sF();
  return { fns, data, state: st };
}
