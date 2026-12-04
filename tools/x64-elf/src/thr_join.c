/* thr_join.c -- pthread_create and pthread_join with N threads: each sums its own range on its own
 * stack and returns the sum; the results are printed by main in creation order, after the joins. */
#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#include <unistd.h>
#include <sys/syscall.h>

#define N 8
static long tids[N];

static void *work(void *arg) {
  long i = (long)arg, sum = 0;
  for (long k = i * 30000; k < (i + 1) * 30000; k++) sum += k % 7;
  tids[i] = syscall(SYS_gettid);
  return (void *)(sum + i);
}

int main(void) {
  pthread_t t[N];
  for (long i = 0; i < N; i++) if (pthread_create(&t[i], 0, work, (void *)i)) { puts("create failed"); return 1; }
  long total = 0; int distinct = 1;
  for (int i = 0; i < N; i++) {
    void *r; pthread_join(t[i], &r);
    printf("thread %d: %ld\n", i, (long)r);
    total += (long)r;
    for (int j = 0; j < i; j++) if (tids[j] == tids[i]) distinct = 0;
    if (tids[i] == getpid()) distinct = 0;
  }
  printf("total %ld, tids distinct from each other and the process: %d\n", total, distinct);
  /* A second round: the stacks and descriptors of joined threads are reused. */
  for (long i = 0; i < N; i++) pthread_create(&t[i], 0, work, (void *)(N - 1 - i));
  total = 0;
  for (int i = 0; i < N; i++) { void *r; pthread_join(t[i], &r); total += (long)r; }
  printf("again %ld\n", total);
  return 0;
}
