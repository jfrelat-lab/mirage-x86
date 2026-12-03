// bench-x64.mjs — the x86-64 interpreter's speed on a simple loop, in millions of instructions a
// second. A baseline for the recompiler tier to beat; run it under the project's Node (26).
//
//   node tools/bench-x64.mjs [iterations]

import { CPU64 } from '../src/cpu64/cpu.js';
import { FlatMemory } from '../src/cpu64/memory.js';

const N = Number(process.argv[2] || 2e6);
const BASE = 0x400000, CODE = BASE + 0x1000, DATA = BASE + 0x8000;
const mem = new FlatMemory(BASE, 0x10000);
// mov ecx,N ; lea rsi,[rip+data]
// top: add rax,rcx ; xor rdx,rax ; mov [rsi+rcx*8 & 0xff8],rdx (as: mov r8,rcx; and r8,0xff; mov [rsi+r8*8],rdx)
//      dec rcx ; jnz top
const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const code = [
  0xb9, ...le32(N),                                     // mov ecx, N
  0x48, 0x8d, 0x35, ...le32(DATA - (CODE + 12)),         // lea rsi, [rip+DATA]
  0x48, 0x01, 0xc8,                                     // top: add rax, rcx
  0x48, 0x31, 0xc2,                                     // xor rdx, rax
  0x49, 0x89, 0xc8,                                     // mov r8, rcx
  0x49, 0x81, 0xe0, 0xff, 0, 0, 0,                      // and r8, 0xff
  0x4a, 0x89, 0x14, 0xc6,                               // mov [rsi+r8*8], rdx
  0x48, 0xff, 0xc9,                                     // dec rcx
  0x75, 0x100 - 25,                                     // jnz top
];
mem.write(CODE, code);
const cpu = new CPU64(mem);
const run = () => { cpu.rip = CODE; cpu.set64(4, BASE + 0x7ff0); const t = performance.now(); const n = cpu.run(CODE + code.length); return [n, performance.now() - t]; };
run();                                                  // warm up
const [n, ms] = run();
console.log(`${n} instructions in ${ms.toFixed(0)} ms: ${(n / ms / 1000).toFixed(1)} M instr/s (rax=${cpu.get64(0)})`);
cpu.useCache = false; cpu.flushCode();
const [n2, ms2] = run();
console.log(`without the decode cache: ${(n2 / ms2 / 1000).toFixed(1)} M instr/s`);
