// malloc: malloc, free, calloc, realloc (growing, shrinking, NULL, moving the contents), posix_memalign,
// a pseudo-random stress with checksums, and many small blocks freed in another order.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

static uint32_t seed = 12345;
static uint32_t rnd(void) { seed = seed * 1103515245u + 12345u; return seed >> 8; }

int main(void) {
  char *p = malloc(10);
  strcpy(p, "hello");
  p = realloc(p, 100000);
  printf("realloc kept: %s\n", p);
  p = realloc(p, 3);
  p[2] = 0;
  printf("shrunk: %s\n", p);
  free(p);
  int *z = calloc(1000, sizeof(int));
  int sum = 0;
  for (int i = 0; i < 1000; i++) sum += z[i];
  printf("calloc zero: %d, aligned 16: %d\n", sum, (int)((uintptr_t)z % 16 == 0));
  free(z);
  void *al = NULL;
  int r = posix_memalign(&al, 4096, 1000);
  printf("posix_memalign %d aligned %d\n", r, (int)((uintptr_t)al % 4096 == 0));
  free(al);
  char *q = realloc(NULL, 50);
  memset(q, 'q', 49); q[49] = 0;
  printf("realloc(NULL) %zu\n", strlen(q));
  free(q);
  free(NULL);
  enum { N = 2000 };
  static unsigned char *blk[N];
  static size_t len[N];
  static unsigned char val[N];
  unsigned long check = 0;
  for (int round = 0; round < 8000; round++) {
    int i = rnd() % N;
    if (blk[i]) {
      for (size_t k = 0; k < len[i]; k += 61) if (blk[i][k] != val[i] || blk[i][len[i] - 1] != val[i]) { printf("corrupt block %d\n", i); return 1; }
      check += len[i] * val[i];
      if (rnd() % 3 == 0) {
        size_t nl = rnd() % 5000 + 1;
        blk[i] = realloc(blk[i], nl);
        if (nl > len[i]) memset(blk[i] + len[i], val[i], nl - len[i]);
        len[i] = nl;
      } else { free(blk[i]); blk[i] = NULL; }
    } else {
      len[i] = rnd() % (rnd() % 10 == 0 ? 400000 : 300) + 1;
      val[i] = rnd() & 0xff;
      blk[i] = malloc(len[i]);
      if ((uintptr_t)blk[i] % 16) { printf("misaligned\n"); return 1; }
      memset(blk[i], val[i], len[i]);
    }
  }
  for (int i = 0; i < N; i++) free(blk[i]);
  printf("stress checksum %lu\n", check);
  static void *small[10000];
  for (int i = 0; i < 10000; i++) { small[i] = malloc(i % 64 + 1); memset(small[i], i, i % 64 + 1); }
  for (int i = 0; i < 10000; i += 2) free(small[i]);
  for (int i = 1; i < 10000; i += 2) { if (((unsigned char *)small[i])[0] != (unsigned char)i) { printf("bad\n"); return 1; } free(small[i]); }
  printf("small blocks ok\n");
  return 0;
}
