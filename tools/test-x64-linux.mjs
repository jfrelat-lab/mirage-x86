// test-x64-linux.mjs — boot x86-64 Linux on the 64-bit PC (src/cpu64/pc64.js) to a busybox shell
// and type commands into it over COM1.
//
//   node tools/test-x64-linux.mjs [-v] [--engine=rec|interp] [--profile]
//   node tools/test-x64-linux.mjs --capture     # expected.txt from QEMU (qemu-system-x86_64, -cpu qemu64,-apic)
//
// The kernel (Linux 6.12, tinyconfig plus tools/x64-linux/kernel.config) and the initramfs (the
// static busybox of tools/x64-busybox) are built by tools/x64-linux/build.sh into the gitignored
// tools/x64-linux/out/; without them this test is skipped. vmlinux is entered at startup_64 through
// the 64-bit boot protocol (the bzImage gives the setup header). Each command of COMMANDS is typed
// after the shell's prompt; the transcript from /init's first line on, kernel messages removed, must
// be the one QEMU gives with the same kernel and the same commands (tools/x64-linux/expected.txt).
// -v prints the boot log; it ends with the instruction count, the time and the machine's counters.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PC64, TSC_HZ } from '../src/cpu64/pc64.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, 'x64-linux'), OUT = join(DIR, 'out');
const CMDLINE = 'console=ttyS0';
const COMMANDS = [
  'uname -a',
  'echo $((6 * 7)) $HOME',
  'ls /',
  'cat /proc/cmdline',
  'seq 1 100 | wc -l',
  'echo hello > /tmp/f; cat /tmp/f; ls -l /tmp/f | wc -w',
  'sha256sum /bin/busybox',
  'for i in 1 2 3; do echo loop $i; done',
  'sh -c "exit 3"; echo status $?',
  'grep -c processor /proc/cpuinfo',
  'echo END-OF-TEST-$((40 + 2))',
];
const PROMPT = '~ # ';
const args = process.argv.slice(2);
const verbose = args.includes('-v');
const engine = (args.find((a) => a.startsWith('--engine=')) || '--engine=rec').slice(9);

/** The transcript: from MIRAGE-INIT on, kernel messages ("[    1.234567] ...") and CRs removed. */
const transcript = (s) => {
  const i = s.indexOf('MIRAGE-INIT');
  const t = (i < 0 ? '' : s.slice(i)).replace(/\r/g, '').replace(/\[ *\d+\.\d+\] [^\n]*\n/g, '');
  const e = t.indexOf('END-OF-TEST-42\n');
  return e < 0 ? t : t.slice(0, e + 15);
};

if (!existsSync(join(OUT, 'vmlinux'))) {
  console.log('test-x64-linux: skipped (no tools/x64-linux/out/vmlinux: sh tools/x64-linux/build.sh)');
  process.exit(0);
}
const files = { vmlinux: join(OUT, 'vmlinux'), setup: join(OUT, 'bzImage'), initrd: join(OUT, 'initramfs.cpio') };

if (args.includes('--capture')) capture();
else run();

function run() {
  const m = new PC64({ engine, ram: 128 << 20 });
  m.loadLinux({
    vmlinux: new Uint8Array(readFileSync(files.vmlinux)), setup: new Uint8Array(readFileSync(files.setup)),
    initrd: new Uint8Array(readFileSync(files.initrd)), cmdline: CMDLINE,
  });
  if (verbose) m.onSerial = (b) => process.stdout.write(String.fromCharCode(b));
  const queue = [...COMMANDS];
  let typing = [], seen = 0, promptAt = -1, len = 0, done = false;
  const t0 = performance.now();
  const r = m.run(2e9, (mm) => {
    // At each new prompt, type the next command, one byte whenever the receiver is empty. (Called
    // between slices: it looks at new output only.)
    if (typing.length && mm.serial.rx.length === 0) mm.serial.receive(typing.shift());
    if (mm.out.length === len) return false;
    len = mm.out.length;
    const p = mm.out.indexOf(PROMPT, seen);
    if (p >= 0 && typing.length === 0) {
      seen = p + PROMPT.length;
      if (promptAt < 0) promptAt = mm.cpu.instret;
      if (queue.length) typing = [...(queue.shift() + '\n')];
    }
    if (typing.length && mm.serial.rx.length === 0) mm.serial.receive(typing.shift());
    done = done || /END-OF-TEST-42\r?\n/.test(mm.out.slice(-40));
    return done;
  });
  const ms = performance.now() - t0;
  const got = transcript(m.out), expected = readFileSync(join(DIR, 'expected.txt'), 'latin1');
  const a = got.split('\n'), b = expected.split('\n');
  let line = -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { line = i; break; }
  const n = m.cpu.instret;
  console.log(`test-x64-linux (${engine}): ${r}, ${(n / 1e6).toFixed(1)} M instructions (${(promptAt / 1e6).toFixed(1)} M to the first prompt), ` +
    `${(m.cpu.tsc() / TSC_HZ).toFixed(2)} s of guest time, ${(ms / 1000).toFixed(1)} s, ${(n / ms / 1000).toFixed(1)} M instr/s`);
  if (verbose) console.log(m.stats, m.mem.stats, m.cpu.rec ? m.cpu.rec.stats : '');
  if (line >= 0 || r !== 'until') {
    console.log(`FAIL: ${r}${m.stopped ? ' (' + m.stopped + ')' : ''}` + (line >= 0 ? `, transcript line ${line + 1}:\n  got      ${JSON.stringify(a[line])}\n  expected ${JSON.stringify(b[line])}` : ''));
    if (!verbose) console.log(m.out.slice(-3000));
    process.exit(1);
  }
  console.log(`test-x64-linux: the shell transcript (${COMMANDS.length} commands) matches QEMU's`);
}

function capture() {
  const q = spawn('qemu-system-x86_64', ['-M', 'pc', '-cpu', 'qemu64,-apic', '-m', '128', '-kernel', files.setup, '-initrd', files.initrd,
    '-append', CMDLINE, '-display', 'none', '-no-reboot', '-serial', 'stdio', '-monitor', 'none'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '', seen = 0;
  const queue = [...COMMANDS];
  const timer = setTimeout(() => { console.log('QEMU timed out:\n' + out); q.kill(); process.exit(1); }, 120000);
  q.stdout.on('data', (d) => {
    out += d.toString('latin1');
    const p = out.indexOf(PROMPT, seen);
    if (p >= 0) {
      seen = p + PROMPT.length;
      if (queue.length) q.stdin.write(queue.shift() + '\n');
    }
    if (/END-OF-TEST-42\r?\n/.test(out)) {
      clearTimeout(timer); q.kill();
      const t = transcript(out);
      writeFileSync(join(DIR, 'expected.txt'), t);
      console.log(`tools/x64-linux/expected.txt: ${t.split('\n').length - 1} lines from QEMU`);
    }
  });
}
