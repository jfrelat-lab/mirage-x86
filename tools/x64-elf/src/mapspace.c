/* Address space taken and given back for long: 12 GB of reservations in all, two pages kept for each, and nothing of
 * the program's touched -- mmap's addresses went ever upwards, over the stack. And MAP_FIXED_NOREPLACE. */
#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>

#define N 96
int main(void) {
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
  return 0;
}
