// args: argc, argv, the environment (envp, environ, getenv, setenv, unsetenv, putenv), exit's status.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern char **environ;

int main(int argc, char **argv, char **envp) {
  printf("argc %d\n", argc);
  for (int i = 1; i < argc; i++) printf("argv[%d] = [%s] (%zu)\n", i, argv[i], strlen(argv[i]));
  printf("argv[argc] %s\n", argv[argc] ? "set" : "NULL");
  int n = 0;
  for (char **e = envp; *e; e++) if (!strncmp(*e, "MIRAGE_", 7)) printf("envp %s\n", *e);
  for (char **e = environ; *e; e++) n++;
  printf("environ has %s entries as envp\n", environ == envp ? "the same" : "other");
  printf("getenv MIRAGE_TEST = %s\n", getenv("MIRAGE_TEST"));
  printf("getenv NOPE = %s\n", getenv("NOPE") ? "set" : "(null)");
  setenv("MIRAGE_NEW", "one", 0);
  setenv("MIRAGE_NEW", "two", 0);
  printf("setenv no overwrite: %s\n", getenv("MIRAGE_NEW"));
  setenv("MIRAGE_NEW", "three", 1);
  printf("setenv overwrite: %s\n", getenv("MIRAGE_NEW"));
  unsetenv("MIRAGE_NEW");
  printf("unsetenv: %s\n", getenv("MIRAGE_NEW") ? "still set" : "gone");
  putenv("MIRAGE_PUT=yes");
  printf("putenv: %s\n", getenv("MIRAGE_PUT"));
  int m = 0;
  for (char **e = environ; *e; e++) m++;
  printf("environ grew by %d\n", m - n);
  fflush(stdout);
  exit(argc > 2 ? 42 : 3);
}
