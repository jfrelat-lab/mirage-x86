// macos/libsystem.js — libSystem made in JavaScript: the functions a Mach-O program imports, by name (without
// the leading underscore; a `$INODE64`-style suffix falls back to the plain name), and the data it imports
// (`$data`: name -> address in libSystem's data pages). Each function takes the call's arguments (`A`, see
// darwin.js) and answers a number, a BigInt, { d } for a double in XMM0, KEEP, BLOCK -- or is a generator
// that yields calls into the program. The groups are in ls-mem.js (heap, string.h), ls-stdio.js, ls-proc.js
// (errno, the process, the environment, files), ls-misc.js (time, sorting, ctype, conversions, libm),
// ls-signal.js (fork, exec, wait, signals), ls-thread.js (pthreads, thread-local variables).

import { addMem } from './ls-mem.js';
import { addStdio, FILE_SIZE } from './ls-stdio.js';
import { addProc } from './ls-proc.js';
import { addMisc } from './ls-misc.js';
import { addSignal } from './ls-signal.js';
import { addThread } from './ls-thread.js';

export function makeLibSystem(x) {
  const L = { $data: {} };
  addMem(x, L); addStdio(x, L); addProc(x, L); addMisc(x, L); addSignal(x, L); addThread(x, L);

  /** A new program in this address space: libSystem's data and state, before its binds. */
  L.$init = () => {
    const s = x.st();
    s.heap = x.heapInit(); s.atexit = [];
    const D = L.$data, ptr = (v) => { const a = x.data(8, 8); x.w64(a, v); return a; };
    const sF = x.stdioInit();
    D.__sF = sF;
    D.__stdinp = x.stdinp = ptr(sF); D.__stdoutp = x.stdoutp = ptr(sF + FILE_SIZE); D.__stderrp = x.stderrp = ptr(sF + 2 * FILE_SIZE);
    D.__stack_chk_guard = ptr(0x2f8a6c1d5e3b9047);
    D._DefaultRuneLocale = D._CurrentRuneLocale = x.runeLocale();
    D.__mb_cur_max = ptr(1);
    D.environ = x.environVar = ptr(0);
    D.NXArgc = x.argcVar = ptr(0); D.NXArgv = x.argvVar = ptr(0);
    D.__progname = x.prognameVar = ptr(0);
    x.tmBuf = x.data(64); x.strBuf = x.data(1024); x.strtokSave = ptr(0);
    x.utcName = x.data(8); x.putStr(x.utcName, 'UTC');
    x.signalInit();
  };
  /** The stack is built: argc, argv, envp, the program's name. */
  L.$start = ({ argc, argv, envp, progname }) => {
    x.w64(x.argcVar, argc); x.w64(x.argvVar, argv); x.w64(x.environVar, envp);
    const p = x.data(progname.length + 1); x.putStr(p, progname); x.w64(x.prognameVar, p);
  };
  return L;
}
