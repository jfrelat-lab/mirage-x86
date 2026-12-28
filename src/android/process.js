// process.js — a program an application starts beside itself (lib/x86/lib*.so, an executable under a library's name) and
// Java's ProcessBuilder over it. The program is put in the same address space, with copies of its own of the libraries it
// needs, and run as a function is: from its entry to its exit, when what it says is first asked for.
import { loadSo, needs } from './elf.js';
import { bionic } from './bionic.js';

/** `kit`: { lx, cpu, guest, disk, stub(name, sig, fn), log, properties, base }. Returns run({ argv, env, cwd, input }, then({ code, out, err })). */
export function programs({ lx, cpu, guest, disk, stub, log, properties, base }) {
  const made = new Map();
  /** The program at a path, its libraries beside it, put in memory once; `fresh`: what they may write, as it was. */
  const load = (path, bytes) => {
    let now = null; const say = (fd, b) => { (fd === 2 ? now.err : now.out).push(b); };
    const c = bionic({ lx, guest, disk, cwd: '/', env: {}, log, properties, out: say, over: (n) => { const { at, sp } = now; now.code = n; cpu.reg[4] = sp; cpu.eip = at; return 0; } });
    c.fns.__libc_init = ['pppp', (x, raw, leave, main) => guest.callThen(main, now.args, 'i32', (n) => c.fns.exit[1](x, n))];
    const own = new Map(), names = new Map(), resolve = (n) => { if (c.data[n]) return c.data[n](); if (own.has(n)) return own.get(n); if (!names.has(n)) { const f = c.fns[n]; names.set(n, f ? stub(n, f[0], f[1]) : stub(n, '', () => { throw new Error(`mirage-android: ${n} is called and not made yet`); })); } return names.get(n); };
    const dir = path.slice(0, path.lastIndexOf('/') + 1), libs = [], seen = new Set(), put = (b) => { for (const n of needs(b)) { const l = !seen.has(n) && disk.read(dir + n); seen.add(n); if (l) put(l); } const l = loadSo(lx, b, base, resolve); base = (l.end + 0x1ffff) & ~0xffff; libs.push(l); for (const [n, p] of l.exports) if (!own.has(n)) own.set(n, p); return l; };
    const { entry } = put(bytes), fresh = libs.flatMap((l) => l.written.map(([a, n]) => [a, lx.rdBytes(a, n)])); let used = false;
    return { begin(run) { now = { ...run, out: [], err: [], code: 0 }; c.stdin(run.input); if (used) for (const [a, b] of fresh) lx.wrBytes(a, b); used = true; return now; }, entry, init: libs.flatMap((l) => l.init) };
  };
  return ({ path, argv, input }, then) => {
    const bytes = disk.read(path); if (!bytes) return then(null); if (!made.has(path)) made.set(path, load(path, bytes));
    const p = made.get(path), words = argv.map((a) => guest.string(a)), v = guest.malloc(4 * words.length + 8); [...words, 0, 0].forEach((w, i) => guest.set32(v + 4 * i, w));
    const now = p.begin({ input, args: [words.length, v, v + 4 * words.length] }), init = [...p.init], all = (l) => { const b = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { b.set(x, i); i += x.length; } return b; };
    const step = () => {
      const last = !init.length, sp = cpu.reg[4] >>> 0; if (!last) return guest.callThen(init.shift(), [], 'void', step);
      guest.callThen(p.entry, [], 'void', () => { guest.free(v); return then({ code: now.code, out: all(now.out), err: all(now.err) }); }); now.sp = (sp & ~15) >>> 0; now.at = guest.get32(now.sp - 4); return undefined;
    };
    return step();
  };
}

