// test-fpu-exact.mjs — the 32-bit core's x87 in its exact mode (src/fpu-exact.js, Machine's x87:
// 'exact', which runs cpu64's exact executor over src/f80.js) against cpu64's exact x87 on every
// x87 case of tools/test-x64-uc.mjs (stage 12). cpu64's exact mode is the one checked against
// Unicorn and Rosetta there; this checks the 32-bit adapter carries it: the registers whole, TOP,
// the tags, FSW, FCW, EFLAGS, AX and the scratch area, instruction by instruction.
//
//   MIRAGE_NOFPUINLINE=1 is set here: exact mode needs it (src/fpu-exact.js).
//
//   node tools/test-fpu-exact.mjs [-v]

process.env.MIRAGE_NOFPUINLINE = '1';
// First: a 32-bit machine in the default mode loads none of the 64-bit or exact-float code.
import { registerHooks } from 'node:module';
const loaded = [];
registerHooks({ load(url, ctx, next) { loaded.push(url); return next(url, ctx); } });
const { Machine } = await import('../src/machine.js');
new Machine({ cpu: '686' });
const stray = loaded.filter((u) => /\/src\/(cpu64\/|f80\.js|fpu-exact\.js)/.test(u)).map((u) => u.replace(/.*\/src\//, 'src/'));
console.log(`a default 32-bit Machine loads ${loaded.filter((u) => u.includes('/src/')).length} src modules, none of cpu64/, f80.js, fpu-exact.js: ${stray.length ? 'NO (' + stray.join(' ') + ')' : 'yes'}`);
const { installFPUExact } = await import('../src/fpu-exact.js');
const { CPU64 } = await import('../src/cpu64/cpu.js');
const { FlatMemory } = await import('../src/cpu64/memory.js');
const { MM0 } = await import('../src/cpu64/sse.js');
const { CASES: HAND, SCRATCH_PATTERN } = await import('./x64-cases.mjs');
const { generateX87Cases } = await import('./x64-gen-x87.mjs');

const verbose = process.argv.includes('-v');
const CASES = [...HAND.filter((c) => c.fpu), ...generateX87Cases(), ...generateX87Cases(0x3d87, 800, true)];
const S64 = 0xfffff000, CODE64 = 0xffff8000, S32 = 0x20000, LEN = 512;
const h32 = (v) => (v >>> 0).toString(16).padStart(8, '0');
const hex = (u8) => Buffer.from(u8).toString('hex');

/** The case's instructions: [opcode, modrm] with a disp8 after a memory form ([rbx+disp8] only). */
function instrs(code) {
  const out = [];
  for (let i = 0; i < code.length;) {
    const op = code[i], m = code[i + 1], mem = (m >> 6) !== 3;
    if (mem && (m & 0xc7) !== 0x43) throw new Error('only [rbx+disp8] memory forms');
    out.push({ op, reg: (m >> 3) & 7, rm: m & 7, mem, disp: mem ? code[i + 2] : 0 });
    i += mem ? 3 : 2;
  }
  return out;
}
/** The fpu state as physical registers [s, e, hi, lo], the tags, FSW (TOP) and FCW. */
function state(c) {
  const r = Array.from({ length: 8 }, () => [0, 0, 0, 0]); let ftw = 0;
  c.fpu.st.forEach((h, i) => {
    const p = (c.fpu.top + i) & 7, se = parseInt(h.slice(0, 4), 16);
    r[p] = [se >> 15, se & 0x7fff, parseInt(h.slice(4, 12), 16), parseInt(h.slice(12), 16)]; ftw |= 1 << p;
  });
  return { r, ftw, fsw: c.fpu.top << 11, fcw: c.fpu.cw };
}
const slot = (x32, p) => { const o = (MM0 + p) * 4; return h32(x32[o + 2] & 0xffff).slice(4) + h32(x32[o + 1]) + h32(x32[o]); };

function run64(c) {
  const mem = new FlatMemory(0xffff0000, 0x10000);
  for (let i = 0; i < LEN; i++) mem.w8(S64 + i, SCRATCH_PATTERN(i));
  for (const [o, h] of c.init || []) mem.write(S64 + o, Buffer.from(h, 'hex'));
  mem.write(CODE64, c.code);
  const cpu = new CPU64(mem, { x87: 'exact' }), s = state(c);
  cpu.rl[3] = S64 | 0; cpu.rh[3] = 0; cpu.rl[0] = 0x12345678; cpu.flags = 0x202 | (c.flags || 0);
  for (let p = 0; p < 8; p++) { const o = (MM0 + p) * 4, [sg, e, hi, lo] = s.r[p]; cpu.x32[o] = lo | 0; cpu.x32[o + 1] = hi | 0; cpu.x32[o + 2] = (sg << 15) | e; }
  cpu.ftw = s.ftw; cpu.fsw = s.fsw; cpu.fcw = s.fcw; cpu.rip = CODE64;
  cpu.run(CODE64 + c.code.length, 10);
  return { r: [0, 1, 2, 3, 4, 5, 6, 7].map((p) => ((cpu.ftw >> p) & 1 ? slot(cpu.x32, p) : '-')), ftw: cpu.ftw, fsw: cpu.fsw & 0xffff, fcw: cpu.fcw,
    flags: cpu.flags & 0x8d5, ax: cpu.rl[0] & 0xffff, mem: hex(mem.u8.subarray(S64 - 0xffff0000, S64 - 0xffff0000 + LEN)) };
}

const mc = new Machine({ cpu: '686', x87: 'exact', fpuExact: installFPUExact });
const cpu = mc.cpu, X = cpu.fpuExact;
function run32(c) {
  const m = cpu.mem;
  for (let i = 0; i < LEN; i++) m.w8(S32 + i, SCRATCH_PATTERN(i));
  for (const [o, h] of c.init || []) Buffer.from(h, 'hex').forEach((b, k) => m.w8(S32 + o + k, b));
  const s = state(c);
  // The CPU's own view: TOP, tags, CW; the 80-bit registers in the adapter.
  cpu.fcw = s.fcw; cpu.fsw = 0; cpu.ftop = c.fpu.top; for (let p = 0; p < 8; p++) cpu.focc[p] = (s.ftw >> p) & 1;
  for (let p = 0; p < 8; p++) { const o = (MM0 + p) * 4, [sg, e, hi, lo] = s.r[p]; X.x32[o] = lo | 0; X.x32[o + 1] = hi | 0; X.x32[o + 2] = (sg << 15) | e; }
  cpu.flags = 0x202 | (c.flags || 0); cpu.reg[0] = 0x12345678;
  for (const i of instrs(c.code)) {
    if (i.mem) cpu.fpuMem(i.op, i.reg, S32 + i.disp); else cpu.fpuReg(i.op, i.reg, i.rm);
  }
  const ftw = cpu.focc.reduce((t, v, p) => t | (v << p), 0);
  return { r: [0, 1, 2, 3, 4, 5, 6, 7].map((p) => ((ftw >> p) & 1 ? slot(X.x32, p) : '-')), ftw, fsw: cpu.fpuStatus() | (cpu.fsw & 0x80), fcw: cpu.fcw,
    flags: cpu.flags & 0x8d5, ax: cpu.reg[0] & 0xffff, mem: hex(Uint8Array.from({ length: LEN }, (_, k) => m.r8(S32 + k))) };
}

let pass = 0; const fails = [];
for (const c of CASES) {
  let a, b;
  try { a = run64(c); } catch (e) { continue; }            // a form cpu64 faults on (none expected) is not compared
  try { b = run32(c); } catch (e) { fails.push(`${c.n}: 32-bit threw ${e.message}`); continue; }
  const d = [];
  for (const k of ['ftw', 'fsw', 'fcw', 'flags', 'ax', 'mem']) if (a[k] !== b[k]) d.push(`${k} ${typeof b[k] === 'number' ? b[k].toString(16) : '...'} want ${typeof a[k] === 'number' ? a[k].toString(16) : '...'}`);
  for (let p = 0; p < 8; p++) if (a.r[p] !== b.r[p]) d.push(`R${p}=${b.r[p]} want ${a.r[p]}`);
  if (d.length) fails.push(`${c.n}: ${d.join(', ')}`); else pass++;
}
console.log(`src/fpu-exact.js (32-bit exact mode) vs cpu64's exact x87: ${pass}/${pass + fails.length} cases agree`);
for (const f of verbose ? fails : fails.slice(0, 20)) console.log('  x ' + f);
process.exitCode = fails.length || stray.length ? 1 : 0;
