/* thr_atomic.c -- counters shared by four threads: lock xadd (__atomic_fetch_add), a lock cmpxchg
 * loop, a spin lock built on xchg, and a pthread mutex. Long enough that the threads are preempted
 * in the middle of their loops. */
#include <pthread.h>
#include <stdio.h>

#define T 4
#define N 120000
static long xadd_ctr, cas_ctr, spin_ctr, mtx_ctr;
static int spin;
static unsigned long long wide = 0xfffffff0ULL;   /* a 64-bit counter that carries past 2^32 */
static pthread_mutex_t m = PTHREAD_MUTEX_INITIALIZER;

static void *work(void *arg) {
  for (int i = 0; i < N; i++) {
    __atomic_fetch_add(&xadd_ctr, 1, __ATOMIC_SEQ_CST);
    long v = __atomic_load_n(&cas_ctr, __ATOMIC_RELAXED);
    while (!__atomic_compare_exchange_n(&cas_ctr, &v, v + 2, 0, __ATOMIC_SEQ_CST, __ATOMIC_RELAXED)) {}
    while (__atomic_exchange_n(&spin, 1, __ATOMIC_ACQUIRE)) {}
    spin_ctr += 3;
    __atomic_store_n(&spin, 0, __ATOMIC_RELEASE);
    __atomic_add_fetch(&wide, 1, __ATOMIC_SEQ_CST);
    if (i % 16 == 0) { pthread_mutex_lock(&m); mtx_ctr++; pthread_mutex_unlock(&m); }
  }
  return 0;
}

int main(void) {
  pthread_t t[T];
  for (int i = 0; i < T; i++) pthread_create(&t[i], 0, work, 0);
  for (int i = 0; i < T; i++) pthread_join(t[i], 0);
  printf("xadd %ld cas %ld spin %ld mutex %ld wide %llx\n", xadd_ctr, cas_ctr, spin_ctr, mtx_ctr, wide);
  return 0;
}
