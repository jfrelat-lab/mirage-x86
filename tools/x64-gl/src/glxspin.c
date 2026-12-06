/* glxspin.c -- an X program that draws with OpenGL through GLX, as the Linux intros open their window:
 * XOpenDisplay, the screen and root by Xlib's macros (the Display read in place), glXChooseVisual, a
 * colormap and an XCreateWindow with XSetWindowAttributes, WM_DELETE_WINDOW, XMapWindow and the wait for
 * the Expose, glXCreateContext/glXMakeCurrent, then frames until glXSwapBuffers has shown FRAMES of them.
 *
 * Built for x86-64 and i386 from this one source (tools/x64-gl/build.mjs), so that MIRAGE's x86-64 libX11
 * and libGL (src/hle/x11-64.js, gl64.js) can be held to its i386 ones (src/hle/x11.js) and both to Mesa.
 * Each frame touches a part of the x86-64 calling convention: floats and doubles in XMM registers mixed with
 * integers (glRotatef, glOrtho's six doubles, glTranslated, glUniform2f), more than six integer arguments
 * (glTexImage2D's nine, glReadPixels' seven), pointers to arrays (glVertexPointer, glDrawArrays), an entry
 * point by glXGetProcAddressARB. Every frame's pixels are read back (glReadPixels) and their FNV-1a hash
 * printed; with argv[1] a directory, frames 0, FRAMES/2 and FRAMES-1 are also written there as PPM.
 * A "glsl" argument draws a fragment shader too (glCreateShader & co. by glXGetProcAddressARB); "glsl nodraw"
 * makes the program and sets its uniform without drawing with it (PRISM's software rasteriser has no GLSL). */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <GL/gl.h>
#include <GL/glx.h>

#define W 160
#define H 120
#define FRAMES 12

typedef GLuint (*CreateShaderFn)(GLenum);
typedef void (*ShaderSourceFn)(GLuint, GLsizei, const char *const *, const GLint *);
typedef void (*UIntFn)(GLuint);
typedef GLuint (*CreateProgramFn)(void);
typedef void (*AttachFn)(GLuint, GLuint);
typedef GLint (*LocFn)(GLuint, const char *);
typedef void (*Uniform2fFn)(GLint, GLfloat, GLfloat);
typedef void (*GenBuffersFn)(GLsizei, GLuint *);

static unsigned char px[W * H * 4];

static unsigned fnv(const unsigned char *b, size_t n) {
  unsigned h = 2166136261u;
  for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 16777619u;
  return h;
}

static void ppm(const char *dir, int f) {
  char name[256];
  snprintf(name, sizeof name, "%s/frame%02d.ppm", dir, f);
  FILE *o = fopen(name, "wb");
  if (!o) { perror(name); return; }
  fprintf(o, "P6\n%d %d\n255\n", W, H);
  for (int y = H - 1; y >= 0; y--) for (int x = 0; x < W; x++) fwrite(px + (y * W + x) * 4, 1, 3, o);
  fclose(o);
}

static const char *FRAG =
  "uniform vec2 res;\n"
  "void main() {\n"
  "  vec2 p = gl_FragCoord.xy / res;\n"
  "  gl_FragColor = vec4(p.x, p.y, 0.5 + 0.5 * sin(p.x * 12.0), 1.0);\n"
  "}\n";

