/* hello.c -- the smallest dynamic program: musl's ld.so (which is its libc too) maps nothing but
 * itself, relocates the program (a PIE) and runs it: argv, malloc, getenv, an exit status. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
  printf("hello, dynamic world: %d args, %s\n", argc, argc > 1 ? argv[1] : "-");
  char *p = malloc(100); strcpy(p, "malloc works"); puts(p); free(p);
  printf("HOME=%s\n", getenv("HOME"));
  return 3;
}
