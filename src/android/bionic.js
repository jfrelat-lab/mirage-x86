// bionic.js — Android's libc and libm (bionic, i386) in JavaScript, for an application's native library: the functions a
// game calls, on the application's own files (`disk`). Each entry is [signature, fn], as src/hle/index.js reads them; a
// name a library imports and this table has not stops the program, named, when it is called.
import { ABI32 } from './abi.js';
import { cformat, cscan, cfloat, scale } from './format.js';
import { ctime } from './time.js';
import { Sizes } from './heap.js';
import { libz } from './libz.js';

const E = { ENOENT: 2, EINTR: 4, EBADF: 9, ECHILD: 10, EAGAIN: 11, ENOMEM: 12, EACCES: 13, EEXIST: 17, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, ERANGE: 34, ENOSYS: 38, ENOTEMPTY: 39 };
// strerror's texts by number, as bionic says them.
const ERRORS = 'Success|Operation not permitted|No such file or directory|No such process|Interrupted system call|I/O error|No such device or address|Argument list too long|Exec format error|Bad file descriptor|No child processes|Try again|Out of memory|Permission denied|Bad address|Block device required|Device or resource busy|File exists|Cross-device link|No such device|Not a directory|Is a directory|Invalid argument|File table overflow|Too many open files|Not a typewriter|Text file busy|File too large|No space left on device|Illegal seek|Read-only file system|Too many links|Broken pipe|Math argument out of domain of func|Math result not representable|Resource deadlock would occur|File name too long|No record locks available|Function not implemented|Directory not empty|Too many symbolic links encountered||No message of desired type|Identifier removed|Channel number out of range|Level 2 not synchronized|Level 3 halted|Level 3 reset|Link number out of range|Protocol driver not attached|No CSI structure available|Level 2 halted|Invalid exchange|Invalid request descriptor|Exchange full|No anode|Invalid request code|Invalid slot||Bad font file format|Device not a stream|No data available|Timer expired|Out of streams resources|Machine is not on the network|Package not installed|Object is remote|Link has been severed|Advertise error|Srmount error|Communication error on send|Protocol error|Multihop attempted|RFS specific error|Not a data message|Value too large for defined data type|Name not unique on network|File descriptor in bad state|Remote address changed|Can not access a needed shared library|Accessing a corrupted shared library|.lib section in a.out corrupted|Attempting to link in too many shared libraries|Cannot exec a shared library directly|Illegal byte sequence|Interrupted system call should be restarted|Streams pipe error|Too many users|Socket operation on non-socket|Destination address required|Message too long|Protocol wrong type for socket|Protocol not available|Protocol not supported|Socket type not supported|Operation not supported on transport endpoint|Protocol family not supported|Address family not supported by protocol|Address already in use|Cannot assign requested address|Network is down|Network is unreachable|Network dropped connection because of reset|Software caused connection abort|Connection reset by peer|No buffer space available|Transport endpoint is already connected|Transport endpoint is not connected|Cannot send after transport endpoint shutdown|Too many references: cannot splice|Connection timed out|Connection refused|Host is down|No route to host|Operation already in progress|Operation now in progress|Stale NFS file handle|Structure needs cleaning|Not a XENIX named type file|No XENIX semaphores available|Is a named type file|Remote I/O error|Quota exceeded|No medium found|Wrong medium type|Operation Canceled|Required key not available|Key has expired|Key has been revoked|Key was rejected by service|Owner died|State not recoverable||'.split('|');
// What the system says of itself by name: the phone framework.js describes.
const PROPERTIES = { 'ro.build.version.sdk': '23', 'ro.build.version.release': '6.0', 'ro.product.cpu.abi': 'x86', 'ro.product.cpu.abilist': 'x86', 'ro.product.model': 'MIRAGE', 'ro.product.manufacturer': 'MIRAGE', 'ro.build.version.codename': 'REL', 'ro.hardware': 'mirage' };
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const FILES = { 4: 84, 8: 152 };                              // bionic's struct __sFILE on i386: &__sF[1] is stdout

/**
 * The application's files: `host`'s (lstat, list, read: a directory of the image) below `from`, seen at `at` (its libraries in `lib`), and those
 * the program writes, kept in memory.
 */
/**
 * The application's disk: the image's files under what it writes (`own`). `kept`: what an earlier run wrote ({ path, data } |
 * { path, dir: true } | { path, gone: true }), there from the start; `changed(path)` hears each write.
 */
