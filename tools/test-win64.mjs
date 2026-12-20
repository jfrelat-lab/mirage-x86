// test-win64.mjs — MIRAGE-WIN64's gate (docs/notes/win64.md): 64-bit Windows programs of our own
// (tools/win64/src/*.c, built by tools/win64/build.sh with clang and tools/win64/link.mjs; the .exe files
// committed) run on cpu64's interpreter and its recompiler, against the output and exit code they must give.
//   node tools/test-win64.mjs
import { readFileSync } from 'fs';
import { runWin64, runWin32 } from './win64/run.mjs';
import { peHeader64 } from '../src/win64/pe64.js';
import { parseCoff, link } from './win64/link.mjs';

let fail = 0;
const eq = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};
const exe = (n) => new Uint8Array(readFileSync(new URL(`./win64/${n}.exe`, import.meta.url)));

// The images are what the test means them to be: linked at x64's default base, above 4 GB, so the loader
// moves them; hello.exe with DIR64 fixups to apply, pebfile.exe with none and DYNAMIC_BASE.
{
  const h = peHeader64(exe('hello')), p = peHeader64(exe('pebfile'));
  eq('win64: the test images are PE32+ at 140000000h; hello.exe has base relocations, pebfile.exe none',
    [h.base.toString(16), h.dirs[5].size > 0, p.base.toString(16), p.dirs[5].size, (p.dllChars & 0x40) !== 0], ['140000000', true, '140000000', 0, true]);
}

