/* stdio.c -- glibc's stdio and formatting: printf's conversions (integers, floats, %a, widths,
 * positional arguments), snprintf's truncation, a file written with fprintf and fwrite, read back with
 * fgets, fscanf, getline, fread, fseek and ftell, ungetc, a tmpfile, setvbuf, strtod and strtol, and
 * strftime of a fixed time in UTC. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <inttypes.h>

int main(void) {
  printf("[%d] [%5d] [%-5d] [%05d] [%+d] [%x] [%#o] [%lld] [%ju] [%zu]\n", 42, 42, 42, 42, 42, 255, 8, -1234567890123LL, (uintmax_t)UINT64_MAX, sizeof(long));
  printf("[%f] [%.2f] [%e] [%g] [%g] [%a] [%10.3e] [%-8.1f]\n", 3.14159, 2.675, 1e-10, 1e20, 0.0001, 1.0, 6.02214076e23, -0.05);
  printf("[%s] [%.3s] [%10s] [%c] [%%]\n", "str", "abcdef", "right", 'X');
  printf("[%2$s %1$s]\n", "world", "hello");
  char buf[16];
  int n = snprintf(buf, sizeof buf, "%s-%d-%s", "truncated", 12345, "output");
  printf("snprintf: %d \"%s\"\n", n, buf);
  char *as; asprintf(&as, "%08.3f|%x", 3.5, 0xbeef); printf("asprintf: %s\n", as); free(as);

  FILE *f = fopen("data.txt", "w+");
  if (!f) { perror("fopen"); return 1; }
  setvbuf(f, NULL, _IOFBF, 64);
  for (int i = 0; i < 50; i++) fprintf(f, "line %d: %d %s\n", i, i * i, i % 2 ? "odd" : "even");
  fwrite("tail\n", 1, 5, f);
  printf("ftell after write: %ld\n", ftell(f));
  rewind(f);
  char line[64]; int a, b; char word[8];
  fgets(line, sizeof line, f); printf("fgets: %s", line);
  if (fscanf(f, "line %d: %d %7s\n", &a, &b, word) == 3) printf("fscanf: %d %d %s\n", a, b, word);
  int c = fgetc(f); ungetc(c, f); printf("ungetc: %c %c\n", c, fgetc(f));
  fseek(f, -5, SEEK_END); fgets(line, sizeof line, f); printf("seek end: %s", line);
  fseek(f, 0, SEEK_SET);
  char *lp = NULL; size_t cap = 0; ssize_t len; int lines = 0; long total = 0;
  while ((len = getline(&lp, &cap, f)) > 0) { lines++; total += len; }
  printf("getline: %d lines, %ld bytes, eof %d\n", lines, total, feof(f));
  free(lp); fclose(f);
  f = fopen("data.txt", "r"); char big[4096]; size_t got = fread(big, 1, sizeof big, f);
  printf("fread: %zu bytes, first %.6s\n", got, big); fclose(f);
  remove("data.txt");
  printf("fopen missing: %s\n", fopen("nope.txt", "r") ? "opened" : "null");

  FILE *t = tmpfile();
  if (t) { fputs("temporary", t); rewind(t); fgets(line, sizeof line, t); printf("tmpfile: %s\n", line); fclose(t); }
  else printf("tmpfile: null\n");

  char *end;
  printf("strtod: %.17g %.17g %g\n", strtod("0.1", NULL), strtod("1e308", NULL), strtod("12.5abc", &end));
  printf("strtod end: %s\n", end);
  printf("strtol: %ld %ld %lu\n", strtol("-0x7f", NULL, 16), strtol("0777", NULL, 0), strtoul("18446744073709551615", NULL, 10));
  printf("atoi: %d, atof: %g\n", atoi("  -42xyz"), atof("2.5e3"));

  time_t when = 1234567890;
  struct tm tm; gmtime_r(&when, &tm);
  char ts[64]; strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S %A %B %j", &tm);
  printf("strftime: %s\n", ts);
  printf("mktime round trip: %ld\n", (long)timegm(&tm));
  fprintf(stderr, "to stderr\n");
  return 0;
}
