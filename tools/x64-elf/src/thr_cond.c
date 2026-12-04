/* thr_cond.c -- a mutex and two condition variables: two threads hand a token back and forth ROUNDS
 * times; each records the order it saw. Then a producer/consumer queue through a bounded buffer. */
#include <pthread.h>
#include <errno.h>
#include <stdio.h>
#include <time.h>

#define ROUNDS 1000
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv[2] = { PTHREAD_COND_INITIALIZER, PTHREAD_COND_INITIALIZER };
static int turn = 0, log_ok = 1, seen[2];

static void *player(void *arg) {
  int me = (int)(long)arg;
  for (int i = 0; i < ROUNDS; i++) {
    pthread_mutex_lock(&m);
    while (turn != me) pthread_cond_wait(&cv[me], &m);
    if (seen[me] != i) log_ok = 0;
    seen[me]++;
    turn = 1 - me;
    pthread_cond_signal(&cv[1 - me]);
    pthread_mutex_unlock(&m);
  }
  return 0;
}

#define CAP 4
static int buf[CAP], head, count, done;
static pthread_cond_t notfull = PTHREAD_COND_INITIALIZER, notempty = PTHREAD_COND_INITIALIZER;

static void *producer(void *arg) {
  for (int i = 1; i <= 5000; i++) {
    pthread_mutex_lock(&m);
    while (count == CAP) pthread_cond_wait(&notfull, &m);
    buf[(head + count++) % CAP] = i;
    pthread_cond_signal(&notempty);
    pthread_mutex_unlock(&m);
  }
  pthread_mutex_lock(&m); done = 1; pthread_cond_broadcast(&notempty); pthread_mutex_unlock(&m);
  return 0;
}

static void *consumer(void *arg) {
  long sum = 0, n = 0, last = 0, ordered = 1;
  for (;;) {
    pthread_mutex_lock(&m);
    while (!count && !done) pthread_cond_wait(&notempty, &m);
    if (!count && done) { pthread_mutex_unlock(&m); break; }
    int v = buf[head]; head = (head + 1) % CAP; count--;
    pthread_cond_signal(&notfull);
    pthread_mutex_unlock(&m);
    if (v <= last) ordered = 0;
    last = v; sum += v; n++;
  }
  printf("consumer: %ld items, sum %ld, in order %ld\n", n, sum, ordered);
  return 0;
}

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static pthread_cond_t late = PTHREAD_COND_INITIALIZER;
static int flag;
static void *signaller(void *arg) {
  struct timespec t = { 0, 100000000 }; nanosleep(&t, 0);
  pthread_mutex_lock(&m); flag = 1; pthread_cond_signal(&late); pthread_mutex_unlock(&m);
  return 0;
}

int main(void) {
  pthread_t a, b;
  /* Timed waits (a futex with a timeout): one runs out, one is signalled before its deadline. */
  struct timespec dl; clock_gettime(CLOCK_REALTIME, &dl); dl.tv_nsec += 200000000; if (dl.tv_nsec >= 1000000000) { dl.tv_sec++; dl.tv_nsec -= 1000000000; }
  double t0 = now();
  pthread_mutex_lock(&m); int r = pthread_cond_timedwait(&late, &m, &dl); pthread_mutex_unlock(&m);
  printf("timedwait: %s after %d\n", r == ETIMEDOUT ? "ETIMEDOUT" : "?", now() - t0 >= 0.2);
  clock_gettime(CLOCK_REALTIME, &dl); dl.tv_sec += 30;
  pthread_create(&a, 0, signaller, 0);
  t0 = now();
  pthread_mutex_lock(&m); r = 0; while (!flag && !r) r = pthread_cond_timedwait(&late, &m, &dl); pthread_mutex_unlock(&m);
  pthread_join(a, 0);
  printf("timedwait signalled: %d %d early %d\n", r, flag, now() - t0 < 10);
  pthread_create(&a, 0, player, (void *)0); pthread_create(&b, 0, player, (void *)1);
  pthread_join(a, 0); pthread_join(b, 0);
  printf("ping-pong: %d and %d rounds, in turn %d\n", seen[0], seen[1], log_ok);
  pthread_create(&a, 0, consumer, 0); pthread_create(&b, 0, producer, 0);
  pthread_join(b, 0); pthread_join(a, 0);
  return 0;
}
