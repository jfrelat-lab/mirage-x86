/* seh.c -- MIRAGE-WIN64's stage 4 (tools/test-win64.mjs): x64 structured exception handling, x64 only (i386's SEH
 * is another mechanism: fs:[0]'s list). clang's __try/__except/__finally make .pdata, UNWIND_INFO and scope tables
 * for msvcrt's __C_specific_handler; what is checked:
 *  - a page fault (a write through NULL) taken by an __except whose filter reads the code and the record's two
 *    parameters (a write, at address 0) -- the fault dispatched from the CPU, as KiUserExceptionDispatcher;
 *  - RaiseException with parameters, through a frame whose filter declines (0) and a __finally, to an outer
 *    __except: the filters run first (dispatch), the __finally then (unwinding, abnormal), the except block last;
 *  - a filter that continues (-1): RaiseException returns;
 *  - a vectored handler, called before any frame's, that steps over a division by zero (#DE) and sets RAX;
 *  - RtlCaptureContext, RtlLookupFunctionEntry and RtlVirtualUnwind walking three frames up, each RIP the return
 *    address its callee saw;
 *  - an __except inside a __finally, unwound to: the __finally runs once, when its own block ends;
 *  - SetUnhandledExceptionFilter's filter at the end: a #DE it steps over (-1), then a fault
 *    no frame takes: the process ends with its code.
 * link: --dll msvcrt.dll=printf,__C_specific_handler
 * cflags: -funwind-tables
 *   (Apple's clang leaves out the unwind information of a function it thinks cannot throw; MSVC never does)
 * x64 only */
typedef unsigned long DWORD;
typedef unsigned long long u64;
#define WINAPI __stdcall
typedef struct { DWORD code, flags; void *inner; void *addr; DWORD n; u64 info[15]; } REC;
typedef struct { REC *rec; unsigned char *ctx; } PTRS;
__declspec(dllimport) void WINAPI ExitProcess(unsigned);
__declspec(dllimport) void WINAPI RaiseException(DWORD, DWORD, DWORD, const u64 *);
__declspec(dllimport) void *WINAPI AddVectoredExceptionHandler(DWORD, long (WINAPI *)(PTRS *));
__declspec(dllimport) DWORD WINAPI RemoveVectoredExceptionHandler(void *);
__declspec(dllimport) void *WINAPI SetUnhandledExceptionFilter(long (WINAPI *)(PTRS *));
__declspec(dllimport) void WINAPI RtlCaptureContext(void *);
__declspec(dllimport) void *WINAPI RtlLookupFunctionEntry(u64, u64 *, void *);
__declspec(dllimport) void *WINAPI RtlVirtualUnwind(DWORD, u64, u64, void *, void *, void **, u64 *, void *);
__declspec(dllimport) int printf(const char *, ...);
unsigned long _exception_code(void);
void *_exception_info(void);
int _abnormal_termination(void);
#define NOINLINE __declspec(noinline)

static volatile int *volatile nowhere;
static NOINLINE void poke(void) { *nowhere = 1; }

static DWORD seenCode; static u64 seenWrite, seenAddr;
static int faultFilter(PTRS *p) { seenCode = p->rec->code; seenWrite = p->rec->info[0]; seenAddr = p->rec->info[1]; return seenCode == 0xC0000005; }
static NOINLINE int fault(void) {
  __try { poke(); return 0; }
  __except (faultFilter((PTRS *)_exception_info())) { return 1; }
}

static char trail[16]; static int tn;
static u64 seenParam;
static NOINLINE void throwIt(void) { u64 a[2] = { 0x1234, 0x5678 }; RaiseException(0xE0001234, 0, 2, a); trail[tn++] = 'X'; }
static int declines(void) { trail[tn++] = '0'; return 0; }
static int takes(PTRS *p) { trail[tn++] = 'F'; seenParam = p->rec->info[1]; return p->rec->code == 0xE0001234; }
static NOINLINE void inner(void) {
  __try {
    trail[tn++] = 'a';
    __try { throwIt(); } __except (declines()) { trail[tn++] = 'Y'; }
  } __finally { trail[tn++] = _abnormal_termination() ? 'f' : 'n'; }
}
static NOINLINE DWORD outer(void) {
  __try { inner(); return 0; }
  __except (takes((PTRS *)_exception_info())) { trail[tn++] = 'e'; return _exception_code(); }
}

