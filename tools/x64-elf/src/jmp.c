// jmp: setjmp/longjmp through nested frames, with values kept across the jump.
#include <stdio.h>
#include <setjmp.h>
static jmp_buf env;
static int depth;
static void dive(int n) { depth = n; if (n == 5) longjmp(env, n * 10); dive(n + 1); }
int main(void) {
  volatile int tries = 0;
  int r = setjmp(env);
  printf("setjmp returned %d (try %d)\n", r, tries);
  if (tries++ < 3) dive(1);
  static jmp_buf e2; volatile long kept = 0x123456789abcL;
  int r2 = setjmp(e2);
  if (!r2) { kept++; longjmp(e2, 0); }
  printf("longjmp(0) returned %d; depth %d kept %lx\n", r2, depth, kept);
  return 3;
}
