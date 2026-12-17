/* bench.c -- tools/bench64.mjs's C program for macOS: integers, doubles, memory, strings, calls by pointer, qsort. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct node { struct node *l, *r; uint32_t key, n; };
static struct node *insert(struct node *t, uint32_t k) {
  if (!t) { t = calloc(1, sizeof *t); t->key = k; t->n = 1; return t; }
  if (k < t->key) t->l = insert(t->l, k); else if (k > t->key) t->r = insert(t->r, k); else t->n++;
  return t;
}
static unsigned depth(const struct node *t) { if (!t) return 0; unsigned a = depth(t->l), b = depth(t->r); return 1 + (a > b ? a : b); }
static int cmp(const void *a, const void *b) { uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b; return (x > y) - (x < y); }
static uint32_t seed = 12345;
static uint32_t rnd(void) { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; return seed; }

int main(void) {
  puts("up"); fflush(stdout);
  enum { N = 120, M = 100000 };
  static double a[N][N], b[N][N], c[N][N];
  for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) { a[i][j] = i + j * 0.5; b[i][j] = i - j * 0.25; }
  for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) { double s = 0; for (int k = 0; k < N; k++) s += a[i][k] * b[k][j]; c[i][j] = s; }
  double tr = 0; for (int i = 0; i < N; i++) tr += sqrt(fabs(c[i][i]));
  static uint32_t v[M]; for (int i = 0; i < M; i++) v[i] = rnd();
  qsort(v, M, sizeof *v, cmp);
  uint64_t h = 14695981039346656037ULL; for (int r = 0; r < 4; r++) for (size_t i = 0; i < sizeof v; i++) h = (h ^ ((unsigned char *)v)[i]) * 1099511628211ULL;
  struct node *t = 0; for (int i = 0; i < 40000; i++) t = insert(t, rnd() % 20011);
  static char s[1 << 16]; size_t n = 0; for (int i = 0; n < sizeof s - 16; i++) n += (size_t)snprintf(s + n, 16, "%d,", i * 7);
  int words = 0; for (char *p = s; (p = strchr(p, ',')); p++) words++;
  printf("%.6f %u %u %016llx %u %d %zu\n", tr, v[0], v[M - 1], (unsigned long long)h, depth(t), words, strlen(s));
  return 0;
}
