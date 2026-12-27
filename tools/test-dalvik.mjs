// Java's bytecode as MIRAGE runs it (src/android/dex.js, dalvik.js, framework.js) against a Java machine:
// tools/android/dalvik/Cases.java says a line a case, 12,000 of them; cases.txt.gz holds a Java machine's lines and
// cases.dex the same program compiled for Android by Google's D8.
//
//   node tools/test-dalvik.mjs [--time] [--capture=<r8.jar>]
//
// --capture makes both files again: it needs a JDK and D8 (com.android.tools:r8, from Google's Maven repository).
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dalvik } from '../src/android/dalvik.js';
import { framework } from '../src/android/framework.js';

const DIR = new URL('./android/dalvik/', import.meta.url), at = (n) => fileURLToPath(new URL(n, DIR));

/** { lines, wrong: ["case: got, not want"] }. */
export function testDalvik() {
  const vm = dalvik({ log: console.log });
  framework(vm, { lx: { mono: () => 0, epoch: 0 }, state: { width: 2, height: 1, held: new Set() }, disk: {}, host: {}, pkg: 'test', post() {}, exit() {} });
  vm.load(readFileSync(at('cases.dex')));
  const want = gunzipSync(readFileSync(at('cases.txt.gz'))).toString().split('\n');
  const got = vm.drive(vm.callStatic(vm.find('LCases;'), 'run', '()Ljava/lang/String;'), () => { throw new Error('nothing here waits'); }, (r) => r).split('\n'), wrong = [];
  for (let i = 0; i < Math.max(got.length, want.length); i++) if (got[i] !== want[i]) wrong.push(`line ${i + 1}: ${got[i]}, not ${want[i]}`);
  return { lines: want.length - 1, wrong, vm };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const jar = process.argv.find((a) => a.startsWith('--capture=')), run = (c, ...a) => execFileSync(c, a, { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] });
  if (jar) {
    const dir = mkdtempSync(`${tmpdir()}/dalvik-`);
    try {
      run('javac', '-nowarn', '--release', '8', '-d', dir, at('Cases.java')); writeFileSync(at('cases.txt.gz'), gzipSync(run('java', '-cp', dir, 'Cases'), { level: 9 }));
      run('java', '-cp', jar.slice(10), 'com.android.tools.r8.D8', '--release', '--min-api', '16', '--output', dir, ...readdirSync(dir).filter((f) => f.endsWith('.class')).map((f) => `${dir}/${f}`));
      writeFileSync(at('cases.dex'), readFileSync(`${dir}/classes.dex`));
    } finally { rmSync(dir, { recursive: true }); }
  }
  const t = performance.now(), { lines, wrong, vm } = testDalvik();
  for (const w of wrong.slice(0, 40)) console.log(w);
  console.log(`dalvik: ${lines} lines, ${wrong.length} not as a Java machine's${process.argv.includes('--time') ? `; ${vm.made} methods, ${Math.round(performance.now() - t)} ms` : ''}`);
  process.exit(wrong.length ? 1 : 0);
}
