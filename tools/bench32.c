/* bench32.c -- the C program of tools/bench32.mjs: what compiled 32-bit code does most, each part a checksum.
 * Integer arithmetic with divisions, a string scanner, pointers and calls, 64-bit arithmetic on a 32-bit CPU,
 * a sort through a function pointer, doubles on the x87 and floats on SSE. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <math.h>

typedef struct node { struct node *l, *r; int key; } node;
static uint32_t seed = 12345;
static uint32_t rnd(void) { return seed = seed * 1103515245u + 12345u; }

static uint32_t divisions(int n) {
  uint32_t s = 0; int32_t a = 1234567;
  for (int i = 1; i < n; i++) { s += (rnd() >> 3) % i; a = a / 3 + (int32_t)rnd() / (i | 1); s ^= a % 1000; }
  return s;
}
static uint32_t scanner(const char *t, int rounds) {
  uint32_t words = 0, digits = 0, h = 5381;
  while (rounds--) for (const char *p = t; *p; p++) {
    if (*p == ' ' || *p == '\n') words++;
    else if (*p >= '0' && *p <= '9') digits += *p - '0';
    else if (*p == '\\' && p[1]) p++;
    h = h * 33 ^ (unsigned char)*p;
  }
  return words * 31 + digits + h;
}
static node *insert(node *t, node *e) { if (!t) return e; if (e->key < t->key) t->l = insert(t->l, e); else t->r = insert(t->r, e); return t; }
static int depth(node *t) { if (!t) return 0; int a = depth(t->l), b = depth(t->r); return 1 + (a > b ? a : b); }
static uint32_t trees(int n) {
  uint32_t s = 0; node *pool = calloc(n, sizeof *pool);
  for (int k = 0; k < 6; k++) { node *t = 0; memset(pool, 0, n * sizeof *pool); for (int i = 0; i < n; i++) { pool[i].key = rnd() >> 4; t = insert(t, &pool[i]); } s = s * 7 + depth(t); }
  free(pool); return s;
}
static uint64_t wide(int n) { uint64_t x = 0x9e3779b97f4a7c15ull, s = 0; for (int i = 0; i < n; i++) { x ^= x << 13; x ^= x >> 7; x ^= x << 17; s += x * 31 + (x >> (i & 31)); } return s; }
static int cmp(const void *a, const void *b) { int x = *(const int *)a, y = *(const int *)b; return x < y ? -1 : x > y; }
static uint32_t sorting(int n) { int *v = malloc(n * sizeof *v); for (int i = 0; i < n; i++) v[i] = rnd(); qsort(v, n, sizeof *v, cmp); uint32_t s = 0; for (int i = 0; i < n; i += 97) s = s * 3 + v[i]; free(v); return s; }
__attribute__((target("fpmath=387"))) static double x87(int n) {
  static double a[64][64], b[64][64], c[64][64]; double s = 0;
  for (int i = 0; i < 64; i++) for (int j = 0; j < 64; j++) { a[i][j] = i + j * 0.5; b[i][j] = i - j * 0.25; }
  while (n--) for (int i = 0; i < 64; i++) for (int j = 0; j < 64; j++) { double t = 0; for (int k = 0; k < 64; k++) t += a[i][k] * b[k][j]; c[i][j] = t; s += t; }
  return s;
}
__attribute__((target("sse2,fpmath=sse"), optimize("O3"))) static float sse(int n) {
  static float x[1024], y[1024]; float s = 0;
  for (int i = 0; i < 1024; i++) { x[i] = i * 0.001f; y[i] = 1.0f; }
  for (int k = 0; k < n; k++) for (int i = 0; i < 1024; i++) y[i] = y[i] * 0.999f + x[i];
  for (int i = 0; i < 1024; i++) s += y[i] > 3.0f ? sqrtf(y[i]) : y[i];
  return s;
}

int main(int argc, char **argv) {
  static char text[8192]; const char *only = argc > 1 ? argv[1] : "";
  setvbuf(stdout, 0, _IONBF, 0); puts("up");
  for (int i = 0; i < 8191; i++) text[i] = " etaoin 0123\\shr\nl"[rnd() >> 16 & 15];
#define PART(name, e) if (!*only || !strcmp(only, name)) { e; }
  PART("div", printf("%u\n", divisions(1500000)))
  PART("scan", printf("%u\n", scanner(text, 500)))
  PART("tree", printf("%u\n", trees(8000)))
  PART("wide", printf("%llu\n", (unsigned long long)wide(1200000)))
  PART("sort", printf("%u\n", sorting(150000)))
  PART("x87", printf("%.6f\n", x87(12)))
  PART("sse", printf("%.4f\n", sse(3000)))
  return 0;
}
