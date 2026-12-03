// args: argv and the environment as the kernel laid them on the stack, and the exit code.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
extern char **environ;
int main(int argc, char **argv) {
  printf("argc=%d\n", argc);
  for (int i = 0; i < argc; i++) printf("argv[%d]=%s\n", i, argv[i]);
  for (char **e = environ; *e; e++) if (!strncmp(*e, "MIRAGE_", 7)) printf("env %s\n", *e);
  const char *h = getenv("HOME");
  printf("HOME=%s\n", h ? h : "(none)");
  return argc + 40;
}