const PROGRAMS = [
  { name: 'hello', args: 'one two', status: 7,
    out: 'hello, win64\nimage: MZ\ncmd: "C:\\hello.exe" one two\none two three\n' },
  { name: 'pebfile', status: 0, x64only: true,
    out: 'pebfile.exe ntdll.dll kernel32.dll \nteb: same both ways\nlstrlenA: 16\nat 4: efg\n' },
  // msvcrt.dll in JavaScript: printf's variadic slots (a double in an integer register), qsort's comparison called
  // through the x64 frame, malloc's alignment, a TLS variable and a TLS callback before the entry point.
  { name: 'crt', status: 3,
    out: 'printf: -42 str 3000000000 beef z|    7|ab  |\ndoubles: 3.142 0.5 1.234568e+04\nint64: -1234567890123 18000000000000000000 123456789abc\n' +
      'many: 1 2 3 4 5 6 7 8\nsprintf: id-009-2.4 (10)\nqsort: -100 -3 -1 0 2 5 7 8 42 64 99 1099511627776 (compared, stack aligned)\n' +
      'malloc: aligned to two pointers\ntls: callback called, reason 1, saw 40, now 42\nthread: saw 40, slot was 0, exit 99; main\'s 42, slot 7, stack aligned\n' +
      'tls: the thread\'s attach 1 (saw 40), detach 1\n' +
      'sysinfo: page 4096, granularity 65536, processors 1, mask 1; query whole, committed yes, stack\'s own yes\nfloats: floorf 2, sqrtf(2) 1.4142\n' },
  // A program as MinGW-w64's gcc makes it (tools/win64/build-mingw.sh): its own start-up and main(argc, argv),
  // its printf (MinGW's, through fputc and fwrite on &_iob[1] or __iob_func()), msvcrt's strtoll, qsort,
  // setjmp/longjmp (x64's _JUMP_BUFFER), stdio on a file through getc's macro, a __thread variable;
  // CommandLineToArgvW's array of pointers, GetTickCount64's 64-bit result, GetSystemTimePreciseAsFileTime.
  { name: 'mingw', args: 'one "two words" a\\"q "tail\\\\"', status: 9,
    out: 'argc 5: [one] [two words] [a"q] [tail\\]\nint64: -1234567890123 18000000000000000000 123456789abc -42  3.14|ab    |z\n' +
      'snprintf: 0002.500/ff/s (13)\nsscanf: 3 17 apples 2.25\nstrtoll: -9007199254740993 rest \'xyz\' ffffffffffffffff\n' +
      'qsort: -100 -3 0 5 7 42 1099511627776 (42 at 5)\nlongjmp: 50 from depth 5\nfile: 20 bytes, \'one\' then \'l\' then 7 \'ine two\'\n' +
      'tls: 40 now 42\ngetenv PATH: set\nargvw 5: [one] [two words] [a"q] [tail\\] end null\ntick64: high zero, as GetTickCount\n' +
      'filetime: precise within a second\n' },
  // DLLs of the program's own (MinGW's): mylib.dll imported -- mapped, moved, its DllMain run before the entry
  // point --, plugin.dll loaded with LoadLibraryA (its DllMain then), importing mylib's function and variable. Two
  // threads (one returning, one calling ExitThread): mylib told of each start and end, on that thread (DLL_THREAD_ATTACH,
  // DLL_THREAD_DETACH); the plugin not (DisableThreadLibraryCalls).
  { name: 'dlls', dlls: ['mylib.dll', 'plugin.dll'], status: 5, err: 'mirage: GetProcAddress(plugin.dll, nothing): none\n',
    out: 'mylib: attach, loaded statically\nmain: add3 1006, mul64 21000000000, counter 101\nplugin: attach, mylib already there\n' +
      'main: plugin C:\\plugin.dll, sum 1116, no such export 1\nmain: threads 3 7, mylib saw adad, the plugin 0\n' +
      'main: again the same 1, free 1 1\n' },
  // Stage 3 (MinGW's): two threads with their own __thread copy, a counting semaphore, their results; a window's
  // class and messages (WNDCLASSW and MSG in x64's layout, the procedure called through x64's convention, LPARAM
  // signed), GWLP_USERDATA; DirectSound's COM (8-byte vtables and out pointers), a buffer locked where it wraps. CREATESTRUCT,
  // PAINTSTRUCT, WNDCLASS and WNDCLASSEX as GetClassInfoW and GetClassInfoExW write them: each in its width's layout.
  { name: 'gui', status: 0, max: 3e7,
    out: 'threads: main\'s own 5, waiting 0\nthreads: results 120 160, both ran 2, main\'s still 5\n' +
      'create: params yes, instance yes, 200x100 at 10,20, style yes, ex 40000, name yes, class yes\npaint: dc yes, the client area yes, erase 0\n' +
      'class: 1, proc yes, instance yes, style 3, extra 8 16, brush yes; ex: 1, size kept, proc yes, extra 8 16, small icon none\n' +
      'loop: message 1 for the window yes, lParam -5\n' +
      'proc: WM_USER+1 wp 1234 lp -5 data 4242\nsend: 21\ndsound: lock 96 + 104, written through\n' },
  // C++ exceptions (MinGW's g++, libstdc++ and libgcc linked in): on x64 an SEH exception, libgcc's
  // _GCC_specific_handler over RtlUnwindEx (src/win64/seh.js); on i386 the program's own unwinder. Destructors
  // while unwinding, a base class's catch, a rethrow, libstdc++'s bad_cast, a constructor that throws, a catch
  // passed over, 200 throws in a loop.
  { name: 'cxx', status: 4,
    out: 'int: 14, trail x3y2z1321\nderived: derived, n 9\nrethrow: 10, trail 321R\nbad_cast: caught, a std::exception yes\n' +
      'constructor: 42, trail abBA\npassed over: 42, to the outer frame\nloop: 200 caught, sum 40200\n' },
  // Stage 4 (clang's __try, x64 only): a page fault dispatched to an __except, its record's parameters; RaiseException
  // through a declining filter and a __finally (filters first, the __finally while unwinding, the except block last);
  // a filter continuing; a vectored handler stepping over #DE; RtlVirtualUnwind's walk; the unhandled-exception
  // filter, then the end with the fault's code (C0000005h: its low byte the status here).
  { name: 'seh', status: 5, x64only: true, err: 'mirage: unhandled exception c0000005 at 401347\n',
    out: 'fault: taken 1, code c0000005, write 1 at 0\nnested: exF\nraise: a0Ffe, code e0001234, parameter 5678\ncontinue: 1\n' +
      'vectored: 10 / 0 = 77, 10 / 3 = 3\nwalk: 3 frames, each its callee\'s return address\nlast chance: 10 / 0 = 77\nunhandled: c0000005, the filter called\n' },
];
// The program's disk: its DLLs (of its width), beside it. Its diagnostics on stderr, either loader's prefix as one.
const disk = (dir, p) => Object.fromEntries((p.dlls || []).map((n) => [n, new Uint8Array(readFileSync(new URL(`./win64/${dir}${n}`, import.meta.url)))]));
const norm = (s) => s.replace(/mirage-win(32|64): /g, 'mirage: ');
for (const engine of ['interp', 'rec']) {
  for (const p of PROGRAMS) {
    const r = runWin64(exe(p.name), { path: `C:\\${p.name}.exe`, args: p.args || '', files: disk('', p), engine, max: p.max || 1e7 });
    eq(`win64 ${engine}: ${p.name}.exe prints and exits as it must`, [r.ended, r.status, r.out, norm(r.err)], ['exit', p.status, p.out, p.err || '']);
  }
}

