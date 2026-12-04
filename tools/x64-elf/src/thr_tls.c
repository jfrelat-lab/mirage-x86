/* thr_tls.c -- thread-local storage: __thread variables with and without an initializer, each
 * thread's own copy at its own address (FS-relative), the main thread's left as it was. */
#include <pthread.h>
#include <stdio.h>
#include <string.h>

static __thread int counter = 100;
static __thread char name[16];
static __thread long big[64];
static void *addrs[5];
static char result[5][48];

static void *work(void *arg) {
  int i = (int)(long)arg;
  addrs[i] = &counter;
  snprintf(name, sizeof name, "thread%d", i);
  for (int k = 0; k < 1000 * (i + 1); k++) { counter++; big[k % 64] += k; }
  long s = 0; for (int k = 0; k < 64; k++) s += big[k];
  snprintf(result[i], sizeof result[i], "%s %d %ld", name, counter, s);
  return 0;
}

int main(void) {
  pthread_t t[4];
  strcpy(name, "main");
  for (long i = 0; i < 4; i++) pthread_create(&t[i], 0, work, (void *)i);
  for (int i = 0; i < 4; i++) pthread_join(t[i], 0);
  addrs[4] = &counter;
  for (int i = 0; i < 4; i++) puts(result[i]);
  int distinct = 1;
  for (int i = 0; i < 5; i++) for (int j = 0; j < i; j++) if (addrs[i] == addrs[j]) distinct = 0;
  printf("%s %d, addresses distinct %d\n", name, counter, distinct);
  return 0;
}
