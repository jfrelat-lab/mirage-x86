// mirage.mjs — Ruby on MIRAGE-LINUX: Docker Hub's i386/ruby image (oasis/images/linux/docker-ruby-3.4-alpine.json,
// laid out by tools/oasis.mjs in ~/.cache/oasis), CRuby itself on the i386 CPU and src/linux.js, run as
// `docker run -v <dir>:/w -w /w <image> <argv>` runs it: the files in /w, /w the working directory, the image's
// environment (Config.Env) and TZ=UTC. Returns what it printed, its status, the files it left in /w, and the
// instructions it took (the machine's count, the same on any host) and the host time.
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { Machine } from '../../src/machine.js';
import { installLinux } from '../../src/linux.js';
import { linuxRoot, hostOver } from '../oasis.mjs';

export const IMAGE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'oasis', 'images', 'linux', 'docker-ruby-3.4-alpine.json');
export const manifest = () => JSON.parse(readFileSync(IMAGE, 'utf8'));
/** The image's layers are in the cache (nothing is fetched by a check). */
export const cached = () => manifest().layers.every((l) => existsSync(join(process.env.OASIS_CACHE || join(homedir(), '.cache', 'oasis'), 'layers',
  createHash('sha256').update(JSON.stringify(l)).digest('hex').slice(0, 16), '.oasis-done')));
/** The image's digest, for `docker run` on the host: the same bytes on both sides. */
export const dockerRef = () => manifest().layers[0].docker;
export const ENV = () => [...Object.entries(manifest().entry.env).filter(([k]) => k !== 'TERM').map(([k, v]) => `${k}=${v}`), 'TZ=UTC'];

let host = null;
export async function runRuby(argv, { files = {}, stdin = '', env = [], limit = 4e10, tty = null } = {}) {
  host = host || hostOver(await linuxRoot(manifest()));
  const x87 = process.env.MIRAGE_X87 || manifest().machine.x87;   // the image's: "exact" (musl's arithmetic needs the 64-bit significand)
  const exact = x87 === 'exact' ? { x87: 'exact', fpuExact: (await import('../../src/fpu-exact.js')).installFPUExact } : {};
  const mc = new Machine({ memSize: 256 << 20, ramSize: 256 << 20, cpu: 'pentium4', ...exact });
  const out = [], err = [];
  const echo = !!process.env.RUBY_ECHO;          // RUBY_ECHO=1: what it prints, as it prints it, on our stderr (a run that hangs)
  const lx = installLinux(mc, { onOutput: (fd, b) => { (fd === 2 ? err : out).push(...b); if (echo) process.stderr.write(Buffer.from(b)); } });
  lx.host = host;
  const enc = new TextEncoder();
  lx.mkdir('/w'); lx.mkdir('/tmp');
  for (const [f, c] of Object.entries(files)) lx.addFile('/w/' + f, typeof c === 'string' ? enc.encode(c) : c);
  lx.chdir('/w');
  lx.epoch = 1700000000;
  lx.stdin = enc.encode(stdin);
  // A command found on the image's PATH, as docker run finds it; argv[0] its path, as a shell's exec gives it
  // (a #! script -- irb, gem -- reaches its interpreter by that path).
  const PATH = manifest().entry.env.PATH.split(':');
  const prog = argv[0].includes('/') ? argv[0] : PATH.map((d) => d + '/' + argv[0]).find((p) => lx.readFile(p)) || argv[0];
  argv = [prog, ...argv.slice(1)];
  let screen = '';
  if (tty) { lx.consoleStdio(); lx.console = { write: (b) => { screen += Buffer.from(b).toString('latin1'); } }; }
  lx.load(lx.readFile(prog), argv, [...ENV(), ...(tty ? ['TERM=xterm-256color'] : []), ...env]);
  const t0 = performance.now(), c0 = mc.cpu.cycles;
  if (tty) {                                     // the console's keyboard: a line typed each time the program waits for one
    const settle = () => { for (let n = 0; !lx.done && n < 200000; n++) { mc.runSlice(20000); if (mc.blocked) return; } };
    settle();
    for (const l of tty) { if (lx.done) break; lx.ttyInput([...l].map((c) => c.charCodeAt(0))); mc.blocked = false; settle(); }
  } else {
    while (!lx.done && mc.cpu.cycles - c0 < limit) { mc.runSlice(200000); if (mc.pending) await lx.settle(); }
  }
  const secs = (performance.now() - t0) / 1000, instr = mc.cpu.cycles - c0;
  const dec = (b) => Buffer.from(b).toString('latin1');
  const left = {};
  for (const [k, n] of [...lx.fs].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!k.startsWith('/w/') || lx.gone.has(k)) continue;
    left[k.slice(3) + (n.dir ? '/' : '')] = n.dir ? '' : n.link !== undefined ? '-> ' + n.link : dec(n.data.subarray(0, n.size));
  }
  const r = { out: dec(out), err: dec(err), status: lx.done ? lx.status : -1, files: left, instr, secs, screen };
  if (!lx.done) for (const q of [lx, ...lx.procs]) if (q.wasm && q.wasm.end) q.wasm.end();
  mc.rec.reset();                                // one machine per process at a time: the next starts clean
  return r;
}
