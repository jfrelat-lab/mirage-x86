// doshost.js — a PRISM program run by MIRAGE's DOS (src/dos.js's EXEC): the .EXE PRISM wraps it in, and the few
// system calls such a program makes, served over drive C:.
//
// PRISM's DOS executable (vendor/prism/src/hle.js, dosExe): an MZ stub that tells a real DOS it needs MIRAGE,
// then "PRISM-DOS\0", a version, a length and the program's own file ("\0hle prism\n"...). Its process is the
// same Worker as MIRAGE-LINUX's (src/prism/worker.js, src/node/host.js's startNode), and its calls come through
// the same window: PRISM's kernel interface (its docs/ARCHITECTURE.md, "Being a process"). A DOS program
// compiled by PRISM (its watcom or go32 environment) makes only these, i386 numbers (PRISM measured Heretic,
// Jump 'n Bump and Doom): read, write, open, close, time, lseek, ioctl (a terminal's TCGETS, refused) and
// getdents64 (the directory, so that a name is found whatever its case). Its paths are its own directory's.
import { fromDosExe } from '../../vendor/prism/src/hle.js';

export { fromDosExe };

const E = { ENOENT: 2, EBADF: 9, EACCES: 13, EEXIST: 17, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, ENOTTY: 25, ENOSYS: 38 };
const O_ACCMODE = 3, O_CREAT = 0x40, O_EXCL = 0x80, O_TRUNC = 0x200, O_APPEND = 0x400, O_DIRECTORY = 0x10000;

/**
 * The calls of one program: `vfs` MIRAGE's DOS drive (src/vfs.js), `dir` the program's directory there ('C:\\GAMES\\HTIC'),
 * `buf` the window (the worker's, at `base` in the program's memory), `out(fd, bytes)` its standard output and error,
 * `now()` the time in seconds. serve(n, a, b, c) -> the call's result, or -errno.
 */
export function prismDosHost({ vfs, dir, buf, base, out = () => {}, now = () => Math.floor(Date.now() / 1000) }) {
  const files = new Map();                                    // fd -> { path, data, pos, write, dirty, dir: [names] }
  let next = 3;
  const at = (p) => { const o = (p >>> 0) - base; if (o < 0 || o > buf.length) throw E.EINVAL; return o; };
  const str = (p) => { const o = at(p); let e = o; while (e < buf.length && buf[e]) e++; return new TextDecoder('latin1').decode(buf.slice(o, e)); };   // a copy: the window is shared memory
  // A path of the program's: its own directory's, '/' or '\' between the names, a drive or a root kept as DOS has them.
  const path = (p) => { const s = str(p).replace(/\//g, '\\'); return /^[A-Za-z]:|^\\/.test(s) ? s : `${dir}\\${s}`; };
  const close = (fd) => {
    const f = files.get(fd);
    if (!f) return -E.EBADF;
    files.delete(fd);
    if (f.dirty) vfs.writeFile(f.path, f.data.slice(0, f.size));   // a file written goes back to C: as it closes
    return 0;
  };
  const SYS = {
    3: (fd, p, n) => {                                        // read
      const f = files.get(fd);
      if (fd === 0) return 0;                                 // no console input: the keys are the display's
      if (!f || f.dir) return f ? -E.EISDIR : -E.EBADF;
      const o = at(p), k = Math.max(0, Math.min(n, f.size - f.pos, buf.length - o));
      buf.set(f.data.subarray(f.pos, f.pos + k), o); f.pos += k;
      return k;
    },
    4: (fd, p, n) => {                                        // write
      const o = at(p), bytes = buf.subarray(o, o + Math.min(n, buf.length - o));
      if (fd === 1 || fd === 2) { out(fd, bytes.slice()); return bytes.length; }
      const f = files.get(fd);
      if (!f || f.dir || !f.write) return f ? -E.EBADF : -E.EBADF;
      if (f.append) f.pos = f.size;
      const end = f.pos + bytes.length;
      if (end > f.data.length) { const d = new Uint8Array(Math.max(end, f.data.length * 2)); d.set(f.data.subarray(0, f.size)); f.data = d; }
      f.data.set(bytes, f.pos); f.pos = end; f.size = Math.max(f.size, end); f.dirty = true;
      return bytes.length;
    },
    5: (p, flags) => {                                        // open
      const name = path(p), acc = flags & O_ACCMODE, write = acc !== 0;
      if (vfs.isDir(name)) {
        if (write) return -E.EISDIR;
        const list = (vfs.list(name) || []).map((x) => ({ name: x.name, dir: x.type === 'dir' }));
        files.set(next, { path: name, dir: [{ name: '.', dir: true }, { name: '..', dir: true }, ...list], pos: 0 });
        return next++;
      }
      if (flags & O_DIRECTORY) return vfs.exists(name) ? -E.ENOTDIR : -E.ENOENT;
      let data = vfs.readFile(name);
      if (data && (flags & O_CREAT) && (flags & O_EXCL)) return -E.EEXIST;
      if (!data) {
        if (!(flags & O_CREAT)) return -E.ENOENT;
        if (!vfs.writeFile(name, new Uint8Array(0))) return -E.ENOENT;   // its directory is not there
        data = new Uint8Array(0);
      }
      const trunc = write && (flags & O_TRUNC);
      const f = { path: name, data: trunc ? new Uint8Array(0) : data.slice(), size: trunc ? 0 : data.length, pos: 0, write, append: !!(flags & O_APPEND), dirty: !!trunc };
      files.set(next, f);
      return next++;
    },
    6: (fd) => (fd < 3 ? 0 : close(fd)),                      // close
    13: (p) => { const t = now() >>> 0; if (p) new DataView(buf.buffer, buf.byteOffset).setUint32(at(p), t, true); return t; },   // time
    19: (fd, off, whence) => {                                // lseek
      const f = files.get(fd);
      if (!f || f.dir) return f ? -E.EISDIR : -E.EBADF;
      const to = (whence === 0 ? 0 : whence === 1 ? f.pos : whence === 2 ? f.size : NaN) + (off | 0);
      if (!(to >= 0)) return -E.EINVAL;
      f.pos = to; return to;
    },
    54: () => -E.ENOTTY,                                      // ioctl: no terminal (TCGETS on fd 1)
    220: (fd, p, n) => {                                      // getdents64: struct linux_dirent64 { u64 ino; s64 off; u16 reclen; u8 type; char name[]; }
      const f = files.get(fd);
      if (!f) return -E.EBADF;
      if (!f.dir) return -E.ENOTDIR;
      const o = at(p), dv = new DataView(buf.buffer, buf.byteOffset);
      let w = 0;
      while (f.pos < f.dir.length) {
        const e = f.dir[f.pos], name = new TextEncoder().encode(e.name), len = (19 + name.length + 1 + 7) & ~7;
        if (w + len > n) { if (!w) return -E.EINVAL; break; }
        buf.fill(0, o + w, o + w + len);
        dv.setUint32(o + w, f.pos + 1, true); dv.setUint32(o + w + 8, f.pos + 1, true);
        dv.setUint16(o + w + 16, len, true); buf[o + w + 18] = e.dir ? 4 : 8;
        buf.set(name, o + w + 19);
        w += len; f.pos++;
      }
      return w;
    },
  };
  return {
    serve(n, a, b, c) {
      const f = SYS[n];
      if (!f) return -E.ENOSYS;
      try { return f(a, b, c); } catch (e) { if (typeof e === 'number') return -e; throw e; }
    },
    /** Every file still open, written back (the program ended without closing it). */
    end() { for (const fd of [...files.keys()]) close(fd); },
  };
}
