// malloc: musl's mallocng under churn -- brk and mmap, small and large, freed out of order.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static unsigned x = 12345;
static unsigned rnd(void) { x ^= x << 13; x ^= x >> 17; x ^= x << 5; return x; }
int main(void) {
  enum { N = 2000 };
  static unsigned char *p[N]; static size_t sz[N];
  unsigned long sum = 0;
  for (int round = 0; round < 20; round++) {
    for (int i = 0; i < N; i++) {
      if (p[i] && (rnd() & 1)) {
        for (size_t k = 0; k < sz[i]; k += 97) if (p[i][k] != (unsigned char)(i + k)) { printf("corrupt %d\n", i); return 1; }
        free(p[i]); p[i] = 0;
      } else if (!p[i]) {
        size_t n = (rnd() % 50 == 0) ? 100000 + rnd() % 300000 : 1 + rnd() % 2000;
        p[i] = malloc(n); sz[i] = n;
        if (!p[i]) { printf("malloc failed\n"); return 1; }
        for (size_t k = 0; k < n; k += 97) p[i][k] = (unsigned char)(i + k);
        sum += n;
      }
    }
  }
  char *r = malloc(10); r = realloc(r, 100000); strcpy(r, "realloc kept"); r = realloc(r, 20); puts(r); free(r);
  int *z = calloc(1000, sizeof *z); long t = 0; for (int i = 0; i < 1000; i++) t += z[i]; free(z);
  for (int i = 0; i < N; i++) free(p[i]);
  printf("allocated %lu bytes, calloc sum %ld\n", sum, t);
  return 0;
}
