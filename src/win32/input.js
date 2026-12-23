// input.js — the visitor's keys and mouse as Windows posts them to the program (src/win32/api.js).

// A PC scancode (set 1) to its Windows virtual key, for a US layout.
const SCAN_VK = (() => {
  const t = {}, row = (start, keys) => [...keys].forEach((c, i) => { t[start + i] = c.charCodeAt(0); });
  row(0x02, '1234567890'); row(0x10, 'QWERTYUIOP'); row(0x1e, 'ASDFGHJKL'); row(0x2c, 'ZXCVBNM');
  Object.assign(t, { 0x01: 0x1b, 0x0c: 0xbd, 0x0d: 0xbb, 0x0e: 0x08, 0x0f: 0x09, 0x1a: 0xdb, 0x1b: 0xdd, 0x1c: 0x0d, 0x1d: 0x11, 0x27: 0xba,
    0x28: 0xde, 0x29: 0xc0, 0x2a: 0x10, 0x2b: 0xdc, 0x33: 0xbc, 0x34: 0xbe, 0x35: 0xbf, 0x36: 0x10, 0x37: 0x6a, 0x38: 0x12, 0x39: 0x20, 0x3a: 0x14 });
  for (let i = 0; i < 10; i++) t[0x3b + i] = 0x70 + i;               // F1-F10
  Object.assign(t, { 0x57: 0x7a, 0x58: 0x7b, 0x47: 0x24, 0x48: 0x26, 0x49: 0x21, 0x4b: 0x25, 0x4d: 0x27, 0x4f: 0x23, 0x50: 0x28, 0x51: 0x22, 0x52: 0x2d, 0x53: 0x2e });
  return t;
})();
export const scanToVk = (scan, ext) => (ext && scan === 0x1c ? 0x0d : SCAN_VK[scan & 0x7f] || 0);

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function inputPart(shared) {
  const { wm, st, shownTop, zKey, topRect, win, isDrop, screenOrigin, deskMode, tables, topOf, coversOf, topmost, raise, invalidate } = shared;
  /*
   * The visitor's input, as Windows posts it to the window: a key by its PC scancode (set 1; 0xE0-
   * prefixed keys `ext`) as WM_KEYDOWN / WM_KEYUP (Alt as WM_SYSKEY*), the scancode in lParam's bits
   * 16-23 where WinQuake's MapKey reads it, the virtual key in wParam.
   *
   * The mouse comes two ways. Free, it is where the visitor points on the screen (mouseAt): over the
   * window's frame the window manager answers -- the caption drags the window, the close button
   * posts WM_CLOSE -- and over its client area the program gets WM_MOUSEMOVE and button messages in
   * client coordinates. Captured -- the program hid the cursor or clipped it to its window and keeps
   * putting it back, as a game does to aim; captures() tells the page to lock the pointer -- its moves are added to the cursor
   * (mouseMove), kept inside the clip, and every button is the program's: WinQuake recentres the
   * cursor with SetCursorPos each frame and turns by the difference.
   */
  const clientLp = () => { const c = wm.client(); return ((((st.mouseY | 0) - c.y) & 0xffff) << 16 | (((st.mouseX | 0) - c.x) & 0xffff)) >>> 0; };
  // The window under the pointer (main-window client coordinates): the one with the capture, else the
  // highest visible popup there or the main window, down to its deepest visible child; null for the
  // main window itself (its messages as before). A disabled window gets nothing.
  // The top-level window whose close box is at (X, Y) on a dialog application's desktop, or 0: the topmost
  // window there, its caption's box as wm.js draws it (WS_SYSMENU).
  const deskCloseAt = (X, Y) => {
    const tops = [...st.wins.values()].filter(shownTop).sort((a, c) => zKey(c) - zKey(a));
    const t = tops.find((w) => { const r = topRect(w); return X >= r.l && X < r.r && Y >= r.t && Y < r.b; });
    if (!t) return 0;
    const r = topRect(t), { b, cap } = r.f, style = t.main ? st.style : t.style;
    if (!cap || !(style & 0x80000)) return 0;
    const bx = r.r - b - 2 - 16, by = r.t + b + 2;
    return X >= bx && X < bx + 16 && Y >= by && Y < by + 14 ? (t.main ? st.hwnd : t.hwnd) : 0;
  };
  const windowAt = (X, Y) => {
    if (st.capture && win(st.capture)) return st.capture;
    const size = (h) => { if (h === st.hwnd) return { w: st.w, h: st.h }; const w = win(h); return w && isDrop(w) && !w.dropped ? { w: w.w, h: Math.min(w.h, w.fieldH || 21) } : w; };
    const inside = (h, px, py) => { const w = size(h), o = screenOrigin(h); return px >= o.x && py >= o.y && px < o.x + w.w && py < o.y + w.h; };
    const deepest = (h) => {
      // A group box, and a static without SS_NOTIFY, let the mouse through to what is under them (HTTRANSPARENT).
      const clear = (c) => (c.cls === 'button' && (c.style & 15) === 7) || (c.cls === 'static' && !(c.style & 0x100));
      const kids = [...st.wins.values()].filter((c) => c.parent === h && !c.dead && c.visible && (c.style & 0x40000000) && !clear(c) && inside(c.hwnd, X, Y)).sort((a, b) => !!a.dropped - !!b.dropped);
      return kids.length ? deepest(kids[kids.length - 1].hwnd) : h;
    };
    const pops = [...st.wins.values()].filter((w) => !w.main && !w.dead && w.visible && !(w.style & 0x40000000) && inside(w.hwnd, X, Y));
    if (!pops.length && deskMode() && !(st.shown && inside(st.hwnd, X, Y))) return -1;   // the desktop
    // On a dialog application's desktop the topmost of them, the main window among them; else the popups
    // over the main window, the last made on top.
    if (deskMode() && st.shown && win(st.hwnd) && inside(st.hwnd, X, Y)) pops.push(win(st.hwnd));
    if (deskMode()) pops.sort((a, b) => zKey(a) - zKey(b));
    const h = deepest(pops.length ? (pops[pops.length - 1].main ? st.hwnd : pops[pops.length - 1].hwnd) : st.hwnd);
    for (let w = win(h); w; w = w.main || !(w.style & 0x40000000) ? null : win(w.parent)) if (w.enabled === false) return -1;   // up to its top-level window
    return h === st.hwnd ? null : h;
  };
  // A mouse message to the window under the pointer, in its client coordinates.
  const postMouse = (msg, wp) => {
    const X = st.mouseX | 0, Y = st.mouseY | 0;                          // the screen's
    const h = st.wins.size > 1 ? windowAt(X, Y) : null;
    if (h === -1) return;
    if (!h && !deskMode()) { st.msgs.push({ msg, wp, lp: clientLp() }); return; }
    const o = screenOrigin(h || st.hwnd); if (!h) { st.msgs.push({ msg, wp, lp: (((Y - o.y) & 0xffff) << 16 | ((X - o.x) & 0xffff)) >>> 0 }); return; }
    st.msgs.push({ msg, wp, lp: (((Y - o.y) & 0xffff) << 16 | ((X - o.x) & 0xffff)) >>> 0, hwnd: h });
  };
  // Hidden or clipped AND put back by the program, again and again: a game that aims by the difference.
  // StarCraft hides Windows' cursor and clips it to its screen, but draws its own where the visitor
  // points -- locking the pointer gave it moves scaled by the page instead, and a pane that refuses
  // the lock no click at all. It sets the cursor's place three times; WinQuake does so every frame.
  const captured = () => (!!st.clip || (st.cursorCount | 0) < 0) && (st.warps | 0) >= 8;
  // ... or the mouse read raw (WM_INPUT) while clipped or hidden: SDL 2's relative mode, which warps nothing.
  const rawGrab = () => !!st.rawMouse && (!!st.clip || (st.cursorCount | 0) < 0);
  // A raw mouse report (modern.js, GetRawInputData): a move, or usButtonFlags; its handle one of 256 kept.
  const rawInput = (dx, dy, flags) => {
    if (!st.rawMouse) return;
    const h = 0x7c0000 + (st.rawSeq = ((st.rawSeq | 0) + 1) & 0xff);
    (st.rawIn ||= new Map()).set(h, { dx: dx | 0, dy: dy | 0, flags });
    st.msgs.push({ msg: 0xff, wp: 0, lp: h, ...(st.rawMouse.hwnd && st.rawMouse.hwnd !== st.hwnd ? { hwnd: st.rawMouse.hwnd } : {}) });
  };
  // A drag moves the window where the visitor points; the move takes effect at the program's next
  // PeekMessage or GetMessage, which delivers WM_MOVE before anything else -- as Windows' drag loop
  // sends it -- so a program learns of it before it looks: WinQuake compares GetWindowRect with the
  // place it remembers every frame and puts its window back there when they differ.
  const postMove = () => { st.pendingMove = { x: wm.drag ? wm.drag.x : st.x, y: wm.drag ? wm.drag.y : st.y }; };
  const takeMove = () => {
    const p = st.pendingMove; st.pendingMove = null;
    st.x = p.x; st.y = p.y; wm.dirty = true;
    const c = wm.client(); return ((c.y & 0xffff) << 16 | (c.x & 0xffff)) >>> 0;
  };
  const free = () => !captured() && !rawGrab() && wm.framed();
  // An item of the menu bar pressed: its popup opened, the program told (WM_INITMENU, WM_INITMENUPOPUP);
  // a command on the bar itself is WM_COMMAND at once.
  const openMenu = (l) => {
    if (!(l.it.flags & 0x10)) { if (!(l.it.flags & 3)) st.msgs.push({ msg: 0x111, wp: l.it.id, lp: 0 }); return; }
    if (l.it.flags & 3) return;
    st.msgs.push({ msg: 0x116, wp: st.menu, lp: 0 }, { msg: 0x117, wp: l.it.sub, lp: l.i });
    wm.openPopup(l.i); wm.redraw();
  };
  tables.input = {
    key(down, scan, ext = false) {
      const vk = scanToVk(scan, ext), alt = vk === 0x12;
      if (down) st.keys.add(vk); else st.keys.delete(vk);
      if (st.di) st.di.key(down, scan, ext);
      // To the window with the focus: the main one, or another (Half-Life's engine window, over its launcher).
      const to = st.focus && st.focus !== st.hwnd && win(st.focus) && !win(st.focus).dead ? { hwnd: st.focus } : {};
      st.msgs.push({ msg: (alt ? 0x104 : 0x100) + (down ? 0 : 1), wp: vk, lp: (1 | (scan & 0xff) << 16 | (ext ? 1 << 24 : 0) | (down ? 0 : 0xc0000000)) >>> 0, ...to });
    },
    captures: () => captured() || rawGrab() || !!(st.di && st.di.exclusive()),
    leave() { st.pointerIn = false; wm.moveCursor(); },             // the pointer left the screen: no cursor drawn
    mouseAt(X, Y) {                                                 // free: a point of the screen
      if (st.di && st.mouseX !== undefined) st.di.move((X | 0) - st.mouseX, (Y | 0) - st.mouseY);
      st.mouseX = X | 0; st.mouseY = Y | 0; st.pointerIn = true;
      if (wm.popup) { const r = wm.popupHit(X, Y); const h = r === null ? -1 : r; if (h !== wm.popup.hover) { wm.popup.hover = h; wm.redraw(); return; } }
      wm.moveCursor();
      if (wm.drag) { wm.drag.x = X - wm.drag.dx; wm.drag.y = Y - wm.drag.dy; postMove(); return; }
      if (!free() || wm.hit(X, Y) === 'client') postMouse(0x200, st.buttons | 0);
    },
    mouseMove(dx, dy) {                                             // captured: a move
      if (st.di) st.di.move(dx | 0, dy | 0);
      let X = (st.mouseX ?? (st.w >> 1)) + dx, Y = (st.mouseY ?? (st.h >> 1)) + dy;
      if (st.clip) { X = Math.max(st.clip.l, Math.min(st.clip.r - 1, X)); Y = Math.max(st.clip.t, Math.min(st.clip.b - 1, Y)); }
      st.mouseX = X; st.mouseY = Y;
      postMouse(0x200, st.buttons | 0); rawInput(dx, dy, 0);
    },
    mouseButton(b, down) {                                          // 0 left, 1 right, 2 middle
      const X = st.mouseX | 0, Y = st.mouseY | 0;
      // The menu bar's popup open: a click on a command is WM_COMMAND (on the button's release, as
      // Windows), on another of the bar's items opens that one, anywhere else closes it.
      if (wm.popup && b === 0) {
        const r = wm.popupHit(X, Y);
        if (r !== null) {
          const it = r >= 0 && st.gdi.get(wm.popup.menu).items[r];
          if (!down && it && !(it.flags & 0x813) && !(it.flags & 0x10)) { wm.closePopup(); wm.redraw(); st.msgs.push({ msg: 0x111, wp: it.id, lp: 0 }); }
          return;
        }
        if (!down) return;
        const was = wm.popup.bar; wm.closePopup(); wm.redraw();
        if (wm.hit(X, Y) !== 'menu') return;
        const l = wm.menuLayout().find((q) => X >= q.x && X < q.x + q.w);
        if (!l || l.i === was) return;
        return openMenu(l);
      }
      if (free() && b === 0 && down && wm.hit(X, Y) === 'menu') {
        const l = wm.menuLayout().find((q) => X >= q.x && X < q.x + q.w);
        if (l) openMenu(l);
        return;
      }
      if (free() && b === 0) {
        if (!down && wm.drag) { postMove(); wm.drag = null; return; }
        if (!down && wm.closeArmed) { wm.closeArmed = false; wm.redraw(); if (wm.hit(X, Y) === 'close') st.msgs.push({ msg: 0x10, wp: 0, lp: 0 }); return; }
        const where = wm.hit(X, Y);
        if (down && where === 'caption') { wm.drag = { dx: X - (st.x | 0), dy: Y - (st.y | 0), x: st.x | 0, y: st.y | 0 }; return; }
        if (down && where === 'close') { wm.closeArmed = true; wm.redraw(); return; }
        if (where !== 'client') return;
      } else if (free() && wm.hit(X, Y) !== 'client') return;
      // On a dialog application's desktop, a window's close box (its frame's, ncPaint's): pressed and let go on
      // it, WM_CLOSE to that window. Java2Demo's frame (AWT's toolkit window the hidden main one) closed so.
      if (b === 0 && deskMode() && !captured()) {
        const h = deskCloseAt(X, Y);
        if (down && h) { st.closeArmed = h; return; }
        if (!down && st.closeArmed) { const was = st.closeArmed; st.closeArmed = null; if (h === was) st.msgs.push({ msg: 0x10, wp: 0, lp: 0, ...(was !== st.hwnd ? { hwnd: was } : {}) }); return; }
      }
      const bit = [1, 2, 0x10][b], msg = [0x201, 0x204, 0x207][b] + (down ? 0 : 1);
      // A press on a dialog application's window brings it to the top, painted again whole.
      if (down && deskMode()) {
        const at = windowAt(X, Y), t = at === -1 ? null : topOf(at || st.hwnd);
        if (t && coversOf(t.main ? st.hwnd : t.hwnd).length) {
          const was = topmost(); raise(t.main ? st.hwnd : t.hwnd); invalidate(t.main ? st.hwnd : t.hwnd, true, true);
          if (was) was.ncDirty = true, invalidate(was.main ? st.hwnd : was.hwnd, false);   // its caption, inactive now
        }
      }
      st.buttons = down ? (st.buttons | 0) | bit : (st.buttons | 0) & ~bit;
      rawInput(0, 0, [1, 4, 0x10][b] << (down ? 0 : 1));
      if (st.di) st.di.button(b, down);
      postMouse(msg, st.buttons);
    },
  };
  Object.assign(shared, { takeMove });
}
