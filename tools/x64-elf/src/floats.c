// floats: printf and strtod of doubles. The arithmetic is SSE2; musl's printf formats through
// long double, which is the x87 on x86-64.
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
int main(void) {
  volatile double a = 1.0 / 3.0, b = 2.5e-310, c = 6.02214076e23, d = -0.0, z = 0.0;
  printf("%f %.17g %e %g\n", a, a, c, b);
  printf("%.3f %a %g %g\n", d, a, 1e100, 123456789.0);
  printf("%.0f %.0f %.0f %.1f\n", 0.5, 1.5, 2.5, 0.05);
  printf("%g %g %f %.10f\n", 1.0 / z, -1.0 / z, z / z, (double)0.1f);
  printf("%.20f\n", 0.1);
  double s = 0; for (int i = 1; i <= 1000; i++) s += 1.0 / ((double)i * i);
  printf("basel %.15f sqrt %.15f\n", s, sqrt(s * 6));
  const char *in[] = { "3.14159", "1e-5", "-2.5e+300", "0x1.8p1", "inf", "nan", "4.9e-324", "123abc" };
  for (int i = 0; i < 8; i++) { char *e; double v = strtod(in[i], &e); printf("strtod(%s) = %.17g rest '%s'\n", in[i], v, e); }
  volatile float f = 16777217.0f; volatile double big = 1e18, neg = -2.7, three = 3e9;
  printf("%.1f %ld %d %u\n", f, (long)big, (int)neg, (unsigned)three);
  volatile long double third = 1.0L / 3;
  printf("%Lf %.25Lg\n", third, third * 2);
  return 0;
}