static char nest[8]; static int nn;
static NOINLINE void nested(void) {                            /* the __except unwound to, inside a __finally: that one not run */
  __try {
    __try { poke(); } __except (1) { nest[nn++] = 'e'; }
    nest[nn++] = 'x';
  } __finally { nest[nn++] = 'F'; }
}

static int continued;
static NOINLINE void goOn(void) { RaiseException(0xE0000002, 0, 0, 0); continued = 1; }
static NOINLINE int resume(void) {
  __try { goOn(); } __except (-1) { return -1; }
  return continued;
}

static NOINLINE int divide(int a, int b) { int r; __asm__ volatile("cltd; idivl %%ecx" : "=a"(r) : "a"(a), "c"(b) : "edx"); return r; }
static long WINAPI stepOver(PTRS *p) {
  if (p->rec->code != 0xC0000094) return 0;                     /* EXCEPTION_CONTINUE_SEARCH */
  *(u64 *)(p->ctx + 0xf8) += 2;                                 /* Rip: past `idiv ecx` (F7 F9) */
  *(u64 *)(p->ctx + 0x78) = 77;                                 /* Rax */
  return -1;                                                    /* EXCEPTION_CONTINUE_EXECUTION */
}

static void *ra[4]; static u64 walked[3]; static int frames;
static _Alignas(16) unsigned char ctx[0x4d0];
static NOINLINE void level3(void) {
  ra[3] = __builtin_return_address(0);
  RtlCaptureContext(ctx);
  for (frames = 0; frames < 3; frames++) {
    u64 base = 0, frame = 0, pc = *(u64 *)(ctx + 0xf8); void *data = 0;
    void *fe = RtlLookupFunctionEntry(pc, &base, 0);
    if (!fe) break;
    RtlVirtualUnwind(0, base, pc, fe, ctx, &data, &frame, 0);
    walked[frames] = *(u64 *)(ctx + 0xf8);
  }
}
static NOINLINE void level2(void) { ra[2] = __builtin_return_address(0); level3(); trail[15] = 0; }
static NOINLINE void level1(void) { ra[1] = __builtin_return_address(0); level2(); trail[15] = 0; }

static long WINAPI lastChance(PTRS *p) {
  if (p->rec->code == 0xC0000094) return stepOver(p);           /* the first: continued (-1), as a vectored handler would */
  printf("unhandled: %lx, the filter called\n", p->rec->code); return 1; }

void start(void) {
  int f = fault();
  printf("fault: taken %d, code %lx, write %llu at %llx\n", f, seenCode, seenWrite, seenAddr);
  nested();
  printf("nested: %s\n", nest);
  DWORD code = outer();
  printf("raise: %s, code %lx, parameter %llx\n", trail, code, seenParam);
  printf("continue: %d\n", resume());
  void *h = AddVectoredExceptionHandler(1, stepOver);
  int q = divide(10, 0);
  RemoveVectoredExceptionHandler(h);
  printf("vectored: 10 / 0 = %d, 10 / 3 = %d\n", q, divide(10, 3));
  level1();
  printf("walk: %d frames, %s\n", frames,
    frames == 3 && walked[0] == (u64)ra[3] && walked[1] == (u64)ra[2] && walked[2] == (u64)ra[1] ? "each its callee's return address" : "wrong");
  SetUnhandledExceptionFilter(lastChance);
  printf("last chance: 10 / 0 = %d\n", divide(10, 0));
  poke();
  printf("not reached\n");
  ExitProcess(3);
}
