// run.mjs — a tools/x64-gl program on MIRAGE by hand: node tools/x64-gl/run.mjs [glxspin] [--i386] [args...]
// Prints its output, each frame's hash and the instructions it took; --shots=DIR writes the frames as PPM.
//
// --run=FILE: any program instead (a 64-bit intro, never run on the host), as /w/<its name> on a glibc tree:
// tools/x64-glibc/root (Debian's ld.so, libc, coreutils) and tools/x64-gl/root (build.mjs --root: xzcat, bash,
// dd, mktemp, chmod), the files beside it in /w too. An x86-64 ELF runs on cpu64; an i386 one (a dropper:
// vondehi's stub) on the i386 CPU until it execs an x86-64 program; a script by its #! interpreter.
// --max=N: guest instructions (default 3e9); --frames=N: stop after N frames (30); --trace: the system calls and
// library calls, the last 60 printed (--live: each library call as it is made).
import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runGL } from './harness.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), rest = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const name = rest.shift() || 'glxspin', i386 = flags.includes('--i386');
const shots = (flags.find((f) => f.startsWith('--shots=')) || '').slice(8);
const opt = (n) => (flags.find((f) => f.startsWith(`--${n}=`)) || '').slice(n.length + 3);
if (opt('run')) { await runFile(opt('run')); process.exit(0); }
const bin = join(DIR, i386 ? 'bin32' : 'bin');
const ld = i386 ? join(bin, 'ld-musl-i386.so.1') : join(DIR, '..', 'x64-dyn', 'lib', 'ld-musl-x86_64.so.1');
if (!existsSync(join(bin, name)) || !existsSync(ld)) { console.error(`no ${join(bin, name)} or ${ld}: node tools/x64-gl/build.mjs`); process.exit(2); }
const files = new Map([[i386 ? '/lib/ld-musl-i386.so.1' : '/lib/ld-musl-x86_64.so.1', readFileSync(ld)], ['/w/' + name, readFileSync(join(bin, name))]]);
const r = await runGL(new Uint8Array(readFileSync(join(bin, name))), ['/w/' + name, ...rest], { files, keep: () => !!shots });
process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr);
console.log(`status ${r.status} signal ${r.signal} instructions ${r.instret}${r.fault ? ' fault ' + JSON.stringify(r.fault) : ''}`);
if (r.unimplemented && r.unimplemented.size) console.log('unimplemented', [...r.unimplemented]);
r.frames.forEach((f, i) => console.log(`swap ${i} ${f.w}x${f.h} ${f.hash}`));
if (shots) {
  mkdirSync(shots, { recursive: true });
  r.frames.forEach((f, i) => {
    const rgb = Buffer.alloc(f.w * f.h * 3);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const s = (y * f.w + x) * 4, d = (y * f.w + x) * 3; rgb[d] = f.px[s]; rgb[d + 1] = f.px[s + 1]; rgb[d + 2] = f.px[s + 2]; }
    writeFileSync(join(shots, `${name}${i386 ? '-i386' : ''}-${String(i).padStart(2, '0')}.ppm`), Buffer.concat([Buffer.from(`P6\n${f.w} ${f.h}\n255\n`), rgb]));
  });
}

