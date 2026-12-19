// test-x64-sys.mjs — cpu64's system mode: the paged memory (src/cpu64/paging.js) first.
//
//   node tools/test-x64-sys.mjs [-v]
//   node tools/test-x64-sys.mjs --build      # reassemble tools/x64-sys/kernel.bin (nasm)
//   node tools/test-x64-sys.mjs --capture    # rewrite tools/x64-sys/expected.txt from QEMU (qemu-system-x86_64)
//
// Paging: page tables built by hand in RAM and walked (4 KiB, 2 MiB and 1 GiB pages, the upper half,
// Accessed and Dirty bits, every #PF error code the walk gives, #GP on a non-canonical address,
// CR0.WP, a stale TLB entry until a flush); a seeded random sweep of 8/16/32-bit accesses (page
// crossings included) on a scrambled mapping against a FlatMemory holding the same bytes; the
// self-modifying-code mark (a store through another mapping of a frame the CPU decoded from); a
// device page; and both cpu64 engines running the same program over PagedMemory, at a user and at an
// upper-half address, against FlatMemory.
//
// System mode: tools/x64-sys/kernel.asm, a small long-mode kernel (exceptions and their frames, #PF
// error codes and CR2, IST, SYSCALL/SYSRET, IRETQ to CPL 3, faults at CPL 3, SWAPGS, INVLPG, CR3,
// the upper half, code stored into through another mapping, the PIT's IRQ waking HLT), on the 64-bit
// PC (src/cpu64/pc64.js) with each engine: its serial output must be QEMU's (expected.txt, captured
// by --capture with `-cpu qemu64`). kernel.bin is committed: the gate needs neither nasm nor QEMU.

import { PagedMemory, PF_P, PF_W, PF_U, PF_RSVD } from '../src/cpu64/paging.js';
import { FlatMemory, PageFault } from '../src/cpu64/memory.js';
import { CPU64, CpuFault } from '../src/cpu64/cpu.js';
import { PC64 } from '../src/cpu64/pc64.js';
import { SysCPU64 } from '../src/cpu64/system.js';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const KDIR = join(HERE, 'x64-sys');
if (process.argv.includes('--build')) {
  execFileSync('nasm', ['-f', 'bin', '-o', join(KDIR, 'kernel.bin'), join(KDIR, 'kernel.asm')], { stdio: 'inherit' });
  console.log('tools/x64-sys/kernel.bin rebuilt');
  process.exit(0);
}
if (process.argv.includes('--capture')) {
  const out = join(mkdtempSync(join(tmpdir(), 'x64sys-')), 'serial.txt');
  const q = spawn('qemu-system-x86_64', ['-M', 'pc', '-cpu', 'qemu64', '-m', '64', '-kernel', join(KDIR, 'kernel.bin'), '-display', 'none',
    '-no-reboot', '-serial', `file:${out}`, '-monitor', 'none', '-device', 'isa-debug-exit,iobase=0xf4,iosize=4'], { stdio: 'ignore' });
  const timer = setTimeout(() => q.kill(), 20000);
  q.on('exit', () => {
    clearTimeout(timer);
    const text = readFileSync(out, 'latin1').replace(/\r/g, '');
    if (!text.includes('DONE')) { console.log('QEMU did not finish:\n' + text); process.exit(1); }
    writeFileSync(join(KDIR, 'expected.txt'), text);
    console.log(`tools/x64-sys/expected.txt: ${text.split('\n').length - 1} lines from QEMU`);
    process.exit(0);
  });
} else main();

