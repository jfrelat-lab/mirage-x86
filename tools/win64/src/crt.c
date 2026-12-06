/* crt.c -- MIRAGE-WIN64's stage 2 (tools/test-win64.mjs): msvcrt.dll made in JavaScript, called from 64-bit code,
 * and calls the other way.
 *  - printf and sprintf: variadic arguments in RCX RDX R8 R9 then the stack, a double in an integer register
 *    (the x64 rule for variadic calls), a 64-bit integer in one slot, more than four arguments;
 *  - qsort: the comparison called by the HLE through the x64 frame (RCX, RDX, the shadow space, 16-aligned),
 *    many times, its result read back;
 *  - malloc: blocks aligned to two pointers, 16 bytes on x64 (MOVAPS-safe), 8 on i386, as Windows' heaps align them;
 *  - __declspec(thread): the TLS directory (tools/win64/link.mjs makes it), gs:[58h], the index; a TLS
 *    callback the loader calls before the entry point, with the module and DLL_PROCESS_ATTACH, and on a new
 *    thread when it starts (DLL_THREAD_ATTACH, its TLS block already its own) and ends (DLL_THREAD_DETACH);
 *  - a thread (CreateThread): its own copy of the __declspec(thread) variable, from the template (the TLS
 *    directory's, through its TEB's gs:[58h]); a TlsAlloc slot of its own; its parameter, its exit code.
 * link: --dll msvcrt.dll=printf,sprintf,qsort,malloc,free,floorf,sqrtf */
typedef unsigned long DWORD;
typedef __SIZE_TYPE__ size_t;
#define WINAPI __stdcall
__declspec(dllimport) void WINAPI ExitProcess(unsigned);
__declspec(dllimport) void *WINAPI CreateThread(void *, size_t, DWORD (WINAPI *)(void *), void *, DWORD, DWORD *);
__declspec(dllimport) DWORD WINAPI WaitForSingleObject(void *, DWORD);
__declspec(dllimport) int WINAPI GetExitCodeThread(void *, DWORD *);
__declspec(dllimport) DWORD WINAPI TlsAlloc(void);
__declspec(dllimport) int WINAPI TlsSetValue(DWORD, void *);
__declspec(dllimport) void *WINAPI TlsGetValue(DWORD);
typedef struct { unsigned short arch, reserved; DWORD page; void *minApp, *maxApp; size_t mask; DWORD cpus, type, granularity; unsigned short level, revision; } SYSINFO;
typedef struct { void *base, *allocBase; DWORD allocProtect; size_t size; DWORD state, protect, type; } MBI;
__declspec(dllimport) void WINAPI GetSystemInfo(SYSINFO *);
__declspec(dllimport) size_t WINAPI VirtualQuery(const void *, MBI *, size_t);
__declspec(dllimport) float floorf(float);
__declspec(dllimport) float sqrtf(float);
__declspec(dllimport) int printf(const char *, ...);
__declspec(dllimport) int sprintf(char *, const char *, ...);
__declspec(dllimport) void qsort(void *, size_t, size_t, int (*)(const void *, const void *));
__declspec(dllimport) void *malloc(size_t);
__declspec(dllimport) void free(void *);

void *_AddressOfReturnAddress(void);                              /* an MSVC intrinsic: where the return address lies */
static int calls, misaligned;
static int cmp(const void *a, const void *b) {
  calls++;
  /* x64: RSP + 8 is 16-aligned at a function's entry (where its return address lies); i386 promises 4. */
#ifdef _WIN64
  if (((size_t)_AddressOfReturnAddress() + 8) & 15) misaligned++;
#endif
  long long x = *(const long long *)a, y = *(const long long *)b;
  return x < y ? -1 : x > y;
}

__declspec(thread) int tlsCounter = 40;
static void *seenModule;
static DWORD seenReason;
static int seenCounter, threadAttach, threadDetach, attachSaw;
static void __stdcall onTls(void *module, DWORD reason, void *reserved) {
  if (reason == 2) { threadAttach++; attachSaw = tlsCounter; return; }  /* DLL_THREAD_ATTACH: on the new thread, its own copy */
  if (reason == 3) { threadDetach++; return; }                    /* DLL_THREAD_DETACH */
  if (reason != 1) return;                                       /* DLL_PROCESS_ATTACH */
  seenModule = module; seenReason = reason; seenCounter = tlsCounter; tlsCounter += 2;
}

