// test-x64-pc.mjs — the x86-64 PC: the 32-bit PC's BIOS and devices with an x86-64 CPU (profile
// 'x86-64', src/cpu64/pclong.js), booted the way a PC boots, from the BIOS to long mode.
//
//   node tools/test-x64-pc.mjs [-v]
//   node tools/test-x64-pc.mjs --build      # reassemble tools/x64-pc/longboot.bin (nasm)
//   node tools/test-x64-pc.mjs --capture    # rewrite the expected files from QEMU (qemu-system-x86_64)
//
// 1. tools/x64-pc/longboot.asm (committed with its longboot.bin): a floppy whose boot sector loads
//    the rest with INT 13h, asks E820, enters protected mode, builds page tables, sets EFER.LME and
//    CR0.PG and far-jumps into 64-bit code -- the hand-over from the 32-bit core to cpu64 -- then prints
//    on COM1 and the text screen what it sees in long mode (CPUID, x86-64-v2 instructions, string I/O,
//    far JMP/CALL through memory, #UD and IRQ 0 through a 64-bit IDT). Both cpu64 engines; the serial
//    transcript must be QEMU's (expected.txt, `-cpu Nehalem`) and the screen must show the same lines.
// 2. memtest86+ (boot/memtest86plus/memtest.iso, x86-64, El Torito floppy emulation): booted to its
//    test screen, whose machine-independent parts must be QEMU's (memtest-expected.txt), running its
//    tests with no error.
// 3. Tiny Core Linux CorePure64 (boot/tinycore64/CorePure64-17.1.iso): ISOLINUX from the ATAPI CD-ROM,
//    the kernel's real-mode setup, its decompressor, the 64-bit kernel and its initrd to the shell's
//    prompt on the VGA console, as on QEMU (tc-expected.txt); then `uname -m` typed at it.
// 2 and 3 are skipped when the image is absent (boot/ is never committed).

import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Machine, PIT_HZ } from '../src/machine.js';
import { installBIOS } from '../src/bios.js';
import { bootSector, bootCD } from '../src/boot.js';
import { enterLongMode } from '../src/cpu64/pclong.js';
import { loadFonts } from './harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const DIR = join(HERE, 'x64-pc');
const MEMTEST = join(ROOT, 'boot/memtest86plus/memtest.iso');
const TC = join(ROOT, 'boot/tinycore64/CorePure64-17.1.iso');
const verbose = process.argv.includes('-v');
const FLOPPY = 1474560;
const floppy = () => { const b = readFileSync(join(DIR, 'longboot.bin')), f = new Uint8Array(FLOPPY); f.set(b); return f; };
const screenOf = (u8, rows = 25) => {
  const out = [];
  for (let y = 0; y < rows; y++) { let l = ''; for (let x = 0; x < 80; x++) { const c = u8[0xb8000 + (y * 80 + x) * 2]; l += c >= 32 && c < 127 ? String.fromCharCode(c) : c ? '.' : ' '; } out.push(l.replace(/\s+$/, '')); }
  return out;
};

if (process.argv.includes('--build')) {
  execFileSync('nasm', ['-f', 'bin', '-o', join(DIR, 'longboot.bin'), join(DIR, 'longboot.asm')], { stdio: 'inherit' });
  console.log('tools/x64-pc/longboot.bin rebuilt');
  process.exit(0);
}
if (process.argv.includes('--capture')) await capture();
else await main();

// ---- QEMU ----

