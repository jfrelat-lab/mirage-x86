/* thr_futex.c -- the futex system call itself, between two threads: WAIT and WAKE with and without
 * FUTEX_PRIVATE_FLAG, WAIT_BITSET and WAKE_BITSET, EAGAIN when the word has changed, ETIMEDOUT; a
 * signal during a wait: EINTR without SA_RESTART (and the next wait, on another word, is a new one),
 * the wait restarted with SA_RESTART, and a wake that came before the signal still returns 0. Then a
 * thread that computes for several quanta while the main thread waits to join it. */
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/syscall.h>

/* <linux/futex.h>'s numbers (the image has no kernel headers). */
#define FUTEX_WAIT 0
#define FUTEX_WAKE 1
#define FUTEX_WAIT_BITSET 9
#define FUTEX_WAKE_BITSET 10
#define FUTEX_PRIVATE_FLAG 128
#define FUTEX_WAIT_PRIVATE (FUTEX_WAIT | FUTEX_PRIVATE_FLAG)
#define FUTEX_WAKE_PRIVATE (FUTEX_WAKE | FUTEX_PRIVATE_FLAG)

static int A, B, C, D, E;
static volatile int handled, step;
static long res[8];

static long futex(int *w, int op, int val, const struct timespec *t, int val3) {
  long r = syscall(SYS_futex, w, op, val, t, 0, val3);
  return r < 0 ? -errno : r;
}
static void on_usr1(int s) { handled++; }
static void nap(long ms) { struct timespec t = { 0, ms * 1000000 }; nanosleep(&t, 0); }
static void sa(int flags) { struct sigaction a; memset(&a, 0, sizeof a); a.sa_handler = on_usr1; a.sa_flags = flags; sigaction(SIGUSR1, &a, 0); }

static void *waiter(void *arg) {
  res[0] = futex(&A, FUTEX_WAIT, 0, 0, 0);                              /* woken by WAKE */
  res[1] = futex(&B, FUTEX_WAIT_BITSET | FUTEX_PRIVATE_FLAG, 0, 0, -1); /* woken by WAKE_BITSET */
  step = 1;
  res[2] = futex(&C, FUTEX_WAIT_PRIVATE, 0, 0, 0);                      /* interrupted: EINTR */
  res[3] = futex(&D, FUTEX_WAIT_PRIVATE, 0, 0, 0);                      /* then a new wait on D, woken */
  step = 2;
  res[4] = futex(&E, FUTEX_WAIT_PRIVATE, 0, 0, 0);                      /* SA_RESTART: restarted, then woken */
  step = 3;
  res[5] = futex(&A, FUTEX_WAIT_PRIVATE, 0, 0, 0);                      /* woken, then signalled before it runs */
  return 0;
}

static unsigned long spin_sum;
static void *busy(void *arg) { unsigned long s = 0; for (unsigned long i = 0; i < 1500000; i++) s += i ^ (s >> 3); spin_sum = s; return 0; }

int main(void) {
  struct timespec t = { 0, 50000000 };
  printf("EAGAIN: %ld\n", futex(&A, FUTEX_WAIT, 1, 0, 0));
  printf("timeout: %ld\n", futex(&A, FUTEX_WAIT_PRIVATE, 0, &t, 0));
  printf("wake nobody: %ld\n", futex(&A, FUTEX_WAKE, 1, 0, 0));
  sa(0);
  pthread_t w; pthread_create(&w, 0, waiter, 0);
  nap(10); long w0 = futex(&A, FUTEX_WAKE, 1, 0, 0);
  nap(10); long w1 = futex(&B, FUTEX_WAKE_BITSET | FUTEX_PRIVATE_FLAG, 1, 0, -1);
  while (step < 1) nap(1);
  nap(10); pthread_kill(w, SIGUSR1);
  nap(10); long w2 = futex(&D, FUTEX_WAKE_PRIVATE, 1, 0, 0);
  while (step < 2) nap(1);
  sa(SA_RESTART);
  nap(10); pthread_kill(w, SIGUSR1);
  nap(10); long w3 = futex(&E, FUTEX_WAKE_PRIVATE, 1, 0, 0);
  while (step < 3) nap(1);
  nap(10); long w4 = futex(&A, FUTEX_WAKE_PRIVATE, 1, 0, 0); pthread_kill(w, SIGUSR1);
  pthread_join(w, 0);
  printf("woken: %ld %ld %ld %ld %ld\n", w0, w1, w2, w3, w4);
  printf("waits: %ld %ld %ld %ld %ld %ld, handled %d\n", res[0], res[1], res[2], res[3], res[4], res[5], handled);
  pthread_t b; pthread_create(&b, 0, busy, 0); pthread_join(b, 0);
  printf("busy thread joined: %lu\n", spin_sum);
  return 0;
}
