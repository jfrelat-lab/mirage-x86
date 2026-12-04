/* pebfile.c -- MIRAGE-WIN64's second program (tools/test-win64.mjs): what a 64-bit program finds without
 * asking, and arguments beyond the four registers.
 *  - gs:[60h] is the PEB; PEB+18h its loader data; the load-order list's entries have DllBase at +30h and
 *    BaseDllName at +58h (UNICODE_STRING64). It names each module, then finds kernel32's export lstrlenA by
 *    walking the export directory, as a packed intro finds its imports, and calls it.
 *  - CreateFileA's seven arguments (three on the stack above the shadow space), WriteFile's five, and
 *    SetFilePointerEx's LARGE_INTEGER by value in one register (two stack words on i386).
 * x64 only: the offsets are the 64-bit structures', so there is no i386 build of it. */
typedef unsigned long DWORD;
typedef unsigned short WORD;
typedef int BOOL;
typedef void *HANDLE;
typedef long long LONGLONG;
#define WINAPI __stdcall
__declspec(dllimport) HANDLE WINAPI GetStdHandle(DWORD);
__declspec(dllimport) BOOL WINAPI WriteFile(HANDLE, const void *, DWORD, DWORD *, void *);
__declspec(dllimport) BOOL WINAPI ReadFile(HANDLE, void *, DWORD, DWORD *, void *);
__declspec(dllimport) HANDLE WINAPI CreateFileA(const char *, DWORD, DWORD, void *, DWORD, DWORD, HANDLE);
__declspec(dllimport) BOOL WINAPI CloseHandle(HANDLE);
__declspec(dllimport) BOOL WINAPI SetFilePointerEx(HANDLE, LONGLONG, LONGLONG *, DWORD);
__declspec(dllimport) void WINAPI ExitProcess(unsigned);

static HANDLE out;
static DWORD len(const char *s) { DWORD n = 0; while (s[n]) n++; return n; }
static void put(const char *s) { DWORD done = 0; WriteFile(out, s, len(s), &done, 0); }
static void putn(unsigned long long v) { char b[24]; int i = 23; b[i] = 0; do { b[--i] = '0' + v % 10; v /= 10; } while (v); put(b + i); }
static int eq(const char *a, const char *b) { while (*a && *a == *b) a++, b++; return *a == *b; }

typedef struct { WORD len, max; DWORD pad; WORD *buf; } USTR;

void start(void) {
  out = GetStdHandle((DWORD)-11);
  unsigned char *peb;
  __asm__("movq %%gs:0x60, %0" : "=r"(peb));
  unsigned char *ldr = *(unsigned char **)(peb + 0x18);
  unsigned char *head = ldr + 0x10, *k32 = 0;
  for (unsigned char *e = *(unsigned char **)head; e != head; e = *(unsigned char **)e) {
    USTR *n = (USTR *)(e + 0x58);
    char name[64]; int i = 0;
    for (; i < n->len / 2 && i < 63; i++) name[i] = (char)n->buf[i];
    name[i] = 0;
    put(name); put(" ");
    if (eq(name, "kernel32.dll")) k32 = *(unsigned char **)(e + 0x30);
  }
  put("\n");
  if (!k32) ExitProcess(2);
  /* The TEB's own address (TEB+30h), through gs with a 32-bit address too: MinGW-w64's start-up reads it so
   * ("mov eax, 30h; mov rax, gs:[eax]"), and the recompiler once added the segment base inside the >>> 0. */
  unsigned long long self1, self2;
  __asm__("movq %%gs:0x30, %0" : "=r"(self1));
  __asm__("movl $0x30, %%eax\n\tmovq %%gs:(%%eax), %0" : "=r"(self2) : : "rax");
  put(self1 == self2 && self1 ? "teb: same both ways\n" : "teb: differs\n");
  /* kernel32's export directory: e_lfanew, then the PE32+ optional header's first data directory at 88h. */
  unsigned char *nt = k32 + *(DWORD *)(k32 + 0x3c);
  unsigned char *ex = k32 + *(DWORD *)(nt + 0x88);
  DWORD nNames = *(DWORD *)(ex + 24), *funcs = (DWORD *)(k32 + *(DWORD *)(ex + 28));
  DWORD *names = (DWORD *)(k32 + *(DWORD *)(ex + 32));
  WORD *ords = (WORD *)(k32 + *(DWORD *)(ex + 36));
  int (WINAPI *strlenA)(const char *) = 0;
  for (DWORD i = 0; i < nNames; i++)
    if (eq((char *)k32 + names[i], "lstrlenA")) strlenA = (int (WINAPI *)(const char *))(k32 + funcs[ords[i]]);
  if (!strlenA) ExitProcess(3);
  put("lstrlenA: "); putn(strlenA("sixteen letters!")); put("\n");

  HANDLE f = CreateFileA("out.txt", 0x40000000, 0, 0, 2, 0x80, 0);      /* GENERIC_WRITE, CREATE_ALWAYS */
  if (f == (HANDLE)-1) ExitProcess(4);
  DWORD done = 0;
  WriteFile(f, "abcdefghij", 10, &done, 0);
  CloseHandle(f);
  f = CreateFileA("out.txt", 0x80000000, 1, 0, 3, 0x80, 0);             /* GENERIC_READ, OPEN_EXISTING */
  if (f == (HANDLE)-1) ExitProcess(5);
  LONGLONG at = -1;
  if (!SetFilePointerEx(f, 4, &at, 0)) ExitProcess(6);
  char b[4] = { 0 };
  ReadFile(f, b, 3, &done, 0);
  put("at "); putn((unsigned long long)at); put(": "); put(b); put("\n");
  ExitProcess(0);
}
