/* locale.c -- the C and POSIX locales and C.UTF-8 (glibc's own, from /usr/lib/locale/C.utf8), and a
 * locale that is not installed: setlocale's answers, nl_langinfo, localeconv, ctype and wide
 * characters (mbstowcs, wcrtomb, wcwidth, towupper), printf of %ls, strcoll and strxfrm. */
#define _XOPEN_SOURCE 700
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <locale.h>
#include <langinfo.h>
#include <ctype.h>
#include <wchar.h>
#include <wctype.h>

static void show(const char *name) {
  const char *r = setlocale(LC_ALL, name);
  printf("setlocale(%s): %s\n", name, r ? r : "(null)");
  if (!r) return;
  struct lconv *lc = localeconv();
  printf("  codeset %s, decimal '%s', thousands '%s', mb_cur_max %zu\n", nl_langinfo(CODESET), lc->decimal_point, lc->thousands_sep, MB_CUR_MAX);
  printf("  ctype: isalpha(0xe9) %d, isupper('A') %d, toupper('q') %c\n", !!isalpha(0xe9), !!isupper('A'), toupper('q'));
  const char *utf8 = "caf\xc3\xa9 \xe2\x82\xac \xe4\xb8\xad";
  wchar_t w[32]; size_t n = mbstowcs(w, utf8, 32);
  printf("  mbstowcs: %ld", (long)n);
  if (n != (size_t)-1) {
    for (size_t i = 0; i < n; i++) printf(" %x", (unsigned)w[i]);
    printf(", wcwidth(%x) %d, towupper(e9) %x", (unsigned)w[n - 1], wcwidth(w[n - 1]), (unsigned)towupper(0xe9));
    char back[64]; mbstate_t st; memset(&st, 0, sizeof st);
    size_t k = wcrtomb(back, 0x20ac, &st); printf(", wcrtomb(20ac) %ld", (long)k);
    printf(", %%ls [%ls]", w);
  }
  printf("\n");
  printf("  strcoll(a,B) %d, strxfrm %zu\n", strcoll("a", "B") < 0 ? -1 : 1, strxfrm(NULL, "hello", 0));
  printf("  %'d %.2f\n", 1234567, 1234.5);
}

int main(void) {
  printf("initial: %s\n", setlocale(LC_ALL, NULL));
  show("C");
  show("POSIX");
  show("C.UTF-8");
  show("xx_YY.UTF-8");
  show("");
  return 0;
}