const S = 'Ljava/lang/String;', LIST = 'Ljava/util/List;', PB = 'Ljava/lang/ProcessBuilder;', PR = 'Ljava/lang/Process;', IS = 'Ljava/io/InputStream;', OS = 'Ljava/io/OutputStream;', F = 'Ljava/io/File;', MAP = 'Ljava/util/Map;', CHILD = 'Lmirage/Child;', TO = 'Ljava/io/ByteArrayOutputStream;', IN = 'Ljava/io/ByteArrayInputStream;';
/** `kit`: { ev, listOf, items, disk }. */
export function processes(vm, { ev, listOf, items, disk }) {
  const { define, also, find, create, raise } = vm, none = () => {};
  /**
   * The program run, once, when what it says or its end is asked for: what was written to it by then is all it reads, and
   * reading what it says never waits (a method that may wait makes every one of its name wait).
   */
  function* ended(p) { if (!p.done) { const w = vm.atOnce(p.to, 'toByteArray', '()[B'), r = yield { program: true, path: p.path, argv: p.argv, input: new Uint8Array(w.buffer, w.byteOffset, w.length) }; p.done = r || { code: 127, out: new Uint8Array(0), err: new Uint8Array(0) }; if (p.one) p.done.out = Uint8Array.of(...p.done.out, ...p.done.err); } return p.done; }
  const said = (b) => create(find(IN), '([B)V', new Int8Array(b.buffer, b.byteOffset, b.length));
  define(PR, { methods: { '<init>()V': none, 'isAlive()Z': function () { return !this.done; }, [`destroyForcibly()${PR}`]: function () { return this; } } });
  define(CHILD, { extends: PR, fields: { path: '', argv: null, to: null, out: null, err: null, done: null, one: false }, methods: { [`wait getInputStream()${IS}`]: function* () { yield* ended(this); return (this.out ||= said(this.done.out)); }, [`wait getErrorStream()${IS}`]: function* () { yield* ended(this); return (this.err ||= said(this.done.err)); }, [`getOutputStream()${OS}`]: function () { return this.to; }, 'wait waitFor()I': function* () { return (yield* ended(this)).code; }, 'wait exitValue()I': function* () { return (yield* ended(this)).code; }, 'destroy()V': function () { this.done ||= { code: 143, out: new Uint8Array(0), err: new Uint8Array(0) }; } } });
  const start = (argv, dir, one) => {
    const path = argv.length ? disk.norm(argv[0], dir || '/') : ''; if (!disk.stat(path) || disk.stat(path).dir) throw raise('Ljava/io/IOException;', `Cannot run program "${argv[0]}": error=2, No such file or directory`);
    return ev(CHILD, { path, argv, to: create(find(TO), '()V'), one });
  };
  define(PB, { fields: { l: null, dir: null, env: null, one: false }, methods: { [`<init>([${S})V`]: function (a) { this.l = listOf([...a]); }, [`<init>(${LIST})V`]: function (l) { this.l = l; }, [`command()${LIST}`]: function () { return this.l; }, [`command([${S})${PB}`]: function (a) { this.l = listOf([...a]); return this; }, [`command(${LIST})${PB}`]: function (l) { this.l = l; return this; }, [`directory()${F}`]: function () { return this.dir; }, [`directory(${F})${PB}`]: function (d) { this.dir = d; return this; }, [`environment()${MAP}`]: function () { return (this.env ||= create(find('Ljava/util/HashMap;'), '()V')); }, 'redirectErrorStream()Z': function () { return this.one; }, [`redirectErrorStream(Z)${PB}`]: function (v) { this.one = !!v; return this; }, [`start()${PR}`]: function () { return start([...items(this.l)], this.dir && this.dir.path, this.one); } } });
  also('Ljava/lang/Runtime;', { [`exec([${S})${PR}`]: (a) => start([...a]), [`exec(${S})${PR}`]: (s) => start(s.trim().split(/\s+/)), [`exec([${S}[${S})${PR}`]: (a) => start([...a]), [`exec([${S}[${S}${F})${PR}`]: (a, e, d) => start([...a], d && d.path) });
}
