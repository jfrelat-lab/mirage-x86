/* hello.c -- MIRAGE-WIN64's first program (tools/test-win64.mjs): a console "hello" with no C runtime.
 * Built by tools/win64/build.sh: Apple clang -target x86_64-pc-windows-msvc -c, then our own COFF linker
 * (tools/win64/link.mjs) into a PE32+ at the x64 default base 0x140000000 -- above 4 GB, so the loader must
 * rebase it (IMAGE_REL_BASED_DIR64) to run it below 4 GB.
 * It checks: a fifth argument on the stack above the 32-byte shadow space (WriteFile), a 64-bit pointer
 * returned in RAX (GetModuleHandleA(NULL), the image's own MZ), a string the HLE allocates
 * (GetCommandLineA), a table of pointers the rebase fixed, a handle compared as a 64-bit -1, and the exit
 * code. */
typedef unsigned long DWORD;
typedef int BOOL;
typedef void *HANDLE;
#define WINAPI __stdcall
__declspec(dllimport) HANDLE WINAPI GetStdHandle(DWORD);
__declspec(dllimport) BOOL WINAPI WriteFile(HANDLE, const void *, DWORD, DWORD *, void *);
__declspec(dllimport) HANDLE WINAPI GetModuleHandleA(const char *);
__declspec(dllimport) char *WINAPI GetCommandLineA(void);
__declspec(dllimport) void WINAPI ExitProcess(unsigned);

static HANDLE out;
static DWORD len(const char *s) { DWORD n = 0; while (s[n]) n++; return n; }
static void put(const char *s) { DWORD done = 0; WriteFile(out, s, len(s), &done, 0); }

const char *words[] = { "one ", "two ", "three\n" };     /* ADDR64 fixups: the rebase's */

void start(void) {
  out = GetStdHandle((DWORD)-11);
  if (out == (HANDLE)-1 || !out) ExitProcess(1);
  put("hello, win64\n");
  const unsigned char *mz = (const unsigned char *)GetModuleHandleA(0);
  put(mz[0] == 'M' && mz[1] == 'Z' ? "image: MZ\n" : "image: ?\n");
  put("cmd: "); put(GetCommandLineA()); put("\n");
  for (int i = 0; i < 3; i++) put(words[i]);
  ExitProcess(7);
}
