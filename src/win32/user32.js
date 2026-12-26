// user32.js — user32.dll of src/win32/api.js: its table, over the windows of src/win32/windows.js.
import { ansi } from './common.js';
import { findResource, loadString, resId } from './classic.js';
import { scanToVk } from './input.js';
import { frameWidth } from './wm.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function user32Part(shared) {
  const { createWindow, screenOrigin, st, win, wm, invalidate, deskMode, endDesk, activeFrames, dcFor, promote, uncoverRect, raise, send, ACTIVATE,
    resize, TASKBAR, sizeLp, paintOrder, isAncestor, placeOther, mainOrigin, windowPos, takeSent, firstMsg, guiThread, paintFor, putMsg,
    timerFor, keyHook, timerNext, msgAt, ncPaint, procOf, MSG64, defWindow, destroyOther, popFrame, messageBox, formatC, createDialog,
    modal, dlgFocus, activateOther, elsewhere, sendAcross, mirageReturn, hwndOfDC, eraseWith, ctlBrush } = shared;
  let takeMove, gdi32;
  shared.late.push(() => ({ takeMove, gdi32 } = shared));   // defined by a later part
  // The procedure a message goes to, and its arguments -- or null. WM_TIMER with a procedure in lParam goes to
  // that one, with the time in its place (TIMERPROC).
  const dispatched = (x, m) => {
    const o = msgAt(x), msg = x.r32(m + o.msg), timed = msg === 0x113 && x.r32(m + o.lp);
    if (msg === 0x0f) ncPaint(x, x.r32(m) || st.hwnd);
    const fn = timed || procOf(x.r32(m)); if (!fn) { if (msg === 0x0f) st.invalid.delete(x.r32(m)); return null; }
    return { fn, args: [x.r32(m), msg, x.r32(m + o.wp), timed ? x.r32(m + o.time) : x.r32(m + o.lp) | 0] };
  };
  const user32 = {
    // The window: one, the size it was made or the display mode set; its DC and GL go to the backend.
    // The window: its client area is what a framed window keeps inside the frame AdjustWindowRectEx adds;
    // its procedure is its class's (by name or by atom), which DispatchMessageA calls.
    CreateWindowExA: ['upppiiiippp' + 'p', (x, ex, cls, title, style, X, Y, w, h, parent, menu) => createWindow(x, cls, style, w, h, false, X, Y, title, parent, menu, ex)],
    CreateWindowExW: ['upppiiiippp' + 'p', (x, ex, cls, title, style, X, Y, w, h, parent, menu) => createWindow(x, cls, style, w, h, true, X, Y, title, parent, menu, ex)],
    // A display mode: the screen becomes it and the program's window fills it (a full-screen program
    // draws at that size); NULL gives the desktop back, where a framed window sits.
    // CDS_TEST (2) only asks whether the mode would do: it would (DISP_CHANGE_SUCCESSFUL), nothing changes.
    ChangeDisplaySettingsExA: ['ppppp', (x, name, dm, hwnd, flags) => user32.ChangeDisplaySettingsA[1](x, dm, flags)],
    // EnumDisplayDevicesA: one adapter, the primary, attached to the desktop (DISPLAY_DEVICEA: its name at 4,
    // its string at 36, StateFlags at 164).
    // Only as much as the structure's cb says: the Java 2 Runtime's AWT passes an older one (no DeviceID, no
    // DeviceKey, 168 bytes on its stack), and the 424 bytes written over it took its return address.
    EnumDisplayDevicesA: ['pupu', (x, dev, i, dd) => {
      if (i !== 0 || !dd) return 0;
      const cb = Math.min(424, x.r32(dd) || 424); if (cb < 168) return 0;
      x.write(dd + 4, new Uint8Array(cb - 4)); x.write(dd + 4, Uint8Array.from('\\\\.\\DISPLAY1\0', (c) => c.charCodeAt(0)));
      x.write(dd + 36, Uint8Array.from('MIRAGE Display Adapter\0', (c) => c.charCodeAt(0))); x.w32(dd + 164, 0x5); return 1;   // ATTACHED_TO_DESKTOP | PRIMARY_DEVICE
    }],
    // GetWindowInfo: WINDOWINFO -- the window's and its client area's rectangles on the screen, its styles,
    // whether it is active, its borders.
    GetWindowInfo: ['pp', (x, hwnd, wi) => {
      const r = x.win.heapAlloc(16); user32.GetWindowRect[1](x, hwnd, r); const outer = [0, 4, 8, 12].map((o) => x.r32(r + o) | 0); x.win.heapFree(r);
      const o = screenOrigin(hwnd), w = hwnd === st.hwnd ? { w: st.w, h: st.h, style: st.style, ex: 0 } : win(hwnd) || { w: 0, h: 0, style: 0, ex: 0 };
      outer.forEach((v, i) => x.w32(wi + 4 + 4 * i, v)); [o.x, o.y, o.x + w.w, o.y + w.h].forEach((v, i) => x.w32(wi + 20 + 4 * i, v));
      x.w32(wi + 36, w.style >>> 0); x.w32(wi + 40, (w.ex | 0) >>> 0); x.w32(wi + 44, (st.activeWin || st.hwnd) === hwnd ? 1 : 0);
      x.w32(wi + 48, Math.max(0, o.x - outer[0])); x.w32(wi + 52, Math.max(0, outer[3] - o.y - w.h)); x.w16(wi + 56, 0); x.w16(wi + 58, 0x0400); return 1;
    }],
    // CreateAcceleratorTableA(ACCEL[n]: fVirt, key, cmd -- 6 bytes each): a table as LoadAccelerators makes.
    CreateAcceleratorTableA: ['pi', (x, p, n) => { const keys = []; for (let i = 0; i < n; i++) keys.push({ f: x.r8(p + 6 * i), key: x.r16(p + 6 * i + 2), id: x.r16(p + 6 * i + 4) }); return st.newHandle('accel', { keys }); }],
    ChangeDisplaySettingsA: ['pu', (x, dm, flags) => {
      if (flags & 2) return 0;
      if (dm) { st.w = x.r32(dm + 108) || st.w; st.h = x.r32(dm + 112) || st.h; st.modeSet = true; } else st.modeSet = false;
      wm.dirty = true; return 0;
    }],
    // A text up to an edit control's 32 KB (a licence shown in one: Quake III's setup), as WM_SETTEXT.
    SetWindowTextA: ['pp', (x, hwnd, t) => {
      if (hwnd === st.hwnd) { st.title = t ? x.str(t, 0x8000) : ''; wm.redraw(); } else if (win(hwnd)) { win(hwnd).title = t ? x.str(t, 0x8000) : ''; if (win(hwnd).sbr) win(hwnd).sbr.texts[0] = win(hwnd).title; invalidate(hwnd, true); }   // a status bar's: its first part's text
      if (deskMode() && win(hwnd) && (win(hwnd).main || !(win(hwnd).style & 0x40000000))) activeFrames(x, hwnd);   // a caption's title
      return 1;
    }],
    GetWindowTextA: ['ppi', (x, hwnd, buf, n) => { const t = hwnd === st.hwnd ? (st.title || '') : win(hwnd) ? win(hwnd).title || '' : ''; if (n > 0) x.write(buf, ansi(t.slice(0, n - 1) + '\0')); return Math.min(t.length, Math.max(0, n - 1)); }],
    // A point of the client area on the screen and back: the window's place and its frame.
    ClientToScreen: ['pp', (x, hwnd, p) => { const c = screenOrigin(hwnd); x.w32(p, (x.r32(p) | 0) + c.x); x.w32(p + 4, (x.r32(p + 4) | 0) + c.y); return 1; }],
    ScreenToClient: ['pp', (x, hwnd, p) => { const c = screenOrigin(hwnd); x.w32(p, (x.r32(p) | 0) - c.x); x.w32(p + 4, (x.r32(p + 4) | 0) - c.y); return 1; }],
    // MapWindowPoints: from one window's client coordinates to another's (0: the screen). Four arguments: its
    // stdcall return took five (20 bytes), and the Java 2 Runtime's AWT found its stack a dword off.
    MapWindowPoints: ['pppu', (x, from, to, pts, n) => {
      const a = from ? screenOrigin(from) : { x: 0, y: 0 }, b = to ? screenOrigin(to) : { x: 0, y: 0 }, dx = a.x - b.x, dy = a.y - b.y;
      for (let i = 0; i < n; i++) { x.w32(pts + 8 * i, (x.r32(pts + 8 * i) | 0) + dx); x.w32(pts + 8 * i + 4, (x.r32(pts + 8 * i + 4) | 0) + dy); }
      return ((dy & 0xffff) << 16 | (dx & 0xffff)) >>> 0;
    }],
    // A window's DC: the main window's own, or a view of the screen at the window's place (dcFor).
    GetDC: ['p', (x, hwnd) => dcFor(hwnd)], ReleaseDC: ['pp', () => 1],
    // The cursor's display count (hidden below zero) and its confinement: a program that hides it and
    // clips it to its window has the mouse to itself, and the page captures the pointer for it.
    ShowCursor: ['i', (x, show) => { st.cursorCount = (st.cursorCount | 0) + (show ? 1 : -1); wm.moveCursor(); return st.cursorCount; }],
    SetCursorPos: ['ii', (x, X, Y) => { st.mouseX = X; st.mouseY = Y; st.warps = (st.warps | 0) + 1; wm.moveCursor(); return 1; }], // The first ShowWindow: WM_SHOWWINDOW, the application and the window activated, the focus; it
    // returns that the window was hidden. UpdateWindow paints it once (WM_PAINT).
    ShowWindow: ['pi', (x, hwnd, cmd) => {
      // The main window gone -- or only a splash (a popup without a caption) -- and a captioned top-level
      // window shown: that one is the screen's (Pinball's table after its 1-pixel splash).
      const splash = !st.destroyed && (st.style & 0x80000000) && (st.style & 0xc00000) !== 0xc00000 && !st.mainDialog;
      if (hwnd !== st.hwnd && cmd !== 0 && (st.destroyed || (splash && win(hwnd) && (win(hwnd).style & 0xc00000) === 0xc00000))) promote(hwnd);
      if (hwnd !== st.hwnd) {
        const w = win(hwnd); if (!w) return 0;
        const was = w.visible ? 1 : 0; w.visible = cmd !== 0;
        if (w.visible && !was) invalidate(hwnd, true, true);
        else if (!w.visible && was) { if (!(w.style & 0x40000000)) uncoverRect(screenOrigin(hwnd), w.w, w.h, w); else invalidate(w.parent || st.hwnd, true, true); }
        // SW_SHOWNORMAL 1, SW_SHOWMAXIMIZED 3, SW_SHOW 5, SW_RESTORE 9 activate a top-level window, shown or not.
        if (w.visible && !(w.style & 0x40000000) && [1, 3, 5, 9].includes(cmd) && st.activeWin !== hwnd) {
          const prev = st.activeWin || st.hwnd; st.activeWin = hwnd; st.focus = hwnd; raise(hwnd); activeFrames(x, prev);
          return send(x, [...(was ? [] : [[0x18, 1, 0, hwnd]]), ...ACTIVATE.slice(1).map((m) => [...m, hwnd])], () => was, 8);
        }
        // WM_SHOWWINDOW only when that changes (a procedure that shows its window again on it, Half-Life's
        // launcher, went on for ever).
        return w.visible === !!was ? was : send(x, [[0x18, w.visible ? 1 : 0, 0, hwnd]], () => was, 8);
      }
      if (cmd !== 0) endDesk();
      if (st.mainDialog && cmd !== 0 && !st.shown) invalidate(hwnd, true, true);
      // SW_SHOWMAXIMIZED (3): the work area (above the taskbar), its frame beyond the screen's edges, as
      // Windows maximizes; WM_SIZE says SIZE_MAXIMIZED. Quake III's setup centres its wizard on its window
      // so maximized, and the wizard stood half off the screen.
      if (cmd === 3 && !st.maximized) {
        const { b } = wm.frame(); st.maximized = true; st.x = -b; st.y = -b; st.placed = true;
        resize(st.desk.w + 2 * b, st.desk.h - TASKBAR + 2 * b); st.needSize = true;
        if (st.active && st.shown) { st.needSize = false; return send(x, [[0x05, 2, sizeLp()], [0x03, 0, (((st.y + b) & 0xffff) << 16 | ((st.x + b) & 0xffff)) >>> 0]], () => 1, 8); }
      }
      if (st.active || cmd === 0) return st.shown ? 1 : 0;
      // Shown framed: the desktop and its frame drawn now, at the desktop's size -- a program that draws only
      // through Direct3D (Deltarune) never presents through GDI, and the screen kept its swap chain's size.
      const was = st.shown ? 1 : 0; st.shown = st.active = true; wm.dirty = true; if (!was) { st.invalid.add(hwnd); if (wm.framed()) wm.present(x.lx, null); }   // its first WM_PAINT due
      const sized = st.needSize ? [[0x05, st.maximized ? 2 : 0, sizeLp()], [0x03, 0, 0]] : []; st.needSize = false;   // its first showing: WM_SIZE, WM_MOVE (above)
      return send(x, [...ACTIVATE.slice(0, 1), ...sized, ...ACTIVATE.slice(1)], () => was, 8);
    }],
    UpdateWindow: ['p', (x, hwnd) => {
      if (st.mainDialog || hwnd !== st.hwnd) { const due = paintOrder().filter((h) => h === hwnd || isAncestor(hwnd, h)); return due.length ? send(x, due.map((h) => [0x0f, 0, 0, h]), () => 1, 4) : 1; }
      // A main window not shown has nothing to paint: Diablo's setup paints with a palette its loading
      // thread makes, and asserts when painted before (UpdateWindow after ShowWindow(SW_HIDE)).
      return st.shown ? send(x, [[0x0f, 0, 0]], () => 1, 4) : 1;
    }],
    // A window moved or sized: its new size, unless SWP_NOSIZE (1). WinQuake's video modes resize its
    // window this way (vid_mode 2: 806x625 with its frame, an 800x600 picture).
    SetWindowPos: ['ppiiiiu', (x, hwnd, after, X, Y, w, h, flags) => {
      // A child's place among its siblings (unless SWP_NOZORDER 4): HWND_TOP (0) first, HWND_BOTTOM (1) last,
      // else after `after` -- the order its dialog's Tab goes in, top first, as the dialog made them.
      const c = win(hwnd);
      if (c && !(flags & 4) && (c.style & 0x40000000) && (after === 0 || after === 1 || (win(after) && win(after).parent === c.parent))) {
        const all = [...st.wins.values()].filter((v) => v !== c), at = after === 0 ? all.findIndex((v) => v.parent === c.parent) : after === 1 ? -1 : all.indexOf(win(after)) + 1;
        if (at < 0 || after === 1) all.push(c); else all.splice(at, 0, c);
        st.wins.clear(); for (const v of all) st.wins.set(v.hwnd, v);
      }
      if (hwnd !== st.hwnd) return placeOther(x, hwnd, X, Y, w, h, flags, 28);
      if (flags & 0x40) endDesk();
      if (deskMode()) {
        if (st.shown) uncoverRect(mainOrigin(), st.w, st.h, win(st.hwnd));
        if (!(flags & 2)) { st.x = X; st.y = Y; } if (!(flags & 1)) { st.w = Math.max(1, w); st.h = Math.max(1, h); }
        if (flags & 0x40) st.shown = true; if (flags & 0x80) st.shown = false;
        invalidate(hwnd, true, true); return 1;
      }
      if (!(flags & 2)) { st.x = X; st.y = Y; st.placed = true; wm.dirty = true; }   // unless SWP_NOMOVE
      // SWP_SHOWWINDOW: a window not shown yet is, as ShowWindow does it, once it has its size.
      const show = flags & 0x40 && !st.shown;
      if (show) { st.shown = st.active = true; wm.dirty = true; st.invalid.add(hwnd); }
      const shownMsgs = show ? ACTIVATE : [];
      if (flags & 1) return show ? send(x, shownMsgs, () => 1, 28) : 1; // SWP_NOSIZE
      const w0 = st.w, h0 = st.h; resize(w, h);
      if (show && wm.framed()) wm.present(x.lx, null);
      // WM_WINDOWPOSCHANGED (its WINDOWPOS: where and how big, frame included), then WM_SIZE, the client
      // area's new size: SDL 2 learns of a new size from the first, others from the second.
      return show || st.w !== w0 || st.h !== h0 ? send(x, [...shownMsgs, [0x47, 0, windowPos(x, w, h, flags)], [0x05, 0, sizeLp()]], () => 1, 28) : 1;
    }],
    MoveWindow: ['piiiii', (x, hwnd, X, Y, w, h) => {
      if (hwnd !== st.hwnd) return placeOther(x, hwnd, X, Y, w, h, 0, 24);
      if (deskMode()) { if (st.shown) uncoverRect(mainOrigin(), st.w, st.h, win(st.hwnd)); st.x = X; st.y = Y; st.w = Math.max(1, w); st.h = Math.max(1, h); invalidate(hwnd, true, true); return 1; }
      st.x = X; st.y = Y; st.placed = true;
      const w0 = st.w, h0 = st.h; resize(w, h);
      return st.w !== w0 || st.h !== h0 ? send(x, [[0x47, 0, windowPos(x, w, h, 0)], [0x05, 0, sizeLp()]], () => 1, 24) : 1;
    }],
    GetAsyncKeyState: ['i', (x, vk) => (st.keys.has(vk) ? 0x8001 : 0)],
    GetCursorPos: ['p', (x, p) => { x.w32(p, st.mouseX ?? (st.w >> 1)); x.w32(p + 4, st.mouseY ?? (st.h >> 1)); return 1; }],
    // CURSORINFO: CURSOR_SHOWING (1) while ShowCursor's count is not below zero, the cursor set, where it is.
    GetCursorInfo: ['p', (x, p) => {
      if (x.r32(p) !== 20) return 0;
      x.w32(p + 4, (st.cursorCount | 0) >= 0 ? 1 : 0); x.w32(p + 8, st.cursor || 0);
      x.w32(p + 12, st.mouseX ?? (st.w >> 1)); x.w32(p + 16, st.mouseY ?? (st.h >> 1)); return 1;
    }],
    PostQuitMessage: ['i', (x, code) => { st.msgs.push({ msg: 0x12, wp: code >>> 0, lp: 0 }); return 0; }],   // WM_QUIT, which GetMessage ends on
    GetKeyState: ['i', (x, vk) => (st.keys.has(vk) ? 0x8000 : 0)],
    // The message queue: what the visitor's keys and mouse put there (win32Apis(...).input). MSG is
    // hwnd, message, wParam, lParam, time, pt; PM_REMOVE (1) takes it off the queue.
    // The filters: a window (its children's messages too) and a range of messages, both 0 for any.
    PeekMessageA: ['ppuuu', (x, m, hwnd, min, max, remove) => {
      const sent = takeSent(x); if (sent !== null) return sent;
      if (st.videoTick) st.videoTick(x);                              // a playing video's frame due (MCI)
      const peek = () => {
        const i = firstMsg(hwnd, min, max, x);
        if (i < 0) {
          if (!guiThread(x)) return 0;
          const p = paintFor(hwnd, min, max); if (p) { putMsg(x, m, { msg: 0x0f, wp: 0, lp: 0, hwnd: p }); return 1; }
          const t = timerFor(x, hwnd, min, max, !!(remove & 1)); if (t) { putMsg(x, m, t); return 1; }
          return 0;
        }
        const e = st.msgs[i];
        putMsg(x, m, e); if (remove & 1) st.msgs.splice(i, 1);
        return keyHook(x, e, remove & 1 ? 0 : 3, (eat) => (eat && !(remove & 1) && st.msgs.splice(st.msgs.indexOf(e), 1), eat ? 0 : 1), 20);
      };
      return st.pendingMove ? send(x, [[0x03, 0, takeMove()]], peek, 20) : peek();   // a window moved: WM_MOVE sent first
    }],
    PeekMessageW: ['ppuuu', (x, m, hwnd, min, max, remove) => user32.PeekMessageA[1](x, m, hwnd, min, max, remove)],
    // GetMessageA waits for one, as an idle window does (the call is made again when the time comes);
    // WM_QUIT (12h) makes it return 0.
    GetMessageA: ['ppuu', (x, m, hwnd, min, max) => {
      const sent = takeSent(x); if (sent !== null) return sent;
      if (st.pendingMove) { putMsg(x, m, { msg: 0x03, wp: 0, lp: takeMove() }); return 1; }
      const i = firstMsg(hwnd, min, max, x);
      if (i < 0) {
        if (!guiThread(x)) return x.waitUntil(x.lx.mono() + 0.005);
        const p = paintFor(hwnd, min, max); if (p) { putMsg(x, m, { msg: 0x0f, wp: 0, lp: 0, hwnd: p }); return 1; }
        const t = timerFor(x, hwnd, min, max); if (t) { putMsg(x, m, t); return 1; }
        const vn = st.videoTick ? st.videoTick(x) : Infinity;        // a playing video: its next frame's time
        if (firstMsg(hwnd, min, max, x) >= 0) return user32.GetMessageA[1](x, m, hwnd, min, max);   // ...or its end, notified: taken now
        return x.waitUntil(Math.min(x.lx.mono() + 0.01, timerNext(), vn));
      }
      const e = st.msgs.splice(i, 1)[0]; putMsg(x, m, e);
      return keyHook(x, e, 0, (eat) => (eat ? (x.w32(m + 4, 0), 1) : e.msg === 0x12 ? 0 : 1), 16);   // eaten: WM_NULL in its place
    }],
    /*
     * TranslateMessage: a key that types a character posts WM_CHAR (102h) after its WM_KEYDOWN, as Windows'
     * US layout makes it -- letters with Shift or Caps Lock, digits and their shifted signs, space, Enter,
     * Backspace, Tab, Escape and the punctuation keys. It returns whether it posted one.
     */
    TranslateMessage: ['p', (x, m) => {
      const o = msgAt(x);
      if (x.r32(m + o.msg) !== 0x100) return 0;
      const vk = x.r32(m + o.wp), shift = st.keys.has(0x10), caps = !!st.capsLock;
      let c = null;
      if (vk >= 0x41 && vk <= 0x5a) c = shift !== caps ? vk : vk + 32;
      else if (vk >= 0x30 && vk <= 0x39) c = shift ? ')!@#$%^&*('.charCodeAt(vk - 0x30) : vk;
      else if (vk >= 0x60 && vk <= 0x69) c = vk - 0x30;                                 // the keypad's digits
      else if ([0x20, 0x0d, 0x08, 0x09, 0x1b].includes(vk)) c = vk;
      else { const p = { 0xba: ';:', 0xbb: '=+', 0xbc: ',<', 0xbd: '-_', 0xbe: '.>', 0xbf: '/?', 0xc0: '`~', 0xdb: '[{', 0xdc: '\\|', 0xdd: ']}', 0xde: "'\"" }[vk]; if (p) c = p.charCodeAt(shift ? 1 : 0); }
      if (c === null || st.keys.has(0x11) || st.keys.has(0x12)) return 0;
      st.msgs.unshift({ msg: 0x102, wp: c, lp: x.r32(m + o.lp), hwnd: x.r32(m) });
      return 1;
    }],
    // DispatchMessageA runs the window's procedure in the program: its four arguments pushed, its return
    // into this stub's `ret 4`, which then returns to the caller with what the procedure returned.
    DispatchMessageA: ['p', (x, m) => {
      const o = msgAt(x), to = dispatched(x, m); if (!to) return 0;
      const { fn: proc, args } = to;
      // x64: the procedure called through x.abi (its four arguments in registers), its result the call's.
      if (o === MSG64) return send(x, [{ fn: proc, args }], (r) => r, 4);
      // abi.jump(proc, args): a host that runs no x86 code calls the procedure itself, and answers what it returns.
      if (x.abi.jump) return x.abi.jump(proc, args);
      const c = x.cpu;
      let sp = c.reg[4] >>> 0;
      for (const v of [c.eip >>> 0, ...args].reverse()) { sp -= 4; x.w32(sp, v); }
      c.reg[4] = sp; c.eip = proc; return 0;
    }],
    // What a window does with a message its procedure passes on: WM_CLOSE destroys it (WM_DESTROY and
    // WM_NCDESTROY, sent); WM_SYSCOMMAND's SC_CLOSE posts WM_CLOSE. The rest needs nothing here.
    DefWindowProcA: ['puuu', (x, hwnd, msg, wp, lp) => {
      const r = defWindow(x, hwnd, msg, wp, lp);
      if (r !== undefined) return r;
      // WM_PAINT left to Windows validates the window, as BeginPaint and EndPaint would: Diablo's procedure
      // passes it on, and its message loop got it again for ever, never idle to run the game.
      // ...erased first when it waits to be (WM_ERASEBKGND, the class's brush), as BeginPaint does -- a window
      // that paints nothing showed black where Windows shows its background (COLOR_APPWORKSPACE). Not over a
      // display mode of the program's (DirectDraw full screen), whose surface it would wipe.
      if (msg === 0x0f) {
        st.invalid.delete(hwnd); const w = win(hwnd);
        if (w && w.erase && !st.modeSet) { w.erase = false; return send(x, [[0x14, dcFor(hwnd), 0, hwnd]], () => 0, 16); }
        return 0;
      }
      if (msg === 0x10 && hwnd === st.hwnd && !st.destroyed) { st.destroyed = true; return send(x, [[0x02, 0, 0], [0x82, 0, 0]], () => 0, 16); }
      if (msg === 0x10 && hwnd !== st.hwnd && win(hwnd)) return destroyOther(x, hwnd, () => 0, 16);
      if (msg === 0x112 && (wp & 0xfff0) === 0xf060) st.msgs.push({ msg: 0x10, wp: 0, lp: 0 });
      return 0;
    }],
    // WNDCLASSA: lpfnWndProc at 4, lpszClassName at 36; WNDCLASSEXA: at 8 and 40. An atom of its own each.
    // WNDCLASS(EX) in i386's layout (st.regClassA, st.regClassExA: the W forms' too); x64's copied into it first.
    RegisterClassA: ['p', (x, wc) => st.wndClass32(x, wc, false, (t) => st.regClassA(x, t))],
    RegisterClassExA: ['p', (x, wc) => st.wndClass32(x, wc, true, (t) => st.regClassExA(x, t))],
    // A class's WNDCLASSA as it was registered (the system's own: their procedure), or 0 when there is none;
    // x64's layout made from i386's (st.wndClassOut).
    GetClassInfoA: ['ppp', (x, inst, name, wc) => st.wndClassOut(x, wc, false, (t) => st.classInfo32(x, name, t))],
    // SM_CXSCREEN, SM_CYSCREEN (the desktop, or the mode a program set), SM_CYCAPTION and the frames as
    // The classic style, the work area above the taskbar (TASKBAR).
    GetSystemMetrics: ['i', (x, n) => {
      const S = st.modeSet ? { w: st.w, h: st.h } : st.desk;
      // SM_CYMENU (15): the menu bar's height as the window manager draws it (src/win32/wm.js), which
      // Minesweeper adds to its board's to size its window. Scroll bars and their arrows 16, icons 32 (small
      // 16), the caption's buttons 18, 3D edges 2. The virtual screen (78, 79) is the one monitor's (80), which
      // Unity keeps its window within.
      return ({ 0: S.w, 1: S.h, 2: 16, 3: 16, 4: 18, 5: 1, 6: 1, 7: 3, 8: 3, 9: 16, 10: 16, 11: 32, 12: 32, 13: 32, 14: 32, 15: 19, 20: 16, 21: 16,
        30: 18, 31: 18, 32: 4, 33: 4, 45: 2, 46: 2, 49: 16, 50: 16, 16: S.w, 17: S.h - TASKBAR - 19, 78: S.w, 79: S.h, 80: 1, 81: 1 })[n] ?? 0;
    }],
    // The desktop's (GetDesktopWindow, 10004h): the screen -- Pinball centres its window by it.
    GetClientRect: ['pp', (x, hwnd, r) => { if (hwnd === 0x10004) { const D = st.modeSet ? { w: st.w, h: st.h } : st.desk; x.w32(r, 0); x.w32(r + 4, 0); x.w32(r + 8, D.w); x.w32(r + 12, D.h); return 1; }
      const w = hwnd !== st.hwnd && win(hwnd); x.w32(r, 0); x.w32(r + 4, 0); x.w32(r + 8, w ? w.w : st.w); x.w32(r + 12, w ? w.h : st.h); return 1; }],
    // The window on the screen, its frame included: where the program put it, or the visitor dragged it.
    GetWindowRect: ['pp', (x, hwnd, r) => {
      if (hwnd === 0x10004) return user32.GetClientRect[1](x, hwnd, r);
      const w = hwnd !== st.hwnd && win(hwnd);
      if (w) {
        const o = screenOrigin(hwnd), f = w.style & 0x40000000 ? { b: 0, cap: 0 } : popFrame(w);   // a top-level window's frame with it
        x.w32(r, o.x - f.b); x.w32(r + 4, o.y - f.b - f.cap); x.w32(r + 8, o.x + w.w + f.b); x.w32(r + 12, o.y + w.h + f.b); return 1;
      }
      const o = st.mainDialog && !wm.framed() ? { x: 0, y: 0, w: st.w, h: st.h } : wm.outer(); x.w32(r, o.x); x.w32(r + 4, o.y); x.w32(r + 8, o.x + o.w); x.w32(r + 12, o.y + o.h); return 1;
    }],
    // A message box is not shown; its caption and text go to the log, where an error says what it is.
    MessageBoxA: ['pppu', (x, hwnd, text, cap, type) => messageBox(x, hwnd, text ? x.str(text, 1024) : '', cap ? x.str(cap, 128) : 'Error', type)], SetTimer: ['puup', (x, hwnd, id, every, fn) => {
      // A timer: WM_TIMER when it is due and nothing else is queued (Minesweeper's clock); a window's by its id,
      // a thread's (no window) by a new one. USER_TIMER_MINIMUM: 10 ms.
      if (!hwnd) id = st.timerNext = (st.timerNext || 0x7000) + 1;
      st.timers.set(`${hwnd}:${id}`, { hwnd, id, every: Math.max(10, every) / 1000, next: x.lx.mono() + Math.max(10, every) / 1000, fn });
      return id || 1;
    }], ValidateRect: ['pp', (x, h) => { st.invalid.delete(h || st.hwnd); return 1; }], // The window's end: WM_DESTROY, then WM_NCDESTROY; the program's other windows (dialogs) have no procedure here.
    DestroyWindow: ['p', (x, hwnd) => {
      // The main window's end takes its children and the windows it owns with it, as any window's: Quake III's
      // demo setup ends its "Starting..." dialog, and its texts stayed on the screen in the windows after it.
      if (hwnd === st.hwnd) {
        if (st.destroyed) return 1;
        st.destroyed = true;
        const all = (h) => [...st.wins.values()].filter((c) => c.parent === h && !c.dead && !c.main).flatMap((c) => [c, ...all(c.hwnd)]);
        const kids = all(hwnd); for (const c of kids) c.dying = true;
        if (kids.some((c) => c.hwnd === st.focus)) st.focus = 0;
        return send(x, [[0x02, 0, 0], ...kids.map((c) => [0x02, 0, 0, c.hwnd]), ...[...kids].reverse().map((c) => [0x82, 0, 0, c.hwnd]), [0x82, 0, 0]],
          () => { for (const c of kids) { c.dead = true; st.wins.delete(c.hwnd); } return 1; }, 4);
      }
      return destroyOther(x, hwnd, () => 1, 4);
    }],
    LoadCursorA: ['pp', () => 0x10003], LoadIconA: ['pp', () => 0x10002], SetCursor: ['p', () => 0], AdjustWindowRect: ['pui', (x, r, style, menu) => user32.AdjustWindowRectEx[1](x, r, style, menu, 0)],
    // wsprintfA(buf, fmt, ...) (cdecl) and wvsprintfA(buf, fmt, va_list): at most 1024 characters, as Windows.
    wsprintfA: ['pp', (x, buf, fmt) => { const out = formatC(x, x.str(fmt), x.abi.argAt(2)).slice(0, 1023); x.write(buf, ansi(out + '\0')); return out.length; }, { cdecl: true }],
    wvsprintfA: ['ppp', (x, buf, fmt, ap) => { const out = formatC(x, x.str(fmt), ap).slice(0, 1023); x.write(buf, ansi(out + '\0')); return out.length; }],
    // A program's own windows beyond the first (WinQuake's start-up dialog, made from its resources and
    // destroyed once the game window is up): a handle of their own, never on the screen here.
    CreateDialogParamA: ['pppp' + 'p', (x, inst, name, parent, proc, param) => {
      const r = findResource(x, inst || x.win.base, 5, resId(x, name));
      return r ? createDialog(x, inst, r.at, parent, proc, param, 20) : 0x10020;
    }],
    // EndDialog: the dialog hidden and its result kept (a modal loop -- MFC's RunModalLoop -- ends on its own).
    EndDialog: ['pi', (x, dlg, r) => {
      const w = win(dlg); if (!w) return 0;
      w.result = r; w.ended = true;
      if (w.modal) { x.w32(w.modal, 1); x.w32(w.modal + 8, r); }      // the modal loop ends (DialogBoxParam)
      if (w.visible) { w.visible = false; if (!(w.style & 0x40000000)) uncoverRect(screenOrigin(dlg), w.w, w.h, w); }
      return 1;
    }],
    // A dialog's keyboard: Enter is the push button with the focus (a message box's Yes), else the dialog's default
    // one (BS_DEFPUSHBUTTON, whatever its number: 1995's Run), else IDOK; Escape
    // IDCANCEL, each a WM_COMMAND posted to it, and the key taken; any other message of the dialog's is translated
    // and dispatched here, as on Windows: the program's loop calls neither for it (Simon Tatham's puzzles, whose
    // Custom dialog took no typing).
    IsDialogMessageA: ['pp', (x, dlg, m) => {
      const mo = msgAt(x), h = x.r32(m), msg = x.r32(m + mo.msg), vk = x.r32(m + mo.wp);
      if (!win(dlg) || (h !== dlg && !isAncestor(dlg, h))) return 0;
      if (msg === 0x100 && (vk === 0x0d || vk === 0x1b)) {
        const f = win(st.focus), id = vk === 0x1b ? 2 : f && f.parent === dlg && f.cls === 'button' && !(f.style & 0xe) && f.id ? f.id
          : ([...st.wins.values()].find((c) => c.parent === dlg && !c.dead && c.cls === 'button' && (c.style & 0xf) === 1 && c.id) || { id: 1 }).id;
        st.msgs.push({ msg: 0x111, wp: id, lp: 0, hwnd: dlg }); return 1;
      }
      // Tab (Shift+Tab back): the focus to the next control with WS_TABSTOP, an edit control's text selected.
      if (msg === 0x100 && vk === 0x09) {
        const stops = [...st.wins.values()].filter((c) => c.parent === dlg && !c.dead && c.visible && c.enabled !== false && c.style & 0x10000);
        if (stops.length) {
          const i = stops.findIndex((c) => c.hwnd === st.focus), next = stops[(i + (st.keys.has(0x10) ? stops.length - 1 : 1) + (i < 0 ? stops.length : 0)) % stops.length];
          const prev = win(st.focus); st.focus = next.hwnd; if (next.cls === 'edit') next.selAll = true;
          invalidate(next.hwnd, true); if (prev) invalidate(prev.hwnd, true);
        }
        return 1;
      }
      if ((msg === 0x102 || msg === 0x101) && vk === 0x09) return 1;
      if ((msg === 0x102 || msg === 0x101) && (vk === 0x0d || vk === 0x1b)) return 1;
      user32.TranslateMessage[1](x, m);
      const to = dispatched(x, m);
      return to ? send(x, [to], () => 1, 8) : 1;
    }],
    // A dialog's control sent a message by its id (the dialog's GetDlgItem, then SendMessageA).
    // Its own five arguments' bytes taken off (20): through SendMessageA's 16, Pinball's Player Controls lost four a call -- 49,000 calls, its stack.
    SendDlgItemMessageA: ['piuuu', (x, dlg, id, msg, wp, lp) => user32.SendMessageA[1](x, user32.GetDlgItem[1](x, dlg, id), msg, wp, lp, 20)],
    /*
     * A modal dialog box (Minesweeper's Custom Field and Best Times): the dialog made as CreateDialog
     * makes it, shown, its owner disabled; then, in the caller's place, a loop of the program's own
     * (guest code made here, modalLoop) that takes and dispatches messages -- IsDialogMessage first --
     * until EndDialog, destroys the dialog and returns EndDialog's result to DialogBox's caller.
     */
    DialogBoxParamA: ['ppppp', (x, inst, name, parent, proc, param) => {
      const r = findResource(x, inst || x.win.base, 5, resId(x, name)); if (!r) return -1;
      return createDialog(x, inst, r.at, parent, proc, param, 20, (dlg) => modal(x, dlg, parent));
    }],
    DialogBoxIndirectParamA: ['ppppp', (x, inst, tpl, parent, proc, param) => createDialog(x, inst, tpl, parent, proc, param, 20, (dlg) => modal(x, dlg, parent))],
    CreateDialogIndirectParamA: ['ppppp', (x, inst, tpl, parent, proc, param) => createDialog(x, inst, tpl, parent, proc, param, 20)],
    // DefDlgProcA: the dialog's DLGPROC first; what it does not handle (FALSE) goes to DefWindowProc, what it
    // does returns its DWL_MSGRESULT (WM_INITDIALOG and the messages that answer with a value: its own).
    // A window of a class of its own made with CreateWindowEx (Storm's SDlgDialog, Diablo's screens) keeps
    // its DLGPROC at DWL_DLGPROC (4) of its extra bytes, as a template's dialog does. Its background is the brush
    // WM_CTLCOLORDLG answers, the face's by default, not its class's (Simon Tatham's puzzles name the desktop's).
    DefDlgProcA: ['puuu', (x, hwnd, msg, wp, lp) => {
      const w = win(hwnd), fn = w && (w.dlgProc || (w.long && w.long.get(4)));
      // A message box's buttons end it with their id; Escape (IDCANCEL) is its only button's when it has
      // no Cancel (MB_OK), and nothing for Yes/No.
      if (w && w.msgBox && msg === 0x111 && !(wp >>> 16)) {
        let id = wp & 0xffff; if (!w.msgBox.includes(id)) { if (w.msgBox.length !== 1) return 0; id = w.msgBox[0]; }
        return user32.EndDialog[1](x, hwnd, id);
      }
      if (!fn) { if (msg === 0x07 || (msg === 0x06 && (wp & 0xffff))) dlgFocus(hwnd); if (msg === 0x14) return eraseWith(x, wp, ctlBrush); return user32.DefWindowProcA[1](x, hwnd, msg, wp, lp); }
      return send(x, [{ fn, args: [hwnd, msg, wp, lp] }], (eax) => {
        if (!eax && msg === 0x14) return send(x, [{ fn, args: [hwnd, 0x136, wp, hwnd] }], (br) => eraseWith(x, wp, br || ctlBrush), 16);
        if (!eax && (msg === 0x07 || (msg === 0x06 && (wp & 0xffff)))) dlgFocus(hwnd);
        if (!eax) return user32.DefWindowProcA[1](x, hwnd, msg, wp, lp);
        return [0x110, 0x19, 0x133, 0x134, 0x135, 0x136, 0x137, 0x138, 0x2b, 0x0f].includes(msg) ? eax : (w.long.get(0) ?? eax);
      }, 16);
    }],
    // A dialog's control by its id; a window not made here (WinQuake's start-up dialog) has none.
    // A dialog's control by its id: its text, as text or a number; its check (BM_SETCHECK's state).
    SetDlgItemTextA: ['pip', (x, dlg, id, t) => user32.SetWindowTextA[1](x, user32.GetDlgItem[1](x, dlg, id), t)],
    GetDlgItemTextA: ['pipi', (x, dlg, id, buf, n) => user32.GetWindowTextA[1](x, user32.GetDlgItem[1](x, dlg, id), buf, n)],
    SetDlgItemInt: ['piui', (x, dlg, id, v, signed) => { const h = user32.GetDlgItem[1](x, dlg, id), w = win(h); if (!w) return 0; w.title = String(signed ? v | 0 : v >>> 0); invalidate(h, true); return 1; }],
    GetDlgItemInt: ['pipi', (x, dlg, id, ok, signed) => {
      const w = win(user32.GetDlgItem[1](x, dlg, id)), m = w && /^\s*(-?\d+)/.exec(w.title || ''), v = m ? parseInt(m[1], 10) : 0, good = !!m && (signed || v >= 0);
      if (ok) x.w32(ok, good ? 1 : 0); return good ? v >>> 0 : 0;
    }],
    CheckDlgButton: ['piu', (x, dlg, id, c) => { const h = user32.GetDlgItem[1](x, dlg, id), w = win(h); if (!w) return 0; w.checked = c; invalidate(h, true); return 1; }],
    IsDlgButtonChecked: ['pi', (x, dlg, id) => { const w = win(user32.GetDlgItem[1](x, dlg, id)); return w ? w.checked | 0 : 0; }],
    CheckRadioButton: ['piii', (x, dlg, first, last, check) => {
      for (let id = first; id <= last; id++) { const h = user32.GetDlgItem[1](x, dlg, id), w = win(h); if (w) { w.checked = id === check ? 1 : 0; invalidate(h, true); } }
      return 1;
    }],
    FlashWindow: ['pi', () => 0],
    SetScrollPos: ['piii', () => 0],
    // DeferWindowPos: each move made at once (the result is the same: windows in their new places).
    BeginDeferWindowPos: ['i', () => 0x7100], EndDeferWindowPos: ['p', () => 1],
    DeferWindowPos: ['pppiiiiu', (x, h, hwnd, after, X, Y, w, hh, flags) => { const o = win(hwnd); if (o && hwnd !== st.hwnd) { if (!(flags & 2)) { o.x = X; o.y = Y; } if (!(flags & 1)) { o.w = w; o.h = hh; } invalidate(o.parent || st.hwnd, true, true); } return h; }],
    // Text with tabs: drawn as TextOut draws it (tab stops not expanded); its extent as GetTextExtentPoint32's.
    TabbedTextOutA: ['piipiipi', (x, hdc, X, Y, s, n) => { gdi32.TextOutA[1](x, hdc, X, Y, s, n); const sz = x.win.heapAlloc(8); gdi32.GetTextExtentPoint32A[1](x, hdc, s, n, sz); const r = (x.r16(sz + 4) << 16) | x.r16(sz); x.win.heapFree(sz); return r; }],
    GetTabbedTextExtentA: ['ppiip', (x, hdc, s, n) => { const sz = x.win.heapAlloc(8); gdi32.GetTextExtentPoint32A[1](x, hdc, s, n, sz); const r = (x.r16(sz + 4) << 16) | x.r16(sz); x.win.heapFree(sz); return r; }],
    GrayStringA: ['pppiiiiii', () => 1],                               // drawn by a callback of the program's: not here
    // DDE's packed lParams: an atom pair packed as is, unpacked into its words.
    ReuseDDElParam: ['puuuu', (x, lp, msgIn, msgOut, lo, hi) => ((hi & 0xffff) << 16 | (lo & 0xffff)) >>> 0],
    UnpackDDElParam: ['uupp', (x, msg, lp, plo, phi) => { if (plo) x.w32(plo, lp & 0xffff); if (phi) x.w32(phi, lp >>> 16); return 1; }],
    // The next (or previous) control with WS_TABSTOP in a dialog, after `h`.
    GetNextDlgTabItem: ['ppi', (x, dlg, h, prev) => {
      const stops = [...st.wins.values()].filter((c) => c.parent === dlg && !c.dead && c.visible && c.enabled !== false && c.style & 0x10000);
      if (!stops.length) return 0; const i = stops.findIndex((c) => c.hwnd === h);
      return stops[(i + (prev ? stops.length - 1 : 1) + (i < 0 ? stops.length : 0)) % stops.length].hwnd;
    }],
    // WaitMessage: until something is queued, as GetMessage waits.
    // A timer due is a message waiting, as for GetMessage (Delphi's TTimer: its window's WM_TIMER).
    WaitMessage: ['', (x) => (st.sent.some((r) => r.tid === x.lx.pid) || st.msgs.length || st.pendingMove || (st.paintDue && st.paintDue()) || timerNext() <= x.lx.mono() ? 1 : x.waitUntil(Math.min(x.lx.mono() + 0.01, timerNext())))],
    // GetKeyNameTextA(lParam, buf, n): the key's name, from its scancode (bits 16-23) and extended bit (24).
    GetKeyNameTextA: ['ipi', (x, lp, buf, n) => {
      const vk = scanToVk((lp >> 16) & 0xff, !!(lp & 0x1000000));
      const name = ({ 0x08: 'Backspace', 0x09: 'Tab', 0x0d: 'Enter', 0x10: 'Shift', 0x11: 'Ctrl', 0x12: 'Alt', 0x14: 'Caps Lock', 0x1b: 'Esc', 0x20: 'Space',
        0x25: 'Left', 0x26: 'Up', 0x27: 'Right', 0x28: 'Down', 0x2d: 'Insert', 0x2e: 'Delete', 0x24: 'Home', 0x23: 'End', 0x21: 'Page Up', 0x22: 'Page Down' })[vk]
        || (vk >= 0x70 && vk <= 0x7b ? 'F' + (vk - 0x6f) : vk >= 0x30 && vk <= 0x5a ? String.fromCharCode(vk) : '');
      if (n <= 0) return 0; const t = name.slice(0, n - 1); x.write(buf, new TextEncoder().encode(t + '\0')); return t.length;
    }],
    GetKeyNameTextW: ['ipi', (x, lp, buf, n) => {
      const t = x.win.heapAlloc(32), k = user32.GetKeyNameTextA[1](x, lp, t, Math.min(n, 32));
      for (let i = 0; i <= k && n > 0; i++) x.w16(buf + 2 * i, x.r8(t + i));
      x.win.heapFree(t); return k;
    }],
    GetDlgItem: ['pi', (x, dlg, id) => [...st.wins.values()].find((w) => w.parent === dlg && !w.dead && w.id === (id & 0xffff))?.hwnd || 0],
    // GWL_STYLE, GWL_EXSTYLE, GWL_WNDPROC of the window.
    GetWindowLongA: ['pi', (x, hwnd, i) => {
      if (hwnd === st.hwnd) return i === -16 ? st.style >>> 0 : i === -4 ? st.wndProc >>> 0 : i === 4 && win(hwnd) && win(hwnd).dlgProc !== undefined ? win(hwnd).dlgProc : (win(hwnd) && win(hwnd).long && win(hwnd).long.get(i)) || 0;
      const w = win(hwnd); if (!w) return 0;
      return i === -16 ? w.style : i === -4 ? w.proc >>> 0 : i === -12 ? w.id >>> 0 : i === -8 ? w.parent : i === 4 && w.dlgProc ? w.dlgProc : (w.long.get(i) || 0) >>> 0;
    }],
    RegisterWindowMessageA: ['p', () => 0xc100 + (st.winMsgs = (st.winMsgs | 0) + 1)],
    RegisterHotKey: ['piuu', () => 1], UnregisterHotKey: ['pi', () => 1], UnregisterClassA: ['pp', () => 1],
    // No clipboard here: OpenClipboard fails, as when another program holds it.
    OpenClipboard: ['p', () => 0], GetClipboardData: ['u', () => 0], CloseClipboard: ['', () => 1],
    // The classic scheme's system colours (COLORREF, 0x00BBGGRR); setting them changes nothing here.
    GetSysColor: ['i', (x, i) => ({ 1: 0xa56e3a, 2: 0x6a240a, 4: 0xc8d0d4, 5: 0xffffff, 6: 0x000000, 8: 0x000000, 9: 0xffffff, 15: 0xc8d0d4, 16: 0x808080, 18: 0x000000, 20: 0xffffff })[i] ?? 0],
    SetSysColors: ['ipp', () => 1],
    // The active window: the main one, until another top-level window is shown or brought forward (Half-
    // Life's engine window over its launcher), which then gets what Windows sends on activation -- its
    // WM_ACTIVATEAPP and WM_ACTIVATE are what tell a game it may take the screen and the mouse.
    GetActiveWindow: ['', () => st.activeWin || st.hwnd],
    SetActiveWindow: ['p', (x, h) => activateOther(x, h, () => st.activeWin || st.hwnd, 4)],
    SetForegroundWindow: ['p', (x, h) => activateOther(x, h, () => 1, 4)],
    SetFocus: ['p', (x, h) => {
      const prev = st.focus || st.hwnd; st.focus = h;
      let top = h; while (win(top) && (win(top).style & 0x40000000) && !win(top).main) top = win(top).parent;   // its top-level window, made the active one
      if (win(top)) win(top).lastFocus = h;                             // given back when a window over it closes
      return win(top) && !win(top).main && top !== st.hwnd && st.activeWin !== top ? activateOther(x, top, () => prev, 4) : prev;
    }],
    EnableWindow: ['pi', (x, h, on) => { const w = win(h); if (!w) return 0; const was = w.enabled === false; if (w.enabled !== !!on) { w.enabled = !!on; invalidate(h, true); } return was ? 1 : 0; }],
    MessageBeep: ['u', () => 1],
    SetCapture: ['p', (x, h) => { const prev = st.capture || 0; st.capture = h && win(h) && !win(h).main ? h : 0; return prev; }],
    ReleaseCapture: ['', () => { st.capture = 0; return 1; }],
    ClipCursor: ['p', (x, r) => { st.clip = r ? { l: x.r32(r) | 0, t: x.r32(r + 4) | 0, r: x.r32(r + 8) | 0, b: x.r32(r + 12) | 0 } : null; return 1; }],
    // InvalidateRect: a WM_PAINT due, the main window's too (Minesweeper's new game).
    InvalidateRect: ['ppi', (x, h, r, erase) => { invalidate(h || st.hwnd, !!erase); return 1; }], PostMessageA: ['puuu', (x, hwnd, msg, wp, lp) => { st.msgs.push({ msg, wp, lp, ...(hwnd && hwnd !== st.hwnd ? { hwnd } : {}) }); return 1; }],
    SendMessageA: ['puuu', (x, hwnd, msg, wp, lp, pop = 16) => (!procOf(hwnd) ? 0 : elsewhere(x, hwnd) ? sendAcross(x, hwnd, msg, wp, lp, (eax) => eax) : send(x, [[msg, wp, lp, hwnd]], (eax) => eax, pop))],
    // SendMessageTimeoutA: sent as SendMessageA, the answer at `out`; never timed out here.
    SendMessageTimeoutA: ['puuuuup', (x, hwnd, msg, wp, lp, flags, ms, out) => {
      if (!procOf(hwnd)) { if (out) x.w32(out, 0); return hwnd === 0xffff ? 1 : 0; }
      if (elsewhere(x, hwnd)) return sendAcross(x, hwnd, msg, wp, lp, (eax) => { if (out) x.w32(out, eax); return 1; });
      return send(x, [[msg, wp, lp, hwnd]], (eax) => { if (out) x.w32(out, eax); return 1; }, 28);
    }], KillTimer: ['pu', (x, hwnd, id) => (st.timers.delete(`${hwnd}:${id}`) ? 1 : 0)],
    // GWL_STYLE (-16): the frame the window's size includes from now on (WinQuake's windowed and full-screen modes).
    SetWindowLongA: ['pii', (x, hwnd, i, v) => {
      if (hwnd === st.hwnd) {
        if (i === -16) { const prev = st.style | 0; st.style = v; return prev; }
        if (i === -4) { const prev = st.wndProc | 0; st.wndProc = v >>> 0; if (win(hwnd)) win(hwnd).proc = v >>> 0; return prev; }   // subclassed
        if (i === 4 && win(hwnd) && win(hwnd).dlgProc !== undefined) { const w = win(hwnd), prev = w.dlgProc | 0; w.dlgProc = v >>> 0; return prev; }
        const w = win(hwnd); if (!w) return 0; if (!w.long) w.long = new Map(); const prev = w.long.get(i) || 0; w.long.set(i, v); return prev;
      }
      const w = win(hwnd); if (!w) return 0;
      const field = { [-16]: 'style', [-4]: 'proc', [-12]: 'id', [-8]: 'parent' }[i] || (i === 4 && w.dlgProc !== undefined ? 'dlgProc' : null);
      if (field) { const prev = w[field] | 0; w[field] = v >>> 0; return prev; }
      const prev = w.long.get(i) || 0; w.long.set(i, v); return prev;
    }],
    // WM_PAINT's DC: the window's, the whole client area to paint (PAINTSTRUCT: hdc, fErase, rcPaint).
    // A window's DC to paint with, the whole client area its rcPaint; its update region validated, and
    // erased first (WM_ERASEBKGND) when it was invalidated so.
    BeginPaint: ['pp', (x, hwnd, ps) => {
      const w = hwnd !== st.hwnd && win(hwnd), hdc = dcFor(hwnd), erase = (win(hwnd) || {}).erase;
      // x64's: hdc 8 bytes, so fErase at 8 and rcPaint at 12; 72 bytes in all.
      const o = x.abi.slot === 8 ? 4 : 0;
      x.write(ps, new Uint8Array(64 + 2 * o)); x.abi.wr(ps, hdc); x.w32(ps + 16 + o, w ? w.w : st.w); x.w32(ps + 20 + o, w ? w.h : st.h);
      st.invalid.delete(hwnd); if (win(hwnd)) win(hwnd).erase = false;
      if (erase) return send(x, [[0x14, hdc, 0, hwnd]], (r) => { x.w32(ps + 4 + o, r ? 0 : 1); return hdc; }, 8);   // WM_ERASEBKGND: the class's brush (Minesweeper's grey)
      return hdc;
    }],
    EndPaint: ['pp', () => 1],
    // WINDOWPLACEMENT: its length at 0, then flags, show state, the two points and the normal rectangle.
    GetWindowPlacement: ['pp', (x, hwnd, p) => { x.write(p, new Uint8Array(44)); x.w32(p, 44); x.w32(p + 8, 1); x.w32(p + 36, st.w); x.w32(p + 40, st.h); return 1; }],
    SetWindowPlacement: ['pp', () => 1],
    // The frame the classic style puts round a client area: its border (wm.js's frameWidth), an 18-pixel caption
    // and the line under it (WS_CAPTION) -- what AdjustWindowRectEx adds.
    AdjustWindowRectEx: ['puiu', (x, r, style, menu) => {
      const b = frameWidth(style), cap = (style & 0xc00000) === 0xc00000 ? 19 + (menu ? 19 : 0) : 0;
      x.w32(r, (x.r32(r) | 0) - b); x.w32(r + 4, (x.r32(r + 4) | 0) - b - cap); x.w32(r + 8, (x.r32(r + 8) | 0) + b); x.w32(r + 12, (x.r32(r + 12) | 0) + b);
      return 1;
    }],
    // The display's modes, one by one as EnumDisplaySettings lists them: DEVMODEA's dmBitsPerPel at
    // 104, dmPelsWidth 108, dmPelsHeight 112, dmDisplayFrequency 120 (its size, 156, at 36).
    EnumDisplaySettingsA: ['pup', (x, dev, i, dm) => {
      const modes = [[640, 480], [800, 600], [1024, 768]].flatMap(([w, h]) => [8, 16, 32].map((b) => [w, h, b]));
      // ENUM_CURRENT_SETTINGS (-1): the mode now; ENUM_REGISTRY_SETTINGS (-2): the desktop's, which a
      // ChangeDisplaySettings(NULL) puts back -- not the last a program set (Wine's d3d9 test_get_display_mode).
      const m = i === 0xffffffff ? [st.w, st.h, 32] : i === 0xfffffffe ? [st.desk.w, st.desk.h, 32] : modes[i];
      if (!m) return 0;
      x.w16(dm + 36, 156); x.w32(dm + 104, m[2]); x.w32(dm + 108, m[0]); x.w32(dm + 112, m[1]); x.w32(dm + 120, 60); x.w32(dm + 40, 0x1c0000);
      return 1;
    }],
    // SPI_GETWORKAREA (30h): the desktop above the taskbar, or the mode a program set; SPI_GETNONCLIENTMETRICS (29h): XP's classic metrics -- 1-pixel borders,
    // 18-pixel captions and menu bar, Tahoma 8 points (bold in captions) -- which Jazz Jackrabbit 2 draws
    // its own caption with.
    SystemParametersInfoA: ['uupu', (x, what, n, p) => {
      if (what === 0x30 && p) { x.w32(p, 0); x.w32(p + 4, 0); x.w32(p + 8, st.modeSet ? st.w : st.desk.w); x.w32(p + 12, st.modeSet ? st.h : st.desk.h - TASKBAR); }
      if (what === 0x29 && p) {
        const font = (at, bold) => { x.write(at, new Uint8Array(60)); x.w32(at, -11); x.w32(at + 16, bold ? 700 : 400); x.write(at + 28, new TextEncoder().encode('Tahoma\0')); };
        x.w32(p, 340); [1, 16, 16, 18, 18].forEach((v, i) => x.w32(p + 4 + 4 * i, v)); font(p + 24, true);
        x.w32(p + 84, 12); x.w32(p + 88, 15); font(p + 92, true);
        x.w32(p + 152, 18); x.w32(p + 156, 18); font(p + 160, false); font(p + 220, false); font(p + 280, false);
      }
      return 1;
    }],
    // The module's string table (RT_STRING); an empty string for an id it lacks.
    LoadStringA: ['pupi', (x, inst, id, buf, n) => {
      const s = loadString(x, inst || x.win.base, id) || '';
      if (n <= 0) return 0;
      const b = Uint8Array.from(s.slice(0, n - 1), (c) => c.charCodeAt(0) & 0xff); x.write(buf, b); x.w8(buf + b.length, 0); return b.length;
    }],
    // No message ever arrives here, so it waits its time out (WAIT_TIMEOUT), as an idle window does.
    // Its stub pushes EAX before it traps: what the procedure returned (a stub's own `mov eax, id` had
    // put the function's number in its place, and every send's result was that number).
    mirageReturn: ['', (x) => mirageReturn(x), { ordinal: 2600, noName: true, keepEax: true }],
    // Hooks: WH_CBT's (5) called as windows are made; the others (MFC's WH_MSGFILTER) kept, never called.
    SetWindowsHookExA: ['ippu', (x, id, fn) => { st.hooks.set(id, fn); return 0x4000 + id; }],
    UnhookWindowsHookEx: ['p', (x, h) => { st.hooks.delete(h - 0x4000); return 1; }],
    CallNextHookEx: ['piuu', () => 0],
    // What a window is, and where: the main one and the others alike.
    IsWindow: ['p', (x, h) => (h === st.hwnd ? (st.destroyed ? 0 : 1) : win(h) && !win(h).dead ? 1 : 0)],
    IsWindowVisible: ['p', (x, h) => (h === st.hwnd ? (st.shown ? 1 : 0) : win(h) && win(h).visible ? 1 : 0)],
    IsWindowEnabled: ['p', (x, h) => (win(h) && win(h).enabled === false ? 0 : 1)],
    IsIconic: ['p', () => 0], IsZoomed: ['p', () => 0],
    GetParent: ['p', (x, h) => (win(h) ? win(h).parent : 0)],
    IsChild: ['pp', (x, p, h) => { for (let w = win(h); w; w = win(w.parent)) if (w.parent === p) return 1; return 0; }],
    GetDesktopWindow: ['', () => 0x10004], GetForegroundWindow: ['', () => st.activeWin || st.hwnd],
    GetFocus: ['', () => st.focus || st.hwnd], GetCapture: ['', () => st.capture || 0],
    GetLastActivePopup: ['p', (x, h) => h], GetTopWindow: ['p', (x, h) => [...st.wins.values()].find((w) => w.parent === h && !w.dead)?.hwnd || 0],
    // GetWindow: GW_HWNDNEXT 2, GW_HWNDPREV 3, GW_OWNER 4, GW_CHILD 5, GW_HWNDFIRST 0, GW_HWNDLAST 1.
    GetWindow: ['pu', (x, h, cmd) => {
      if (cmd === 5) return [...st.wins.values()].find((w) => w.parent === h && !w.dead && !w.main)?.hwnd || 0;
      if (cmd === 4) return win(h) ? win(h).parent : 0;
      const w = win(h); if (!w) return 0;
      const sib = [...st.wins.values()].filter((c) => c.parent === w.parent && !c.dead && !c.main), i = sib.indexOf(w);
      return (cmd === 2 ? sib[i + 1] : cmd === 3 ? sib[i - 1] : cmd === 0 ? sib[0] : cmd === 1 ? sib[sib.length - 1] : null)?.hwnd || 0;
    }],
    GetDlgCtrlID: ['p', (x, h) => (win(h) ? win(h).id : 0)],
    GetClassNameA: ['ppi', (x, h, buf, n) => {
      const w = win(h), k = w ? w.clsName || w.cls : st.mainClass, name = typeof k === 'number' ? (st.classNames.get(k) || '#' + k) : k || '';
      if (n <= 0) return 0; const t = name.slice(0, n - 1); x.write(buf, new TextEncoder().encode(t + '\0')); return t.length;
    }],
    GetWindowTextLengthA: ['p', (x, h) => (h === st.hwnd ? (st.title || '').length : win(h) ? (win(h).title || '').length : 0)],
    CallWindowProcA: ['ppuuu', (x, fn, h, msg, wp, lp) => (fn ? send(x, [{ fn, args: [h, msg, wp, lp] }], (eax) => eax, 20) : 0)],
    WindowFromPoint: ['ii', () => st.hwnd],
    WindowFromDC: ['p', (x, hdc) => hwndOfDC(hdc) || st.hwnd],
    // A window's DC with its frame: a window other than the main one with no frame (Winamp 2's skinned
    // windows draw their own title bars so) has it the same as its client area's; the main DC otherwise.
    GetWindowDC: ['p', (x, h) => { const w = h && h !== st.hwnd && win(h); return w && !w.main && !(w.style & 0xcc0000) ? dcFor(h) : st.hdc; }],
    BringWindowToTop: ['p', () => 1], ShowOwnedPopups: ['pi', () => 1],
    RedrawWindow: ['pppu', () => 1], ExcludeUpdateRgn: ['pp', () => 1],
    FindWindowA: ['pp', () => 0],
    DestroyCaret: ['', () => 1], ShowCaret: ['p', () => 1], HideCaret: ['p', () => 1],
    // A message sent to this thread ends the wait as input does (WAIT_OBJECT_0 + n): the caller takes it.
    MsgWaitForMultipleObjects: ['upiuu', (x, n, handles, all, ms) => { if (st.sent.some((r) => r.tid === x.lx.pid)) return n; if (!ms) return 0x102; const r = x.sleep(Math.min(ms, 1000) / 1000); return r === 0 ? 0x102 : r; }],
  };
  Object.assign(shared, { user32 });
}

