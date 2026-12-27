// test-bionic.mjs — MIRAGE's Android libc (src/android/bionic.js) against the real one, call by call.
//
//   node tools/test-bionic.mjs              the calls of tools/android/bionic-cases.mjs against the answers recorded in
//                                           tools/bionic-expected.json (tools/test.js runs it too)
//   node tools/test-bionic.mjs --capture    asks Android's own libc.so and libm.so again. Docker, two i386 images:
//                                           BIONIC_IMAGE (termux/termux-docker:i686) and BIONIC_GCC (a Linux gcc)
//   node tools/test-bionic.mjs strtod       only these functions, every difference shown
import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GROUPS, encode, decode, run, spell, agree } from './android/bionic-cases.mjs';

const FILE = new URL('./bionic-expected.json', import.meta.url);

/** { calls, wrong: [{ call, want, got }] } against the recorded answers. */
export function testBionic() {
  const want = JSON.parse(readFileSync(FILE, 'utf8')), got = run(), wrong = []; let calls = 0;
  GROUPS.forEach((g, i) => g.forEach((c, j) => { calls++; if (!agree(c, want[i]?.[j] ?? 'not recorded', got[i][j])) wrong.push({ name: c[1], call: spell(c), want: want[i]?.[j], got: got[i][j] }); }));
  return { calls, wrong };
}

/** The real libc's answers. No network, no capability; bionic's personality(PER_LINUX32), which an ARM Mac's kernel lacks, answered 0. */
function capture() {
  const image = process.env.BIONIC_IMAGE || 'termux/termux-docker:i686', gcc = process.env.BIONIC_GCC || 'prism-gcc:bookworm', here = fileURLToPath(new URL('./android/', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'bionic-')), docker = (...a) => execFileSync('docker', a, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'], timeout: 60000 });
  try {
    const id = docker('create', '--platform', 'linux/386', image).toString().trim();
    try { docker('cp', `${id}:/data/data/com.termux/files/usr/opt/aosp/lib`, join(dir, 'lib')); } finally { docker('rm', id); }
    cpSync(join(here, 'bionic-oracle.c'), join(dir, 'oracle.c')); writeFileSync(join(dir, 'cases.bin'), encode());
    docker('run', '--rm', '--network', 'none', '--platform', 'linux/386', '-v', `${dir}:/o`, gcc, 'gcc', '-O1', '-fPIE', '-pie', '-fno-builtin', '-fno-stack-protector', '-nostdlib', '-Wl,--no-as-needed,--hash-style=both,--dynamic-linker=/system/bin/linker', '-Wl,--unresolved-symbols=ignore-in-shared-libs', '-o', '/o/oracle', '/o/oracle.c', '/o/lib/libc.so', '/o/lib/libm.so', '/o/lib/libdl.so');
    const text = docker('run', '--rm', '--init', '--network', 'none', '--cap-drop', 'ALL', '--user', '1000:1000', '--security-opt', 'no-new-privileges', '--security-opt', `seccomp=${join(here, 'bionic-seccomp.json')}`,
      '--platform', 'linux/386', '-v', `${dir}:/o:ro`, '--tmpfs', '/w:mode=1777', '-e', 'TZ=UTC', '--entrypoint', '/o/oracle', image, '/o/cases.bin').toString('latin1');
    const answers = decode(text); writeFileSync(FILE, '[\n' + answers.map((g) => JSON.stringify(g)).join(',\n') + '\n]\n');
    const none = new Set(GROUPS.flatMap((g, i) => g.filter((c, j) => answers[i][j] === 'missing').map((c) => c[1])));
    console.log(`${answers.flat().length} answers recorded${none.size ? `; not in this bionic: ${[...none].join(' ')}` : ''}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); if (args.includes('--capture')) capture();
  const only = args.filter((a) => !a.startsWith('--')), r = testBionic(), shown = r.wrong.filter((w) => !only.length || only.includes(w.name));
  for (const w of shown.slice(0, only.length ? 1000 : 20)) console.log(`${w.call}\n  bionic ${w.want}\n  mirage ${w.got}`);
  console.log(`bionic: ${r.calls} calls, ${r.wrong.length} answered otherwise`);
  process.exitCode = r.wrong.length ? 1 : 0;
}
