// run.mjs — recompile a DOS intro to C (x86c.mjs), compile the C with PRISM (vendor/prism), run it
// headless, and hold every frame to MIRAGE's at the same guest instruction count (oracle.mjs).
//
//   node tools/recomp/run.mjs tube [--frames=60] [--goto] [--bench] [--warmup=20] [--no-count]
//   node tools/recomp/run.mjs tube --web    the page's static bundle (out/web/tube.js, .bin): tools/recomp/web/
//
// A frame is a frame point of the C (port 60h, INT 16h, or a never-polling program's main-loop head:
// rc.h turns all three into a read of port 60h), sampled through PRISM's port table. The key
// answered is MIRAGE's with nothing pressed, until the last frame, where it is ESC (1) so the intro
// leaves by its own exit path. The volatile immediates are those native.mjs found
// (out/<name>.volatile.json): run it first for a program that rewrites its code.
//
// --bench: no comparison; ms per frame over the same instruction counts for MIRAGE's dynamic
// recompiler (in this process, its normal configuration) and then PRISM, sequentially.
//
// PRISM's walls, measured (PRISM 6391e47, node 22; the reproducers are tools/recomp/walls/):
//   * fmod() is emitted as M.rt.fmod(...), a call through the runtime object, where sin/cos/sqrt are
//     Math.x now: 20 M fmods in a loop 203 ms, the same remainder as x - floor(x/y)*y 30 ms (6.8x).
//     rc.h's 3DAh beam paid it twice a read until it was cached.
//   * a static function that calls another static function is not inlined through: 50 M calls of
//     f(x) whose body calls g(x) 451 ms, with g written into f 277 ms (1.6x; clang: equal). Every C
//     function is a rebindable binding in the output (`case "name": name=fn`), and each begins with
//     `var _fp=M.sp-0|0`. x86c's FIST helper is self-contained for that (tube 3.29 -> 2.65 ms a
//     frame), rc_inp is a macro.
//   * a label makes the whole function PRISM's goto state machine (a switch dispatch per jump), which
//     is why x86c emits structured loops (tube 1.7x slower as gotos).
//   * (history) libm calls were `M.rt.cos(...)` until 6391e47 (lattice 61 -> 42 ms a frame).
//   * a function too big for TurboFan: V8 declines to optimise it ("Function is too big to be
//     optimized", node --trace-opt) and it runs in Maglev. qblove's rc_main is 70 KB of C, 189 KB of
//     JavaScript (128 KB without its timer checks): PRISM emits some 430 bytes of JavaScript an
//     instruction, a `var` for every temporary. 9 M instructions a second under PRISM, 65 M in MIRAGE,
//     2.3 G natively from the same C.
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { join } from 'path';
import { OUT, prepare, translate, loadKeys } from './common.mjs';
import { oracleHashes, frameHash, mirageMachine, textMode, textFrame } from './oracle.mjs';
import { IDLE_KEY } from './native.mjs';
import { buildTarget } from '../../vendor/prism/src/target.js';
import { snapshotProgram } from '../../vendor/prism/src/compile.js';
import { mkdirSync } from 'fs';