export function user32MorePart(shared) {
  const { user32, brushColor, target, rectOf, fillRect, textMetrics, textOut, dcState, SYSCOLORS, gdi32 } = shared;
  Object.assign(user32, {
    FillRect: ['ppp', (x, hdc, r, hbr) => { const c = brushColor(hbr), t = target(x, hdc); if (t && c !== null) { const [l, tp, rr, b] = rectOf(x, r); fillRect(t, l, tp, rr, b, c); t.done(); } return 1; }],
    FrameRect: ['ppp', (x, hdc, r, hbr) => {
      const c = brushColor(hbr), t = target(x, hdc); if (!t || c === null) return 1;
      const [l, tp, rr, b] = rectOf(x, r); fillRect(t, l, tp, rr, tp + 1, c); fillRect(t, l, b - 1, rr, b, c); fillRect(t, l, tp, l + 1, b, c); fillRect(t, rr - 1, tp, rr, b, c);
      t.done(); return 1;
    }],
    DrawFocusRect: ['pp', () => 1],
    // DrawTextA: its lines (and, with DT_WORDBREAK 10h, the words that fit the rectangle's width) placed
    // as DT_CENTER (1) and DT_RIGHT (2) say; DT_VCENTER (4) and DT_BOTTOM (8) for DT_SINGLELINE (20h);
    // DT_CALCRECT (400h) measures and draws nothing; "&x" is x unless DT_NOPREFIX (800h). Returns the height.
    DrawTextA: ['ppipu', (x, hdc, str, n, r, fmt) => {
      let s = n < 0 ? x.str(str) : String.fromCharCode(...x.bytes(str, n));
      if (!(fmt & 0x800)) s = s.replace(/&(.)/g, '$1');
      const m = textMetrics(hdc), [l, tp, rr, b] = rectOf(x, r);
      const widthOf = (t) => { let w = 0; for (const ch of t) w += m.font ? m.font.glyph(ch.charCodeAt(0) & 255, m.ppem).cellIncX : m.avg; return w; };
      const lines = [];
      for (const para of fmt & 0x20 ? [s.replace(/[\r\n]/g, ' ')] : s.split(/\r?\n/)) {
        if (!(fmt & 0x10)) { lines.push(para); continue; }
        let cur = '';
        for (const word of para.split(/(\s+)/)) {
          if (cur && widthOf(cur + word) > rr - l && word.trim()) { lines.push(cur.trimEnd()); cur = word.trimStart(); } else cur += word;
        }
        lines.push(cur);
      }
      const height = lines.length * m.height, widest = Math.max(0, ...lines.map(widthOf));
      if (fmt & 0x400) { x.w32(r + 8, l + (fmt & 0x10 ? Math.min(widest, rr - l) : widest)); x.w32(r + 12, tp + height); return height; }
      const t = target(x, hdc); if (!t) return height;
      const top = fmt & 0x20 && fmt & 4 ? tp + ((b - tp - m.height) >> 1) : fmt & 0x20 && fmt & 8 ? b - m.height : tp;
      lines.forEach((line, i) => {
        const w = widthOf(line), X = fmt & 1 ? l + ((rr - l - w) >> 1) : fmt & 2 ? rr - w : l;
        const buf = x.win.heapAlloc(line.length + 1); x.write(buf, Uint8Array.from(line, (c) => c.charCodeAt(0) & 255));
        textOut(x, t, dcState(hdc), m, X, top + i * m.height, 0, 0, buf, line.length); x.win.heapFree(buf);
      });
      t.done();
      return height;
    }],
    // DrawTextExA: DrawTextA's, its DRAWTEXTPARAMS (tabs, margins) not used here.
    DrawTextExA: ['ppipup', (x, hdc, str, n, r, fmt) => user32.DrawTextA[1](x, hdc, str, n, r, fmt)],
    GetSysColor: ['i', (x, i) => SYSCOLORS[i] ?? 0],
  });
  user32.InvertRect = gdi32.InvertRect; delete gdi32.InvertRect;     // user32's, drawn with gdi32's pixels
}
