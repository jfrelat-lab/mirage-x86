/* signals.c -- handlers (with the registers they must not disturb), SA_SIGINFO, a blocked signal,
 * a signal's default ending a child, fork, wait4 statuses, a pipe between two processes. */
#define _GNU_SOURCE
#include <signal.h>
#include <ucontext.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <sys/wait.h>

static volatile sig_atomic_t got, info_ok;
static volatile double fp = 1.5;

/* Clears XMM7: the interrupted code's must come back. */
static void on_usr1(int s) { got += s; fp = fp * 3.0 + got; __asm__ volatile ("pxor %%xmm7, %%xmm7" ::: "xmm7"); }
static void on_info(int s, siginfo_t *si, void *uc) { info_ok = si->si_signo == s && uc != 0; }

static volatile int code; static void *volatile where;
static void on_fault(int s, siginfo_t *si, void *uc) { (void)s; code = si->si_code; where = si->si_addr; ((ucontext_t *)uc)->uc_mcontext.gregs[REG_RIP] += 2; }

int main(void) {
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = on_usr1;
  sigaction(SIGUSR1, &sa, 0);
  double keep = 2.25; long acc = 0;
  for (int i = 0; i < 3; i++) { raise(SIGUSR1); acc += i * 7; keep *= 1.5; }
  printf("handler: got %d acc %ld keep %.5f fp %.1f\n", got, acc, keep, fp);

  /* kill by a bare SYSCALL, XMM7 live across it: the handler runs at the instruction after it and
   * must return there, with XMM7 as it was. */
  unsigned long long xin = 0x4005000000000000ULL, xout = 0; long ret;
  __asm__ volatile ("movq %[xin], %%xmm7\n\tsyscall\n\tmovq %%xmm7, %[xout]"
                    : [xout] "=r"(xout), "=a"(ret)
                    : [xin] "r"(xin), "a"(62L), "D"((long)getpid()), "S"((long)SIGUSR1)
                    : "rcx", "r11", "xmm7", "memory");
  printf("inline: ret %ld xmm7 %llx got %d\n", ret, xout, got);

  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = on_info; sa.sa_flags = SA_SIGINFO;
  sigaction(SIGUSR2, &sa, 0);
  raise(SIGUSR2);
  printf("siginfo: %d\n", info_ok);

  /* #UD and #DE: si_addr is the instruction's (si_code not printed for #UD: ILL_ILLOPN in Linux, ILL_ILLOPC in Rosetta). CLFLUSH is a program's to use. */
  memset(&sa, 0, sizeof sa); sa.sa_sigaction = on_fault; sa.sa_flags = SA_SIGINFO;
  sigaction(SIGILL, &sa, 0); sigaction(SIGFPE, &sa, 0);
  extern char ud_at[], de_at[];
  __asm__ volatile ("ud_at: ud2\n\tnop" ::: "memory"); printf("SIGILL: at it %d\n", where == (void *)ud_at);
  int q = 5; __asm__ volatile ("xor %%ecx, %%ecx\n\tcltd\n\tde_at: idivl %%ecx" : "+a"(q) :: "ecx", "edx", "memory"); printf("SIGFPE: code %d, at it %d\n", code, where == (void *)de_at);
  __asm__ volatile ("clflush %0" :: "m"(q)); printf("clflush: %d\n", q);

  sigset_t m; sigemptyset(&m); sigaddset(&m, SIGUSR1);
  sigprocmask(SIG_BLOCK, &m, 0);
  raise(SIGUSR1);
  printf("blocked: got %d\n", got);
  sigprocmask(SIG_UNBLOCK, &m, 0);
  printf("unblocked: got %d\n", got);

  int st;
  pid_t p = fork();
  if (p == 0) { raise(SIGTERM); _exit(1); }
  waitpid(p, &st, 0);
  printf("child: signaled %d by %d\n", WIFSIGNALED(st), WTERMSIG(st));
  p = fork();
  if (p == 0) _exit(42);
  printf("wait4: %d, exit %d\n", waitpid(p, &st, 0) == p, WEXITSTATUS(st));

  int fd[2]; pipe(fd);
  p = fork();
  if (p == 0) { close(fd[0]); write(fd[1], "through a pipe\n", 15); _exit(0); }
  close(fd[1]);
  char b[64]; int n = read(fd[0], b, sizeof b);
  waitpid(p, &st, 0);
  fwrite(b, 1, n, stdout);
  return 3;
}