function qemu(args, secs, { keys = [], at = 0, settle = 3 } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'x64pc-')), serial = join(tmp, 'serial.txt'), text = join(tmp, 'b8000');
  const q = spawn('qemu-system-x86_64', [...args, '-display', 'none', '-no-reboot', '-serial', `file:${serial}`, '-monitor', 'stdio',
    '-device', 'isa-debug-exit,iobase=0xf4,iosize=4'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  return new Promise((resolve) => {
    let exited = false;
    q.on('exit', () => { exited = true; });
    (async () => {
      if (keys.length) { await sleep(at * 1000); for (const k of keys) { if (!exited) q.stdin.write(`sendkey ${k}\n`); await sleep(150); } await sleep(settle * 1000); }
      else await sleep(secs * 1000);
      if (!exited) { q.stdin.write(`pmemsave 0xb8000 4000 "${text}"\n`); await sleep(1000); q.stdin.write('quit\n'); await sleep(500); q.kill('SIGKILL'); }
      let screen = [];
      if (existsSync(text)) { const u = new Uint8Array(0xb8000 + 4000); u.set(readFileSync(text), 0xb8000); screen = screenOf(u); }
      resolve({ serial: existsSync(serial) ? readFileSync(serial, 'latin1').replace(/\r/g, '') : '', screen });
    })();
  });
}

async function capture() {
  const tmp = mkdtempSync(join(tmpdir(), 'x64pc-')), img = join(tmp, 'longboot.img');
  writeFileSync(img, floppy());
  const r = await qemu(['-M', 'pc', '-cpu', 'Nehalem', '-m', '64', '-drive', `format=raw,file=${img},if=floppy,index=0`, '-boot', 'a'], 15);
  if (!r.serial.includes('done')) { console.log('QEMU did not finish:\n' + r.serial); process.exit(1); }
  writeFileSync(join(DIR, 'expected.txt'), r.serial);
  console.log(`tools/x64-pc/expected.txt: ${r.serial.split('\n').length - 1} lines from QEMU`);
  if (existsSync(MEMTEST)) {
    const m = await qemu(['-M', 'pc', '-cpu', 'Nehalem', '-m', '256', '-cdrom', MEMTEST, '-boot', 'd'], 10);
    writeFileSync(join(DIR, 'memtest-expected.txt'), m.screen.join('\n') + '\n');
    console.log('tools/x64-pc/memtest-expected.txt: memtest86+ screen from QEMU');
  }
  if (existsSync(TC)) {
    const t = await qemu(['-M', 'pc', '-cpu', 'Nehalem', '-m', '256', '-cdrom', TC, '-boot', 'd'], 0,
      { at: 5, keys: ['ret'], settle: 150 });
    writeFileSync(join(DIR, 'tc-expected.txt'), t.screen.join('\n') + '\n');
    console.log('tools/x64-pc/tc-expected.txt: CorePure64 screen from QEMU');
  }
  process.exit(0);
}

// ---- MIRAGE ----

/** The x86-64 PC as boot.html builds it, with COM1, headless (the PIT off cpu.cycles). */
function machine(engine, memMiB = 64, mips = 0) {
  const mc = new Machine({ memSize: memMiB << 20, cpu: 'x86-64', mips, longMode: (m) => enterLongMode(m, { engine }) });
  installBIOS(mc, { ems: false, serial: true });
  loadFonts(mc);
  let out = '';
  mc.serial.onTx = (b) => { out += String.fromCharCode(b); };
  mc.stopped = null;
  mc.onPortWrite(0xf4, (_p, _s, v) => { mc.stopped = `debug-exit ${v & 0xff}`; });
  mc.onError = (e) => { mc.stopped = mc.stopped || String(e.message || e); };
  return { mc, serial: () => out.replace(/\r/g, '') };
}

/** Run until `until()` or the stop, at most `maxInstr` 64-bit instructions after the hand-over. */
function run(mc, until, maxInstr, wallMs = 600e3) {
  const t0 = Date.now();
  while (!mc.stopped && !until() && Date.now() - t0 < wallMs) {
    mc.pumpKeyboard();
    mc.runSlice(20000);
    if (mc.cpu64 && mc.cpu64.instret > maxInstr) break;
    if (!mc.cpu64 && mc.cpu.cycles > 4e9) break;
  }
  return Date.now() - t0;
}

async function main() {
  let pass = 0, fail = 0, skip = 0;
  const ok = (cond, name, detail = '') => {
    if (cond) { pass++; if (verbose) console.log(`ok   ${name}`); }
    else { fail++; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
  };

  // 1. The boot test floppy, on both engines.
  const expected = readFileSync(join(DIR, 'expected.txt'), 'latin1');
  for (const engine of ['interp', 'rec']) {
    const { mc, serial } = machine(engine);
    mc.disk.attach(0x00, floppy());
    bootSector(mc, floppy(), { drive: 0 });
    run(mc, () => false, 50e6, 60e3);
    const got = serial();
    ok(!!mc.cpu64, `longboot (${engine}): the CPU was handed over to cpu64`);
    ok(mc.stopped === 'debug-exit 0', `longboot (${engine}): stops at port F4h`, String(mc.stopped));
    const e = expected.split('\n'), g = got.split('\n');
    for (let i = 0; i < e.length; i++) ok(g[i] === e[i], `longboot (${engine}) line ${i + 1}: ${e[i]}`, `got "${g[i]}"`);
    // The screen shows what COM1 got, but for REP OUTSB's line (COM1 only).
    const scr = screenOf(mc.mem.u8), lines = e.filter((l) => l && !l.startsWith('REP OUTSB')).map((l) => l.replace(/\s+$/, ''));
    ok(lines.every((l, i) => scr[i] === l), `longboot (${engine}): the text screen`, scr.slice(0, lines.length).join(' | '));
  }

  // 1b. The clock: a machine given a speed (src/clock.js's fixed speeds) runs long mode at one
  // instruction a cycle; the auto clock's re-anchoring (lm.setScale) moves neither cpu.cycles nor the
  // TSC, and afterwards cycles advance at the new rate while the TSC keeps the old one.
  {
    const { mc, serial } = machine('rec', 64, 100);
    mc.disk.attach(0x00, floppy());
    bootSector(mc, floppy(), { drive: 0 });
    run(mc, () => false, 50e6, 60e3);
    ok(mc.pitBase === Math.round(100e6 / PIT_HZ) && mc.long && mc.long.scale === 1, 'clock: 100 MIPS is pitBase 100 M/18.2 and long mode a cycle an instruction', `${mc.pitBase} ${mc.long && mc.long.scale}`);
    const e = expected.split('\n'), g = serial().split('\n');
    ok(mc.stopped === 'debug-exit 0' && e.every((l, i) => g[i] === l), 'clock: longboot at 100 MIPS is QEMU\'s transcript', `${mc.stopped} ${g.slice(-4).join(' | ')}`);
  }
  {
    const { mc } = machine('rec');
    mc.disk.attach(0x00, floppy());
    bootSector(mc, floppy(), { drive: 0 });
    run(mc, () => !!mc.cpu64, 0, 60e3);
    run(mc, () => false, mc.cpu64.instret + 1e5, 60e3);
    const lm = mc.long, cpu = mc.cpu64, c0 = mc.cpu.cycles, t0 = cpu.tsc(), i0 = cpu.instret + cpu.idle;
    lm.setScale(3);
    const same = mc.cpu.cycles === c0 && cpu.tsc() === t0;
    cpu.instret += 30000;                                // as if 30,000 instructions had run
    lm.sync();                                           // cpu.cycles from the count
    const dc = mc.cpu.cycles - c0, dt = cpu.tsc() - t0;
    ok(same && dc === 10000 && dt === 300000 && cpu.instret + cpu.idle - i0 === 30000, 'clock: setScale(3) keeps cycles and TSC, then a cycle is 3 instructions', `same=${same} dc=${dc} dt=${dt}`);
  }

  // 2. memtest86+.
  if (!existsSync(MEMTEST)) { skip++; console.log(`skip memtest86+: ${MEMTEST} absent`); }
  else {
    const { mc } = machine('rec', 256);
    bootCD(mc, new Uint8Array(readFileSync(MEMTEST)));
    const scr = () => screenOf(mc.mem.u8);
    const ms = run(mc, () => /Test #\s*[3-9]/.test(scr()[3] || ''), 6e9);   // QEMU's screen is test #3's
    const s = scr(), q = readFileSync(join(DIR, 'memtest-expected.txt'), 'latin1').split('\n');
    if (verbose) console.log(s.map((l) => '  | ' + l).join('\n') + `\n  (${mc.cpu64 ? mc.cpu64.instret : 0} instructions in long mode, ${ms} ms)`);
    ok(!mc.stopped, 'memtest86+: runs', String(mc.stopped));
    // What does not depend on the machine: the frame, the labels, the CPU and SMP lines, the footer.
    const cells = [[0, 0, 28], [6, 0, 80], [7, 0, 43], [8, 0, 43], [9, 0, 80], [24, 0, 80]];
    for (let y = 1; y <= 5; y++) cells.push([y, 0, 10], [y, 28, 34]);
    for (const [y, a, b] of cells) {
      const want = (q[y] || '').padEnd(80).slice(a, b), have = (s[y] || '').padEnd(80).slice(a, b);
      ok(have === want, `memtest86+: row ${y} [${a},${b}) "${want.trim()}"`, `got "${have.trim()}"`);
    }
    ok(/Test #\s*[3-9]/.test(s[3]) && /Errors: 0/.test(s[8]) && /Status: Testing/.test(s[7]), 'memtest86+: at test #3, no errors', `${s[3]} / ${s[7]} / ${s[8]}`);
  }

  // 3. Tiny Core CorePure64.
  if (!existsSync(TC)) { skip++; console.log(`skip CorePure64: ${TC} absent`); }
  else {
    const { mc } = machine('rec', 256);
    bootCD(mc, new Uint8Array(readFileSync(TC)));
    const scr = () => screenOf(mc.mem.u8);
    run(mc, () => scr().some((l) => l.startsWith('boot:')), 0, 60e3);
    mc.keyQueue.push({ ascii: 13, scan: 0x1c });
    const prompt = () => scr().some((l) => l === 'tc@box:~$');
    const ms = run(mc, prompt, 40e9);
    const s = scr(), q = readFileSync(join(DIR, 'tc-expected.txt'), 'latin1').split('\n').slice(0, 25);
    if (verbose) console.log(s.map((l) => '  | ' + l).join('\n') + `\n  (${mc.cpu64 ? mc.cpu64.instret : 0} instructions in long mode, ${ms} ms)`);
    ok(prompt(), 'CorePure64: the shell prompt', String(mc.stopped || s.filter(Boolean).slice(-3).join(' | ')));
    ok(q.every((l, y) => s[y] === l.replace(/\s+$/, '')), 'CorePure64: the whole screen is QEMU\'s', s.join(' | '));
    if (prompt()) {
      typeLine(mc, 'uname -m');
      run(mc, () => scr().includes('x86_64'), mc.cpu64.instret + 5e9);
      ok(scr().includes('x86_64'), 'CorePure64: uname -m says x86_64', scr().filter(Boolean).slice(-3).join(' | '));
    }
  }

  console.log(`test-x64-pc: ${pass} passed, ${fail} failed${skip ? `, ${skip} skipped (image absent)` : ''}`);
  process.exit(fail ? 1 : 0);
}

/** Type a line at a Linux console on the 8042: set-1 make and break codes, then Enter. */
function typeLine(mc, text) {
  const map = { a: 0x1e, b: 0x30, c: 0x2e, d: 0x20, e: 0x12, f: 0x21, g: 0x22, h: 0x23, i: 0x17, j: 0x24, k: 0x25, l: 0x26, m: 0x32,
    n: 0x31, o: 0x18, p: 0x19, q: 0x10, r: 0x13, s: 0x1f, t: 0x14, u: 0x16, v: 0x2f, w: 0x11, x: 0x2d, y: 0x15, z: 0x2c, ' ': 0x39, '-': 0x0c, '\n': 0x1c };
  const codes = [];
  for (const ch of text + '\n') { const c = map[ch]; codes.push(c, c | 0x80); }
  mc.pushScancodes(codes);
}
