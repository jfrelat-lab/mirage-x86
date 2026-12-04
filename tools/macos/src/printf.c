// printf: the printf family -- integers of every size and flag, strings, characters, floats in
// %f %e %g %a with their corners (rounding ties, huge and tiny values, inf, nan, -0), snprintf's
// truncation, sprintf, asprintf, vsnprintf through a va_list, %n, '*' widths, arguments on the stack.
#include <stdio.h>
#include <stdlib.h>
#include <stdarg.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>
#include <float.h>
#include <limits.h>
#include <sys/types.h>

static int my(char *buf, size_t n, const char *fmt, ...) {
  va_list ap; va_start(ap, fmt);
  int r = vsnprintf(buf, n, fmt, ap);
  va_end(ap);
  return r;
}

static void vp(const char *fmt, ...) {
  va_list ap; va_start(ap, fmt);
  vprintf(fmt, ap);
  va_end(ap);
}

int main(void) {
  printf("[%d] [%i] [%5d] [%-5d] [%05d] [%+d] [% d] [%.3d] [%8.3d]\n", 42, -42, 42, 42, -42, 42, 42, 7, -7);
  printf("[%u] [%x] [%X] [%#x] [%#o] [%o] [%#X]\n", 4000000000u, 0xbeef, 0xbeef, 0xbeef, 8, 8, 0);
  printf("[%ld] [%lu] [%lld] [%llu] [%llx]\n", LONG_MIN, ULONG_MAX, LLONG_MIN, ULLONG_MAX, 0x123456789abcdefULL);
  printf("[%hhd] [%hhu] [%hd] [%hu] [%zd] [%zu] [%jd] [%td]\n", 300, 300, 70000, 70000, (ssize_t)-5, (size_t)5, (intmax_t)-9, (ptrdiff_t)-3);
  printf("[%s] [%10s] [%-10s] [%.2s] [%c] [%3c] [%%] [%s]\n", "abc", "right", "left", "truncate", 'x', 'y', (char *)"");
  printf("[%p] [%p]\n", (void *)0, (void *)0x1234);
  double v[] = {0.0, -0.0, 1.0, -1.5, 0.1, 2.5, 3.5, 0.125, 0.375, 1e-5, 123456.789, 1e15, 1e16, 1e22, 1e300, 5e-324, 2.2250738585072014e-308,
                DBL_MAX, 1.0 / 3, 2.0 / 3, 999999.5, 0.00001234, 9.9999999, 1e100, M_PI, -M_E};
  for (unsigned i = 0; i < sizeof v / sizeof *v; i++)
    printf("%.17g | %f | %.0f | %.3e | %e | %g | %.10g | %a | %G | %#g | %+.2f\n", v[i], v[i], v[i], v[i], v[i], v[i], v[i], v[i], v[i], v[i], v[i]);
  printf("%.60f\n%.40e\n%.0e %.1f %.2f %.1f\n", 0.1, 1.0 / 3, 25.0, 0.25, 1.005, 0.05);
  volatile double zero = 0.0;
  printf("[%f] [%F] [%e] [%g] [%5.1f] [%-8.2e|] [%08.3f] [%+08.2f]\n", INFINITY, -INFINITY, NAN, -NAN, 3.14159, 2.71828, -3.14159, 3.14159);
  printf("[%f] [%f] [%5.1f] [%-6f|] [%06f]\n", zero / zero, -(zero / zero), 1 / zero, -1 / zero, 1 / zero);
  printf("[%.3a] [%A] [%.0a] [%a] [%a] [%a] [%a]\n", 1.0, 255.5, 1.5, 0.1, -0.0, 5e-324, DBL_MAX);
  printf("[%.0f] [%.0f] [%.0f] [%.0f]\n", 0.5, 1.5, 2.5, -0.5);
  printf("[%10.4f] [%-10.4f|] [%.15g] [%.20f]\n", 3.14159265358979, 2.5, 0.1 + 0.2, 0.3);
  printf("float %f %g\n", 1.1f, (double)3.3f);
  char buf[16];
  int r = snprintf(buf, sizeof buf, "%s-%d-%s", "truncated", 123456, "output");
  printf("snprintf %d [%s]\n", r, buf);
  r = snprintf(NULL, 0, "%d", 1234567);
  printf("snprintf(NULL) %d\n", r);
  r = my(buf, 8, "%d %s", 99, "xyzzy");
  printf("vsnprintf %d [%s]\n", r, buf);
  vp("vprintf %d %.1f %s %d %d %d %d %.2f %.2f %.2f %.2f %.2f %.2f %.2f %.2f\n", 1, 2.5, "three", 4, 5, 6, 7, 8.0, 9.0, 10.0, 11.0, 12.0, 13.0, 14.0, 15.0);
  char big[100];
  r = sprintf(big, "%08.3f|%x|%c%c", 3.14159, 255, 'o', 'k');
  printf("sprintf %d [%s]\n", r, big);
  char *a = NULL;
  r = asprintf(&a, "%s %d %.2f", "asprintf", 7, 2.5);
  printf("asprintf %d [%s]\n", r, a);
  free(a);
  int n1 = 0, n2 = 0;
  printf("abc%nxyz%n\n", &n1, &n2);
  printf("%%n %d %d\n", n1, n2);
  printf("[%*d] [%-*d] [%.*f] [%*.*s]\n", 6, 1, 6, 2, 3, 3.14159, 5, 2, "abcdef");
  printf("many %d %d %d %d %d %d %d %d %f %f %f %f %f %f %f %f %f %f %d\n", 1, 2, 3, 4, 5, 6, 7, 8, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 9);
  fprintf(stdout, "fprintf %s\n", "stdout");
  fprintf(stderr, "this goes to stderr\n");
  return 0;
}
