/* xfont.c -- an Xlib client opening a core font, as Abuse opens "9x15": PRISM's X serves its core fonts
   from the VGA ROM's glyphs its display is given (tools/test.js: a PRISM program's X core font). */
#include <stdio.h>
#include <X11/Xlib.h>

int main(void) {
  Display *dpy = XOpenDisplay(NULL);
  if (!dpy) { puts("no display"); return 1; }
  XFontStruct *f = XLoadQueryFont(dpy, "9x15");
  if (!f) puts("cannot open 9x15");
  else printf("9x15 ascent %d descent %d\n", f->ascent, f->descent);
  XCloseDisplay(dpy);
  return 0;
}
