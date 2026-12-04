/* thr_signal.c -- signals and threads: pthread_kill to one thread runs the handler on that thread
 * (its own tid, its own TLS) and interrupts its sleep; a handler installed after the threads were
 * made is theirs too (one table per process); a signal blocked in a thread waits until it unblocks;
 * sigwait in a thread takes a signal sent to the process. */
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/syscall.h>
#include <sys/wait.h>

static __thread int who = -1;
static volatile long handled_tid[4];
static volatile int handled_who[4], nh;
static long tids[3];
static volatile int stage;
static int go[2];                        /* a pipe: the blocker waits on it, SIGUSR1 blocked */

static void on_usr1(int s) { int k = nh++; handled_tid[k] = syscall(SYS_gettid); handled_who[k] = who; }

static void *sleeper(void *arg) {
  who = 1; tids[1] = syscall(SYS_gettid);
  struct timespec t = { 30, 0 };
  int r = nanosleep(&t, 0);
  int e = errno;
  stage = 1;
  return (void *)(long)(r == -1 && e == EINTR);
}

static void *blocker(void *arg) {
  who = 2; tids[2] = syscall(SYS_gettid);
  sigset_t s; sigemptyset(&s); sigaddset(&s, SIGUSR1);
  pthread_sigmask(SIG_BLOCK, &s, 0);
  char c; read(go[0], &c, 1);
  int before = nh;
  pthread_sigmask(SIG_UNBLOCK, &s, 0);       /* the pending SIGUSR1 is taken here */
  return (void *)(long)(nh - before);
}

static void *spinner(void *arg) { for (volatile unsigned long i = 0;; i++) {} return 0; }

static void *waiter(void *arg) {
  sigset_t s; sigemptyset(&s); sigaddset(&s, SIGUSR2);
  int sig = 0; sigwait(&s, &sig);
  return (void *)(long)sig;
}

int main(void) {
  who = 0; tids[0] = syscall(SYS_gettid);
  sigset_t s2; sigemptyset(&s2); sigaddset(&s2, SIGUSR2);
  pthread_sigmask(SIG_BLOCK, &s2, 0);          /* every thread inherits it: sigwait takes SIGUSR2 */
  pthread_t a, b, w;
  pipe(go);
  pthread_create(&a, 0, sleeper, 0); pthread_create(&b, 0, blocker, 0); pthread_create(&w, 0, waiter, 0);
  while (!tids[1] || !tids[2]) usleep(1000);
  usleep(10000);
  struct sigaction sa; memset(&sa, 0, sizeof sa); sa.sa_handler = on_usr1;
  sigaction(SIGUSR1, &sa, 0);                  /* after the threads exist */
  pthread_kill(a, SIGUSR1);
  while (!stage) usleep(1000);
  pthread_kill(b, SIGUSR1);
  usleep(10000);
  int pending_while_blocked = nh;
  write(go[1], "x", 1);
  void *ra, *rb, *rw;
  pthread_join(a, &ra); pthread_join(b, &rb);
  kill(getpid(), SIGUSR2);
  pthread_join(w, &rw);
  printf("sleeper interrupted %ld\n", (long)ra);
  printf("handled %d: ", nh);
  for (int i = 0; i < nh; i++) printf("[thread %d, own tid %d] ", handled_who[i], handled_tid[i] == tids[handled_who[i]]);
  printf("\nheld while blocked %d, taken on unblock %ld\n", pending_while_blocked == 1, (long)rb);
  printf("sigwait got %ld\n", (long)rw);
  /* A signal whose default ends the process, to one thread that computes: the whole process ends at once. */
  pid_t c = fork();
  if (c == 0) {
    pthread_t t; pthread_create(&t, 0, spinner, 0);
    usleep(10000);
    pthread_kill(t, SIGTERM);
    for (;;) pause();
  }
  int st; waitpid(c, &st, 0);
  printf("a thread's SIGTERM ended its process: %d\n", WIFSIGNALED(st) ? WTERMSIG(st) : -1);
  return 0;
}
