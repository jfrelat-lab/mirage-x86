/* xlayout.c -- the offsets of the Xlib and GLX structures a program reads or fills itself, as the
 * compiler lays them out: built for x86-64 and for i386 (tools/x64-gl/build.mjs --layout), its output is
 * what src/hle/x11-64.js's tables were taken from. Measured, not counted by hand. */
#define XLIB_ILLEGAL_ACCESS 1
#include <stdio.h>
#include <stddef.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>

#define O(T, f) printf("%s.%s %zu\n", #T, #f, offsetof(T, f))
#define S(T) printf("sizeof %s %zu\n", #T, sizeof(T))

int main(void) {
  S(Display); O(Display, fd); O(Display, proto_major_version); O(Display, proto_minor_version); O(Display, vendor);
  O(Display, byte_order); O(Display, bitmap_unit); O(Display, bitmap_pad); O(Display, bitmap_bit_order); O(Display, nformats);
  O(Display, pixmap_format); O(Display, release); O(Display, qlen); O(Display, max_request_size); O(Display, display_name);
  O(Display, default_screen); O(Display, nscreens); O(Display, screens); O(Display, motion_buffer); O(Display, min_keycode); O(Display, max_keycode);
  S(Screen); O(Screen, display); O(Screen, root); O(Screen, width); O(Screen, height); O(Screen, mwidth); O(Screen, mheight);
  O(Screen, ndepths); O(Screen, depths); O(Screen, root_depth); O(Screen, root_visual); O(Screen, default_gc); O(Screen, cmap);
  O(Screen, white_pixel); O(Screen, black_pixel); O(Screen, max_maps); O(Screen, min_maps); O(Screen, backing_store);
  O(Screen, save_unders); O(Screen, root_input_mask);
  S(Visual); O(Visual, visualid); O(Visual, class); O(Visual, red_mask); O(Visual, green_mask); O(Visual, blue_mask);
  O(Visual, bits_per_rgb); O(Visual, map_entries);
  S(Depth); O(Depth, depth); O(Depth, nvisuals); O(Depth, visuals);
  S(ScreenFormat); O(ScreenFormat, depth); O(ScreenFormat, bits_per_pixel); O(ScreenFormat, scanline_pad);
  S(XVisualInfo); O(XVisualInfo, visual); O(XVisualInfo, visualid); O(XVisualInfo, screen); O(XVisualInfo, depth); O(XVisualInfo, class);
  O(XVisualInfo, red_mask); O(XVisualInfo, green_mask); O(XVisualInfo, blue_mask); O(XVisualInfo, colormap_size); O(XVisualInfo, bits_per_rgb);
  S(XSetWindowAttributes); O(XSetWindowAttributes, background_pixmap); O(XSetWindowAttributes, background_pixel);
  O(XSetWindowAttributes, border_pixmap); O(XSetWindowAttributes, border_pixel); O(XSetWindowAttributes, bit_gravity);
  O(XSetWindowAttributes, win_gravity); O(XSetWindowAttributes, backing_store); O(XSetWindowAttributes, backing_planes);
  O(XSetWindowAttributes, backing_pixel); O(XSetWindowAttributes, save_under); O(XSetWindowAttributes, event_mask);
  O(XSetWindowAttributes, do_not_propagate_mask); O(XSetWindowAttributes, override_redirect); O(XSetWindowAttributes, colormap);
  O(XSetWindowAttributes, cursor);
  S(XWindowAttributes); O(XWindowAttributes, x); O(XWindowAttributes, y); O(XWindowAttributes, width); O(XWindowAttributes, height);
  O(XWindowAttributes, border_width); O(XWindowAttributes, depth); O(XWindowAttributes, visual); O(XWindowAttributes, root);
  O(XWindowAttributes, class); O(XWindowAttributes, bit_gravity); O(XWindowAttributes, win_gravity); O(XWindowAttributes, backing_store);
  O(XWindowAttributes, backing_planes); O(XWindowAttributes, backing_pixel); O(XWindowAttributes, save_under);
  O(XWindowAttributes, colormap); O(XWindowAttributes, map_installed); O(XWindowAttributes, map_state);
  O(XWindowAttributes, all_event_masks); O(XWindowAttributes, your_event_mask); O(XWindowAttributes, do_not_propagate_mask);
  O(XWindowAttributes, override_redirect); O(XWindowAttributes, screen);
  S(XEvent); O(XAnyEvent, type); O(XAnyEvent, serial); O(XAnyEvent, send_event); O(XAnyEvent, display); O(XAnyEvent, window);
  O(XKeyEvent, root); O(XKeyEvent, subwindow); O(XKeyEvent, time); O(XKeyEvent, x); O(XKeyEvent, y); O(XKeyEvent, x_root);
  O(XKeyEvent, y_root); O(XKeyEvent, state); O(XKeyEvent, keycode); O(XKeyEvent, same_screen); O(XButtonEvent, button);
  O(XMotionEvent, is_hint);
  O(XExposeEvent, x); O(XExposeEvent, y); O(XExposeEvent, width); O(XExposeEvent, height); O(XExposeEvent, count);
  O(XConfigureEvent, event); O(XConfigureEvent, window); O(XConfigureEvent, x); O(XConfigureEvent, y); O(XConfigureEvent, width);
  O(XConfigureEvent, height); O(XConfigureEvent, border_width); O(XConfigureEvent, above); O(XConfigureEvent, override_redirect);
  O(XClientMessageEvent, message_type); O(XClientMessageEvent, format); O(XClientMessageEvent, data);
  O(XFocusChangeEvent, mode); O(XFocusChangeEvent, detail);
  O(XMapEvent, event); O(XMapEvent, window); O(XMapEvent, override_redirect);
  S(XSizeHints); S(XWMHints); S(XClassHint); S(XTextProperty); O(XTextProperty, value); O(XTextProperty, encoding);
  O(XTextProperty, format); O(XTextProperty, nitems);
  S(XColor); O(XColor, pixel); O(XColor, red); O(XColor, green); O(XColor, blue); O(XColor, flags);
  S(XGCValues); O(XGCValues, function); O(XGCValues, plane_mask); O(XGCValues, foreground); O(XGCValues, background);
  O(XGCValues, line_width); O(XGCValues, line_style); O(XGCValues, cap_style); O(XGCValues, join_style); O(XGCValues, fill_style);
  O(XGCValues, fill_rule); O(XGCValues, arc_mode); O(XGCValues, tile); O(XGCValues, stipple); O(XGCValues, ts_x_origin);
  O(XGCValues, ts_y_origin); O(XGCValues, font); O(XGCValues, subwindow_mode); O(XGCValues, graphics_exposures);
  O(XGCValues, clip_x_origin); O(XGCValues, clip_y_origin); O(XGCValues, clip_mask); O(XGCValues, dash_offset); O(XGCValues, dashes);
  S(XImage); O(XImage, data); O(XImage, bytes_per_line); O(XImage, bits_per_pixel); O(XImage, red_mask); O(XImage, obdata); O(XImage, f);
  return 0;
}
