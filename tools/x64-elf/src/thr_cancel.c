/* thr_cancel.c -- pthread_cancel: a thread blocked in pthread_cond_wait and one in pause() are
 * cancelled; their cleanup handlers run and pthread_join returns PTHREAD_CANCELED. A thread that
 * disables cancellation finishes its work first. */
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>

static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
static volatile int ready, cleaned;
static int go[2];                        /* a pipe: the stubborn thread waits on it, cancellation disabled */

static void cleanup(void *arg) { cleaned += (int)(long)arg; pthread_mutex_unlock(&m); }
static void cleanup2(void *arg) { cleaned += (int)(long)arg; }

static void *waiter(void *arg) {
  pthread_mutex_lock(&m);
  pthread_cleanup_push(cleanup, (void *)1);
  ready++;
  for (;;) pthread_cond_wait(&cv, &m);
  pthread_cleanup_pop(0);
  return 0;
}

static void *sleeper(void *arg) {
  pthread_cleanup_push(cleanup2, (void *)10);
  ready++;
  for (;;) pause();
  pthread_cleanup_pop(0);
  return 0;
}

static void *stubborn(void *arg) {
  pthread_setcancelstate(PTHREAD_CANCEL_DISABLE, 0);
  ready++;
  char c; read(go[0], &c, 1);            /* a cancellation point, but cancellation is off */
  pthread_setcancelstate(PTHREAD_CANCEL_ENABLE, 0);
  return (void *)42;
}

int main(void) {
  pthread_t a, b, c;
  pipe(go);
  pthread_create(&a, 0, waiter, 0); pthread_create(&b, 0, sleeper, 0); pthread_create(&c, 0, stubborn, 0);
  while (ready < 3) usleep(1000);
  usleep(10000);
  pthread_cancel(a); pthread_cancel(b); pthread_cancel(c);
  write(go[1], "x", 1);
  void *ra, *rb, *rc;
  pthread_join(a, &ra); pthread_join(b, &rb); pthread_join(c, &rc);
  printf("waiter %s, sleeper %s, cleanups %d\n", ra == PTHREAD_CANCELED ? "cancelled" : "returned",
         rb == PTHREAD_CANCELED ? "cancelled" : "returned", cleaned);
  printf("stubborn %s\n", rc == PTHREAD_CANCELED ? "cancelled" : rc == (void *)42 ? "returned 42" : "?");
  return 0;
}
