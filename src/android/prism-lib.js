// prism-lib.js — an Android application's native library compiled by PRISM (`\0hle prism\n`, vendor/prism/src/hle.js), in
// place of its x86 .so: Tux Rider's libtuxrider.so built from F-Droid's source (PRISM's targets/tuxrider.json). It runs in
// this thread beside the application's Java, as the x86 library does, with no CPU under it: a program of PRISM's with its
// own memory; its C library PRISM's `kernel` environment over PRISM's fs-kernel.js, whose files are the application's
// own (bionic.js's appDisk: what its Java wrote there, its assets, its data directory); its JNIEnv PRISM's
// (vendor/prism/src/env/jni.js) over the same Java the x86 library's is (src/android/index.js's `javaSide`); its OpenGL
// ES 1 PRISM's gles1 on a gl.js of its own -- WebGL2 in a page, the software rasteriser in Node -- whose frames the
// page's backend shows (prism-gl.js, `drawnBy`).
import { readHle } from '../../vendor/prism/src/hle.js';
import { loadSnapshot, bindLateBuiltins } from '../../vendor/prism/src/compile.js';
import { buildEnv } from '../../vendor/prism/src/env/registry.js';
import { fsKernel } from '../../vendor/prism/src/host/fs-kernel.js';
import { NEVER, sdlClock, sdlNatives, fill } from './sdl-java.js';

export { NEVER, sdlClock };

const bad = (code) => Object.assign(new Error(code), { code });
const S_IFDIR = 0o040000, S_IFREG = 0o100000;
const O = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 0x40, O_EXCL: 0x80, O_TRUNC: 0x200, O_NOFOLLOW: 0x20000, O_NONBLOCK: 0x800 };

/**
 * node:fs's synchronous functions, as many as fs-kernel.js calls, over `disk` (appDisk: stat, read, write, mkdir, remove,
 * list). A file opened is its bytes, written back to the disk at each write, so that Java sees what C wrote.
 */
