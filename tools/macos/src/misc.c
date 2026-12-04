// misc: qsort and bsearch with the program's comparison function, atexit's order (and the buffer
// flushed after it), the time functions (time, gettimeofday, clock_gettime, mach_absolute_time,
// gmtime, localtime under TZ=UTC, mktime, strftime, difftime), errno across calls, rand, abs/div,
// a constructor run before main, setjmp/longjmp, and a large stack frame (___chkstk_darwin).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <time.h>
#include <setjmp.h>
#include <unistd.h>
#include <sys/time.h>
#include <mach/mach_time.h>

static int ctor_ran;
__attribute__((constructor)) static void early(void) { ctor_ran = 40 + 2 * (getpid() > 0); printf("constructor runs first\n"); }

// Pointers in data: rebased at load (a slid image).
static const char *const greek[] = {"alpha", "beta", "gamma"};
static int (*const pick[])(int) = {abs, NULL};

static int ncmp;   /* comparisons made: the algorithm itself, visible */
static int cmpint(const void *a, const void *b) { ncmp++; int x = *(const int *)a, y = *(const int *)b; return (x > y) - (x < y); }
struct rec { char name[8]; int key; };
static int cmpkey(const void *a, const void *b) { return ((const struct rec *)a)->key - ((const struct rec *)b)->key; }
static int cmprec(const void *a, const void *b) { return strcmp(((const struct rec *)a)->name, ((const struct rec *)b)->name); }

static void bye1(void) { printf("atexit 1 (last)\n"); }
static void bye2(void) { printf("atexit 2 (first)\n"); }

static jmp_buf jb;
static void deep(int n) { if (n == 0) longjmp(jb, 99); deep(n - 1); }

static int bigframe(int n) {
  volatile char big[100000];
  for (int i = 0; i < 100000; i += 4096) big[i] = (char)(i + n);
  return big[4096 * 3] + big[0];
}

