/* dl.c -- dlopen of a shared object (plug.so) by its path: dlsym of functions and data, its
 * constructor and destructor, a relocation against this program's symbol, its thread-local storage in
 * two threads, dlerror for a missing symbol and a missing file, dlclose. */
#include <dlfcn.h>
#include <pthread.h>
#include <stdio.h>

int host_value = 1000;
static int (*add)(int, int), (*calls)(void);

static void *thread(void *arg) { add(1, 1); add(2, 2); add(3, 3); return (void *)(long)calls(); }

int main(int argc, char **argv) {
  void *h = dlopen("./plug.so", RTLD_NOW);
  if (!h) { printf("dlopen: %s\n", dlerror()); return 1; }
  add = (int (*)(int, int))dlsym(h, "plug_add");
  calls = (int (*)(void))dlsym(h, "plug_calls");
  int *counter = (int *)dlsym(h, "plug_counter");
  const char *(*greet)(void) = (const char *(*)(void))dlsym(h, "plug_greeting");
  size_t (*len)(const char *) = (size_t (*)(const char *))dlsym(h, "plug_len");
  printf("counter after constructor: %d\n", *counter);
  printf("add: %d %d\n", add(2, 3), add(-1000, 7));
  printf("greeting: %s (%zu)\n", greet(), len(greet()));
  pthread_t t; void *r; pthread_create(&t, 0, thread, 0); pthread_join(t, &r);
  printf("tls: thread %ld, main %d\n", (long)r, calls());
  *counter = 77;
  printf("missing symbol: %s\n", dlsym(h, "plug_nothing") ? "found" : "null");
  void *h2 = dlopen("./absent.so", RTLD_NOW);
  printf("missing file: %s\n", h2 ? "opened" : "null");
  printf("same handle again: %d\n", dlopen("./plug.so", RTLD_LAZY) == h);
  dlclose(h); dlclose(h);
  puts("closed");
  return 0;
}
