// faults: what a handler is told of a fault (SA_SIGINFO): the signal, si_code and si_addr for a read of
// nothing (SEGV_MAPERR), a write to a read-only page (SEGV_ACCERR), an integer division by zero
// (FPE_INTDIV), an undefined instruction (ILL_ILLOPN); then back by siglongjmp, and again on the
// alternate stack (SA_ONSTACK).
#include <setjmp.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>

static sigjmp_buf back;
static volatile int sig, code, onalt;
static void *volatile addr;
static char *altbase;

static void on_fault(int s, siginfo_t *si, void *uc) {
  (void)uc;
  char here;
  sig = s; code = si->si_code; addr = si->si_addr;
  onalt = &here >= altbase && &here < altbase + SIGSTKSZ * 4;
  siglongjmp(back, 1);
}

static volatile long zero = 0, sink;

static void report(const char *what, void *want) {
  printf("%s: sig %d code %d addr %s alt %d\n", what, sig, code, addr == want ? "right" : "other", onalt);
}

static void all(void) {
  char *ro = mmap(0, 4096, PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  volatile int *none = (volatile int *)0x10;
  if (!sigsetjmp(back, 1)) { sink = *none; puts("read nothing: no fault"); } else report("read nothing", (void *)none);
  if (!sigsetjmp(back, 1)) { ro[8] = 1; puts("write read-only: no fault"); } else report("write read-only", ro + 8);
  if (!sigsetjmp(back, 1)) { sink = 7 / zero; puts("divide: no fault"); } else report("divide by zero", addr);
  if (!sigsetjmp(back, 1)) { __asm__ volatile("ud2"); puts("ud2: no fault"); } else report("ud2", addr);
  munmap(ro, 4096);
}

int main(void) {
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = on_fault; sa.sa_flags = SA_SIGINFO;
  sigaction(SIGSEGV, &sa, 0); sigaction(SIGFPE, &sa, 0); sigaction(SIGILL, &sa, 0);
  all();
  altbase = malloc(SIGSTKSZ * 4);
  stack_t ss = { .ss_sp = altbase, .ss_size = SIGSTKSZ * 4, .ss_flags = 0 };
  sigaltstack(&ss, 0);
  sa.sa_flags = SA_SIGINFO | SA_ONSTACK;
  sigaction(SIGSEGV, &sa, 0); sigaction(SIGFPE, &sa, 0); sigaction(SIGILL, &sa, 0);
  all();
  return 0;
}
