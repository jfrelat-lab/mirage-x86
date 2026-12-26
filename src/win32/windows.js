// windows.js — user32's windows (src/win32/api.js): classes, windows and their order, dialogs, the
// controls, the list and tree views, messages sent across threads, and SEH.
import { COMMON_CONTROLS, commonControls } from './comctl.js';
import { frameWidth } from './wm.js';
import { ansi } from './common.js';
import { decodeDib, findResource } from './classic.js';
import { seh64Apis } from '../win64/seh.js';

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function windowsPart(shared) {
  const { st, wideRead, wm, fillRect, textMetrics, dcState, ms } = shared;
  let target, textOut, user32, brushColor, rgbOf;
  shared.late.push(() => ({ target, textOut, user32, brushColor, rgbOf } = shared));   // defined by a later part
  // ---- user32 --------------------------------------------------------------------------------------
  // Window classes by name and atom, and the window's procedure.
  st.classes = new Map();
  const registerClass = (x, proc, name) => {
    const atom = 0xc001 + (st.atoms = (st.atoms || 0) + 1) - 1;
    st.classes.set(atom, proc); if (name >= 0x10000) st.classes.set(x.str(name, 256).toLowerCase(), proc);
    if (name >= 0x10000) st.classNames.set(atom, x.str(name, 256));
    return atom;
  };
  st.classNames = new Map(); st.classInfo = new Map();
  const classInfo = (x, atom, name, bytes) => { st.classInfo.set(atom, bytes); if (name >= 0x10000) st.classInfo.set(x.str(name, 256).toLowerCase(), bytes); };
  st.regClassA = (x, wc) => { const a = registerClass(x, x.r32(wc + 4), x.r32(wc + 36)); classInfo(x, a, x.r32(wc + 36), x.bytes(wc, 40)); return a; };
  st.regClassExA = (x, wc) => { const a = registerClass(x, x.r32(wc + 8), x.r32(wc + 40)); classInfo(x, a, x.r32(wc + 40), x.bytes(wc + 4, 40)); return a; };
  // The system's own classes: their procedure is DefWindowProcA's entry point (a dialog's, DefDlgProcA's),
  // which a program may call, and replace with its own and call on (MFC subclasses every control).
  const systemProc = (x, key) => {
    // ... and a class nobody registered here (comctl32's SysAnimate32, ToolbarWindow32): DefWindowProcA's,
    // which paints it as nothing and so validates it, rather than a WM_PAINT that never ends.
    const name = key === '#32770' || key === 32770 ? 'DefDlgProcA' : typeof key === 'string' ? 'DefWindowProcA' : null;
    return name ? x.win.proc(x.win.load('user32.dll'), name) : 0;
  };
  // ---- windows beyond the program's main one (a dialog, its controls, MFC's frames): each its record,
  // its procedure, its parent and control id. The first top-level window is the one the screen shows.
  st.wins = new Map(); st.hooks = new Map();
  const win = (h) => st.wins.get(h);
  const TASKBAR = 28;                                                  // Windows 2000's taskbar, 28 pixels high: the work area above it
  const zNext = () => (st.zSeq = (st.zSeq | 0) + 1);                  // a window's place in the order of top-level windows (zKey)
  const procOf = (h) => (h === st.hwnd ? st.wndProc : win(h) ? win(h).proc : 0);
  let nextHwnd = 0x10100;
  const createWindow = (x, cls, style, w, h, wide, X, Y, title, parent = 0, menu = 0, ex = 0) => {
    // The main window, unless it is a child, or another class's while the main one lives (MFC's dialogs
    // beside its frame); the main class's again is the main window made anew (a game's new video mode).
    const k0 = cls < 0x10000 ? cls : (wide ? String.fromCharCode(...wideRead(x, cls, -1, true)) : x.str(cls, 256)).toLowerCase();
    // A message-only window (its parent HWND_MESSAGE, -3: SDL 2's helper window) is never shown, so never
    // the main one: it receives messages and nothing else.
    if (parent === 0xfffffffd) return createOther(x, cls, style & ~0x10000000, w, h, wide, X, Y, title, parent, menu, { messageOnly: true });
    if ((style & 0x40000000) || (st.mainMade && !st.destroyed && k0 !== st.mainClass)) return createOther(x, cls, style, w, h, wide, X, Y, title, parent, menu, { ex: ex >>> 0 });
    // An invisible tool window of no size (WS_EX_TOOLWINDOW: Delphi's AllocateHWnd, one per TTimer and per
    // component that needs a window) is never the main one: made as such, each made the last one anew,
    // under its handle, and the timers on them stopped one another.
    if ((ex & 0x80) && !w && !h && !(style & 0x10000000)) return createOther(x, cls, style, w, h, wide, X, Y, title, parent, menu, { ex: ex >>> 0 });
    // A main window made after the last one was destroyed has a handle of its own, as on Windows, and is a
    // dialog application's or not by itself (Quake III's setup: a "Starting..." dialog first, then its
    // full-screen window, which took the dialog's handle, its texts and its place).
    if (st.mainMade && st.destroyed) { st.wins.delete(st.hwnd); st.hwnd = nextHwnd; nextHwnd += 4; st.mainDialog = st.deskLent = false; }
    st.mainMade = true; st.mainClass = k0; if (st.guiTid === undefined) st.guiTid = x.lx.pid;
    // A main window of no size, never shown (Delphi's TApplication window): the program's windows are its
    // forms, each a top-level window on the desktop -- a dialog application's desktop (deskMode).
    if (!w && !h && !(style & 0x10000000)) st.mainDialog = true;
    // Where it sits on the desktop (CW_USEDEFAULT: the first cascade position) and its caption.
    st.x = X === -0x80000000 ? 22 : X; st.y = Y === -0x80000000 || X === -0x80000000 ? 22 : Y; st.placed = X !== -0x80000000;
    st.title = title ? (wide ? String.fromCharCode(...wideRead(x, title, -1, true)) : x.str(title, 256)) : '';
    const key = cls < 0x10000 ? cls : (wide ? String.fromCharCode(...wideRead(x, cls, -1, true)) : x.str(cls, 256)).toLowerCase();
    if (st.classes.has(key)) st.wndProc = st.classes.get(key);
    // Its menu bar: the one CreateWindowEx was given, else its class's (WNDCLASS's lpszMenuName, at 32 of
    // what classInfo keeps, its hInstance at 16), loaded from the resources.
    st.menu = menu || classMenu(x, key);
    st.style = style; st.destroyed = false; st.shown = !!(style & 0x10000000); st.active = false; resize(w, h);   // a new window: WS_VISIBLE shows it
    // What CreateWindowEx sends before it returns: WM_NCCREATE and WM_CREATE with the CREATESTRUCT
    // made of its own arguments (on the caller's stack, in CREATESTRUCT's order reversed), then
    // WM_SIZE and WM_MOVE.
    const cs = createStruct(x);
    // WS_VISIBLE: shown and activated before CreateWindowEx returns, as Windows does it -- Quake II
    // creates its window visible and only takes the mouse once WM_ACTIVATE has said it is active.
    const shown = st.shown ? (st.active = true, ACTIVATE) : [];
    st.wins.set(st.hwnd, { hwnd: st.hwnd, main: true, tid: x.lx.pid, cls: key, parent: 0, id: 0, ex: x.abi.rd(x.abi.argAt(0)), erase: true, z: zNext() });   // its first WM_PAINT erases
    if (st.shown) st.invalid.add(st.hwnd);                           // a window shown is due a WM_PAINT, asked for or not
    // An overlapped window placed by Windows (CW_USEDEFAULT) gets its WM_SIZE and WM_MOVE when first shown,
    // not from CreateWindowEx (Wine's WIN_NEED_SIZE): Solitaire makes its game after CreateWindowEx returns,
    // and its WM_SIZE, sent before, read through a pointer still null.
    st.needSize = X === -0x80000000 && !(style & 0xc0000000) && !shown.length;
    const sized = st.needSize ? [] : [[0x05, 0, sizeLp()], [0x03, 0, 0]];
    return send(x, [...cbt(x, st.hwnd, cs), [0x81, 0, cs], [0x01, 0, cs], ...sized, ...shown], () => st.hwnd, 48);
  };
  // WH_CBT's HCBT_CREATEWND (3), before WM_NCCREATE: MFC attaches its CWnd to the window there, and
  // takes a creation it never heard of for one that failed.
  // CREATESTRUCT made of CreateWindowEx's twelve arguments (dwExStyle, lpClassName, lpWindowName, dwStyle, X, Y,
  // nWidth, nHeight, hWndParent, hMenu, hInstance, lpParam): its fields are those in reverse. i386's: twelve
  // 4-byte fields, 48 bytes; x64's: the four pointers 8 bytes, then cy, cx, y, x, style, the two names at 56
  // and 64, dwExStyle at 72 -- 80 bytes. `params` replaces lpCreateParams (a dialog's).
  const createStruct = (x, params) => {
    const at = (k) => x.abi.argAt(k), cs = x.win.heapAlloc(80);
    const arg = x.abi.slot === 4 ? (k) => x.r32(at(k)) : (k) => (x.r32(at(k) + 4) | 0) * 4294967296 + x.r32(at(k));   // all of a slot: a handle's sign
    const v = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(arg);
    if (params !== undefined) v[0] = params;
    if (x.abi.slot === 4) { v.forEach((k, i) => x.w32(cs + 4 * i, k)); return cs; }
    x.write(cs, new Uint8Array(80));
    [0, 1, 2, 3].forEach((i) => x.abi.wr(cs + 8 * i, v[i]));
    [4, 5, 6, 7, 8].forEach((i, j) => x.w32(cs + 32 + 4 * j, v[i]));
    x.abi.wr(cs + 56, v[9]); x.abi.wr(cs + 64, v[10]); x.w32(cs + 72, v[11]);
    return cs;
  };
  // A class's WNDCLASSA in i386's layout at `wc` (GetClassInfo's body): as registered, or a system class's procedure.
  st.classInfo32 = (x, name, wc) => {
    const key = name < 0x10000 ? name : x.str(name, 256).toLowerCase(), info = st.classInfo.get(key);
    if (info) { x.write(wc, info); return 1; }
    const proc = systemProc(x, key); if (!proc) return 0;
    x.write(wc, new Uint8Array(40)); x.w32(wc + 4, proc); x.w32(wc + 36, name); return 1;
  };
  const cbt = (x, hwnd, cs) => {
    const hook = st.hooks.get(5); if (!hook) return [];
    const p = x.win.heapAlloc(16); x.abi.wr(p, cs); x.abi.wr(p + x.abi.slot, 0);   // CBT_CREATEWND: lpcs, hwndInsertAfter
    return [{ fn: hook, args: [3, hwnd, p] }];
  };
  /** A window that is not the main one: a child (a control), a dialog, a second top-level window. */
  // A class's menu (WNDCLASS's lpszMenuName, at 32 of what classInfo keeps, its hInstance at 16), loaded.
  const classMenu = (x, key) => {
    const info = st.classInfo && st.classInfo.get(key), cm = info && (info[32] | info[33] << 8 | info[34] << 16 | info[35] << 24) >>> 0;
    return cm && st.loadMenu ? st.loadMenu(x, (info[16] | info[17] << 8 | info[18] << 16 | info[19] << 24) >>> 0, cm) : 0;
  };
  const createOther = (x, cls, style, w, h, wide, X, Y, title, parent, menu, extra = {}) => {
    if (st.guiTid === undefined) st.guiTid = x.lx.pid;
    const key = cls < 0x10000 ? cls : (wide ? String.fromCharCode(...wideRead(x, cls, -1, true)) : x.str(cls, 256)).toLowerCase();
    const proc = st.classes.get(key) || systemProc(x, key);
    const hwnd = nextHwnd; nextHwnd += 4;
    const t = title ? (title < 0x10000 ? '' : wide ? String.fromCharCode(...wideRead(x, title, -1, true)) : x.str(title, 256)) : '';
    // CW_USEDEFAULT (a top-level window's): the first cascade position, and a size of its own when that too
    // is left to Windows -- Jazz Jackrabbit 2's game window, made after its splash.
    const top = !(style & 0x40000000), dflt = (v) => top && (v | 0) === -0x80000000;
    if (dflt(w)) { w = 640; h = 480; }
    if (dflt(X)) { X = 22; Y = 22; }
    const bar = style & 0x40000000 ? 0 : menu || classMenu(x, key);  // a top-level window's menu bar, kept for when it is the screen's
    // A top-level window's size is its frame's, as CreateWindowEx takes it; kept as its client area's.
    if (top) { const f = popFrame({ style }); w = Math.max(0, (w | 0) - 2 * f.b); h = Math.max(0, (h | 0) - 2 * f.b - f.cap); }
    // A class made from a system one (its GetClassInfo, then RegisterClass with the same structure: Unreal's
    // WControl superclasses BUTTON, LISTBOX...): the window behaves as the system class, named as its own.
    const base = st.superOf && st.superOf.get(key);
    const rec = { hwnd, cls: base || key, ...(base ? { clsName: key } : {}), proc, style: style >>> 0, parent, id: style & 0x40000000 ? menu : 0, bar, x: X | 0, y: Y | 0, w: w | 0, h: h | 0,
      title: t, visible: !!(style & 0x10000000), enabled: !(style & 0x08000000), long: new Map(), z: zNext(), ...extra };
    if (rec.ex) rec.long.set(-20, rec.ex);                            // GWL_EXSTYLE: what it was made with
    rec.tid = x.lx.pid;                                             // the thread that made it (GetWindowThreadProcessId)
    st.wins.set(hwnd, rec);
    // Made visible (WS_VISIBLE): due its first WM_PAINT, as Windows paints it -- two popups made so over a
    // framed window were never drawn.
    if (rec.visible) { invalidate(hwnd, true, true); if (top) wm.dirty = true; }
    if (!proc) return hwnd;
    const cs = createStruct(x, extra.params);
    const to = (m) => [m[0], m[1], m[2], hwnd];
    return send(x, [...cbt(x, hwnd, cs), to([0x81, 0, cs]), to([0x01, 0, cs]), to([0x05, 0, () => ((rec.h & 0xffff) << 16 | (rec.w & 0xffff)) >>> 0]), to([0x03, 0, 0])],
      () => hwnd, extra.pop ?? 48);
  };
  st.createOther = createOther;
  /*
   * The modal loop, made once in the program's memory: stdcall modalLoop(data), data = { +0 ended, +4 the
   * dialog, +8 its result, +12 a MSG }:
   *   L: cmp [esi],0 / jne D / GetMessageA(&msg,0,0,0) / jz D / IsDialogMessageA(dlg,&msg) / jnz L /
   *      TranslateMessage(&msg) / DispatchMessageA(&msg) / jmp L
   *   D: push [esi+8] / DestroyWindow(dlg) / pop eax / ret 4
   * The result is read before the dialog goes: an EndDialog in its WM_DESTROY no longer changes it (1995's).
   */
  const modalLoop = (x) => {
    if (st.modalLoop) return st.modalLoop;
    const u = x.win.load('user32.dll'), fns = ['GetMessageA', 'IsDialogMessageA', 'TranslateMessage', 'DispatchMessageA', 'DestroyWindow'];
    const cells = x.win.heapAlloc(4 * fns.length), code = x.win.heapAlloc(128);
    fns.forEach((n, i) => x.w32(cells + 4 * i, x.win.proc(u, n)));
    const le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255], call = (i) => [0xff, 0x15, ...le(cells + 4 * i)], msg = [0x8d, 0x46, 0x0c, 0x50];
    const b = [0x56, 0x8b, 0x74, 0x24, 0x08], L = b.length;
    b.push(0x83, 0x3e, 0x00, 0x75, 0); const j1 = b.length - 1;
    b.push(0x6a, 0, 0x6a, 0, 0x6a, 0, 0x8d, 0x46, 0x0c, 0x50, ...call(0), 0x85, 0xc0, 0x74, 0); const j2 = b.length - 1;
    b.push(...msg.slice(0, 3), 0x50, 0xff, 0x76, 0x04, ...call(1), 0x85, 0xc0, 0x75, 0); b[b.length - 1] = (L - b.length) & 255;
    b.push(...msg, ...call(2), ...msg, ...call(3), 0xeb, 0); b[b.length - 1] = (L - b.length) & 255;
    const D = b.length; b[j1] = D - (j1 + 1); b[j2] = D - (j2 + 1);
    b.push(0xff, 0x76, 0x08, 0xff, 0x76, 0x04, ...call(4), 0x58, 0x5e, 0xc2, 0x04, 0x00);
    x.write(code, Uint8Array.from(b));
    return (st.modalLoop = code);
  };
  /*
   * The system's 32x32 icons, drawn here as Windows 2000 shows them (MIRAGE ships no Windows image):
   * 'info' (IDI_ASTERISK) and 'question' a white balloon with a blue i or ?, 'warn' (IDI_EXCLAMATION) a
   * yellow triangle with a black !, 'error' (IDI_HAND) a red disc with a white cross. A bitmap with a mask
   * (1: transparent), as loadIcon makes from a program's own.
   */
  const sysIcons = new Map();
  const sysIcon = (kind) => {
    if (sysIcons.has(kind)) return sysIcons.get(kind);
    const N = 32, px = new Uint32Array(N * N), mask = new Uint8Array(N * N).fill(1);
    const put = (X, Y, c) => { if (X >= 0 && Y >= 0 && X < N && Y < N) { px[Y * N + X] = c; mask[Y * N + X] = 0; } };
    const rect = (x0, y0, x1, y1, c) => { for (let Y = y0; Y < y1; Y++) for (let X = x0; X < x1; X++) put(X, Y, c); };
    const disc = (cx, cy, r, c) => { for (let Y = 0; Y < N; Y++) for (let X = 0; X < N; X++) if ((X + 0.5 - cx) ** 2 + (Y + 0.5 - cy) ** 2 <= r * r) put(X, Y, c); };
    const tri = (pts, c) => { for (let Y = 0; Y < N; Y++) for (let X = 0; X < N; X++) { const px0 = X + 0.5, py0 = Y + 0.5; let sgn = 0, inside = true;
      for (let i = 0; i < 3; i++) { const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % 3], d = (bx - ax) * (py0 - ay) - (by - ay) * (px0 - ax); if (d) { if (!sgn) sgn = Math.sign(d); else if (Math.sign(d) !== sgn) inside = false; } }
      if (inside) put(X, Y, c); } };
    if (kind === 'info' || kind === 'question') {
      disc(17, 15, 13, 0x808080); tri([[9, 22], [9, 31], [17, 25]], 0x808080);              // its shadow
      disc(15, 13, 13, 0); tri([[6, 20], [6, 29], [15, 23]], 0);                            // its outline
      disc(15, 13, 12, 0xffffff); tri([[7, 20], [7, 27], [14, 22]], 0xffffff);
      if (kind === 'info') { rect(13, 5, 17, 9, 0x0000ff); rect(12, 11, 17, 13, 0x0000ff); rect(13, 13, 17, 20, 0x0000ff); rect(12, 20, 18, 22, 0x0000ff); }
      else { rect(11, 6, 19, 8, 0x0000ff); rect(17, 8, 20, 12, 0x0000ff); rect(10, 8, 13, 11, 0x0000ff); rect(14, 12, 18, 14, 0x0000ff); rect(13, 14, 17, 17, 0x0000ff); rect(13, 19, 17, 22, 0x0000ff); }
    } else if (kind === 'warn') {
      tri([[16, 1], [1, 29], [31, 29]], 0); tri([[16, 4], [4, 28], [28, 28]], 0xffff00);
      rect(14, 10, 18, 21, 0); rect(14, 23, 18, 26, 0);
    } else {
      disc(17, 17, 14, 0x808080); disc(15, 15, 14, 0x800000); disc(15, 15, 13, 0xff0000);
      for (let k = -6; k <= 6; k++) for (let t = -1; t <= 1; t++) { put(15 + k + t, 15 + k, 0xffffff); put(15 + k + t, 15 - k, 0xffffff); }
    }
    const h = st.newHandle('bitmap', { w: N, h: N, px, mask }); sysIcons.set(kind, h); return h;
  };
  /*
   * MessageBox: a modal dialog made here as Windows 2000 lays one out (measured against it, the samples'
   * oracle): its icon at (11, 11), its text at 61 (11 with no icon) in the system's font, centred on the
   * icon, its buttons 75x23, 6 apart, centred, 17 below the icon or the text, 11 at the right and 12 at
   * the bottom; centred on its owner (or the work area). Its buttons as the type's low nibble says
   * (MB_OK, OKCANCEL, ABORTRETRYIGNORE, YESNOCANCEL, YESNO, RETRYCANCEL), the first the default; its icon
   * as bits 4-6 do (MB_ICONHAND 10h, QUESTION 20h, EXCLAMATION 30h, ASTERISK 40h). It returns the
   * button's id, and the text goes to the log too. FreeCell's "That move is not allowed." is one.
   */
  const MB_BUTTONS = [[[1, 'OK']], [[1, 'OK'], [2, 'Cancel']], [[3, '&Abort'], [4, '&Retry'], [5, '&Ignore']], [[6, '&Yes'], [7, '&No'], [2, 'Cancel']], [[6, '&Yes'], [7, '&No']], [[4, '&Retry'], [2, 'Cancel']]];
  const messageBox = (x, owner, text, caption, type) => {
    x.win.say(`MessageBox("${caption}"): ${text}`);
    const buttons = MB_BUTTONS[type & 15] || MB_BUTTONS[0], icon = [null, 'error', 'question', 'warn', 'info'][(type >> 4) & 7] || null;
    const f = st.uiFont(false), lineH = f ? Math.round((f.winAscent + f.winDescent) * 11 / f.em) : 13;
    const width = (t) => (wm.uiWidth && wm.uiWidth(t, false)) ?? t.length * 6, maxW = Math.round(st.desk.w * 5 / 8);
    const lines = [];                                                    // the text broken between words to fit
    for (const para of text.split(/\r?\n/)) { let line = ''; for (const word of para.split(' ')) { const next = line ? `${line} ${word}` : word; if (line && width(next) > maxW) { lines.push(line); line = word; } else line = next; } lines.push(line); }
    const tw = Math.max(1, ...lines.map(width)), th = lines.length * lineH;
    const tx = icon ? 61 : 11, ty = icon ? 11 + Math.max(0, (32 - th + 2) >> 1) : 11, bottom = Math.max(icon ? 43 : 0, ty + th), by = bottom + 17;
    const all = buttons.length * 75 + (buttons.length - 1) * 6, cw = Math.max(tx + tw + 11, all + 22), ch = by + 23 + 12, bx = (cw - all) >> 1;
    // The template (in dialog units, rounded: the places are set in pixels once it is made).
    const parts = [], u16 = (v) => parts.push(v & 255, (v >> 8) & 255), u32 = (v) => { u16(v & 0xffff); u16(v >>> 16); };
    const wstrz = (t) => { for (const c of t) u16(c.charCodeAt(0)); u16(0); }, align = () => { while (parts.length & 3) parts.push(0); };
    const items = 1 + buttons.length + (icon ? 1 : 0);
    u32(0x80c80880); u32(0); u16(items); u16(0); u16(0); u16(Math.round(cw / 1.5)); u16(Math.round(ch * 8 / 13)); u16(0); u16(0); wstrz(caption);   // DS_CENTER | DS_MODALFRAME, a caption
    if (icon) { align(); u32(0x50000003); u32(0); u16(7); u16(7); u16(21); u16(20); u16(0xffff); u16(0xffff); u16(0x0082); wstrz(''); u16(0); }   // SS_ICON
    align(); u32(0x50000080); u32(0); u16(40); u16(10); u16(100); u16(8); u16(0xffff); u16(0xffff); u16(0x0082); wstrz(lines.join('\n')); u16(0);   // the text, SS_NOPREFIX
    buttons.forEach(([id, label], i) => { align(); u32(0x50010000 | (i ? 0 : 1)); u32(0); u16(10 + 54 * i); u16(30); u16(50); u16(14); u16(id); u16(0xffff); u16(0x0080); wstrz(label); u16(0); });
    const tpl = x.win.heapAlloc(parts.length); x.write(tpl, Uint8Array.from(parts));
    const own = owner || (st.mainMade ? st.hwnd : 0);
    return createDialog(x, 0, tpl, own, 0, 0, 16, (dlg) => {
      const w = win(dlg);
      if (w) {
        w.msgBox = buttons.map(([id]) => id);
        const kids = [...st.wins.values()].filter((c) => c.parent === dlg), at = (c, X, Y, W, H) => { if (c) Object.assign(c, { x: X, y: Y, w: W, h: H }); };
        let k = 0;
        if (icon) { at(kids[k], 11, 11, 32, 32); kids[k].imageHandle = sysIcon(icon); k++; }
        at(kids[k++], tx, ty, tw + 4, th);
        buttons.forEach((_, i) => at(kids[k++], bx + 81 * i, by, 75, 23));
        w.w = cw; w.h = ch; placeDialog(dlg, 0x80c80880, own);
      }
      return modal(x, dlg, owner || (w && w.main ? 0 : st.hwnd), 16);
    });
  };
  // A dialog's place (not a child's), as Windows places one -- below, the two cases.
  const placeDialog = (dlg, style, parent) => {
    if (!deskMode()) {
      const d = win(dlg), f = popFrame(d), W = d.w + 2 * f.b, H = d.h + 2 * f.b + f.cap;
      const ow = parent && (parent === st.hwnd || win(parent)) ? parent : st.hwnd, o = screenOrigin(ow), osz = ow === st.hwnd ? { w: st.w, h: st.h } : win(ow);
      if (style & 0x800) { d.x = o.x + ((osz.w - W) >> 1); d.y = o.y + ((osz.h - H) >> 1); }
      else if (!(style & 1)) { d.x += o.x; d.y += o.y; }
      d.x = Math.max(0, Math.min(st.desk.w - W, d.x)); d.y = Math.max(0, Math.min(st.desk.h - H, d.y));
    }
    // ...and on a dialog application's desktop, where a window's x and y are its client area's: centred on
    // the desktop (DS_CENTER) or at the template's place, its frame and caption on the screen -- Winamp's
    // and Diablo's setup dialogs stood at the corner, their captions above the screen.
    // The main dialog too (a dialog application's first window: MinGW's DialogBox samples stood at the corner).
    else {
      const d = win(dlg), f = popFrame(d), W = d.w + 2 * f.b, H = d.h + 2 * f.b + f.cap;
      // DS_CENTER: in the work area, above the taskbar, as Windows centres a dialog.
      if (style & 0x800) { d.x = ((st.desk.w - W) >> 1) + f.b; d.y = ((st.desk.h - TASKBAR - H) >> 1) + f.b + f.cap; }
      else { d.x += f.b; d.y += f.b + f.cap; }
      d.x = Math.max(f.b, Math.min(st.desk.w - W + f.b, d.x)); d.y = Math.max(f.b + f.cap, Math.min(st.desk.h - H + f.b + f.cap, d.y));
      if (d.main) { st.x = d.x; st.y = d.y; }
    }
  };
  // The dialog made: shown, its owner disabled, and modalLoop(data) called in DialogBox's place (a send
  // on DialogBox's own frame), its result DialogBox's (`pop`: DialogBox's argument bytes, MessageBox's 16).
  const modal = (x, dlg, owner, pop = 20) => {
    const w = win(dlg); if (!w) return -1;
    const data = x.win.heapAlloc(40); x.write(data, new Uint8Array(40)); x.w32(data + 4, dlg);
    w.modal = data;
    if (w.ended) { x.w32(data, 1); x.w32(data + 8, w.result); }       // EndDialog already (in WM_INITDIALOG): not shown, its result at once
    if (!w.visible && !w.ended) { w.visible = true; if (w.main) { st.shown = true; wm.dirty = true; } invalidate(dlg, true, true); }   // the main one: the screen's
    const o = owner && win(owner); if (o) o.enabled = false;
    w.modalOwner = owner;
    // Activated, it has the focus: its first control with WS_TABSTOP (a message box's default button) unless
    // its procedure put it inside already -- Enter and Escape reach it.
    if (st.focus !== dlg && !isAncestor(dlg, st.focus)) {
      const first = [...st.wins.values()].find((c) => c.parent === dlg && !c.dead && c.visible && c.enabled !== false && c.style & 0x10000);
      st.focus = first ? first.hwnd : dlg;
    }
    // A host that runs no x86 code (a program compiled by PRISM) runs that loop itself: abi.modal(data), its
    // answer the dialog's result.
    if (x.abi.modal) return x.abi.modal(data);
    return send(x, [{ fn: modalLoop(x), args: [data] }], (eax) => eax, pop);
  };
  // The main window gone and another top-level window shown: that one is the screen's from now on, as
  // the window a program shows after its splash (Jazz Jackrabbit 2's, made while the splash was up).
  const promote = (h) => {
    const w = win(h);
    if (!w || w.dead || (w.style & 0x40000000) || w.dialog || !w.proc) return;
    // The main window left: gone (destroyed), or still there and an ordinary top-level window from now on
    // (a splash, its place and size as it had them).
    const old = win(st.hwnd);
    if (old && old.main && st.destroyed) st.wins.delete(st.hwnd);
    else if (old && old.main) Object.assign(old, { main: false, proc: st.wndProc, style: st.style >>> 0, x: st.x | 0, y: st.y | 0, w: st.w, h: st.h, title: st.title || '', visible: !!st.shown, enabled: true, long: old.long || new Map() });
    w.main = true; st.hwnd = h; st.wndProc = w.proc; st.mainClass = w.cls; st.style = w.style; st.title = w.title; st.menu = w.bar || 0;
    st.x = w.x; st.y = w.y; st.destroyed = false; st.shown = false; st.active = false;
    if (st.activeWin === h) st.activeWin = 0;
    resize(w.w, w.h);
  };
  // A top-level window other than the main one made the active one: WM_ACTIVATEAPP, WM_NCACTIVATE,
  // WM_ACTIVATE (WA_ACTIVE), WM_SETFOCUS -- once, until another is.
  const activateOther = (x, h, result, pop) => {
    const w = win(h);
    if (!w || w.main || h === st.hwnd || (w.style & 0x40000000) || st.activeWin === h) { if (h === st.hwnd) st.activeWin = 0; return result(); }
    const was = st.activeWin || st.hwnd; st.activeWin = h; st.focus = h; raise(h); activeFrames(x, was, h);
    return send(x, ACTIVATE.slice(1).map((m) => [...m, h]), () => result(), pop);
  };
  // ---- painting the windows that are not the main one, and a dialog that is ---------------------------
  // The screen is the main window's client area (st.screen); another window draws there, at its place:
  // a child at its parent's origin and its own offset, a popup (a dialog over the main one) at its
  // screen position less the main window's. Its DC is 02000000h with its handle in the low bits.
  st.invalid = new Set();
  const isAncestor = (a, h) => { for (let w = win(h); w && !w.main; w = win(w.parent)) if (w.parent === a) return true; return false; };
  // WM_ACTIVATE (active) and WM_SETFOCUS left to the dialog manager: the focus back where it was in the
  // dialog, else on its first enabled WS_TABSTOP control -- Diablo's class list (Storm makes its dialogs
  // itself) had none, and Enter chose no class.
  const dlgFocus = (dlg) => {
    const w = win(dlg); if (!w || (st.focus && st.focus !== dlg && isAncestor(dlg, st.focus))) return;
    const kept = w.lastFocus && win(w.lastFocus) && !win(w.lastFocus).dead && isAncestor(dlg, w.lastFocus) ? w.lastFocus : 0;
    const first = [...st.wins.values()].find((c) => c.parent === dlg && !c.dead && c.visible && c.enabled !== false && (c.style & 0x10000));
    const to = kept || (first && first.hwnd); if (to) { st.focus = to; w.lastFocus = to; }
  };
  // A dialog application lives on the desktop: its main dialog and its popups each where they are on
  // the screen, the screen the whole desktop (st.deskPx) -- deskMode. Otherwise the screen is the main
  // window's client area, framed on the desktop or alone (the games, the intros).
  const deskMode = () => !!st.mainDialog && !st.modeSet;
  // The desktop lent to a dialog that came before the main window was shown (createDialog) is given back when that
  // window is shown and the dialogs are gone: Unity's game after its settings, whose picture had no place to go.
  const endDesk = () => {
    if (!st.deskLent || [...st.wins.values()].some((w) => !w.main && !w.dead && w.visible && !(w.style & 0x40000000))) return;
    st.mainDialog = st.deskLent = false; wm.dirty = true;
  };
  const mainOrigin = () => (deskMode() ? { x: st.x | 0, y: st.y | 0 } : wm.framed() ? wm.client() : { x: 0, y: 0 });
  /** The client area's top left on the screen. */
  const screenOrigin = (h) => {
    if (!h || h === st.hwnd) return mainOrigin();
    const w = win(h); if (!w) return mainOrigin();
    if (w.style & 0x40000000) { const o = screenOrigin(w.parent); return { x: o.x + w.x, y: o.y + w.y }; }
    // On a dialog application's desktop a dialog's x and y are its client area's (createDialog); another
    // window's, as everywhere, its frame's corner.
    if (deskMode() && w.dialog) return { x: w.x | 0, y: w.y | 0 };
    const f = popFrame(w); return { x: (w.x | 0) + f.b, y: (w.y | 0) + f.b + f.cap };   // its client area, inside its frame
  };
  /*
   * A top-level window beside the main one (a dialog over Minesweeper) when the main window is framed on
   * the desktop: its own pixels (`layer`), its children drawn there too, and the window manager puts
   * them over the main window and the desktop, framed as its style says (popupLayers). Its x and y are
   * its frame's corner on the screen, its w and h its client area's size.
   */
  const popFrame = (w) => { const s = w.style | 0; return { b: s & 0x80 && !(s & 0x40000) ? 3 : frameWidth(s), cap: (s & 0xc00000) === 0xc00000 ? 19 : 0 }; };
  const topOf = (h) => { let w = win(h); while (w && !w.main && (w.style & 0x40000000)) w = win(w.parent); return w; };
  /*
   * The order of the top-level windows, bottom to top: each window's z, given when it is made and again
   * when it comes to the top (activated, clicked on a dialog application's desktop); WS_EX_TOPMOST (8)
   * above the others. On a dialog application's desktop (deskMode) a window's drawing does not reach what
   * the windows above it cover, and their frames are painted there too (ncPaint): the AVS editor's group
   * box drew over Winamp's minibrowser, and dialogs had no caption.
   */
  const exOf = (w) => ((w.long && w.long.get(-20)) ?? w.ex) | 0;
  const zKey = (w) => (exOf(w) & 8 ? 1e12 : 0) + (w.z | 0);
  const raise = (h) => { const t = topOf(h); if (t) { t.z = zNext(); wm.dirty = true; } return t; };
  const shownTop = (w) => !w.dead && (w.main ? !!st.shown && !st.destroyed : !!w.visible && !(w.style & 0x40000000));
  /** A top-level window's rectangle on the screen with its frame (a dialog's, which ncPaint draws): { l, t, r, b, f }. */
  const topRect = (w) => {
    const f = w.dialog || !w.main ? popFrame({ style: w.main ? st.style : w.style }) : { b: 0, cap: 0 }, o = screenOrigin(w.main ? st.hwnd : w.hwnd), W = w.main ? st.w : w.w, H = w.main ? st.h : w.h;
    return { l: o.x - f.b, t: o.y - f.b - f.cap, r: o.x + (W | 0) + f.b, b: o.y + (H | 0) + f.b, f };
  };
  /** The topmost shown top-level window (not WS_EX_TOPMOST): the one whose caption is drawn active. */
  const topmost = () => { let t = null; for (const v of st.wins.values()) if (shownTop(v) && !(exOf(v) & 8) && (!t || zKey(v) > zKey(t))) t = v; return t; };
  st.activeTop = () => { const t = topmost(); return t ? (t.main ? st.hwnd : t.hwnd) : st.hwnd; };   // whose caption is active (src/win32/wm.js)
  /** What the shown top-level windows above h's own cover of the screen (WS_EX_TRANSPARENT covers nothing). */
  const coversOf = (h) => {
    const t = topOf(h); if (!t) return [];
    const k = zKey(t), out = [];
    for (const v of st.wins.values()) if (v !== t && shownTop(v) && zKey(v) > k && !(exOf(v) & 0x20)) out.push(topRect(v));
    return out;
  };
  // Over a program that set a display mode (DirectDraw full screen), a window shows what is under it
  // where it has not drawn, as on Windows: its pixels start see-through (top byte set), and the window
  // manager copies only what was drawn. Storm's dialogs (Diablo's menus) draw their pictures into the
  // DirectDraw surface and only their text through GDI.
  const layerOf = (w) => {
    if (!w.layer || w.layer.w !== w.w || w.layer.h !== w.h) { const see = !!st.modeSet; w.layer = { w: Math.max(1, w.w), h: Math.max(1, w.h), see, px: new Uint32Array(Math.max(1, w.w) * Math.max(1, w.h)).fill(see ? 0xff000000 : 0xd4d0c8) }; }
    return w.layer;
  };
  st.popupLayers = () => (deskMode() ? [] : [...st.wins.values()].filter((w) => !w.main && !w.dead && w.visible && !(w.style & 0x40000000) && w.layer).sort((a, b) => zKey(a) - zKey(b))
    .map((w) => ({ x: w.x | 0, y: w.y | 0, ...popFrame(w), title: w.title || '', w: w.layer.w, h: w.layer.h, px: w.layer.px, see: w.layer.see, style: w.style, dialog: !!w.dialog, active: topmost() === w })));
  /** ... and in the buffer drawn on: the desktop's in deskMode, the main client area's otherwise. */
  const originOf = (h) => { const o = screenOrigin(h); if (deskMode()) return o; const m = mainOrigin(); return { x: o.x - m.x, y: o.y - m.y }; };
  const deskScreen = () => {
    const D = st.desk;
    if (!st.deskPx || st.deskPx.length !== D.w * D.h) st.deskPx = new Uint32Array(D.w * D.h).fill(0x3a6ea5);
    return { w: D.w, h: D.h, px: st.deskPx };
  };
  // For DirectDraw's primary surface on a dialog application's desktop (src/win32/ddraw.js): the desktop
  // drawn on, and a window's client area on the screen.
  st.deskScreen = () => (deskMode() ? deskScreen() : null);
  st.clientOnScreen = (h) => { const w = win(h); if (!w || w.main) return null; const o = screenOrigin(h); return { l: o.x, t: o.y, r: o.x + (w.w | 0), b: o.y + (w.h | 0) }; };
  // What a hidden or moved window leaves: the desktop there, and the windows that were under it to paint.
  const uncoverRect = (o, W, H, w = null) => {
    // A layer gone: the screen composed again, now (Pinball's splash, destroyed while the table loads for
    // 2 s); over a display mode, the windows it covered paint again what it hid (Diablo's class notice).
    if (!deskMode()) { wm.redraw(); if (st.modeSet) for (const w of st.wins.values()) if (!w.main && !w.dead && w.visible && !(w.style & 0x40000000)) invalidate(w.hwnd, true, true); return; }
    const sc = deskScreen();
    // A dialog's frame with it (ncPaint draws one).
    if (w && (w.dialog || !w.main)) { const f = popFrame({ style: w.main ? st.style : w.style }); o = { x: o.x - f.b, y: o.y - f.b - f.cap }; W += 2 * f.b; H += 2 * f.b + f.cap; }
    for (let j = Math.max(0, o.y); j < Math.min(sc.h, o.y + H); j++) sc.px.fill(0x3a6ea5, j * sc.w + Math.max(0, o.x), j * sc.w + Math.max(0, Math.min(sc.w, o.x + W)));
    for (const w of st.wins.values()) if (!w.dead && (w.main ? st.shown : w.visible && !(w.style & 0x40000000))) invalidate(w.hwnd, true, true);
  };
  /*
   * A thread's end destroys the windows it made, as Windows does -- with no messages, nobody being left to
   * take them -- and what they covered is shown again. Unreal Tournament's splash thread, told WM_QUIT, ended
   * and left its picture on the screen.
   */
  st.threadWindowsGone = (x, tid) => {
    // The main window too (Unreal's splash is its first window), ended as DestroyWindow ends it: destroyed, not shown.
    const main = win(st.hwnd), mainGoes = main && main.tid === tid && !st.destroyed;
    const mine = [...st.wins.values()].filter((w) => w.tid === tid && !w.main && !w.dead);
    if (!mine.length && !mainGoes) return;
    const tops = mine.filter((w) => w.visible && !(w.style & 0x40000000)).map((w) => ({ o: screenOrigin(w.hwnd), W: w.w, H: w.h, w }));
    if (mainGoes && st.shown) tops.push({ o: screenOrigin(st.hwnd), W: st.w, H: st.h, w: main });
    for (const w of mine) { w.dead = true; st.wins.delete(w.hwnd); st.invalid.delete(w.hwnd); if (st.focus === w.hwnd) st.focus = 0; }
    if (mainGoes) { st.destroyed = true; st.shown = false; st.invalid.delete(st.hwnd); wm.dirty = true; }
    for (const t of tops) uncoverRect(t.o, t.W, t.H, t.w);
  };
  const dcFor = (h) => (!h || h === st.hwnd ? st.hdc : (0x02000000 | (h & 0xffffff)) >>> 0);
  const hwndOfDC = (hdc) => (hdc === st.hdc ? st.hwnd : ((hdc & 0xff000000) >>> 0) === 0x02000000 ? hdc & 0xffffff : 0);
  const shown = (h) => { for (let w = win(h); w; w = win(w.parent)) { if (w.main) return st.shown; if (!w.visible || w.dead) return false; if (!(w.style & 0x40000000)) return true; } return false; };
  // A dialog's frame on a dialog application's desktop, when it is due one (shown, uncovered:
  // ncDirty) and it paints -- as Windows sends WM_NCPAINT before WM_PAINT. Its caption active when it is
  // the topmost window. What the windows above cover is left alone.
  const ncPaint = (x, h) => {
    const w = win(h); if (!w || !w.ncDirty || (w.main && !w.dialog) || !deskMode() || !shownTop(w)) return;
    w.ncDirty = false;
    const R = topRect(w), { b, cap } = R.f; if (!b && !cap) return;
    const S = { w: R.r - R.l, h: R.b - R.t }; if (S.w <= 0 || S.h <= 0) return;
    const px = new Uint32Array(S.w * S.h), active = topmost() === w;
    wm.paintFrame(px, S, x.lx.romFont && x.lx.romFont(), { b, cap, title: w.main ? st.title : w.title, style: w.main ? st.style : w.style, dialog: !!w.dialog }, active);
    const sc = deskScreen(), cov = coversOf(w.main ? st.hwnd : w.hwnd);
    for (let j = 0; j < S.h; j++) {
      const Y = R.t + j; if (Y < 0 || Y >= sc.h) continue;
      const inner = j >= b + cap && j < S.h - b, cs = cov.filter((r) => Y >= r.t && Y < r.b);
      for (let i = 0; i < S.w; i++) {
        if (inner && i >= b && i < S.w - b) continue;
        const X = R.l + i; if (X < 0 || X >= sc.w || cs.some((r) => X >= r.l && X < r.r)) continue;
        sc.px[Y * sc.w + X] = px[j * S.w + i];
      }
    }
    wm.presentDesk(x.lx, sc);
  };
  // The active window changed: both frames painted again (their captions' colours).
  const activeFrames = (x, ...hs) => { for (const h of hs) { const w = h && win(h); if (w) { w.ncDirty = true; ncPaint(x, h); } } };
  // Invalidate: to be painted (WM_PAINT when the queue is empty), erased first if asked; with its children.
  const invalidate = (h, erase, kids = false) => {
    const w = win(h); if (!w) return;
    st.invalid.add(h); if (erase) { w.erase = true; if (w.main || !(w.style & 0x40000000)) w.ncDirty = true; }
    if (kids) for (const c of st.wins.values()) if (c.parent === h && !c.dead && (c.style & 0x40000000)) invalidate(c.hwnd, erase, true);
  };
  st.invalidate = invalidate;
  // What is due a WM_PAINT, parents before their children, shown windows only.
  const paintOrder = () => {
    const depth = (h) => { let d = 0; for (let w = win(h); w && !w.main && (w.style & 0x40000000); w = win(w.parent)) d++; return d; };
    return [...st.invalid].filter((h) => win(h) && shown(h)).sort((a, b) => depth(a) - depth(b));
  };
  st.paintDue = () => paintOrder()[0];
  // A window's place changed (SetWindowPos, MoveWindow of a window that is not the main one): SWP_NOSIZE 1,
  // SWP_NOMOVE 2, SWP_SHOWWINDOW 40h, SWP_HIDEWINDOW 80h; WM_SIZE when its size changed.
  const placeOther = (x, hwnd, X, Y, w, h, flags, pop) => {
    const o = win(hwnd); if (!o) return 0;
    const parent = o.parent && win(o.parent) ? o.parent : st.hwnd;
    if (!(o.style & 0x40000000) && o.visible) uncoverRect(screenOrigin(hwnd), o.w, o.h, o); else invalidate(parent, true, true);
    // A top-level window's place and size are its frame's (a dialog's x and y on a dialog application's
    // desktop its client area's, as it keeps them).
    const f = o.style & 0x40000000 ? { b: 0, cap: 0 } : popFrame(o), inner = deskMode() && o.dialog;
    if (!(flags & 2)) { o.x = inner ? X + f.b : X; o.y = inner ? Y + f.b + f.cap : Y; }
    w = Math.max(0, w - 2 * f.b); h = Math.max(0, h - 2 * f.b - f.cap);
    const sized = !(flags & 1) && (o.w !== w || o.h !== h);
    if (!(flags & 1)) { o.w = w; o.h = h; }
    if (flags & 0x40) o.visible = true; if (flags & 0x80) o.visible = false;
    invalidate(hwnd, true, true);
    return sized ? send(x, [[0x05, 0, ((o.h & 0xffff) << 16 | (o.w & 0xffff)) >>> 0, hwnd]], () => 1, pop) : 1;
  };
  // DefWindowProc's part for the windows made here: the system controls painted and clicked, the
  // background erased with the class's brush, text set and got. undefined: the rest (below).
  // A window's background filled with `br` (WM_ERASEBKGND): 0 with none, and the window stays to be erased.
  const eraseWith = (x, hdc, br) => {
    const c = brushColor(br); if (c === null || !br) return 0;
    const t = target(x, hdc); if (t) { fillRect(t, 0, 0, t.w, t.h, c); t.done(); } return 1;
  };
  const ctlBrush = 0x01a00000 + 15;                                      // COLOR_3DFACE's
  // comctl32's other controls (src/win32/comctl.js), made when one is first used: the helpers it draws with.
  let cc = null;
  const comctl = () => (cc ||= commonControls({ st, target, fillRect, textMetrics, textOut, dcFor, dcState, invalidate, send, win, wideRead,
    loadBitmap: (x, inst, id) => st.gdi.get(user32.LoadBitmapA[1](x, inst, id)) || null }));
  const defWindow = (x, hwnd, msg, wp, lp) => {
    const w = win(hwnd); if (!w) return undefined;
    // A game's or an intro's window: as it always was, but erased with its class's brush, and its text set and
    // read (WM_SETTEXT, WM_GETTEXT, WM_GETTEXTLENGTH) -- Unreal Tournament titles its window so.
    if (w.main && !st.mainDialog && msg !== 0x14 && msg !== 0x0c && msg !== 0x0d && msg !== 0x0e) return undefined;
    if ((w.cls === 'combobox' || w.cls === 'listbox') && LIST_OPS[w.cls][msg]) return listOp(x, hwnd, w, LIST_OPS[w.cls][msg], wp, lp);
    if (w.cls === 'combobox' || w.cls === 'listbox') { const r = listInput(x, hwnd, w, msg, wp, lp); if (r !== undefined) return r; }
    if (w.cls === 'systreeview32') { const r = msg >= 0x1100 && msg < 0x1200 ? treeOp(x, hwnd, w, msg, wp, lp) : treeInput(x, hwnd, w, msg, wp, lp); if (r !== undefined) return r; }
    if (COMMON_CONTROLS.has(w.cls)) { const r = comctl().message(x, hwnd, w, msg, wp, lp); if (r !== undefined) return r; }   // src/win32/comctl.js
    switch (msg) {
      case 0x0c:                                                         // WM_SETTEXT: a game's main window its caption only, redrawn
        w.title = lp ? x.str(lp, 0x8000) : ''; if (hwnd === st.hwnd) st.title = w.title;
        if (w.main && !st.mainDialog) wm.dirty = true; else invalidate(hwnd, true);
        return 1;
      case 0x0d: { const t = (w.title || '').slice(0, Math.max(0, wp - 1)); if (wp) x.write(lp, ansi(t + '\0')); return t.length; }   // WM_GETTEXT
      case 0x0e: return (w.title || '').length;                          // WM_GETTEXTLENGTH
      case 0x30: w.font = wp; if (lp & 0xffff) invalidate(hwnd, true); return 0;   // WM_SETFONT
      case 0x31: return w.font || 0;                                     // WM_GETFONT
      case 0x14: {                                                       // WM_ERASEBKGND: the class's background
        const info = st.classInfo.get(w.cls), br = w.cls === '#32770' ? ctlBrush : info ? (info[28] | info[29] << 8 | info[30] << 16 | info[31] << 24) >>> 0 : 0;
        return eraseWith(x, wp, br);
      }
      case 0x132: case 0x133: case 0x134: case 0x135: case 0x136: case 0x137: case 0x138: return ctlBrush;   // WM_CTLCOLOR*: the face
      case 0xf0: return w.checked | 0;                                   // BM_GETCHECK
      case 0xf1: w.checked = wp; invalidate(hwnd, true); return 0;       // BM_SETCHECK
      case 0xf2: return (w.checked | 0) | (w.pushed ? 4 : 0);            // BM_GETSTATE
      case 0xf3: w.pushed = !!wp; invalidate(hwnd, true); return 0;      // BM_SETSTATE
      case 0xf4: w.style = (w.style & ~0xffff) | (wp & 0xffff); if (lp) invalidate(hwnd, true); return 0;   // BM_SETSTYLE
      case 0xf7: case 0x172: { const prev = w.imageHandle || 0; w.imageHandle = lp; if (msg === 0x172) fitPicture(w); invalidate(hwnd, true); return prev; }   // BM_SETIMAGE, STM_SETIMAGE
      case 0xf6: case 0x173: return w.imageHandle || 0;                  // BM_GETIMAGE, STM_GETIMAGE
      case 0x87: return w.cls === 'button' ? 0x2000 | ((w.style & 15) === 1 ? 0x10 : 0x20) : 0;   // WM_GETDLGCODE
      case 0x0f: return paintControl(x, hwnd, w);                        // WM_PAINT
      /*
       * An edit control's typing: WM_CHAR adds a character (replacing the text when it is all selected, as on
       * getting the focus), Backspace takes the last off; EM_SETSEL 0, -1 selects all. Its parent hears
       * EN_CHANGE (300h). The caret is always at the end.
       */
      case 0x102: if (w.cls === 'edit') {
        const t = w.selAll ? '' : w.title || '';
        if (wp === 8) w.title = w.selAll ? '' : t.slice(0, -1);
        else if (wp >= 32 && wp < 256 && !(w.style & 0x800)) { if (w.style & 0x2000 && !(wp >= 48 && wp <= 57)) return 0; w.title = t + String.fromCharCode(wp); }   // ES_READONLY, ES_NUMBER
        else return 0;
        w.selAll = false; invalidate(hwnd, true);
        st.msgs.push({ msg: 0x111, wp: (0x300 << 16 | (w.id & 0xffff)) >>> 0, lp: hwnd, hwnd: w.parent });
        return 0;
      } break;
      case 0xb1: if (w.cls === 'edit') { w.selAll = wp === 0 && (lp | 0) === -1; invalidate(hwnd, true); return 1; } break;   // EM_SETSEL
      case 0xc5: if (w.cls === 'edit') return 0; break;                  // EM_LIMITTEXT
      case 0x201: if (w.cls === 'edit') { st.focus = hwnd; w.selAll = false; invalidate(hwnd, true); return 0; }   // a click: the focus, the caret at the end
        if (w.cls === 'button' && w.enabled !== false) { w.pushed = true; st.capture = hwnd; invalidate(hwnd, false); return 0; } break;   // WM_LBUTTONDOWN
      case 0x202:                                                         // WM_LBUTTONUP: a click when it is let go over the button
        if (w.cls === 'button' && w.pushed) {
          w.pushed = false; st.capture = 0; invalidate(hwnd, false);
          const X = (lp << 16) >> 16, Y = lp >> 16;
          const type = w.style & 15;
          if (type === 2 || type === 3) w.checked = w.checked ? 0 : 1;   // a check box toggles
          if (X >= 0 && Y >= 0 && X < w.w && Y < w.h) return send(x, [[0x111, (0 << 16) | (w.id & 0xffff), hwnd, w.parent]], () => 0, 16);   // WM_COMMAND, BN_CLICKED
          return 0;
        }
        break;
      default: break;
    }
    return undefined;
  };
  /*
   * List boxes and combo boxes (3D Pinball's Player Controls, a drop-down list of keys for each flipper):
   * their items -- text and a DWORD each, sorted when the style says -- as the LB_ and CB_ messages keep
   * them, the selection, and its text as a combo box's own. A drop-down's list opens under its field on a
   * click and a click on an item chooses it (CBN_SELCHANGE to the parent); the arrow keys move the choice.
   */
  const LIST_OPS = {
    combobox: { 0x143: 'add', 0x144: 'del', 0x146: 'count', 0x147: 'getsel', 0x148: 'gettext', 0x149: 'textlen', 0x14a: 'insert', 0x14b: 'reset', 0x14c: 'find',
      0x14d: 'select', 0x14e: 'setsel', 0x14f: 'show', 0x150: 'getdata', 0x151: 'setdata', 0x157: 'dropped', 0x158: 'findexact' },
    listbox: { 0x180: 'add', 0x181: 'insert', 0x182: 'del', 0x184: 'reset', 0x186: 'setsel', 0x188: 'getsel', 0x189: 'gettext', 0x18a: 'textlen', 0x18b: 'count',
      0x18c: 'select', 0x18f: 'find', 0x199: 'getdata', 0x19a: 'setdata', 0x1a2: 'findexact' },
  };
  const isDrop = (w) => w.cls === 'combobox' && (w.style & 3) !== 1;     // CBS_DROPDOWN, CBS_DROPDOWNLIST: a field and a list that opens
  const notifyParent = (w, code) => st.msgs.push({ msg: 0x111, wp: ((code << 16) | (w.id & 0xffff)) >>> 0, lp: w.hwnd, hwnd: w.parent });
  const listOp = (x, hwnd, w, op, wp, lp) => {
    const items = (w.items ||= []), combo = w.cls === 'combobox', n = items.length, i = wp | 0;
    const strs = !(w.style & 0x30) || (w.style & (combo ? 0x200 : 0x40));   // owner-drawn without HASSTRINGS: lParam is the item's data
    const sorted = w.style & (combo ? 0x100 : 2);
    const pick = (k) => { w.sel = k; if (combo) w.title = k >= 0 && items[k] ? items[k].text : ''; invalidate(hwnd, true); return k; };
    const find = (exact) => {
      const want = strs ? x.str(lp, 1024).toLowerCase() : null;
      for (let k = 1; k <= n; k++) { const j = (i + k + n) % n, it = items[j]; if (strs ? (exact ? it.text.toLowerCase() === want : it.text.toLowerCase().startsWith(want)) : it.data === lp) return j; }
      return -1;
    };
    switch (op) {
      case 'add': case 'insert': {
        const it = { text: strs ? x.str(lp, 1024) : '', data: strs ? 0 : lp };
        let at = op === 'insert' ? (i < 0 || i > n ? n : i) : n;
        if (op === 'add' && sorted && strs) { at = items.findIndex((o) => o.text.toLowerCase() > it.text.toLowerCase()); if (at < 0) at = n; }
        items.splice(at, 0, it); if ((w.sel ?? -1) >= at) w.sel++; invalidate(hwnd, true); return at;
      }
      case 'del': if (i < 0 || i >= n) return -1; items.splice(i, 1); if (w.sel === i) pick(-1); else if (w.sel > i) w.sel--; invalidate(hwnd, true); return items.length;
      case 'reset': items.length = 0; pick(-1); return 0;
      case 'count': return n;
      case 'getsel': return w.sel ?? -1;
      case 'setsel': return i >= 0 && i < n ? pick(i) : (pick(-1), combo || i !== -1 ? -1 : 0);
      case 'gettext': if (i < 0 || i >= n) return -1; if (!strs) { x.w32(lp, items[i].data); return 4; } x.write(lp, ansi(items[i].text + '\0')); return items[i].text.length;
      case 'textlen': return i < 0 || i >= n ? -1 : strs ? items[i].text.length : 4;
      case 'find': return find(false);
      case 'findexact': return find(true);
      case 'select': { const k = find(false); return k < 0 ? -1 : pick(k); }
      case 'getdata': return i < 0 || i >= n ? -1 : items[i].data >>> 0;
      case 'setdata': if (i < 0 || i >= n) return -1; items[i].data = lp >>> 0; return 1;
      case 'dropped': return w.dropped ? 1 : 0;
      case 'show': if (!!wp !== !!w.dropped) toggleDrop(w, !!wp); return 1;
      default: return 0;
    }
  };
  const toggleDrop = (w, open) => {
    w.dropped = open;
    if (open) { st.focus = w.hwnd; st.capture = w.hwnd; } else { if (st.capture === w.hwnd) st.capture = 0; invalidate(w.parent, true, true); }
    invalidate(w.hwnd, true);
  };
  /*
   * A tree view (SysTreeView32, comctl32): its items -- text, images, state, lParam -- in a tree of
   * handles (from 1001h), drawn as Windows draws one: each shown item a row, indented by its depth, with
   * its +/- button (TVS_HASBUTTONS 1, at the root too with TVS_LINESATROOT 4), dotted lines (TVS_HASLINES
   * 2), the selected one highlighted (grey when the tree has not the focus, with TVS_SHOWSELALWAYS 20h).
   * A click selects (TVN_SELCHANGING, TVN_SELCHANGED to the parent, NM_CLICK) or opens and closes an item
   * (TVN_ITEMEXPANDING, TVN_ITEMEXPANDED); a double click opens and closes it too; the arrows move the
   * selection, Left and Right close and open, as on Windows. AVS's editor lists its effects so; the
   * StarCraft installer its folders. Not drawn: the images (image lists keep no pixels here), scroll bars.
   */
  const TVI_ROOT = 0xffff0000, TVI_FIRST = 0xffff0001, TVI_LAST = 0xffff0002, TVI_SORT = 0xffff0003;
  const tree = (w) => (w.tree ||= { items: new Map(), roots: [], sel: 0, top: 0, indent: 19, next: 0x1000, imgl: [0, 0] });
  const tvKids = (T, p) => (p && T.items.get(p) ? T.items.get(p).kids : T.roots);
  const tvHasKids = (it) => it.kids.length > 0 || it.children === 1;
  /** The rows shown, top to bottom: { it, depth }. */
  const tvRows = (T) => { const out = []; const walk = (list, d) => { for (const h of list) { const it = T.items.get(h); out.push({ it, depth: d }); if (it.state & 0x20) walk(it.kids, d + 1); } }; walk(T.roots, 0); return out; };
  const tvRowH = (w) => w.tvRowH || 16;
  const tvBorder = (w) => ((w.ex | 0) & 0x200 ? 2 : w.style & 0x800000 ? 1 : 0);   // WS_EX_CLIENTEDGE, WS_BORDER
  /** TVITEMA/W at p: what its mask (TVIF_TEXT 1, IMAGE 2, PARAM 4, STATE 8, SELECTEDIMAGE 20h, CHILDREN 40h) gives, into `it`. */
  const tvRead = (x, p, it, wide) => {
    const mask = x.r32(p);
    if (mask & 1) { const t = x.r32(p + 16); it.text = t === 0xffffffff ? '' : t ? (wide ? String.fromCharCode(...wideRead(x, t, -1, true)) : x.str(t, 1024)) : ''; }
    if (mask & 2) it.image = x.r32(p + 24) | 0;
    if (mask & 4) it.param = x.r32(p + 36);
    if (mask & 8) { const sm = x.r32(p + 12); it.state = (it.state & ~sm) | (x.r32(p + 8) & sm); }
    if (mask & 0x20) it.selImage = x.r32(p + 28) | 0;
    if (mask & 0x40) it.children = x.r32(p + 32) | 0;
  };
  const tvWrite = (x, p, it, wide) => {
    const mask = x.r32(p);
    if (mask & 1) { const buf = x.r32(p + 16), n = x.r32(p + 20) | 0; if (buf && n > 0) { const t = it.text.slice(0, n - 1); if (wide) { const b = new Uint8Array(2 * t.length + 2); for (let i = 0; i < t.length; i++) { b[2 * i] = t.charCodeAt(i) & 255; b[2 * i + 1] = t.charCodeAt(i) >> 8; } x.write(buf, b); } else x.write(buf, ansi(t + '\0')); } }
    if (mask & 2) x.w32(p + 24, it.image | 0);
    if (mask & 4) x.w32(p + 36, it.param >>> 0);
    if (mask & 8) x.w32(p + 8, it.state & (x.r32(p + 12) || 0xffff));
    if (mask & 0x20) x.w32(p + 28, it.selImage | 0);
    if (mask & 0x40) x.w32(p + 32, tvHasKids(it) ? 1 : 0);
  };
  /** NMTREEVIEW (NMHDR, action, itemOld, itemNew, ptDrag: 104 bytes) for the parent, in the program's memory. */
  const tvNotify = (x, w, code, action, oldIt, newIt) => {
    const T = tree(w), nm = x.win.heapAlloc(104), item = (at, it) => { if (!it) return; [0x1c, it.h, it.state, 0xffff, 0, 0, it.image | 0, it.selImage | 0, tvHasKids(it) ? 1 : 0, it.param >>> 0].forEach((v, i) => x.w32(at + 4 * i, v)); };
    x.write(nm, new Uint8Array(104)); x.w32(nm, w.hwnd); x.w32(nm + 4, w.id | 0); x.w32(nm + 8, (T.wide ? code - 49 : code) >>> 0); x.w32(nm + 12, action);
    item(nm + 16, oldIt); item(nm + 56, newIt);
    return [0x4e, w.id | 0, nm, w.parent];
  };
  const tvHdr = (x, w, code) => { const nm = x.win.heapAlloc(16); x.w32(nm, w.hwnd); x.w32(nm + 4, w.id | 0); x.w32(nm + 8, code >>> 0); return [0x4e, w.id | 0, nm, w.parent]; };
  /** The rows the tree shows at once, and the top row kept so that the selection is among them. */
  const tvVisible = (w) => Math.max(1, Math.floor((w.h - 2 * tvBorder(w)) / tvRowH(w)));
  const tvScrollTo = (w, h) => {
    const T = tree(w), rows = tvRows(T), k = rows.findIndex((r) => r.it.h === h); if (k < 0) return;
    const vis = tvVisible(w); if (k < T.top) T.top = k; else if (k >= T.top + vis) T.top = k - vis + 1;
  };
  // Select item h (0: none): the parent asked first, then told -- by what means (TVC_BYMOUSE 1, BYKEYBOARD 2).
  const tvSelect = (x, hwnd, w, h, action, extra = []) => {
    const T = tree(w), was = T.items.get(T.sel), it = T.items.get(h);
    if ((h || 0) === (T.sel || 0)) return extra;
    if (was) was.state &= ~2;
    T.sel = it ? h : 0; if (it) { it.state |= 2; for (let p = it.parent; p; p = T.items.get(p).parent) T.items.get(p).state |= 0x20; tvScrollTo(w, h); }
    invalidate(hwnd, true);
    return [tvNotify(x, w, -401, action, was, it), tvNotify(x, w, -402, action, was, it), ...extra];
  };
  // Open or close item h (TVE_COLLAPSE 1, TVE_EXPAND 2, TVE_TOGGLE 3), the parent told when asked (notify).
  const tvExpand = (x, hwnd, w, h, how, notify) => {
    const T = tree(w), it = T.items.get(h); if (!it) return [];
    const open = (how & 3) === 3 ? !(it.state & 0x20) : (how & 3) === 2;
    if (!!(it.state & 0x20) === open && !notify) return [];
    const msgs = notify && tvHasKids(it) ? [tvNotify(x, w, -405, open ? 2 : 1, null, it)] : [];
    it.state = open ? it.state | 0x60 : it.state & ~0x20;
    if (!open && T.sel && T.items.get(T.sel)) { for (let p = T.items.get(T.sel).parent; p; p = T.items.get(p).parent) if (p === h) { const s0 = T.items.get(T.sel); s0.state &= ~2; T.sel = h; it.state |= 2; break; } }
    invalidate(hwnd, true);
    if (notify && tvHasKids(it)) msgs.push(tvNotify(x, w, -406, open ? 2 : 1, null, it));
    return msgs;
  };
  const tvDrop = (T, h) => { const it = T.items.get(h); if (!it) return; for (const k of [...it.kids]) tvDrop(T, k); const list = tvKids(T, it.parent), i = list.indexOf(h); if (i >= 0) list.splice(i, 1); T.items.delete(h); if (T.sel === h) T.sel = 0; };
  const treeOp = (x, hwnd, w, msg, wp, lp) => {
    const T = tree(w), wide = msg === 0x1132 || msg === 0x113e || msg === 0x113f;
    if (wide) T.wide = true;
    switch (msg) {
      case 0x1100: case 0x1132: {                                         // TVM_INSERTITEM: TVINSERTSTRUCT {hParent, hInsertAfter, TVITEM}
        const par0 = x.r32(lp), after = x.r32(lp + 4), par = par0 === TVI_ROOT || !T.items.has(par0) ? 0 : par0;
        const it = { h: (T.next = T.next + 1), parent: par, kids: [], text: '', image: 0, selImage: 0, state: 0, param: 0, children: 0 };
        tvRead(x, lp + 8, it, wide); it.state &= ~2;
        T.items.set(it.h, it);
        const list = tvKids(T, par);
        if (after === TVI_FIRST) list.unshift(it.h);
        else if (after === TVI_SORT) { const i = list.findIndex((k) => T.items.get(k).text.localeCompare(it.text, 'en', { sensitivity: 'base' }) > 0); list.splice(i < 0 ? list.length : i, 0, it.h); }
        else { const i = list.indexOf(after); list.splice(i < 0 || after === TVI_LAST ? list.length : i + 1, 0, it.h); }
        invalidate(hwnd, true); return it.h;
      }
      case 0x1101:                                                         // TVM_DELETEITEM (TVI_ROOT, or NULL: all)
        if (!lp || lp === TVI_ROOT) { T.items.clear(); T.roots = []; T.sel = 0; T.top = 0; } else if (T.items.has(lp)) tvDrop(T, lp); else return 0;
        invalidate(hwnd, true); return 1;
      case 0x1102: { const msgs = tvExpand(x, hwnd, w, lp, wp, false); return T.items.has(lp) ? (msgs.length ? send(x, msgs, () => 1, 16) : 1) : 0; }   // TVM_EXPAND
      case 0x1104: {                                                       // TVM_GETITEMRECT: *(HTREEITEM *)rect in, its row out
        const h = x.r32(lp), rows = tvRows(T), k = rows.findIndex((r) => r.it.h === h); if (k < T.top || k < 0) return 0;
        const b = tvBorder(w), y = b + (k - T.top) * tvRowH(w), r = rows[k], x0 = b + (r.depth + ((w.style & 5) === 5 ? 1 : 0)) * T.indent + ((w.style & 1) ? 0 : 3);
        [wp ? x0 : b, y, wp ? x0 + (T.measure ? T.measure(r.it.text) : 8 * r.it.text.length) + 4 : w.w - b, y + tvRowH(w)].forEach((v, i) => x.w32(lp + 4 * i, v)); return 1;
      }
      case 0x1105: return T.items.size;                                    // TVM_GETCOUNT
      case 0x1106: return T.indent;                                        // TVM_GETINDENT
      case 0x1107: T.indent = Math.max(wp, 3); invalidate(hwnd, true); return 0;   // TVM_SETINDENT
      case 0x1108: return T.imgl[wp & 1] || 0;                             // TVM_GETIMAGELIST
      case 0x1109: { const was = T.imgl[wp & 1] || 0; T.imgl[wp & 1] = lp; return was; }   // TVM_SETIMAGELIST
      case 0x110a: {                                                       // TVM_GETNEXTITEM
        const it = T.items.get(lp), sib = (d) => { if (!it) return 0; const l = tvKids(T, it.parent), i = l.indexOf(lp); return l[i + d] || 0; };
        const rows = tvRows(T), k = rows.findIndex((r) => r.it.h === lp);
        switch (wp & 0xf) {
          case 0: return T.roots[0] || 0;                                  // TVGN_ROOT
          case 1: return sib(1); case 2: return sib(-1);                   // TVGN_NEXT, TVGN_PREVIOUS
          case 3: return it ? it.parent : 0;                               // TVGN_PARENT
          case 4: return lp && lp !== TVI_ROOT ? (it ? it.kids[0] || 0 : 0) : T.roots[0] || 0;   // TVGN_CHILD
          case 5: return rows[T.top] ? rows[T.top].it.h : 0;               // TVGN_FIRSTVISIBLE
          case 6: return k >= 0 && rows[k + 1] ? rows[k + 1].it.h : 0;     // TVGN_NEXTVISIBLE
          case 7: return k > 0 ? rows[k - 1].it.h : 0;                     // TVGN_PREVIOUSVISIBLE
          case 8: return T.drop || 0;                                      // TVGN_DROPHILITE
          case 9: return T.sel || 0;                                       // TVGN_CARET
          case 10: return rows.length ? rows[rows.length - 1].it.h : 0;    // TVGN_LASTVISIBLE
          default: return 0;
        }
      }
      case 0x110b: {                                                       // TVM_SELECTITEM: TVGN_CARET 9, DROPHILITE 8, FIRSTVISIBLE 5
        if ((wp & 0xf) === 8) { T.drop = lp; invalidate(hwnd, true); return 1; }
        if ((wp & 0xf) === 5) { const k = tvRows(T).findIndex((r) => r.it.h === lp); if (k >= 0) T.top = k; invalidate(hwnd, true); return 1; }
        if (lp && !T.items.has(lp)) return 0;
        const msgs = tvSelect(x, hwnd, w, lp, 0); return msgs.length ? send(x, msgs, () => 1, 16) : 1;
      }
      case 0x110c: case 0x113e: { const it = T.items.get(x.r32(lp + 4)); if (!it) return 0; tvWrite(x, lp, it, wide); return 1; }   // TVM_GETITEM
      case 0x110d: case 0x113f: {                                          // TVM_SETITEM
        const it = T.items.get(x.r32(lp + 4)); if (!it) return 0;
        const wasSel = it.state & 2; tvRead(x, lp, it, wide); it.state = (it.state & ~2) | wasSel; invalidate(hwnd, true); return 1;
      }
      case 0x1110: return tvVisible(w);                                    // TVM_GETVISIBLECOUNT
      case 0x1111: {                                                       // TVM_HITTEST: TVHITTESTINFO {pt, flags, hItem}
        const r = tvHit(w, x.r32(lp) | 0, x.r32(lp + 4) | 0); x.w32(lp + 8, r.flags); x.w32(lp + 12, r.h); return r.h;
      }
      case 0x1113: { const l = tvKids(T, lp === TVI_ROOT ? 0 : lp); l.sort((a, b) => T.items.get(a).text.localeCompare(T.items.get(b).text, 'en', { sensitivity: 'base' })); invalidate(hwnd, true); return 1; }   // TVM_SORTCHILDREN
      case 0x1114: { const it = T.items.get(lp); if (!it) return 0; for (let p = it.parent; p; p = T.items.get(p).parent) T.items.get(p).state |= 0x60; tvScrollTo(w, lp); invalidate(hwnd, true); return 1; }   // TVM_ENSUREVISIBLE
      case 0x111b: { const was = tvRowH(w); if (wp !== 0xffffffff) w.tvRowH = Math.max(1, wp | 0); invalidate(hwnd, true); return was; }   // TVM_SETITEMHEIGHT
      case 0x111c: return tvRowH(w);                                       // TVM_GETITEMHEIGHT
      case 0x111d: { const was = T.bk ?? -1; T.bk = lp === 0xffffffff ? undefined : lp; invalidate(hwnd, true); return was; }   // TVM_SETBKCOLOR
      case 0x111e: { const was = T.fg ?? -1; T.fg = lp === 0xffffffff ? undefined : lp; invalidate(hwnd, true); return was; }   // TVM_SETTEXTCOLOR
      case 0x111f: return T.bk ?? -1; case 0x1120: return T.fg ?? -1;       // TVM_GETBKCOLOR, TVM_GETTEXTCOLOR
      default: return 0;                                                   // label editing, insert marks, scroll time: none
    }
  };
  /** What is at (X, Y) of the tree: { h, flags } -- TVHT_NOWHERE 1, ONITEMICON 2, ONITEMLABEL 4, ONITEMINDENT 8, ONITEMBUTTON 10h, ONITEMRIGHT 20h. */
  const tvHit = (w, X, Y) => {
    const T = tree(w), b = tvBorder(w), k = Math.floor((Y - b) / tvRowH(w)) + T.top, rows = tvRows(T);
    if (Y < b || k < 0 || k >= rows.length || X < 0 || X >= w.w) return { h: 0, flags: 1 };
    const r = rows[k], root = (w.style & 5) === 5 ? 1 : 0, lv = r.depth + root, x0 = b + lv * T.indent + (w.style & 1 && !lv ? 3 : 0);
    const btn = (w.style & 1) && tvHasKids(r.it) && lv > 0 && X >= x0 - T.indent && X < x0;
    const tw = (T.measure ? T.measure(r.it.text) : 8 * r.it.text.length) + 4;
    return { h: r.it.h, flags: btn ? 0x10 : X < x0 ? 8 : X < x0 + tw ? 4 : 0x20 };
  };
  const treeInput = (x, hwnd, w, msg, wp, lp) => {
    const T = tree(w), X = (lp << 16) >> 16, Y = lp >> 16;
    const go = (msgs, r = 0) => (msgs.length ? send(x, msgs, () => r, 16) : r);
    if (msg === 0x201 || msg === 0x204) {                                 // WM_LBUTTONDOWN, WM_RBUTTONDOWN
      st.focus = hwnd; invalidate(hwnd, true);
      const hit = tvHit(w, X, Y), now = x.lx.mono ? x.lx.mono() : 0;
      if (msg === 0x204) return go([...(hit.h ? tvSelect(x, hwnd, w, hit.h, 1) : []), tvHdr(x, w, -5)]);   // NM_RCLICK
      const dbl = hit.h && T.lastClick && T.lastClick.h === hit.h && now - T.lastClick.at < 0.5;
      T.lastClick = dbl ? null : { h: hit.h, at: now };
      if (hit.flags & 0x10) return go(tvExpand(x, hwnd, w, hit.h, 3, true));
      if (!hit.h) return go([tvHdr(x, w, -2)]);                            // NM_CLICK
      return go(tvSelect(x, hwnd, w, hit.h, 1, dbl ? [...tvExpand(x, hwnd, w, hit.h, 3, true), tvHdr(x, w, -3)] : [tvHdr(x, w, -2)]));   // NM_DBLCLK
    }
    if (msg === 0x100) {                                                   // WM_KEYDOWN: TVN_KEYDOWN, then the move
      const rows = tvRows(T), k = rows.findIndex((r) => r.it.h === T.sel), it = T.items.get(T.sel);
      const kd = x.win.heapAlloc(20); x.w32(kd, hwnd); x.w32(kd + 4, w.id | 0); x.w32(kd + 8, -412 >>> 0); x.w16(kd + 12, wp); x.w32(kd + 14, 0);
      const to = (j) => (rows[j] ? tvSelect(x, hwnd, w, rows[j].it.h, 2) : []);
      let move = [];
      if (wp === 0x26) move = to(Math.max(0, k - 1)); else if (wp === 0x28) move = to(k < 0 ? 0 : Math.min(rows.length - 1, k + 1));
      else if (wp === 0x24) move = to(0); else if (wp === 0x23) move = to(rows.length - 1);
      else if (wp === 0x21) move = to(Math.max(0, k - tvVisible(w) + 1)); else if (wp === 0x22) move = to(Math.min(rows.length - 1, k + tvVisible(w) - 1));
      else if (it && (wp === 0x25 || wp === 0x6d)) move = it.state & 0x20 && tvHasKids(it) ? tvExpand(x, hwnd, w, it.h, 1, true) : wp === 0x25 && it.parent ? tvSelect(x, hwnd, w, it.parent, 2) : [];
      else if (it && (wp === 0x27 || wp === 0x6b)) move = !(it.state & 0x20) && tvHasKids(it) ? tvExpand(x, hwnd, w, it.h, 2, true) : wp === 0x27 && it.kids[0] ? tvSelect(x, hwnd, w, it.kids[0], 2) : [];
      return go([[0x4e, w.id | 0, kd, w.parent], ...move]);
    }
    if (msg === 0x20a) { const d = (wp >> 16) > 0 ? -3 : 3; T.top = Math.max(0, Math.min(Math.max(0, tvRows(T).length - tvVisible(w)), T.top + d)); invalidate(hwnd, true); return 0; }   // WM_MOUSEWHEEL
    if (msg === 0x07 || msg === 0x08) { invalidate(hwnd, true); return undefined; }   // WM_SETFOCUS, WM_KILLFOCUS: the selection's colour
    if (msg === 0x87) return 0x01 | 0x04;                                  // WM_GETDLGCODE: DLGC_WANTARROWS | DLGC_WANTCHARS
    if (msg === 0x0f) { drawTree(x, hwnd, w); return 0; }
    if (msg === 0x14) return 1;                                            // WM_ERASEBKGND: WM_PAINT fills it all
    return undefined;
  };
  // The tree's face: white (or its TVM_SETBKCOLOR), its border, and its rows.
  const drawTree = (x, hwnd, w) => {
    st.invalid.delete(hwnd); w.erase = false;
    const hdc = dcFor(hwnd), t = target(x, hdc); if (!t) return;
    if (w.font) st.dcFonts.set(hdc, w.font);
    const T = tree(w), m = textMetrics(hdc), d = dcState(hdc), rowH = (w.tvRowH ||= Math.max(16, m.height + 3)), b = tvBorder(w);
    const bg = T.bk !== undefined ? rgbOf(T.bk) : 0xffffff, fg = T.fg !== undefined ? rgbOf(T.fg) : 0;
    fillRect(t, 0, 0, t.w, t.h, bg);
    if (b === 1) { fillRect(t, 0, 0, t.w, 1, 0); fillRect(t, 0, t.h - 1, t.w, t.h, 0); fillRect(t, 0, 0, 1, t.h, 0); fillRect(t, t.w - 1, 0, t.w, t.h, 0); }
    if (b === 2) {
      fillRect(t, 0, 0, t.w, 1, 0x808080); fillRect(t, 0, 0, 1, t.h, 0x808080); fillRect(t, 0, t.h - 1, t.w, t.h, 0xffffff); fillRect(t, t.w - 1, 0, t.w, t.h, 0xffffff);
      fillRect(t, 1, 1, t.w - 1, 2, 0x404040); fillRect(t, 1, 1, 2, t.h - 1, 0x404040); fillRect(t, 1, t.h - 2, t.w - 1, t.h - 1, 0xd4d0c8); fillRect(t, t.w - 2, 1, t.w - 1, t.h - 1, 0xd4d0c8);
    }
    const put = (str, X, Y, ink) => {
      if (!str) return; const buf = x.win.heapAlloc(str.length + 1); x.write(buf, Uint8Array.from(str, (c) => c.charCodeAt(0) & 255));
      const keep = [d.bkMode, d.textColor]; d.bkMode = 1; d.textColor = ink; textOut(x, t, d, m, X, Y, 0, 0, buf, str.length); [d.bkMode, d.textColor] = keep; x.win.heapFree(buf);
    };
    const dot = (X, Y) => { if (X >= b && Y >= b && X < t.w - b && Y < t.h - b) t.px[Y * t.w + X] = 0x808080; };
    const rows = tvRows(T), vis = tvVisible(w), focused = st.focus === hwnd, root = (w.style & 5) === 5 ? 1 : 0, ind = T.indent;
    T.top = Math.max(0, Math.min(T.top, Math.max(0, rows.length - vis)));
    const measure = (str) => { let n = 0; for (const c of str) n += m.font ? m.font.glyph(c.charCodeAt(0) & 255, m.ppem).cellIncX : m.avg; return n; };
    T.measure = measure;                                                  // for tvHit's labels
    for (let k = T.top, Y = b; k < rows.length && Y < t.h - b; k++, Y += rowH) {
      const { it, depth } = rows[k], lv = depth + root, x0 = b + lv * ind + ((w.style & 1) && !lv ? 3 : 0), cy = Y + (rowH >> 1);
      if (w.style & 2) {                                                    // TVS_HASLINES: to the parent, and on to the next sibling
        const cx = x0 - ind + (ind >> 1);
        if (lv > 0) {
          for (let i = cx; i < x0 - 2; i += 2) dot(i, cy);
          const sibs = tvKids(T, it.parent), last = sibs[sibs.length - 1] === it.h;
          for (let j = Y; j < (last ? cy : Y + rowH); j += 2) dot(cx, j);
          for (let p = T.items.get(it.parent), dd = lv - 1; p && dd > 0; p = T.items.get(p.parent), dd--) {
            const ps = tvKids(T, p.parent); if (ps[ps.length - 1] === p.h) continue;
            const px0 = b + dd * ind - ind + (ind >> 1); for (let j = Y; j < Y + rowH; j += 2) dot(px0, j);
          }
        }
      }
      if ((w.style & 1) && lv > 0 && tvHasKids(it)) {                      // the button: a 9x9 box, - or +
        const bx = x0 - ind + (ind >> 1) - 4, by = cy - 4;
        fillRect(t, bx, by, bx + 9, by + 9, 0xffffff);
        fillRect(t, bx, by, bx + 9, by + 1, 0x808080); fillRect(t, bx, by + 8, bx + 9, by + 9, 0x808080); fillRect(t, bx, by, bx + 1, by + 9, 0x808080); fillRect(t, bx + 8, by, bx + 9, by + 9, 0x808080);
        fillRect(t, bx + 2, by + 4, bx + 7, by + 5, 0);
        if (!(it.state & 0x20)) fillRect(t, bx + 4, by + 2, bx + 5, by + 7, 0);
      }
      const tw = measure(it.text) + 4, sel = it.h === T.sel || it.h === T.drop, hot = sel && (focused || it.h === T.drop);
      if (sel && (hot || (w.style & 0x20))) fillRect(t, x0, Y, Math.min(t.w - b, x0 + tw), Y + rowH, hot ? 0x0a246a : 0xd4d0c8);
      put(it.text, x0 + 2, Y + ((rowH - m.height) >> 1), hot ? 0xffffff : fg);
    }
    t.done();
  };
  const listInput = (x, hwnd, w, msg, wp, lp) => {
    const X = (lp << 16) >> 16, Y = lp >> 16, items = w.items || [], rowH = w.rowH || 16;
    const choose = (k) => { if (k < 0 || k >= items.length || k === w.sel) return; w.sel = k; if (w.cls === 'combobox') w.title = items[k].text; invalidate(hwnd, true); notifyParent(w, 1); };   // CBN_SELCHANGE, LBN_SELCHANGE
    if (msg === 0x201) {                                                  // WM_LBUTTONDOWN
      st.focus = hwnd;
      if (w.cls === 'listbox') { choose(Math.floor((Y - 2) / rowH) + (w.top | 0)); return 0; }
      if (!isDrop(w)) return 0;
      if (!w.dropped) { if (Y < (w.fieldH || 21)) { toggleDrop(w, true); notifyParent(w, 7); } return 0; }   // CBN_DROPDOWN
      const inList = X >= 0 && X < w.w && Y >= (w.fieldH || 21) && Y < w.h;
      if (inList) choose(Math.floor((Y - (w.fieldH || 21) - 1) / rowH));
      toggleDrop(w, false); notifyParent(w, 8);                           // CBN_CLOSEUP
      return 0;
    }
    if (msg === 0x202 || msg === 0x200) return 0;
    if (msg === 0x100 && (wp === 0x26 || wp === 0x28)) { choose(Math.max(0, Math.min(items.length - 1, (w.sel ?? -1) + (wp === 0x28 ? 1 : -1)))); return 0; }   // Up, Down
    if (msg === 0x100 && (wp === 0x0d || wp === 0x1b) && w.dropped) { toggleDrop(w, false); return 0; }
    if (msg === 0x87) return 0x01 | 0x04;                                // WM_GETDLGCODE: DLGC_WANTARROWS | DLGC_WANTCHARS
    return undefined;
  };
  /*
   * A vertical scroll bar as Windows 2000 draws one, 16 pixels wide at x0, from y0, h high: its arrows'
   * buttons, the track's dither and the thumb, sized by what shows of the whole (page of total) and
   * placed by pos; with nothing to scroll (total <= page), the arrows greyed and no thumb.
   */
  const scrollBar = (t, x0, y0, h, pos, page, total) => {
    const btn = (bx, by, bw, bh) => {
      fillRect(t, bx, by, bx + bw, by + bh, 0xd4d0c8);
      fillRect(t, bx, by, bx + bw, by + 1, 0xd4d0c8); fillRect(t, bx, by, bx + 1, by + bh, 0xd4d0c8);
      fillRect(t, bx + 1, by + 1, bx + bw - 1, by + 2, 0xffffff); fillRect(t, bx + 1, by + 1, bx + 2, by + bh - 1, 0xffffff);
      fillRect(t, bx, by + bh - 1, bx + bw, by + bh, 0x404040); fillRect(t, bx + bw - 1, by, bx + bw, by + bh, 0x404040);
      fillRect(t, bx + 1, by + bh - 2, bx + bw - 1, by + bh - 1, 0x808080); fillRect(t, bx + bw - 2, by + 1, bx + bw - 1, by + bh - 1, 0x808080);
    };
    const on = total > page, arrow = (by, up) => {
      for (const [ox, c] of on ? [[0, 0]] : [[1, 0xffffff], [0, 0x808080]]) for (let k = 0; k < 4; k++) fillRect(t, x0 + 4 + k + ox, (up ? by + 9 - k : by + 6 + k) + ox, x0 + 11 - k + ox, (up ? by + 7 + k : by + 10 - k) + ox, c);
    };
    const bh = Math.min(16, h >> 1);
    btn(x0, y0, 16, bh); arrow(y0, true); btn(x0, y0 + h - bh, 16, bh); arrow(y0 + h - bh, false);
    for (let Y = y0 + bh; Y < y0 + h - bh; Y++) for (let X = x0; X < x0 + 16; X++) if (X >= 0 && X < t.w && Y >= 0 && Y < t.h) t.px[Y * t.w + X] = (X + Y) & 1 ? 0xffffff : 0xd4d0c8;
    const track = h - 2 * bh; if (!on || track < 8) return;
    const th = Math.max(8, Math.round(track * page / total)), ty = y0 + bh + Math.round((track - th) * Math.min(1, pos / Math.max(1, total - page)));
    btn(x0, ty, 16, th);
  };
  // A list's or a combo box's face: a sunken white field, the drop-down's button with its arrow, the items.
  // An item is the font's height (13 pixels for MS Sans Serif 8); a list box without LBS_NOINTEGRALHEIGHT
  // (100h) is made as high as a whole number of them, and shows its scroll bar (WS_VSCROLL) when they do
  // not all fit, as Windows does.
  const drawList = (x, hwnd, w, hdc) => {
    if (w.font) st.dcFonts.set(hdc, w.font);
    const m = textMetrics(hdc), d = dcState(hdc), rowH = (w.rowH = Math.max(8, m.height)), items = w.items || [];
    if (!isDrop(w) && !(w.style & 0x100) && !w.integral) { w.integral = true; const n = Math.max(1, Math.floor((w.h - 4) / rowH)); if (n * rowH + 4 < w.h) w.h = n * rowH + 4; }   // its parent, painted first, filled what it gives up
    const t = target(x, hdc); if (!t) return;
    const put = (str, X, Y, ink) => {
      if (!str) return; const buf = x.win.heapAlloc(str.length + 1); x.write(buf, Uint8Array.from(str, (c) => c.charCodeAt(0) & 255));
      const keep = [d.bkMode, d.textColor]; d.bkMode = 1; d.textColor = ink; textOut(x, t, d, m, X, Y, 0, 0, buf, str.length); [d.bkMode, d.textColor] = keep; x.win.heapFree(buf);
    };
    const sunken = (x0, y0, x1, y1) => {
      fillRect(t, x0, y0, x1, y1, 0xffffff);
      fillRect(t, x0, y0, x1, y0 + 1, 0x808080); fillRect(t, x0, y0, x0 + 1, y1, 0x808080); fillRect(t, x0, y1 - 1, x1, y1, 0xffffff); fillRect(t, x1 - 1, y0, x1, y1, 0xffffff);
      fillRect(t, x0 + 1, y0 + 1, x1 - 1, y0 + 2, 0x404040); fillRect(t, x0 + 1, y0 + 1, x0 + 2, y1 - 1, 0x404040);
    };
    const row = (k, Y, x0, x1) => {
      const on = k === w.sel && (w.cls === 'listbox' || w.dropped || st.focus === hwnd);
      if (on) fillRect(t, x0, Y, x1, Y + rowH, 0x0a246a);
      put(items[k] ? items[k].text : '', x0 + 2, Y + 1, on ? 0xffffff : 0);
    };
    if (!isDrop(w)) {
      sunken(0, 0, t.w, t.h);
      const vis = Math.max(1, Math.floor((t.h - 4) / rowH)), bar = (w.style & 0x200000) && (items.length > vis || (w.style & 0x1000));   // LBS_DISABLENOSCROLL
      if ((w.sel ?? -1) >= 0) w.top = Math.max(0, Math.min(w.sel, Math.max(w.top | 0, w.sel - vis + 1)));
      const x1 = bar ? t.w - 2 - 16 : t.w - 2;
      for (let k = w.top | 0, Y = 2; k < items.length && Y + rowH <= t.h - 2; k++, Y += rowH) row(k, Y, 2, x1);
      if (bar) scrollBar(t, x1, 2, t.h - 4, w.top | 0, vis, items.length);
      t.done(); return;
    }
    const fh = (w.fieldH = Math.min(t.h, m.height + 8));
    sunken(0, 0, t.w, fh);
    const bx = t.w - 2 - 16;                                              // the button: raised, a black arrow down
    // The selection's text first, the button over it: a text wider than the field ends under the button.
    if (w.sel >= 0) row(w.sel, (fh - rowH) >> 1, 3, bx - 1);
    fillRect(t, bx, 2, t.w - 2, fh - 2, 0xd4d0c8);
    fillRect(t, bx, 2, t.w - 2, 3, 0xffffff); fillRect(t, bx, 2, bx + 1, fh - 2, 0xffffff); fillRect(t, bx, fh - 3, t.w - 2, fh - 2, 0x404040); fillRect(t, t.w - 3, 2, t.w - 2, fh - 2, 0x404040);
    const ax = bx + 4, ay = (fh >> 1) - 2; for (let k = 0; k < 4; k++) fillRect(t, ax + k, ay + k, ax + 7 - k, ay + k + 1, 0);
    if (w.dropped) {
      const lh = Math.min(t.h - fh, items.length * rowH + 2);
      fillRect(t, 0, fh, t.w, fh + lh, 0); fillRect(t, 1, fh + 1, t.w - 1, fh + lh - 1, 0xffffff);
      for (let k = 0, Y = fh + 1; k < items.length && Y + rowH <= fh + lh; k++, Y += rowH) row(k, Y, 1, t.w - 1);
    }
    t.done();
  };
  // A system control's WM_PAINT: an owner-drawn button asks its parent (WM_DRAWITEM); a push button,
  // a check box and a static are drawn here, text in the DC's colours after WM_CTLCOLOR* to the parent.
  const paintControl = (x, hwnd, w) => {
    st.invalid.delete(hwnd);
    const hdc = dcFor(hwnd), type = w.style & 15;
    if (w.cls === 'button' && type === 11) {                             // BS_OWNERDRAW
      const dis = x.win.heapAlloc(48);
      [4, w.id, 0, 1, (w.pushed ? 1 : 0) | (w.enabled === false ? 4 : 0) | (st.focus === hwnd ? 0x10 : 0), hwnd, hdc, 0, 0, w.w, w.h, 0].forEach((v, i) => x.w32(dis + 4 * i, v));
      return send(x, [[0x2b, w.id, dis, w.parent]], () => 0, 16);       // WM_DRAWITEM
    }
    // An edit control (Minesweeper's Custom Field): its face white, sunken, its text; any other window
    // (a dialog) erased with its brush (WM_ERASEBKGND) and validated, as DefWindowProc's BeginPaint does --
    // left due, it was painted again and again.
    if (w.cls === 'edit') return send(x, [[0x133, hdc, hwnd, w.parent]], () => { drawControl(x, hwnd, w, hdc, 0); return 0; }, 16);   // WM_CTLCOLOREDIT
    if (w.cls === 'combobox' || w.cls === 'listbox') return send(x, [[w.cls === 'listbox' ? 0x134 : 0x133, hdc, hwnd, w.parent]], () => { drawList(x, hwnd, w, hdc); return 0; }, 16);
    if (w.cls !== 'button' && w.cls !== 'static') {
      if (!w.erase) return 0;
      w.erase = false; return send(x, [[0x14, hdc, 0, hwnd]], () => 0, 16);
    }
    const ctl = w.cls === 'static' ? 0x138 : 0x135;                       // WM_CTLCOLORSTATIC, WM_CTLCOLORBTN
    return send(x, [[ctl, hdc, hwnd, w.parent]], (br) => { drawControl(x, hwnd, w, hdc, br); return 0; }, 16);
  };
  /** An icon of a module's resources (RT_GROUP_ICON 14 -> its first RT_ICON 3: a DIB twice its height, its
   *  colours then its AND mask) as a bitmap with a `mask` (1: transparent). */
  const loadIcon = (x, base, id) => {
    const g = findResource(x, base, 14, id); if (!g || x.r16(g.at + 4) < 1) return 0;
    const r = findResource(x, base, 3, x.r16(g.at + 6 + 12)); if (!r) return 0;
    const at = r.at, h2 = x.r32(at + 8), head = x.win.heapAlloc(r.size); x.write(head, x.bytes(at, r.size)); x.w32(head + 8, h2 >> 1);
    const d = decodeDib(x, head); x.win.heapFree(head); if (!d) return 0;
    const bpp = x.r16(at + 14), n = bpp <= 8 ? (x.r32(at + 32) || 1 << bpp) : 0, colours = at + x.r32(at) + 4 * n;
    const xs = ((d.w * bpp + 31) >> 5) << 2, ms = ((d.w + 31) >> 5) << 2, mask = new Uint8Array(d.w * d.h), m = colours + xs * d.h;
    for (let j = 0; j < d.h; j++) for (let i = 0; i < d.w; i++) mask[(d.h - 1 - j) * d.w + i] = (x.r8(m + j * ms + (i >> 3)) >> (7 - (i & 7))) & 1;
    return st.newHandle('bitmap', { ...d, mask });
  };
  const drawControl = (x, hwnd, w, hdc, br) => {
    const t = target(x, hdc); if (!t) return;
    const type = w.style & 15, face = brushColor(br || ctlBrush) ?? 0xd4d0c8, d = dcState(hdc);
    if (w.cls === 'static' && (type === 14 || type === 3)) {              // SS_BITMAP, SS_ICON: its picture
      // An icon named in the template by its resource id (Spider's cards beside its difficulties): loaded
      // from the program's RT_GROUP_ICON, its first image, its transparent pixels left as they are.
      if (type === 3 && w.image && !st.gdi.get(w.imageHandle)) w.imageHandle = loadIcon(x, x.win.base, w.image);
      // ...and a bitmap so, from RT_BITMAP: IrrFontTool's logo.
      if (type === 14 && w.image && !st.gdi.get(w.imageHandle)) w.imageHandle = user32.LoadBitmapA[1](x, x.win.base, w.image);
      const bm = st.gdi.get(w.imageHandle);
      if (bm && bm.px) for (let j = 0; j < Math.min(bm.h, t.h); j++) for (let i = 0; i < Math.min(bm.w, t.w); i++) { const c = bm.px[j * bm.w + i]; if (!bm.mask || !bm.mask[j * bm.w + i]) t.px[j * t.w + i] = c; }
      t.done(); return;
    }
    // A group box (BS_GROUPBOX) is a frame and its caption, the controls inside it showing through: filled, it
    // hid them (3D Pinball's Player Controls, its two group boxes made after the controls they hold).
    const group = w.cls === 'button' && type === 7;
    if (br && !group) fillRect(t, 0, 0, t.w, t.h, face);
    if (group) {
      if (w.font) st.dcFonts.set(hdc, w.font);
      const top = textMetrics(hdc).height >> 1;
      fillRect(t, 0, top, t.w - 1, top + 1, 0x808080); fillRect(t, 0, top, 1, t.h - 1, 0x808080); fillRect(t, 0, t.h - 2, t.w - 1, t.h - 1, 0x808080); fillRect(t, t.w - 2, top, t.w - 1, t.h - 1, 0x808080);
      fillRect(t, 1, top + 1, t.w - 2, top + 2, 0xffffff); fillRect(t, 1, top + 1, 2, t.h - 2, 0xffffff); fillRect(t, 0, t.h - 1, t.w, t.h, 0xffffff); fillRect(t, t.w - 1, top, t.w, t.h, 0xffffff);
    }
    if (w.cls === 'edit') {                                               // white, in a sunken edge (WS_EX_CLIENTEDGE's or WS_BORDER's)
      fillRect(t, 0, 0, t.w, t.h, 0xffffff);
      fillRect(t, 0, 0, t.w, 1, 0x808080); fillRect(t, 0, 0, 1, t.h, 0x808080); fillRect(t, 0, t.h - 1, t.w, t.h, 0xd4d0c8); fillRect(t, t.w - 1, 0, t.w, t.h, 0xd4d0c8);
      fillRect(t, 1, 1, t.w - 1, 2, 0x404040); fillRect(t, 1, 1, 2, t.h - 1, 0x404040);
    }
    // A multi-line edit's WS_VSCROLL bar: there always, greyed while its lines fit.
    const editBar = w.cls === 'edit' && (w.style & 4) && (w.style & 0x200000);
    // A check box (2, 3) or a radio button (4, 9): its box or its circle at the left, white and sunken, its
    // mark as BM_SETCHECK left it.
    const box = w.cls === 'button' && [2, 3, 4, 9, 5, 6].includes(type) && type !== 7;
    if (box) {
      const by = (t.h - 13) >> 1, round = type === 4 || type === 9;
      if (round) {
        for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) { const r = Math.hypot(i - 5.5, j - 5.5); if (r <= 6) t.px[(by + j) * t.w + i] = r > 5 ? (i + j < 11 ? 0x808080 : 0xffffff) : r > 4 ? (i + j < 11 ? 0x404040 : 0xd4d0c8) : 0xffffff; }
        if (w.checked) for (let j = 4; j < 8; j++) for (let i = 4; i < 8; i++) if (Math.hypot(i - 5.5, j - 5.5) < 2.3) t.px[(by + j) * t.w + i] = 0;
      } else {
        fillRect(t, 0, by, 13, by + 13, 0xffffff); fillRect(t, 0, by, 12, by + 1, 0x808080); fillRect(t, 0, by, 1, by + 12, 0x808080);
        fillRect(t, 1, by + 1, 11, by + 2, 0x404040); fillRect(t, 1, by + 1, 2, by + 11, 0x404040);
        if (w.checked) [3, 4, 5, 4, 3, 2, 1].forEach((dy, k) => fillRect(t, 3 + k, by + 3 + dy, 4 + k, by + 6 + dy, 0));
      }
    }
    // A push button as Windows 2000 draws it: white then face on the top and left, dark grey then shadow on
    // the bottom and right; the default one (BS_DEFPUSHBUTTON) inside a black line; pressed, a black line
    // and a shadow one, its text a pixel down and right.
    const push = w.cls === 'button' && (type === 0 || type === 1);
    if (push) {
      const frame = (x0, y0, x1, y1, c) => { fillRect(t, x0, y0, x1, y0 + 1, c); fillRect(t, x0, y0, x0 + 1, y1, c); fillRect(t, x0, y1 - 1, x1, y1, c); fillRect(t, x1 - 1, y0, x1, y1, c); };
      const o = type === 1 || w.pushed ? 1 : 0;
      if (o) frame(0, 0, t.w, t.h, 0);
      if (w.pushed) frame(1, 1, t.w - 1, t.h - 1, 0x808080);
      else {
        fillRect(t, o, o, t.w - o, o + 1, 0xffffff); fillRect(t, o, o, o + 1, t.h - o, 0xffffff);
        fillRect(t, o, t.h - o - 1, t.w - o, t.h - o, 0x404040); fillRect(t, t.w - o - 1, o, t.w - o, t.h - o, 0x404040);
        fillRect(t, o + 1, t.h - o - 2, t.w - o - 1, t.h - o - 1, 0x808080); fillRect(t, t.w - o - 2, o + 1, t.w - o - 1, t.h - o - 1, 0x808080);
      }
    }
    const dotted = (x0, y0, x1, y1) => {                                  // the focus rectangle, every other pixel
      for (let X = x0; X < x1; X++) { if ((X - x0) & 1) continue; if (y0 >= 0 && y0 < t.h && X >= 0 && X < t.w) t.px[y0 * t.w + X] = 0; if (y1 - 1 >= 0 && y1 - 1 < t.h && X >= 0 && X < t.w) t.px[(y1 - 1) * t.w + X] = 0; }
      for (let Y = y0; Y < y1; Y++) { if ((Y - y0) & 1) continue; if (x0 >= 0 && x0 < t.w && Y >= 0 && Y < t.h) t.px[Y * t.w + x0] = 0; if (x1 - 1 >= 0 && x1 - 1 < t.w && Y >= 0 && Y < t.h) t.px[Y * t.w + x1 - 1] = 0; }
    };
    const focused = st.focus === hwnd && w.cls === 'button';
    if (focused && push) dotted(4, 4, t.w - 4, t.h - 4);
    const text = w.cls === 'edit' ? (w.title || '') : (w.title || '').replace(/&(.)/g, '$1');   // an edit's & is text, not a mnemonic
    if (text) {
      if (w.font) st.dcFonts.set(hdc, w.font);
      const m = textMetrics(hdc), buf = x.win.heapAlloc(text.length + 1);
      x.write(buf, Uint8Array.from(text, (c) => c.charCodeAt(0) & 255));
      const widthOf = (str) => { let n = 0; for (const ch of str) n += m.font ? m.font.glyph(ch.charCodeAt(0) & 255, m.ppem).cellIncX : m.avg; return n; };
      // A static's text (SS_LEFT, SS_CENTER, SS_RIGHT) breaks between words to its width, as DrawText's
      // DT_WORDBREAK: Pinball's instructions, "Left Table Bump" on two lines.
      const lines = [];
      // ...and a multi-line edit control's (ES_MULTILINE, 4) to its width, from its first line shown (`top`),
      // its tabs as spaces: Quake III's setup shows its licence so.
      const multi = w.cls === 'edit' && (w.style & 4);
      // ...and a button's with BS_MULTILINE (2000h), inside its edges or beside its box: IrrFontTool's
      // "create bitmap font and copy to clipboard", cut at both ends.
      const wrapB = w.cls === 'button' && (w.style & 0x2000) && !group, room = t.w - (editBar ? 24 : 0) - (wrapB ? (box ? 18 : 8) : 0);
      if ((w.cls === 'static' && (w.style & 15) <= 2) || multi || wrapB) {
        for (const para of (multi ? text.replace(/\t/g, '    ') : text).split(/\r?\n/)) {
          let line = '';
          for (const word of para.split(' ')) { const next = line ? line + ' ' + word : word; if (line && widthOf(next) > room) { lines.push(line); line = word; } else line = next; }
          lines.push(line);
        }
      } else lines.push(text);
      const ink = d.textColor;
      lines.forEach((ln, k) => {
        const width = widthOf(ln);
        if (multi && k < (w.top | 0)) return;
        const X = w.cls === 'edit' ? 4 : group ? 8 : w.cls === 'button' ? (type <= 1 ? (t.w - width) >> 1 : 16) : (w.style & 3) === 1 ? (t.w - width) >> 1 : (w.style & 3) === 2 ? t.w - width : 0;
        const Y = group ? 0 : multi ? 3 + (k - (w.top | 0)) * m.height : w.cls === 'button' || w.cls === 'edit' ? ((t.h - lines.length * m.height) >> 1) + k * m.height : k * m.height;
        if (Y >= t.h) return;
        if (group) fillRect(t, X - 2, 0, X + width + 2, m.height, face);
        // An edit control with the focus and its text all selected: white on the selection's blue.
        const sel = w.cls === 'edit' && w.selAll && st.focus === hwnd;
        if (sel) { fillRect(t, X, Y, X + width, Y + m.height, 0x0a246a); d.textColor = 0xffffff; }
        x.write(buf, Uint8Array.from(ln, (c) => c.charCodeAt(0) & 255));
        const dx = push && w.pushed ? 1 : 0, keep = d.bkMode; d.bkMode = 1;
        // Disabled: embossed, white a pixel down and right under the shadow's grey, as Windows greys text.
        if (w.enabled === false && w.cls !== 'edit') { d.textColor = 0xffffff; textOut(x, t, d, m, X + 1, Y + 1, 0, 0, buf, ln.length); d.textColor = 0x808080; }
        textOut(x, t, d, m, X + dx, Y + dx, 0, 0, buf, ln.length); d.bkMode = keep; d.textColor = ink;
        if (focused && box && k === 0) dotted(X - 2, Y - 1, X + width + 2, Y + m.height + 1);   // a check box's or radio button's: round its text
      });
      x.win.heapFree(buf);
      if (editBar) { const page = Math.max(1, Math.floor((t.h - 6) / m.height)); scrollBar(t, t.w - 2 - 16, 2, t.h - 4, w.top | 0, page, lines.length); }
    } else if (editBar) scrollBar(t, t.w - 2 - 16, 2, t.h - 4, 0, 1, 0);
    t.done();
  };
  /*
   * A dialog from its template in memory (CreateDialogIndirectParam, and CreateDialogParam's resource):
   * DLGTEMPLATE or DLGTEMPLATEEX, its controls after it, sizes in dialog units -- a quarter of its font's average
   * width, an eighth of its height: 6 x 13 pixels for the system's font at 8 points (dialogFont). The dialog's procedure is DefDlgProcA's, which calls the program's
   * DLGPROC; the windows are all made first, then what Windows sends goes as one sequence: to the
   * dialog WM_NCCREATE and WM_CREATE, each control its own and WM_SETFONT, then WM_INITDIALOG.
   */
  /*
   * The font a template names and its base units, as GetDialogBaseUnits' article measures them: the mean width of the 52
   * letters, the height. The system's own faces at 8 points (what most dialogs ask) are the default one's 6 by 13.
   */
  const GUI_FONT = 0x01900010 + 17;                                         // DEFAULT_GUI_FONT
  const dialogFont = (size, weight, italic, charset, face) => {
    if (!face || size === 0x7fff || (size === 8 && /^(ms shell dlg|ms shell dlg 2|ms sans serif|microsoft sans serif|tahoma|helv)$/i.test(face))) return { font: GUI_FONT, bx: 6, by: 13 };
    const font = st.newHandle('font', { height: -Math.round(size * 96 / 72), weight: weight || 400, italic, charset, pitch: 0, face }), hdc = st.newHandle('dc', {});
    st.dcFonts.set(hdc, font);
    const m = textMetrics(hdc); let w = 0;
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz') { const g = m.font && m.font.glyph(c.charCodeAt(0), m.ppem); w += g ? g.cellIncX : m.avg; }
    st.dcFonts.delete(hdc); st.gdi.delete(hdc);
    return { font, bx: Math.max(1, (Math.floor(w / 26) + 1) >> 1), by: Math.max(1, m.height) };
  };
  /** A static control with a picture takes its size, unless it centres it (SS_CENTERIMAGE) or stretches it (SS_REALSIZECONTROL). */
  const fitPicture = (w) => {
    const bm = st.gdi.get(w.imageHandle);
    if (w.cls === 'static' && (w.style & 15) === 14 && !(w.style & 0x240) && bm && bm.px) { w.w = bm.w; w.h = bm.h; }
  };
  const createDialog = (x, inst, tpl, parent, dlgProc, param, pop, then = (dlg) => dlg) => {
    let p = tpl;
    const u16 = () => { const v = x.r16(p); p += 2; return v; }, u32 = () => { const v = x.r32(p); p += 4; return v; }, i16 = () => (u16() << 16) >> 16;
    const sz = () => { const c = x.r16(p); if (c === 0xffff) { p += 4; return x.r16(p - 2); } let t = ''; for (let ch; (ch = u16());) t += String.fromCharCode(ch); return t; };
    const align = () => { p = (p + 3) & ~3; };
    const ex = x.r16(tpl + 2) === 0xffff;
    let style, exStyle, n;
    if (ex) { p += 4; u32(); exStyle = u32(); style = u32(); n = u16(); } else { style = u32(); exStyle = u32(); n = u16(); }
    const X = i16(), Y = i16(), cx = i16(), cy = i16(), menu = sz(), cls = sz(), title = sz();
    let units = { font: GUI_FONT, bx: 6, by: 13 };
    if (style & 0x40) {                                                  // DS_SETFONT (and DS_SHELLFONT): size, (weight, italic, charset), face
      const size = u16(), weight = ex ? u16() : 400, ic = ex ? u16() : 0x100;
      units = dialogFont(size, weight, ic & 255, ic >> 8, sz());
    }
    const du = (v, axis) => Math.round(v * (axis ? units.by : units.bx) / (axis ? 8 : 4));
    const dlg = nextHwnd; nextHwnd += 4;
    const dProc = typeof cls === 'string' && cls ? st.classes.get(cls.toLowerCase()) || systemProc(x, '#32770') : systemProc(x, '#32770');
    st.wins.set(dlg, { hwnd: dlg, tid: x.lx.pid, cls: '#32770', proc: dProc, dlgProc, style: style >>> 0, parent, id: 0, x: du(X, 0), y: du(Y, 1), w: du(cx, 0), h: du(cy, 1),
      title: typeof title === 'string' ? title : '', visible: false, enabled: true, long: new Map(), dialog: true, units, menu, erase: true, z: zNext() });
    // A program whose first window is a dialog (an MFC dialog application, Half-Life's launcher): that
    // dialog is the window the screen shows, as a CreateWindowEx main window would be.
    // So is one whose owner is no window of the program's: GetForegroundWindow's before it has any (Chaos Theory).
    if (!st.mainMade && !win(parent)) {
      const w = win(dlg); w.main = true; st.mainMade = true; st.mainClass = '#32770'; st.mainDialog = true;
      st.hwnd = dlg; st.wndProc = dProc; st.style = style >>> 0; st.title = w.title; st.x = w.x; st.y = w.y; st.destroyed = false; st.shown = false; st.active = false;
      st.w = Math.max(1, w.w); st.h = Math.max(1, w.h); wm.dirty = true;
    }
    // A dialog over a main window not shown yet: the screen is the desktop, where the dialog sits (Diablo's
    // setup asks for its directory before it shows its window).
    else if (st.mainMade && !st.shown && !st.destroyed && !st.mainDialog && !(style & 0x40000000) && (!parent || parent === st.hwnd)) { st.mainDialog = st.deskLent = true; wm.dirty = true; }
    // Its place, when not the main window and not in a dialog application's desktop: the template's x and y
    // from its owner's client area (DS_ABSALIGN, 1: from the screen's corner), or centred on the owner
    // (DS_CENTER, 800h), as Windows places a dialog.
    if (!(style & 0x40000000) && (deskMode() || !win(dlg).main)) placeDialog(dlg, style, parent);
    const kids = [];
    for (let i = 0; i < n; i++) {
      align();
      let cs, cex, id;
      if (ex) { u32(); cex = u32(); cs = u32(); } else { cs = u32(); cex = u32(); }
      const kx = i16(), ky = i16(), kw = i16(), kh = i16();
      id = ex ? u32() : u16();
      const kc = sz(), kt = sz(), extra = u16(); p += extra;
      const key = typeof kc === 'number' ? ({ 0x80: 'button', 0x81: 'edit', 0x82: 'static', 0x83: 'listbox', 0x84: 'scrollbar', 0x85: 'combobox' })[kc] || kc : kc.toLowerCase();
      const h = nextHwnd; nextHwnd += 4;
      st.wins.set(h, { hwnd: h, tid: x.lx.pid, cls: key, proc: st.classes.get(key) || systemProc(x, key), style: (cs | 0x40000000) >>> 0, ex: cex, parent: dlg, id: id & 0xffff,
        x: du(kx, 0), y: du(ky, 1), w: du(kw, 0), h: du(kh, 1), title: typeof kt === 'string' ? kt : '', image: typeof kt === 'number' ? kt : 0,
        visible: !!(cs & 0x10000000), enabled: !(cs & 0x08000000), long: new Map() });
      kids.push(h);
      if (key === 'static' && (cs & 15) === 14 && win(h).image) { win(h).imageHandle = user32.LoadBitmapA[1](x, x.win.base, win(h).image); fitPicture(win(h)); }
    }
    const csFor = (h) => {
      const w = win(h), c = x.win.heapAlloc(48);
      x.write(c, new Uint8Array(48)); x.w32(c, h === dlg ? param : 0); x.w32(c + 4, inst); x.w32(c + 12, w.parent);
      x.w32(c + 16, w.h); x.w32(c + 20, w.w); x.w32(c + 24, w.y); x.w32(c + 28, w.x); x.w32(c + 32, w.style); x.w32(c + 44, w.ex | 0);
      return c;
    };
    const sizeOf = (w) => ((w.h & 0xffff) << 16 | (w.w & 0xffff)) >>> 0;
    const { font } = units;
    const born = (h) => { const c = csFor(h), w = win(h); return [...cbt(x, h, c), [0x81, 0, c, h], [0x01, 0, c, h], [0x05, 0, sizeOf(w), h], [0x03, 0, 0, h]]; };
    // WM_INITDIALOG's wParam: the first control with WS_TABSTOP (10000h), which has the focus when the dialog
    // procedure returns TRUE -- an edit control's text then all selected, as typing replaces it.
    const first = kids.find((h) => win(h).style & 0x10000 && win(h).visible && win(h).enabled) || kids[0] || 0;
    const msgs = [...born(dlg), [0x30, font, 0, dlg], ...kids.flatMap((h) => [...born(h), [0x30, font, 0, h]]), [0x110, first, param, dlg]];
    return send(x, msgs, (init) => {
      // ...except a DS_CONTROL dialog made hidden (a page inside another dialog), as Windows: AVS's editor
      // made each effect's page so, and the focus left its tree for the page's first control.
      // The first tab stop as the controls stand now, in their order (WM_INITDIALOG may have moved them: the
      // samples' tab control sent to the bottom), as Windows' GetNextDlgTabItem picks it.
      const now = [...st.wins.values()].find((c) => c.parent === dlg && !c.dead && (c.style & 0x10000) && c.visible && c.enabled !== false);
      const to = now ? now.hwnd : first;
      if (init && to && win(to) && (!(style & 0x400) || (style & 0x10000000))) { st.focus = to; if (win(to).cls === 'edit') win(to).selAll = true; }
      const w = win(dlg); if (w && (style & 0x10000000)) { w.visible = true; if (w.main) { st.shown = true; wm.dirty = true; } invalidate(dlg, true, true); }
      if (w && st.dialogShown) st.dialogShown(dlg);
      return then(dlg);
    }, pop);
  };
  // Its end, and its children's: WM_DESTROY to it then to them, WM_NCDESTROY to them then to it.
  const destroyOther = (x, hwnd, result, pop) => {
    const w = win(hwnd); if (!w || w.dead || w.dying) return result(0) && 0;
    const all = (h) => [...st.wins.values()].filter((c) => c.parent === h && !c.dead).flatMap((c) => [c, ...all(c.hwnd)]);
    const kids = all(hwnd);
    // Dying, not dead, while WM_DESTROY goes round: the window and its children are still there to be asked,
    // as on Windows until WM_NCDESTROY -- Quake III's setup reads its destination folder from the dialog's
    // edit control in its WM_DESTROY, and installed everything at the disk's root.
    w.dying = true; for (const c of kids) c.dying = true;
    if (w.modal && w.modalOwner && win(w.modalOwner)) win(w.modalOwner).enabled = true;   // a modal dialog's owner again
    if (w.visible && !(w.style & 0x40000000)) uncoverRect(screenOrigin(hwnd), w.w, w.h, w);
    // The focus it held goes back to its owner, where the owner's had been (the dialog manager keeps it):
    // Diablo's class notice closed, and the keys went to the hidden main window, the class list deaf.
    if (st.focus === hwnd || kids.some((c) => c.hwnd === st.focus)) {
      const owner = !(w.style & 0x40000000) && topOf(w.parent), back = owner && !owner.main && win(owner.lastFocus) && !win(owner.lastFocus).dead && (owner.lastFocus === owner.hwnd || isAncestor(owner.hwnd, owner.lastFocus)) ? owner.lastFocus : 0;
      st.focus = back || (owner && !owner.main ? owner.hwnd : 0); if (owner && !owner.main) st.activeWin = owner.hwnd;
    }
    return send(x, [[0x02, 0, 0, hwnd], ...kids.map((c) => [0x02, 0, 0, c.hwnd]), ...kids.reverse().map((c) => [0x82, 0, 0, c.hwnd]), [0x82, 0, 0, hwnd]],
      (eax) => { w.dead = true; st.wins.delete(hwnd); for (const c of kids) { c.dead = true; st.wins.delete(c.hwnd); } return result(eax); }, pop);
  };
  // Showing and activating: WM_SHOWWINDOW, WM_ACTIVATEAPP, WM_NCACTIVATE, WM_ACTIVATE (WA_ACTIVE), WM_SETFOCUS.
  const ACTIVATE = [[0x18, 1, 0], [0x1c, 1, 0], [0x86, 1, 0], [0x06, 1, 0], [0x07, 0, 0]];
  const sizeLp = () => ((st.h & 0xffff) << 16 | (st.w & 0xffff)) >>> 0;
  // A WINDOWPOS for WM_WINDOWPOSCHANGED: the main window, its place and outer size, the SWP_ flags.
  const windowPos = (x, w, h, flags) => {
    const p = st.windowPos ||= x.win.heapAlloc(28);
    [st.hwnd, 0, st.x | 0, st.y | 0, w, h, flags].forEach((v, i) => x.w32(p + 4 * i, v >>> 0));
    return p;
  };
  /*
   * Messages Windows SENDS: the window procedure runs in the program before the API returns. The
   * procedure is entered with its four arguments and a return into user32's ordinal-only stub 2600
   * (mirageReturn), which enters it again for the next message, and after the last returns to the
   * API's caller with `result(eax)` in EAX and the API's own `pop` bytes of arguments taken, as its
   * stdcall return would. Sends nest (a procedure calling an API that sends): each its frame -- each
   * thread its own frames, as each its stack (a thread's frames taken for another's, the other's lost).
   */
  st.sendStacks = new Map();
  const sendsOf = (x) => { let s = st.sendStacks.get(x.lx.pid); if (!s) st.sendStacks.set(x.lx.pid, s = []); return s; };
  // A call into the program: a window message [msg, wp, lp] to the window's procedure, or { fn, args }
  // (a DLL's DllMain), stdcall, returning into the stub.
  const callProc = (x, m, ret) => {
    const h = Array.isArray(m) ? (m[3] ?? st.hwnd) : 0;
    // An lParam given as a function is read when the message goes (CreateWindow's WM_SIZE: the size
    // its WM_CREATE may have changed).
    const fn = Array.isArray(m) ? procOf(h) : m.fn, args = Array.isArray(m) ? [h, m[0], m[1], (typeof m[2] === 'function' ? m[2]() : m[2]) | 0] : m.args;   // LPARAM signed (x64's 8 bytes)
    if (Array.isArray(m) && m[0] === 0x0f) ncPaint(x, h);
    x.abi.enter(fn, args, ret);                                       // stdcall's frame, or x64's (src/win64)
  };
  const back = (x) => x.win.proc(x.win.load('user32.dll'), 2600);
  const send = (x, msgs, result, pop) => {
    msgs = msgs.filter((m) => !Array.isArray(m) || procOf(m[3] ?? st.hwnd));
    if (!msgs.length) return result(0);
    const esp0 = x.abi.sp();                                          // the caller's return address, its arguments above
    sendsOf(x).push({ msgs: msgs.slice(1), result, pop, esp0 });
    callProc(x, msgs[0], back(x));
    return 0;
  };
  // A Direct3D device that takes the screen shows its window and makes it active, WM_PAINT due: farbrausch's candytron,
  // which calls no ShowWindow and draws its frames on WM_PAINT, waited for one for ever. The window is then the mode's size
  // (fr-019 makes its own 0x0, taken until then for a dialog application's hidden owner).
  st.takeScreen = (x, hwnd, w, h, result, pop) => {
    if (hwnd !== st.hwnd || st.destroyed) return result();
    st.w = w; st.h = h; st.modeSet = true; wm.dirty = true;
    if (st.active) return result();
    st.shown = st.active = true; wm.dirty = true; st.invalid.add(hwnd);
    return send(x, ACTIVATE, result, pop);
  };
  const mirageReturn = (x) => {
    const abi = x.abi, eax = abi.rd(abi.sp()), sends = sendsOf(x);    // pushed by its stub
    // A call returns below the frame it was made from (its arguments, its return address, EAX pushed).
    // Calls whose frame is below this one were abandoned: an exception handler jumped out of them (seh).
    while (sends.length > 1 && sends[sends.length - 1].esp0 < abi.sp()) sends.pop();
    const f = sends[sends.length - 1];
    if (f.msgs.length) { abi.setSp(f.esp0); callProc(x, f.msgs.shift(), back(x)); return eax; }
    // `result` runs on the API's own frame (its return address and arguments still on the stack): one
    // that sends again (DefDlgProc's FALSE going on to DefWindowProc, which sends WM_ERASEBKGND) starts
    // its sequence from that frame, and it is that sequence's end that returns to the caller. Run after
    // the frame was taken off, a nested send found no return address there, and the stack drifted.
    sends.pop();
    const depth = sends.length;
    abi.setSp(f.esp0);
    const r = f.result(eax);
    if (st.resumed) { st.resumed = false; return r; }                // an exception's context resumed (seh)
    if (sends.length > depth) return r;                           // a new sequence: it returns, later
    abi.leave(f.esp0, f.pop);                                         // the API's own return: past its arguments (stdcall)
    return r;
  };
  /*
   * A message sent to another thread's window runs on that thread, as Windows runs it: the sender waits
   * (its call made again until the answer is there) and the window's thread takes it when it next looks
   * for messages -- GetMessage, PeekMessage, WaitMessage -- or while it waits on a send of its own. AWT's
   * toolkit thread owns every window of Java's, and the other threads send to it; run on the sender, a
   * procedure asking whose window it was (GetWindowThreadProcessId) found no component and AWT faulted.
   */
  st.sent = [];                                                      // { tid, hwnd, msg, wp, lp, done, result }
  st.sending = new Map();                                            // a waiting sender's thread -> its message
  const ownerOf = (h) => (win(h) && win(h).tid !== undefined ? win(h).tid : h === st.hwnd ? st.guiTid : undefined);
  const elsewhere = (x, h) => { const t = ownerOf(h); return t !== undefined && t !== x.lx.pid && x.lx.alive(t); };
  // A message sent to this thread: its procedure called, the answer left for the sender, and then the API
  // that looked (its INT 80h, EAX its number) made again from the start, as if nothing had come.
  const takeSent = (x) => {
    const me = x.lx.pid;
    for (let i; (i = st.sent.findIndex((r) => r.tid === me)) >= 0;) {
      const r = st.sent.splice(i, 1)[0];
      if (!procOf(r.hwnd)) { r.result = 0; r.done = true; continue; }
      const again = x.abi.again(), n = again.id;                     // the call made again, its arguments as they were
      // Answered, the sender runs next, as Windows wakes it: AWT's shutdown hook sent WM_AWT_QUIT and,
      // reading its answer only once the toolkit's thread had ended, found the toolkit gone and waited for ever.
      return send(x, [[r.msg, r.wp, r.lp, r.hwnd]], (eax) => { r.result = eax; r.done = true; x.lx.runNext(r.from); again(); st.resumed = true; return n; }, 0);
    }
    return null;
  };
  // The sender's side: `answer(result)` once the window's thread has run it.
  const sendAcross = (x, hwnd, msg, wp, lp, answer) => {
    const me = x.lx.pid;
    let r = st.sending.get(me);
    if (!r) { r = { tid: ownerOf(hwnd), from: me, hwnd, msg, wp, lp, done: false, result: 0 }; st.sending.set(me, r); st.sent.push(r); }
    if (r.done || !x.lx.alive(r.tid)) { st.sending.delete(me); const i = st.sent.indexOf(r); if (i >= 0) st.sent.splice(i, 1); return answer(r.result); }
    const s = takeSent(x); if (s !== null) return s;
    return x.waitUntil(x.lx.mono() + 0.001);
  };
  /*
   * Structured exception handling, as ntdll dispatches it on x86. RaiseException makes an EXCEPTION_RECORD
   * and a CONTEXT (the caller's registers, Eip its return address) and calls each handler on the thread's
   * list (fs:[0], the TEB's first field: { next, handler } records on the stack), innermost first, with
   * (record, its frame, context, 0): ExceptionContinueExecution (0) resumes at the context, perhaps
   * changed; ExceptionContinueSearch (1) goes on to the next. A handler that takes the exception -- Delphi's
   * and Visual C++'s do -- calls RtlUnwind, which calls the handlers between it and the target frame again
   * with EXCEPTION_UNWINDING (2), takes them off the list, and returns to it; the handler then jumps into
   * its except block and never returns to the dispatcher (mirageReturn forgets such abandoned calls) --
   * or, as Delphi's _RaiseAgain does, returns ExceptionContinueSearch to it after all, and the search goes
   * on outwards. With no handler left, the program's own filter (SetUnhandledExceptionFilter) is asked; then the
   * exception is unhandled and the program ends, as Windows ends it. The vectored handlers come before the list.
   * A fault of the CPU (a null pointer read, a division by zero) comes the same way: src/win32/index.js puts the record
   * and the context on the stack and enters mirageFault. Mono makes C#'s NullReferenceException of it.
   */
  const seh = {
    fs: (x) => x.cpu.base[4] >>> 0,
    context(x, ret, esp) {
      const c = x.cpu, ctx = x.win.heapAlloc(0x2cc); x.write(ctx, new Uint8Array(0x2cc));
      x.w32(ctx, 0x10007);                                                // CONTROL | INTEGER | SEGMENTS
      [[0x9c, 7], [0xa0, 6], [0xa4, 3], [0xa8, 2], [0xac, 1], [0xb0, 0], [0xb4, 5]].forEach(([o, r]) => x.w32(ctx + o, c.reg[r] >>> 0));
      x.w32(ctx + 0xb8, ret); x.w32(ctx + 0xc4, esp); x.w32(ctx + 0xc0, (c.flags | 2) >>> 0);
      x.w32(ctx + 0xbc, c.seg[1]); x.w32(ctx + 0xc8, c.seg[2]); x.w32(ctx + 0x98, c.seg[3]); x.w32(ctx + 0x94, c.seg[0]); x.w32(ctx + 0x90, c.seg[4]);
      return ctx;
    },
    record(x, code, flags, n, args, at) {
      const rec = x.win.heapAlloc(88); x.write(rec, new Uint8Array(88));
      x.w32(rec, code >>> 0); x.w32(rec + 4, flags >>> 0); x.w32(rec + 12, at >>> 0);
      n = Math.min(n >>> 0, 15); x.w32(rec + 16, n); for (let i = 0; i < n; i++) x.w32(rec + 20 + 4 * i, x.r32(args + 4 * i));
      return rec;
    },
    // Back at the context: its registers, its stack and its instruction.
    resume(x, ctx) {
      const c = x.cpu;
      [[0x9c, 7], [0xa0, 6], [0xa4, 3], [0xa8, 2], [0xac, 1], [0xb4, 5]].forEach(([o, r]) => { c.reg[r] = x.r32(ctx + o); });
      c.reg[4] = x.r32(ctx + 0xc4); c.eip = x.r32(ctx + 0xb8); st.resumed = true;
      c.flags = (c.flags & ~0xcd5) | (x.r32(ctx + 0xc0) & 0xcd5);         // the arithmetic flags and DF
      return x.r32(ctx + 0xb0);
    },
    raise(x, code, flags, n, args) {
      const esp = x.cpu.reg[4] >>> 0, ret = x.r32(esp);
      const rec = seh.record(x, code, flags, n, args, ret), ctx = seh.context(x, ret, esp + 4 + 16);
      return seh.dispatch(x, rec, ctx, 16, () => { throw new Error(`mirage-win32: unhandled exception ${(code >>> 0).toString(16)} at ${ret.toString(16)}`); });
    },
    /** The handlers in turn, for a record (88 bytes, its last 8 the EXCEPTION_POINTERS) and a context. */
    dispatch(x, rec, ctx, pop, unhandled) {
      const flags = x.r32(rec + 4), ep = rec + 80, veh = [...(st.vectored || [])]; x.w32(ep, rec); x.w32(ep + 4, ctx);
      const last = () => (st.topFilter ? send(x, [{ fn: st.topFilter, args: [ep] }], (r) => (r === 0xffffffff ? seh.resume(x, ctx) : unhandled()), pop) : unhandled());
      const next = (frame) => {
        if (frame === 0xffffffff || !frame) return last();
        return send(x, [{ fn: x.r32(frame + 4), args: [rec, frame, ctx, 0] }], (r) => {
          if (r === 0 && !(flags & 1)) return seh.resume(x, ctx);       // ExceptionContinueExecution
          return next(x.r32(frame));                                    // ExceptionContinueSearch
        }, pop);
      };
      const first = (i) => (i >= veh.length ? next(x.r32(seh.fs(x)))
        : send(x, [{ fn: veh[i].fn, args: [ep] }], (r) => (r >>> 0 === 0xffffffff ? seh.resume(x, ctx) : first(i + 1)), pop));   // EXCEPTION_CONTINUE_EXECUTION
      return first(0);
    },
    unwind(x, target, rec, value) {
      const teb = seh.fs(x), esp = x.cpu.reg[4] >>> 0;
      if (!rec) rec = seh.record(x, 0xc0000027, 0, 0, 0, x.r32(esp));   // STATUS_UNWIND
      x.w32(rec + 4, x.r32(rec + 4) | (target ? 2 : 6));                // EXCEPTION_UNWINDING (| EXIT_UNWIND)
      const ctx = seh.context(x, x.r32(esp), esp + 4 + 16);
      const done = () => {
        x.w32(teb, target || 0xffffffff);
        return value;
      };
      const next = () => {
        const frame = x.r32(teb);
        if (frame === 0xffffffff || !frame || frame === target) return done();
        x.w32(teb, x.r32(frame));
        return send(x, [{ fn: x.r32(frame + 4), args: [rec, frame, ctx, 0] }], next, 16);
      };
      return next();
    },
  };
  st.seh = seh;                                                       // for Visual C++'s exceptions (src/win32/ucrt.js)
  // x64's (src/win64/seh.js): no list on the stack, the images' unwind tables; the handlers called through `send`.
  const seh64 = seh64Apis({ st, send, sendsOf, back });
  // The window made w x h (its frame included): the client area inside the frame its style has, as
  // AdjustWindowRectEx adds it -- what the screen shows.
  const resize = (w, h) => {
    const { b, cap } = wm.frame();
    if (w > 0 && h > 0 && w < 8192 && h < 8192) { st.w = Math.max(1, w - 2 * b); st.h = Math.max(1, h - 2 * b - cap); }
    wm.dirty = true;
  };
  /*
   * Each thread its queue. A message posted to a thread (PostThreadMessage: OpenAL's mixer, told so a
   * buffer of waveOut's is done) is that thread's alone; the windows' messages, their paints and timers are
   * the thread's that made them (st.guiTid) -- another thread's GetMessage took the GUI's WM_TIMER.
   */
  const guiThread = (x) => st.guiTid === undefined || x.lx.pid === st.guiTid;
  const firstMsg = (hwnd, min, max, x) => st.msgs.findIndex((e) => {
    if (e.tid !== undefined ? e.tid !== x.lx.pid : !guiThread(x)) return false;
    if ((min || max) && (e.msg < min || e.msg > max)) return false;
    if (!hwnd || hwnd === 0xffffffff) return true;
    let h = e.hwnd ?? st.hwnd; for (let n = 0; h && n < 64; n++) { if (h === hwnd) return true; h = win(h) && !win(h).main ? win(h).parent : 0; }
    return false;
  });
  // WM_PAINT, which Windows makes when nothing is queued: for a window due one, within the filters.
  const paintFor = (hwnd, min, max) => {
    if ((min || max) && (0x0f < min || 0x0f > max)) return 0;
    const h = st.paintDue && st.paintDue(); if (!h) return 0;
    return !hwnd || hwnd === h || isAncestor(hwnd, h) ? h : 0;
  };
  /*
   * WH_KEYBOARD (2): a key message the program takes from its queue goes to its hook first, as Windows
   * calls it from GetMessage and PeekMessage -- HC_ACTION (0) when the message is removed, HC_NOREMOVE (3)
   * when only looked at -- with the key and the message's keystroke flags; a hook that returns non-zero
   * has eaten it. Jazz Jackrabbit 2 reads its keyboard so. `then(eaten)` gives the call's result.
   */
  const keyHook = (x, e, code, then, pop) => {
    const hook = st.hooks.get(2);
    if (!hook || e.msg < 0x100 || e.msg > 0x105 || e.msg === 0x102 || e.msg === 0x103) return then(false);
    return send(x, [{ fn: hook, args: [code, e.wp, e.lp] }], (eax) => then(eax !== 0), pop);
  };
  // The timers (SetTimer): one due, within a GetMessage's or PeekMessage's filters, as a WM_TIMER (113h)
  // with its procedure, if any, in lParam; the next due again one interval later, as Windows does not
  // queue them up. `timerNext()`: when the first is due.
  st.timers = new Map();
  // `remove`: the timer is set again only when its WM_TIMER is taken -- PeekMessage(PM_NOREMOVE) looks
  // and leaves it due (Delphi looks, then takes: the taking found nothing, and no TTimer ever fired).
  const timerFor = (x, hwnd, min, max, remove = true) => {
    if ((min || max) && (0x113 < min || 0x113 > max)) return null;
    const now = x.lx.mono();
    for (const t of st.timers.values()) {
      if (t.next > now || (hwnd && hwnd !== 0xffffffff && t.hwnd !== hwnd && !isAncestor(hwnd, t.hwnd))) continue;
      if (remove) t.next = now + t.every;
      return { msg: 0x113, wp: t.id, lp: t.fn || 0, hwnd: t.hwnd || 0, time: ms(x) };
    }
    return null;
  };
  const timerNext = () => { let n = Infinity; for (const t of st.timers.values()) n = Math.min(n, t.next); return n; };
  // MSG: hwnd, message, wParam, lParam, time, pt -- on x64 the handle and the two parameters 8 bytes each.
  const MSG32 = { hwnd: 0, msg: 4, wp: 8, lp: 12, time: 16, pt: 20, size: 28 }, MSG64 = { hwnd: 0, msg: 8, wp: 16, lp: 24, time: 32, pt: 36, size: 48 };
  const msgAt = (x) => (x.abi.slot === 8 ? MSG64 : MSG32);
  const putMsg = (x, m, e) => {
    const o = msgAt(x);
    if (o === MSG64) x.write(m, new Uint8Array(48));
    x.abi.wr(m, e.hwnd ?? st.hwnd); x.w32(m + o.msg, e.msg); x.abi.wr(m + o.wp, e.wp); x.abi.wr(m + o.lp, e.lp | 0);   // LPARAM signed: -1 is all ones on x64
    x.w32(m + o.time, e.time || 0); x.w32(m + o.pt, st.mouseX ?? 0); x.w32(m + o.pt + 4, st.mouseY ?? 0);
  };
  Object.assign(shared, { win, eraseWith, ctlBrush, TASKBAR, procOf, createWindow, messageBox, modal, promote, activateOther, isAncestor, dlgFocus, deskMode, endDesk,
    mainOrigin, screenOrigin, popFrame, topOf, zKey, raise, shownTop, topRect, topmost, coversOf, layerOf, originOf, deskScreen,
    uncoverRect, dcFor, hwndOfDC, shown, ncPaint, activeFrames, invalidate, paintOrder, placeOther, defWindow, isDrop, loadIcon,
    createDialog, destroyOther, ACTIVATE, sizeLp, windowPos, send, mirageReturn, elsewhere, takeSent, sendAcross, seh, seh64, resize,
    guiThread, firstMsg, paintFor, keyHook, timerFor, timerNext, MSG64, msgAt, putMsg });
}