int main(int argc, char **argv) {
  const char *dir = NULL;
  int glsl = 0, draw = 1;
  for (int i = 1; i < argc; i++) { if (!strcmp(argv[i], "glsl")) glsl = 1; else if (!strcmp(argv[i], "nodraw")) draw = 0; else dir = argv[i]; }
  Display *dpy = XOpenDisplay(NULL);
  if (!dpy) { printf("no display\n"); return 1; }
  int scr = DefaultScreen(dpy);                       /* the macros: the Display and Screen read in place */
  Window root = RootWindow(dpy, scr);
  printf("screen %d root %s %dx%d\n", scr, root ? "yes" : "no", DisplayWidth(dpy, scr) > 0 ? 1 : 0, DisplayHeight(dpy, scr) > 0 ? 1 : 0);
  int attrs[] = { GLX_RGBA, GLX_DOUBLEBUFFER, GLX_RED_SIZE, 8, GLX_GREEN_SIZE, 8, GLX_BLUE_SIZE, 8, GLX_DEPTH_SIZE, 16, None };
  XVisualInfo *vi = glXChooseVisual(dpy, scr, attrs);
  if (!vi) { printf("no visual\n"); return 1; }
  printf("visual depth %d class %d\n", vi->depth, vi->class);
  XSetWindowAttributes swa;
  memset(&swa, 0, sizeof swa);
  swa.colormap = XCreateColormap(dpy, root, vi->visual, AllocNone);
  swa.event_mask = ExposureMask | KeyPressMask | StructureNotifyMask;
  swa.background_pixel = 0;
  Window win = XCreateWindow(dpy, root, 0, 0, W, H, 0, vi->depth, InputOutput, vi->visual, CWColormap | CWEventMask | CWBackPixel, &swa);
  XStoreName(dpy, win, "glxspin");
  Atom del = XInternAtom(dpy, "WM_DELETE_WINDOW", False);
  XSetWMProtocols(dpy, win, &del, 1);
  XMapWindow(dpy, win);
  for (;;) { XEvent ev; XNextEvent(dpy, &ev); if (ev.type == Expose) { printf("expose %dx%d\n", ev.xexpose.width, ev.xexpose.height); break; } }
  GLXContext ctx = glXCreateContext(dpy, vi, NULL, True);
  glXMakeCurrent(dpy, win, ctx);
  XWindowAttributes wa;
  XGetWindowAttributes(dpy, win, &wa);
  printf("window %dx%d\n", wa.width, wa.height);
  glViewport(0, 0, wa.width, wa.height);

  GenBuffersFn genBuffers = (GenBuffersFn)glXGetProcAddressARB((const GLubyte *)"glGenBuffersARB");
  printf("glGenBuffersARB %s\n", genBuffers ? "found" : "missing");
  if (genBuffers) { GLuint b[2] = { 0, 0 }; genBuffers(2, b); printf("buffers %s\n", b[0] && b[1] && b[0] != b[1] ? "made" : "not made"); }

  GLuint prog = 0;
  GLint res = -1;
  Uniform2fFn uniform2f = NULL;
  UIntFn useProgram = NULL;
  if (glsl) {
    CreateShaderFn createShader = (CreateShaderFn)glXGetProcAddressARB((const GLubyte *)"glCreateShader");
    ShaderSourceFn shaderSource = (ShaderSourceFn)glXGetProcAddressARB((const GLubyte *)"glShaderSource");
    UIntFn compile = (UIntFn)glXGetProcAddressARB((const GLubyte *)"glCompileShader");
    CreateProgramFn createProgram = (CreateProgramFn)glXGetProcAddressARB((const GLubyte *)"glCreateProgram");
    AttachFn attach = (AttachFn)glXGetProcAddressARB((const GLubyte *)"glAttachShader");
    UIntFn link = (UIntFn)glXGetProcAddressARB((const GLubyte *)"glLinkProgram");
    LocFn loc = (LocFn)glXGetProcAddressARB((const GLubyte *)"glGetUniformLocation");
    useProgram = (UIntFn)glXGetProcAddressARB((const GLubyte *)"glUseProgram");
    uniform2f = (Uniform2fFn)glXGetProcAddressARB((const GLubyte *)"glUniform2f");
    GLuint sh = createShader(GL_FRAGMENT_SHADER);
    const char *parts[2] = { "#version 120\n", FRAG };
    shaderSource(sh, 2, parts, NULL);
    compile(sh);
    prog = createProgram();
    attach(prog, sh);
    link(prog);
    res = loc(prog, "res");
    printf("glsl program %s, res at %d\n", prog ? "made" : "not made", res);
  }

  /* a checker texture: glTexImage2D's nine arguments, three of them on the stack */
  static unsigned char tex[16 * 16 * 3];
  for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) {
    unsigned char *t = tex + (y * 16 + x) * 3, on = ((x >> 2) ^ (y >> 2)) & 1;
    t[0] = on ? 240 : 30; t[1] = on ? 200 : 60; t[2] = on ? 40 : 160;
  }
  GLuint texName;
  glGenTextures(1, &texName);
  glBindTexture(GL_TEXTURE_2D, texName);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB, 16, 16, 0, GL_RGB, GL_UNSIGNED_BYTE, tex);

  static const GLfloat fan[] = { 0, 0, 0.9f, 0, 0.64f, 0.64f, 0, 0.9f, -0.64f, 0.64f, -0.9f, 0, -0.64f, -0.64f, 0, -0.9f, 0.64f, -0.64f, 0.9f, 0 };
  static const GLubyte fanColors[] = { 255, 255, 255, 255, 0, 0, 255, 128, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 128, 0, 255, 255, 0, 0 };
  int frame = 0, quit = 0;
  while (!quit && frame < FRAMES) {
    while (XPending(dpy)) {
      XEvent ev;
      XNextEvent(dpy, &ev);
      if (ev.type == KeyPress) quit = 1;
      if (ev.type == ClientMessage && (Atom)ev.xclient.data.l[0] == del) quit = 1;
    }
    float t = frame * 0.25f;
    glClearColor(0.1f + 0.05f * frame, 0.15f, 0.2f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    glOrtho(-1.333, 1.333, -1.0, 1.0, -2.0, 2.0);       /* six doubles, XMM0-XMM5 */
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();

    /* the textured quad, behind */
    glEnable(GL_TEXTURE_2D);
    glColor4ub(255, 255, 255, 255);
    glBegin(GL_QUADS);
    glTexCoord2f(0, 0); glVertex2f(-1.2f, -0.9f);
    glTexCoord2f(2, 0); glVertex2f(-0.2f, -0.9f);
    glTexCoord2f(2, 2); glVertex2f(-0.2f, 0.1f);
    glTexCoord2f(0, 2); glVertex2f(-1.2f, 0.1f);
    glEnd();
    glDisable(GL_TEXTURE_2D);

    /* the fan, turning: floats mixed with nothing else, then a translate in doubles */
    glPushMatrix();
    glTranslated(0.5, 0.2, 0.0);
    glRotatef(t * 40.0f, 0.0f, 0.0f, 1.0f);
    glScalef(0.6f, 0.6f, 1.0f);
    glEnableClientState(GL_VERTEX_ARRAY);
    glEnableClientState(GL_COLOR_ARRAY);
    glVertexPointer(2, GL_FLOAT, 0, fan);
    glColorPointer(3, GL_UNSIGNED_BYTE, 0, fanColors);
    glDrawArrays(GL_TRIANGLE_FAN, 0, 10);
    glDisableClientState(GL_COLOR_ARRAY);
    glDisableClientState(GL_VERTEX_ARRAY);
    glPopMatrix();

    /* immediate triangles: glColor3f's floats, glVertex3f's, glRecti's integers */
    glBegin(GL_TRIANGLES);
    glColor3f(1.0f, 0.2f, 0.2f); glVertex3f(-1.0f + 0.05f * frame, 0.4f, 0.0f);
    glColor3f(0.2f, 1.0f, 0.2f); glVertex3f(-0.6f + 0.05f * frame, 0.95f, 0.0f);
    glColor3f(0.2f, 0.2f, 1.0f); glVertex3f(-0.2f + 0.05f * frame, 0.4f, 0.0f);
    glEnd();
    glColor3d(0.9, 0.9, 0.3);
    glPushMatrix();
    glScaled(0.1, 0.1, 1.0);
    glRecti(2 + frame, -9, 6 + frame, -5);
    glPopMatrix();

    if (prog) {
      useProgram(prog);
      uniform2f(res, (float)W, (float)H);                 /* an int in EDI, floats in XMM0 and XMM1 */
      if (draw) glRectf(0.2f, -0.9f, 1.2f, -0.4f);
      useProgram(0);
    }

    glReadPixels(0, 0, W, H, GL_RGBA, GL_UNSIGNED_BYTE, px);   /* seven arguments, one on the stack */
    printf("frame %d %08x\n", frame, fnv(px, sizeof px));
    if (dir && (frame == 0 || frame == FRAMES / 2 || frame == FRAMES - 1)) ppm(dir, frame);
    glXSwapBuffers(dpy, win);
    frame++;
  }
  glXMakeCurrent(dpy, None, NULL);
  glXDestroyContext(dpy, ctx);
  XFree(vi);
  XDestroyWindow(dpy, win);
  XCloseDisplay(dpy);
  printf("done %d frames\n", frame);
  return 0;
}