function main() {

const verbose = process.argv.includes('-v');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; if (verbose) console.log(`ok   ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
};
const hex = (v) => (v < 0 ? '-0x' + (-v).toString(16) : '0x' + v.toString(16));
const TWO32 = 4294967296;

/** A little page-table builder: allocates table frames from `next` up. */
class Tables {
  constructor(mem, at) { this.mem = mem; this.next = at; this.root = this.alloc(); }
  alloc() { const a = this.next; this.next += 4096; this.mem.u8.fill(0, a, a + 4096); return a; }
  w64(pa, lo, hi) { this.mem.pw32(pa, lo); this.mem.pw32(pa + 4, hi); }
  r64(pa) { return [this.mem.pr32(pa), this.mem.pr32(pa + 4)]; }
  idx(va) {
    const hi = Math.floor(va / TWO32), lo = va - hi * TWO32;
    return [(hi >>> 7) & 511, ((hi & 0x7f) << 2) | (lo >>> 30), (lo >>> 21) & 511, (lo >>> 12) & 511];
  }
  /** Map va -> pa with `flags` on the leaf (bits 0-11 and 63 as hi), size 4K/2M/1G; upper levels P|RW|US. */
  map(va, pa, flags, size = 4096, upper = 7) {
    const ix = this.idx(va), depth = size === 4096 ? 3 : size === 0x200000 ? 2 : 1;
    let t = this.root;
    for (let l = 0; l < depth; l++) {
      const e = t + ix[l] * 8;
      let [lo, hi] = this.r64(e);
      if (!(lo & 1)) { const n = this.alloc(); lo = n | upper; hi = 0; this.w64(e, lo, hi); }
      t = (lo & ~0xfff) >>> 0;
    }
    const e = t + ix[depth] * 8, ps = size === 4096 ? 0 : 0x80;
    this.w64(e, (pa % TWO32) | flags | ps, Math.floor(pa / TWO32));
    return e;
  }
}

const expectPF = (fn, code, name) => {
  try { fn(); ok(false, name, 'no fault'); } catch (e) {
    ok(e instanceof PageFault && e.code === code, name, e instanceof PageFault ? `code ${e.code}, expected ${code}` : String(e));
  }
};

// ---- the walk ----
{
  const m = new PagedMemory(16 << 20), t = new Tables(m, 0x100000);
  m.cr3 = t.root; m.paging = true;
  t.map(0x400000, 0x200000, 7);                                   // user RW 4K
  t.map(0x401000, 0x201000, 5);                                   // user RO
  t.map(0x402000, 0x202000, 3);                                   // supervisor RW
  t.map(0x600000, 0x800000, 7, 0x200000);                         // a 2 MiB page
  const K = -0x80000000;                                          // 0xffffffff80000000
  t.map(K, 0x400000, 3, 0x200000);
  const pdpte = t.map(0x40000000, 0, 3, 0x40000000);              // a 1 GiB page onto RAM at 0
  m.pw32(0x200010, 0x11223344); m.pw32(0x800000 + 0x12345, 0x55667788); m.pw32(0x400000 + 0x1234, 0x99aabbcc | 0);
  ok(m.r32(0x400010) === 0x11223344, '4K read');
  ok(m.r32(0x612345) === 0x55667788, '2M read');
  ok(m.r32(K + 0x1234) === (0x99aabbcc | 0), 'upper-half 2M read');
  ok(m.r32(0x40000000 + 0x200010) === 0x11223344, '1G read');
  ok(m.translate(0x401abc, false) === 0x201abc, 'translate 4K');
  ok(m.translate(K + 0x1fffff, false) === 0x5fffff, 'translate upper half, last byte of a 2M page');
  // Accessed and Dirty
  const pte = t.map(0x403000, 0x203000, 7);
  m.r8(0x403000);
  ok((m.pr32(pte) & 0x60) === 0x20, 'a read sets A only', hex(m.pr32(pte)));
  m.w8(0x403000, 1);
  ok((m.pr32(pte) & 0x60) === 0x60, 'a write sets D', hex(m.pr32(pte)));
  const pml4e = t.root + t.idx(0x403000)[0] * 8;
  ok((m.pr32(pml4e) & 0x20) !== 0, 'the walk sets A in the PML4 entry');
  // Faults
  expectPF(() => m.r8(0x404000), 0, 'not present, supervisor read: 0');
  expectPF(() => m.w8(0x404000, 0), PF_W, 'not present, supervisor write: W');
  m.setUser(true);
  expectPF(() => m.r8(0x404000), PF_U, 'not present, user read: U');
  expectPF(() => m.w8(0x401000, 0), PF_P | PF_W | PF_U, 'user write to read-only: P W U');
  expectPF(() => m.r8(0x402000), PF_P | PF_U, 'user read of a supervisor page: P U');
  ok(m.r8(0x401000) === 0, 'user read of a user read-only page');
  m.setUser(false);
  m.w8(0x401000, 0x5a);
  ok(m.pr(0x201000, 1) === 0x5a, 'supervisor write to read-only with WP=0');
  m.wp = true; m.flush();
  expectPF(() => m.w8(0x401001, 0), PF_P | PF_W, 'supervisor write to read-only with WP=1: P W');
  // Reserved: PS in a PML4 entry; bit 63 without NXE
  const t2 = new Tables(m, 0x180000);
  t2.w64(t2.root + 8, 0x200000 | 0x87, 0);                         // PML4[1] with PS
  t2.map(0x400000, 0x200000, 7);
  const e63 = t2.map(0x401000, 0x201000, 7);
  t2.w64(e63, (0x201000 | 7), 0x80000000 | 0);
  m.cr3 = t2.root; m.flush();
  expectPF(() => m.r8(0x8000000000), PF_P | PF_RSVD, 'PS in a PML4 entry: P RSVD');
  expectPF(() => m.r8(0x401000), PF_P | PF_RSVD, 'bit 63 with EFER.NXE=0: P RSVD');
  m.nxe = true; m.flush();
  ok(m.r8(0x401000) === 0x5a, 'bit 63 with EFER.NXE=1: a read is allowed');
  m.cr3 = t.root; m.flush();
  // Non-canonical
  try { m.r8(0x800000000000); ok(false, 'non-canonical'); } catch (e) { ok(e instanceof CpuFault && e.vector === 13, 'non-canonical: #GP'); }
  // The TLB keeps a translation until it is flushed.
  m.r32(0x400000);
  t.map(0x400000, 0x205000, 7);
  m.pw32(0x205000, 0x0badf00d);
  ok(m.r32(0x400000) !== 0x0badf00d, 'a changed PTE is not seen before a flush');
  m.flush();
  ok(m.r32(0x400000) === 0x0badf00d, 'and is after one');
  // Slots that collide (page numbers 4096 apart) both work.
  t.map(0x400000 + 4096 * 4096, 0x206000, 7);
  m.pw32(0x206000, 0x13579bdf);
  ok(m.r32(0x400000) === 0x0badf00d && m.r32(0x400000 + 4096 * 4096) === 0x13579bdf && m.r32(0x400000) === 0x0badf00d, 'colliding TLB slots');
  // INVLPG of one 4 KiB page of a 2 MiB page forgets the whole 2 MiB; and only it.
  const pde = t.map(0xa00000, 0x800000, 3, 0x200000);
  m.pw32(0x800000 + 0x5000, 0x5555); m.pw32(0xc00000 + 0x5000, 0x6666); m.pw32(0xa00000 + 0x5000, 0x7777);
  m.r32(0xa00000 + 0x5000); m.r32(0xa00000 + 0x1000); m.r32(0x400000);
  t.w64(pde, 0xc00000 | 0x83, 0);
  t.map(0x400000, 0x205000, 7); m.pw32(0x205000, 0x0badf00d);
  m.invlpg(0xa00000 + 0x1000);
  ok(m.r32(0xa00000 + 0x5000) === 0x6666, 'INVLPG in a 2M page forgets its other 4K pages', hex(m.r32(0xa00000 + 0x5000)));
  t.map(0x400000, 0x206000, 7);
  ok(m.r32(0x400000) === 0x0badf00d, 'and keeps the other translations');
  m.flush();
  ok(m.r32(0x40000000 + 0x200010) === 0x11223344, 'a 1G page, cached');
  t.w64(pdpte, 0x40000000 | 0x83, 0);                             // now onto nothing
  m.invlpg(0x40000000);
  ok(m.r32(0x40000000 + 0x200010) === -1, 'INVLPG anywhere in a cached 1G page forgets all of it');
  t.w64(pdpte, 0x83, 0); m.flush();
  // Paging off: identity.
  m.paging = false; m.flush();
  ok(m.r32(0x205000) === 0x0badf00d, 'paging off: linear is physical');
}

// ---- random accesses on a scrambled mapping, against FlatMemory ----
{
  const PAGES = 64, BASE = -0x7ff00000;                           // an upper-half window
  const m = new PagedMemory(8 << 20), t = new Tables(m, 0x700000);
  const flat = new FlatMemory(0, PAGES * 4096);
  let seed = 12345;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const frames = [...Array(PAGES).keys()].map((i) => 0x100 + i * 3);   // frame numbers, scrambled below
  for (let i = PAGES - 1; i > 0; i--) { const j = rnd(i + 1); [frames[i], frames[j]] = [frames[j], frames[i]]; }
  for (let i = 0; i < PAGES; i++) t.map(BASE + i * 4096, frames[i] * 4096, 3);
  m.cr3 = t.root; m.paging = true;
  let bad = 0;
  for (let n = 0; n < 200000 && bad < 5; n++) {
    const sz = [1, 2, 4][rnd(3)];
    const off = rnd(PAGES * 4096 - 4);
    const near = rnd(4) === 0 ? (Math.floor(off / 4096) * 4096 + 4093 + rnd(3)) : off;   // often across a page
    const o = Math.min(near, PAGES * 4096 - 4);
    if (rnd(2)) {
      const v = rnd(TWO32) | 0;
      if (sz === 1) { m.w8(BASE + o, v); flat.w8(o, v); } else if (sz === 2) { m.w16(BASE + o, v); flat.w16(o, v); } else { m.w32(BASE + o, v); flat.w32(o, v); }
    } else {
      const a = sz === 1 ? m.r8(BASE + o) : sz === 2 ? m.r16(BASE + o) : m.r32(BASE + o);
      const b = sz === 1 ? flat.r8(o) : sz === 2 ? flat.r16(o) : flat.r32(o);
      if (a !== b) { bad++; console.log(`  r${sz * 8} at +${hex(o)}: ${hex(a)} vs ${hex(b)}`); }
    }
    if (rnd(5000) === 0) m.flush();
  }
  ok(bad === 0, 'random accesses on a scrambled mapping match FlatMemory');
  let same = true;
  for (let i = 0; i < PAGES && same; i++) for (let k = 0; k < 4096; k += 4) if (m.pr32(frames[i] * 4096 + k) !== flat.r32(i * 4096 + k)) { same = false; break; }
  ok(same, 'and the frames hold what FlatMemory holds');
}

// ---- self-modifying code by frame, devices ----
{
  const m = new PagedMemory(4 << 20), t = new Tables(m, 0x100000);
  t.map(0x400000, 0x200000, 3); t.map(0x800000, 0x200000, 3);     // two mappings of one frame
  m.cr3 = t.root; m.paging = true;
  const hits = [];
  m.onCodeWrite = (f) => hits.push(f);
  m.w8(0x400010, 1); m.w8(0x800010, 1);                           // both in the write TLB
  ok(m.codePage(0x400000) === 0x200, 'codePage gives the frame');
  m.w8(0x800020, 2);
  ok(hits.length === 1 && hits[0] === 0x200, 'a store through another mapping reports the code frame', JSON.stringify(hits));
  m.w8(0x400020, 3);
  ok(hits.length === 1, 'once: the frame is unmarked until code is decoded from it again');
  m.codePage(0x400000); m.p(0x800000, true);
  ok(hits.length === 2, 'a bulk store (p) reports it too');
  // A device page
  const log = [];
  m.map(0xfee00000, 0x1000, (off, n) => { log.push(['r', off, n]); return 0x1234; }, (off, n, v) => log.push(['w', off, n, v]));
  t.map(0x900000, 0xfee00000, 3);
  m.w32(0x900300, 0x4000); const v = m.r32(0x900030); m.r32(0x900030);
  ok(v === 0x1234 && log.length === 3 && log[0][0] === 'w' && log[0][1] === 0x300 && log[2][1] === 0x30, 'a device page is never cached', JSON.stringify(log));
}

// ---- both engines over PagedMemory against FlatMemory ----
{
  // Sum and scatter: loops with loads, stores, pushes, a call, REP STOSB/MOVSB, across pages.
  const prog = (base) => {
    const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    return [
      0xb9, ...le32(5000),                       // mov ecx, 5000
      0x48, 0x8d, 0x35, ...le32(0x3000 - 12),    // lea rsi, [rip + data]    (code at +0, data at +0x3000)
      0x48, 0x01, 0xc8,                          // top: add rax, rcx
      0x48, 0x31, 0xc2,                          // xor rdx, rax
      0x49, 0x89, 0xc8,                          // mov r8, rcx
      0x49, 0x81, 0xe0, 0xff, 0x03, 0, 0,        // and r8, 0x3ff
      0x4a, 0x89, 0x54, 0xc6, 0x03,              // mov [rsi+r8*8+3], rdx  (straddles pages at times)
      0x4a, 0x03, 0x5c, 0xc6, 0x05,              // add rbx, [rsi+r8*8+5]
      0x52, 0x5f,                                // push rdx; pop rdi
      0x48, 0xff, 0xc9,                          // dec rcx
      0x75, 0x100 - 33,                          // jnz top
      0x48, 0x89, 0xf7,                          // mov rdi, rsi
      0xb9, ...le32(0x1800), 0xb0, 0x77,         // mov ecx, 0x1800; mov al, 0x77
      0xf3, 0xaa,                                // rep stosb
      0x48, 0x8d, 0xbe, ...le32(0x2000),         // lea rdi, [rsi+0x2000]
      0xb9, ...le32(0x1000), 0xf3, 0xa4,         // mov ecx, 0x1000; rep movsb
      0xf4,                                      // hlt (the end)
    ];
  };
  const run = (mem, base, engine) => {
    const cpu = new CPU64(mem, { engine, hot: 1 });                   // compiled at the first run
    const code = prog(base);
    for (let i = 0; i < code.length; i++) mem.w8(base + i, code[i]);
    cpu.rip = base; cpu.set64(4, base + 0x8000);
    const end = base + code.length - 1;
    cpu.run(end, 1e7);
    const regs = []; for (let r = 0; r < 16; r++) regs.push(cpu.rl[r], cpu.rh[r]);
    const data = []; for (let k = 0x3000; k < 0x7000; k += 4) data.push(mem.r32(base + k));
    if (verbose) console.log(`  ${engine} at ${hex(base)}: ${cpu.instret} instructions, rip +${hex(cpu.rip - base)}`);
    return { regs, data, rip: cpu.rip - base };
  };
  const flat = new FlatMemory(0x10000000, 0x10000);
  const ref = run(flat, 0x10000000, 'interp');
  for (const base of [0x10000000, -0x7fff0000]) {
    for (const engine of ['interp', 'rec']) {
      const m = new PagedMemory(4 << 20), t = new Tables(m, 0x100000);
      for (let i = 0; i < 16; i++) t.map(base + i * 4096, 0x200000 + ((i * 5) % 16) * 4096, 3);
      m.cr3 = t.root; m.paging = true;
      const got = run(m, base, engine);
      // Registers that hold addresses differ by the base: compare the others and the data.
      const cmpRegs = [0, 1, 2, 3, 8].every((r) => got.regs[2 * r] === ref.regs[2 * r] && got.regs[2 * r + 1] === ref.regs[2 * r + 1]);
      ok(cmpRegs && got.rip === ref.rip && got.data.every((v, i) => v === ref.data[i]), `program at ${hex(base)} on ${engine}`);
    }
  }
}

// ---- cold code found again without the recompiler's maps ----
// A cold block (still interpreted) whose slot in Rec64's direct-mapped table another block took
// (0x400000 and 0x404001 share one) is looked up in the heat map once, then found by its slot again:
// .NET's start entered whole cold blocks 16 million times through two map lookups each.
{
  const fm = new FlatMemory(0x400000, 0x8000), X = 0x400000, Y = 0x404001;
  fm.write(X, [0xff, 0xc0, 0xff, 0xc9, 0x75, 0xfa]);                    // inc eax; dec ecx; jnz X
  fm.write(Y, [0xff, 0xc2, 0x90]);                                      // inc edx; nop
  const cpu = new CPU64(fm, { engine: 'rec', hot: 1e9 }), rec = cpu.rec;
  cpu.rl[1] = 1000; cpu.rip = X; cpu.run(-1, 3);                        // X, whole once
  cpu.rip = Y; cpu.run(Y + 2, 1);                                       // Y takes the slot
  let gets = 0; const get = rec.heat.get.bind(rec.heat); rec.heat.get = (k) => { gets++; return get(k); };
  cpu.rip = X; for (let i = 0; i < 100; i++) cpu.run(-1, 3);
  ok(gets <= 2 && cpu.rl[0] === 101 && cpu.rl[1] === 899, 'a cold block whose slot was taken is found by it again', `${gets} heat lookups, eax ${cpu.rl[0]}, ecx ${cpu.rl[1]}`);
}

// ---- the cold blocks watched are bounded ----
// Each keeps its decoded ops: FreeBSD's processes, each at new random addresses, filled 4 GB of heap with them.
{
  const fm = new FlatMemory(0x400000, 0x2000), X = 0x400000;
  for (let i = 0; i < 64; i++) fm.write(X + i * 16, [0xff, 0xc0, 0xeb, 0x0c]);   // inc eax; jmp the next 16 bytes on
  fm.write(X + 64 * 16, [0x90]);
  const cpu = new CPU64(fm, { engine: 'rec', hot: 1e9, heat: 8 }), rec = cpu.rec;
  cpu.rip = X; cpu.run(X + 64 * 16, 1000);
  ok(rec.heat.size <= 8 && rec.stats.forgot > 0 && cpu.rl[0] === 64, 'the cold blocks watched stay under their bound', `${rec.heat.size} watched, eax ${cpu.rl[0]}`);
}

// ---- a locked read-modify-write that takes a write fault restarts with its registers intact ----
// LOCK XADD [rsi], eax on a read-only page: the #PF (copy-on-write, a zero page) comes before
// EAX changes, so the retry once the page is writable adds the same amount (musl's a_fetch_add;
// Alpine's nlplug-findfs deadlocked on it).
for (const engine of ['interp', 'rec']) {
  const m = new PagedMemory(4 << 20), t = new Tables(m, 0x100000);
  t.map(0x400000, 0x200000, 3); const pte = t.map(0x401000, 0x201000, 1);
  m.cr3 = t.root; m.paging = true; m.wp = true;
  const code = [0xf0, 0x0f, 0xc1, 0x06, 0xf4];                       // lock xadd [rsi], eax; hlt
  for (let i = 0; i < code.length; i++) m.pw(0x200000 + i, 1, code[i]);
  m.pw32(0x201000, 10);
  const cpu = new CPU64(m, { engine, hot: 1 });
  cpu.rip = 0x400000; cpu.set64(6, 0x401000); cpu.set64(0, 5); cpu.set64(4, 0x400800);
  let fault = null; try { cpu.run(0x400004, 100); } catch (e) { fault = e; }
  const eaxAtFault = cpu.rl[0];
  m.pw32(pte, 0x201003); m.flush();
  cpu.rip = 0x400000; cpu.run(0x400004, 100);
  ok(fault instanceof PageFault && eaxAtFault === 5 && cpu.rl[0] === 10 && m.pr32(0x201000) === 15,
    `XADD restarted after a write fault on ${engine}`, `fault ${fault && fault.constructor.name}, eax ${eaxAtFault} then ${cpu.rl[0]}, memory ${m.pr32(0x201000)}`);
}

// ---- kernel code mapped from another frame under another CR3 ----
// OpenBSD's Meltdown tables map an unpatched copy of its entry code at the kernel's address; the
// code decoded under the kernel's CR3 ran under the user's, without its SWAPGS and CR3 switch.
// Here K holds `mov eax, 1` in root A's frame and `mov eax, 2` in root B's; the shared page loads B.
for (const engine of ['interp', 'rec']) {
  const m = new PagedMemory(4 << 20), K = -0x80000000;
  const ta = new Tables(m, 0x100000), tb = new Tables(m, 0x180000);
  ta.map(K, 0x200000, 3); ta.map(K + 0x1000, 0x202000, 3);
  tb.map(K, 0x201000, 3); tb.map(K + 0x1000, 0x202000, 3);
  const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  const put = (pa, bytes) => bytes.forEach((b, i) => m.pw(pa + i, 1, b));
  put(0x200000, [0xb8, 1, 0, 0, 0, 0xe9, ...le32(0xff6)]);           // mov eax, 1; jmp K+0x1000
  put(0x201000, [0xb8, 2, 0, 0, 0, 0xe9, ...le32(0xff6)]);           // mov eax, 2; jmp K+0x1000
  put(0x202000, [0x83, 0xf9, 0, 0x75, 0x0a, 0xff, 0xc1, 0x0f, 0x22, 0xdb, 0xe9, ...le32(-0x100f), 0xf4]);
  m.cr3 = ta.root; m.paging = true;                                  // cmp ecx, 0; jne end; inc ecx; mov cr3, rbx; jmp K; end: hlt
  const cpu = new SysCPU64(m, { engine, hot: 1 });
  cpu.cr3 = ta.root; cpu.rip = K; cpu.set64(3, tb.root);
  cpu.run(K + 0x100f, 100);
  ok(cpu.rl[0] === 2 && cpu.rl[1] === 1, `kernel code from another frame after a CR3 load on ${engine}`, `eax ${cpu.rl[0]}, ecx ${cpu.rl[1]}`);
}

// ---- user code kept across CR3 loads, as long as its frames are ----
// src/cpu64/system.js lowOk, src/recompiler.js _revalidate's counterpart. U (0x400000) is the user page the roots
// map, S (0x500000) a page all of them map from one frame: S swaps RBX and RSI, loads CR3 from RBX and jumps to U,
// U adds its EAX to EDX and jumps back, ECX times. Roots A and B map U from frames holding `mov eax, 1` and
// `mov eax, 2`, root C from A's. CachyOS's udev reloaded CR3 some 2,000 times a second, its processes' code was
// dropped at each load and never got hot.
{
  const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  const U = 0x400000, S = 0x500000;
  const build = () => {
    const m = new PagedMemory(4 << 20), put = (pa, bytes) => bytes.forEach((b, i) => m.pw(pa + i, 1, b));
    const ta = new Tables(m, 0x100000), tb = new Tables(m, 0x180000), tc = new Tables(m, 0x1c0000);
    ta.map(U, 0x200000, 7); tb.map(U, 0x201000, 7); tc.map(U, 0x200000, 7);
    for (const t of [ta, tb, tc]) t.map(S, 0x202000, 7);
    put(0x200000, [0xb8, ...le32(1), 0x01, 0xc2, 0xe9, ...le32(S - (U + 12))]);   // mov eax, 1; add edx, eax; jmp S
    put(0x201000, [0xb8, ...le32(2), 0x01, 0xc2, 0xe9, ...le32(S - (U + 12))]);   // mov eax, 2; ...
    // dec ecx; jz end; xchg rsi, rbx; mov cr3, rbx; jmp U; end: hlt
    put(0x202000, [0xff, 0xc9, 0x74, 0x0b, 0x48, 0x87, 0xde, 0x0f, 0x22, 0xdb, 0xe9, ...le32(U - (S + 15)), 0xf4]);
    m.paging = true;
    return { m, ta, tb, tc };
  };
  const go = (opts, other, n) => {
    const { m, ta, tb, tc } = build();
    m.cr3 = ta.root;
    const cpu = new SysCPU64(m, opts);
    cpu.cr3 = ta.root; cpu.rip = U; cpu.set64(3, ta.root); cpu.set64(6, ({ b: tb, c: tc })[other].root); cpu.rl[1] = n;
    const gen = cpu.codeGen;
    cpu.run(S + 15, 10000);
    return { cpu, edx: cpu.rl[2], gens: cpu.codeGen - gen, compiled: cpu.rec ? cpu.rec.stats.compiled : 0 };
  };
  for (const [engine, opts] of [['interp', { engine: 'interp' }], ['rec', { engine: 'rec', hot: 1 }], ['rec, cold', { engine: 'rec' }]]) {
    const ab = go(opts, 'b', 9);
    ok(ab.edx === 13 && ab.cpu.rip === S + 15, `code of another frame at the same user address after a CR3 load, on ${engine}`, `edx ${ab.edx}, rip ${hex(ab.cpu.rip)}`);
    const ac = go(opts, 'c', 9);
    ok(ac.edx === 9 && ac.gens === 0, `user code from the same frame kept across CR3 loads, on ${engine}`, `edx ${ac.edx}, decoded code dropped ${ac.gens} times`);
    if (engine === 'rec') ok(ac.compiled === go(opts, 'c', 3).compiled, '...its blocks compiled once, however many loads', `${ac.compiled} blocks`);
  }
  // Code decoded under B where A had decoded none, on a page A had: A's later run there is A's code. U's entry comes
  // from RDI, swapped with RBP at each load; A's code at U sets its next entry to U+20h, where B starts too.
  // A: 1 + 4, B: 2. TinyCore's udev workers crashed when B's op joined the ops of A's page, checked by A's frame.
  for (const [engine, opts] of [['interp', { engine: 'interp' }], ['rec', { engine: 'rec', hot: 1 }], ['rec, cold', { engine: 'rec' }]]) {
    const m = new PagedMemory(4 << 20), put = (pa, bytes) => bytes.forEach((b, i) => m.pw(pa + i, 1, b));
    const ta = new Tables(m, 0x100000), tb = new Tables(m, 0x180000);
    ta.map(U, 0x200000, 7); tb.map(U, 0x201000, 7); ta.map(S, 0x202000, 7); tb.map(S, 0x202000, 7);
    put(0x200000, [0xb8, ...le32(1), 0x01, 0xc2, 0xbf, ...le32(U + 0x20), 0xe9, ...le32(S - (U + 17))]);   // mov eax, 1; add edx, eax; mov edi, U+20h; jmp S
    put(0x200020, [0xb8, ...le32(4), 0x01, 0xc2, 0xe9, ...le32(S - (U + 0x2c))]);
    put(0x201020, [0xb8, ...le32(2), 0x01, 0xc2, 0xe9, ...le32(S - (U + 0x2c))]);
    // dec ecx; jz end; xchg rsi, rbx; mov cr3, rbx; xchg rdi, rbp; jmp rdi; end: hlt
    put(0x202000, [0xff, 0xc9, 0x74, 0x0b, 0x48, 0x87, 0xde, 0x0f, 0x22, 0xdb, 0x48, 0x87, 0xef, 0xff, 0xe7, 0xf4]);
    m.paging = true; m.cr3 = ta.root;
    const cpu = new SysCPU64(m, opts);
    cpu.cr3 = ta.root; cpu.rip = U; cpu.set64(3, ta.root); cpu.set64(6, tb.root); cpu.set64(7, U); cpu.set64(5, U + 0x20); cpu.rl[1] = 3;
    cpu.run(S + 15, 10000);
    ok(cpu.rl[2] === 7, `code decoded on a page under another root does not join this root's, on ${engine}`, `edx ${cpu.rl[2]}`);
  }
  // A page no longer mapped faults, though its code was decoded under the root before.
  const { m, ta, tb } = build(), cpu = new SysCPU64(m, { engine: 'interp' });
  const t2 = new Tables(m, 0x300000); t2.map(S, 0x202000, 7);
  m.cr3 = ta.root; cpu.cr3 = ta.root; cpu.fetch(U);
  cpu.writeCr(null, 3, t2.root, 0);
  let fault = null; try { cpu.fetch(U); } catch (e) { fault = e; }
  ok(fault instanceof PageFault, 'user code decoded under the old root, unmapped under the new: a page fault', String(fault));
  void tb;
}

