// threads: pthreads -- create and join with results, a mutex around a shared counter, a condition variable
// (a producer and consumers), pthread_once, thread-local variables (__thread, the TLV descriptors) and
// pthread keys, pthread_self/pthread_equal, a detached thread, sched_yield.
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
#include <sched.h>
#include <unistd.h>

static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
static long counter;
static __thread int tls = 7;
static __thread char tbuf[64];
static pthread_key_t key;
static int queue[16], head, tail, done;

__attribute__((noinline)) static int get_tls(void) { return tls; }   // a second look-up of the variable

static void *adder(void *arg) {
  long id = (long)arg;
  tls += (int)id;
  snprintf(tbuf, sizeof tbuf, "thread %ld", id);
  pthread_setspecific(key, (void *)(id * 100));
  for (int i = 0; i < 1000; i++) {
    pthread_mutex_lock(&mu);
    long v = counter;
    if (i % 100 == 0) sched_yield();
    counter = v + 1;
    pthread_mutex_unlock(&mu);
  }
  return (void *)(long)(get_tls() * 1000 + (long)pthread_getspecific(key) + (tbuf[7] - '0'));
}

static void *consumer(void *arg) {
  long sum = 0;
  for (;;) {
    pthread_mutex_lock(&mu);
    while (head == tail && !done) pthread_cond_wait(&cv, &mu);
    if (head == tail && done) { pthread_mutex_unlock(&mu); break; }
    sum += queue[head++ % 16];
    pthread_cond_signal(&cv);
    pthread_mutex_unlock(&mu);
  }
  (void)arg;
  return (void *)sum;
}

static int once_count;
static pthread_once_t once = PTHREAD_ONCE_INIT;
static void init_once(void) { sched_yield(); once_count++; }   // the others come to pthread_once while it runs
static void *oncer(void *arg) { (void)arg; pthread_once(&once, init_once); return (void *)(long)once_count; }

static volatile int detached_ran;
static void *detached(void *arg) { (void)arg; detached_ran = 1; return NULL; }

int main(void) {
  pthread_key_create(&key, NULL);
  tls = 5;                                        // main's own; each new thread starts from 7
  pthread_t t[4];
  for (long i = 0; i < 4; i++) pthread_create(&t[i], NULL, adder, (void *)(i + 1));
  for (int i = 0; i < 4; i++) { void *r; pthread_join(t[i], &r); printf("joined %d: %ld\n", i, (long)r); }
  printf("counter %ld, main's tls still %d\n", counter, tls);
  pthread_t c[2];
  for (int i = 0; i < 2; i++) pthread_create(&c[i], NULL, consumer, NULL);
  long expect = 0;
  for (int i = 1; i <= 200; i++) {
    pthread_mutex_lock(&mu);
    while (tail - head == 16) pthread_cond_wait(&cv, &mu);
    queue[tail++ % 16] = i; expect += i;
    pthread_cond_broadcast(&cv);
    pthread_mutex_unlock(&mu);
  }
  pthread_mutex_lock(&mu); done = 1; pthread_cond_broadcast(&cv); pthread_mutex_unlock(&mu);
  long got = 0;
  for (int i = 0; i < 2; i++) { void *r; pthread_join(c[i], &r); got += (long)r; }
  printf("produced %ld consumed %ld\n", expect, got);
  pthread_t o[3];
  for (int i = 0; i < 3; i++) pthread_create(&o[i], NULL, oncer, NULL);
  long seen = 0;
  for (int i = 0; i < 3; i++) { void *r; pthread_join(o[i], &r); seen += (long)r; }
  printf("once ran %d time(s), seen done by %ld\n", once_count, seen);
  printf("self equal %d, other equal %d\n", pthread_equal(pthread_self(), pthread_self()), pthread_equal(pthread_self(), o[0]));
  pthread_attr_t at;
  pthread_attr_init(&at);
  pthread_attr_setdetachstate(&at, PTHREAD_CREATE_DETACHED);
  pthread_t d;
  pthread_create(&d, &at, detached, NULL);
  while (!detached_ran) sched_yield();
  printf("detached thread ran\n");
  return 0;
}