static DWORD slot;
static int threadSaw, threadSlotWas, threadMisaligned;
static DWORD WINAPI worker(void *param) {
#ifdef _WIN64
  if (((size_t)_AddressOfReturnAddress() + 8) & 15) threadMisaligned = 1;   /* entered as after a call: MOVAPS to its frame */
#endif
  threadSaw = tlsCounter;                                        /* the template's 40: its own copy */
  tlsCounter += (int)(size_t)param;
  threadSlotWas = (int)(size_t)TlsGetValue(slot);                /* a new thread's slots are empty */
  TlsSetValue(slot, (void *)9);
  return (DWORD)(tlsCounter * 2 + (int)(size_t)TlsGetValue(slot));
}
#pragma section(".CRT$XLB", read)
__declspec(allocate(".CRT$XLB")) void (__stdcall *const tlsCallback)(void *, DWORD, void *) = onTls;

void start(void) {
  printf("printf: %d %s %u %x %c|%5d|%-4s|\n", -42, "str", 3000000000u, 0xbeef, 'z', 7, "ab");
  printf("doubles: %.3f %g %e\n", 3.14159, 0.5, 12345.678);
  printf("int64: %lld %llu %I64x\n", -1234567890123LL, 18000000000000000000ULL, 0x123456789abcLL);
  printf("many: %d %d %d %d %d %d %d %d\n", 1, 2, 3, 4, 5, 6, 7, 8);
  char buf[64];
  int n = sprintf(buf, "%s-%03d-%.1f", "id", 9, 2.4);
  printf("sprintf: %s (%d)\n", buf, n);

  long long v[12] = { 5, -3, 99, 0, 42, 7, -100, 8, 1LL << 40, 2, 64, -1 };
  qsort(v, 12, sizeof v[0], cmp);
  printf("qsort:");
  for (int i = 0; i < 12; i++) printf(" %lld", v[i]);
  printf(" (%s, %s)\n", calls > 11 ? "compared" : "not compared", misaligned ? "stack misaligned" : "stack aligned");

  int aligned = 1;
  void *p[8];
  for (int i = 0; i < 8; i++) { p[i] = malloc(i * 24 + 1); if ((size_t)p[i] & (2 * sizeof(void *) - 1)) aligned = 0; }
  for (int i = 0; i < 8; i++) free(p[i]);
  printf("malloc: %s\n", aligned ? "aligned to two pointers" : "misaligned");

  printf("tls: callback %s, reason %lu, saw %d, now %d\n", seenModule ? "called" : "not called", seenReason, seenCounter, tlsCounter);

  slot = TlsAlloc();
  TlsSetValue(slot, (void *)7);
  void *t = CreateThread(0, 0, worker, (void *)5, 0, 0);
  WaitForSingleObject(t, 0xffffffff);
  DWORD code = 0;
  GetExitCodeThread(t, &code);
  printf("thread: saw %d, slot was %d, exit %lu; main's %d, slot %d, stack %s\n", threadSaw, threadSlotWas, code, tlsCounter, (int)(size_t)TlsGetValue(slot),
    threadMisaligned ? "misaligned" : "aligned");
  printf("tls: the thread's attach %d (saw %d), detach %d\n", threadAttach, attachSaw, threadDetach);

  /* The structures whose pointers and sizes are 8 bytes on x64, read as this width's compiler lays them out. */
  SYSINFO si; GetSystemInfo(&si);
  MBI mbi; size_t got = VirtualQuery(&si, &mbi, sizeof mbi);
  printf("sysinfo: page %lu, granularity %lu, processors %lu, mask %llu; query %s, committed %s, stack's own %s\n", si.page, si.granularity, si.cpus,
    (unsigned long long)si.mask, got == sizeof mbi ? "whole" : "short", mbi.state == 0x1000 ? "yes" : "no",
    (char *)mbi.base <= (char *)&si && (char *)&si < (char *)mbi.base + mbi.size ? "yes" : "no");
  /* A float result: XMM0's low 32 bits on x64, ST0 on i386. */
  volatile float a = 2.75f, b = 2.0f;
  printf("floats: floorf %d, sqrtf(2) %.4f\n", (int)floorf(a), (double)sqrtf(b));
  ExitProcess(3);
}