export function appDisk(host, from, at, libDir = '/lib/x86', { kept = null, changed = () => {} } = {}) {
  const own = new Map();                                      // path -> { data } or { dir: true } or { gone: true }
  for (const k of kept || []) own.set(k.path, k.gone ? { gone: true } : k.dir ? { dir: true } : { data: new Uint8Array(k.data) });
  const flushers = [];                                        // what holds writes back (open files, databases) gives them here
  const norm = (p, cwd = '/') => { const out = []; for (const s of (p.startsWith('/') ? p : `${cwd}/${p}`).split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return '/' + out.join('/'); };
  // The image's /data/app is Android's: the APK itself, where ApplicationInfo.sourceDir names it, for a game that reads its own zip (Fruit Ninja).
  const there = (p) => (p === `${at}/lib` || p.startsWith(`${at}/lib/`) ? `${libDir}${p.slice(at.length + 4)}` : p === at || p.startsWith(at + '/') ? from + p.slice(at.length) : p === '/data/app' || p.startsWith('/data/app/') ? p : null);
  const above = (p) => p === '/' || p === at || at.startsWith(p + '/') || p === '/data/app';   // (Android's, whether the image has it or not)
  return {
    norm, own,
    stat(p) {
      const o = own.get(p); if (o) return o.gone ? null : { dir: !!o.dir, size: o.dir ? 0 : o.data.length };
      const h = there(p), s = h && host.lstat(h);
      return s ? { dir: s.type === 'dir', size: s.size || 0 } : above(p) ? { dir: true, size: 0 } : null;
    },
    read(p) { const o = own.get(p); if (o) return o.data || null; const h = there(p); return h ? host.read(h) : null; },
    write(p, data) { own.set(p, { data }); changed(p); },
    mkdir(p) { own.set(p, { dir: true }); changed(p); },
    remove(p) { own.set(p, { gone: true }); changed(p); },
    flushers, touch: changed,
    /** What the application wrote under `under` (its data directory), copied: files, directories, what it removed. */
    saved(under = at) { for (const f of flushers) f(); const out = []; for (const [path, o] of own) if (path === under || path.startsWith(`${under}/`)) out.push(o.gone ? { path, gone: true } : o.dir ? { path, dir: true } : { path, data: o.data.slice() }); return out; },
    list(p) {
      const h = there(p), names = new Set(h && host.lstat(h) ? host.list(h) : []), pre = p === '/' ? '/' : p + '/';
      for (const [k, o] of own) if (k.startsWith(pre) && !k.slice(pre.length).includes('/')) { if (o.gone) names.delete(k.slice(pre.length)); else names.add(k.slice(pre.length)); }
      return [...names];
    },
  };
}

const WCLASSES = ['alnum', 'alpha', 'blank', 'cntrl', 'digit', 'graph', 'lower', 'print', 'punct', 'space', 'upper', 'xdigit'];
const WRE = { alnum: /[\p{Alphabetic}\p{Nd}]/u, alpha: /\p{Alphabetic}/u, blank: /[\t\p{Zs}]/u, cntrl: /\p{Cc}/u, digit: /\p{Nd}/u, graph: /[^\p{White_Space}\p{Cc}\p{Cs}\p{Cn}]/u,
  lower: /\p{Lowercase}/u, print: /[^\p{Cc}\p{Cs}\p{Cn}\u2028\u2029]/u, punct: /\p{P}/u, space: /\p{White_Space}/u, upper: /\p{Uppercase}/u, xdigit: /[\p{Nd}\p{Hex_Digit}]/u };   // ICU's, as bionic asks it: any decimal digit
/** Whether the wide character `c` is of the class `k` (a wctype name). */
const wclass = (k, c) => c <= 0x10ffff && WRE[k].test(String.fromCodePoint(c));
/** `c`'s other case, ICU's simple mapping: one character for one, else `c` (ß stays ß); İ's lower case is i, the dot dropped. */
const wcase = (c, how) => { if (c > 0x10ffff) return c; const t = [...String.fromCodePoint(c)[how]()]; return t.length === 1 || (how === 'toLowerCase' && c === 0x130) ? t[0].codePointAt(0) : c; };

export function bionic({ lx, guest, disk, cwd = '/', env = {}, log = () => {}, stdio = () => {}, properties = {}, over = (n) => (lx.exitGroup ? lx.exitGroup(n) : lx.exit(n)), out = null, entry = null, knows = () => false, host = null, objects = () => [], abi = ABI32, spawn = null }) {
  const fds = new Map();
  const FILE = FILES[abi.word];                               // sizeof(struct __sFILE): i386's or LP64's
  const files = new Map(), dirs = new Map();                  // FILE* -> its descriptor; DIR* -> { names, i, ent }
  const st = { cwd, at: null, sizes: new Sizes(), maps: new Map(), keys: new Map(), nextKey: 1, seed: 0x1234abcd330en, tok: 0, sF: 0 };
  let errnoAt = 0;
  const errno = () => (errnoAt ||= guest.malloc(4));
  let hErrnoAt = 0; const hErrno = () => (hErrnoAt ||= guest.malloc(4));   // h_errno: the resolver's, set by what finds a host (none here)
  const fail = (x, e) => { x.w32(errno(), e); return -1; };
  /** The path at `p`, or null, errno set, where a directory on the way is missing. */
  const path = (x, p) => {
    const s = x.str(p); if (!s) { fail(x, E.ENOENT); return null; }
    const q = disk.norm(s, st.cwd);
    if (q === '/dev/urandom' || q === '/dev/random' || q in KERNEL) return q;
    for (let i = q.indexOf('/', 1); i > 0; i = q.indexOf('/', i + 1)) { const d = known(q.slice(0, i)); if (!d || !d.dir) { fail(x, d ? E.ENOTDIR : E.ENOENT); return null; } }
    return q;
  };
  // A mapping's bytes from its file (MAP_ANONYMOUS, 0x20, has none).
  const fill = (x, p, len, flags, fd, off) => { if (!(flags & 0x20) && fd >= 0) { const f = fds.get(fd); if (!f) { fail(x, E.EBADF); return -1; } x.write(p, f.data.subarray(Math.min(off >>> 0, f.size), Math.min((off >>> 0) + len, f.size))); } return p; };
  const malloc = (n) => { const p = guest.malloc(n); st.sizes.set(p, n); return p; };
  const free = (p) => { if (!p || !st.sizes.delete(p)) return; const u = st.under && st.under.get(p); if (u === undefined) guest.free(p); else { st.under.delete(p); guest.free(u); } };
  /** `n` bytes at a multiple of `a`: more taken, the block it is in freed with it. */
  const memalign = (a, n) => { if (a <= 8) return malloc(n); const p = guest.malloc(n + a), q = (p + a - 1) & -a; st.sizes.set(q, n); (st.under ||= new Map()).set(q, p); return q; };
  const realloc = (x, p, n) => { if (!p) return malloc(n); if (!n) { free(p); return 0; } const old = st.sizes.get(p) || 0; if (n <= old && n > old / 2) return p; const q = malloc(n); x.write(q, x.bytes(p, Math.min(old, n))); free(p); return q; };
  const strdup = (x, s) => { const p = malloc(s.length + 1); x.write(p, latin(s + '\0')); return p; };

  // ---- descriptors: a file's bytes, where it is read, whether it is written back ----
  const KERNEL = {
    '/proc/cpuinfo': 'processor\t: 0\nvendor_id\t: GenuineIntel\ncpu family\t: 6\nmodel\t\t: 28\nmodel name\t: MIRAGE i686\nstepping\t: 10\ncpu MHz\t\t: 1600.000\nflags\t\t: fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat clflush mmx fxsr sse sse2 pni ssse3\nbogomips\t: 3200.00\n\n',
    // The process's own: its stack starting at 0x2fffff00 (field 28, Mono's garbage collector scans from there).
    '/proc/self/stat': '1000 (app_process) R 1 1000 0 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 0 0 0 4294967295 1610612736 1610612736 805306112 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0\n', '/proc/1000/stat': '1000 (app_process) R 1 1000 0 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 0 0 0 4294967295 1610612736 1610612736 805306112 0 0 0 0 0 0 0 0 0 17 0 0 0 0 0 0\n', '/proc/self/maps': '2ff00000-30000000 rw-p 00000000 00:00 0          [stack]\n', '/proc/1000/maps': '2ff00000-30000000 rw-p 00000000 00:00 0          [stack]\n',
    '/proc/stat': 'cpu  100 0 100 1000 0 0 0 0 0 0\ncpu0 100 0 100 1000 0 0 0 0 0 0\nbtime 0\nprocesses 1\nprocs_running 1\nprocs_blocked 0\n',
    '/sys/devices/system/cpu/present': '0\n', '/sys/devices/system/cpu/possible': '0\n', '/sys/devices/system/cpu/online': '0\n',
  };
  /** A path's stat: the kernel's files above and their directories (/proc, /proc/self...), else the disk's. */
  const known = (q) => (q in KERNEL ? { size: KERNEL[q].length } : Object.keys(KERNEL).some((k) => k.startsWith(q + '/')) ? { dir: true, size: 0 } : disk.stat(q));
  const open = (x, p, { read = true, write = false, create = false, trunc = false, append = false, excl = false } = {}) => {
    if (p === null) return -1;
    // The kernel's files a library reads to know the phone: one i686 core (Android's cpufeatures, Unity's libmain.so).
    const made = KERNEL[p]; if (made !== undefined && !write) { const data = new TextEncoder().encode(made); let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, { path: p, data, size: data.length, pos: 0, read: true, write: false, eof: false, own: false }); return fd; }
    if (p === '/dev/urandom' || p === '/dev/random') { let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, { path: p, data: new Uint8Array(0), size: 0, pos: 0, read: true, write: false, random: true, eof: false, own: false }); return fd; }
    const s = disk.stat(p);
    if (!s && !create) return fail(x, E.ENOENT);
    if (s && excl) return fail(x, E.EEXIST);
    if (s && s.dir && write) return fail(x, E.EISDIR);
    const data = trunc || !s || s.dir ? new Uint8Array(0) : disk.read(p) || new Uint8Array(0);
    const f = { path: p, data, size: data.length, pos: 0, read, write, append, dirty: trunc || !s, eof: false, own: false };
    let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, f); return fd;
  };
  const save = (f) => { if (f.dirty) { disk.write(f.path, f.data.slice(0, f.size)); f.dirty = false; } };
  disk.flushers?.push(() => { for (const f of fds.values()) if (f && f.path) save(f); });   // a file still open, as it is now
  const readFd = (f, n) => {
    if (f.socket) return new Uint8Array(0);   // a socket with no connection: nothing comes
    if (f.pipe) { const q = f.pipe, b = q.data.slice(0, n); q.data = q.data.slice(b.length); return b; }   // a pipe: what was written, in its order
    if (f.random) { const b = new Uint8Array(n); crypto.getRandomValues(b.subarray(0, Math.min(n, 65536))); return b; }   // /dev/urandom: bytes without end
    let b = f.data.subarray(f.pos, Math.min(f.size, f.pos + n)); f.pos += b.length; if (b.length < n) f.eof = true;
    if (f.back !== undefined && b.length) { b = b.slice(); b[0] = f.back; f.back = undefined; }      // ungetc's byte
    return b;
  };
  const writeFd = (f, b) => {
    if (f.socket) return -1;
    if (f.pipe) { const q = f.pipe; if (!q.readers) return -1; const d = new Uint8Array(q.data.length + b.length); d.set(q.data); d.set(b, q.data.length); q.data = d; return b.length; }
    if (f.out && out) { out(f.out, b.slice()); return b.length; } if (f.out) { stdio(String.fromCharCode(...b)); return b.length; }       // Android leaves an application's on /dev/null
    if (f.append) f.pos = f.size;
    const end = f.pos + b.length;
    if (end > f.data.length || !f.own) { const d = new Uint8Array(Math.max(end, f.data.length * 2, 256)); d.set(f.data.subarray(0, f.size)); f.data = d; f.own = true; }
    f.data.set(b, f.pos); f.pos = end; f.size = Math.max(f.size, end); f.dirty = true; return b.length;
  };
  const close = (fd) => { const f = fds.get(fd); if (!f) return -1; if (f.pipe) f.pipe[f.write ? 'writers' : 'readers']--; else save(f); fds.delete(fd); return 0; };
  /** A pipe: its two ends, a reader's and a writer's; an empty pipe answers EAGAIN while a writer is left (it never waits here), then the end of the file. */
  const pipe = (x, p) => { const q = { data: new Uint8Array(0), readers: 1, writers: 1 }, ends = [{ pipe: q, read: true, write: false }, { pipe: q, read: false, write: true }].map((f) => { let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, f); return fd; }); x.w32(p, ends[0]); x.w32(p + 4, ends[1]); return 0; };
  for (const fd of [1, 2]) fds.set(fd, { out: fd, data: new Uint8Array(0), size: 0, pos: 0 });
  const fdOf = (F) => (st.sF && F >= st.sF && F < st.sF + 3 * FILE ? (F - st.sF) / FILE : files.get(F));
  const fileOf = (F) => fds.get(fdOf(F));
  const seek = (f, off, whence) => { const p = whence === 0 ? off : whence === 1 ? f.pos + off : whence === 2 ? f.size + off : -1; if (p < 0) return -1; f.pos = p; f.eof = false; f.back = undefined; return p; };
  // What differs on x86-64 (abi.js's ABI64): a double answered in XMM0 (a float too, as one), not on the x87 stack; a
  // pointer, a long, a time_t eight bytes (addresses are below 4 GiB, their high half 0); a long long whole in RAX.
  const L = abi.word === 8;
  const real = (v) => (L ? { xmm: v } : { st0: v }), realf = (v) => (L ? { xmmf: v } : { st0: v });
  const ptr = (x, p, v) => { x.w32(p, v); if (L) x.w32(p + 4, v < 0 ? -1 : 0); };
  const putStat = (x, p, s) => {                              // struct stat, the kernel's stat64 (x86-64's stat: 144 bytes, its fields eight)
    const [size, mode, nlink, length, blksize, blocks, times] = L ? [144, 24, 16, 48, 56, 64, [72, 88, 104]] : [96, 16, 20, 44, 52, 56, [64, 72, 80]];
    x.write(p, new Uint8Array(size));
    x.w32(p + mode, s.dir ? 0o40755 : 0o100644); x.w32(p + nlink, 1); x.w32(p + length, s.size); x.w32(p + blksize, 4096); x.w32(p + blocks, Math.ceil(s.size / 512));
    for (const o of times) x.w32(p + o, Math.floor(lx.now()));
    return 0;
  };
  const tm = (x, p, d, zone = 'UTC') => {
    const f = [d.getUTCSeconds(), d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear() - 1900, d.getUTCDay(), Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5), 0, 0, guest.string(zone)];
    // tm_gmtoff, a long, and tm_zone, a pointer, after the nine ints: at 36 and 40, or 40 and 48 on x86-64.
    f.slice(0, 9).forEach((v, i) => x.w32(p + 4 * i, v)); ptr(x, p + (L ? 40 : 36), f[9]); ptr(x, p + (L ? 48 : 40), f[10]); return p;
  };
  const { asctime, strftime, seconds } = ctime();
  // The arguments after `n` named ones, and a va_list's: i386's addresses, or x86-64's cursors (abi.js), as format.js reads them.
  const varargs = (x, n) => (abi.word === 4 ? (x.cpu.reg[4] >>> 0) + 4 + 4 * n : abi.rest(x, n)), va = (x, ap) => (abi.word === 4 ? ap : abi.list(x, ap));
  const put = (x, f, b) => { if (!f || !(f.write || f.out)) return fail(x, E.EBADF); const n = writeFd(f, b); return n < 0 ? fail(x, 32) : n; };   // 32: EPIPE, no reader left
  const print = (x, F, s) => put(x, fileOf(F), latin(s));
  const into = (x, buf, n, s) => { if (n) x.write(buf, latin(s.slice(0, n - 1) + '\0')); return s.length; };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const strtol = (x, p, end, base, signed, bits = 32) => {
    if (base < 0 || base === 1 || base > 36) { if (end) ptr(x, end, p); fail(x, E.EINVAL); return 0; }
    const s = x.str(p, 256), m = /^\s*([-+]?)(0[xX](?=[\da-fA-F]))?/.exec(s); let i = m[0].length, v = 0n;
    if (m[2] && base !== 0 && base !== 16) i -= 2;
    if (!base) base = m[2] ? 16 : s[i] === '0' ? 8 : 10;
    const from = i; for (; i < s.length; i++) { const d = parseInt(s[i], 36); if (!(d < base)) break; v = v * BigInt(base) + BigInt(d); }
    if (end) ptr(x, end, p + (i > from ? i : 0));
    if (m[1] === '-') v = -v;
    const top = 1n << BigInt(bits - 1);
    if (signed ? v >= top || v < -top : v >= 2n * top || v <= -2n * top) { x.w32(errno(), E.ERANGE); v = !signed ? 2n * top - 1n : v > 0n ? top - 1n : -top; }
    const at = (n) => Number(BigInt.asUintN(32, v >> n));
    return bits === 64 ? (L ? BigInt.asIntN(64, v) : { eax: at(0n), edx: at(32n) }) : at(0n);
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
  const strtod = (x, s, end, narrow = (v) => v) => {
    const n = cfloat(x.str(s, 512)), v = n ? narrow(n.value) : 0; if (end) ptr(x, end, s + (n ? n.text.length : 0));
    if (n && (n.range || (!Number.isFinite(v) && Number.isFinite(n.value)))) x.w32(errno(), E.ERANGE);
    return narrow === Math.fround ? realf(v) : real(v);
  };
  const bsearch = (x, key, base, n, size, fn) => {              // the comparisons one after the other, as qsort's
    let lo = 0, hi = n;
    const step = () => { if (lo >= hi) return 0; const mid = (lo + hi) >> 1; return guest.callThen(fn, [key, base + mid * size], 'i32', (v) => { if (!v) return base + mid * size; if (v < 0) hi = mid; else lo = mid + 1; return step(); }); };
    return step();
  };
  const rand48 = () => (st.seed = (st.seed * 0x5deece66dn + 0xbn) & 0xffffffffffffn);
  const span = (x, s, set, want) => { const t = x.str(s), by = x.str(set); let i = 0; while (i < t.length && by.includes(t[i]) === want) i++; return i; };
  const rint = (v) => { const r = Math.round(v); return Object.is(v, -0) || (r === 0 && v < 0) ? -0 : r - v === 0.5 && r % 2 ? r - 1 : r; };
  const round = (v) => (v < 0 || Object.is(v, -0) ? -Math.floor(-v + 0.5) : v === 0.49999999999999994 ? 0 : Math.abs(v) < 2 ** 52 ? Math.floor(v + 0.5) : v);
  const remainder = (a, b) => { const p = Math.abs(b); let r = Math.abs(a) % (p <= 8.9e307 ? 2 * p : p); if (r + r > p) { r -= p; if (r + r >= p) r -= p; } return a < 0 || Object.is(a, -0) ? -r : r; };
  const pow = (a, b) => (a === 1 || (a === -1 && Math.abs(b) === Infinity) ? 1 : a ** b);
  const pick = (f) => (a, b) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : f(a, b));
  const m2 = (f) => ['dd', (x, a, b) => real(f(a, b))], m2f = (f) => ['ff', (x, a, b) => realf(Math.fround(f(a, b)))];
  const m1 = (f) => ['d', (x, a) => real(f(a))], m1f = (f) => ['f', (x, a) => realf(Math.fround(f(a)))];
  const is = (re) => ['i', (x, c) => (c >= 0 && c < 256 && re.test(String.fromCharCode(c)) ? 1 : 0)];
  const ok = (sig) => [sig, () => 0];
  const GLOBAL = 0xfffff000, SYSTEM = /^lib(c|m|dl|log|z|android|EGL|GLESv1_CM|GLESv2|GLESv3|OpenSLES|jnigraphics|stdc\+\+|c\+\+)\.so$/; let dlFailed = null;
  const logged = (x, p, t, m) => { console.debug(`${'??VDIWEFS'[p] || '?'}/${t ? x.str(t) : ''}: ${m.replace(/\n$/, '')}`); return 1; };
  let rs = null, ri = 0;
  const seeded = (n) => { const r = new Int32Array(34); r[0] = n | 0; for (let i = 1; i < 31; i++) { const hi = Math.trunc(r[i - 1] / 127773), lo = r[i - 1] % 127773; let w = 16807 * lo - 2836 * hi; if (w <= 0) w += 2147483647; r[i] = w; } for (let i = 31; i < 34; i++) r[i] = r[i - 31]; rs = r; ri = 0; for (let i = 0; i < 310; i++) step(); };
  const step = () => { const k = ri % 34, v = (rs[(ri + 34 - 31) % 34] + rs[(ri + 34 - 3) % 34]) | 0; rs[k] = v; ri++; return v; }, random = () => { if (!rs) seeded(1); return step() >>> 1; };
  /** The character UTF-8 has at `p` (at most `n` bytes): [code, bytes]; bytes -1 when it is not UTF-8, -2 when `n` ends it too soon. */
  const utf8 = (x, p, n) => { if (n < 1) return [0, -2]; const b = x.bytes(p, Math.min(n, 4)), c = b[0]; if (c < 0x80) return [c, 1]; const k = c >= 0xf0 && c < 0xf5 ? 4 : c >= 0xe0 ? 3 : c >= 0xc2 && c < 0xe0 ? 2 : 0; if (!k || c >= 0xf5) return [0, -1]; let v = c & (0x7f >> k);
    for (let i = 1; i < k; i++) { if (i >= b.length) return [0, -2]; if ((b[i] & 0xc0) !== 0x80) return [0, -1]; v = (v << 6) | (b[i] & 0x3f); } return (k === 3 && (v < 0x800 || (v >= 0xd800 && v < 0xe000))) || (k === 4 && v < 0x10000) ? [0, -1] : [v, k]; };
  const enc8 = (c) => { c >>>= 0; if (c < 0x80) return [c]; if (c < 0x800) return [0xc0 | (c >> 6), 0x80 | (c & 63)]; if (c < 0x10000) return [0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)]; if (c < 0x200000) return [0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)]; return null; };
  const put8 = (x, p, c) => { const b = enc8(c); if (!b) { fail(x, 84); return -1; } b.forEach((v, i) => x.w8(p + i, v)); return b.length; };
  // Threads' locks (by address: { owner, count }) and conditions (address -> signals so far); a waiter's place in its wait, by thread.
  const locks = new Map(), conds = new Map(), waiting = new Map(), le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
  const take = (m) => { const o = locks.get(m); if (!o) { locks.set(m, { owner: lx.pid, count: 1 }); return true; } if (o.owner === lx.pid) { o.count++; return true; } return false; };
  const give = (m) => { const o = locks.get(m); if (!o || o.owner !== lx.pid) return 1; if (!--o.count) locks.delete(m); return 0; };
  const stacks = new Map();   // a thread's stack: [lowest address, size]
  const cleanups = new Map();   // a thread's last pthread_cleanup_push record
  const polling = new Map();   // a thread in poll: when its timeout ends (lx.mono)
  const condWait = (x, c, m, until) => {
    const k = lx.pid; let w = waiting.get(k);
    if (!w || w.c !== c) { const o = locks.get(m); w = { c, seq: conds.get(c) || 0, count: o && o.owner === k ? o.count : 1, phase: 0, until }; waiting.set(k, w); locks.delete(m); }
    until = w.until;   // as it was when the wait began (a time from now counts from then)
    if (w.phase === 0) { if ((conds.get(c) || 0) === w.seq && lx.now() < until) return x.waitUntil(lx.mono() + Math.min(0.001, Math.max(0, until - lx.now()))); w.phase = 1; w.late = (conds.get(c) || 0) === w.seq; }
    const o = locks.get(m); if (o && o.owner !== k) return x.waitUntil(lx.mono() + 0.0005);
    locks.set(m, { owner: k, count: w.count }); waiting.delete(k); return w.late ? 110 : 0;
  };
  const math = {};
  for (const n of ['acos', 'asin', 'atan', 'cos', 'cosh', 'exp', 'log', 'log10', 'sin', 'sinh', 'sqrt', 'tan', 'tanh', 'ceil', 'floor', 'trunc', 'log2', 'cbrt', 'expm1', 'log1p', 'acosh', 'asinh', 'atanh']) { math[n] = m1(Math[n]); math[n + 'f'] = m1f(Math[n]); }
  for (const [n, f] of Object.entries({ fabs: Math.abs, rint, nearbyint: rint, round, exp2: (v) => 2 ** v })) { math[n] = m1(f); math[n + 'f'] = m1f(f); }
  for (const [n, f] of Object.entries({ atan2: Math.atan2, pow, fmod: (a, b) => a % b, hypot: Math.hypot, fmin: pick(Math.min), fmax: pick(Math.max), remainder, copysign: (a, b) => (b < 0 || Object.is(b, -0) ? -Math.abs(a) : Math.abs(a)) })) { math[n] = m2(f); math[n + 'f'] = m2f(f); }
  for (const [n, f] of [['lrint', rint], ['lround', round]]) { math[n] = ['d', (x, v) => f(v) | 0]; math[n + 'f'] = ['f', (x, v) => f(v) | 0]; }
  // The classifications <math.h>'s macros call: bionic's FP_INFINITE 1, FP_NAN 2, FP_NORMAL 4, FP_SUBNORMAL 8, FP_ZERO 16.
  const kind = (v, least) => (Number.isNaN(v) ? 2 : !Number.isFinite(v) ? 1 : v === 0 ? 16 : Math.abs(v) < least ? 8 : 4);
  for (const [t, suffix, least] of [['d', '', 2.2250738585072014e-308], ['f', 'f', 1.1754943508222875e-38]]) {
    Object.assign(math, { [`__signbit${suffix}`]: [t, (x, v) => (v < 0 || Object.is(v, -0) ? 1 : 0)], [`__isnan${suffix}`]: [t, (x, v) => (Number.isNaN(v) ? 1 : 0)], [`__isinf${suffix}`]: [t, (x, v) => (v === Infinity || v === -Infinity ? 1 : 0)],
      [`__isfinite${suffix}`]: [t, (x, v) => (Number.isFinite(v) ? 1 : 0)], [`__isnormal${suffix}`]: [t, (x, v) => (kind(v, least) === 4 ? 1 : 0)], [suffix ? '__fpclassifyf' : '__fpclassifyd']: [t, (x, v) => kind(v, least)] });
  }
  // The older names libm still exports (isnan, isinf, finite and their float forms), as their double-underscore twins.
  for (const [n, t] of [['isnan', '__isnan'], ['isinf', '__isinf'], ['finite', '__isfinite']]) { math[n] = math[t]; math[n + 'f'] = math[t + 'f']; }
  // A function of a path: `f` gets it with what is there, null for nothing.
  const at = (f) => (x, p, ...a) => { const q = path(x, p); return q === null ? -1 : f(x, q, known(q), ...a); }, there = (f) => at((x, q, s, ...a) => (s ? f(x, q, s, ...a) : fail(x, E.ENOENT)));
  const stat = ['pp', there((x, q, s, b) => putStat(x, b, s))], lower = (s) => s.replace(/[A-Z]+/g, (t) => t.toLowerCase());
  const rmdir = there((x, q, s) => { if (!s.dir) return fail(x, E.ENOTDIR); if (disk.list(q).length) return fail(x, E.ENOTEMPTY); disk.remove(q); return 0; });
  // A file or directory of a name made from a template, its last six X's (before `tail` characters) replaced in place by letters no file there has.
  let made = 0;
  const unique = (x, p, tail, make) => {
    const t = x.str(p), at = t.length - tail - 6; if (at < 0 || t.slice(at, at + 6) !== 'XXXXXX') return fail(x, E.EINVAL);
    const L = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    for (let k = 0; k < 1000; k++) { let n = ++made * 7919 + k; for (let i = 0; i < 6; i++) { x.w8(p + at + i, L.charCodeAt(n % 62)); n = Math.floor(n / 62) + i * 13; } const q = path(x, p); if (q === null) return -1; if (!disk.stat(q)) return make(q); }
    return fail(x, E.EEXIST);
  };
  let ntoa = 0;
  const sock = (fd) => fds.get(fd)?.socket;   // a socket's state, or nothing for any other descriptor (ENOTSOCK 88)
  const said = new Map(), text = (x, t) => { if (!said.has(t)) { const p = malloc(t.length + 1); putStr(x, p, t); said.set(t, p); } return said.get(t); };   // inet_ntoa's buffer, its own
  const pathLimit = (x, k) => { const v = [64, 127, 255, 255, 255, 4096, 4096, 1, 4096, null, null, 4096, 4096, -1, 1, 1, 0, -1, -1, -1][k]; return v == null ? fail(x, E.EINVAL) : v; };
  // ---- addresses as text (arpa/inet.h): IPv4's dotted quads, IPv6's groups ----
  const quad = (t) => { const p = t.split('.'); if (p.length !== 4 || p.some((v) => !/^\d+$/.test(v) || +v > 255)) return null; return p.map(Number); };
  const six = (t) => {
    const dot = t.lastIndexOf(':');   // a dotted quad at the end: its two groups
    if (t.includes('.')) { const q = quad(t.slice(dot + 1)); if (!q || dot < 0) return null; t = `${t.slice(0, dot + 1)}${((q[0] << 8) | q[1]).toString(16)}:${((q[2] << 8) | q[3]).toString(16)}`; }
    const halves = t.split('::'); if (halves.length > 2) return null;
    const groups = (h) => (h === '' ? [] : h.split(':')), a = groups(halves[0]), b = halves.length === 2 ? groups(halves[1]) : [];
    if ([...a, ...b].some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
    const n = a.length + b.length; if (halves.length === 1 ? n !== 8 : n > 7) return null;
    return [...a.map((g) => parseInt(g, 16)), ...Array(8 - n).fill(0), ...b.map((g) => parseInt(g, 16))];
  };
  const sixText = (w) => {
    let best = -1, len = 0; for (let i = 0; i < 8;) { if (w[i]) { i++; continue; } let j = i; while (j < 8 && !w[j]) j++; if (j - i > len && j - i >= 2) { best = i; len = j - i; } i = j; }
    const v4 = best === 0 && (len === 6 || (len === 7 && w[7] !== 1) || (len === 5 && w[5] === 0xffff));
    let out = ''; for (let i = 0; i < 8; i++) {
      if (i === best) { out += i === 0 ? '::' : ':'; i += len - 1; continue; }
      if (v4 && i === 6) { out += `${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`; break; }
      out += w[i].toString(16) + (i < 7 ? ':' : '');
    }
    return out;
  };
  // inet_aton's forms: a, a.b, a.b.c, a.b.c.d, each decimal, octal (0…) or hex (0x…), the last part filling what is left; nothing after.
  const aton = (t) => {
    const p = t.split('.'); if (!t || p.length > 4) return null;
    const v = p.map((s) => (/^0[xX][0-9a-fA-F]*$/.test(s) ? parseInt(s.slice(2) || '0', 16) : /^0[0-7]*$/.test(s) ? parseInt(s, 8) : /^[1-9]\d*$/.test(s) ? Number(s) : NaN));
    if (v.some((k) => Number.isNaN(k))) return null; const last = v.pop(); if (v.some((k) => k > 255) || last >= 2 ** (8 * (4 - v.length))) return null;
    return (v.reduce((a, k) => a * 256 + k, 0) * 2 ** (8 * (4 - v.length)) + last) >>> 0;
  };
  const putStr = (x, p, t) => x.write(p, Uint8Array.from(t + '\0', (c) => c.charCodeAt(0)));
  const unlink = there((x, q, s) => { if (s.dir) return fail(x, E.EISDIR); disk.remove(q); return 0; });
  const fns = {
    ...math,
    ldexp: ['di', (x, a, n) => real(scale(a, n))], abs: ['i', (x, v) => Math.abs(v) | 0], labs: ['i', (x, v) => Math.abs(v) | 0],
    frexp: ['dp', (x, v, p) => { let e = 0, a = Math.abs(v); if (a && Number.isFinite(a)) { e = Math.floor(Math.log2(a)) + 1; let m = v / 2 ** e; while (Math.abs(m) >= 1) { m /= 2; e++; } while (Math.abs(m) < 0.5) { m *= 2; e--; } v = m; } x.w32(p, e); return real(v); }],
    sincos: ['dpp', (x, v, s, c) => { guest.setf64(s, Math.sin(v)); guest.setf64(c, Math.cos(v)); }], sincosf: ['fpp', (x, v, s, c) => { guest.setf32(s, Math.sin(v)); guest.setf32(c, Math.cos(v)); }],
    modf: ['dp', (x, v, p) => { const i = Math.trunc(v); guest.setf64(p, i); return real(Number.isNaN(v) ? v : Number.isFinite(v) ? v - i || (v < 0 || Object.is(v, -0) ? -0 : 0) : v < 0 ? -0 : 0); }],
    modff: ['fp', (x, v, p) => { const i = Math.trunc(v); guest.setf32(p, i); return realf(Number.isNaN(v) ? v : Number.isFinite(v) ? Math.fround(v - i) || (v < 0 || Object.is(v, -0) ? -0 : 0) : v < 0 ? -0 : 0); }],
    // ---- memory ----
    malloc: ['u', (x, n) => malloc(n)], memalign: ['uu', (x, a, n) => memalign(a, n)], aligned_alloc: ['uu', (x, a, n) => memalign(a, n)], valloc: ['u', (x, n) => memalign(4096, n)], posix_memalign: ['puu', (x, pp, a, n) => { ptr(x, pp, memalign(a, n)); return 0; }], calloc: ['uu', (x, n, s) => malloc(n * s)], realloc: ['pu', realloc], free: ['p', (x, p) => { free(p); return 0; }],
    // C++'s new and delete, and what a call of a method no class made reaches.
    _Znwj: ['u', (x, n) => malloc(n || 1)], _Znaj: ['u', (x, n) => malloc(n || 1)], _ZdlPv: ['p', (x, p) => { free(p); return 0; }], _ZdaPv: ['p', (x, p) => { free(p); return 0; }], __cxa_pure_virtual: ['', () => { throw new Error('mirage-android: a pure virtual function was called'); }],
    // A function's static, made once (Android's libstdc++): 1 when the caller is to make it, its guard's first byte set once made.
    __cxa_guard_acquire: ['p', (x, g) => (x.bytes(g, 1)[0] ? 0 : 1)], __cxa_guard_release: ['p', (x, g) => { x.w8(g, 1); return 0; }], __cxa_guard_abort: ['p', () => 0],
    _ZnwjRKSt9nothrow_t: ['u', (x, n) => malloc(n || 1)], _ZnajRKSt9nothrow_t: ['u', (x, n) => malloc(n || 1)], _ZdlPvRKSt9nothrow_t: ['p', (x, p) => { free(p); return 0; }], _ZdaPvRKSt9nothrow_t: ['p', (x, p) => { free(p); return 0; }],
    memcpy: ['ppu', (x, d, s, n) => { x.write(d, x.bytes(s, n)); return d; }], memmove: ['ppu', (x, d, s, n) => { x.write(d, x.bytes(s, n)); return d; }],
    memset: ['piu', (x, d, c, n) => { guest.fill(d, n, c & 255); return d; }],
    memcmp: ['ppu', (x, a, b, n) => { const p = x.bytes(a, n), q = x.bytes(b, n); for (let i = 0; i < n; i++) if (p[i] !== q[i]) return p[i] - q[i]; return 0; }],
    memchr: ['piu', (x, p, c, n) => { const i = x.bytes(p, n).indexOf(c & 255); return i < 0 ? 0 : p + i; }],
    // ---- strings ----
    strlen: ['p', (x, s) => x.str(s).length], strcpy: ['pp', (x, d, s) => { x.write(d, latin(x.str(s) + '\0')); return d; }],
    strncpy: ['ppu', (x, d, s, n) => { const b = new Uint8Array(n); b.set(latin(x.str(s, n))); x.write(d, b); return d; }],
    strcat: ['pp', (x, d, s) => { x.write(d + x.str(d).length, latin(x.str(s) + '\0')); return d; }],
    strcmp: ['pp', (x, a, b) => cmp(x.str(a), x.str(b))], strncmp: ['ppu', (x, a, b, n) => cmp(x.str(a, n), x.str(b, n))],
    strcasecmp: ['pp', (x, a, b) => cmp(lower(x.str(a)), lower(x.str(b)))], strncasecmp: ['ppu', (x, a, b, n) => cmp(lower(x.str(a, n)), lower(x.str(b, n)))],
    strspn: ['pp', (x, s, t) => span(x, s, t, true)], strcspn: ['pp', (x, s, t) => span(x, s, t, false)], strnlen: ['pu', (x, s, n) => x.str(s, n).length],
    strncat: ['ppu', (x, d, s, n) => { x.write(d + x.str(d).length, latin(x.str(s, n) + '\0')); return d; }],
    strlcpy: ['ppu', (x, d, s, n) => into(x, d, n, x.str(s))], strlcat: ['ppu', (x, d, s, n) => { const at = x.str(d, n).length; return at + into(x, d + at, n - at, x.str(s)); }],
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
    strdup: ['p', (x, s) => strdup(x, x.str(s))], strndup: ['pu', (x, s, n) => strdup(x, x.str(s, n))], strerror: ['i', (x, e) => guest.string(ERRORS[e] || `Unknown error ${e}`)], strerror_r: ['ipu', (x, e, b, n) => { const t = ERRORS[e] || `Unknown error ${e}`, cut = t.length >= n; if (n) x.write(b, Uint8Array.from(`${t.slice(0, n - 1)}\0`, (c) => c.charCodeAt(0) & 255)); return cut ? fail(x, 34) : 0; }],   // too short: what fits, ERANGE
    atoi: ['p', (x, s) => strtol(x, s, 0, 10, true) | 0], atol: ['p', (x, s) => strtol(x, s, 0, 10, true) | 0], atof: ['p', (x, s) => strtod(x, s, 0)],
    strtol: ['ppi', (x, s, e, b) => strtol(x, s, e, b, true, 8 * abi.word)], strtoul: ['ppi', (x, s, e, b) => strtol(x, s, e, b, false, 8 * abi.word)],
    strtoll: ['ppi', (x, s, e, b) => strtol(x, s, e, b, true, 64)], strtoull: ['ppi', (x, s, e, b) => strtol(x, s, e, b, false, 64)], strtof: ['pp', (x, s, e) => strtod(x, s, e, Math.fround)],
    strtod: ['pp', (x, s, e) => strtod(x, s, e)],
    isalpha: is(/[A-Za-z]/), islower: is(/[a-z]/), isupper: is(/[A-Z]/), isspace: is(/[ \t-\r]/), isxdigit: is(/[\da-fA-F]/), isdigit: is(/\d/), isalnum: is(/[A-Za-z\d]/), ispunct: is(/[!-/:-@[-`{-~]/), isprint: is(/[ -~]/), isgraph: is(/[!-~]/), iscntrl: is(/[\0-\x1f\x7f]/),
    tolower: ['i', (x, c) => (c >= 65 && c <= 90 ? c + 32 : c)], toupper: ['i', (x, c) => (c >= 97 && c <= 122 ? c - 32 : c)],
    // Wide characters' classes, by wctype's names in bionic's order (1 alnum ... 12 xdigit, 0 none), and their cases.
    wctype: ['p', (x, n) => WCLASSES.indexOf(x.str(n)) + 1], iswctype: ['uu', (x, c, t) => (t >= 1 && t <= WCLASSES.length ? +wclass(WCLASSES[t - 1], c) : 0)],
    ...Object.fromEntries(WCLASSES.map((k) => [`isw${k}`, ['u', (x, c) => +wclass(k, c)]])),
    towlower: ['u', (x, c) => wcase(c, 'toLowerCase')], towupper: ['u', (x, c) => wcase(c, 'toUpperCase')],
    qsort: ['puup', qsort], bsearch: ['ppuup', bsearch], srand48: ['i', (x, s) => { st.seed = (BigInt(s >>> 0) << 16n) | 0x330en; return 0; }],
    // random() as bionic's (BSD's TYPE_3; glibc's but for a seed 0, kept, and a step's 0, made 2^31-1): rand() is the same, seeded 1 at first.
    srandom: ['i', (x, n) => { seeded(n); return 0; }], srand: ['i', (x, n) => { seeded(n); return 0; }], random: ['', () => random()], rand: ['', () => random()],
    // arc4random: the host's random bytes, a bound met without the bias of a modulo (as OpenBSD's: drawn again below 2^32 mod n).
    arc4random: ['', () => crypto.getRandomValues(new Uint32Array(1))[0] >>> 0],
    arc4random_uniform: ['u', (x, n) => { if (n < 2) return 0; const min = (0x100000000 % n) >>> 0; for (;;) { const r = crypto.getRandomValues(new Uint32Array(1))[0] >>> 0; if (r >= min) return r % n; } }],
    arc4random_buf: ['pu', (x, p, n) => { for (let i = 0; i < n; i += 65536) { const b = crypto.getRandomValues(new Uint8Array(Math.min(65536, n - i))); b.forEach((v, j) => x.w8(p + i + j, v)); } }],
    lrand48: ['', () => Number(rand48() >> 17n)], mrand48: ['', () => Number(rand48() >> 16n) | 0], drand48: ['', () => real(Number(rand48()) / 2 ** 48)],
    // ---- text out and in ----
    // liblog: a line to the log as android.util.Log's (priority 2 verbose to 7 assert, 8 silent).
    __android_log_write: ['ipp', (x, p, t, m) => logged(x, p, t, m ? x.str(m) : '')], __android_log_print: ['ipp', (x, p, t, f) => logged(x, p, t, cformat(x, x.str(f), varargs(x, 3)))],
    __android_log_vprint: ['ippp', (x, p, t, f, ap) => logged(x, p, t, cformat(x, x.str(f), va(x, ap)))], __android_log_buf_write: ['iipp', (x, b, p, t, m) => logged(x, p, t, m ? x.str(m) : '')],
    __android_log_assert: ['ppp', (x, c, t, f) => { logged(x, 7, t, f ? cformat(x, x.str(f), varargs(x, 3)) : `assertion failed: ${c ? x.str(c) : ''}`); return over(134); }], __android_log_is_loggable: ['ipi', () => 1],
    printf: ['p', (x, f) => print(x, st.sF + FILE, cformat(x, x.str(f), varargs(x, 1)))], fprintf: ['pp', (x, F, f) => print(x, F, cformat(x, x.str(f), varargs(x, 2)))],
    vprintf: ['pp', (x, f, ap) => print(x, st.sF + FILE, cformat(x, x.str(f), va(x, ap)))], vfprintf: ['ppp', (x, F, f, ap) => print(x, F, cformat(x, x.str(f), va(x, ap)))],
    sprintf: ['pp', (x, b, f) => into(x, b, Infinity, cformat(x, x.str(f), varargs(x, 2)))], snprintf: ['pup', (x, b, n, f) => into(x, b, n, cformat(x, x.str(f), varargs(x, 3)))],
    vsnprintf: ['pupp', (x, b, n, f, ap) => into(x, b, n, cformat(x, x.str(f), va(x, ap)))], vsprintf: ['ppp', (x, b, f, ap) => into(x, b, Infinity, cformat(x, x.str(f), va(x, ap)))],
    asprintf: ['pp', (x, pp, f) => { const s = cformat(x, x.str(f), varargs(x, 2)); ptr(x, pp, strdup(x, s)); return s.length; }],
    vasprintf: ['ppp', (x, pp, f, ap) => { const s = cformat(x, x.str(f), va(x, ap)); ptr(x, pp, strdup(x, s)); return s.length; }],
    sscanf: ['pp', (x, s, f) => cscan(x, x.str(s), x.str(f), varargs(x, 2))], vsscanf: ['ppp', (x, s, f, ap) => cscan(x, x.str(s), x.str(f), va(x, ap))],
    puts: ['p', (x, s) => (print(x, st.sF + FILE, x.str(s) + '\n') < 0 ? -1 : 10)], putchar: ['i', (x, c) => (print(x, st.sF + FILE, String.fromCharCode(c & 255)), c & 255)],
    fputc: ['ip', (x, c, F) => (print(x, F, String.fromCharCode(c & 255)), c & 255)], putc: ['ip', (x, c, F) => (print(x, F, String.fromCharCode(c & 255)), c & 255)],
    fputs: ['pp', (x, s, F) => (print(x, F, x.str(s)) < 0 ? -1 : 0)], perror: ['p', (x, s) => { stdio(`${x.str(s)}: ${ERRORS[x.r32(errno())] || 'Unknown error'}\n`); return 0; }],
    fscanf: ['pp', (x, F, f) => {                             // the rest of the file read as a text, then as far as %n says
      const h = fileOf(F); if (!h) return -1;
      const s = String.fromCharCode(...h.data.subarray(h.pos, Math.min(h.size, h.pos + 65536))), end = {}, n = cscan(x, s, x.str(f), varargs(x, 2), end);
      h.pos += end.at; if (h.pos >= h.size) h.eof = true; return n;
    }],
    // ---- files ----
    fopen: ['pp', (x, p, m) => {
      const mode = x.str(m), w = mode[0], plus = mode.includes('+'); if (!/^[rwa]/.test(mode)) { fail(x, E.EINVAL); return 0; }
      const fd = open(x, path(x, p), { read: w === 'r' || plus, write: w !== 'r' || plus, create: w !== 'r', trunc: w === 'w', append: w === 'a' });
      if (fd < 0) return 0;
      const F = guest.malloc(FILE); files.set(F, fd); return F;
    }],
    fdopen: ['ip', (x, fd) => { if (!fds.has(fd)) { fail(x, E.EBADF); return 0; } const F = guest.malloc(FILE); files.set(F, fd); return F; }],
    fclose: ['p', (x, F) => { const fd = files.get(F); if (fd === undefined) return -1; files.delete(F); guest.free(F); return close(fd); }],
    fread: ['puup', (x, b, s, n, F) => { const f = fileOf(F); if (!f || !s) return 0; const got = readFd(f, s * n); x.write(b, got); return Math.floor(got.length / s); }],
    fwrite: ['puup', (x, b, s, n, F) => (s && n && put(x, fileOf(F), x.bytes(b, s * n)) >= 0 ? n : 0)],
    fgets: ['pip', (x, b, n, F) => { const f = fileOf(F); if (!f || f.pos >= f.size) { if (f) f.eof = true; return 0; } let e = f.data.subarray(0, f.size).indexOf(10, f.pos); if (e < 0 && f.size - f.pos < n - 1) f.eof = true; e = Math.min(e < 0 ? f.size : e + 1, f.pos + n - 1); x.write(b, f.data.subarray(f.pos, e)); x.w8(b + e - f.pos, 0); f.pos = e; return b; }],
    fgetc: ['p', (x, F) => { const f = fileOf(F), b = f && readFd(f, 1); return b && b.length ? b[0] : -1; }], getc: ['p', (x, F) => { const f = fileOf(F), b = f && readFd(f, 1); return b && b.length ? b[0] : -1; }],
    fseek: ['pii', (x, F, o, w) => { const f = fileOf(F); return f && seek(f, o, w) >= 0 ? 0 : fail(x, E.EINVAL); }], ftell: ['p', (x, F) => { const f = fileOf(F); return f ? f.pos : -1; }], rewind: ['p', (x, F) => { const f = fileOf(F); if (f) seek(f, 0, 0); return 0; }],
    // A 32-bit Android's off_t is 32 bits: fseeko and ftello are fseek and ftell there.
    fseeko: ['pii', (x, F, o, w) => { const f = fileOf(F); return f && seek(f, o, w) >= 0 ? 0 : fail(x, E.EINVAL); }], ftello: ['p', (x, F) => { const f = fileOf(F); return f ? f.pos : -1; }],
    feof: ['p', (x, F) => (fileOf(F)?.eof ? 1 : 0)], ferror: ok('p'), clearerr: ['p', (x, F) => { const f = fileOf(F); if (f) f.eof = false; return 0; }],
    ungetc: ['ip', (x, c, F) => { const f = fileOf(F); if (!f || c === -1 || !f.pos) return -1; f.pos--; f.back = c & 255; f.eof = false; return c & 255; }], fflush: ['p', (x, F) => { const f = fileOf(F); if (f && !f.out) save(f); return 0; }], fileno: ['p', (x, F) => fdOf(F) ?? -1],
    mkstemp: ['p', (x, p) => unique(x, p, 0, (q) => open(x, q, { read: true, write: true, create: true, excl: true }))], mkstemps: ['pi', (x, p, n) => unique(x, p, n, (q) => open(x, q, { read: true, write: true, create: true, excl: true }))],
    mkdtemp: ['p', (x, p) => (unique(x, p, 0, (q) => { disk.mkdir(q); return 0; }) === 0 ? p : 0)],
    open: ['pii', (x, p, fl) => open(x, path(x, p), { read: (fl & 3) !== 1, write: (fl & 3) !== 0, create: !!(fl & 0x40), excl: !!(fl & 0x80), trunc: !!(fl & 0x200), append: !!(fl & 0x400) })],
    close: ['i', (x, fd) => (close(fd) ? fail(x, E.EBADF) : 0)],
    // A file's bytes are on the disk as written: syncing has nothing left to do, for a descriptor that is open.
    fsync: ['i', (x, fd) => (fd >= 0 && fd <= 2) || fds.has(fd) ? 0 : fail(x, E.EBADF)], fdatasync: ['i', (x, fd) => (fd >= 0 && fd <= 2) || fds.has(fd) ? 0 : fail(x, E.EBADF)], sync: ['', () => {}],
    // The phone's name, as Android's own: localhost (ENAMETOOLONG for a buffer it does not fit, as bionic's).
    gethostname: ['pu', (x, p, n) => { if (n < 10) return fail(x, 36); x.write(p, Uint8Array.from('localhost\0', (c) => c.charCodeAt(0))); return 0; }],
    // poll: each descriptor's state now (POLLIN 1, POLLOUT 4, POLLHUP 0x10, POLLNVAL 0x20); with none ready, the thread sleeps for its timeout
    // (at most a frame's 16 ms, a negative one too) and answers 0, the caller asking again.
    // A file's limits as bionic answers them (fpathconf the same for a descriptor): _PC_FILESIZEBITS 0, LINK_MAX 1, MAX_CANON 2, MAX_INPUT 3,
    // NAME_MAX 4, PATH_MAX 5, PIPE_BUF 6, then the transfer sizes and the yes-or-no ones; EINVAL for 9, 10 and past them.
    pathconf: ['pi', (x, p, k) => pathLimit(x, k)], fpathconf: ['ii', (x, fd, k) => pathLimit(x, k)],
    inet_pton: ['ipp', (x, af, t, d) => {
      if (af === 2) { const q = quad(x.str(t)); if (!q) return 0; x.write(d, Uint8Array.from(q)); return 1; }
      if (af === 10) { const w = six(x.str(t)); if (!w) return 0; x.write(d, Uint8Array.from(w.flatMap((g) => [g >> 8, g & 255]))); return 1; }
      return fail(x, 97);   // EAFNOSUPPORT
    }],
    inet_ntop: ['ippu', (x, af, s, d, n) => {
      const b = af === 2 ? x.bytes(s, 4) : af === 10 ? x.bytes(s, 16) : null; if (!b) { fail(x, 97); return 0; }
      const t = af === 2 ? [...b].join('.') : sixText(Array.from({ length: 8 }, (_, i) => (b[2 * i] << 8) | b[2 * i + 1]));
      if (t.length + 1 > n) { fail(x, 28); return 0; }   // ENOSPC
      putStr(x, d, t); return d;
    }],
    inet_aton: ['pp', (x, t, d) => { const v = aton(x.str(t)); if (v === null) return 0; if (d) x.write(d, Uint8Array.of(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255)); return 1; }],
    inet_addr: ['p', (x, t) => { const v = aton(x.str(t)); return v === null ? -1 : (((v & 255) << 24) | (((v >> 8) & 255) << 16) | (((v >> 16) & 255) << 8) | (v >>> 24)) | 0; }],
    inet_ntoa: ['u', (x, v) => { const t = [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24].join('.'), p = (ntoa ||= malloc(16)); putStr(x, p, t); return p; }],
    // Sockets of a phone with no network: made, set and bound as asked, a connection refused as unreachable (ENETUNREACH 101),
    // a send without one ENOTCONN (107), nothing to receive (EAGAIN); a name looked up is not found (EAI_NODATA 7, as offline).
    socket: ['iii', (x, dom, type, proto) => { if (![1, 2, 10].includes(dom)) return fail(x, 97); let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, { socket: { dom, type: type & 15, opts: new Map() }, read: true, write: true }); return fd; }],
    connect: ['ipu', (x, fd) => (sock(fd) ? fail(x, 101) : fail(x, 88))], bind: ['ipu', (x, fd) => (sock(fd) ? 0 : fail(x, 88))], listen: ['ii', (x, fd) => (sock(fd) ? 0 : fail(x, 88))],
    accept: ['ipp', (x, fd) => (sock(fd) ? fail(x, E.EAGAIN) : fail(x, 88))], shutdown: ['ii', (x, fd) => (sock(fd) ? fail(x, 107) : fail(x, 88))],
    setsockopt: ['iiipu', (x, fd, lv, k, v, n) => { const s = sock(fd); if (!s) return fail(x, 88); s.opts.set(`${lv}:${k}`, n >= 4 ? x.r32(v) : 0); return 0; }],
    getsockopt: ['iiipp', (x, fd, lv, k, v, n) => { const s = sock(fd); if (!s) return fail(x, 88); x.w32(v, lv === 1 && k === 3 ? (s.type === 2 ? 2 : 1) : lv === 1 && k === 4 ? 0 : s.opts.get(`${lv}:${k}`) ?? 0); x.w32(n, 4); return 0; }],
    send: ['ipui', (x, fd) => (sock(fd) ? fail(x, 107) : fail(x, 88))], sendto: ['ipuipu', (x, fd) => (sock(fd) ? fail(x, 101) : fail(x, 88))],
    recv: ['ipui', (x, fd) => (sock(fd) ? fail(x, E.EAGAIN) : fail(x, 88))], recvfrom: ['ipuipp', (x, fd) => (sock(fd) ? fail(x, E.EAGAIN) : fail(x, 88))],
    getsockname: ['ipp', (x, fd, a, n) => { if (!sock(fd)) return fail(x, 88); x.write(a, new Uint8Array(16)); x.w16(a, 2); x.w32(n, 16); return 0; }], getpeername: ['ipp', (x, fd) => (sock(fd) ? fail(x, 107) : fail(x, 88))],
    getaddrinfo: ['pppp', (x, host, svc, hints, res) => { if (res) x.w32(res, 0); return 7; }], freeaddrinfo: ['p', () => {}], gai_strerror: ['i', (x, e) => text(x, 'No address associated with hostname')],
    gethostbyname: ['p', (x) => { x.w32(hErrno(), 1); return 0; }],   // HOST_NOT_FOUND: no network here
    poll: ['pui', (x, p, n, ms) => {
      let ready = 0;
      for (let i = 0; i < n; i++) {
        const at = p + i * 8, fd = x.r32(at) | 0, want = x.r16(at + 4), f = fds.get(fd); let got = 0;
        if (fd < 0) got = 0; else if (!f && fd > 2) got = 0x20;
        else if (f && f.pipe) got = f.read ? (f.pipe.data.length ? 1 : 0) | (f.pipe.writers ? 0 : 0x10) : f.pipe.readers ? 4 : 0x10 | 8;
        else got = (fd === 0 ? 0 : 4) | (f && f.read ? 1 : 0);
        got &= want | 0x38; x.w16(at + 6, got); if (got) ready++;
      }
      // Nothing ready: the thread waits, its descriptors looked at again every 16 ms, until its timeout
      // (none when negative). The call is made again after each wait, its deadline kept by thread.
      if (!ready && ms) { const k = lx.pid, now = lx.mono(); let u = polling.get(k); if (u === undefined) polling.set(k, u = ms < 0 ? Infinity : now + ms / 1000); if (now < u) return x.waitUntil(Math.min(u, now + 0.016)); }
      if (polling.size) polling.delete(lx.pid);
      return ready;
    }],
    // Memory a library maps (Mono's assemblies and the code its JIT writes): pages from the heap, zeroed, a file's bytes
    // copied in at its offset; the protections taken as asked (memory here is all readable, writable, runnable).
    // MAP_FIXED over a mapping of ours is the same pages again.
    mmap: ['ppiiii', (x, addr, n, prot, flags, fd, off) => {
      const len = (n + 0xfff) & ~0xfff; if (!n) { fail(x, E.EINVAL); return -1; }
      if (flags & 0x10) { const m = [...st.maps].find(([b, l]) => addr >= b && addr + len <= b + l); if (!m) { fail(x, E.ENOMEM); return -1; } x.write(addr, new Uint8Array(len)); return fill(x, addr, len, flags, fd, off); }
      const p = memalign(0x1000, len); if (!p) { fail(x, E.ENOMEM); return -1; } st.maps.set(p, len); x.write(p, new Uint8Array(len)); return fill(x, p, len, flags, fd, off);
    }],
    munmap: ['pu', (x, p, n) => { if (st.maps.delete(p)) free(p); return 0; }],
    mremap: ['puui', (x, p, was, n, flags) => {
      const len = (n + 0xfff) & ~0xfff, had = st.maps.get(p); if (had === undefined) { fail(x, E.EINVAL); return -1; } if (len <= had) return p; if (!(flags & 1)) { fail(x, E.ENOMEM); return -1; }
      const q = memalign(0x1000, len); x.write(q, new Uint8Array(len)); x.write(q, x.bytes(p, had)); st.maps.delete(p); free(p); st.maps.set(q, len); return q;
    }],
    // pthread_cleanup_push and _pop (bionic's macros): the record { prev, routine, arg } is the caller's, kept by thread;
    // popped with `execute`, its routine is called.
    __pthread_cleanup_push: ['ppp', (x, c, fn, arg) => { const k = lx.pid; x.w32(c, cleanups.get(k) || 0); x.w32(c + 4, fn); x.w32(c + 8, arg); cleanups.set(k, c); return 0; }],
    __pthread_cleanup_pop: ['pi', (x, c, run) => { cleanups.set(lx.pid, x.r32(c)); return run ? guest.callThen(x.r32(c + 4), [x.r32(c + 8)], 'void', () => 0) : 0; }],
    mprotect: ['pui', () => 0], madvise: ['pui', () => 0], msync: ['pui', () => 0], mlock: ['pu', () => 0], munlock: ['pu', () => 0],
    pipe: ['p', (x, p) => pipe(x, p)], pipe2: ['pi', (x, p) => pipe(x, p)],
    read: ['ipu', (x, fd, b, n) => { const f = fds.get(fd); if (!f || !f.read) return fail(x, E.EBADF); const got = readFd(f, n); if (f.pipe && !got.length && n && f.pipe.writers) return fail(x, E.EAGAIN); x.write(b, got); return got.length; }],
    write: ['ipu', (x, fd, b, n) => { const f = fds.get(fd); return put(x, f, x.bytes(b, n)); }],
    lseek: ['iii', (x, fd, o, w) => { const f = fds.get(fd); if (!f) return fail(x, E.EBADF); const p = seek(f, o, w); return p < 0 ? fail(x, E.EINVAL) : p; }],
    stat, lstat: stat,
    fstat: ['ip', (x, fd, b) => { const f = fds.get(fd); return f ? putStat(x, b, { size: f.size }) : fail(x, E.EBADF); }],
    access: ['pi', there(() => 0)],
    mkdir: ['pu', at((x, q, s) => { if (s) return fail(x, E.EEXIST); disk.mkdir(q); return 0; })], rmdir: ['p', rmdir],
    unlink: ['p', unlink], remove: ['p', (x, p) => { const q = path(x, p); return q !== null && disk.stat(q)?.dir ? rmdir(x, p) : unlink(x, p); }],
    rename: ['pp', (x, a, b) => { const p = path(x, a), q = p && path(x, b); if (!p || !q) return -1; const d = disk.read(p); if (!d) return fail(x, E.ENOENT); disk.write(q, d); if (p !== q) disk.remove(p); return 0; }],
    chdir: ['p', there((x, q, s) => { if (!s.dir) return fail(x, E.ENOTDIR); st.cwd = q; return 0; })],
    getcwd: ['pu', (x, b, n) => { if (b && n <= st.cwd.length) { fail(x, n ? E.ERANGE : E.EINVAL); return 0; } const p = b || malloc(n || st.cwd.length + 1); into(x, p, n || st.cwd.length + 1, st.cwd); return p; }],
    realpath: ['pp', (x, p, b) => { const q = path(x, p); if (q === null) return 0; if (!disk.stat(q)) { fail(x, E.ENOENT); return 0; } const to = b || malloc(4096); into(x, to, 4096, q); return to; }],
    readlink: ['ppu', (x) => fail(x, E.EINVAL)],
    opendir: ['p', (x, p) => { const q = path(x, p); if (q === null) return 0; const s = disk.stat(q); if (!s || !s.dir) { fail(x, s ? E.ENOTDIR : E.ENOENT); return 0; } const D = guest.malloc(288); dirs.set(D, { names: ['.', '..', ...disk.list(q)], path: q, i: 0 }); return D; }],
    // struct dirent: d_ino and d_off 64 bits, d_reclen, d_type at 18, d_name at 19
    readdir: ['p', (x, D) => { const d = dirs.get(D); if (!d || d.i >= d.names.length) return 0; const n = d.names[d.i++], s = disk.stat(disk.norm(n, d.path)); x.write(D, new Uint8Array(20)); x.w32(D, d.i + 1); x.w16(D + 16, 280); x.w8(D + 18, s && !s.dir ? 8 : 4); x.write(D + 19, latin(n.slice(0, 255) + '\0')); return D; }],
    rewinddir: ['p', (x, D) => { const d = dirs.get(D); if (d) d.i = 0; return 0; }], closedir: ['p', (x, D) => { dirs.delete(D); guest.free(D); return 0; }],
    isatty: ok('i'), umask: ['u', () => 0o22], chmod: ok('pu'), fcntl: ok('iii'), ioctl: ['iup', (x) => fail(x, E.EINVAL)],
    // ---- time ----
    difftime: ['ii', (x, a, b) => real(a - b)],
    time: ['p', (x, p) => { const t = Math.floor(lx.now()); if (p) ptr(x, p, t); return t; }],
    gettimeofday: ['pp', (x, p) => { const t = lx.now(); x.w32(p, Math.floor(t)); x.w32(p + 4, Math.floor((t % 1) * 1e6)); return 0; }],
    clock: ['', () => Math.floor(lx.mono() * 1e6)], clock_gettime: ['ip', (x, c, p) => { const t = c === 0 || c === 5 || c === 8 ? lx.now() : lx.mono(), sec = Math.floor(t); x.w32(p, sec); x.w32(p + 4, Math.min(999999999, Math.floor((t - sec) * 1e9))); return 0; }],
    clock_getres: ['ip', (x, c, p) => { if (p) { x.w32(p, 0); x.w32(p + 4, 1); } return 0; }], tzset: ok(''),
    localtime_r: ['pp', (x, t, p) => tm(x, p, new Date((x.r32(t) | 0) * 1000))], gmtime_r: ['pp', (x, t, p) => tm(x, p, new Date((x.r32(t) | 0) * 1000), 'GMT')],
    asctime: ['p', (x, t) => { x.write(st.asc ||= guest.malloc(32), latin(asctime(x, t) + '\0')); return st.asc; }], mktime: ['p', (x, t) => { const s = seconds(x, t); tm(x, t, new Date(s * 1000)); return s; }],
    strftime: ['pupp', (x, b, n, f, t) => { const s = strftime(x, x.str(f), t); if (s.length >= n) return 0; x.write(b, latin(s + '\0')); return s.length; }],
    localtime: ['p', (x, t) => tm(x, st.tm ||= guest.malloc(56), new Date((x.r32(t) | 0) * 1000))], gmtime: ['p', (x, t) => tm(x, st.tm ||= guest.malloc(56), new Date((x.r32(t) | 0) * 1000), 'GMT')],
    // ---- the process ----
    zlibVersion: ['', () => guest.string('1.2.11')],
    __errno: ['', () => errno()], __get_h_errno: ['', () => hErrno()], __system_property_get: ['pp', (x, n, v) => { const s = { ...PROPERTIES, ...properties }[x.str(n)] ?? ''; x.write(v, latin(s + '\0')); return s.length; }], getenv: ['p', (x, n) => { const v = env[x.str(n)]; return v === undefined ? 0 : guest.string(v); }],
    setenv: ['ppi', (x, n, v, over) => { const k = x.str(n); if (!k || k.includes('=')) return fail(x, E.EINVAL); if (over || env[k] === undefined) env[k] = x.str(v); return 0; }],
    unsetenv: ['p', (x, n) => { const k = x.str(n); if (!k || k.includes('=')) return fail(x, E.EINVAL); delete env[k]; return 0; }],
    // syscall(2) by its i386 number: the few a library asks so (getpid, gettid, getrandom).
    // getpid and gettid; sched_setaffinity (241) taken, sched_getaffinity (242) one core in the mask; getrandom (355).
    // syscall(2)'s numbers: i386's, or x86-64's for an LP64 library: getpid, gettid, sched_setaffinity, sched_getaffinity, getrandom.
    syscall: ['iiiii', (x, n, a, b, c) => { n = abi.word === 8 ? ({ 39: 20, 186: 224, 203: 241, 204: 242, 318: 355 })[n] ?? -n : n; if (n === 20) return 1000; if (n === 224) return lx.pid; if (n === 241) return 0; if (n === 242) { if (c && b >= 4) { x.write(c, new Uint8Array(b)); x.w32(c, 1); } return Math.min(b, 4); } if (n === 355) { for (let i = 0; i < b; i++) x.w8(a + i, (Math.random() * 256) | 0); return b; } throw new Error(`mirage-android: syscall ${Math.abs(n)} is called and not made yet`); }],
    // Multibyte text as bionic's: UTF-8 whatever the locale (surrogates written, not read; codes past 0x10ffff both), a wchar_t of 4 bytes;
    // a conversion's state is not kept (no partial characters).
    mbtowc: ['ppu', (x, w, p, n) => { if (!p) return 0; const [c, k] = utf8(x, p, n); if (k < 0) { if (k === -1) fail(x, 84); return -1; } if (w) x.w32(w, c); return c ? k : 0; }],
    mbrtowc: ['ppup', (x, w, p, n) => { if (!p) return 0; const [c, k] = utf8(x, p, n); if (k < 0) { if (k === -2) return 0xfffffffe; fail(x, 84); return 0xffffffff; } if (w) x.w32(w, c); return c ? k : 0; }],
    mblen: ['pu', (x, p, n) => { if (!p || !n) return 0; const [c, k] = utf8(x, p, n); if (k < 0) { fail(x, 84); return -1; } return c ? k : 0; }], mbrlen: ['pup', (x, p, n) => { const [c, k] = utf8(x, p, n); if (k < 0) { if (k === -2) return 0xfffffffe; fail(x, 84); return 0xffffffff; } return c ? k : 0; }],
    wctomb: ['pi', (x, p, c) => (p ? put8(x, p, c) : 0)], wcrtomb: ['pip', (x, p, c) => (p ? put8(x, p, c) : 1)], btowc: ['i', (x, c) => (c >= 0 && c < 0x80 ? c : -1)], wctob: ['i', (x, c) => (c >= 0 && c < 0x80 ? c : -1)], mbsinit: ['p', () => 1],
    mbstowcs: ['ppu', (x, w, p, n) => { let k = 0; for (;;) { const [c, m] = utf8(x, p, 4); if (m < 0) { fail(x, 84); return 0xffffffff; } if (!c) { if (w && k < n) x.w32(w + 4 * k, 0); return k; } if (w) { if (k >= n) return k; x.w32(w + 4 * k, c); } k++; p += m; } }],
    wcstombs: ['ppu', (x, p, w, n) => { let k = 0; for (;; w += 4) { const c = x.r32(w); if (!c) { if (p && k < n) x.w8(p + k, 0); return k; } const b = enc8(c); if (!b) { fail(x, 84); return 0xffffffff; } if (p) { if (k + b.length > n) return k; b.forEach((v, i) => x.w8(p + k + i, v)); } k += b.length; } }],
    __ctype_get_mb_cur_max: ['', () => 4],
    getpid: ['', () => 1000], getuid: ['', () => 10000], geteuid: ['', () => 10000], getpwuid: ok('u'), getpwnam_r: ['ppppp', (x, n, p, b, l, r) => { x.w32(r, 0); return 0; }],
    getpwuid_r: ['upppp', (x, u, p, b, l, r) => { x.w32(r, 0); return 0; }], setlocale: ['ip', () => guest.string('C')], // One locale, C's, as bionic's: newlocale gives a handle, uselocale says the one in use (LC_GLOBAL_LOCALE, -1, at first).
    newlocale: ['ipp', () => 0x1c], uselocale: ['p', (x, l) => { const was = st.locale ?? -1; if (l) st.locale = l; return was; }], freelocale: ['p', () => 0], duplocale: ['p', (x, l) => l], sysconf: ['i', (x, n) => (n === 39 || n === 40 ? 4096 : n === 96 || n === 97 ? 1 : -1)],
    uname: ['p', (x, p) => { x.write(p, new Uint8Array(390)); ['Linux', 'localhost', '3.10.0', '#1', 'i686'].forEach((s, i) => x.write(p + 65 * i, latin(s))); return 0; }],
    exit: ['i', (x, c) => over(c)], _exit: ['i', (x, c) => over(c)], abort: ['', () => { log('abort() called\n'); return over(134); }],
    __assert2: ['pipp', (x, f, l, fn, e) => { throw new Error(`mirage-android: assertion ${x.str(e)} (${x.str(f)}:${l})`); }], __stack_chk_fail: ['', () => { throw new Error('mirage-android: stack smashed'); }],
    __cxa_atexit: ok('ppp'), __cxa_finalize: ok('p'), 
    // libgcc's unwinder tables a library registers for its C++ exceptions (the unwinder finds them by itself), and the
    // marks Google's code puts around a call that may block, for a profiler.
    __register_frame_info: ok('pp'), __register_frame_info_bases: ok('pppp'), __deregister_frame_info: ok('p'), __deregister_frame_info_bases: ok('p'), __google_potentially_blocking_region_begin: ok(''), __google_potentially_blocking_region_end: ok(''),
    pthread_atfork: ok('ppp'), bsd_signal: ok('ip'), // A handler for the machine's signals (src/linux.js's, as its old sigaction: bionic's i386 struct is { handler, mask, flags, restorer }).
    sigaction: ['ipp', (x, n, a, o) => { const h = lx.sigHandlers, i = (lx.sigInfo && lx.sigInfo[n]) || { flags: 0, mask: [0, 0], restorer: 0 }; if (o) { x.w32(o, (h && h[n]) || 0); x.w32(o + 4, i.mask[0]); x.w32(o + 8, i.flags); x.w32(o + 12, i.restorer); }
      if (a && h) { h[n] = x.r32(a); lx.sigInfo[n] = { mask: [x.r32(a + 4), 0], flags: x.r32(a + 8), restorer: x.r32(a + 12) }; lx.shareHandler(n); } return 0; }], sigemptyset: ['p', (x, p) => { x.w32(p, 0); return 0; }], sigfillset: ['p', (x, p) => { x.w32(p, 0xffffffff); return 0; }],
    sigaddset: ['pi', (x, p, n) => { x.w32(p, x.r32(p) | (1 << ((n - 1) & 31))); return 0; }], sigdelset: ['pi', (x, p, n) => { x.w32(p, x.r32(p) & ~(1 << ((n - 1) & 31))); return 0; }], sigprocmask: ['ipp', (x, h, a, o) => { if (o) x.w32(o, 0); return 0; }], pthread_sigmask: ['ipp', (x, h, a, o) => { if (o) x.w32(o, 0); return 0; }], dl_iterate_phdr: ['pp', (x, fn, arg) => {
      // Each library loaded, its dl_phdr_info (address, name, program headers, their count, then 64-bit adds and subs: 32 bytes) to `fn`, until it answers non-zero.
      const all = objects().filter((o) => o.phdr), info = (st.phdrInfo ||= guest.malloc(32)), name = (st.phdrName ||= guest.string(''));
      const each = (i) => { if (i >= all.length) return 0; const o = all[i]; x.write(info, new Uint8Array(32)); x.w32(info, o.base); x.w32(info + 4, name); x.w32(info + 8, o.phdr); x.w8(info + 12, o.phnum & 255); x.w8(info + 13, o.phnum >> 8); x.w32(info + 16, all.length);
        return guest.callThen(fn, [info, 32, arg], 'i32', (v) => (v ? v : each(i + 1))); };
      return each(0);
    }],
    // The libraries are all loaded at the start (lib/x86's, in the order they need each other): dlopen finds one by its
    // file's name, wherever the path says it is (Unity's libmain.so opens libmono.so and libunity.so in nativeLibraryDir);
    // the system's (libc, libGLESv2...) and a null name are the process's whole namespace, whose symbols are any library's
    // or this file's. A handle is the library's base address; dlerror answers once for each failure, then null.
    dlopen: ['pi', (x, p) => {
      if (!p) return GLOBAL; const n = x.str(p).split('/').pop(), l = objects().find((o) => o.name === n);
      if (l) return l.base; if (n === 'libGLESv2.so' || n === 'libGLESv3.so') return GLOBAL + 16; if (n === 'libGLESv1_CM.so') return GLOBAL + 32; if (SYSTEM.test(n)) return GLOBAL; dlFailed = `dlopen failed: library "${x.str(p)}" not found`; return 0;
    }],
    dlclose: ok('p'),
    dlsym: ['pp', (x, h, p) => {
      const n = x.str(p), sys = h >= GLOBAL && h < GLOBAL + 48, l = !sys && h !== 0 && h !== 0xffffffff ? objects().find((o) => o.base === h) : null;
      // The system's libraries: OpenGL ES 2.0's functions from libGLESv2.so's handle, ES 1.1's from libGLESv1_CM.so's, else libc's and EGL's.
      const needs = h === GLOBAL + 16 ? ['libGLESv2.so'] : h === GLOBAL + 32 ? ['libGLESv1_CM.so'] : [];
      const at = l ? l.exports.get(n) : (objects().find((o) => o.exports.has(n))?.exports.get(n) ?? (entry && (fns[n] || knows(n, needs)) ? entry(n, needs) : 0));
      if (!at) dlFailed = `undefined symbol: ${n}`; return at || 0;
    }],
    dlerror: ['', () => { if (!dlFailed) return 0; const s = guest.string(dlFailed); dlFailed = null; return s; }],
    // ---- threads: src/linux.js's, each its own turn; what they share kept here by address, a wait its call made again ----
    pthread_create: ['pppp', (x, t, attr, fn, arg) => {
      const size = (attr && x.r32(attr + (abi.word === 8 ? 16 : 8))) || 0x100000, stack = guest.malloc(size), exit = entry ? entry('pthread_exit') : 0;
      // x86-64's: the processor's (arch.js); pthread_attr_t's stack size at 16 there (flags, base, size: LP64's words).
      if (spawn) { const tid = spawn(fn, arg, stack, size, exit); stacks.set(tid, [stack, size]); ptr(x, t, tid); return 0; }
      const code = guest.malloc(24);
      // push arg ; mov eax, fn ; call eax ; push eax ; push eax ; mov eax, pthread_exit ; call eax
      x.write(code, Uint8Array.of(0x68, ...le(arg), 0xb8, ...le(fn), 0xff, 0xd0, 0x50, 0x50, 0xb8, ...le(exit), 0xff, 0xd0));
      const tid = lx.spawnThread({ eip: code, esp: stack + size - 16 }); stacks.set(tid, [stack, size]); x.w32(t, tid); return 0;
    }],
    pthread_exit: ['p', (x, v) => { lx.exitThread(v); return 0; }],
    // A thread's attributes as it runs: its stack (the main one's below 0x30000000; Mono's collector scans it whole).
    pthread_getattr_np: ['pp', (x, t, a) => { const [b, n] = stacks.get(t) || [0x2ff00000, 0x100000]; x.write(a, new Uint8Array(24)); x.w32(a + 4, b); x.w32(a + 8, n); x.w32(a + 12, 0x1000); return 0; }],
    pthread_attr_getstack: ['ppp', (x, a, b, n) => { x.w32(b, x.r32(a + 4)); x.w32(n, x.r32(a + 8) || 0x100000); return 0; }],
    pthread_attr_setstack: ['ppu', (x, a, b, n) => { x.w32(a + 4, b); x.w32(a + 8, n); return 0; }],
    pthread_attr_getguardsize: ['pp', (x, a, n) => { x.w32(n, x.r32(a + 12)); return 0; }], getdtablesize: ['', () => 1024],
    // No child processes of the application's own: a wait finds none (Mono's SIGCHLD thread asks).
    waitpid: ['ipi', (x) => fail(x, E.ECHILD)], wait: ['p', (x) => fail(x, E.ECHILD)], wait4: ['ipip', (x) => fail(x, E.ECHILD)],
    pthread_join: ['pp', (x, t, r) => { if (!lx.threadExits.has(t)) return x.waitUntil(lx.mono() + 0.001); if (r) x.w32(r, lx.threadExits.get(t)); return 0; }],
    pthread_detach: ok('p'), pthread_self: ['', () => lx.pid], pthread_equal: ['pp', (x, a, b) => (a === b ? 1 : 0)], pthread_kill: ['pi', (x, t, s) => { const r = lx.tkill(t, s); return r < 0 ? -r : 0; }], tkill: ['ii', (x, t, s) => { const r = lx.tkill(t, s); return r < 0 ? fail(x, -r) : 0; }],
    sigsuspend: ['p', (x, m) => (lx.suspendOn(m ? x.r32(m) : 0) ? fail(x, E.EINTR) : x.waitUntil(lx.mono() + 0.002))],
    tgkill: ['iii', (x, g, t, s) => { const r = lx.tkill(t, s); return r < 0 ? fail(x, -r) : 0; }], raise: ['i', (x, s) => { const r = lx.tkill(lx.pid, s); return r < 0 ? fail(x, -r) : 0; }], gettid: ['', () => lx.pid],
    pthread_attr_init: ['p', (x, a) => { guest.fill(a, 24, 0); return 0; }], pthread_attr_destroy: ok('p'), pthread_attr_setstacksize: ['pu', (x, a, n) => { x.w32(a + 8, n); return 0; }], pthread_attr_getstacksize: ['pp', (x, a, n) => { x.w32(n, x.r32(a + 8) || 0x100000); return 0; }],
    pthread_attr_setdetachstate: ['pi', (x, a, d) => { x.w32(a, (x.r32(a) & ~1) | (d & 1)); return 0; }], pthread_attr_getdetachstate: ['pp', (x, a, d) => { x.w32(d, x.r32(a) & 1); return 0; }], // A thread's scheduling in its attributes, where bionic's pthread_attr_t keeps it: the policy at 16, the priority at 20.
    pthread_attr_setschedparam: ['pp', (x, a, p) => { x.w32(a + 20, x.r32(p)); return 0; }], pthread_attr_getschedparam: ['pp', (x, a, p) => { x.w32(p, x.r32(a + 20)); return 0; }],
    pthread_attr_setschedpolicy: ['pi', (x, a, n) => { x.w32(a + 16, n); return 0; }], pthread_attr_getschedpolicy: ['pp', (x, a, p) => { x.w32(p, x.r32(a + 16)); return 0; }],
    sched_get_priority_max: ['i', (x, n) => (n === 1 || n === 2 ? 99 : n === 0 || n === 3 || n === 5 ? 0 : (fail(x, E.EINVAL), -1))], sched_get_priority_min: ['i', (x, n) => (n === 1 || n === 2 ? 1 : n === 0 || n === 3 || n === 5 ? 0 : (fail(x, E.EINVAL), -1))],
    pthread_attr_setguardsize: ok('pu'), pthread_setname_np: ok('pp'), pthread_setschedparam: ok('pip'), pthread_getschedparam: ok('ppp'),
    // A mutex held by one thread, as many times as it takes it; another waits (its call made again).
    pthread_mutexattr_init: ok('p'), pthread_mutexattr_settype: ok('pi'), pthread_mutexattr_destroy: ok('p'), pthread_condattr_init: ok('p'), pthread_condattr_setclock: ok('pi'), pthread_condattr_destroy: ok('p'),
    pthread_mutex_init: ['pp', (x, m) => { locks.delete(m); return 0; }], pthread_mutex_destroy: ['p', (x, m) => { locks.delete(m); return 0; }],
    pthread_mutex_lock: ['p', (x, m) => (take(m) ? 0 : x.waitUntil(lx.mono() + 0.0005))], pthread_mutex_trylock: ['p', (x, m) => (take(m) ? 0 : 16)], pthread_mutex_unlock: ['p', (x, m) => give(m)],
    // A condition: the mutex let go, a signal waited for (or the time), the mutex taken again. A signal wakes all its waiters (POSIX allows it).
    pthread_cond_init: ok('pp'), pthread_cond_destroy: ok('p'), pthread_cond_broadcast: ['p', (x, c) => { conds.set(c, (conds.get(c) || 0) + 1); return 0; }], pthread_cond_signal: ['p', (x, c) => { conds.set(c, (conds.get(c) || 0) + 1); return 0; }],
    pthread_cond_wait: ['pp', (x, c, m) => condWait(x, c, m, Infinity)], pthread_cond_timedwait: ['ppp', (x, c, m, t) => condWait(x, c, m, x.r32(t) + x.r32(t + 4) / 1e9)],
    // Old bionic's: a deadline on the monotonic clock (put on the wall clock condWait counts by, once, when the wait begins),
    // a time from now, or milliseconds from now.
    pthread_cond_timedwait_monotonic: ['ppp', (x, c, m, t) => condWait(x, c, m, lx.now() - lx.mono() + x.r32(t) + x.r32(t + 4) / 1e9)], pthread_cond_timedwait_monotonic_np: ['ppp', (x, c, m, t) => condWait(x, c, m, lx.now() - lx.mono() + x.r32(t) + x.r32(t + 4) / 1e9)],
    pthread_cond_timedwait_relative_np: ['ppp', (x, c, m, t) => condWait(x, c, m, lx.now() + x.r32(t) + x.r32(t + 4) / 1e9)], pthread_cond_timeout_np: ['ppi', (x, c, m, ms) => condWait(x, c, m, lx.now() + (ms >>> 0) / 1000)],
    pthread_rwlock_init: ['pp', (x, m) => { locks.delete(m); return 0; }], pthread_rwlock_destroy: ['p', (x, m) => { locks.delete(m); return 0; }], pthread_rwlock_rdlock: ['p', (x, m) => (take(m) ? 0 : x.waitUntil(lx.mono() + 0.0005))], pthread_rwlock_wrlock: ['p', (x, m) => (take(m) ? 0 : x.waitUntil(lx.mono() + 0.0005))], pthread_rwlock_unlock: ['p', (x, m) => give(m)],
    // Semaphores: their count in their own word.
    sem_init: ['piu', (x, p, sh, n) => { x.w32(p, n); return 0; }], sem_destroy: ok('p'), sem_post: ['p', (x, p) => { x.w32(p, x.r32(p) + 1); return 0; }], sem_getvalue: ['pp', (x, p, v) => { x.w32(v, x.r32(p)); return 0; }],
    sem_wait: ['p', (x, p) => { const n = x.r32(p) | 0; if (n > 0) { x.w32(p, n - 1); return 0; } return x.waitUntil(lx.mono() + 0.0005); }], sem_trywait: ['p', (x, p) => { const n = x.r32(p) | 0; if (n > 0) { x.w32(p, n - 1); return 0; } return fail(x, 11); }],
    sem_timedwait: ['pp', (x, p, t) => { const n = x.r32(p) | 0; if (n > 0) { x.w32(p, n - 1); return 0; } if (lx.now() >= x.r32(t) + x.r32(t + 4) / 1e9) return fail(x, 110); return x.waitUntil(lx.mono() + 0.0005); }],
    // Sleeps: this thread's, the others run meanwhile.
    usleep: ['u', (x, us) => x.sleep(us / 1e6)], sleep: ['u', (x, s) => x.sleep(s)], nanosleep: ['pp', (x, t, r) => { const v = x.sleep(x.r32(t) + x.r32(t + 4) / 1e9); if (r && v === 0) { x.w32(r, 0); x.w32(r + 4, 0); } return v; }],
    sched_yield: ['', (x) => x.sleep(0.0001)],
    prctl: ['iuuuu', (x, op, a) => { if (op === 16 && a) x.write(a, Uint8Array.of(109, 97, 105, 110, 0)); return 0; }],   // PR_GET_NAME: "main"; the others done
    // A key's value is each thread's own.
    pthread_key_create: ['pp', (x, k) => { x.w32(k, st.nextKey++); return 0; }], pthread_key_delete: ['u', (x, k) => { st.keys.delete(k); return 0; }],
    pthread_getspecific: ['u', (x, k) => (st.keys.get(k) && st.keys.get(k).get(lx.pid)) || 0], pthread_setspecific: ['up', (x, k, v) => { if (!st.keys.has(k)) st.keys.set(k, new Map()); st.keys.get(k).set(lx.pid, v); return 0; }],
    // Once: the first caller runs the function (the word 2 meanwhile, then 1); the others wait for it to be done.
    pthread_once: ['pp', (x, once, fn) => { const v = x.r32(once); if (v === 1) return 0; if (v === 2) return x.waitUntil(lx.mono() + 0.0005); x.w32(once, 2); return guest.callThen(fn, [], 'void', () => { x.w32(once, 1); return 0; }); }],
  };
  // libandroid's assets: the APK's assets/ (an AAsset its bytes and where it is; a directory its names), as the Java AssetManager reads them.
  { const assets = new Map(), dirs = new Map(), at = (p) => `/assets/${String(p).replace(/^\/+/, '')}`.replace(/\/+$/, '');
    let next = 0x100; const handle = () => (next += 0x10) >>> 0;
    const seek = (a, o, w) => { const n = w === 0 ? o : w === 1 ? a.pos + o : a.data.length + o; if (n < 0 || n > a.data.length) return -1; a.pos = n; return n; };
    Object.assign(fns, {
      AAssetManager_fromJava: ['pp', () => 0x7a55e7], AAssetManager_open: ['ppi', (x, m, n) => { const d = host && host.read(at(x.str(n))); if (!d) return 0; const h = handle(); assets.set(h, { data: d, pos: 0, buf: 0 }); return h; }],
      AAsset_read: ['ppu', (x, h, b, n) => { const a = assets.get(h); if (!a) return -1; const got = a.data.subarray(a.pos, Math.min(a.data.length, a.pos + n)); x.write(b, got); a.pos += got.length; return got.length; }],
      AAsset_seek: ['pii', (x, h, o, w) => { const a = assets.get(h); return a ? seek(a, o, w) : -1; }], AAsset_seek64: ['piii', (x, h, lo, hi, w) => { const a = assets.get(h), r = a ? seek(a, hi * 4294967296 + (lo >>> 0), w) : -1; return { eax: r >>> 0, edx: r < 0 ? -1 : 0 }; }],
      AAsset_getLength: ['p', (x, h) => assets.get(h)?.data.length ?? 0], AAsset_getLength64: ['p', (x, h) => ({ eax: assets.get(h)?.data.length ?? 0, edx: 0 })],
      AAsset_getRemainingLength: ['p', (x, h) => { const a = assets.get(h); return a ? a.data.length - a.pos : 0; }], AAsset_getRemainingLength64: ['p', (x, h) => { const a = assets.get(h); return { eax: a ? a.data.length - a.pos : 0, edx: 0 }; }],
      AAsset_getBuffer: ['p', (x, h) => { const a = assets.get(h); if (!a) return 0; if (!a.buf) { a.buf = guest.malloc(a.data.length || 1); x.write(a.buf, a.data); } return a.buf; }], AAsset_isAllocated: ['p', () => 1],
      AAsset_close: ['p', (x, h) => { const a = assets.get(h); if (a && a.buf) guest.free(a.buf); assets.delete(h); return 0; }],
      // The asset as a file of its own from 0 to its end: what reads it by its descriptor reads its bytes.
      AAsset_openFileDescriptor: ['ppp', (x, h, start, len) => { const a = assets.get(h); if (!a) return -1; let fd = 3; while (fds.has(fd)) fd++; fds.set(fd, { path: '', data: a.data, size: a.data.length, pos: 0, read: true, write: false, eof: false, own: false }); x.w32(start, 0); x.w32(len, a.data.length); return fd; }],
      AAssetManager_openDir: ['pp', (x, m, n) => { const p = at(x.str(n)), st = host && host.lstat(p), h = handle(); dirs.set(h, { names: st && st.type === 'dir' ? host.list(p).filter((q) => host.lstat(`${p}/${q}`)?.type !== 'dir') : [], i: 0, strings: [] }); return h; }],
      AAssetDir_getNextFileName: ['p', (x, h) => { const d = dirs.get(h); if (!d || d.i >= d.names.length) return 0; const q = guest.string(d.names[d.i++]); d.strings.push(q); return q; }],
      AAssetDir_rewind: ['p', (x, h) => { const d = dirs.get(h); if (d) d.i = 0; return 0; }], AAssetDir_close: ['p', (x, h) => { const d = dirs.get(h); if (d) for (const q of d.strings) guest.free(q); dirs.delete(h); return 0; }],
    }); }
  // Fortified calls: the room of what they write comes last, and too little of it ends the program.
  const room = (n, cap, name) => { if (n > cap >>> 0 && cap >>> 0 !== 0xffffffff) { log(`FORTIFY: ${name}: prevented ${n}-byte write into ${cap >>> 0}-byte buffer\n`); return over(134); } }, length = (x, p) => x.str(p).length;
  const fortified = (name, more, need) => { const [sig, f] = fns[name]; fns[`__${name}_chk`] = [sig + more, (x, ...a) => { need(x, ...a); return f(x, ...a.slice(0, sig.length)); }]; };
  for (const n of ['memcpy', 'memmove', 'memset', 'strncpy', 'strlcpy']) fortified(n, 'u', (x, a, b, c, cap) => room(c, cap, n));
  fortified('strcpy', 'u', (x, a, b, cap) => room(length(x, b) + 1, cap, 'strcpy')); fortified('strcat', 'u', (x, a, b, cap) => room(length(x, a) + length(x, b) + 1, cap, 'strcat')); fortified('strncat', 'u', (x, a, b, n, cap) => room(length(x, a) + Math.min(n, length(x, b)) + 1, cap, 'strncat')); fortified('strlcat', 'u', (x, a, b, c, cap) => room(c, cap, 'strlcat'));
  for (const n of ['strlen', 'strchr', 'strrchr']) fortified(n, 'u', () => {});
  // open's fortified: no mode (O_CREAT asks for one, so it is not given here).
  fns.__open_2 = ['pi', (x, p, f) => fns.open[1](x, p, f, 0)]; if (fns.openat) fns.__openat_2 = ['ipi', (x, d, p, f) => fns.openat[1](x, d, p, f, 0)]; fortified('read', 'u', (x, d, b, n, cap) => room(n, cap, 'read')); fortified('fgets', 'u', (x, b, n, F, cap) => room(n, cap, 'fgets'));
  const formatted = (x, b, cap, s, name) => { room(s.length + 1, cap, name); return into(x, b, Infinity, s); };
  // strncpy with _FORTIFY_SOURCE: the destination's size known (and _chk2 the source's), bionic's abort when `n` is past it.
  const strncpyChk = (x, d, s, n, cap) => { if (room(n, cap, 'strncpy')) return 0; return fns.strncpy[1](x, d, s, n); };
  if (!fns.__strncpy_chk) fns.__strncpy_chk = ['ppuu', strncpyChk];
  fns.__strncpy_chk2 = ['ppuuu', (x, d, s, n, cap) => strncpyChk(x, d, s, n, cap)];
  Object.assign(fns, { __vsprintf_chk: ['piupp', (x, b, how, cap, f, ap) => formatted(x, b, cap, cformat(x, x.str(f), va(x, ap)), 'vsprintf')], __sprintf_chk: ['piup', (x, b, how, cap, f) => formatted(x, b, cap, cformat(x, x.str(f), varargs(x, 4)), 'sprintf')],
    __vsnprintf_chk: ['puiupp', (x, b, n, how, cap, f, ap) => { room(n, cap, 'vsnprintf'); return into(x, b, n, cformat(x, x.str(f), va(x, ap))); }], __snprintf_chk: ['puiup', (x, b, n, how, cap, f) => { room(n, cap, 'snprintf'); return into(x, b, n, cformat(x, x.str(f), varargs(x, 5))); }] });
  /** A case table, `turn` of each byte, behind a pointer to it: where the pointer is. */
  const cases = (turn) => { const t = new Int16Array(257); t[0] = -1; for (let c = 0; c < 256; c++) t[c + 1] = turn(c); const p = guest.malloc(4 + 514); guest.copyOut(p + 4, new Uint8Array(t.buffer)); guest.set32(p, p + 4); return p; };
  /** The variables a library imports: name -> address. */
  const data = {
    __sF: () => (st.sF ||= guest.malloc(3 * FILE)),
    // `FILE *stdin, *stdout, *stderr`: bionic's since Android 6, pointers to __sF's three (an x86-64 library's, API 23 and after).
    ...Object.fromEntries(['stdin', 'stdout', 'stderr'].map((n, i) => [n, () => (st[n] ||= (() => { const p = guest.malloc(8); guest.fill(p, 8, 0); guest.set32(p, data.__sF() + i * FILE); return p; })())])), environ: () => (st.environ ||= (() => { const l = Object.entries(env).map(([k, v]) => guest.string(`${k}=${v}`)), p = guest.malloc(4 * l.length + 8); guest.set32(p, p + 4); l.forEach((q, i) => guest.set32(p + 4 + 4 * i, q)); return p; })()),
    // `const char *_ctype_`: the table <ctype.h>'s macros read, by the character plus one (EOF first): bionic's, OpenBSD's ctype_.c.
    _ctype_: () => (st.ctype ||= (() => { const U = 1, L = 2, N = 4, SP = 8, P = 16, C = 32, X = 64, B = 128, t = new Uint8Array(257);
      for (let c = 0; c < 128; c++) t[c + 1] = c < 32 || c === 127 ? C | (c >= 9 && c <= 13 ? SP : 0) : c === 32 ? SP | B : c >= 48 && c <= 57 ? N : c >= 65 && c <= 90 ? U | (c <= 70 ? X : 0) : c >= 97 && c <= 122 ? L | (c <= 102 ? X : 0) : P;
      const p = guest.malloc(257 + 4); guest.copyOut(p + 4, t); guest.set32(p, p + 4); return p; })()),
    // `const short *_tolower_tab_`, `*_toupper_tab_`: the case tables of the same libc, the character plus one too (EOF first, -1),
    // ASCII's letters turned, the rest themselves (Fruit Ninja's tolower inlined).
    _tolower_tab_: () => (st.lower ||= cases((c) => (c >= 65 && c <= 90 ? c + 32 : c))), _toupper_tab_: () => (st.upper ||= cases((c) => (c >= 97 && c <= 122 ? c - 32 : c))),
    __stack_chk_guard: () => (st.guard ||= (() => { const p = guest.malloc(4); guest.set32(p, 0x5bd1e995); return p; })()),
  };
  data.__sF();
  // setjmp and longjmp are code of their own: where to return, EBX, ESP, EBP, ESI and EDI, in the program's jmp_buf.
  const kept = [0x8b, 0x4c, 0x24, 4, 0x8b, 0x14, 0x24, 0x89, 0x11, 0x89, 0x59, 4, 0x89, 0x61, 8, 0x89, 0x69, 12, 0x89, 0x71, 16, 0x89, 0x79, 20, 0x31, 0xc0, 0xc3];
  const back = [0x8b, 0x54, 0x24, 4, 0x8b, 0x44, 0x24, 8, 0x8b, 0x0a, 0x8b, 0x5a, 4, 0x8b, 0x62, 8, 0x8b, 0x6a, 12, 0x8b, 0x72, 16, 0x8b, 0x7a, 20, 0x85, 0xc0, 0x75, 1, 0x40, 0x89, 0x0c, 0x24, 0xc3];
  const code = (b) => { let p = 0; return () => { if (!p) guest.copyOut(p = guest.malloc(b.length), Uint8Array.from(b)); return p; }; }, set = code(kept), jump = code(back);
  for (const n of ['setjmp', '_setjmp', 'sigsetjmp']) data[n] = set; for (const n of ['longjmp', '_longjmp', 'siglongjmp']) data[n] = jump;
  Object.assign(fns, libz({ guest }));   // libz.so's
  return { fns, data, state: st, stdin: (b) => { fds.set(0, { read: true, data: b, size: b.length, pos: 0 }); } };
}
