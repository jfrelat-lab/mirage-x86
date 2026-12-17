/* Address space taken and given back for long: 12 GB of reservations in all, two pages kept for each, and nothing of
 * the program's touched -- mmap's addresses went ever upwards, over the stack. And MAP_FIXED_NOREPLACE. */
#define _GNU_SOURCE
#include <errno.h>
#include <sched.h>
#include <setjmp.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>

#define N 96
static sigjmp_buf back; static void *volatile where;
static void on_segv(int s, siginfo_t *si, void *u) { where = si->si_addr; siglongjmp(back, s); }

int main(void) {
  /* (si_code not printed: SEGV_ACCERR in Linux, SEGV_MAPERR in Rosetta.) Room for what a JVM reserves: 2 GiB in all, the ends of each written. A thread's guard page: none of it, then all. */
  int rooms = 0; void *room[4];
  for (int i = 0; i < 4; i++) {
    unsigned char *r = mmap(0, 512u << 20, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (r == MAP_FAILED) break;
    room[i] = r; mprotect(r, 4096, PROT_READ | PROT_WRITE); mprotect(r + (512u << 20) - 4096, 4096, PROT_READ | PROT_WRITE);
    r[0] = 1; r[(512u << 20) - 1] = 2; rooms += r[0] + r[(512u << 20) - 1] == 3;
    if (i == 3) {
      struct sigaction sa = { 0 }; sa.sa_sigaction = on_segv; sa.sa_flags = SA_SIGINFO; sigaction(SIGSEGV, &sa, 0);
      if (!sigsetjmp(back, 1)) { r[8192] = 1; printf("not faulted\n"); }
      printf("guarded: at %ld\n", (long)((unsigned char *)where - r));
    }
  }
  printf("rooms: %d\n", rooms);
  for (int i = 0; i < rooms; i++) munmap(room[i], 512u << 20);

  volatile char stack[65536];
  static unsigned char *kept[N];
  int bad = 0, failed = 0;
  for (int i = 0; i < (int)sizeof stack; i++) stack[i] = (char)(i * 7);
  for (int i = 0; i < N; i++) {
    char *big = mmap(0, 128 << 20, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    kept[i] = mmap(0, 8192, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (big == MAP_FAILED || kept[i] == MAP_FAILED) { failed++; continue; }
    for (int j = 0; j < 8192; j++) bad += kept[i][j] != 0;                  /* a new page is zero */
    memset(kept[i], i + 1, 8192);
    munmap(big, 128 << 20);
  }
  for (int i = 0; i < N; i++) for (int j = 0; j < 8192; j++) bad += kept[i][j] != i + 1;
  for (int i = 0; i < (int)sizeof stack; i++) bad += stack[i] != (char)(i * 7);
  printf("%d mappings failed, %d bytes wrong\n", failed, bad);

  void *over = mmap(kept[3], 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
  printf("over a mapping: %d, %d\n", over == MAP_FAILED && errno == EEXIST, kept[3][0]);
  munmap(kept[3], 8192);
  over = mmap(kept[3], 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
  printf("where nothing is: %d, %d\n", over == kept[3], kept[3][0]);

  /* mremap: grown where it is or moved, what it held kept and the rest zero; cut; refused where it cannot grow. */
  unsigned char *m = mmap(0, 12288, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  m[0] = 1; m[8191] = 2; munmap(m + 8192, 4096);
  unsigned char *g = mremap(m, 8192, 12288, 0);
  printf("grown in place: %d, %d %d %d\n", g == m, g[0], g[8191], g[8192]);
  mmap(g + 12288, 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
  void *no = mremap(g, 12288, 65536, 0);
  printf("no room: %d\n", no == MAP_FAILED && errno == ENOMEM);
  unsigned char *v = mremap(g, 12288, 8 << 20, MREMAP_MAYMOVE);
  printf("moved: %d, %d %d %d %d\n", v != g && v != MAP_FAILED, v[0], v[8191], v[8192], v[(8 << 20) - 1]);
  printf("cut: %d, %d\n", mremap(v, 8 << 20, 4096, 0) == v, v[0]);
  void *again = mmap(v + 4096, 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
  printf("what was cut is free: %d\n", again == v + 4096);

  /* Where the program would like it (.NET: its code near its library): there when that is free, elsewhere when not. */
  unsigned char *at = mmap(0, 1 << 20, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  munmap(at + 65536, 65536);
  void *in = mmap(at + 65536, 65536, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0), *out = mmap(at, 65536, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  printf("liked: %d, taken: %d\n", in == at + 65536, out != MAP_FAILED && out != at);
  cpu_set_t one, none; CPU_ZERO(&one); CPU_ZERO(&none); CPU_SET(0, &one);
  printf("on the first processor: %d, on none: %d", sched_setaffinity(0, sizeof one, &one), sched_setaffinity(0, sizeof none, &none)); printf(" %d\n", errno);
  struct stat st; printf("/proc/self: %d, its fd: %d\n", lstat("/proc/self", &st), lstat("/proc/self/fd", &st));
  return 0;
}
