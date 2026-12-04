/* clock.c -- the guest's clock and the scheduler: two sleeps in a row each take their time; a parent
 * asleep in nanosleep and in waitpid while its child sleeps (every process waits: the clock goes to the
 * next deadline); a signal from the child interrupts the parent's nanosleep with EINTR (no SA_RESTART)
 * and its read on a pipe is restarted (SA_RESTART); a child that computes without system calls is
 * preempted, so its parent runs and kills it. Times are printed as comparisons, never as numbers. */
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sched.h>
#include <sys/wait.h>

static volatile sig_atomic_t got;
static void on_usr1(int s) { got += s; }

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static int nap(double s) { struct timespec t = { (time_t)s, (long)((s - (time_t)s) * 1e9) }; return nanosleep(&t, 0); }

int main(void) {
  double t0 = now(); nap(0.3); double t1 = now(); nap(0.2); double t2 = now();
  printf("sleeps: %d %d\n", t1 - t0 >= 0.3, t2 - t1 >= 0.2);

  /* Both asleep: the parent in nanosleep then waitpid, the child in a longer nanosleep. */
  pid_t c = fork();
  if (c == 0) { nap(0.5); _exit(5); }
  t0 = now(); nap(0.1); int st; waitpid(c, &st, 0); t1 = now();
  printf("waited: exit %d after the child's sleep %d\n", WEXITSTATUS(st), t1 - t0 >= 0.5);

  /* A signal interrupts a sleep: EINTR, the handler run, well before the end of the sleep. */
  struct sigaction sa; memset(&sa, 0, sizeof sa); sa.sa_handler = on_usr1; sigaction(SIGUSR1, &sa, 0);
  pid_t parent = getpid();
  c = fork();
  if (c == 0) { nap(0.2); kill(parent, SIGUSR1); _exit(0); }
  t0 = now(); int r = nap(30); int e = errno; t1 = now();
  nap(0.1); t2 = now();                        /* the next sleep has its own deadline, not the one interrupted */
  printf("interrupted: %d %s got %d early %d, then %d\n", r, e == EINTR ? "EINTR" : strerror(e), got, t1 - t0 < 10, t2 - t1 < 1);
  waitpid(c, &st, 0);

  /* SA_RESTART: a read on a pipe runs again after the handler and gets the data written later. */
  sa.sa_flags = SA_RESTART; sigaction(SIGUSR1, &sa, 0);
  int p[2]; pipe(p);
  c = fork();
  if (c == 0) { close(p[0]); nap(0.1); kill(parent, SIGUSR1); nap(0.1); write(p[1], "late", 4); _exit(0); }
  close(p[1]);
  char buf[8] = { 0 }; r = read(p[0], buf, sizeof buf - 1);
  printf("restarted: %d %s got %d\n", r, buf, got);
  waitpid(c, &st, 0);

  /* sched_yield: each gives the CPU to the other (seen in the system call order, not in the output). */
  c = fork();
  if (c == 0) { for (int i = 0; i < 3; i++) sched_yield(); _exit(0); }
  for (int i = 0; i < 3; i++) sched_yield();
  waitpid(c, &st, 0);

  /* Preemption: the child loops without a system call; the parent must still get the CPU to kill it. */
  c = fork();
  if (c == 0) { for (volatile unsigned long i = 0;; i++) {} }
  nap(0.05);
  kill(c, SIGTERM); waitpid(c, &st, 0);
  printf("preempted: killed by %d\n", WIFSIGNALED(st) ? WTERMSIG(st) : -1);
  return 0;
}
