// strings: string.h and its kin -- lengths, copies, compares, searches, tokens, case, memory
// functions at odd sizes, character classes (ctype's table: _DefaultRuneLocale), conversions
// (strtol, strtoul, strtoll, strtod, atoi, atof) with their end pointers and errno.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>
#include <errno.h>
#include <limits.h>

static void show(const char *what, const char *s) { printf("%-10s [%s]\n", what, s ? s : "(null)"); }

int main(void) {
  char buf[256], b2[64];
  printf("strlen %zu %zu\n", strlen(""), strlen("hello, world"));
  strcpy(buf, "abc"); strcat(buf, "def"); strncat(buf, "ghijkl", 3);
  show("strcat", buf);
  memset(b2, 'z', sizeof b2); strncpy(b2, "ab", 5);
  printf("strncpy %d %d %d %c\n", b2[1], b2[2], b2[4], b2[5]);
  strlcpy(b2, "a long string", 6); show("strlcpy", b2);
  printf("strlcat %zu ", strlcat(b2, "xyz", 8)); show("", b2);
  printf("strcmp %d %d %d strncmp %d %d\n", strcmp("abc", "abd") < 0, strcmp("b", "a") > 0, strcmp("same", "same"), strncmp("abcx", "abcy", 3), strncmp("a", "b", 1) < 0);
  printf("strcasecmp %d %d strncasecmp %d\n", strcasecmp("HeLLo", "hello"), strcasecmp("a", "B") < 0, strncasecmp("ABCd", "abce", 3));
  const char *s = "the quick brown fox jumps over the lazy dog";
  show("strchr", strchr(s, 'q')); show("strrchr", strrchr(s, 'o')); show("strchr 0", strchr(s, 0) == s + strlen(s) ? "end" : "?");
  show("strstr", strstr(s, "fox")); show("strstr no", strstr(s, "cat")); show("strstr \"\"", strstr(s, "") == s ? "same" : "?");
  show("strpbrk", strpbrk(s, "xyz"));
  printf("strspn %zu strcspn %zu\n", strspn("aaabbbccc", "ab"), strcspn("hello world", " "));
  char *d = strdup("duplicate me"); show("strdup", d); free(d);
  d = strndup("duplicate me", 4); show("strndup", d); free(d);
  strcpy(buf, "a,b,,c;d");
  for (char *t = strtok(buf, ",;"); t; t = strtok(NULL, ",;")) printf("tok [%s] ", t);
  printf("\n");
  strcpy(buf, "x=1&y=2&z=3");
  char *save, *tk;
  for (tk = strtok_r(buf, "&", &save); tk; tk = strtok_r(NULL, "&", &save)) printf("tok_r [%s] ", tk);
  printf("\n");
  strcpy(buf, "one two");
  char *sp = buf, *w;
  while ((w = strsep(&sp, " "))) printf("strsep [%s] ", w);
  printf("\n");
  unsigned char m[300], m2[300];
  for (int i = 0; i < 300; i++) m[i] = i * 7;
  memcpy(m2, m, 300);
  printf("memcmp %d ", memcmp(m, m2, 300));
  m2[299]++;
  printf("%d %d\n", memcmp(m, m2, 300) < 0, memcmp(m, m2, 299));
  memmove(m + 1, m, 100); printf("memmove %d %d %d\n", m[0], m[1], m[100]);
  memmove(m, m + 5, 100); printf("memmove back %d %d\n", m[0], m[99]);
  printf("memchr %d\n", (int)((unsigned char *)memchr(m2, m2[77], 300) - m2));
  memset(m, 0xab, 257); printf("memset %x %x %x\n", m[0], m[256], m[257]);
  bzero(m, 10); printf("bzero %d %d\n", m[9], m[10]);
  for (int c = 0; c < 128; c++) {
    int cl = (isalpha(c) ? 1 : 0) | (isdigit(c) ? 2 : 0) | (isspace(c) ? 4 : 0) | (isupper(c) ? 8 : 0) | (islower(c) ? 16 : 0) |
             (ispunct(c) ? 32 : 0) | (isxdigit(c) ? 64 : 0) | (isprint(c) ? 128 : 0) | (iscntrl(c) ? 256 : 0) | (isalnum(c) ? 512 : 0) | (isgraph(c) ? 1024 : 0);
    printf("%x%c", cl, c % 16 == 15 ? '\n' : ' ');
  }
  for (const char *p = "Hello, World 123!"; *p; p++) putchar(toupper(*p));
  putchar(' ');
  for (const char *p = "Hello, World 123!"; *p; p++) putchar(tolower(*p));
  putchar('\n');
  char *end;
  const char *nums[] = {"123", "  -456xyz", "0x1F", "0777", "+12", "99999999999999999999", "-99999999999999999999", "abc", "2147483648"};
  for (unsigned i = 0; i < sizeof nums / sizeof *nums; i++) {
    errno = 0;
    long v = strtol(nums[i], &end, 0);
    int e1 = errno; errno = 0;
    unsigned long u = strtoul(nums[i], NULL, 10);
    int e2 = errno; errno = 0;
    long long ll = strtoll(nums[i], NULL, 16);
    printf("[%s] strtol %ld end+%d errno %d | strtoul %lu errno %d | strtoll16 %lld errno %d | atoi %d\n", nums[i], v, (int)(end - nums[i]), e1, u, e2, ll, errno, atoi(nums[i]));
  }
  printf("strtol base 2 %ld base 36 %ld\n", strtol("101101", NULL, 2), strtol("zz", NULL, 36));
  const char *fl[] = {"3.14159", "  -2.5e10rest", "1e400", "1e-400", "0x1.8p3", "inf", "-INFINITY", "nan", ".5", "5.", "abc", "4.9406564584124654e-324", "0.1"};
  for (unsigned i = 0; i < sizeof fl / sizeof *fl; i++) {
    errno = 0;
    double v = strtod(fl[i], &end);
    printf("strtod [%s] %.17g end+%d errno %d\n", fl[i], v, (int)(end - fl[i]), errno);
  }
  printf("strtof %.9g atof %.17g atol %ld atoll %lld\n", strtof("0.1", NULL), atof("2.5e-3"), atol("-77"), atoll("123456789012"));
  for (int e = 0; e < 108; e++) printf("%d %s\n", e, strerror(e));
  printf("unknown: %s\n", strerror(4242));
  return 0;
}
