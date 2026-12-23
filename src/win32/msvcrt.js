// msvcrt.js — msvcrt.dll of src/win32/api.js: its own functions, beside the Universal CRT's (src/win32/ucrt.js).
import { ucrtApis } from './ucrt.js';
import { ABS, FABS, FTOL } from './crt-x86.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function msvcrtPart(shared) {
  const { st, send, ms, kernel32, formatC } = shared;
  // ---- msvcrt: the C runtime (cdecl), what an intro reaches for -------------------------------------
  // The Universal CRT (src/win32/ucrt.js), whose start-up msvcrt's shares.
  const ucrt = ucrtApis({ st, send }), ub = ucrt.find((t) => t.dll === 'ucrtbase.dll').fns;
  let seed = 1;
  const D = (f) => (x, ...a) => ({ st0: f(...a) });                   // a double on the x87 stack
  const CI = (f) => (x) => ({ st0: f(x.fpop()) });                    // _CIxxx: the argument on it too
  const CI2 = (f) => (x) => { const b = x.fpop(), a = x.fpop(); return { st0: f(a, b) }; };   // _CIpow: ST1 ^ ST0
  // _ftol: ST(0) popped, truncated, as a 64-bit integer in EDX:EAX -- the halves by arithmetic, not
  // BigInt (AVS converts 200,000 a second). Out of range or not a number: 8000000000000000h, as FISTP.
  const ftol = (x) => {
    const v = Math.trunc(x.fpop());
    if (!(v >= -9223372036854775808 && v < 9223372036854775808)) return { eax: 0, edx: 0x80000000 };
    const hi = Math.floor(v / 4294967296); return { eax: (v - hi * 4294967296) >>> 0, edx: hi >>> 0 };
  };
  const cd = { cdecl: true };
  const msvcrt = {
    rand: ['', () => { seed = (Math.imul(seed, 214013) + 2531011) >>> 0; return (seed >>> 16) & 0x7fff; }, cd],
    srand: ['u', (x, s) => { seed = s >>> 0; return 0; }, cd],
    sin: ['d', D(Math.sin), cd], cos: ['d', D(Math.cos), cd], tan: ['d', D(Math.tan), cd], sqrt: ['d', D(Math.sqrt), cd],
    atan: ['d', D(Math.atan), cd], exp: ['d', D(Math.exp), cd], log: ['d', D(Math.log), cd], fabs: ['d', D(Math.abs), FABS],
    floor: ['d', D(Math.floor), cd], ceil: ['d', D(Math.ceil), cd], pow: ['dd', D(Math.pow), cd], atan2: ['dd', D(Math.atan2), cd],
    fmod: ['dd', D((a, b) => a % b), cd],
    _CIsin: ['', CI(Math.sin), cd], _CIcos: ['', CI(Math.cos), cd], _CItan: ['', CI(Math.tan), cd], _CIsqrt: ['', CI(Math.sqrt), cd], _CIacos: ['', CI(Math.acos), cd], _CIasin: ['', CI(Math.asin), cd],
    _CIexp: ['', CI(Math.exp), cd], _CIlog: ['', CI(Math.log), cd], _CIatan: ['', CI(Math.atan), cd], _CIpow: ['', CI2(Math.pow), cd],
    _CIatan2: ['', CI2(Math.atan2), cd], _CIfmod: ['', CI2((a, b) => a % b), cd],
    _ftol: ['', ftol, FTOL], _ftol2: ['', ftol, FTOL], _ftol2_sse: ['', ftol, FTOL],
    abs: ['i', (x, v) => Math.abs(v), ABS],
    // C++'s operator new and delete (and their [] forms) by their decorated names, as malloc and free: the
    // COM DLLs Winamp's setup registers (CDDBControlWinamp.dll) allocate with them.
    '??2@YAPAXI@Z': ['u', (x, n) => x.win.heapAlloc(Math.max(1, n)), cd], '??_U@YAPAXI@Z': ['u', (x, n) => x.win.heapAlloc(Math.max(1, n)), cd],
    '??3@YAXPAX@Z': ['p', (x, p) => { if (p) x.win.heapFree(p); return 0; }, cd], '??_V@YAXPAX@Z': ['p', (x, p) => { if (p) x.win.heapFree(p); return 0; }, cd],
    // Functions to run at the exit (a DLL's static destructors): kept, never run -- the process's end needs
    // none of them here. Winamp registers its own with _onexit.
    _onexit: ['p', (x, f) => f, cd], __dllonexit: ['ppp', (x, f) => f, cd], atexit: ['p', () => 0, cd],
    // The C runtime's own locks (MinGW's __dllonexit takes _LOCK_EXIT around its table: SDL2_net's): threads
    // change only at system calls, so there is nothing to wait for.
    _lock: ['i', () => 0, cd], _unlock: ['i', () => 0, cd],
    malloc: ['u', (x, n) => x.win.heapAlloc(n), cd], calloc: ['uu', (x, n, k) => { const p = x.win.heapAlloc(n * k); x.write(p, new Uint8Array(n * k)); return p; }, cd],
    // free (and operator delete above) give the block back, as the UCRT's does: they kept everything, and
    // Warcraft III's installer, 32 KiB at a time, filled the heap.
    free: ['p', (x, p) => { if (p) x.win.heapFree(p); return 0; }, cd],
    memset: ['piu', (x, p, v, n) => { x.write(p, new Uint8Array(n).fill(v)); return p; }, cd],
    memcpy: ['ppu', (x, d, s, n) => { x.write(d, x.bytes(s, n)); return d; }, cd],
    strlen: ['p', (x, p) => x.str(p).length, cd],
    // _ftime(struct _timeb *): the seconds, the milliseconds, the time zone (UTC), no daylight saving.
    _ftime: ['p', (x, p) => { const t = x.lx.now ? x.lx.now() : Date.now() / 1000; x.w32(p, Math.floor(t)); x.w16(p + 4, Math.floor((t % 1) * 1000)); x.w16(p + 6, 0); x.w16(p + 8, 0); return 0; }, cd],
    time: ['p', (x, p) => { const t = x.lx.now ? x.lx.now() : Math.floor(Date.now() / 1000); if (p) x.w32(p, t); return t; }, cd],
    clock: ['', (x) => ms(x), cd],
    // exit ends the process, whichever thread calls it, its other threads with it: java.exe's main thread
    // returned through it, and HotSpot's threads kept the process alive.
    exit: ['i', (x, c) => { x.lx.exitProcess(c >>> 0); return 0; }, cd],
    /*
     * A Visual C++ 4-6 program's start-up (mainCRTStartup in its own code): its app type, the C
     * initializers (_initterm, through the UCRT's), its arguments (__getmainargs: argc, argv and the
     * environment, as the UCRT keeps them), the floating-point control word, _fmode and _commode; the
     * command line as a variable (_acmdln, a DATA export), and _adjust_fdiv, the Pentium FDIV bug's
     * workaround switch: 0, this FPU divides right. _except_handler3 is the handler a __try frame names:
     * called only on an exception, it lets the search go on; _XcptFilter, the top filter: the same.
     */
    __set_app_type: ['i', () => 0, cd], __setusermatherr: ub.__setusermatherr, _initterm: ub._initterm,
    __p__commode: ub.__p__commode, __p__fmode: ['', (x) => (st.fmode ||= (() => { const q = x.win.heapAlloc(4); x.w32(q, 0); return q; })()), cd],
    __getmainargs: ['pppip', (x, pc, pv, pe) => {
      x.w32(pc, x.r32(ub.__p___argc[1](x))); x.abi.wr(pv, x.r32(ub.__p___argv[1](x))); x.abi.wr(pe, ub._get_initial_narrow_environment[1](x));
      return 0;
    }, cd],
    _controlfp: ['uu', () => 0x0009001f, cd], _exit: ub._exit,
    // _control87: the x87's control word as _controlfp keeps it; _clearfp: its status word cleared (none raised).
    _control87: ['uu', () => 0x0009001f, cd], _clearfp: ['', () => 0, cd],
    // _fpreset: the floating-point package reinitialized (nothing kept to reset: the control word is _controlfp's).
    // The character macros' functions: ASCII (below 80h), C symbols (letters, digits, _; not a digit first), the low 7 bits.
    _fpreset: ['', () => 0, cd], __isascii: ['i', (x, c) => ((c >>> 0) < 0x80 ? 1 : 0), cd], __toascii: ['i', (x, c) => c & 0x7f, cd],
    __iscsym: ['i', (x, c) => (/^[A-Za-z0-9_]$/.test(String.fromCharCode(c & 0xff)) && c < 0x80 ? 1 : 0), cd],
    __iscsymf: ['i', (x, c) => (/^[A-Za-z_]$/.test(String.fromCharCode(c & 0xff)) && c < 0x80 ? 1 : 0), cd],
    _HUGE: ['', () => ({ f64: Infinity }), { data: true }],             // HUGE_VAL, a double
    _ismbcspace: ['u', (x, c) => (c === 0x20 || (c >= 9 && c <= 13) ? 8 : 0), cd], iswspace: ['u', (x, c) => (/\s/.test(String.fromCharCode(c & 0xffff)) ? 8 : 0), cd],
    putc: ['ip', (x, c, F) => ucrt.find((t) => t.fns.fputc).fns.fputc[1](x, c, F), cd],
    // localtime(&t), gmtime(&t): the struct tm of a 32-bit time_t (the machine's time zone is UTC), ucrt's.
    // The Java 2 Runtime's unpacker (1.4.2's installer) dates its log with them.
    localtime: ['p', (x, p) => ucrt.find((t) => t.fns._localtime32).fns._localtime32[1](x, p), cd],
    gmtime: ['p', (x, p) => ucrt.find((t) => t.fns._gmtime64).fns._gmtime64[1](x, p), cd],
    // ctime(&t): "Wed Jan 02 02:03:55 1980\n", local time (the machine's: UTC), in a buffer kept for it.
    ctime: ['p', (x, p) => msvcrt._ctime64[1](x, p, true), cd],
    // _ctime64(&t): the same of a 64-bit time_t (ctime's own on x64).
    _ctime64: ['p', (x, p, t32) => {
      const d = new Date((p ? (t32 ? x.r32(p) | 0 : x.r32(p) + (x.r32(p + 4) | 0) * 4294967296) : 0) * 1000), D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], two = (v) => String(v).padStart(2, '0');
      const s = `${D[d.getUTCDay()]} ${M[d.getUTCMonth()]} ${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} ${d.getUTCFullYear()}\n`;
      const b = (st.ctimeBuf ||= x.win.heapAlloc(32)); x.write(b, Uint8Array.from(s + '\0', (c) => c.charCodeAt(0))); return b;
    }, cd],
    _acmdln: ['', (x) => kernel32.GetCommandLineA[1](x), { data: true }],
    __initenv: ['', (x) => ub._get_initial_narrow_environment[1](x), { data: true }],   // the environment (char **), MinGW-w64's
    // The same as variables: _environ, __argv; _fmode and _commode (text mode, no commit), _timezone (UTC).
    _environ: ['', (x) => ub._get_initial_narrow_environment[1](x), { data: true }],
    __argv: ['', (x) => x.r32(ub.__p___argv[1](x)), { data: true }],
    _fmode: ['', () => 0, { data: true }], _commode: ['', () => 0, { data: true }], _timezone: ['', () => 0, { data: true }],
    // __p__acmdln: where _acmdln is (char **) -- MinGW-w64's start-up reads the command line so.
    __p__acmdln: ['', (x) => (st.acmdlnCell ||= (() => { const q = x.win.heapAlloc(8); x.abi.wr(q, kernel32.GetCommandLineA[1](x)); return q; })()), cd],
    // __p___initenv: where __initenv is (char ***) -- the Java 2 Runtime's java.exe (1.4) reads its environment so.
    __p___initenv: ['', (x) => (st.initenvCell ||= (() => { const q = x.win.heapAlloc(4); x.w32(q, ub._get_initial_narrow_environment[1](x)); return q; })()), cd],
    _adjust_fdiv: ['', () => 0, { data: true }],
    _except_handler3: ['pppp', () => 1, cd], _XcptFilter: ['up', () => 0, cd],
    isdigit: ub.isdigit,
    // sprintf(buf, fmt, ...): %d %i %u %x %X %c %s %f %%, with width and precision, the arguments read from
    // the caller's stack after the format (cdecl's varargs: doubles are 8 bytes there).
    vsprintf: ['ppp', (x, buf, fmt, ap) => { const out = formatC(x, x.str(fmt), ap); x.write(buf, new TextEncoder().encode(out + '\0')); return out.length; }, cd],
    // _fullpath: a relative path below C:\ (the program's directory), in a buffer of the program's or one allocated.
    _fullpath: ['ppu', (x, buf, rel, n) => {
      const r = x.str(rel), full = /^[a-z]:/i.test(r) ? r : 'C:\\' + r.replace(/^[\\/]+/, '').replace(/\//g, '\\');
      if (buf && full.length >= n) return 0;
      const p = buf || x.win.heapAlloc(full.length + 1); x.write(p, new TextEncoder().encode(full + '\0')); return p;
    }, cd],
    /*
     * setjmp and longjmp, Visual C++'s jmp_buf: EBP, EBX, EDI, ESI, ESP and EIP as the caller has them after the
     * call, then the thread's exception registration (fs:[0]). longjmp puts them back and returns `val` (1 for
     * 0) from the setjmp: the saved EIP set where the stub's RET takes it. The Java 2 Runtime's JPEG decoder
     * (libjpeg's error exit) leaves through it.
     */
    // What operator new does when memory runs out: the previous setting back (none), the C and C++ spellings.
    '?_set_new_mode@@YAHH@Z': ['i', () => 0, cd], _set_new_mode: ['i', () => 0, cd], '?_set_new_handler@@YAP6AHI@ZP6AHI@Z@Z': ['p', () => 0, cd],
    // _EH_prolog: a C++ function's exception frame (EAX its handler), built on the caller's stack -- x86 code,
    // msvcrt's own sequence: { next, handler, -1 } linked at fs:[0], EBP the frame's, then back to the caller.
    _EH_prolog: ['', () => 0, { cdecl: true, x86: () => Uint8Array.of(
      0x6a, 0xff,                                     // push -1
      0x50,                                           // push eax                  the handler
      0x64, 0xa1, 0, 0, 0, 0,                         // mov eax, fs:[0]
      0x50,                                           // push eax                  the previous registration
      0x8b, 0x44, 0x24, 0x0c,                         // mov eax, [esp+0Ch]        the return address
      0x64, 0x89, 0x25, 0, 0, 0, 0,                   // mov fs:[0], esp
      0x89, 0x6c, 0x24, 0x0c,                         // mov [esp+0Ch], ebp
      0x8d, 0x6c, 0x24, 0x0c,                         // lea ebp, [esp+0Ch]
      0x50, 0xc3) }],                                 // push eax ; ret
    _setjmp3: ['p', (x, buf) => {
      const c = x.cpu, sp = c.reg[4] >>> 0;
      [c.reg[5], c.reg[3], c.reg[7], c.reg[6], sp + 4, x.r32(sp), x.r32(c.base[4] >>> 0)].forEach((v, i) => x.w32(buf + 4 * i, v >>> 0));
      return 0;
    }, cd],
    longjmp: ['pi', (x, buf, val) => {
      const c = x.cpu, r = (i) => x.r32(buf + 4 * i);
      c.reg[5] = r(0); c.reg[3] = r(1); c.reg[7] = r(2); c.reg[6] = r(3);
      x.w32(c.base[4] >>> 0, r(6));
      const sp = (r(4) - 4) >>> 0; x.w32(sp, r(5)); c.reg[4] = sp;
      return val || 1;
    }, cd],
    // _wfullpath: _fullpath in UTF-16 (the Java VM makes its class path's entries absolute so); n in characters.
    _wfullpath: ['ppu', (x, buf, rel, n) => {
      let r = ''; for (let i = 0; ; i++) { const c = x.r16(rel + 2 * i); if (!c) break; r += String.fromCharCode(c); }
      const full = /^[a-z]:/i.test(r) ? r : 'C:\\' + r.replace(/^[\\/]+/, '').replace(/\//g, '\\');
      if (buf && full.length >= n) return 0;
      const p = buf || x.win.heapAlloc(2 * full.length + 2), b = new Uint8Array(2 * full.length + 2);
      for (let i = 0; i < full.length; i++) { b[2 * i] = full.charCodeAt(i) & 255; b[2 * i + 1] = full.charCodeAt(i) >> 8; }
      x.write(p, b); return p;
    }, cd],
    sprintf: ['pp', (x, buf, fmt) => {
      const out = formatC(x, x.str(fmt), x.abi.argAt(2));
      x.write(buf, new TextEncoder().encode(out + '\0'));
      return out.length;
    }, cd],
  };
  Object.assign(shared, { ucrt, msvcrt });
}
