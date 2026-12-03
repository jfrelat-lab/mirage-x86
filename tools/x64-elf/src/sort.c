// sort: qsort and the string functions (musl's x86-64 memcpy/memset are assembly).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>
static int cmpi(const void *a, const void *b) { int x = *(const int *)a, y = *(const int *)b; return (x > y) - (x < y); }
static int cmps(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }
int main(void) {
  static int v[5000]; unsigned s = 7;
  for (int i = 0; i < 5000; i++) { s = s * 1103515245 + 12345; v[i] = (int)(s >> 8) - (1 << 22); }
  qsort(v, 5000, sizeof *v, cmpi);
  long chk = 0; for (int i = 0; i < 5000; i++) { chk = chk * 31 + v[i]; if (i && v[i - 1] > v[i]) { puts("unsorted"); return 1; } }
  printf("min %d max %d chk %ld\n", v[0], v[4999], chk);
  char *w[] = { "pear", "apple", "fig", "banana", "kiwi", "cherry", "date", "apple pie" };
  qsort(w, 8, sizeof *w, cmps);
  for (int i = 0; i < 8; i++) printf("%s%c", w[i], i < 7 ? ',' : '\n');
  char buf[200], tok[] = "a,b,,c;d";
  strcpy(buf, "Hello"); strcat(buf, ", World"); printf("%s len %zu\n", buf, strlen(buf));
  printf("strchr %s strrchr %s strstr %s\n", strchr(buf, 'o'), strrchr(buf, 'o'), strstr(buf, "Wor"));
  printf("strncmp %d memcmp %d strcasecmp %d\n", strncmp("abc", "abd", 2), memcmp("abc", "abd", 3) < 0, strcasecmp("HeLLo", "hello"));
  for (char *t = strtok(tok, ",;"); t; t = strtok(0, ",;")) printf("[%s]", t);
  putchar('\n');
  static char big[4096 + 33]; memset(big, 'x', sizeof big); memcpy(big + 3, "inside", 6); memmove(big + 1, big + 3, 4000); big[40] = 0;
  printf("%s %zu\n", big + 1, strspn(big, "x"));
  for (char *p = buf; *p; p++) *p = toupper((unsigned char)*p);
  printf("%s %d %ld %lu\n", buf, atoi("-123"), strtol("0x7fffffffffff", 0, 16), strtoul("18446744073709551615", 0, 10));
  char out[64]; snprintf(out, sizeof out, "%08x|%-5s|%5.2s|%+d|%lld", 0xbeef, "ab", "xyz", 7, -9000000000LL); puts(out);
  return 0;
}