/** --run: a program from anywhere, on the glibc tree. */
async function runFile(path) {
  const files = new Map();
  const tree = (host, guest) => {
    if (!existsSync(host)) return;
    for (const n of readdirSync(host)) {
      const h = join(host, n), g = guest + '/' + n, st = statSync(h);
      if (st.isDirectory()) tree(h, g); else files.set(g, new Uint8Array(readFileSync(h)));
    }
  };
  tree(join(DIR, '..', 'x64-glibc', 'root'), '');
  tree(join(DIR, 'root'), '');
  const name = path.split('/').pop(), here = dirname(path);
  for (const n of readdirSync(here)) if (statSync(join(here, n)).isFile() && statSync(join(here, n)).size < 64 << 20) files.set('/w/' + n, new Uint8Array(readFileSync(join(here, n))));
  if (!files.has('/bin/bash') && files.has('/usr/bin/bash')) files.set('/bin/bash', files.get('/usr/bin/bash'));
  let bytes = files.get('/w/' + name), argv = ['/w/' + name, ...rest];
  // A script: its interpreter, from the tree.
  if (bytes[0] === 0x23 && bytes[1] === 0x21) {
    const line = new TextDecoder().decode(bytes.subarray(2, bytes.indexOf(10))).trim().split(/\s+/);
    if (!files.has(line[0])) { console.error('no interpreter', line[0]); process.exit(2); }
    bytes = files.get(line[0]); argv = [...line, ...argv];
  }
  const mixed = bytes[18] === 3 || bytes[18] === 6;
  const max = Number(opt('max') || 3e9), calls = [];
  const trace = flags.includes('--trace'), sys32 = [];
  // The i386 processes' calls: pid, number and result.
  let sys = null;
  const onLinux = (lx, mc) => {
    sys = lx;
    if (!trace) return;
    const sc = lx.syscall;
    lx.syscall = () => {
      const n = mc.cpu.reg[0] >>> 0, pid = lx.pid;
      sc();
      if (n < 0x48000000) { sys32.push(`${pid}:${n}=${mc.cpu.reg[0] | 0}`); if (sys32.length > 400) sys32.splice(0, 200); }
    };
  };
  // A desktop session's environment: vondehi takes envp as ESP+18h, past the first few strings, so with
  // three it read the auxiliary vector as strings (EFAULT).
  const env = ['PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/root', 'DISPLAY=:0', 'TERM=xterm', 'LANG=C.UTF-8', 'USER=root', 'LOGNAME=root', 'SHELL=/bin/sh', 'PWD=/w', 'XDG_RUNTIME_DIR=/tmp'];
  const r = await runGL(bytes, argv, { files, env, mixed, max, maxFrames: Number(opt('frames') || 30), onLinux, keep: (i) => !!shots && i < 2, trace: trace ? (n, a) => { if (flags.includes('--live')) console.error('call', n, a.slice(0, 6).map((v) => typeof v === 'number' ? v.toString(16) : v).join(',')); calls.push(n + '(' + a.map((v) => typeof v === 'number' ? v.toString(16) : v).join(',') + ')'); if (calls.length > 400) calls.splice(0, 200); } : null });
  process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr);
  console.log(`status ${r.status} signal ${r.signal} instructions ${r.instret}${r.fault ? ' fault ' + JSON.stringify(r.fault) : ''}`);
  if (r.unimplemented && r.unimplemented.size) console.log('unimplemented', [...r.unimplemented]);
  if (r.syscalls) console.log('last system calls:', r.syscalls.slice(-60).join(' '));
  if (trace && sys32.length) console.log("last i386 system calls (pid:number=result):", sys32.slice(-60).join(" "));
  if (trace) console.log('last library calls:', calls.slice(-60).join(' '));
  console.log(`frames ${r.frames.length}`);
  r.frames.forEach((f, i) => { if (i < 4 || i === r.frames.length - 1) console.log(`frame ${i} ${f.w}x${f.h} ${f.hash}`); });
  // Pictures a program wrote as files (City At Night's BMP, which its script hands to xdg-open): into --shots too.
  const pictures = [...sys.fs.keys()].filter((g) => /\.(bmp|ppm|png|tga)$/i.test(g) && !files.has(g));
  if (pictures.length) console.log('pictures written:', pictures.join(' '));
  if (shots && pictures.length) {
    mkdirSync(shots, { recursive: true });
    for (const g of pictures) writeFileSync(join(shots, g.split('/').pop()), sys.readFile(g));
  }
  if (shots && r.frames.length) {
    mkdirSync(shots, { recursive: true });
    for (const i of [0, r.frames.length - 1]) {
      const f = r.frames[i]; if (!f.px) continue;
      const rgb = Buffer.alloc(f.w * f.h * 3);
      for (let j = 0; j < f.w * f.h; j++) { rgb[3 * j] = f.px[4 * j]; rgb[3 * j + 1] = f.px[4 * j + 1]; rgb[3 * j + 2] = f.px[4 * j + 2]; }
      writeFileSync(join(shots, `${name}-${String(i).padStart(3, '0')}.ppm`), Buffer.concat([Buffer.from(`P6\n${f.w} ${f.h}\n255\n`), rgb]));
    }
  }
}
