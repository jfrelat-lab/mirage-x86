// macos/ls-stdio.js — stdio: FILE, its buffers, the printf family, the line and character functions.
//
// A FILE is a 152-byte struct __sFILE in guest memory (stdin, stdout and stderr are __sF[0..2], pointed to by
// __stdinp, __stdoutp, __stderrp) with _p, _r and _w left at 0 and _file the descriptor, so the header's
// inline getc_unlocked/putc_unlocked fall through to __srget and __swbuf. Its buffering is kept here, per
// address space (x.st().files: address -> state): stderr unbuffered, a terminal line-buffered, anything else
// fully buffered by st_blksize, as Apple's __smakebuf decides. Reading a line- or unbuffered stream first
// flushes the line-buffered ones (__srefill).

import { cformat } from './format.js';

export const FILE_SIZE = 152;
const O = { RDONLY: 0, WRONLY: 1, RDWR: 2, CREAT: 0x40, EXCL: 0x80, TRUNC: 0x200, APPEND: 0x400, CLOEXEC: 0x80000 };   // Linux's

export function addStdio(x, L) {
  const files = () => x.st().files;
  const newState = (fd, rd, wr) => ({ fd, rd, wr, w: [], r: [], eof: false, err: false, mode: null, size: 0 });
  x.stdioInit = () => {
    const sF = x.data(3 * FILE_SIZE, 16), m = new Map();
    for (let i = 0; i < 3; i++) { x.w16(sF + i * FILE_SIZE + 16, i ? 8 : 4); x.w16(sF + i * FILE_SIZE + 18, i); m.set(sF + i * FILE_SIZE, newState(i, i === 0, i !== 0)); }
    x.st().files = m;
    return sF;
  };
  const F = (fp) => {
    const f = files().get(fp);
    if (!f) throw new Error(`macos: stdio given 0x${fp.toString(16)}, which is no FILE`);
    return f;
  };
  /** The buffering a stream gets at its first use. */
  const decide = (f) => {
    if (f.mode) return;
    if (f.fd === 2) { f.mode = 'none'; return; }
    if (x.isatty(f.fd)) { f.mode = 'line'; f.size = 4096; return; }
    f.mode = 'full'; f.size = x.blksize(f.fd) || 1024;
  };
  /** Write a stream's buffer out. 0, or -1 (an error: the stream's error flag). */
  const flush = (f) => {
    if (!f.w.length) return 0;
    const b = Uint8Array.from(f.w); f.w.length = 0;
    if (x.writeAll(f.fd, b) < 0) { f.err = true; return -1; }
    return 0;
  };
  const flushAll = x.flushAll = () => { let r = 0; for (const f of files().values()) if (flush(f)) r = -1; return r; };
  /** Put byte string `s` on stream `fp`: bytes written, or -1. */
  const out = x.fout = (fp, s) => {
    const f = F(fp);
    decide(f);
    if (f.r.length) { x.sys(8, f.fd, -f.r.length, 1); f.r.length = 0; }     // a read buffer's lead goes back first
    for (let i = 0; i < s.length; i++) f.w.push(s.charCodeAt(i));
    if (f.mode === 'none' || (f.mode === 'line' && s.includes('\n')) || f.w.length >= f.size) if (flush(f) < 0) return -1;
    return s.length;
  };
  /** Fill `f`'s read buffer: true when bytes came, false at the end (or an error), BLOCK while a pipe waits. */
  const fill = (f) => {
    decide(f);
    if (f.mode !== 'full') for (const g of files().values()) if (g.mode === 'line' && g.w.length) flush(g);
    flush(f);
    const want = Math.max(f.size || 4096, 4096), n = x.sys(0, f.fd, x.scratch, Math.min(want, 0x10000));
    if (n === x.BLOCK) return x.BLOCK;
    if (n < 0) { f.err = true; x.errnoLinux(-n); return false; }
    if (n === 0) { f.eof = true; return false; }
    const b = x.bytes(x.scratch, n);
    for (let i = 0; i < n; i++) f.r.push(b[i]);
    return true;
  };
  /** Ensure `n` buffered bytes (or a newline when `line`): true, false (end), or BLOCK. */
  const need = (f, n, line) => {
    while (f.r.length < n && !(line && f.r.includes(10))) { const r = fill(f); if (r !== true) return r; }
    return true;
  };
  const getc = (fp) => {
    const f = F(fp), r = f.r.length ? true : fill(f);
    if (r === x.BLOCK) return x.BLOCK;
    return f.r.length ? f.r.shift() : -1;
  };

  // ---- opening and closing ----
  const flagsOf = (mode) => {
    const plus = mode.includes('+'), m = mode[0];
    let fl = m === 'r' ? (plus ? O.RDWR : O.RDONLY) : (plus ? O.RDWR : O.WRONLY) | O.CREAT | (m === 'w' ? O.TRUNC : O.APPEND);
    if (mode.includes('x')) fl |= O.EXCL;
    if (mode.includes('e')) fl |= O.CLOEXEC;
    return m === 'r' || m === 'w' || m === 'a' ? fl : -1;
  };
  const newFile = (fd, mode) => {
    const fp = x.malloc(FILE_SIZE);
    x.fill(fp, 0, FILE_SIZE); x.w16(fp + 18, fd); x.w16(fp + 16, mode[0] === 'r' && !mode.includes('+') ? 4 : 8);
    files().set(fp, newState(fd, mode[0] === 'r' || mode.includes('+'), mode[0] !== 'r' || mode.includes('+')));
    return fp;
  };
  const fopen = (A) => {
    const fl = flagsOf(x.str(A.p(1)));
    if (fl < 0) { x.errno(22); return 0; }
    const fd = x.sys(2, A.p(0), fl, 0o666);
    if (fd < 0) { x.errnoLinux(-fd); return 0; }
    return newFile(fd, x.str(A.p(1)));
  };
  const fclose = (fp) => {
    const f = F(fp), r = flush(f), c = x.sys(3, f.fd);
    files().delete(fp);
    if (fp < x.LIB || fp >= x.LIB + 0x1000000) x.free(fp);
    return r || c < 0 ? -1 : 0;
  };

  // ---- the printf family ----
  const fmt = (A, fi, va) => cformat(x.str(A.p(fi)), va);
  const toBuf = (buf, n, s) => { if (n > 0) x.putStr(buf, s.slice(0, n - 1)); return s.length; };
  const asprintf = (at, s) => { const a = x.malloc(s.length + 1); x.putStr(a, s); x.w64(at, a); return s.length; };
  const stdout = () => x.r64(x.stdoutp), stdin = () => x.r64(x.stdinp);
  Object.assign(L, {
    printf: (A) => out(stdout(), fmt(A, 0, A.va(1, 0))),
    vprintf: (A) => out(stdout(), fmt(A, 0, A.vaList(A.p(1)))),
    fprintf: (A) => out(A.p(0), fmt(A, 1, A.va(2, 0))),
    vfprintf: (A) => out(A.p(0), fmt(A, 1, A.vaList(A.p(2)))),
    dprintf: (A) => { const s = fmt(A, 1, A.va(2, 0)); return x.writeAll(A.i(0), x.bytesOf(s)) < 0 ? -1 : s.length; },
    vdprintf: (A) => { const s = fmt(A, 1, A.vaList(A.p(2))); return x.writeAll(A.i(0), x.bytesOf(s)) < 0 ? -1 : s.length; },
    sprintf: (A) => { const s = fmt(A, 1, A.va(2, 0)); x.putStr(A.p(0), s); return s.length; },
    vsprintf: (A) => { const s = fmt(A, 1, A.vaList(A.p(2))); x.putStr(A.p(0), s); return s.length; },
    __sprintf_chk: (A) => { const s = fmt(A, 3, A.va(4, 0)); x.putStr(A.p(0), s); return s.length; },
    __vsprintf_chk: (A) => { const s = fmt(A, 3, A.vaList(A.p(4))); x.putStr(A.p(0), s); return s.length; },
    snprintf: (A) => toBuf(A.p(0), A.p(1), fmt(A, 2, A.va(3, 0))),
    vsnprintf: (A) => toBuf(A.p(0), A.p(1), fmt(A, 2, A.vaList(A.p(3)))),
    __snprintf_chk: (A) => toBuf(A.p(0), A.p(1), fmt(A, 4, A.va(5, 0))),
    __vsnprintf_chk: (A) => toBuf(A.p(0), A.p(1), fmt(A, 4, A.vaList(A.p(5)))),
    asprintf: (A) => asprintf(A.p(0), fmt(A, 1, A.va(2, 0))),
    vasprintf: (A) => asprintf(A.p(0), fmt(A, 1, A.vaList(A.p(2)))),
  });

  // ---- characters, lines, blocks ----
  const putc = (A) => (out(A.p(1), String.fromCharCode(A.i(0) & 0xff)) < 0 ? -1 : A.i(0) & 0xff);
  Object.assign(L, {
    puts: (A) => (out(stdout(), x.str(A.p(0)) + '\n') < 0 ? -1 : 10),
    fputs: (A) => (out(A.p(1), x.str(A.p(0))) < 0 ? -1 : 0),
    putchar: (A) => (out(stdout(), String.fromCharCode(A.i(0) & 0xff)) < 0 ? -1 : A.i(0) & 0xff),
    putchar_unlocked: (A) => (out(stdout(), String.fromCharCode(A.i(0) & 0xff)) < 0 ? -1 : A.i(0) & 0xff),
    fputc: putc, putc, putc_unlocked: putc,
    __swbuf: (A) => (out(A.p(1), String.fromCharCode(A.i(0) & 0xff)) < 0 ? -1 : A.i(0) & 0xff),
    fwrite: (A) => {
      const size = A.p(1), n = A.p(2), total = size * n;
      if (!total) return 0;
      return out(A.p(3), x.latin1(x.bytes(A.p(0), total))) < 0 ? 0 : n;
    },
    fgetc: (A) => getc(A.p(0)), getc: (A) => getc(A.p(0)), getc_unlocked: (A) => getc(A.p(0)),
    getchar: () => getc(stdin()), getchar_unlocked: () => getc(stdin()),
    __srget: (A) => getc(A.p(0)),
    ungetc: (A) => { const c = A.i(0); if (c < 0) return -1; const f = F(A.p(1)); f.r.unshift(c & 0xff); f.eof = false; return c & 0xff; },
    fgets: (A) => {
      const buf = A.p(0), n = A.i(1), f = F(A.p(2));
      if (n <= 0) return 0;
      const r = need(f, n - 1, true);
      if (r === x.BLOCK) return x.BLOCK;
      const nl = f.r.indexOf(10), take = Math.min(n - 1, nl < 0 ? f.r.length : nl + 1, f.r.length);
      if (!take) return 0;
      const b = new Uint8Array(take + 1); b.set(f.r.splice(0, take));
      x.write(buf, b); return buf;
    },
    fread: (A) => {
      const buf = A.p(0), size = A.p(1), n = A.p(2), f = F(A.p(3)), total = size * n;
      if (!total) return 0;
      if (f.w.length) flush(f);
      const r = need(f, total, false);
      if (r === x.BLOCK) return x.BLOCK;
      const got = Math.min(total, f.r.length), items = Math.floor(got / size);
      x.write(buf, Uint8Array.from(f.r.splice(0, items * size)));
      return items;
    },
    getline: (A) => getdelim(A.p(0), A.p(1), 10, A.p(2)),
    getdelim: (A) => getdelim(A.p(0), A.p(1), A.i(2) & 0xff, A.p(3)),
  });
  const getdelim = (linep, capp, delim, fp) => {
    const f = F(fp);
    for (;;) { if (f.r.includes(delim)) break; const r = fill(f); if (r === x.BLOCK) return x.BLOCK; if (!r) break; }
    if (!f.r.length) return -1;
    const i = f.r.indexOf(delim), take = i < 0 ? f.r.length : i + 1;
    let line = x.r64(linep), cap = x.r64(capp);
    if (!line || cap < take + 1) {
      const nl = x.malloc(Math.max(take + 1, 128));
      if (line) x.free(line);
      line = nl; cap = Math.max(take + 1, 128); x.w64(linep, line); x.w64(capp, cap);
    }
    const b = new Uint8Array(take + 1); b.set(f.r.splice(0, take));
    x.write(line, b); return take;
  };

  // ---- position, state, buffering ----
  const seek = (fp, off, whence) => {
    const f = F(fp);
    if (flush(f) < 0) return -1;
    if (whence === 1) off -= f.r.length;
    f.r.length = 0; f.eof = false;
    const r = x.sys(8, f.fd, off, whence);
    if (r < 0) { x.errnoLinux(-r); return -1; }
    return 0;
  };
  const tell = (fp) => {
    const f = F(fp), r = x.sys(8, f.fd, 0, 1);
    if (r < 0) { x.errnoLinux(-r); return -1; }
    return r - f.r.length + f.w.length;
  };
  Object.assign(L, {
    fopen, fdopen: (A) => newFile(A.i(0), x.str(A.p(1))),
    fclose: (A) => fclose(A.p(0)),
    fflush: (A) => (A.p(0) ? flush(F(A.p(0))) : flushAll()),
    fseek: (A) => seek(A.p(0), A.p(1), A.i(2)), fseeko: (A) => seek(A.p(0), A.p(1), A.i(2)),
    ftell: (A) => tell(A.p(0)), ftello: (A) => tell(A.p(0)),
    rewind: (A) => { seek(A.p(0), 0, 0); F(A.p(0)).err = false; return 0; },
    feof: (A) => (F(A.p(0)).eof ? 1 : 0), ferror: (A) => (F(A.p(0)).err ? 1 : 0),
    clearerr: (A) => { const f = F(A.p(0)); f.eof = f.err = false; return 0; },
    fileno: (A) => F(A.p(0)).fd,
    setvbuf: (A) => { const f = F(A.p(0)), m = A.i(2); f.mode = m === 2 ? 'none' : m === 1 ? 'line' : 'full'; f.size = A.p(3) || 1024; return 0; },
    setbuf: (A) => { const f = F(A.p(0)); f.mode = A.p(1) ? 'full' : 'none'; f.size = 1024; return 0; },
    setlinebuf: (A) => { const f = F(A.p(0)); f.mode = 'line'; f.size = 1024; return 0; },
    perror: (A) => {
      const s = A.p(0) ? x.str(A.p(0)) : '', e = x.errnoValue();
      out(x.r64(x.stderrp), (s ? s + ': ' : '') + x.strerror(e) + '\n'); return 0;
    },
  });
}
