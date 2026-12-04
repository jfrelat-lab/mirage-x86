/* strings.c -- glibc's string functions, which ld.so picks by CPUID (ifuncs): memcpy, memmove
 * (overlapping both ways), memset, memcmp, strlen, strchr, strrchr, strcmp, strncmp, strstr, memchr,
 * strcpy, strcat, strspn, strcasecmp, at every alignment and length up to past a page and past the
 * non-temporal threshold (the large-copy path with PREFETCH and MOVNTDQ). Each result goes into a
 * running checksum, printed with a few results in words. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <stdint.h>

static uint32_t sum = 2166136261u;
static void mix(uint64_t v) { for (int i = 0; i < 8; i++) { sum ^= (v >> (i * 8)) & 0xff; sum *= 16777619u; } }
static void mixb(const unsigned char *p, size_t n) { for (size_t i = 0; i < n; i++) { sum ^= p[i]; sum *= 16777619u; } }

int main(void) {
  enum { N = 1 << 17 };
  unsigned char *a = malloc(N + 64), *b = malloc(N + 64);
  for (int i = 0; i < N + 64; i++) { a[i] = (i * 7 + 3) & 0xff; b[i] = 0; }
  static const size_t lens[] = { 0, 1, 2, 3, 7, 8, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 257, 1000, 4095, 4096, 4097, 20000, 70000 };
  const int NL = sizeof lens / sizeof lens[0];
  for (int l = 0; l < NL; l++)
    for (int sa = 0; sa < 16; sa += 7)
      for (int da = 0; da < 16; da += 5) {
        size_t n = lens[l];
        memset(b, 0xee, n + 40);
        memcpy(b + da, a + sa, n);
        mix(n); mix(b[da] | (b[da + n] << 8)); if (n) mix(b[da + n - 1]);
        mix(memcmp(b + da, a + sa, n) == 0);
      }
  mixb(b, 2048);
  printf("memcpy: %08x\n", sum);
  for (int l = 0; l < NL; l++) {
    size_t n = lens[l] > 100000 ? 100000 : lens[l];
    memcpy(b, a, n + 32);
    memmove(b + 5, b, n); mix(b[5]); if (n) mix(b[4 + n]);
    memmove(b, b + 9, n); mix(b[0]); if (n) mix(b[n - 1]);
  }
  printf("memmove: %08x\n", sum);
  for (int l = 0; l < NL; l++) { size_t n = lens[l]; memset(b + 3, l, n); mix(b[2]); mix(b[3 + n]); if (n) mix(b[2 + n]); }
  printf("memset: %08x\n", sum);
  for (int l = 0; l < NL; l++) {
    size_t n = lens[l];
    memcpy(b, a, n + 1);
    if (n) { b[n - 1] ^= 1; int r = memcmp(a, b, n); mix(r < 0 ? 1 : r > 0 ? 2 : 0); b[n - 1] ^= 1; }
    mix(memcmp(a, b, n));
  }
  printf("memcmp: %08x\n", sum);
  char *s = malloc(N + 64);
  for (int l = 0; l < NL; l++)
    for (int al = 0; al < 16; al += 5) {
      size_t n = lens[l];
      for (size_t i = 0; i < n; i++) s[al + i] = 'a' + (i * 13 % 26);
      s[al + n] = 0;
      mix(strlen(s + al)); mix(strnlen(s + al, n / 2));
      char *p = strchr(s + al, 'z'); mix(p ? p - s : 0);
      p = strrchr(s + al, 'a'); mix(p ? p - s : 0);
      p = memchr(s + al, 'q', n); mix(p ? p - s : 0);
      p = strchr(s + al, 0); mix(p - s);
    }
  printf("strlen strchr memchr: %08x\n", sum);
  char x[300], y[300];
  for (int n = 0; n < 280; n += 7) {
    for (int i = 0; i < n; i++) x[i] = y[i] = 'A' + i % 50;
    x[n] = y[n] = 0;
    mix(strcmp(x, y) == 0);
    if (n) { y[n - 1]++; mix(strcmp(x, y) < 0); mix(strncmp(x, y, n - 1) == 0); mix(strcasecmp(x, y) < 0); y[n - 1]--; }
  }
  printf("strcmp: %08x\n", sum);
  const char *hay = "the quick brown fox jumps over the lazy dog, the end";
  printf("strstr: %s | %s | %s\n", strstr(hay, "lazy"), strstr(hay, "the end"), strstr(hay, "cat") ? "found" : "null");
  printf("strspn: %zu %zu, strpbrk: %s\n", strspn(hay, "the "), strcspn(hay, "xyz"), strpbrk(hay, "zq"));
  char d[64]; strcpy(d, "con"); strcat(d, "cat"); strncat(d, "enation!!", 6);
  printf("strcpy/strcat: %s, strdup: %s\n", d, strdup(d));
  printf("strcasecmp: %d %d, strtok:", strcasecmp("HeLLo", "hello"), strncasecmp("abcX", "ABCy", 3));
  char tk[] = "a,b,,c;d"; for (char *t = strtok(tk, ",;"); t; t = strtok(NULL, ",;")) printf(" %s", t);
  printf("\nstrerror: %s\n", strerror(2));
  return 0;
}