/** Translate and compile with PRISM; returns the PRISM program. */
export function build(name, prep, opts = {}) {
  const { tr, file, ms: tms } = translate(name, prep, opts);
  const t1 = performance.now();
  // The sound's files (rc_sound.h: RC_SNDLOG, RC_OPLRAW), if this process names them, are the program's environment.
  const senv = Object.fromEntries(['RC_SNDLOG', 'RC_OPLRAW'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const { program } = buildTarget({ name: `recomp/${name}`, dir: OUT, units: { list: [file] }, defines: { RC_PRISM: '1' },
    env: { stdio: { env: senv }, go32: {}, ports: {}, vgadac: {} }, compile: { memory: 16 } }, { root: OUT });
  const t2 = performance.now();
  if (program.failures?.length) throw new Error(`PRISM refused: ${program.failures.map((f) => `${f.fn}: ${f.message}`).join('; ')}`);
  if (program.undefined?.length) throw new Error(`PRISM: undefined ${program.undefined.map((u) => u.name).join(', ')}`);
  writeFileSync(join(OUT, file.replace(/\.c$/, '.js')), program.src);
  return { program, tr, file, ms: { translate: tms, prism: t2 - t1 } };
}

/**
 * The page's build (--web): the same C with RC_REALTIME (the beam answered by the page's worker on the real
 * clock), compiled by PRISM and written as a static bundle -- out/web/<name>.js (the emitted program as an ES
 * module) and .bin (its memory image), as PRISM's tools/bundle.mjs writes them -- which tools/recomp/web/
 * loads with no compiler: `node tools/oasis.mjs serve --static`, then /tools/recomp/web/?intro=<name>.
 */
export function buildWeb(name, prep, opts = {}) {
  const { file } = translate(name, prep, opts);
  let snap = null;
  buildTarget({ name: `recomp/${name}`, dir: OUT, units: { list: [file] }, defines: { RC_PRISM: '1', RC_REALTIME: '1' },
    env: ['stdio', 'go32', 'ports', 'vgadac'], compile: { memory: 16 } }, { root: OUT, onProgram: (p) => { snap = snapshotProgram(p); } });
  const dir = join(OUT, 'web'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.js`), [
    `// ${name} -- a static bundle of tools/recomp/run.mjs --web: JavaScript emitted by PRISM from the C x86c.mjs made of the intro.`,
    `export const meta = ${JSON.stringify(snap.meta)};`,
    `export const env = ${JSON.stringify(['stdio', 'go32', 'ports', 'vgadac'])};`,
    `export const factory = (function(){\n${snap.src}\n})();`, ''].join('\n'));
  writeFileSync(join(dir, `${name}.bin`), snap.image);
  return { js: join(dir, `${name}.js`), bin: join(dir, `${name}.bin`) };
}

/** Run the PRISM build; `onFrame(i, fb, dac, ic)` at each frame point. */
export function runPrism(program, { frames, key = IDLE_KEY, onFrame, argv0 = 'PROG', every = 1 }) {
  const M = program.M;
  const ic = M.mod.symbols.get('rc_ic')?.addr;
  let n = 0;
  M.machine.onPortRead(0x60, () => {
    n++;
    if (n % every && n < frames) return key;    // --every=K: only each K-th frame point is a frame
    const fb = textMode(M.u8[0x449]) ? textFrame(M.u8) : M.u8.subarray(0xa0000, 0xa0000 + 64000);
    const dac = Uint8Array.from(M.dac.palette, (v) => v >> 2);
    onFrame?.(n, fb, dac, ic !== undefined ? M.mod.dv.getFloat64(ic, true) : NaN);
    return n >= frames ? 1 : key;
  });
  const r = program.run([`C:\\PROG\\${argv0.toUpperCase()}.COM`]);
  return { frames: n, ...r };
}

/** MIRAGE (normal configuration, this process): ms for each stretch between the given counts. */
export async function mirageTimes(path, counts) {
  const m = await mirageMachine(path);
  const t = [];
  let last = performance.now();
  for (const n of counts) {
    while (!m.fault() && !m.dos.programDone && m.cpu.cycles < n) m.mc.runSlice(Math.max(1, Math.floor((n - m.cpu.cycles) / 192)));
    const now = performance.now(); t.push(now - last); last = now;
  }
  return t;
}

const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  const flag = (k) => args.includes(`--${k}`);
  const name = args.find((a) => !a.startsWith('--')) ?? 'tube';
  const EVERY = +opt('every', 1);
  const FRAMES = +opt('frames', 30);
  const prep = await prepare(name);
  if (opt('keys', null)) prep.keys = loadKeys(opt('keys'));   // a key script (common.mjs loadKeys)
  if (flag('web')) {
    const { js, bin } = buildWeb(name, prep, { structured: !flag('goto') });
    console.log(`${name}: ${js} and ${bin}\n  node tools/oasis.mjs serve --static   then   /tools/recomp/web/?intro=${name}`);
    process.exit(0);
  }
  if (!flag('bench')) {
    const { program, tr, file, ms } = build(name, prep, { structured: !flag('goto'), allCalls: flag('functions') });
    console.log(`${name}: ${tr.nInsns} instructions, ${tr.nBlocks} blocks, ${tr.mode}${tr.structureRefused ? ` (${tr.structureRefused})` : ''} -> ${file}: ${tr.c.length} bytes of C; `
      + `${program.src.length} bytes of JavaScript; translate ${ms.translate.toFixed(1)} ms, PRISM ${ms.prism.toFixed(0)} ms`);
    const got = [];
    const r = runPrism(program, { frames: FRAMES * EVERY, every: EVERY, argv0: name, onFrame: (i, fb, dac, ic) => got.push({ i, ic, hash: frameHash(fb, dac) }) });
    const want = got.length ? oracleHashes(prep.path, got.map((g) => g.ic), { irq: tr.irq, keys: prep.keys }) : [];
    let same = 0, first = null;
    got.forEach((g, k) => { if (want[k]?.hash === g.hash) same++; else if (!first) first = g; });
    console.log(`${got.length} frames (last at instruction ${got.at(-1)?.ic}): ${same} identical to MIRAGE at the same instruction count; exit code ${r.code}`
      + `${first ? `; first difference at frame ${first.i} (instruction ${first.ic})` : ''}`);
    // The program's own end (rc.h rc_end), held to MIRAGE's: the same count.
    // What the C's sound made (rc_sound.h), as rc_sdl.c prints it at the end of the native build's run.
    const sym = (s) => program.M.mod.symbols.get(s)?.addr, dv = program.M.mod.dv;
    if (sym('rc_oplHash') !== undefined) console.log(`sound: OPL ${dv.getFloat64(sym('rc_oplCount'), true)} samples ${dv.getUint32(sym('rc_oplHash'), true).toString(16).padStart(8, '0')}, `
      + `speaker ${dv.getFloat64(sym('rc_spkCount'), true)} changes ${dv.getUint32(sym('rc_spkHash'), true).toString(16).padStart(8, '0')}`);
    const end = /END ([\d.]+)$/m.exec(r.stdout ?? '');
    if (end) {
      const k = oracleHashes(prep.path, [+end[1] + 1], { irq: tr.irq, keys: prep.keys })[0];
      console.log(`the program ended at instruction ${end[1]}; MIRAGE ${k.done ? `ended at ${k.at}` : `ran on to ${k.at}`}${k.done && k.at === +end[1] ? ' (the same)' : ' (DIFFERENT)'}`);
    }
    if (r.stdout) console.log(r.stdout.trim().split('\n').filter((l) => !/END \d+$/.test(l)).slice(0, 10).join('\n'));
    writeFileSync(join(OUT, `${name}.prism.json`), JSON.stringify({ frames: got.length, same, code: r.code, ic: got.map((g) => g.ic) }));
  } else {
    const WARM = +opt('warmup', 10), N = FRAMES;
    const { program, ms } = build(name, prep, { count: !flag('no-count'), structured: !flag('goto'), allCalls: flag('functions') });
    const pt = [], ics = [];
    let last = performance.now();
    runPrism(program, { frames: (WARM + N) * EVERY, every: EVERY, argv0: name, onFrame: (i, fb, dac, ic) => { const t = performance.now(); pt.push(t - last); ics.push(ic); last = t; } });
    // MIRAGE over the same counts (when the C counts; --no-count gives no counts to follow).
    let mm = null;
    if (!flag('no-count')) { const mt = await mirageTimes(prep.path, ics); mm = med(mt.slice(WARM)); }
    const pm = med(pt.slice(WARM));
    const ipf = (ics.at(-1) - ics[WARM - 1]) / N;
    console.log(JSON.stringify({ name, frames: N, warmup: WARM, insnPerFrame: Math.round(ipf),
      mirage: mm && { msPerFrame: +mm.toFixed(2), mips: +(ipf / mm / 1000).toFixed(1) },
      prism: { msPerFrame: +pm.toFixed(2), mips: +(ipf / pm / 1000).toFixed(1), compileMs: Math.round(ms.prism) },
      speedup: mm && +(mm / pm).toFixed(2) }));
  }
}
