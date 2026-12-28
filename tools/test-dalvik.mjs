// Java's bytecode as MIRAGE runs it (src/android/dex.js, dalvik.js, framework.js) against a Java machine:
// tools/android/dalvik/Cases.java (the language) and Library.java (its library) say a line a case, 12,000 of them, Modern.java what Java 8 brought; cases.txt.gz holds a Java machine's lines and
// cases.dex the same programs compiled for Android by Google's D8.
//
//   node tools/test-dalvik.mjs [--time] [--capture=<r8.jar>]
//
// --capture makes these files again, and tools/android/app/demo.dex, an Android application of ours (Demo.java): it needs a JDK and D8 (com.android.tools:r8, from Google's Maven repository).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dalvik } from '../src/android/dalvik.js';
import { framework } from '../src/android/framework.js';

const DIR = new URL('./android/dalvik/', import.meta.url), at = (n) => fileURLToPath(new URL(n, DIR));

/** { lines, wrong: ["case: got, not want"] }. */
export function testDalvik() {
  // The threads a case starts take turns with it: one step each whenever it waits, while a clock goes by what it waits.
  const vm = dalvik({ log: console.log }), later = [], turns = []; let clock = 0, on = null;
  framework(vm, { lx: { mono: () => clock, epoch: 0, setSoundSource() {} }, state: { width: 2, height: 1, held: new Set(), make: () => ({}) }, disk: {}, host: {}, pkg: 'test', post: (f, at, of, what, by = null) => later.push([f, by]), thread: () => on, exit() {} });
  const run = (c) => vm.drive(vm.callStatic(vm.find(c), 'run', '()Ljava/lang/String;'), (ask, go) => {
    if (ask.wait === undefined) throw new Error('no library here'); clock += ask.wait;
    for (const [f, by] of later.splice(0)) turns.push([f(), by]); for (const t of [...turns]) { on = t[1]; const done = t[0].next().done; on = null; if (done) turns.splice(turns.indexOf(t), 1); }
    return go();
  }, (r) => r);
  let lines = 0; const wrong = [];
  for (const [n, ...classes] of [['cases', 'LCases;', 'LLibrary;'], ['modern', 'LModern;']]) {
    vm.load(readFileSync(at(`${n}.dex`))); const want = gunzipSync(readFileSync(at(`${n}.txt.gz`))).toString().split('\n'), got = classes.map(run).join('').split('\n'); lines += want.length - 1;
    for (let i = 0; i < Math.max(got.length, want.length); i++) if (got[i] !== want[i]) wrong.push(`${n} ${i + 1}: ${got[i]}, not ${want[i]}`);
  }
  return { lines, wrong, vm };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const jar = process.argv.find((a) => a.startsWith('--capture=')), run = (c, ...a) => execFileSync(c, a, { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] });
  if (jar) {
    const dir = mkdtempSync(`${tmpdir()}/dalvik-`);
    try {
      run('javac', '-nowarn', '--release', '8', '-d', dir, at('Cases.java'), at('Library.java')); writeFileSync(at('cases.txt.gz'), gzipSync(run('java', '-Duser.language=en', '-Duser.country=US', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', dir, 'Library'), { level: 9 }));
      run('java', '-cp', jar.slice(10), 'com.android.tools.r8.D8', '--release', '--min-api', '16', '--output', dir, ...readdirSync(dir).filter((f) => f.endsWith('.class')).map((f) => `${dir}/${f}`));
      writeFileSync(at('cases.dex'), readFileSync(`${dir}/classes.dex`));
      // Java 8's library, for a phone that has it: D8 rewrites nothing of it.
      const late = `${dir}/late`; mkdirSync(late); run('javac', '-nowarn', '--release', '8', '-encoding', 'UTF-8', '-d', late, at('Modern.java')); writeFileSync(at('modern.txt.gz'), gzipSync(run('java', '-Duser.language=en', '-Duser.country=US', '-Dfile.encoding=UTF-8', '-cp', late, 'Modern')));
      run('java', '-cp', jar.slice(10), 'com.android.tools.r8.D8', '--release', '--min-api', '26', '--output', late, ...readdirSync(late).filter((f) => f.endsWith('.class')).map((f) => `${late}/${f}`)); writeFileSync(at('modern.dex'), readFileSync(`${late}/classes.dex`));
      // The application, against the shape of the classes it names.
      const app = (n) => fileURLToPath(new URL(`../app/${n}`, DIR)), src = `${dir}/stubs`, shape = `${dir}/shape`, made = `${dir}/app`; for (const d of [shape, made]) mkdirSync(d);
      const stubs = readFileSync(app('stubs.txt'), 'utf8').split('\n=== ').slice(1).map((s) => { const i = s.indexOf('\n'), f = `${src}/${s.slice(0, i)}.java`; mkdirSync(f.slice(0, f.lastIndexOf('/')), { recursive: true }); writeFileSync(f, s.slice(i + 1)); return f; });
      run('javac', '-nowarn', '--release', '8', '-d', shape, ...stubs); run('javac', '-nowarn', '--release', '8', '-cp', shape, '-d', made, app('Demo.java'));
      run('java', '-cp', jar.slice(10), 'com.android.tools.r8.D8', '--release', '--min-api', '16', '--output', made, ...readdirSync(`${made}/test`).map((f) => `${made}/test/${f}`)); writeFileSync(app('demo.dex'), readFileSync(`${made}/classes.dex`));
    } finally { rmSync(dir, { recursive: true }); }
  }
  const t = performance.now(), { lines, wrong, vm } = testDalvik();
  for (const w of wrong.slice(0, 40)) console.log(w);
  console.log(`dalvik: ${lines} lines, ${wrong.length} not as a Java machine's${process.argv.includes('--time') ? `; ${vm.made} methods, ${Math.round(performance.now() - t)} ms` : ''}`);
  process.exit(wrong.length ? 1 : 0);
}
