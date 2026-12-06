# MIRAGE-WIN64 — 64-bit Windows programs on cpu64 (2026-12-04)

64-bit Windows programs (PE32+, x86-64) on the x86-64 CPU (`src/cpu64`), with every Windows API
answered by MIRAGE-WIN32's JavaScript (`src/win32`). The rule stays the same as for 32-bit: no
Microsoft DLL, no Wine code; Wine is only an oracle. A DLL a program brings with it (SDL2.dll,
a game's own DLLs) is real code and runs as the program's own code does.

Stage 1 is done: a PE32+ is loaded, moved below 4 GB by its base relocations, its imports bound
to stubs that trap into the Win32 HLE through the x64 calling convention, and two console programs
of our own run on both cpu64 engines (`tools/test-win64.mjs`).

## Design decisions

**One address space below 2 GB.** The process lives in a MIRAGE-LINUX address space (src/linux.js's
page map), as linux64.js's x86-64 Linux programs do. Every pointer the program hands an API then
fits in 32 bits, and the Win32 HLE's memory accessors (`x.r32`, `x.str`, `x.write`, which truncate
with `>>> 0`) follow it unchanged. 2 GB rather than 4 so that a pointer read back as a signed
32-bit value (`r | 0`, sign-extended into RAX) is still the same pointer.

| What | Where | Why there |
|---|---|---|
| the program | its ImageBase when below 2 GB, else 400000h | an x64 linker's default base is 140000000h; /DYNAMICBASE images (the default since VS 2010 and binutils 2.36) carry relocations |
| the stack | below 130000h, 1 MiB | as Win32's |
| TEB / PEB | 7FFDC000h (2 pages: TEB64 is 1838h bytes) / 7FFDF000h | XP's places |
| DLLs made here | Win32's `BASES` (kernel32 at 7C800000h…) | the same tables |
| the heap | 20000000h–3F000000h, reserved, committed on touch | below lx's own allocations at 40000000h |

An image with no relocations at a base above 4 GB (`/FIXED`, `IMAGE_FILE_RELOCS_STRIPPED`) is refused
for now; see stage 6.

**The trap is SYSCALL.** A stub of a DLL made here is 16 bytes:

```
49 89 CA         mov r10, rcx          ; SYSCALL overwrites RCX, the first argument
B8 id32          mov eax, HLE_BASE+id
0F 05            syscall
C3               ret
CC x5
```

No Windows program issues SYSCALL itself (ntdll does, and there is no ntdll here), cpu64 already
hands SYSCALL to `onSyscall`, and the registers it overwrites (RCX, R11) and the stub's own (RAX, R10)
are all volatile in the x64 convention. Nothing in `src/cpu64` changed. The recompiler ends a block
on SYSCALL and interprets it; a JavaScript call costs one block exit. macOS's libSystem
(`src/macos`, another agent's work) uses the same stub, but routes through linux64's system call
table; Windows needs none of linux64's calls, so `src/win64` sets `onSyscall` itself.

**The Win32 functions are reused as they are.** Each table entry `name: [sig, fn]` keeps its
signature: `i` (int32), `u` (uint32), `p` (pointer or handle), `f` (float), `d` (double). The x64
dispatcher (`src/win64/index.js`) reads argument *n* from slot *n* — R10 (RCX), RDX, R8, R9, then
`[RSP+28h+8(n-4)]` at the trap (the stub's return address at `[RSP]`, then the 32-byte shadow
space) — and floats and doubles from XMM0–3 by position. A 64-bit integer passed by value (a
LARGE_INTEGER, a SIZE_T that can exceed 4 GB) is two stack words on i386 and one slot on x64:
those functions get an x64 signature with `L` and an adapter in `src/win64/abi.js`
(SetFilePointerEx so far). The result goes in RAX: a negative number sign-extended (a 64-bit
INVALID_HANDLE_VALUE is all ones), anything else zero-extended; `{ eax, edx }` fills RAX whole;
`{ st0 }` (a double on the x87 stack in Win32) goes in XMM0. A call that waits (`lx.BLOCK`)
rewinds RIP onto the SYSCALL, RAX and R10 untouched, so it is made again.

**Handles stay 32-bit values.** Windows itself keeps kernel handles and HWNDs within 32
significant bits (so WOW64 can share them), sign-extended to 64. Win32's handle numbers (files
from 4000h, kernel objects from 200000h) are kept.

## PE32+ loading (`src/win64/pe64.js`)

**Headers.** The file header's Machine is 8664h and the optional header's magic 20Bh. The optional
header is F0h bytes, not E0h: ImageBase and the four stack/heap sizes are 64-bit and BaseOfData is
gone, so the data directories start at +70h (PE32: +60h). A program walking an export directory by
hand reads the first directory at `e_lfanew + 88h` (pebfile.c does).

**Mapping** is Win32's: headers, then each section at its RVA from PointerToRawData rounded down
to 512, SizeOfImage reserved and committed on first touch.

**Base relocations.** x64 images use `IMAGE_REL_BASED_DIR64` (type 10): the 64-bit delta added to
an 8-byte slot. HIGHLOW (3) can occur in hand-made images and is applied to the low half. An image
with no relocation directory may still move when its linker says so (relocations not stripped and
DYNAMIC_BASE): code that is all RIP-relative needs no fixup (pebfile.exe is such an image).

**Imports.** The lookup and address tables have 8-byte entries; bit 63 flags an ordinal. Each IAT
slot gets the address of its stub (a 64-bit write). A function a DLL made here does not have gets a
stub that stops the program naming it when it is called, as Win32's loader does. A DLL not made
here and not on the program's disk is an error today (stage 3 loads the program's own DLLs: Win32's
`loadFile`, with DIR64 relocations and 64-bit IATs).

**Exports**: the same directory format as PE32 (RVAs are 32-bit in both). The DLLs made here are
real PE32+ images (`src/win64/dll64.js`), so GetProcAddress, a hand walk of the export directory
(pebfile.c, and the 64-bit intros that resolve their imports by hash) and the PEB's module lists
all find the same stubs.

