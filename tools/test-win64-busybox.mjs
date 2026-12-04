// test-win64-busybox.mjs — busybox-w32's 64-bit build on MIRAGE-WIN64 (cpu64, both engines) against its 32-bit
// build on MIRAGE-WIN32, command by command: stdout, stderr and the exit status must be the same.
//
//   node tools/test-win64-busybox.mjs            # the cases below; skipped when the binaries are not there
//   node tools/test-win64-busybox.mjs -v         # and print what each case printed
//   node tools/test-win64-busybox.mjs -k sort    # the cases whose name contains "sort"
//
// The binaries are busybox-w32's (frippery.org/busybox, GPL-2.0): busybox64.exe (PE32+, 707,072 bytes) and
// busybox.exe (PE32, 626,190 bytes), in tools/win64/targets/ -- fetched by hand, never committed (.gitignore).
// Both are MinGW-w64 builds against msvcrt.dll: the same C source at both widths, so the 32-bit one, on
// MIRAGE-WIN32 that runs so many 32-bit programs, is the reference the 64-bit one meets. The text applets
// are test-x64-busybox's (whose outputs are Linux's); the shell's cases use only what busybox-w32's sh does
// without starting another process. Where a case says what it must print (want: Linux busybox's, or the shell's
// plain answer), both must print that.
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { runWin64, runWin32 } from './win64/run.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'win64', 'targets');
const B64 = join(DIR, 'busybox64.exe'), B32 = join(DIR, 'busybox.exe');
const enc = (s) => new TextEncoder().encode(s);
const DATA = 'banana 3 yellow\napple 10 red\ncherry 7 dark red\ndate 1 brown\nelderberry 22 purple\nfig 5 green\n';
const FILES = () => ({ 'data.txt': enc(DATA), 'sub/notes.txt': enc('one note\n'), 'sub/deeper/x.log': enc('log line\n') });

/** name, argv (after busybox), optional stdin: test-x64-busybox's text applets. */
const TEXT = [
  { n: 'echo', a: ['echo', 'hello', 'world'] },
  { n: 'echo -n -e', a: ['echo', '-ne', 'a\\tb\\n\\x41'] },
  { n: 'cat', a: ['cat', 'data.txt', 'sub/notes.txt'] },
  { n: 'ls', a: ['ls', '-1', '-a', 'sub'], want: '.\n..\ndeeper\nnotes.txt\n' },
  { n: 'wc', a: ['wc', 'data.txt'] },
  { n: 'sort', a: ['sort', 'data.txt'] },
  { n: 'sort -n -k2', a: ['sort', '-n', '-k2', 'data.txt'] },
  { n: 'sort -r (stdin)', a: ['sort', '-r'], stdin: DATA },
  { n: 'sed', a: ['sed', '-e', 's/e/E/g', '-e', '3d', 'data.txt'] },
  { n: 'awk', a: ['awk', '{ n += $2; print NR ": " $1 " " length($0) } END { print "sum", n, n / NR }', 'data.txt'],
    want: '1: banana 15\n2: apple 12\n3: cherry 17\n4: date 12\n5: elderberry 20\n6: fig 11\nsum 48 8\n' },
  { n: 'grep', a: ['grep', '-n', 'an', 'data.txt'] },
  { n: 'grep -c (no match: status 1)', a: ['grep', '-c', 'zzz', 'data.txt'] },
  { n: 'grep -E', a: ['grep', '-E', '^[a-c].* [0-9]{2} ', 'data.txt'] },
  { n: 'sha256sum', a: ['sha256sum', 'data.txt', 'sub/notes.txt'] },
  { n: 'md5sum', a: ['md5sum', 'data.txt'] },
  { n: 'tr', a: ['tr', 'a-z', 'A-Z'], stdin: DATA },
  { n: 'tr -d -s', a: ['tr', '-s', ' ', '-d', 'aeiou'], stdin: 'a  lot   of    spaces\n' },
  { n: 'head', a: ['head', '-n', '2', 'data.txt'] },
  { n: 'tail', a: ['tail', '-n', '2', 'data.txt'] },
  { n: 'tail -c', a: ['tail', '-c', '12', 'data.txt'] },
  { n: 'expr', a: ['expr', '6', '*', '7', '+', '1'] },
  { n: 'expr (false)', a: ['expr', '3', '<', '2'] },
  { n: 'printf', a: ['printf', '%05d|%-4s|%x|%.3f|%c\\n', '42', 'ab', '255', '3.14159', 'z'] },
  { n: 'seq', a: ['seq', '3', '4', '19'] },
  { n: 'seq -s', a: ['seq', '-s', ',', '-w', '8', '11'] },
  { n: 'cut', a: ['cut', '-d', ' ', '-f', '1,3', 'data.txt'] },
  { n: 'cut -c', a: ['cut', '-c', '2-4', 'data.txt'] },
  { n: 'find', a: ['find', 'sub', '-name', '*.log'], want: 'sub/deeper/x.log\n' },
  { n: 'find -type d', a: ['find', 'sub', '-type', 'd'], want: 'sub\nsub/deeper\n' },
  { n: 'basename', a: ['basename', '/a/b/c.txt', '.txt'] },
  { n: 'dirname', a: ['dirname', '/a/b/c.txt'] },
  { n: 'true', a: ['true'] },
  { n: 'false', a: ['false'] },
];
const SH = [
  { n: 'sh: arithmetic', a: ['sh', '-c', 'x=6; echo $((x * 7 + 1)) $((x / 4)) $((x % 4)) $((1 << 40))'], want: '43 1 2 1099511627776\n' },
  { n: 'sh: loops and tests', a: ['sh', '-c', 'for i in 1 2 3; do if [ $i -ne 2 ]; then echo i=$i; fi; done; n=0; while [ $n -lt 3 ]; do n=$((n+1)); done; echo n=$n'] },
  { n: 'sh: functions and status', a: ['sh', '-c', 'f() { echo "f $1 $#"; return 4; }; f a b; echo $?; g() { local v=in; echo $v; }; v=out; g; echo $v'], want: 'f a 2\n4\nin\nout\n' },
  { n: 'sh: case and parameters', a: ['sh', '-c', 's=hello.tar.gz; echo ${s%.gz} ${s#*.} ${#s}; case $s in *.gz) echo gz;; *) echo other;; esac'], want: 'hello.tar tar.gz 12\ngz\n' },
  { n: 'sh: set and shift', a: ['sh', '-c', 'set -- a "b c" d; echo $#; shift; echo "$1"; for w in "$@"; do echo "[$w]"; done'] },
  { n: 'sh: read from stdin', a: ['sh', '-c', 'while read a b c; do echo "$c/$a"; done'], stdin: DATA },
  { n: 'sh: printf builtin', a: ['sh', '-c', 'printf "%05d|%-4s|%x|%s\\n" 42 ab 255 "$((3*3))"'] },
  { n: 'sh: exit status', a: ['sh', '-c', 'false || echo recovered; true && exit 7'] },
];
export const CASES = [...TEXT, ...SH];

