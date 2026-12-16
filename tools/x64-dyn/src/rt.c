/* rt.c -- the C runtime's leaf functions called as a shared library's: string functions at page edges, 128-bit
 * integers (libgcc's own unless a library before it has them), exact doubles and floats, a fault and a division
 * by zero inside a call caught by a handler, and code copied over code that has run. The same output with libc's
 * functions (Linux, MIRAGE) and with src/hle/rt64.js's. Built with -fno-builtin: every call is a call. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <math.h>
#include <setjmp.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>

typedef __int128 i128; typedef unsigned __int128 u128;
i128 __divti3(i128, i128), __modti3(i128, i128), __multi3(i128, i128);
u128 __udivti3(u128, u128), __umodti3(u128, u128), __udivmodti4(u128, u128, u128 *);
/* libgcc's are hidden in the program: a library's is asked by name, as a program linked to libgcc_s calls it. */
#define GET(f) __typeof__(&f) p##f = (__typeof__(&f))dlsym(RTLD_DEFAULT, #f); if (!p##f) p##f = f

static void show(const char *n, u128 v) { printf(" %s %016lx%016lx", n, (uint64_t)(v >> 64), (uint64_t)v); }
static uint64_t bits(double d) { uint64_t u; __builtin_memcpy(&u, &d, 8); return u; }
static uint32_t fbits(float d) { uint32_t u; __builtin_memcpy(&u, &d, 4); return u; }
static sigjmp_buf jb; static volatile uintptr_t at;
static void on(int s, siginfo_t *i, void *c) { (void)c; at = (uintptr_t)i->si_addr; siglongjmp(jb, s); }
#define CATCH(what, off, e) do { int s = sigsetjmp(jb, 1); if (!s) { e; puts(what ": no fault"); } else printf(what ": signal %d at +%ld\n", s, (off) ? (long)(at - (off)) : 0L); } while (0)

int main(void) {
  GET(__divti3); GET(__modti3); GET(__multi3); GET(__udivti3); GET(__umodti3); GET(__udivmodti4);
  static const uint64_t w[] = { 0, 1, 2, 3, 10, 0x7fffffff, 0xffffffff, 0x100000001, 0x7fffffffffffffff, 0x8000000000000000, 0xfffffffffffffffe, 0xffffffffffffffff };
  enum { NW = sizeof w / sizeof *w };
  u128 sum = 0;
  for (int a = 0; a < NW * NW; a++) for (int b = 1; b < NW * NW; b++) {
    u128 x = (u128)w[a / NW] << 64 | w[a % NW], y = (u128)w[b / NW] << 64 | w[b % NW], r;
    if (!(x == (u128)1 << 127 && y == (u128)-1)) sum = sum * 31 + (u128)p__divti3(x, y) * 7 + (u128)p__modti3(x, y);
    sum = sum * 31 + p__udivti3(x, y) * 5 + p__umodti3(x, y) + (u128)p__multi3(x, y);
    sum += p__udivmodti4(x, y, &r); sum = sum * 3 + r;
  }
  printf("128-bit:"); show("sum", sum);
  show("-7/2", p__divti3(-7, 2)); show("-7%2", p__modti3(-7, 2)); puts("");

  static const double d[] = { 0.5, -0.5, 2.5, -2.5, 1e300, -0.0, 4503599627370497.5, INFINITY };
  for (unsigned i = 0; i < sizeof d / sizeof *d; i++)
    printf("%016lx %016lx %016lx %016lx %08x %08x %08x\n", bits(floor(d[i])), bits(ceil(d[i])), bits(trunc(d[i])), bits(fmod(d[i], 0.75)) & ~(isinf(d[i]) ? 1UL << 63 : 0),
      fbits(floorf(d[i])), fbits(ceilf(d[i])), fbits(fmodf(d[i], 0.1f)) & ~(isinf(d[i]) || fabs(d[i]) > 1e38 ? 1u << 31 : 0));
  printf("sqrt %016lx %08x\n", bits(sqrt(2)), fbits(sqrtf(2)));

  char *m = mmap(0, 3 * 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), *end = m + 2 * 4096;
  munmap(end, 4096);                                              /* [m, end), then nothing */
  memset(m, 'a', 8191); end[-1] = 0;
  printf("edge: %zu %zu %zu %d %d\n", strlen(m), strlen(end - 1), strnlen(m + 4000, 200), (int)(strchr(m + 5, 0) - m), memchr(end - 9, 'b', 9) == 0);
  memcpy(end - 6, "hello", 6);                                    /* the last bytes there are */
  printf("edge: %s %d %d %d\n", end - 6, strcmp(end - 6, "hello") == 0, strncmp(end - 6, "help", 4) < 0, memcmp("hellp", end - 6, 5) > 0);
  printf("high bytes: %d %d\n", strcmp("\xff", "a") > 0, memcmp("\x80", "\x7f", 1) > 0);
  memmove(m + 4090, end - 6, 6); memmove(m + 4092, m + 4090, 6); printf("overlap: %.8s\n", m + 4090);

  struct sigaction sa = { .sa_sigaction = on, .sa_flags = SA_SIGINFO | SA_NODEFER };
  sigaction(SIGSEGV, &sa, 0); sigaction(SIGFPE, &sa, 0);
  end[-1] = 'x';
  CATCH("strlen off the end", (uintptr_t)end & ~(uintptr_t)4095, strlen(end - 3));
  CATCH("memset to nothing", (uintptr_t)end, memset(end, 1, 1));
  volatile i128 zero = 0; CATCH("a 128-bit division by zero", (uintptr_t)0, p__divti3(5, zero));

  unsigned char f1[] = { 0xb8, 1, 0, 0, 0, 0xc3 }, f2[] = { 0xb8, 2, 0, 0, 0, 0xc3 };   /* mov eax, n ; ret */
  int (*f)(void) = (int (*)(void))(m + 64), t = 0;
  memcpy(m + 64, f1, 6); for (int i = 0; i < 1000; i++) t += f();
  memcpy(m + 64, f2, 6); for (int i = 0; i < 1000; i++) t += f();
  memset(m + 65, 3, 1); t += f();
  printf("code: %d\n", t);
  return 0;
}
