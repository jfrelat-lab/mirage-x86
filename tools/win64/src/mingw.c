/* mingw.c -- MIRAGE-WIN64's test of a program as MinGW-w64's gcc makes it (tools/win64/build-mingw.sh): its own
 * start-up (crt2.o: __getmainargs, _initterm, the TLS callbacks of its runtime, atexit), main(argc, argv),
 * the C library of msvcrt.dll, and what gcc puts in .pdata/.xdata. The same source built for i386 runs on
 * MIRAGE-WIN32 and must print the same (tools/test-win64.mjs).
 *  - argv split as the C runtime splits a command line (quotes, backslashes), the environment;
 *  - printf's family with 64-bit integers (%I64d, %lld), doubles, sprintf/snprintf, sscanf;
 *  - strtoll/strtoull to 64 bits, qsort and bsearch calling back, setjmp/longjmp out of nested calls;
 *  - stdio on a file: fopen, fprintf, fseek/ftell, fgets, getc (msvcrt's macro: _filbuf), fread;
 *  - a __thread variable (MinGW's emulated TLS or the TLS directory);
 *  - CommandLineToArgvW's array of pointers, GetTickCount64's 64-bit result, the precise FILETIME.
 * No atexit handler: MIRAGE-WIN32's exit runs none (src/win32/ucrt.js), at either width. */
#define _WIN32_WINNT 0x0602
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <setjmp.h>

static __thread int tlsValue = 40;
static jmp_buf jb;
static int depth;

static int cmp(const void *a, const void *b) { long long x = *(const long long *)a, y = *(const long long *)b; return x < y ? -1 : x > y; }
static void dive(int n) { depth = n; if (n == 5) longjmp(jb, n * 10); dive(n + 1); }

int main(int argc, char **argv) {
  printf("argc %d:", argc);
  for (int i = 1; i < argc; i++) printf(" [%s]", argv[i]);
  printf("\n");

  long long big = -1234567890123LL;
  unsigned long long ubig = 18000000000000000000ULL;
  printf("int64: %lld %llu %I64x %d %5.2f|%-6s|%c\n", big, ubig, 0x123456789abcULL, -42, 3.14159, "ab", 'z');
  char buf[64];
  int n = snprintf(buf, sizeof buf, "%08.3f/%x/%s", 2.5, 255u, "s");
  printf("snprintf: %s (%d)\n", buf, n);
  int a = 0; char word[16]; double d = 0;
  int got = sscanf("17 apples 2.25", "%d %15s %lf", &a, word, &d);
  printf("sscanf: %d %d %s %.2f\n", got, a, word, d);

  char *end;
  long long v = strtoll("  -9007199254740993xyz", &end, 10);
  unsigned long long u = strtoull("ffffffffffffffff", NULL, 16);
  printf("strtoll: %lld rest '%s' %llx\n", v, end, u);

  long long arr[] = { 5, -3, 1099511627776LL, 0, 42, -100, 7 };
  qsort(arr, 7, sizeof arr[0], cmp);
  printf("qsort:");
  for (int i = 0; i < 7; i++) printf(" %lld", arr[i]);
  long long key = 42, *hit = bsearch(&key, arr, 7, sizeof arr[0], cmp);
  printf(" (42 at %d)\n", hit ? (int)(hit - arr) : -1);

  int r = setjmp(jb);
  if (!r) dive(0);
  printf("longjmp: %d from depth %d\n", r, depth);

  FILE *f = fopen("mingw.txt", "wb");             /* binary: text mode's CR LF is not made here (docs/notes/win64.md) */
  if (!f) return 2;
  fprintf(f, "line one\nline two %d\n", 2);
  fclose(f);
  f = fopen("mingw.txt", "rb");
  if (!f) return 3;
  fseek(f, 0, SEEK_END);
  long size = ftell(f);
  fseek(f, 5, SEEK_SET);
  char line[32];
  fgets(line, sizeof line, f);
  int c = getc(f);
  char rest[16] = { 0 };
  size_t k = fread(rest, 1, 7, f);
  fclose(f);
  printf("file: %ld bytes, '%s' then '%c' then %u '%s'\n", size, strtok(line, "\n"), c, (unsigned)k, rest);

  printf("tls: %d", tlsValue);
  tlsValue += 2;
  printf(" now %d\n", tlsValue);
  printf("getenv PATH: %s\n", getenv("PATH") ? "set" : "unset");

  /* CommandLineToArgvW: an array of pointers (8 bytes each on x64), the strings after it. */
  int wn = 0;
  LPWSTR *wv = CommandLineToArgvW(GetCommandLineW(), &wn);
  printf("argvw %d:", wn);
  for (int i = 1; i < wn; i++) {
    printf(" [");
    for (const WCHAR *p = wv[i]; *p; p++) putchar((char)*p);
    printf("]");
  }
  printf(" end %s\n", wv[wn] ? "set" : "null");
  LocalFree(wv);

  /* GetTickCount64 returns 64 bits (EDX:EAX on i386, RAX on x64): no more than GetTickCount's 32 here. */
  ULONGLONG t64 = GetTickCount64();
  DWORD t32 = GetTickCount();
  printf("tick64: high %s, %s\n", (t64 >> 32) ? "set" : "zero", t32 - (DWORD)t64 < 1000 ? "as GetTickCount" : "apart");
  FILETIME fta, ftb;
  GetSystemTimeAsFileTime(&fta);
  GetSystemTimePreciseAsFileTime(&ftb);
  ULONGLONG fa = ((ULONGLONG)fta.dwHighDateTime << 32) | fta.dwLowDateTime, fb = ((ULONGLONG)ftb.dwHighDateTime << 32) | ftb.dwLowDateTime;
  printf("filetime: precise %s\n", fb >= fa && fb - fa < 10000000ULL ? "within a second" : "off");
  return 9;
}