// On the wall clock (the page's), a run whose threads all wait gives the time back: gui.exe's Sleep(10), its two
// workers on a semaphore, ends the run ('wait', machine.blocked) instead of retrying the call to its limit --
// Bunker Era 64k's SwapBuffers did that, one frame a second in the page.
{
  const r = runWin64(exe('gui'), { path: 'C:\gui.exe', files: disk('', PROGRAMS.find((q) => q.name === 'gui')), engine: 'rec', max: 1e7, realTime: true });
  eq('win64: every thread waiting on the wall clock ends the run', [r.ended, r.blocked, r.instret < 1e6], ['wait', true, true]);
}

// The same sources built for i386 (tools/win64/x86, by the same compilers) on MIRAGE-WIN32: the reference.
// What the 64-bit build prints, the 32-bit one must print too (and both what the test expects).
for (const p of PROGRAMS.filter((q) => !q.x64only)) {
  const x86 = new Uint8Array(readFileSync(new URL(`./win64/x86/${p.name}.exe`, import.meta.url)));
  const r = runWin32(x86, { path: `C:\\${p.name}.exe`, args: p.args || '', files: disk('x86/', p) });
  eq(`win32: the i386 build of ${p.name}.c prints and exits as the x64 one must`, [r.ended, r.status, r.out, norm(r.err)], ['exit', p.status, p.out, p.err || '']);
}

// The linker on an object made here: a REL32 call to an import with no dllimport goes through a thunk
// (jmp [rip+IAT]), an ADDR64 in .data gets its DIR64 fixup. (A COFF object by hand: one .text, one .data.)
{
  const coff = makeObject();
  const img = link([parseCoff(coff, 't.obj')], { entry: 'start' }), h = peHeader64(img);
  const r = runWin64(img, { path: 'C:\\t.exe', max: 1e5 });
  eq('win64: link.mjs -- a thunk for a plain call to an import, a DIR64 fixup for an ADDR64', [r.ended, r.status, h.dirs[5].size > 0], ['exit', 42, true]);
}

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);

/** A COFF object: start: sub rsp,28h; mov rax,[rip+ptr]; mov ecx,[rax]; call ExitProcess (REL32, no __imp_). */
function makeObject() {
  const text = [0x48, 0x83, 0xec, 0x28, 0x48, 0x8b, 0x05, 0, 0, 0, 0, 0x8b, 0x08, 0xe8, 0, 0, 0, 0, 0xcc];
  const data = [0, 0, 0, 0, 0, 0, 0, 0, 42, 0, 0, 0];           // ptr (-> data+8), then the value 42
  const b = [], u16 = (v) => b.push(v & 255, v >> 8), u32 = (v) => b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  const name8 = (s) => { for (let i = 0; i < 8; i++) b.push(i < s.length ? s.charCodeAt(i) : 0); };
  const hdr = 20, secs = hdr + 80, textAt = secs, textRel = textAt + text.length, dataAt = textRel + 20, dataRel = dataAt + data.length, sym = dataRel + 10;
  u16(0x8664); u16(2); u32(0); u32(sym); u32(4); u16(0); u16(0);
  name8('.text'); u32(0); u32(0); u32(text.length); u32(textAt); u32(textRel); u32(0); u16(2); u16(0); u32(0x60500020);
  name8('.data'); u32(0); u32(0); u32(data.length); u32(dataAt); u32(dataRel); u32(0); u16(1); u16(0); u32(0xc0500040);
  b.push(...text);
  u32(7); u32(1); u16(4);                                          // REL32 -> .data (symbol 1)
  u32(14); u32(3); u16(4);                                         // REL32 -> ExitProcess (symbol 3)
  b.push(...data);
  u32(0); u32(1); u16(1);                                          // ADDR64 -> .data, its addend 8 in place
  const symbol = (s, value, sec, cls) => { name8(s); u32(value); u16(sec); u16(0); b.push(cls, 0); };
  data[0] = 8;
  b.splice(dataAt, data.length, ...data);
  symbol('start', 0, 1, 2); symbol('.data', 0, 2, 3); symbol('.text', 0, 1, 3); symbol('ExitProc', 0, 0, 2);
  // 'ExitProcess' is longer than 8: the string table, its size first.
  b.splice(sym + 3 * 18, 8, 0, 0, 0, 0, 4, 0, 0, 0);
  const str = 'ExitProcess\0'; u32(4 + str.length); for (const ch of str) b.push(ch.charCodeAt(0));
  return Uint8Array.from(b);
}
