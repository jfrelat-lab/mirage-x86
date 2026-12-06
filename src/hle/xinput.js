// xinput.js — libXi.so.6 for an X program on MIRAGE's libX11 (src/hle/x11.js): the X Input extension
// answered "not present". The real libXi cannot sit on that libX11: it talks to the server through
// Xlib's internals (_XReply, XextFindDisplay). Blender's GHOST asks XGetExtensionVersion for its tablet
// and goes on without one when the answer is NULL; the other entry points answer "no device".

const SIG = 'u'.repeat(8);

/** The library, for installHLE (src/hle/index.js), beside x11.js's libX11 and libXext. */
export function xinput() {
  const none = () => 0;
  const fns = {
    XGetExtensionVersion: none,                                  // NULL: no XInputExtension
    XListInputDevices: (x, d, count) => { if (count) x.w32(count, 0); return 0; },
    XFreeDeviceList: none, XOpenDevice: none, XCloseDevice: none, XSelectExtensionEvent: none,
    XGetSelectedExtensionEvents: none, XQueryDeviceState: none, XFreeDeviceState: none,
  };
  return { soname: 'libXi.so.6', links: ['libXi.so'], dir: '/usr/X11R6/lib', fns: Object.fromEntries(Object.entries(fns).map(([n, f]) => [n, [SIG, f]])) };
}