/** argv as a Windows command line, quoted as the C runtime splits it (src/win32/ucrt.js commandLineWords). */
const quote = (w) => (w && !/[\s"]/.test(w) ? w : '"' + w.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"');
const norm = (s) => s.replace(/mirage-win(32|64): /g, 'mirage: ');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const verbose = process.argv.includes('-v'), k = process.argv.indexOf('-k'), only = k > 0 ? process.argv[k + 1] : null;
  if (!existsSync(B64) || !existsSync(B32)) { console.log('busybox-w32 vs MIRAGE-WIN32: skipped (tools/win64/targets/busybox64.exe, busybox.exe not there)'); process.exit(0); }
  const b64 = new Uint8Array(readFileSync(B64)), b32 = new Uint8Array(readFileSync(B32));
  const t0 = Date.now();
  let runs = 0, bad = 0;
  for (const c of CASES) {
    if (only && !c.n.includes(only)) continue;
    const args = c.a.map(quote).join(' '), stdin = c.stdin === undefined ? null : enc(c.stdin);
    const run = (f) => { try { const r = f(); return { status: r.status, out: r.out, err: norm(r.err), ended: r.ended }; } catch (e) { return { status: 'threw', out: '', err: e.message, ended: 'threw' }; } };
    const ref = run(() => runWin32(b32, { path: 'C:\\busybox.exe', args, files: FILES(), stdin, maxSlices: 200000 }));
    for (const engine of ['interp', 'rec']) {
      const r = run(() => runWin64(b64, { path: 'C:\\busybox.exe', args, files: FILES(), stdin, engine }));
      runs++;
      const ok = ref.ended === 'exit' && r.status === ref.status && r.out === ref.out && r.err === ref.err && (c.want === undefined || r.out === c.want);
      if (!ok) bad++;
      if (!ok || verbose) {
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.n} [${engine}]`);
        if (!ok) console.log(`     32: ${ref.ended} ${ref.status} ${JSON.stringify(ref.out)} ${JSON.stringify(ref.err)}\n     64: ${r.ended} ${r.status} ${JSON.stringify(r.out)} ${JSON.stringify(r.err)}${c.want === undefined ? '' : `\n   want: ${JSON.stringify(c.want)}`}`);
        else console.log(`     ${r.status} ${JSON.stringify(r.out)}`);
      }
    }
  }
  console.log(`busybox-w32 64-bit vs 32-bit: ${runs - bad}/${runs} runs the same (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  process.exit(bad ? 1 : 0);
}
