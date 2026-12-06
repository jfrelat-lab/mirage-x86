/* xstripes.c -- an X program that draws with Xlib's core requests only, as the smallest Linux intros do
 * (Suricrasia Online's 770-byte "Tiny X11 Trans Flag" among them): XCreateSimpleWindow, the default GC by
 * the DefaultGC macro (the Screen read in place), colours set through an XGCValues (XChangeGC) and by
 * XSetForeground, five XFillRectangle stripes, XFlush. Then it waits for a key, or leaves after FRAMES
 * flushes. Built for x86-64 and i386 (tools/x64-gl/build.mjs); its picture is known: five horizontal bands. */
#include <stdio.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>

#define W 200
#define H 100
#define FRAMES 3

static const unsigned long COLOURS[] = { 0x5bcefa, 0xf5a9b8, 0xffffff, 0xf5a9b8, 0x5bcefa };

int main(void) {
  Display *dpy = XOpenDisplay(NULL);
  if (!dpy) { printf("no display\n"); return 1; }
  int scr = DefaultScreen(dpy);
  Window win = XCreateSimpleWindow(dpy, RootWindow(dpy, scr), 0, 0, W, H, 0, BlackPixel(dpy, scr), WhitePixel(dpy, scr));
  XSelectInput(dpy, win, ExposureMask | KeyPressMask);
  XSizeHints *hints = XAllocSizeHints();
  hints->flags = PMinSize | PMaxSize;
  hints->min_width = hints->max_width = W;
  hints->min_height = hints->max_height = H;
  XSetWMNormalHints(dpy, win, hints);
  XFree(hints);
  XMapWindow(dpy, win);
  GC gc = DefaultGC(dpy, scr);
  printf("depth %d white %06lx black %06lx\n", DefaultDepth(dpy, scr), WhitePixel(dpy, scr), BlackPixel(dpy, scr));
  int frames = 0;
  for (;;) {
    XEvent ev;
    XNextEvent(dpy, &ev);
    if (ev.type == KeyPress) break;
    if (ev.type != Expose) continue;
    for (int i = 0; i < 5; i++) {
      if (i & 1) XSetForeground(dpy, gc, COLOURS[i]);
      else { XGCValues v; v.foreground = COLOURS[i]; XChangeGC(dpy, gc, GCForeground, &v); }
      XFillRectangle(dpy, win, gc, 0, i * H / 5, W, H / 5);
    }
    XFlush(dpy);
    printf("drawn %d\n", frames);
    if (++frames == FRAMES) break;
  }
  XCloseDisplay(dpy);
  return 0;
}