int main(void) {
  printf("constructor %d\n", ctor_ran);
  volatile int ix = 0;
  printf("rebased %s %s %s %d\n", greek[ix], greek[ix + 1], greek[ix + 2], pick[ix](-3));
  atexit(bye1);
  atexit(bye2);
  int a[1000];
  unsigned s = 1;
  for (int i = 0; i < 1000; i++) { s = s * 1664525 + 1013904223; a[i] = (int)(s >> 12) % 10000 - 5000; }
  qsort(a, 1000, sizeof(int), cmpint);
  int ok = 1;
  for (int i = 1; i < 1000; i++) if (a[i - 1] > a[i]) ok = 0;
  printf("qsort sorted %d: %d %d %d %d\n", ok, a[0], a[1], a[500], a[999]);
  int key = a[700];
  int *hit = bsearch(&key, a, 1000, sizeof(int), cmpint);
  printf("bsearch %d\n", hit && *hit == key);
  key = 99999;
  printf("bsearch missing %p\n", bsearch(&key, a, 1000, sizeof(int), cmpint));
  struct rec r[] = {{"pear", 1}, {"apple", 2}, {"fig", 3}, {"kiwi", 4}, {"banana", 5}};
  qsort(r, 5, sizeof r[0], cmprec);
  for (int i = 0; i < 5; i++) printf("%s:%d ", r[i].name, r[i].key);
  printf("\n");
  // Equal keys: which of them comes first is the algorithm's own (not stable), so this locks Apple's qsort.
  for (int n = 3; n <= 60; n += 19) {
    struct rec t[60];
    for (int i = 0; i < n; i++) { t[i].key = (i * 7 + 3) % 4; snprintf(t[i].name, sizeof t[i].name, "%d", i); }
    qsort(t, n, sizeof t[0], cmpkey);
    for (int i = 0; i < n; i++) printf("%s%c", t[i].name, i == n - 1 ? '\n' : ' ');
  }
  {
    // In order, ties included: a partition without exchanges (the old FreeBSD switch to insertion sort, or not).
    struct rec t[45];
    for (int i = 0; i < 45; i++) { t[i].key = i / 6; snprintf(t[i].name, sizeof t[i].name, "%d", i); }
    qsort(t, 45, sizeof t[0], cmpkey);
    for (int i = 0; i < 45; i++) printf("%s%c", t[i].name, i == 44 ? '\n' : ' ');
  }
  {
    int already[50];
    for (int i = 0; i < 50; i++) already[i] = i / 3;
    qsort(already, 50, sizeof(int), cmpint);
    int c0 = ncmp;
    for (int i = 0; i < 50; i++) already[i] = i;
    qsort(already, 50, sizeof(int), cmpint);
    printf("sorted input %d %d, comparisons %d then %d\n", already[0], already[49], c0, ncmp - c0);
  }
  time_t now = time(NULL);
  printf("time after 2020: %d\n", now > 1577836800);
  struct timeval tv; gettimeofday(&tv, NULL);
  printf("gettimeofday close to time: %d usec ok %d\n", tv.tv_sec - now <= 1, tv.tv_usec >= 0 && tv.tv_usec < 1000000);
  struct timespec t1, t2;
  clock_gettime(CLOCK_MONOTONIC, &t1);
  uint64_t m1 = mach_absolute_time();
  volatile double acc = 0; for (int i = 0; i < 100000; i++) acc += i;
  clock_gettime(CLOCK_MONOTONIC, &t2);
  uint64_t m2 = mach_absolute_time();
  printf("monotonic moves forward: %d %d\n", (t2.tv_sec > t1.tv_sec) || (t2.tv_sec == t1.tv_sec && t2.tv_nsec >= t1.tv_nsec), m2 >= m1);
  mach_timebase_info_data_t tb; mach_timebase_info(&tb);
  printf("timebase nonzero %d\n", tb.numer > 0 && tb.denom > 0);
  time_t fixed = 1700000000;
  struct tm *g = gmtime(&fixed);
  printf("gmtime %d-%02d-%02d %02d:%02d:%02d wday %d yday %d\n", g->tm_year + 1900, g->tm_mon + 1, g->tm_mday, g->tm_hour, g->tm_min, g->tm_sec, g->tm_wday, g->tm_yday);
  char tbuf[128];
  strftime(tbuf, sizeof tbuf, "%Y-%m-%d %H:%M:%S %a %b %j %A %B %y %e %p %I %%", g);
  printf("strftime [%s]\n", tbuf);
  struct tm *l = localtime(&fixed);
  printf("localtime %d:%02d zone %s gmtoff %ld\n", l->tm_hour, l->tm_min, l->tm_zone, l->tm_gmtoff);
  struct tm mk = {0}; mk.tm_year = 99; mk.tm_mon = 11; mk.tm_mday = 31; mk.tm_hour = 23; mk.tm_min = 59; mk.tm_sec = 60;
  time_t t = mktime(&mk);
  printf("mktime %ld normalised %d-%d-%d %d:%d:%d wday %d\n", (long)t, mk.tm_year + 1900, mk.tm_mon + 1, mk.tm_mday, mk.tm_hour, mk.tm_min, mk.tm_sec, mk.tm_wday);
  printf("timegm %ld\n", (long)timegm(g));
  printf("difftime %.1f\n", difftime(fixed + 90, fixed));
  printf("asctime %s", asctime(g));
  errno = 0;
  close(-1);
  printf("errno after close(-1): %d\n", errno);
  errno = 0;
  printf("errno reset: %d\n", errno);
  srand(7); int r1 = rand(); srand(7);
  printf("rand repeats: %d\n", r1 == rand());
  printf("abs %d labs %ld llabs %lld div %d %d\n", abs(-5), labs(-6L), llabs(-7LL), div(17, 5).quot, div(17, 5).rem);
  int v = setjmp(jb);
  if (v == 0) { deep(20); printf("not here\n"); }
  printf("longjmp %d\n", v);
  printf("bigframe %d\n", bigframe(1));
  printf("pid positive %d\n", getpid() > 0);
  printf("buffered, flushed by exit");
  return 5;
}
