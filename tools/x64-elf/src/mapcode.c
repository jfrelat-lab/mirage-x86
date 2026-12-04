/* mapcode.c -- what a dynamic loader and a JIT ask of mmap: a file mapped executable at an offset,
 * its code run; the same address mapped again (MAP_FIXED) from other bytes, and run again (no stale
 * code), and unmapped (a fault); an anonymous page written, run, rewritten, run. Then the calls glibc's ld.so makes that musl's
 * does not: rseq (ENOSYS is enough), and membarrier, which musl's ld.so uses. */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <sys/wait.h>

typedef int (*fn)(void);
static const unsigned char ret1[] = { 0xb8, 1, 0, 0, 0, 0xc3 }, ret2[] = { 0xb8, 2, 0, 0, 0, 0xc3 };

static void put(const char *name, const unsigned char *code, size_t n) {
  unsigned char page[8192]; memset(page, 0x90, sizeof page);
  memcpy(page + 4096, code, n);                              /* at offset 4096: the mapping's own offset */
  int fd = open(name, O_CREAT | O_TRUNC | O_WRONLY, 0755); write(fd, page, sizeof page); close(fd);
}

int main(void) {
  put("one.bin", ret1, sizeof ret1); put("two.bin", ret2, sizeof ret2);
  int fd = open("one.bin", O_RDONLY);
  unsigned char *p = mmap(0, 4096, PROT_READ | PROT_EXEC, MAP_PRIVATE, fd, 4096); close(fd);
  int a = ((fn)p)(), b = ((fn)p)();
  fd = open("two.bin", O_RDONLY);
  unsigned char *q = mmap(p, 4096, PROT_READ | PROT_EXEC, MAP_PRIVATE | MAP_FIXED, fd, 4096); close(fd);
  int c = ((fn)q)();
  munmap(p, 4096);
  fd = open("one.bin", O_RDONLY);
  q = mmap(p, 4096, PROT_READ | PROT_EXEC, MAP_PRIVATE | MAP_FIXED, fd, 4096); close(fd);
  int d = ((fn)q)();
  printf("file code: %d %d, mapped again %d, after munmap %d, same address %d\n", a, b, c, d, q == p);
  /* Code run, then unmapped: calling it again faults (a child, killed by SIGSEGV). */
  pid_t k = fork();
  if (k == 0) { munmap(q, 4096); ((fn)q)(); _exit(0); }
  int st; waitpid(k, &st, 0);
  printf("unmapped code called: %s %d\n", WIFSIGNALED(st) ? "signal" : "exit", WIFSIGNALED(st) ? WTERMSIG(st) : WEXITSTATUS(st));

  unsigned char *w = mmap(0, 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  memcpy(w, ret1, sizeof ret1); int e = ((fn)w)();
  w[1] = 7; int f = ((fn)w)();
  printf("anonymous code: %d, rewritten %d\n", e, f);

  long r = syscall(334, 0, 0, 0, 0);
  printf("rseq: %ld %s\n", r, r < 0 && errno == ENOSYS ? "ENOSYS" : "?");
  r = syscall(SYS_membarrier, 0, 0);
  printf("membarrier query: %s, private expedited registered %ld\n", r >= 0 && (r & 8) ? "has private expedited" : "?", syscall(SYS_membarrier, 16, 0));
  unlink("one.bin"); unlink("two.bin");
  return 0;
}