**TLS** (stage 2). `IMAGE_TLS_DIRECTORY64` has 8-byte fields — StartAddressOfRawData,
EndAddressOfRawData, AddressOfIndex, AddressOfCallBacks are VAs (relocated) — then SizeOfZeroFill
and Characteristics (4 bytes each). The array of a thread's TLS blocks hangs at `gs:[58h]`
(TEB.ThreadLocalStoragePointer), 8-byte entries; MSVC's code reads `gs:[58h]`, then
`[array + index*8]`. Callbacks are `void NTAPI cb(PVOID DllHandle, DWORD Reason, PVOID Reserved)`
in RCX, EDX, R8, called before the entry point (and for each thread's attach) through the
"call into the program" mechanism below. mingw-w64's CRT always has a TLS directory (its
`__dyn_tls_init` callback), so its programs need this before `main`.

**The exception directory and unwinding** (stage 4). x64 has no FS:[0] chain: exceptions are
table-based. Directory 3 (`.pdata`) is an array of RUNTIME_FUNCTION (BeginAddress, EndAddress,
UnwindInfoAddress: RVAs, 12 bytes each), sorted. UNWIND_INFO (in `.xdata`): version 1 or 2 and
flags (EHANDLER 1, UHANDLER 2, CHAININFO 4), SizeOfProlog, CountOfCodes, FrameRegister and
FrameOffset, then the unwind codes, two bytes each — UWOP_PUSH_NONVOL, ALLOC_LARGE (1 or 2 extra
slots), ALLOC_SMALL, SET_FPREG, SAVE_NONVOL, SAVE_NONVOL_FAR, SAVE_XMM128, SAVE_XMM128_FAR,
PUSH_MACHFRAME (and v2's EPILOG) — then, aligned, either a chained RUNTIME_FUNCTION or the language
handler's RVA and its data. In JavaScript:

- `RtlLookupFunctionEntry(pc, &base, history)`: a binary search of the module's `.pdata`;
- `RtlVirtualUnwind(type, base, pc, fn, ctx, &handlerData, &establisher, ctxPointers)`: applies the
  codes to a CONTEXT in guest memory, prolog-aware (a PC inside the prolog undoes only the codes
  whose offset it has passed), epilog-aware (a PC on an epilog's `add rsp`/`pop`/`ret` simulates the
  rest of it, as Windows' does by decoding forward);
- the dispatcher, Windows' `KiUserExceptionDispatcher`/`RtlDispatchException`: a cpu64 fault
  (PageFault, CpuFault: #DE, #UD, #GP, INT3) or RaiseException builds an EXCEPTION_RECORD (98h bytes
  on x64) and a CONTEXT (4D0h bytes, 16-aligned) on the guest stack, calls the vectored handlers
  first (AddVectoredExceptionHandler: Go's runtime installs its handlers so), then walks the frames
  with RtlVirtualUnwind, calling each frame's language handler
  `EXCEPTION_DISPOSITION handler(rec, establisherFrame, ctx, dispatcherContext)` as a call into the
  program; `RtlUnwindEx` for the second pass (EXCEPTION_UNWINDING), then `RtlRestoreContext`;
- `RtlCaptureContext`, `RtlRestoreContext` and the `__C_specific_handler` of msvcrt/ntdll (MSVC's
  `__try/__except`: a scope table of begin, end, filter, target RVAs; filters are calls into the
  program) are made in JavaScript. mingw-w64's C++ (`_GCC_specific_handler` in libgcc, linked into
  the program) and MSVC's (`__CxxFrameHandler3/4` in vcruntime140.dll, a Microsoft DLL: made in
  JavaScript then, from the documented `FuncInfo` tables — the largest single piece of this plan)
  sit on top of those four.

Oracle for the unwinder: the same program under Wine64 (a download, below) and the tables themselves,
checked against `llvm-objdump --unwind-info`-style dumps of the test objects that clang makes here.

## The x64 convention, both ways

**Into JavaScript** (done, above). What the stub guarantees: RBX, RBP, RDI, RSI, RSP, R12–R15 and
XMM6–15 (non-volatile) are never touched by a JavaScript function; RAX, RCX, R10, R11 and XMM0 are
the only registers a call changes. Variadic functions (wsprintfA, msvcrt's printf family) read their
arguments as 8-byte slots — the x64 rule is that a double in a variadic call is passed in the
integer register *and* the XMM one, so a slot reader that takes RCX/RDX/R8/R9 then the stack as
raw 64-bit values sees every argument. Win32's `formatC` reads 4-byte stack words from ESP; it
gets a slot reader instead (one argument per 8 bytes, `%f` a whole slot, `%lld`/`%I64d` one slot
not two).

**Into the program** (stage 2). Window procedures, EnumWindows' and EnumChildWindows' callbacks,
thread start routines, DllMain, TLS callbacks, qsort's comparison, timer procedures, waveOut's
callback, a language exception handler. Win32 does it in `api.js`'s `callProc`/`send`/
`mirageReturn` by pushing stdcall arguments and setting EIP on the 32-bit CPU. The x64 frame is:

```
RSP & ~15, minus 8 * max(0, n - 4) for the stack arguments (rounded so that RSP is 16-aligned
at the call), the arguments 5.. at [RSP+20h+8(i-4)], 20h of shadow space, then the return address
(a stub whose trap is "the call returned": RSP ≡ 8 mod 16 at the callee's entry)
RCX, RDX, R8, R9 = the first four (and XMM0-3 for floats); RIP = the function
```

The return stub's trap reads RAX and resumes the JavaScript that made the call (the same
continuation shape `send` uses: `result(rax)`), restoring RSP. So `api.js`'s 36 direct uses of
`x.cpu` (`c.reg[4]`, `c.eip`, the stack walks of `send` and of formatC), ucrt.js's 8, d3d9.js's 6,
modern.js's 2 and sdl2.js's 1 go through a small ABI object on `x` instead: `x.abi.call(fn, args,
ret)`, `x.abi.sp()`, `x.abi.returnTo(sp, value)`, `x.abi.vaSlots(first)`. Win32 gets the stdcall
one, Win64 the x64 one; the behaviour of every 32-bit path stays byte for byte (the golden runs
lock that).

**Structures.** Win32's functions write and read structures with `x.w32/x.r32` at fixed offsets.
Where a structure holds a pointer, a handle, or a *_PTR, its x64 layout moves (8-byte fields,
8-byte alignment). The ones the first targets touch:

| Structure | Win32 | Win64 | What moves |
|---|---|---|---|
| MSG | 28 | 48 | hwnd 8, message at 8 (+pad), wParam 16, lParam 24, time 32, pt 36 |
| WNDCLASS(EX)A/W | 40 / 48 | 72 / 80 | lpfnWndProc, hInstance, hIcon, hCursor, hbrBackground, menu and class names: 8 each |
| CREATESTRUCT | 48 | 80 | lpCreateParams, hInstance, hMenu, hwndParent first, then the ints, then two pointers |
| PAINTSTRUCT | 64 | 72 | hdc 8, then fErase at 8 |
| MEMORY_BASIC_INFORMATION | 28 | 48 | BaseAddress, AllocationBase, RegionSize: 8 |
| SYSTEM_INFO | 36 | 48 | lpMin/MaxApplicationAddress, dwActiveProcessorMask: 8 |
| CRITICAL_SECTION | 24 | 40 | DebugInfo, OwningThread, LockSemaphore, SpinCount: 8 |
| OVERLAPPED | 20 | 32 | Internal, InternalHigh: ULONG_PTR |
| STARTUPINFOA/W | 68 | 104 | the strings and handles |
| SECURITY_ATTRIBUTES / PROCESS_INFORMATION | 12 / 16 | 24 / 24 | |
| WAVEHDR | 32 | 48 | lpData, dwUser, lpNext, reserved |
| DSBUFFERDESC | 36 | 40 | lpwfxFormat |
| D3DPRESENT_PARAMETERS | 56 | 64 | hDeviceWindow |
| a COM object | vtable of 4-byte entries | 8-byte entries; `this` in RCX | every Direct3D/DirectSound/DirectInput method |

Unchanged: BITMAPINFO, RECT, POINT, PIXELFORMATDESCRIPTOR, WIN32_FIND_DATA, LOGFONT, TEXTMETRIC,
WAVEFORMATEX, FILETIME, SYSTEMTIME — no pointers in them. The rule for the port: a field accessor
`x.wp(p, v)`/`x.rp(p)` (pointer-sized) and an offset table per structure where a pointer moves the
rest, chosen by `x.win.x64`; done function by function in the order the test programs call them
(the import list of each target, and the "not made yet" stub that names a function when called).

**WPARAM, LPARAM, LRESULT, LONG_PTR** are 64-bit. A window procedure's lParam is a pointer for
WM_CREATE (CREATESTRUCT*), WM_NCCALCSIZE, WM_GETMINMAXINFO... the message queue keeps both halves.
`GetWindowLongPtrA/W`, `SetWindowLongPtrA/W`, `GetClassLongPtrA/W`, `SetClassLongPtrA/W` exist as
exports only in 64-bit user32 (in 32-bit headers they are macros for the Long ones): GWLP_WNDPROC
(-4), GWLP_HINSTANCE (-6), GWLP_USERDATA (-21), DWLP_USER (16 on x64, 8 on x86) store 64-bit
values. A window procedure the program sets is called with the x64 frame above.

## What of MIRAGE-WIN32 is reused, and what changes

| Part | As is | Changes |
|---|---|---|
| files, the program's disk, CreateFile/ReadFile/FindFirstFile | yes (pebfile.exe) | SetFilePointerEx, GetFileSizeEx: `L` |
| handles, events, mutexes, waits | yes | the waits' BLOCK, retried (done) |
| GDI: DCs, bitmaps, text, regions | yes: scalar arguments, unchanged structures | GetObject of a DIBSECTION (bmBits pointer) |
| the window manager (wm.js, the desktop, the classic look) | yes | the structures above; WndProc calls |
| waveOut, DirectSound, MIDI | the mixing and the card | WAVEHDR, DSBUFFERDESC, COM vtables |
| OpenGL (opengl32, PRISM's gl.js) | yes: scalar and float arguments (`f` from XMM by position, done) | wglGetProcAddress's entry points: x64 stubs |
| Direct3D 9 (PRISM's d3d9.js) | the device model | the COM layer: 8-byte vtables, `this` in RCX |
| SDL2.dll | a program's own, 64-bit, runs as code | or `machine.hle: sdl2` made in JavaScript: its x64 stubs |
| msvcrt / ucrt | the functions | va_list (a pointer to 8-byte slots), printf's slot reader |
| threads | lx.spawnThread | a CPU64 state per thread, GS = its TEB (as linux64 saves FS) |
| the 32-bit loader (`src/win32/index.js`) | no: its i386 stubs, TEB and PEB are 32-bit | `src/win64/index.js` mirrors it; the heap allocator to be shared (moved out of loadPE) |

## Test programs of our own: clang and a COFF linker in the repo

No 64-bit Windows toolchain was on the machine (no mingw-w64 x86-64, no lld-link, no MSVC; the
`mirage-w32-samples` image has only mingw-w64's i686 gcc). But Apple's clang has the X86 target and
writes x86-64 COFF objects (`-target x86_64-pc-windows-msvc -c`). What was missing is a linker, and
a small one is ours: `tools/win64/link.mjs` (about 300 lines) takes clang's objects and writes a
PE32+ with no C runtime and no import library — grouped sections, COMDAT, an IAT for every
`__imp_` name (and a `jmp [rip+IAT]` thunk for a plain call to an import), ADDR64 / ADDR32NB /
REL32..REL32_5 relocations, DIR64 base relocations, `.pdata` as the exception directory.
`tools/win64/build.sh` builds `tools/win64/src/*.c`; the `.exe` files (3.5 KB each) are committed so
the gate needs no clang.

The same C sources built for i386 (clang `-target i686-pc-windows-msvc` and a PE32 mode for
link.mjs, or the local `mirage-w32-samples` image's i686-w64-mingw32-gcc) run on the existing
Win32 path: the 32-bit build of a test program is the 64-bit build's first oracle, on the same HLE.
A C runtime for bigger programs (printf, malloc) is msvcrt.dll's, made here: the objects import it
like kernel32 (`--dll msvcrt.dll=printf,...`), with stage 2's variadic slot reader.

The second oracle is Windows itself, or Wine64 — both downloads (below). Windows 2000, the Win32
look oracle, has no 64-bit edition; for 64-bit the look of a window is the same code path as
32-bit's (the window manager does not change), so the golden screenshots of the 32-bit build are
the 64-bit build's too.

## The gate: `tools/test-win64.mjs`

- the committed images are what the test means (PE32+ at 140000000h; one with DIR64 fixups, one
  with none and DYNAMIC_BASE);
- `hello.exe`: GetStdHandle (a 64-bit -1 compared), WriteFile (the fifth argument above the shadow
  space), GetModuleHandleA(NULL) (a pointer in RAX: the moved image's MZ), GetCommandLineA (a string
  the HLE allocates), a table of pointers the rebase fixed, ExitProcess(7);
- `pebfile.exe`: `gs:[60h]` to the PEB, the loader's load-order list (64-bit LDR_DATA_TABLE_ENTRY:
  "pebfile.exe ntdll.dll kernel32.dll"), kernel32's export directory walked by hand to lstrlenA,
  called; CreateFileA (seven arguments), WriteFile, ReadFile, SetFilePointerEx (a LARGE_INTEGER by
  value: abi.js);
- both on cpu64's interpreter and recompiler; and link.mjs on a COFF object made by the test (a
  thunk for a plain call to an import, an ADDR64 fixup).

Checked by mutation: the stack arguments read at `[RSP+20h]` instead of 28h, DIR64 not applied,
SetFilePointerEx without its adapter — each fails the gate. A run takes 0.3 s.

`node tools/win64/run.mjs prog.exe [args]` runs any PE32+ headless (`MIRAGE_W64ENGINE=rec`,
`MIRAGE_W64TRACE=1` for every API call). To come, as Win32's run.mjs has them: screenshots at guest
seconds, keys, the program's disk from a folder.

## Stages

| # | What | Proves it | Size (rough) |
|---|---|---|---|
| 1 | PE32+ loader, DIR64, 64-bit IAT, PE32+ DLLs made here, TEB/PEB at GS with the loader lists, the x64 dispatcher, link.mjs | test-win64: hello, pebfile, both engines (**done**) | 900 lines |
| 2 | Calls into the program (the x64 frame and return stub, `x.abi` in api.js/ucrt.js/d3d9.js), TLS directory and callbacks, msvcrt's variadic functions, the shared heap | a C program of ours with printf, qsort, a TLS variable; mingw-built hello if the toolchain is approved | 600 lines + api.js edits |
| 3 | GUI: the structures of user32/gdi32 (MSG, WNDCLASS, CREATESTRUCT, PAINTSTRUCT), Get/SetWindowLongPtr, window procedures, threads (a CPU64 state per thread, GS per TEB), the program's own DLLs (64-bit loadFile) | gui.c at both widths; Chocolate Doom x64 against its 32-bit build (**done**, see below) | 800 lines |
| 4 | Exceptions: .pdata, RtlVirtualUnwind, RtlLookupFunctionEntry, the dispatcher, vectored handlers, `__C_specific_handler`, RtlUnwindEx | `__try/__except` around a fault in a program of ours; Go's runtime start-up (vectored handlers) (**done**: seh.c, see below; Go not tried) | 700 lines |
| 5 | OpenGL and SDL2 on x64 (wglGetProcAddress stubs, SDL2.dll's imports), then D3D9's COM in 8-byte vtables | Bunker Era 64k (OpenGL), OpenTyrian x64 against its x86 build (**OpenTyrian done** in stage 4) | 500 lines + COM layer |
| 6 | Images that cannot move below 4 GB (no relocations), VirtualAlloc at a requested high address (Go asks for 0xc000000000): a second, high page map in LxMemory and 64-bit pointers in the HLE's accessors | a /FIXED image of ours | open |
| 7 | MSVC's C++ exceptions (`__CxxFrameHandler4`, vcruntime140) and the UCRT's api-ms-win-crt-* sets for MSVC-built programs | an MSVC-built program (Bonzomatic W64, or a busybox-like tool) (MinGW's C++, libgcc over RtlUnwindEx: **done**, after stage 4) | 1,000+ lines |

## Test targets (researched, not downloaded)

Ranked first to run. None is downloaded; each is a request.

1. **busybox-w32, 64-bit** (`busybox64.exe`, https://frippery.org/files/busybox/busybox64.exe,
   707,072 bytes; 32-bit `busybox.exe` 626,190 bytes, same version; GPLv2). A console program of the
   same source at both widths: `echo`, `ls`, `sh -c`. MinGW-built: msvcrt.dll, kernel32, advapi32,
   user32, ws2_32. Stages 2 and 4 (mingw's TLS callback, its SEH personality).
2. **Bunker Era 64k** (https://github.com/Smcculloch/bunker-era-64k, release v0.1.0 `bunker.exe`,
   27,648 bytes, MIT). A 64k intro in C with Win32 + OpenGL, no C runtime, no packer; GLSL shaders,
   so PRISM's glsl.js path. Its 64-bitness is to be checked in its PE header once downloaded (the page
   targets Windows 10/11 x64 but does not say). Stages 3 and 5.
3. **OpenTyrian v2.1.20221123**, x64 and x86 builds of the same release (GPL-2.0, the freeware Tyrian
   2.1 data included): `opentyrian-v2.1.20221123-win-x64.zip` (1,073,329 bytes) and
   `...-win-x86.zip` (946,766 bytes) from https://github.com/opentyrian/opentyrian/releases/tag/v2.1.20221123.
   OpenTyrian's 32-bit Windows build already runs on MIRAGE-WIN32 with its own SDL2.dll: the x86
   build is the reference, frame for frame. Stage 5.
4. **Chocolate Doom 3.1.0**, win64 and win32 of the same release (GPL-2.0):
   `chocolate-doom-3.1.0-win64.zip` (7,734,369 bytes) and `-win32.zip` (8,084,141 bytes),
   https://github.com/chocolate-doom/chocolate-doom/releases; data: Freedoom (BSD,
   https://freedoom.github.io). SDL2, SDL2_mixer, SDL2_net, MIDI through winmm.
5. **Bonzomatic 2023-06-15**, W64 and W32 (https://github.com/Gargaj/Bonzomatic/releases:
   `Bonzomatic_W64_2023-06-15.zip` 5,334,780 bytes, `Bonzomatic_W32_2023-06-15.zip` 4,318,630 bytes;
   licence: the repository's, not checked yet). GLFW, modern
   OpenGL with GLSL, audio capture; MSVC-built (vcruntime140, ucrt). Stage 7.

64-bit demoscene intros are rare: Crinkler, kkrunchy and Squishy make 32-bit executables, and
pouet.net has no x64 platform; Bunker Era is the one small 64-bit intro found.

## Downloads requested (none made)

- **mingw-w64 for x86-64**, in the approved `debian:bookworm-slim` image: `apt-get install
  gcc-mingw-w64-x86-64-win32 binutils-mingw-w64-x86-64` (Debian bookworm, GPL/LGPL with the
  mingw-w64 runtime's permissive licences; about 30 MB of packages, 150 MB installed). Why: programs
  with a real C runtime (msvcrt-based CRT start-up, TLS callback, SEH personality) built from our own
  sources, as the 32-bit samples are built by the i686 one; and the 32-bit and 64-bit builds of the
  same sources by the same compiler.
- **Wine64** as an oracle (`apt-get install wine64` in an amd64 Debian image, under Rosetta on this
  Mac; LGPL; about 200 MB installed): the reference output and API traces of the 64-bit test
  programs, as `mirage-oracle-wine-x` is for 32-bit.
- The test targets above, one at a time, when their stage comes.

## Stage 2: calls into the program, TLS, msvcrt, one heap (2026-12-04)

**One ABI object.** The Win32 HLE's functions no longer touch the 32-bit CPU to call into the program or
to find their variadic arguments: they go through `x.abi` (`src/win32/index.js`'s `abi32`,
`src/win64/abi.js`'s `abi64`) — `slot` (4 or 8), `sp`/`setSp`, `rd`/`wr` of a slot, `argAt(i)`,
`enter(fn, args, ret)`, `leave(sp0, pop)`, `again()` (a call made again later, its registers as they
were: x64's needs R10 RDX R8 R9 back, which a window procedure run in between overwrote) and
`tlsSlot(i)` (TEB+E10h, 4 bytes; TEB64+1480h, 8). api.js's `callProc`/`send`/`mirageReturn` and the
sent-message retry, TlsGetValue/TlsSetValue, wsprintfA/W, formatC, ucrt.js's `cprintf` and `va`, its
scanf and `_initterm` walk, sdl2.js's SDL_SetError use it. On i386 every one of them does what it did
(test.js and the 44 golden runs are the lock).

**x64 calls into the program** (`abi64.enter`): below the current stack by 80h (the red zone left
alone), 16-aligned, the arguments from the fifth up above 32 bytes of shadow space, the return
address under them, the first four in RCX RDX R8 R9 (sign-extended when negative). The return lands
on user32's return stub, which on x64 is `push rax; mov eax, id; syscall` — `mirageReturn` reads the
pushed RAX as on i386 it reads the pushed EAX, and `leave` returns to the API's caller (x64 pops no
arguments). So qsort's comparisons, `_initterm`'s initializers, EnumChildWindows' callback and every
SendMessage to a window procedure take the same path on both widths.

**Variadic arguments.** At each trap the dispatcher copies R10 (RCX), RDX, R8, R9 into the 32 bytes
of shadow space the caller reserved above the return address (the callee's to use, by the
convention), so a variadic function's arguments lie in memory one 8-byte slot each, as i386's lie
4 bytes each; `cprintf` advances a 4-byte argument by `slot`, an 8-byte one (double, `%lld`) by 8 on
both. A double in a variadic call is passed in the integer register as well, so its bits are there.

**TLS.** The loader reads IMAGE_TLS_DIRECTORY64, copies the template into a block, puts the block's
address in an array at TEB64+58h, writes index 0 where AddressOfIndex says, and runs the callbacks
before the entry point from a stub of x64 code it makes (`sub rsp,28h; mov rcx, module; mov edx, 1;
xor r8d,r8d; call cb; ...; jmp entry`).

**One heap.** The heap moved out of Win32's loader into `src/win32/heap.js`; Win64 uses it with
16-byte blocks and headers (`unit: 16`: x64's HeapAlloc alignment), Win32 with 8 as before.

**link.mjs, both widths.** The linker now makes PE32 from clang's i386 objects too (decorated
names `_f`/`__imp__f@n`, DIR32 with HIGHLOW fixups, REL32, `__tls_array` as the absolute 2Ch), and
static TLS for both: `.tls$` into `.tls`, `_tls_index`, the TLS directory, the callbacks' array from
`.CRT$XLA` to `.CRT$XLZ` (input sections at their own alignment, so the array has no gaps), SECREL.
`build.sh` builds each source twice, `tools/win64/<n>.exe` and `tools/win64/x86/<n>.exe` (a source
marked "x64 only" once). The gate runs the i386 build on MIRAGE-WIN32 and requires the same output:
the 32-bit path, which runs hundreds of programs, is the 64-bit one's reference.

**crt.c** (the new test program): printf with 8 arguments, doubles, `%lld`/`%llu`/`%I64x`, padding;
sprintf; qsort of 12 `long long`s with the comparison checking that RSP+8 is 16-aligned at its entry
(`_AddressOfReturnAddress`); malloc's alignment (two pointers); a `__declspec(thread)` variable and a
TLS callback that sees it at 40 and leaves it at 42. The same output on x64 (both engines) and on
i386. Mutations that each fail the gate: no register spill, RCX/RDX swapped in `enter`, the TLS
callbacks not run, an 8-aligned heap on x64, `cprintf` stepping 4 on x64, a callee frame 8 bytes off.

**Downloads.** None made. The coordinating agent relayed an approval for busybox64/busybox.exe,
OpenTyrian's x64/x86 zips and the MinGW packages; by the rules this agent works under, approval for a
download has to come from the user directly (or the permission system), not through another agent,
so the request stands in the report. Stage 2 did not need MinGW: clang and link.mjs build the test
programs at both widths.

## Real programs at both widths: busybox-w32, MinGW, the program's own DLLs (2026-12-04)

**Files.** The main session downloaded `busybox64.exe`, `busybox.exe` and OpenTyrian's two zips into
`tools/win64/targets/` (ignored: `.gitignore`), and built the `mirage-mingw` Docker image
(x86_64/i686-w64-mingw32-gcc 12). Chocolate Doom 3.1.0 lies in `games/chocolate-doom/win64` and
`win32`. None of it is committed.

**busybox-w32** (`tools/test-win64-busybox.mjs`; skipped when the targets are absent). 41
commands, from text tools to `sh -c` scripts. Each one runs on the 64-bit build (on the interpreter
and on rec) and must give what the 32-bit build gives on MIRAGE-WIN32. Some of them also have an
absolute expectation, so that a fault common to both widths still fails.

What it needed:
- x64's data imports (`_environ`, `__argv`, `_fmode`, `_commode`, `_timezone`).
- Pointer-width argv, environ, `localeconv` and end pointers.
- `strtoll` and `_strtoi64` in BigInt; `_filbuf` and `_flsbuf`; `__iob_func`; stdin for `_read`,
  `fgetc` and `fread`.
- Crypt*/`SystemFunction036`, with a fixed seed; `FindFirstFileA` listing implied directories.

Two bugs it found that were not width bugs:
- In rec, an `addr32` operand with a segment lost the segment base, through operator precedence.
- `x.str` decoded windows-1252, not bytes, which broke busybox's 82h shell marker.

Against Linux busybox, 32 of 33 shared cases agree; `tr -d -s` differs at both widths.

**MinGW programs** (`tools/win64/build-mingw.sh`, `-Wl,--no-insert-timestamp` for reproducible
builds; the .exe and .dll files committed, both widths).

`mingw.c` exercises:
- MinGW's start-up and `__getmainargs` with quoting;
- its own printf through `fputc`/`fwrite` on `&_iob[1]` (i386) or `__iob_func()` (x64);
- `strtoll`, `sscanf` and `qsort`;
- setjmp/longjmp on x64's `_JUMP_BUFFER`;
- getc's macro on a file, and a `__thread` variable.

`_iob` is now an array laid out in msvcrt's image (a sized data export), because MinGW's i386 code
takes `&_iob[1]` from the import itself.

**The program's own DLLs** (`dlls.c`, built three times: `dlls.exe`, `mylib.dll`, `plugin.dll`). `src/win64/index.js` loads a DLL the
program brings from its disk:
- mapped from 50000000h and moved (DIR64);
- its imports bound, its exports read;
- its TLS directory given its own index in TEB+58h's array.

Before the entry point, the start-up stub runs each DLL's TLS callbacks and `DllMain(base, 1,
non-null)` (static load), then the exe's TLS callbacks. LoadLibraryA of a DLL not yet loaded runs its
DllMain at once (reserved 0). The gate checks that `mylib` was attached statically before `main`,
that `plugin` sees `mylib` already there, and GetProcAddress, FreeLibrary and a missing export.
Mutations that each fail the gate:
- no DllMain;
- the DLL not moved;
- a static load reported as dynamic;
- DllMain run twice.

**Known gaps** (each is a difference from Windows a program could see):
- Text-mode CRLF translation is not done on write, neither for `fopen(.., "w")` nor for stdout.
  `mingw.c` uses binary mode.
- `atexit` handlers are not run at exit (as on MIRAGE-WIN32).
- A DLL loaded dynamically gets no TLS slot for its static TLS (as on Windows before Vista).
- `longjmp` restores registers but does not unwind; there are no SEH frames yet (stage 4).

**OpenTyrian: blocked on data.** The release zips carry no game data: OpenTyrian needs Tyrian 2.1's
files (`tyrian21.zip`, https://www.camanis.net/tyrian/tyrian21.zip, freeware since 2004), which are
not local and not approved. Even with the data, the x64 build is MSVC-made, and on x64:
- it calls `RtlCaptureContext`, `RtlLookupFunctionEntry` and `RtlVirtualUnwind` (stage 4);
- PRISM's SDL2 HLE is i386-only, so it would run the real SDL2.dll (x86-64), with stage 3's
  user32/gdi32 structures under it.

**Chocolate Doom x64: how far it gets.** It loads all 28 of its MinGW DLLs (SDL2, SDL2_mixer,
fluidsynth, glib, libstdc++, libgcc_s_seh, ...) and runs their DllMains. In about 58,000
instructions it reaches SDL2's start-up.

New stubs on the way:
- `rand_s`, `__p__fmode`, `_set_invalid_parameter_handler`;

- `GetProcessAffinityMask` writing pointer-width masks (the SRW locks and the rest come from main's `mingw.js`);
- ucrtbase's `__p__acmdln` and `_ismbblead`.

The run then faulted in sdl2.dll, reading 0016215c00162130h: two 4-byte pointers read as one. They
were SDL's argv from `CommandLineToArgvW`, which wrote 4-byte pointers; it now writes pointer-width
ones. Also added:
- `GetTickCount64`, returned in EDX:EAX (RAX on x64);
- `GetSystemTimePreciseAsFileTime`.

`mingw.c` checks all three at both widths.

**ucrtbase borrows msvcrt's functions.** ucrtbase (and every api-ms-win-crt-* set) now takes every
msvcrt.dll function it lacks: wcscpy, `_wstat64`, `_wfopen`, `_assert` and the like. A UCRT-built
program imports only UCRT names, so this only affects calls that used to hit a missing stub. Data
exports are not borrowed.

Chocolate Doom x64 now runs to SDL's first `CreateThread`, which is stage 3: on win64 there is no
`x.win.createThread` yet. About 125 imports across its DLLs are still not made; most are never
called (the full list comes from the missing-imports script).

After stage 3 comes stage 4 (.pdata unwinding, which libgcc_s_seh needs for C++ and for
`_Unwind_*`).

## Stage 3: threads, windows, COM at 8 bytes (2026-12-04)

**Threads** (`src/win64/threads.js`). `CreateThread` on win64 gives each thread:
- its own TEB, two pages below the first one's, with its stack bounds, its id and a TLS array at
  TEB+58h, copied from each module's TLS template (the exe's and each static DLL's);
- a 1 MB stack;
- a CPU64 register state of its own, kept in linux.js's thread queue (`lx.x64Save`/`lx.x64Restore`:
  the integer and SSE registers, RIP, flags, the x87 state, MXCSR, and GS's base, its TEB).

The thread starts at its start routine with its parameter in RCX. It returns to a stub that calls
`ExitThread(RAX)`, so `GetExitCodeThread` reads the routine's result. MIRAGE-WIN32 now does the
same for i386 threads (its exit code used to be lost).

`TlsGetValue`/`TlsSetValue` act on the running thread's TEB (GS), not on the first one's. When a
call blocks (a wait, `Sleep`), the dispatcher hands the CPU to the next thread. Threads are also
preempted every 100,000 instructions.

Semaphores were auto-reset events. They now count: a wait takes one, and `ReleaseSemaphore` adds
n, up to the maximum (error 298 past it), at both widths.

**user32's structures at 8 bytes** (`src/win32/api.js`, `modern.js`):
- `MSG`: hwnd 0, message 8, wParam 16, lParam 24, time 32, pt 36; 48 bytes. lParam and wParam
  are written sign-extended, so a negative lParam stays negative in the procedure.
- `WNDCLASS`/`WNDCLASSEX`: read in their x64 layouts and copied into i386 ones, so
  `RegisterClass*` stays one body.
- `DispatchMessage` calls the window procedure through the x64 frame (RCX, RDX, R8, R9).
- `Get/SetWindowLongPtrA/W` and `Get/SetClassLongPtr*` map onto the plain calls.

**COM at 8 bytes.** DirectSound's and Direct3D 9's vtables are built of pointer-width entries.
Every out-pointer they write goes through `x.abi.wr`: objects, `Lock`'s two pointers, and
`D3DLOCKED_RECT.pBits` (at offset 8). `D3DPRESENT_PARAMETERS` is read in its x64 layout
(hDeviceWindow at 32).

**CRT.** `_findfirst64`/`_findnext64` (`__finddata64_t`), and `__stdio_common_vfscanf` (the UCRT's
fscanf: it reads ahead, scans, and seeks back to where the scan stopped).

**The gate.** `gui.c` (MinGW, both widths) checks:
- two threads with a parameter, a `__thread` variable each, a semaphore, and exit codes;
- a window class, a posted message with a negative lParam, `GWLP_USERDATA`, and `SendMessage`'s
  result;
- DirectSound's buffer locked with a pointer initialised to all ones, so a half-written pointer shows.

`crt.c` (clang, both widths) adds a thread that must see the TLS template's value, not the main
thread's, and an empty `TlsAlloc` slot of its own.

Mutations that each fail the gate:
- the parameter not in RCX;
- the TLS block copied from the first thread's, or shared with it;
- `TlsGetValue` on the first thread's TEB;
- no switch on a blocking call;
- the result written into the next thread after `ExitThread`;
- `ReleaseSemaphore` releasing one;
- i386's exit code lost;
- MSG in i386's layout;
- DispatchMessage pushing an i386 frame;
- WNDCLASS read in i386's layout;
- lParam zero-extended (in MSG, or in DispatchMessage);
- dsound's vtable, or `Lock`'s pointer, 4 bytes wide;
- no `GetWindowLongPtrW`.

**Chocolate Doom x64 plays the demo** (`tools/win64/chocolate-doom64.mjs`, local-only files; skipped
without them). It runs `-timedemo demo1` to the end, through SDL2, its Direct3D 9 renderer and
DirectSound. It is held to what its 32-bit build is held to (`tools/win32/chocolate-doom.mjs`):
- DOS DOOM 1.9's frames, frame for frame;
- vanilla's 5026 gametics;
- sound heard.

The run takes 9.8 G instructions, about 3 minutes on rec. Its frames align at its 40th (the
reference's 6th, as the 32-bit build's do). 5019 of the 5026 frames are the same. Two of the
differences are the known ones, from DOS DOOM's assembly spans.
The other five (x64's frames 1967, 2405, 2786, 2940 and 4771) are this build's own:
- each is 1 to 3 pixels of one frame, in the 3D view (for example three pixels of one row lit
  where the 32-bit build draws black, or one wall pixel a shade off);
- the next frame is the same again, so no game state differs;
- cpu64's interpreter draws them as its recompiler does;
- the 32-bit build on MIRAGE-WIN32 draws them as DOS DOOM does.

So they come either from the x64 build's own code (gcc's x86-64 code for the column and span
drawers) or from a cpu64 instruction both engines share. This is not yet settled. The test lists
them, so any new difference fails it.

**Known gaps:**
- No `DLL_THREAD_ATTACH`: Windows calls each DLL's TLS callbacks and DllMain for a new thread;
  MIRAGE does not, at either width. MinGW's `__thread` uses emutls (TlsAlloc), so it does not care.
- `GetClassInfo*` on x64 still writes i386's WNDCLASS.
- `CREATESTRUCT` (WM_CREATE's lParam) and `PAINTSTRUCT` are not yet checked at x64's layout.

## Stage 4: x64 exceptions; OpenTyrian x64 (2026-12-05)

**SEH in JavaScript** (`src/win64/seh.js`, about 400 lines). It follows the design above:
- `RtlLookupFunctionEntry` binary-searches the module's `.pdata`, or a table added by
  `RtlAddFunctionTable`.
- `RtlVirtualUnwind` applies the unwind codes to a CONTEXT in guest memory. It handles the prolog
  (only the codes already passed), the epilog (`add rsp`, `pop`s, `ret` simulated), chained info,
  and leaf functions (the return address at [RSP]).
- The dispatcher calls the vectored handlers first, then each frame's language handler, then the
  unhandled-exception filter. Without a taker, the process ends with the exception code.
- `RtlUnwindEx` calls each frame's termination handler (EXCEPTION_UNWINDING), the target frame's
  with EXCEPTION_TARGET_UNWIND, then resumes at the target with RAX set.
- `__C_specific_handler` (msvcrt, ntdll, vcruntime140) runs MSVC's scope tables: filters,
  `__finally` blocks, and `__except` targets.
- Also made: `RtlCaptureContext`, `RtlRestoreContext`, `RtlUnwind`, `RtlPcToFileHeader`,
  `RaiseException`/`RtlRaiseException`, `_local_unwind`, and the vectored-handler calls.

**Faults.** A cpu64 fault (#PF, #DE, #UD, #GP, INT3) enters the dispatcher as Windows' does: a
CONTEXT and an EXCEPTION_RECORD on the guest stack, then RIP at `KiUserExceptionDispatcher`.
A page fault's record has two parameters: read 0, write 1 or execute 8, then the address. The
same fault repeating at the same RIP ends the process, so a handler that never fixes it cannot
loop forever.

Handlers and filters are calls into the program. One rule matters: an HLE function that may
return normally must not move RSP before such a call. So the EXCEPTION_POINTERS go in the 80h
bytes that the call leaves free below RSP.

**The gate** (`tools/win64/src/seh.c`, x64 only, built with `-funwind-tables`: Apple's clang
otherwise leaves out the unwind information of functions it thinks cannot throw). It checks:
- a write through NULL taken by `__except`, with the record's code and parameters;
- an `__except` inside a `__finally`, unwound to: the `__finally` runs once, at its own end;
- `RaiseException` through a declining filter and a `__finally`, to an outer `__except`, in
  Windows' order (filters, then the `__finally`, then the except block);
- a filter that continues (-1);
- a vectored handler that steps over `idiv` by zero and sets RAX;
- a three-frame walk with `RtlVirtualUnwind`;
- the unhandled filter: it first continues past a #DE, then takes a fault that no frame takes.

Mutations that each fail the gate:
- ALLOC_SMALL counted as two slots;
- no stop at the `__except` that is the unwind target;
- a filter's -1 ignored, whether in `__C_specific_handler`, a vectored handler, or the unhandled
  filter;
- the write flag of a page fault lost;
- #DE raised as an access violation.

**OpenTyrian x64** (`tools/win64/opentyrian64.mjs`, local-only files; skipped without them). It
plays the 1200 frames of its 32-bit build's test (`tools/win32/opentyrian.mjs`): the title, then
demo.1. All 1200 frames are the same as the 32-bit build's, and sound is heard. The run takes
14.3 G instructions, about 2 minutes on rec. It needed these fixes, each now checked by `crt.c`
at both widths:
- `GetSystemInfo` in its x64 layout (48 bytes, 8-byte pointers). With i386's layout, SDL's
  dlmalloc read a zero granularity, failed, and recursed through `TlsGetValue` until the stack
  overflowed.
- `VirtualQuery`'s x64 MEMORY_BASIC_INFORMATION (48 bytes).
- A new thread's RSP 8 below a 16-byte boundary, as after a call. Stage 3 started threads at
  a 16-byte boundary, so a MOVAPS to the frame raised #GP.
- The float functions (`floorf`, `sqrtf`, `powf`...) return in XMM0's low 32 bits, not as doubles.
  More were added: `floorf`, `ceilf`, `fabsf`, `tanf`, `atanf`, `atan2f`, `expf`, `logf`,
  `log10f`, `asinf`, `acosf`.

**Known gaps:**
- C++ exceptions: no `__CxxFrameHandler3/4` (stage 7), and libgcc's `_GCC_specific_handler` is
  untested. A MinGW C++ test needs `g++-mingw-w64` in the build image, which is a download not
  yet approved.
- No collided unwind (an unwind that starts inside a termination handler).
- Stage 3's gaps remain: `DLL_THREAD_ATTACH`, `GetClassInfo*` at x64, and `CREATESTRUCT` and
  `PAINTSTRUCT` checks.
- Chocolate Doom x64's five pixel-level frames are still unexplained.

## After stage 4: thread notifications, the GUI structures, MinGW's C++ exceptions (2026-12-05)

**DLL_THREAD_ATTACH and DLL_THREAD_DETACH** (`src/win32/threadcalls.js`, both widths). Windows' loader tells
each of the program's own DLLs about every thread but the first:
- When the thread starts, before its start routine: each DLL's TLS callbacks, then its
  `DllMain(module, DLL_THREAD_ATTACH, NULL)`. The DLLs go in their initialization order, and the
  program's own TLS callbacks come last.
- When the thread ends, the same calls with DLL_THREAD_DETACH. The end can come from the routine's
  return, `ExitThread`, or `_endthreadex`.

A DLL that called `DisableThreadLibraryCalls` gets no DllMain call. The calls are made by a stub of code,
as at process start:
- The attach stub runs first on the new thread, then jumps to the routine.
- For the detach stub, `ExitThread` leaves the thread's stack to it: its own return goes into the stub,
  with the code in EAX or RAX. The stub makes the calls, then calls `ExitThread` again, which ends the
  thread.

**The GUI structures at x64's layout** (both widths, checked by `gui.c`):
- `CREATESTRUCT` is made from CreateWindowEx's arguments through `x.abi`. It used to be read from
  i386's stack, which meant garbage on x64. On x64 it is 80 bytes: the pointers are 8 bytes, and
  dwExStyle is at 72. CBT_CREATEWND's two pointers are made the same way.
- `PAINTSTRUCT`: on x64, hdc is 8 bytes, fErase is at 8 and rcPaint at 12.
- `GetClassInfo*` writes the x64 WNDCLASS and WNDCLASSEX (`st.wndClassOut`, the reverse of
  `st.wndClass32`). WNDCLASSEX's cbSize stays the caller's.

**C++ exceptions, MinGW's** (`tools/win64/src/cxx.cpp`, built by `build-mingw.sh` with the image's
g++-mingw-w64 at both widths, libstdc++ and libgcc linked in statically). The program checks:
- destructors run while unwinding, innermost first;
- a derived class caught as its base;
- a rethrow;
- libstdc++'s own `std::bad_cast`;
- a constructor that throws, whose members are destroyed;
- a catch that does not match, passed over;
- 200 throws in a loop.

How each width unwinds:
- **i386:** the toolchain uses DWARF-2 unwinding (`libgcc_s_dw2`). The program's own tables
  (`__register_frame_info`) do the work, and it passed with no change.
- **x64:** a throw is an SEH exception. libgcc's `_Unwind_RaiseException` calls `RaiseException`, then
  `_GCC_specific_handler` finds the catch in phase 1 and calls `RtlUnwindEx`.

  A cleanup on the way (a destructor's landing pad) is a *collided* unwind. The handler, called by
  RtlUnwindEx, raises STATUS_GCC_UNWIND. The new dispatch must walk from inside the handler, through
  the unwinder and the first dispatch, back to the frame being unwound.

  The fix is in `src/win64/seh.js`. Each call the dispatcher or the unwinder makes into the program now
  records the CONTEXT that a walk continues at past it:
  - for the dispatcher's calls, the exception's own context;
  - for RtlUnwindEx's calls, the context of RtlUnwindEx's caller.

  Before the fix, the walk read a return address at the call's stack pointer. For these calls that
  pointer had been moved below the API's frame, so no return address was there, and the exception
  went unhandled.

Mutations that each fail test-win64:
- CREATESTRUCT, PAINTSTRUCT or GetClassInfo's WNDCLASS in i386's layout on x64;
- no attach stub, at either width;
- no detach;
- DisableThreadLibraryCalls ignored;
- the walk across a dispatcher's call by its stack pointer.

**Known gaps:**
- MSVC's C++ (`__CxxFrameHandler3/4`, vcruntime140) is stage 7.
- No C++ exception yet crosses a frame of the HLE's own, such as a callback called by an API. On real
  Windows that only works where the API's frames have unwind data.
- `_endthreadex`'s DLL_THREAD_DETACH is made, but not tested.
