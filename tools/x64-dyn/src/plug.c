/* plug.c -- a small shared object for dl.c: a constructor and a destructor, a function, a data symbol
 * with a relocation against the program's own symbol, thread-local storage (dynamic TLS), and a call
 * back into libc. Built with -shared -fPIC. */
#include <stdio.h>
#include <string.h>

extern int host_value;                 /* the program's (exported with -rdynamic) */
int plug_counter = 5;
static __thread int tls_calls;
static const char *greeting = "hello from plug";   /* a pointer: a relative relocation */

__attribute__((constructor)) static void init(void) { plug_counter += 10; }
__attribute__((destructor)) static void fini(void) { printf("plug: fini, counter %d\n", plug_counter); }

int plug_add(int a, int b) { tls_calls++; return a + b + host_value; }
int plug_calls(void) { return tls_calls; }
const char *plug_greeting(void) { return greeting; }
size_t plug_len(const char *s) { return strlen(s); }
