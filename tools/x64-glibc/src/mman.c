// mman: anonymous memory given back with madvise(MADV_DONTNEED) reads as zeros afterwards (a private
// mapping: glibc's free and Go's scavenger count on it); advice that is only advice changes nothing; a PROT_READ mapping reads, and mprotect makes it writable.
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>

static int sum(const unsigned char *p, int n) { int s = 0; for (int i = 0; i < n; i++) s += p[i]; return s; }

int main(void) {
  unsigned char *p = mmap(0, 3 * 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  memset(p, 7, 3 * 4096);
  printf("before: %d\n", sum(p, 3 * 4096));
  printf("dontneed: %d", madvise(p + 4096, 4096, MADV_DONTNEED));
  printf(" -> %d %d %d\n", sum(p, 4096), sum(p + 4096, 4096), sum(p + 8192, 4096));
  p[4096] = 9;
  printf("written again: %d\n", sum(p + 4096, 4096));
  printf("willneed: %d -> %d\n", madvise(p, 4096, MADV_WILLNEED), sum(p, 4096));

  unsigned char *r = mmap(0, 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  printf("read-only reads: %d\n", sum(r, 4096));
  printf("mprotect: %d", mprotect(r, 4096, PROT_READ | PROT_WRITE));
  r[0] = 5;
  printf(" -> %d\n", sum(r, 4096));
  return 0;
}
