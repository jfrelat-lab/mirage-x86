/* libm.c -- a program linked against libm.so.6, which ld.so finds beside libc: the double functions
 * (their SSE2 variants), printed to 17 digits. volatile keeps gcc from folding them. */
#include <stdio.h>
#include <math.h>

int main(void) {
  volatile double x = 0.7, y = 2.5, z = -3.75, big = 1e10;
  printf("sin %.17g cos %.17g tan %.17g\n", sin(x), cos(x), tan(x));
  printf("asin %.17g acos %.17g atan %.17g atan2 %.17g\n", asin(x), acos(x), atan(x), atan2(z, y));
  printf("exp %.17g log %.17g log10 %.17g log2 %.17g\n", exp(y), log(y), log10(big), log2(y));
  printf("pow %.17g sqrt %.17g cbrt %.17g hypot %.17g\n", pow(y, x), sqrt(y), cbrt(z), hypot(y, z));
  printf("sinh %.17g cosh %.17g tanh %.17g expm1 %.17g log1p %.17g\n", sinh(x), cosh(x), tanh(x), expm1(x), log1p(x));
  printf("floor %g ceil %g round %g trunc %g rint %g lround %ld fmod %g remainder %g\n", floor(z), ceil(z), round(z), trunc(z), rint(y), lround(y), fmod(big, 7.0), remainder(y, 2.0));
  printf("frexp %g ldexp %g modf %g fabs %g copysign %g nextafter %.17g\n", frexp(big, &(int){0}), ldexp(y, 10), modf(z, &(double){0}), fabs(z), copysign(y, z), nextafter(1.0, 2.0));
  printf("erf %.17g tgamma %.17g lgamma %.17g\n", erf(x), tgamma(y), lgamma(y));
  printf("sinf %.9g expf %.9g powf %.9g\n", sinf((float)x), expf((float)y), powf((float)y, 3.0f));
  printf("isnan %d isinf %d %g %g\n", isnan(sqrt(z)), isinf(exp(1000.0)), log(0.0), exp(-1000.0));
  return 0;
}