export function diskFs(disk) {
  const fds = new Map(); let next = 3, ino = 1; const inos = new Map();
  const inoOf = (p) => { if (!inos.has(p)) inos.set(p, ++ino); return inos.get(p); };
  const stats = (p, s, big) => {
    const n = (v) => (big ? BigInt(v) : v), mode = s.dir ? S_IFDIR | 0o755 : S_IFREG | 0o644, t = Date.now();
    return { dev: n(1), ino: n(inoOf(p)), mode: n(mode), nlink: n(1), uid: n(1000), gid: n(1000), rdev: n(0), size: n(s.size), blksize: n(4096), blocks: n(Math.ceil(s.size / 512)),
      atimeMs: t, mtimeMs: t, ctimeMs: t, atimeNs: BigInt(t) * 1000000n, mtimeNs: BigInt(t) * 1000000n, ctimeNs: BigInt(t) * 1000000n,
      isDirectory: () => s.dir, isFile: () => !s.dir, isSymbolicLink: () => false, isFIFO: () => false, isCharacterDevice: () => false, isBlockDevice: () => false, isSocket: () => false };
  };
  const stat = (p, o = {}) => { const s = disk.stat(disk.norm(p)); if (!s) throw bad('ENOENT'); return stats(disk.norm(p), s, !!o.bigint); };
  const fd = (h) => { const f = fds.get(h); if (!f) throw bad('EBADF'); return f; };
  const grow = (f, end) => { if (end > f.bytes.length) { const b = new Uint8Array(Math.max(end, f.bytes.length * 2)); b.set(f.bytes.subarray(0, f.size)); f.bytes = b; } };
  const keep = (f) => disk.write(f.path, f.bytes.slice(0, f.size));
  return {
    constants: O,
    statSync: stat, lstatSync: stat,
    fstatSync(h, o = {}) { const f = fd(h); return stats(f.path, f.dir ? { dir: true, size: 0 } : { dir: false, size: f.size }, !!o.bigint); },
    existsSync: (p) => !!disk.stat(disk.norm(p)),
    openSync(p, flags = 0, mode) {
      p = disk.norm(p); const s = disk.stat(p);
      if (s && s.dir) { const h = next++; fds.set(h, { path: p, dir: true }); return h; }
      if (!s && !(flags & O.O_CREAT)) throw bad('ENOENT');
      if (s && (flags & O.O_CREAT) && (flags & O.O_EXCL)) throw bad('EEXIST');
      const data = s && !(flags & O.O_TRUNC) ? disk.read(p) : null, bytes = data ? new Uint8Array(data) : new Uint8Array(0), h = next++;
      fds.set(h, { path: p, bytes, size: bytes.length });
      if (!s || (flags & O.O_TRUNC)) disk.write(p, new Uint8Array(0));
      return h;
    },
    closeSync(h) { fds.delete(h); },
    readSync(h, buf, off, len, pos) { const f = fd(h); if (f.dir) throw bad('EISDIR'); const at = pos ?? 0, n = Math.max(0, Math.min(len, f.size - at)); buf.set(f.bytes.subarray(at, at + n), off); return n; },
    writeSync(h, buf, off = 0, len = buf.length - off, pos = 0) { const f = fd(h); grow(f, pos + len); f.bytes.set(buf.subarray(off, off + len), pos); f.size = Math.max(f.size, pos + len); keep(f); return len; },
    ftruncateSync(h, n) { const f = fd(h); grow(f, n); if (n < f.size) f.bytes.fill(0, n, f.size); f.size = n; keep(f); },
    truncateSync(p, n) { const h = this.openSync(p, O.O_WRONLY); this.ftruncateSync(h, n); this.closeSync(h); },
    fsyncSync() {},
    readdirSync(p, o = {}) {
      p = disk.norm(p); const s = disk.stat(p); if (!s) throw bad('ENOENT'); if (!s.dir) throw bad('ENOTDIR');
      return disk.list(p).map((name) => { const t = disk.stat(p === '/' ? `/${name}` : `${p}/${name}`); const d = !!(t && t.dir);
        return o.withFileTypes ? { name: o.encoding === 'buffer' ? Uint8Array.from(name, (c) => c.charCodeAt(0) & 255) : name, isDirectory: () => d, isFile: () => !d, isSymbolicLink: () => false, isFIFO: () => false, isCharacterDevice: () => false, isBlockDevice: () => false, isSocket: () => false } : name; });
    },
    mkdirSync(p) { p = disk.norm(p); if (disk.stat(p)) throw bad('EEXIST'); disk.mkdir(p); },
    rmdirSync(p) { p = disk.norm(p); if (disk.list(p).length) throw bad('ENOTEMPTY'); disk.remove(p); },
    unlinkSync(p) { p = disk.norm(p); if (!disk.stat(p)) throw bad('ENOENT'); disk.remove(p); },
    renameSync(a, b) { a = disk.norm(a); b = disk.norm(b); const d = disk.read(a); if (!d) throw bad('ENOENT'); disk.write(b, d); disk.remove(a); },
    utimesSync() {}, futimesSync() {}, lutimesSync() {}, chmodSync() {}, fchmodSync() {}, chownSync() {}, fchownSync() {}, lchownSync() {},
    readlinkSync() { throw bad('EINVAL'); }, symlinkSync() { throw bad('EPERM'); }, linkSync() { throw bad('EPERM'); },
  };
}

/**
 * A program over SDL 3 compiled by PRISM (its env `sdl3`, vendor/prism/src/env/sdl3.js), in place of an application's
 * libSDL3.so and libmain.so: SDL's own Java (org.libsdl.app.SDLActivity) runs, and the natives it calls are answered here
 * from PRISM's SDL -- its surface's size, fingers and keys in, nativeRunMain the program's SDL_main, which returns once
 * SDL_AppInit has; then `every` frame one turn of SDL's callback loop, its picture to `screen`, its sound to `sound`;
 * `surface()` makes SDL's Surface the one the picture is on, true once it is.
 */