// ---- user segments in the LDT ----
// NetBSD/amd64 returns to user mode with CS 0x47 and SS 0x3f, selectors in the LDT that LLDT loaded
// from a 16-byte system descriptor in the GDT; a #GP there was turned into a signal, again and again.
for (const engine of ['interp', 'rec']) {
  const m = new PagedMemory(4 << 20), t = new Tables(m, 0x100000);
  t.map(0x400000, 0x200000, 7); t.map(0x401000, 0x201000, 3); t.map(0x402000, 0x202000, 7);
  m.cr3 = t.root; m.paging = true;
  const put = (pa, bytes) => bytes.forEach((b, i) => m.pw(pa + i, 1, b));
  put(0x200000, [0x66, 0xb8, 0x20, 0x00, 0x0f, 0x00, 0xd0,          // mov ax, 20h; lldt ax
    0x6a, 0x3f, 0x48, 0xc7, 0xc3, 0x00, 0x2f, 0x40, 0x00, 0x53,       // push 3fh (SS); mov rbx, 402f00h; push rbx (RSP)
    0x6a, 0x02, 0x6a, 0x47, 0x68, 0x00, 0x01, 0x40, 0x00, 0x48, 0xcf]); // push 2 (RFLAGS); push 47h (CS); push 400100h; iretq
  put(0x200100, [0xb8, 7, 0, 0, 0, 0x90]);                          // mov eax, 7; nop -- at CPL 3
  m.pw32(0x201020, 0x18000047); m.pw32(0x201024, 0x00008240);       // GDT 20h: the LDT, 401800h, limit 47h
  m.pw32(0x201838, 0x0000ffff); m.pw32(0x20183c, 0x00cff200);       // LDT 38h: user data
  m.pw32(0x201840, 0x0000ffff); m.pw32(0x201844, 0x00affa00);       // LDT 40h: user 64-bit code
  const cpu = new SysCPU64(m, { engine, hot: 1 });
  cpu.cr3 = t.root; cpu.gdt = { base: 0x401000, limit: 0x2f }; cpu.rip = 0x400000; cpu.set64(4, 0x400800);
  let f = ''; try { cpu.run(0x400105, 100); } catch (e) { f = e.message; }
  ok(!f && cpu.cpl === 3 && cpu.sreg[1] === 0x47 && cpu.sreg[2] === 0x3f && cpu.rl[0] === 7 && cpu.rl[4] === 0x402f00,
    `IRETQ to user segments in the LDT on ${engine}`, `${f} cpl ${cpu.cpl} cs ${hex(cpu.sreg[1])} ss ${hex(cpu.sreg[2])} eax ${cpu.rl[0]} rsp ${hex(cpu.rl[4])}`);
}

