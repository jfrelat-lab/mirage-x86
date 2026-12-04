# x86-64 macOS command-line programs (2026-12-04)

The goal: run x86-64 macOS command-line executables (Mach-O) in MIRAGE, on cpu64, the way Win32 programs
run — the program's own code on the CPU, every library function it imports answered in JavaScript. No
Apple binary is loaded, copied or committed: not dyld, not libSystem, not the dyld shared cache.

## The plan

**Where the process lives.** On MIRAGE-LINUX, as x86-64 Linux programs do (`src/cpu64/linux64.js`): an
lx address space below 4 GB, linux.js's file system, descriptors, pipes, processes, signals and clock. A
macOS program never makes a system call itself — libSystem does — so the kernel it sees is whatever the
HLE libSystem asks linux64 for, by Linux x86-64 number, with Darwin's numbers and structs translated at
that boundary (errno, open's flags, `AT_FDCWD`, `struct stat`, `struct dirent`, clock ids).

**Loading (`src/macos/macho.js`, `darwin.js`).**

- The header and load commands: `LC_SEGMENT_64` (segments and sections), `LC_MAIN` (the entry, an offset
  from `__TEXT`), `LC_LOAD_DYLIB` (the libraries named; all are libSystem's for C programs), `LC_SYMTAB`.
- `__PAGEZERO` (4 GB of nothing) is not mapped; the image is slid from 0x100000000 to 0x10000000.
  Every x86-64 macOS executable since 10.7 is a PIE (`MH_PIE`), so sliding is what dyld does anyway (ASLR);
  a non-PIE one is refused. `__LINKEDIT` is read from the file, not mapped.
- Fixups in both encodings ld writes: **chained fixups** (`LC_DYLD_CHAINED_FIXUPS`, macOS 12+ targets:
  pointer formats `DYLD_CHAINED_PTR_64` and `_64_OFFSET`, imports with and without addends) and the
  **opcode streams** of `LC_DYLD_INFO_ONLY` (older targets: rebase, bind and lazy bind, all applied at
  load — no lazy binding, so `dyld_stub_binder` is never reached). Rebases add the slide; binds get the
  address of a stub (a function) or of a datum in libSystem's data pages.
- Initializers: `__mod_init_func` (pointers) and `__init_offsets` (32-bit offsets, macOS 12+), called
  with dyld's arguments before main.
- Thread-local variables: `__thread_vars` descriptors get a key; their thunk, bound to
  `__tlv_bootstrap`, is a stub that keeps every register but RAX, and answers the variable's address in
  the thread's block (a copy of `__thread_data` + `__thread_bss`).
- No commpage: nothing a C program runs reads it directly; libSystem's users of it are libSystem's.
- The stack: argc, argv, envp, then the "apple" strings (`executable_path=`), as the kernel leaves it.

**Binding to JavaScript.** Each imported function gets a 16-byte stub in libSystem's pages:
`mov r10, rcx; mov eax, MAGIC + id; syscall; ret`. SYSCALL goes to linux64's handler, whose table
(`k.X`, exposed for this) has an entry per id. So a libSystem function that waits (a read on a pipe)
answers BLOCK and is retried exactly as a Linux call is. RCX — the fourth argument, overwritten by
SYSCALL — travels in R10. Arguments are read by the SysV x86-64 rules (six integer registers, eight
XMM, the stack; `va_list` structures for the `v*` functions). A function that must call into the program
(qsort, atexit's handlers, the initializers and main itself) is a JavaScript generator: it yields
`{ fn, args }`, the dispatcher sets the call up with a return address into a CONT stub, and the CONT
trap resumes the generator with RAX.

**libSystem's state** (the heap's free lists, stdio's buffers, atexit's handlers, opendir's entries)
is a plain object per address space (`lx.vm`), so a fork's child can be given a copy and go on with its
own (not wired yet). Its static data (FILE structs `__sF`, `__stdoutp`, `_DefaultRuneLocale`,
`__stack_chk_guard`, `environ`, errno per thread) is in guest memory at `LIB`.

**What needs which function** (stage 1): C's startup and end (`exit`, `atexit`, `__cxa_atexit`, the
stack protector, `___chkstk_darwin` for frames over a page, `__assert_rtn`); stdio (the printf family
with exact floats, `puts`/`fputs`/`fwrite`/`fread`/`fgets`/`getline`, `fopen`..`fclose`, buffering by
`isatty`, `__swbuf`/`__srget` for the header's inline macros); the heap; string.h and the `_chk`
variants that `_FORTIFY_SOURCE` (on by default at -O1) calls; ctype (`_DefaultRuneLocale`, `__maskrune`,
`__toupper`); conversions; the file system (`stat$INODE64` and friends); time; qsort/bsearch;
setjmp/longjmp; a first part of libm.

**Testing.** `tools/test-macos.mjs`: our C sources in `tools/macos/src`, built by this Mac's
`clang -arch x86_64` (`--build`), their binaries committed (a Mach-O executable holds only the
program's own code); stdout and status captured from the same binaries run on this Mac under Rosetta 2
(`--capture`). Every program runs on both cpu64 engines and in lockstep. `tools/macos/run.mjs` runs a
program by hand.

**Out of scope:** Cocoa, AppKit, Foundation and anything Objective-C; Mach messages and ports beyond
`mach_absolute_time`; code signing; dylibs of the program's own (`@rpath`); arm64 and fat binaries' arm64
slice; the shared cache.

**Stages.** 1: C programs (below). 2: processes (fork, exec, wait, pipes), signals with Darwin's
numbers and frames, pthreads. 3: C++ (libc++ and libc++abi in JavaScript, or at least the parts
iostream and exceptions need — the unwinder reads `__unwind_info`). 4: Go's darwin/amd64 binaries
(they call libSystem through `syscall` trampolines). 5: a "Mac" machine on the site: the terminal page
of MIRAGE-LINUX with a Mach-O as its program.

## Stage 1: C programs

Seven programs, eight binaries (`misc` twice: for macOS 15 with chained fixups and `__init_offsets`,
and for 10.13 with `LC_DYLD_INFO` opcodes and `__mod_init_func`): hello; args (argv, envp, `environ`,
getenv/setenv/unsetenv/putenv, exit's status); printf (every integer size and flag, `%f %e %g %a`
with ties, subnormals, `DBL_MAX`, inf and nan, `%n`, `*` widths, arguments on the stack, `va_list`
through `vsnprintf` and `vprintf`, asprintf); malloc (a stress with checksums, realloc, calloc,
posix_memalign); strings (string.h, strtok/strsep, ctype over 0..127, strtol/strtoul/strtoll/strtod
with end pointers and errno, strerror 0..107); files (open/read/lseek/stat/fstat, errno, rename,
stdio files, append, readdir, chdir/getcwd, unlink/rmdir, dup2 with stdout's full buffer); misc
(a constructor, rebased pointers in data, qsort/bsearch, atexit's order, time and gmtime/strftime/
mktime/timegm under TZ=UTC, setjmp/longjmp, a 100 KB frame, rand). All print the same bytes and exit with
the same status as on this Mac, on both engines and in lockstep.

What the oracle settled: floats are formatted from the exact binary value with ties to even (JavaScript's
`toFixed` rounds ties away and stops at 100 digits); a NaN prints without its sign; strtol with no digits
sets EINVAL, strtod sets ERANGE for a subnormal result (gdtoa); strerror knows 107 ("Capabilities
insufficient").

**What clang's default needs.** Apple's clang targets a Penryn for macOS x86_64 (SSSE3 and SSE4.1 on),
and `misc` used PALIGNR (66 0F 3A 0F) at once. cpu64 has them now (x86-64.md, stage 13), and the test
programs are built for clang's default target. What that build uses: `misc` PALIGNR and PEXTRD; the
others none of it. `vec`, loops clang vectorizes, uses BLENDVPS, PCMPEQQ, PMAXSD/UD, PMINSD/UD,
PMOVSXBQ/DQ/WD, PMOVZXBD/WD, PMULLD, PSHUFB and ROUNDPS/PD; it is built for `-march=x86-64` too
(`vec-sse2`), whose `rint` and float libm calls libSystem now answers. Nothing needed SSE4.2 or POPCNT.

## Stage 2: processes, signals, pthreads

`src/macos/ls-signal.js` and `ls-thread.js`, on linux64's processes and threads; two more programs.

**Processes.** fork and vfork are linux.js's fork; the child gets its own copy of libSystem's state
(heap bookkeeping, FILE buffers, atexit list: `x.forkState`, a structuredClone keyed by address space),
so a buffer not flushed before fork prints twice, as on the Mac. libSystem's static data is allocated per
address space too. execve/execv/execvp (PATH searched in libSystem) go through linux.js's execve, which
now asks `lx.otherFormat` before refusing a file that is not ELF; the loader flushes cpu64's page
translations once the new program's pages are mapped (else the old program's stay in the TLB). waitpid
and wait give Darwin's statuses: the signal numbers in them are translated.

**Signals.** Darwin numbers 31 signals and not as Linux does (SIGUSR1 is 30, SIGBUS 10, SIGCHLD 20...):
a table both ways, the masks translated bit by bit, the sa_flags too. The kernel is never given the
program's handler: it gets a trampoline stub (`__mirage_sigtramp`, as Darwin's libc gives the kernel
`_sigtramp`) and a restorer that calls rt_sigreturn; the trampoline calls the handler with Darwin's
number and a Darwin siginfo_t. signal() is BSD's (SA_RESTART). What the oracle settled: Darwin's abort
flushes stdio before SIGABRT.

**pthreads.** A thread is linux64's clone (CLONE_VM | CLONE_THREAD ...) on a new 512 KiB stack whose top
holds a stub's address: the child returns from the trap into it, and the stub calls the start routine,
then exits the thread with its result. One thread runs at a time and switches only between calls or at
the end of a quantum, so a mutex is its owner's thread id in the program's pthread_mutex_t, and a thread
that must wait (a held mutex, a condition variable, a join, a pthread_once in progress) answers BLOCK and
is tried again on its next turn. Condition variables keep their waiters in JavaScript; keys are per
thread; thread-local variables (`__thread`: TLV descriptors bound to `_tlv_bootstrap`) get a block per
thread copied from the image's template.

`procs` (fork with a buffered stdout, waitpid's statuses, a pipe, execv of itself, signal/sigaction with
SA_SIGINFO, raise, kill, sigprocmask and sigpending, SIG_IGN, children ended by SIGTERM, abort and
SIGBUS) and `threads` (a contended mutex, a producer and two consumers on a condition variable,
pthread_once raced, `__thread` per thread, keys, a detached thread) print what this Mac prints, on both
engines. Lockstep follows the first process only (it stops at the first fork).

Not yet: alarm and setitimer (linux64 has neither for x86-64 programs), sigaltstack, posix_spawn,
pthread_cond_timedwait waits by retrying (no wake-up at the deadline when every thread waits), process-
shared mutexes, pthread_kill, thread cancellation, Darwin's `ucontext` (the handler's third argument is
Linux's).

## Next

1. ✅ SSSE3 and SSE4.1 in cpu64, with oracle cases (x86-64.md, stage 13).
2. C++: a program using vector, map, string and an exception imports from libc++ `operator new/delete`,
   `basic_string::append`, the std exception classes (constructors, destructors, vtables, typeinfo) and
   from libc++abi `__cxa_allocate_exception`, `__cxa_throw`, `__cxa_begin_catch`/`end_catch`,
   `__gxx_personality_v0`, `_Unwind_Resume`. libc++'s templates are in the program; what is imported is
   a few hundred functions, but exceptions need an unwinder that reads `__unwind_info` and `__eh_frame`
   and calls the personality routine in the program: the long part. iostream adds locale machinery.
3. Go's darwin/amd64: Go is not on this Mac, and the brief allows no download -- a Go toolchain (or
   prebuilt Go binaries) is needed. Go calls libSystem through `syscall` trampolines (libc_*_trampoline,
   bound by name), so the HLE route is the same; it needs pthread_create with attributes, sigaltstack,
   kevent/kqueue for its netpoller, and `mach_*` calls for its timers.
4. The "Mac" machine on the site, as described above.