export function sdlJava(program, { size, every, screen, sound, charge, surface }) {
  const S = program.M.sdl3, [w, h] = size, timed = (f) => { const t0 = performance.now(); try { return f(); } finally { charge(performance.now() - t0); } };
  let paused = false, shown = -1, placed = false;
  const turn = () => {
    if (!paused && S.result === 0) {
      timed(() => S.iterate());
      if (S.frames !== shown) { shown = S.frames; if (!placed) placed = surface(); screen(S.frame, w, h); }
    }
    if (sound) fill(sound(), (n) => timed(() => S.mix(n)));
    return S.result === 0;
  };
  const natives = sdlNatives(S, { size, paused: (p) => { paused = p; }, run: () => { timed(() => S.start(program, ['app'])); every(turn); return NEVER; } });
  return { natives, call: (name, args) => (natives[name] ? natives[name](...args) : undefined) };
}

/**
 * The library of `bytes` loaded: { program, jni, gl, natives, load(), call(name, self, args, sig) }. `java`: the Java
 * side of jni.js's `vm` (invoke, get, set...); `disk`: the application's files; `cwd`: where it starts; `clock`: the
 * guest's seconds since 1970; `log`: what it prints; `charge(ms)`: the host's time a call took, given to the guest's clock --
 * no x86 instruction counts it, and a game timed by gettimeofday saw a frame go by in no time (Tux Rider: "FPS: 600").
 */
export function loadPrismLibrary(bytes, { java, disk, cwd = '/', clock, log = () => {}, charge = () => {}, name = 'lib.so', size = [854, 480], every = null, screen = () => {}, sound = null, surface = () => true }) {
  const { header, snapshot } = readHle(bytes);
  const program = loadSnapshot(snapshot, { shared: false });
  const say = (b) => log(new TextDecoder().decode(b));
  const kernel = fsKernel({ fs: diskFs(disk), cwd, argv: [name], envp: [], stdout: say, stderr: say, ...(clock ? { clock } : {}), sleep: false });
  const gl = { backend: typeof OffscreenCanvas === 'undefined' ? 'soft' : 'webgl', extensions: header.envOptions?.gl?.extensions ?? [] };
  // SDL 3's: the surface's size, its files' place, its clock.
  const sdl3 = { width: size[0], height: size[1], clock: sdlClock(clock ?? (() => Date.now() / 1000)), rate: 44100, prefPath: `${cwd.replace(/\/$/, '')}/files/`, log: (t) => log(t) };
  buildEnv(program.M, header.env, { kernel: { kernel }, wsock: { sockets: false }, gl, android: { vm: java }, sdl3, ...(header.envOptions?.dl ? { dl: { ...header.envOptions.dl } } : {}) });
  bindLateBuiltins(program);
  if (header.env.includes('sdl3')) {
    const sdl = sdlJava(program, { size, every, screen, sound, charge, surface });
    return { program, sdl: true, natives: new Map(Object.keys(sdl.natives).map((n) => [n, {}])), kernel, load() {}, has: () => true,
      // One not answered here gets Java's zero of its type.
      call: (method, self, args, sig) => { const r = sdl.call(method, args), t = sig.slice(sig.indexOf(')') + 1); return r !== undefined || t === 'V' ? r : /^[L[]/.test(t) ? null : t === 'Z' ? false : t === 'J' ? 0n : 0; } };
  }
  const jni = program.M.jni;
  return {
    program, jni, gl: program.M.gl, natives: jni.natives, kernel, has: (name) => jni.natives.has(name),
    /** Its C++ initialisers, then JNI_OnLoad, as System.loadLibrary does. */
    load: () => { const t0 = performance.now(); try { return jni.load(program); } finally { charge(performance.now() - t0); } },
    /** A native method it registered, with Java's arguments: objects as references of its own, booleans 0 or 1. */
    call(method, self, args, sig) {
      const types = sig.slice(1, sig.indexOf(')')).match(/\[*(?:L[^;]*;|[A-Z])/g) || [];
      const words = args.map((v, i) => (/^[L[]/.test(types[i]) ? jni.ref(v) : types[i] === 'Z' ? (v ? 1 : 0) : v));
      const t0 = performance.now(); let r;
      try { r = jni.call(method, self === null || self === undefined ? null : jni.ref(self), ...words); } finally { charge(performance.now() - t0); }
      const t = sig.slice(sig.indexOf(')') + 1);
      return t === 'V' ? undefined : /^[L[]/.test(t) ? jni.of(r) : t === 'Z' ? (r & 255) !== 0 : r;
    },
  };
}