// ---- RDTSC counts the instructions retired so far, in the middle of a run too ----
// FreeBSD calibrates its local APIC with RDTSC around 1000 reads of the ICR: within one run the count stood
// still, the difference was zero, and lapic_init divided by it.
for (const [engine, hot] of [['interp', 1], ['rec', 1], ['rec', undefined]]) {
  const m = new PagedMemory(4 << 20), t = new Tables(m, 0x100000);
  t.map(0x400000, 0x200000, 3);
  m.cr3 = t.root; m.paging = true;
  [0x0f, 0x31, 0x89, 0xc6, 0xb9, 100, 0, 0, 0, 0xe2, 0xfe,              // rdtsc; mov esi, eax; mov ecx, 100; loop $: 103 between
    0x0f, 0x31, 0x29, 0xf0, 0x90].forEach((b, i) => m.pw(0x200000 + i, 1, b));   // rdtsc; sub eax, esi; nop
  const cpu = new SysCPU64(m, { engine, hot });
  cpu.cr3 = t.root; cpu.rip = 0x400000;
  let f = ''; try { cpu.run(0x40000f, 1000); } catch (e) { f = e.message; }
  ok(!f && cpu.rl[0] === 103, `RDTSC mid-run on ${engine}${hot ? '' : ' (cold code)'}`, `${f} delta ${cpu.rl[0]}`);
}

// ---- the test kernel, against QEMU ----
{
  const bin = new Uint8Array(readFileSync(join(KDIR, 'kernel.bin')));
  const expected = readFileSync(join(KDIR, 'expected.txt'), 'latin1');
  for (const engine of ['interp', 'rec']) {
    const m = new PC64({ engine, hot: 1, ram: 64 << 20 });   // compiled at the first run
    m.loadFlat(bin);
    const r = m.run(1e7);
    const got = m.out;
    let line = -1;
    const a = got.split('\n'), b = expected.split('\n');
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { line = i; break; }
    ok(line < 0 && r === 'stop' && m.stopped === 'debug-exit 0', `test kernel on ${engine} prints what QEMU prints`,
      line >= 0 ? `line ${line + 1}:\n  got      ${a[line]}\n  expected ${b[line]}` : `${r} ${m.stopped}`);
    if (verbose) console.log(`  ${engine}: ${m.cpu.instret} instructions, ${m.stats.irqs} interrupts, ${m.stats.faults} faults, ${m.stats.halts} HLTs`);
  }
}

console.log(`test-x64-sys: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}
