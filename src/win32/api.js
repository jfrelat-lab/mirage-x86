// api.js — the Win32 API of MIRAGE-WIN32, in JavaScript: what the scene's OpenGL intros of 2007-2010
// call, by DLL. A function is [signature, fn(x, ...args), options] (signatures as src/hle: i int,
// u unsigned, p pointer, f float, d double); stdcall unless { cdecl: true }; `x.win` is the process
// (src/win32/index.js), `x.backend` the window and the GL (src/hle/prism-gl.js in a page, the tracer
// headless). The GL itself is src/hle/gl.js's table, stdcall here as opengl32.dll's entry points are.
//
// A name exported but not answered says so when called (NOT): the packers resolve every name by hash
// before running, so a missing name is a crash with no name, a present one a message that names it.
//
// The DLLs are made in src/win32/: common.js (the state they share), kernel32.js, windows.js and user32.js,
// gdi32.js, opengl32.js, winmm.js, msvcrt.js, input.js, wsock32.js; win32Apis runs their parts in order, as one
// function once did, over one object (`shared`) that hands each part the names the parts before it made.
import { classicApis } from './classic.js';
import { combine, regionApis } from './region.js';
import { d3d11Apis } from './d3d11.js';
import { d3d9Apis } from './d3d9.js';
import { ddrawApis } from './ddraw.js';
import { dinputApis } from './dinput.js';
import { streamApis } from './stream.js';
import { pictureApis } from './picture.js';
import { dmusicApis } from './dmusic.js';
import { wicApis } from './wic.js';
import { dsoundApis } from './dsound.js';
import { glideApis } from './glide.js';
import { iopermApis } from './ioperm.js';
import { mingwApis } from './mingw.js';
import { modernApis } from './modern.js';
import { monoApis } from './mono.js';
import { unityPlayerApis } from './unityplayer.js';
import { fontMemApis } from './fontmem.js';
import { gluTessApis } from './glutess.js';
import { numbered, opengl32Part } from './opengl32.js';
import { wsock32 } from './wsock32.js';
import { windowStatePart, langIdOf, FONT_SUBSTITUTES, WIN32_GL_EXTENSIONS } from './common.js';
import { kernel32Part } from './kernel32.js';
import { windowsPart } from './windows.js';
import { user32Part, user32MorePart } from './user32.js';
import { gdi32Part, gdi32MorePart } from './gdi32.js';
import { winmmPart } from './winmm.js';
import { msvcrtPart } from './msvcrt.js';
import { vfwApis } from './vfw.js';
import { inputPart } from './input.js';

export { FONT_SUBSTITUTES, langIdOf, WIN32_GL_EXTENSIONS };

/** The DLLs' tables. `gl`, `glu`: the GL and GLU entry points to use instead of the tracer's (in a page,
 *  src/hle/prism-gl.js's, on PRISM's gl.js) — the same signatures. `fonts`: the TrueType fonts a program
 *  may select, { "tahoma": bytes, "tahoma:bold": bytes } (src/win32/fonts.js finds them in a page).
 *  `files`: files a program may open (OpenFile), by lower-case base name, { "gm.dls": bytes }. */
export function win32Apis({ gl, glu, fonts, files = {}, env = {}, codepage = 1252, desk = null, lang = 0x409, disk = null, stdin = null, hle = [] } = {}) {
  const shared = { gl, glu, fonts, files, env, codepage, desk, lang, disk, stdin, hle, win32Apis, late: [] };
  for (const part of [windowStatePart, kernel32Part, windowsPart, user32Part, gdi32Part, opengl32Part, winmmPart, msvcrtPart, gdi32MorePart, user32MorePart, assemblePart, inputPart, diagnosticsPart]) {
    part(shared);
    for (const bind of shared.late) bind();
  }
  return shared.tables;
}

// A part of win32Apis (src/win32/api.js): its code as it was there, the names it reads from the parts before it
// (and after it, bound once they exist) taken from `shared`, the ones others read put back in it.
export function assemblePart(shared) {
  const { st, win, screenOrigin, topOf, popFrame, gdi32, user32, wm, send, kernel32, winmm, msvcrt, seh64, ucrt, setError, opengl32, glu32,
    hle, target, formatC } = shared;
  // Regions (src/win32/region.js): a window waits to be painted whole, or not at all -- as much of it as
  // is on the screen, as Windows clips an update region: Diablo's 640x482 menus blit through theirs into
  // the 640x480 DirectDraw surface, and two rows more overwrote what lay after it.
  // Nor what the top-level windows above it cover (made after its own, shown): Diablo's class notice
  // over the hero screen, whose list Storm painted over the notice through a region that had it all.
  const updateRects = (h) => {
    if (!st.invalid.has(h)) return [];
    const w = h === st.hwnd ? { w: st.w, h: st.h } : win(h); if (!w) return [];
    const o = screenOrigin(h), S = st.modeSet ? { w: st.w, h: st.h } : st.desk;
    const r = [Math.max(0, -o.x), Math.max(0, -o.y), Math.min(w.w | 0, S.w - o.x), Math.min(w.h | 0, S.h - o.y)];
    if (r[2] <= r[0] || r[3] <= r[1]) return [];
    let rs = [r], above = false;
    const top = topOf(h), topH = top ? (top.main ? st.hwnd : top.hwnd) : st.hwnd;
    for (const v of st.wins.values()) {
      if (v.hwnd === topH) { above = true; continue; }
      if (!above || v.main || v.dead || !v.visible || (v.style & 0x40000000) || (((v.long && v.long.get(-20)) ?? v.ex) & 0x20)) continue;   // WS_EX_TRANSPARENT hides nothing
      const c = screenOrigin(v.hwnd), f = popFrame(v);
      rs = combine(rs, [[c.x - f.b - o.x, c.y - f.b - f.cap - o.y, c.x + (v.w | 0) + f.b - o.x, c.y + (v.h | 0) + f.b - o.y]], 4);
    }
    return rs;
  };
  const regions = regionApis(st, updateRects);
  Object.assign(gdi32, regions.gdi32); Object.assign(user32, regions.user32);
  // The classic Windows 95 calls (src/win32/classic.js), under the names not answered above.
  const classic = classicApis({ st, wm, send });
  for (const [dll, t] of [[kernel32, classic.kernel32], [user32, classic.user32], [gdi32, classic.gdi32], [winmm, classic.winmm]]) for (const [k, v] of Object.entries(t || {})) if (!(k in dll)) dll[k] = v;
  // The Unicode and post-XP calls (src/win32/modern.js), under the names still not answered.
  const modern = modernApis({ st, kernel32, user32, gdi32, send, advapi32: classic.advapi32, winmm });
  for (const [dll, t] of [[kernel32, modern.kernel32], [user32, modern.user32], [gdi32, modern.gdi32], [winmm, modern.winmm]]) for (const [k, v] of Object.entries(t || {})) if (!(k in dll)) dll[k] = v;
  // A MinGW-w64 program's runtime (src/win32/mingw.js), under the names still not answered.
  const mingw = mingwApis({ st, kernel32, msvcrt, send });
  for (const [dll, t] of [[kernel32, mingw.kernel32], [msvcrt, mingw.msvcrt]]) for (const [k, v] of Object.entries(t || {})) if (!(k in dll)) dll[k] = v;
  // x64's exceptions (src/win64/seh.js): a function both widths have goes one way or the other by the caller's
  // width (RaiseException, RtlUnwind, the vectored and unhandled-exception handlers); one only x64 has is marked
  // so, and i386's DLLs leave it out (src/win32/index.js).
  const only64 = (t) => Object.fromEntries(Object.entries(t).map(([k, [sig, fn, opt]]) => [k, [sig, fn, { ...(opt || {}), x64: true }]]));
  for (const [dll, t] of [[kernel32, seh64.kernel32], [msvcrt, seh64.msvcrt]]) for (const [k, v] of Object.entries(t)) {
    const old = dll[k];
    dll[k] = old ? [old[0], (x, ...a) => (x.abi.slot === 8 ? v[1](x, ...a) : old[1](x, ...a)), old[2]] : only64({ [k]: v })[k];
  }
  Object.assign(ucrt.find((t) => t.dll === 'vcruntime140.dll').fns, only64(seh64.msvcrt));   // MSVC's programs import them from there
  // The ioperm driver (src/win32/ioperm.js): its service, and its device before any file or other device.
  const ioperm = iopermApis({ setError: (x, e) => kernel32.SetLastError[1](x, e) });
  for (const [k, v] of Object.entries(ioperm.advapi32)) if (!(k in classic.advapi32)) classic.advapi32[k] = v;
  { const open = kernel32.CreateFileA[1], ioctl = kernel32.DeviceIoControl[1];
    kernel32.CreateFileA[1] = (x, p, ...a) => ioperm.open(x.str(p)) ?? open(x, p, ...a);
    kernel32.DeviceIoControl[1] = (x, ...a) => ioperm.ioctl(x, ...a) ?? ioctl(x, ...a); }
  /*
   * StarCraft's calls (1998): the date and time as an English Windows writes them (the clock's, or the
   * SYSTEMTIME given), one drive with room on it, no other process to start (CreateProcess and LoadModule
   * fail), text measured a character at a time, regions that are never kept (src/win32/classic.js).
   */
  const nowParts = (x, p) => {
    if (p) return { y: x.r16(p), mo: x.r16(p + 2), d: x.r16(p + 6), h: x.r16(p + 8), mi: x.r16(p + 10), s: x.r16(p + 12) };
    const t = new Date((x.lx.now ? x.lx.now() : Math.floor(Date.now() / 1000)) * 1000);
    return { y: t.getFullYear(), mo: t.getMonth() + 1, d: t.getDate(), h: t.getHours(), mi: t.getMinutes(), s: t.getSeconds() };
  };
  const putOut = (x, buf, n, str) => { if (!n) return str.length + 1; if (n <= str.length) return 0; x.write(buf, new TextEncoder().encode(str + '\0')); return str.length + 1; };
  const two = (v) => String(v).padStart(2, '0');
  Object.assign(kernel32, {
    GetDateFormatA: ['uupppi', (x, lcid, flags, date, fmt, buf, n) => { const t = nowParts(x, date); return putOut(x, buf, n, `${t.mo}/${t.d}/${String(t.y).slice(-2)}`); }],
    GetTimeFormatA: ['uupppi', (x, lcid, flags, time, fmt, buf, n) => { const t = nowParts(x, time); return putOut(x, buf, n, `${t.h % 12 || 12}:${two(t.mi)}:${two(t.s)} ${t.h < 12 ? 'AM' : 'PM'}`); }],
    GetLogicalDriveStringsA: ['up', (x, n, buf) => { if (n >= 5) x.write(buf, new TextEncoder().encode('C:\\\0\0')); return 4; }],
    // 512-byte sectors, 8 to a cluster: 256 MiB free of 512.
    GetDiskFreeSpaceA: ['ppppp', (x, root, spc, bps, free, total) => { if (spc) x.w32(spc, 8); if (bps) x.w32(bps, 512); if (free) x.w32(free, 0x10000); if (total) x.w32(total, 0x20000); return 1; }],
    VirtualLock: ['pu', () => 1], VirtualUnlock: ['pu', () => 1],
    // CreateProcessA: the program (lpApplicationName, else the command line's first word) as a process of its own
    // (src/win32/index.js spawn), PROCESS_INFORMATION its handles and ids -- a process's handle its first thread's.
    CreateProcessA: ['pppppiuppp', (x, app, cmd, psa, tsa, inherit, flags, envp, cwd, si, pi) => st.spawnExe(x, app ? x.str(app, 260) : null, cmd ? x.str(cmd, 32768) : '', pi, 1)],
    GetExitCodeProcess: ['pp', (x, h, p) => { const c = x.lx.threadExits.get(h - 0x2000); x.w32(p, c === undefined ? 259 : c); return 1; }],   // STILL_ACTIVE LoadModule: ['pp', () => 2],
    GetTempPathA: ['up', (x, n, buf) => putOut(x, buf, n, 'C:\\') - 1],
    // Blizzard's network providers (standard.snp, battle.snp): no serial port to set (the modem and
    // direct-cable games fail, as with none), the machine's name, the system's locale (US English).
    SetCommState: ['pp', () => 0], GetCommState: ['pp', () => 0], SetCommTimeouts: ['pp', () => 0],
    GetComputerNameA: ['pp', (x, buf, pn) => { const n = 'MIRAGE'; if (x.r32(pn) <= n.length) { x.w32(pn, n.length + 1); return 0; } x.write(buf, new TextEncoder().encode(n + '\0')); x.w32(pn, n.length); return 1; }],
    GetSystemDefaultLCID: ['', () => st.lang || 0x409], SetFileTime: ['pppp', () => 1],
    // Its installer's: no named event exists to open; files moved (MoveFileEx: MoveFile's, a delayed move
    // done at once); Windows' directory; a short name the long one (8.3 names are not kept here).
    MoveFileExA: ['ppu', (x, a, b) => (b ? kernel32.MoveFileA[1](x, a, b) : kernel32.DeleteFileA[1](x, a))],
    GetWindowsDirectoryA: ['pu', (x, buf, n) => { const w = 'C:\\WINDOWS'; if (n > w.length) x.write(buf, new TextEncoder().encode(w + '\0')); return w.length; }],
    SetVolumeLabelA: ['pp', () => 1], RemoveDirectoryA: ['p', (x, p) => { st.disk.dirs.delete(st.relPath(x.str(p))); return 1; }],
    GetShortPathNameA: ['ppu', (x, a, b, n) => { const t = x.str(a); if (n > t.length) x.write(b, new TextEncoder().encode(t + '\0')); return t.length; }],
    GetTempFileNameA: ['ppup', (x, path, pre, u, buf) => { const k = u || 1; x.write(buf, new TextEncoder().encode(`${x.str(path).replace(/\\?$/, '\\')}${x.str(pre, 3)}${k.toString(16).toUpperCase()}.TMP\0`)); return k; }],
  });
  for (const [k, v] of Object.entries({
    GetDCEx: ['ppu', (x, hwnd) => user32.GetDC[1](x, hwnd)],
    CharLowerBuffA: ['pu', (x, p, n) => { const b = x.bytes(p, n); for (let i = 0; i < n; i++) if (b[i] >= 65 && b[i] <= 90) b[i] += 32; x.write(p, b); return n; }],
    DestroyAcceleratorTable: ['p', () => 1], ExitWindowsEx: ['uu', () => 0], WaitForInputIdle: ['pu', () => 0], EnumWindows: ['pp', () => 1],
    // FindWindowExA(parent, after, class, title): a child of `parent` after `after`, of that class (a name
    // or an atom) and title when given -- Winamp's frame windows find the plug-in window they hold so.
    // Top-level windows (no parent) are not looked for: none is found, as FindWindowA's.
    FindWindowExA: ['pppp', (x, parent, after, cls, title) => {
      if (!parent) return 0;
      const k = !cls ? null : cls < 0x10000 ? cls : x.str(cls, 256).toLowerCase(), t = title ? x.str(title, 256) : null;
      let past = !after;
      for (const w of st.wins.values()) {
        if (w.parent !== parent || w.dead || !(w.style & 0x40000000)) continue;
        if (!past) { past = w.hwnd === after; continue; }
        if ((k === null || (w.clsName || w.cls) === k) && (t === null || w.title === t)) return w.hwnd;
      }
      return 0;
    }],
    DrawEdge: ['ppuu', () => 1], CreateCursor: ['piiiipp', () => st.newHandle('cursor', {})], DestroyCursor: ['p', () => 1],
    GetClassLongA: ['pi', () => 0], SetClassLongA: ['pii', () => 0],
  })) if (!(k in user32)) user32[k] = v;
  // The callback (stdcall: LOGFONT, NEWTEXTMETRIC, font type, lParam) for each face, or for the one named.
  const enumFonts = (x, face, fn, lp) => {
    const only = face ? x.str(face, 32).toLowerCase() : '';
    const faces = st.fontFaces().filter((f) => !only || f.family.toLowerCase() === only || f.key === only);
    const lf = x.win.heapAlloc(156), tm = x.win.heapAlloc(72);
    const next = (i, last) => {
      if (i >= faces.length) { x.win.heapFree(lf); x.win.heapFree(tm); return last; }
      const { family, font } = faces[i], em = font.em, h = 16, ppem = Math.max(1, Math.round(h * em / (font.winAscent + font.winDescent)));
      const asc = Math.round(font.winAscent * ppem / em), desc = h - asc, adv = (c) => font.glyph(c, ppem).cellIncX;
      const fixed = adv(0x69) === adv(0x57), pf = fixed ? 0x30 : 0x20;     // FF_MODERN, FF_SWISS; LOGFONT's FIXED_PITCH 1, VARIABLE_PITCH 2
      const avg = adv(0x78), name = (p, s, n) => { const b = new Uint8Array(n); for (let k = 0; k < Math.min(s.length, n - 1); k++) b[k] = s.charCodeAt(k) & 255; x.write(p, b); };
      x.write(lf, new Uint8Array(156)); x.write(tm, new Uint8Array(72));
      [h, avg, 0, 0, 400].forEach((v, k) => x.w32(lf + 4 * k, v));
      x.w8(lf + 23, 0); x.w8(lf + 24, 3); x.w8(lf + 25, 2); x.w8(lf + 26, 1); x.w8(lf + 27, pf | (fixed ? 1 : 2));   // ANSI_CHARSET, OUT_STROKE, CLIP_STROKE, DRAFT
      name(lf + 28, family, 32); name(lf + 60, family, 64); name(lf + 124, 'Regular', 32);   // ENUMLOGFONT's full name and style
      [h, asc, desc, h - ppem, 0, avg, Math.max(avg, adv(0x57)), 400, 0, 96, 96].forEach((v, k) => x.w32(tm + 4 * k, v));
      x.w8(tm + 44, 0x20); x.w8(tm + 45, 0xff); x.w8(tm + 46, 0x1f); x.w8(tm + 47, 0x20);
      x.w8(tm + 51, pf | (fixed ? 0 : 1) | 2 | 4);                       // TMPF_FIXED_PITCH (set: variable), TMPF_VECTOR, TMPF_TRUETYPE
      x.w32(tm + 56, 0x40); x.w32(tm + 60, em); x.w32(tm + 64, font.winAscent + font.winDescent); x.w32(tm + 68, Math.round(avg * em / ppem));   // NTM_REGULAR
      return send(x, [{ fn, args: [lf, tm, 4, lp] }], (r) => (r ? next(i + 1, r) : (x.win.heapFree(lf), x.win.heapFree(tm), r)), 16);
    };
    return next(0, 1);
  };
  const extent = (x, hdc, str, n) => { const sz = x.win.heapAlloc(8); gdi32.GetTextExtentPoint32A[1](x, hdc, str, n, sz); const w = x.r32(sz), h = x.r32(sz + 4); x.win.heapFree(sz); return { w, h }; };
  for (const [k, v] of Object.entries({
    // How many characters fit in `max` pixels, and each one's right edge.
    GetTextExtentExPointA: ['ppiippp', (x, hdc, str, n, max, fit, dx, size) => {
      let k = 0;
      for (let i = 1; i <= n; i++) { const w = extent(x, hdc, str, i).w; if (dx) x.w32(dx + 4 * (i - 1), w); if (w <= max) k = i; }
      if (fit) x.w32(fit, k);
      const all = extent(x, hdc, str, n); x.w32(size, all.w); x.w32(size + 4, all.h); return 1;
    }],
    // ABC: no overhang -- each character's advance is its B.
    GetCharABCWidthsA: ['puup', (x, hdc, first, last, abc) => {
      const c = x.win.heapAlloc(2);
      for (let ch = first; ch <= last; ch++) { x.w8(c, ch); x.w32(abc + 12 * (ch - first), 0); x.w32(abc + 12 * (ch - first) + 4, extent(x, hdc, c, 1).w); x.w32(abc + 12 * (ch - first) + 8, 0); }
      x.win.heapFree(c); return 1;
    }],
    // A pattern brush: its bitmap's first pixel, as a solid one.
    CreatePatternBrush: ['p', (x, hbm) => { const bm = st.gdi.get(hbm), c = bm && bm.px ? bm.px[0] : 0x808080; return gdi32.CreateSolidBrush[1](x, ((c & 255) << 16) | (c & 0xff00) | ((c >>> 16) & 255)); }],
    SetTextAlign: ['pu', () => 0], GetTextAlign: ['p', () => 0], SetTextCharacterExtra: ['pi', () => 0],
    // GDI paths: accepted, nothing filled or stroked (Flash Player prints with them); a fill mode kept.
    BeginPath: ['p', () => 1], EndPath: ['p', () => 1], FillPath: ['p', () => 1], StrokePath: ['p', () => 1], SelectClipPath: ['pi', () => 1],
    PolyBezierTo: ['ppu', () => 1],
    // ExtCreatePen(style, width, LOGBRUSH, ...): a pen of the brush's colour, as CreatePen.
    ExtCreatePen: ['uupup', (x, style, width, lb) => gdi32.CreatePen[1](x, style & 0xf, width, lb ? x.r32(lb + 4) : 0)],
    // EnumFontsA, EnumFontFamiliesA(hdc, face, callback, lParam): the faces this machine has (or the one named),
    // each a TrueType font -- its LOGFONT, its NEWTEXTMETRIC at 16 pixels, TRUETYPE_FONTTYPE -- until the
    // callback answers 0. Irrlicht's IrrFontTool lists them to choose from; it showed none.
    EnumFontFamiliesA: ['pppp', (x, hdc, face, fn, lp) => enumFonts(x, face, fn, lp)], EnumFontsA: ['pppp', (x, hdc, face, fn, lp) => enumFonts(x, face, fn, lp)],
    // ExtTextOutW: its characters in the A one's (Latin-1; others '?').
    ExtTextOutW: ['piiuppip', (x, hdc, X, Y, opts, rect, str, n, dx) => {
      const p = x.win.heapAlloc(Math.max(1, n) + 1); for (let i = 0; i < n; i++) { const c = x.r16(str + 2 * i); x.w8(p + i, c < 256 ? c : 0x3f); }
      try { return gdi32.ExtTextOutA[1](x, hdc, X, Y, opts, rect, p, n, dx); } finally { x.win.heapFree(p); }
    }],
  })) if (!(k in gdi32)) gdi32[k] = v;
  /*
   * GameMaker 8's runner (Delphi, 2009; the Undertale demo, 2013): the VCL's start-up asks the keyboard's
   * type (an enhanced 101/102-key one), the cursor, the system menu and the keyboard layouts.
   */
  const copyStr = (x, a, b, n) => { if (a !== b) x.write(b, x.bytes(a, n ?? x.str(a).length + 1)); return 1; };   // one code page here
  for (const [k, v] of Object.entries({
    PostThreadMessageA: ['uuuu', (x, t, m, wp, lp) => { st.msgs.push({ msg: m, wp, lp, hwnd: 0, tid: t }); return 1; }],
    GetKeyboardType: ['i', (x, n) => [4, 0, 12][n] ?? 0],
    OemToCharA: ['pp', (x, a, b) => copyStr(x, a, b)], CharToOemA: ['pp', (x, a, b) => copyStr(x, a, b)],
    OemToCharBuffA: ['ppu', (x, a, b, n) => copyStr(x, a, b, n)], CharToOemBuffA: ['ppu', (x, a, b, n) => copyStr(x, a, b, n)],
    CharUpperBuffA: ['pu', (x, p, n) => { const b = x.bytes(p, n); for (let i = 0; i < n; i++) if (b[i] >= 97 && b[i] <= 122) b[i] -= 32; x.write(p, b); return n; }],
    IsCharAlphaA: ['i', (x, c) => +/[A-Za-z]/.test(String.fromCharCode(c & 255))],
    IsCharAlphaNumericA: ['i', (x, c) => +/[A-Za-z0-9]/.test(String.fromCharCode(c & 255))],
    // One keyboard layout: US English.
    GetKeyboardLayoutList: ['ip', (x, n, p) => { if (n && p) x.w32(p, 0x04090409); return 1; }],
    GetKeyboardLayoutNameA: ['p', (x, p) => { x.write(p, new TextEncoder().encode('00000409\0')); return 1; }],
    LoadKeyboardLayoutA: ['pu', () => 0x04090409], ActivateKeyboardLayout: ['pu', () => 0x04090409],
    GetCursor: ['', () => st.cursor || 0], GetSystemMenu: ['pi', () => 0], EnumThreadWindows: ['upp', () => 1],
    // EnumChildWindows: the callback (stdcall: the window, lParam) for each descendant, children before their own,
    // until it answers FALSE. Unreal Tournament localizes its dialogs' controls so; nothing was ever called.
    EnumChildWindows: ['ppp', (x, parent, fn, lp) => {
      const kids = [], walk = (h) => { for (const w of st.wins.values()) if (w.parent === h && !w.dead && (w.style & 0x40000000)) { kids.push(w.hwnd); walk(w.hwnd); } };
      walk(parent);
      const next = (i) => (i >= kids.length ? 1 : send(x, [{ fn, args: [kids[i], lp] }], (r) => (r ? next(i + 1) : 1), 12));
      return next(0);
    }],
    // An icon made from masks (Delphi's TIcon): its size kept, drawn as nothing.
    CreateIcon: ['piiuupp', (x, inst, w, h) => st.newHandle('icon', { w, h, px: new Uint32Array(Math.max(0, w * h)), mask: new Uint8Array(Math.max(0, w * h)).fill(1) })],
    RegisterClipboardFormatA: ['p', () => (st.clipFormats = (st.clipFormats || 0xc000) + 1)],
    // Scroll bars a window never shows here.
    ShowScrollBar: ['pii', () => 1], EnableScrollBar: ['puu', () => 1], SetScrollRange: ['piiii', () => 1], SetScrollInfo: ['pipi', () => 0],
    GetScrollInfo: ['pip', () => 0], GetScrollPos: ['pi', () => 0], GetScrollRange: ['pipp', (x, h, b, a, c) => { x.w32(a, 0); x.w32(c, 0); return 1; }],
  })) if (!(k in user32)) user32[k] = v;
  if (!kernel32.InterlockedCompareExchange) kernel32.InterlockedCompareExchange = ['pii', (x, p, v, cmp) => { const old = x.r32(p) | 0; if (old === (cmp | 0)) x.w32(p, v); return old; }];
  // Visual C++ 2010's runtime (msvcr100.dll, which a program brings): pointers "encoded" as themselves,
  // fiber-local storage as thread-local (one fiber a thread), a heap's options taken.
  for (const [k, v] of Object.entries({
    // A thread's or the process's times: all of it user time, since the start (FILETIMEs, 100 ns).
    GetThreadTimes: ['ppppp', (x, h, c, e, k, u) => { const t = Math.floor(x.lx.mono() * 1e7); for (const p of [c, e, k]) { x.w32(p, 0); x.w32(p + 4, 0); } x.w32(u, t >>> 0); x.w32(u + 4, Math.floor(t / 4294967296)); return 1; }],
    GetProcessTimes: ['ppppp', (x, h, c, e, k, u) => kernel32.GetThreadTimes[1](x, h, c, e, k, u)],
    EncodePointer: ['p', (x, p) => p], DecodePointer: ['p', (x, p) => p], HeapSetInformation: ['pupu', () => 1],
    FlsAlloc: ['p', (x) => kernel32.TlsAlloc[1](x)], FlsGetValue: ['u', (x, i) => kernel32.TlsGetValue[1](x, i)],
    FlsSetValue: ['up', (x, i, v) => kernel32.TlsSetValue[1](x, i, v)], FlsFree: ['u', () => 1],
  })) if (!(k in kernel32)) kernel32[k] = v;
  if (!kernel32.LoadLibraryExA) kernel32.LoadLibraryExA = ['ppu', (x, name) => kernel32.LoadLibraryA[1](x, name)];
  // BSTRs: a length in bytes before the UTF-16 text, the pointer past it, a 0 after it.
  const bstr = (x, src, n) => { const p = x.win.heapAlloc(n * 2 + 6) + 4; x.w32(p - 4, n * 2); if (src) x.write(p, x.bytes(src, n * 2)); else x.write(p, new Uint8Array(n * 2)); x.w16(p + n * 2, 0); return p; };
  Object.assign(modern.oleaut32, {
    SysAllocStringLen: ['pu', (x, s, n) => bstr(x, s, n), { ordinal: 4 }],
    SysReAllocStringLen: ['ppu', (x, pp, s, n) => { x.w32(pp, bstr(x, s, n)); return 1; }, { ordinal: 5 }],
    SysStringLen: ['p', (x, p) => (p ? x.r32(p - 4) >>> 1 : 0), { ordinal: 7 }],
    // VARIANTs (Delphi's Variants unit): 16 bytes, the type first; a BSTR copied as a new one.
    VariantInit: ['p', (x, v) => { x.w16(v, 0); return 0; }, { ordinal: 8 }],
    VariantClear: ['p', (x, v) => { x.w16(v, 0); return 0; }, { ordinal: 9 }],
    VariantCopy: ['pp', (x, d, s) => {
      if (d === s) return 0;
      x.write(d, x.bytes(s, 16));
      if ((x.r16(s) & 0xfff) === 8 && x.r32(s + 8)) { const b = x.r32(s + 8); x.w32(d + 8, bstr(x, b, x.r32(b - 4) >>> 1)); }
      return 0;
    }, { ordinal: 10 }],
    VariantChangeType: ['ppuu', () => 0x80020005, { ordinal: 12 }], VariantChangeTypeEx: ['ppuuu', () => 0x80020005, { ordinal: 147 }],   // DISP_E_TYPEMISMATCH
  });
  /*
   * Image lists (comctl32): their sizes and counts kept, their pictures not -- drawn as nothing. Delphi's
   * forms read theirs from the form's resource (ImageList_Read), each from a stream of its own.
   */
  const ilist = (h) => st.gdi.get(h);
  const imageLists = {
    ImageList_Create: ['iiuii', (x, cx, cy) => st.newHandle('imagelist', { cx, cy, n: 0 })],
    ImageList_Read: ['p', () => st.newHandle('imagelist', { cx: 16, cy: 16, n: 0 })],
    ImageList_Write: ['pp', () => 1], ImageList_Destroy: ['p', () => 1],
    // Dragging an image list's image: nothing drawn here. _TrackMouseEvent: accepted (no WM_MOUSELEAVE yet).
    ImageList_DragEnter: ['pii', () => 1], ImageList_DragLeave: ['p', () => 1], ImageList_DragMove: ['ii', () => 1], ImageList_DragShowNolock: ['i', () => 1], _TrackMouseEvent: ['p', () => 1],
    ImageList_GetImageCount: ['p', (x, h) => (ilist(h) ? ilist(h).n : 0)],
    ImageList_SetImageCount: ['pu', (x, h, n) => { if (ilist(h)) ilist(h).n = n; return 1; }],
    ImageList_Add: ['ppp', (x, h) => (ilist(h) ? ilist(h).n++ : -1)], ImageList_AddMasked: ['ppu', (x, h) => (ilist(h) ? ilist(h).n++ : -1)],
    ImageList_ReplaceIcon: ['pip', (x, h, i) => (i >= 0 ? i : ilist(h) ? ilist(h).n++ : -1)], ImageList_Replace: ['pipp', () => 1],
    ImageList_Remove: ['pi', (x, h, i) => { const l = ilist(h); if (l) l.n = i < 0 ? 0 : Math.max(0, l.n - 1); return 1; }],
    ImageList_GetIconSize: ['ppp', (x, h, pw, ph) => { const l = ilist(h); x.w32(pw, l ? l.cx : 16); x.w32(ph, l ? l.cy : 16); return 1; }],
    ImageList_SetIconSize: ['pii', (x, h, cx, cy) => { const l = ilist(h); if (l) { l.cx = cx; l.cy = cy; l.n = 0; } return 1; }],
    ImageList_SetBkColor: ['pu', () => 0xffffffff], ImageList_GetBkColor: ['p', () => 0xffffffff],
    ImageList_Draw: ['pippiu', () => 1], ImageList_DrawEx: ['pippiiiuuu', () => 1], ImageList_GetImageInfo: ['pip', () => 0],
    ImageList_SetOverlayImage: ['pii', () => 1], ImageList_Copy: ['pipiu', () => 1],
    ImageList_GetIcon: ['piu', () => 0], ImageList_BeginDrag: ['piii', () => 1], ImageList_EndDrag: ['', () => 0],
  };
  // A driver message (DRV_QUERYDEVICEINTERFACE...: OpenAL asks the device's name): MMSYSERR_NOTSUPPORTED.
  for (const k of ['waveOutMessage', 'waveInMessage', 'midiOutMessage']) if (!winmm[k]) winmm[k] = ['puuu', () => 8];
  if (!winmm.waveOutGetID) winmm.waveOutGetID = ['pp', (x, h, p) => { if (p) x.w32(p, 0); return 0; }];
  kernel32.RtlZeroMemory = ['pu', (x, p, n) => { x.write(p, new Uint8Array(n)); return 0; }];   // kernel32's, forwarded to ntdll's (Spider imports it so)
  // msimg32.dll (gradients, alpha blending, transparent blits) -- a Delphi program imports it; mpr.dll's
  // network connections: none (ERROR_NOT_CONNECTED).
  const msimg32 = {
    GradientFill: ['ppupuu', () => 1],
    AlphaBlend: ['piiiipiiiiu', (x, d, dx, dy, dw, dh, s, sx, sy, sw, sh) => gdi32.StretchBlt[1](x, d, dx, dy, dw, dh, s, sx, sy, sw, sh, 0xcc0020)],
    TransparentBlt: ['piiiipiiiiu', (x, d, dx, dy, dw, dh, s, sx, sy, sw, sh) => gdi32.StretchBlt[1](x, d, dx, dy, dw, dh, s, sx, sy, sw, sh, 0xcc0020)],
  };
  const mpr = { WNetGetConnectionA: ['ppp', () => 2250] };
  // iphlpapi.dll: a machine with no network adapter (ERROR_NO_DATA) -- SDL2_net imports GetAdaptersInfo
  // for SDLNet_GetLocalAddresses, and OpenTyrian loads SDL2_net.
  const iphlpapi = { GetAdaptersInfo: ['pp', (x, info, len) => 232] };
  /*
   * Another program run as a process of its own: `app` its path (or null: the command line's first word, quoted
   * or not, .exe added when it has no extension), the rest of the line its arguments. PROCESS_INFORMATION at `pi`
   * (hProcess and hThread its first thread's handle, its id twice) written before the switch: the new process
   * runs at once, this one answering `ret` to its call. 0 (ERROR_FILE_NOT_FOUND) when no such file is on the disk.
   */
  st.spawnExe = (x, app, cmd, pi, ret) => {
    let line = (cmd || '').trim(), prog = app;
    if (!prog) { const m = /^"([^"]*)"\s*|^(\S+)\s*/.exec(line); prog = m ? (m[1] ?? m[2]) : ''; line = m ? line.slice(m[0].length) : ''; }
    else if (line) { const m = /^"([^"]*)"\s*|^(\S+)\s*/.exec(line); if (m && /\.exe$/i.test(m[1] ?? m[2])) line = line.slice(m[0].length); }
    let f = prog && st.diskFile(prog);
    if (!f && prog && !/\.[^\\.]+$/.test(prog)) { prog += '.exe'; f = st.diskFile(prog); }
    if (!f || !f.bytes || !x.win.spawn) { setError(x, 2); return 0; }
    const pid = x.lx.nextProcessId(), full = /^[a-z]:\\/i.test(prog) ? prog : 'C:\\' + prog.replace(/^\\+/, '');
    if (pi) { x.w32(pi, 0x2000 + pid); x.w32(pi + 4, 0x2000 + pid); x.w32(pi + 8, pid); x.w32(pi + 12, pid); }
    x.win.spawn(f.bytes.subarray(0, f.size), full, line, ret);
    return ret;
  };
  const vfw = vfwApis(st), streams = streamApis(kernel32), pictures = pictureApis(st, gdi32, streams.bytes);
  const tables = [
    { dll: 'msimg32.dll', fns: msimg32 }, { dll: 'mpr.dll', fns: mpr }, { dll: 'iphlpapi.dll', fns: iphlpapi },
    // msvcrt.dll: its own functions, and the Universal CRT's (src/win32/ucrt.js) for the rest, as crtdll.dll's
    // below -- Winamp 2 and its plugins import some 150 of them (strcmp, fopen, sscanf, _beginthreadex...).
    { dll: 'msvcrt.dll', fns: { ...Object.assign({}, ...ucrt.map((t) => t.fns)), ...msvcrt } },
    /*
     * Visual C++ 2005's runtimes, which its programs find in Windows' side-by-side store rather than beside them (OpenCV
     * 1.1's DLLs): msvcrt's functions; the C++ library's string, destroyed without giving its memory back; and OpenMP
     * with one processor: a parallel region is called once, by the thread that comes to it.
     */
    { dll: 'msvcr80.dll', spare: true, fns: { ...Object.assign({}, ...ucrt.map((t) => t.fns)), ...msvcrt,
      _malloc_crt: msvcrt.malloc, _encode_pointer: ['p', (x, p) => p, { cdecl: true }], _decode_pointer: ['p', (x, p) => p, { cdecl: true }], _encoded_null: ['', () => 0, { cdecl: true }],
      __CppXcptFilter: ['up', () => 0, { cdecl: true }], _crt_debugger_hook: ['i', () => 0, { cdecl: true }], __clean_type_info_names_internal: ['p', () => 0, { cdecl: true }] } },
    { dll: 'msvcp80.dll', spare: true, fns: { '??1?$basic_string@DU?$char_traits@D@std@@V?$allocator@D@2@@std@@QAE@XZ': ['', () => 0, { cdecl: true, x86: () => Uint8Array.of(0xc3) }] } },
    { dll: 'vcomp.dll', spare: true, fns: {
      omp_get_num_procs: ['', () => 1, { cdecl: true }], omp_get_max_threads: ['', () => 1, { cdecl: true }], omp_get_num_threads: ['', () => 1, { cdecl: true }], omp_get_thread_num: ['', () => 0, { cdecl: true }],
      _vcomp_fork: ['iip', (x, parallel, n, fn) => send(x, [{ fn, args: Array.from({ length: n }, (_, i) => x.r32(x.abi.argAt(3 + i))) }], () => 0, null), { cdecl: true }] } },
    /*
     * crtdll.dll, the C runtime of Windows NT 3.x's own programs (NT 3.51's Solitaire): msvcrt's functions
     * under its names -- __GetMainArgs, and _acmdln_dll, _fmode_dll, _commode_dll as DATA exports. SEH's
     * _local_unwind2 sets the frame's try level and runs no __finally block (none is called here);
     * _global_unwind2 unwinds nothing.
     */
    { dll: 'crtdll.dll', fns: { ...Object.assign({}, ...ucrt.map((t) => t.fns)), ...msvcrt, srand: msvcrt.srand, rand: msvcrt.rand, time: msvcrt.time, exit: msvcrt.exit, _exit: msvcrt._exit, _initterm: msvcrt._initterm,
      _XcptFilter: msvcrt._XcptFilter, __GetMainArgs: msvcrt.__getmainargs, _acmdln_dll: msvcrt._acmdln,
      _fmode_dll: ['', () => 0, { data: true }], _commode_dll: ['', () => 0, { data: true }],
      _local_unwind2: ['pi', (x, frame, level) => { x.w32(frame + 12, level); return 0; }, { cdecl: true }], _global_unwind2: ['p', () => 0, { cdecl: true }] } },
    // mirageFault(record, context): where a fault of the CPU enters a 32-bit program (src/win32/index.js); x64's is seh64's.
    { dll: 'ntdll.dll', fns: { mirageFault: ['pp', (x, rec, ctx) => st.seh.dispatch(x, rec, ctx, 8, () => { x.lx.exit(0, 11); return 0; })], RtlZeroMemory: ['pu', (x, p, n) => { x.write(p, new Uint8Array(n)); return 0; }], ...only64(seh64.ntdll) } },
    { dll: 'kernel32.dll', fns: kernel32 },
    // lz32: Crinkler imports its ordinal 4 (LZClose) so that the loader maps it, and kernel32 with it.
    { dll: 'lz32.dll', fns: { CopyLZFile: ['pp', () => 0, { ordinal: 1 }], GetExpandedNameA: ['pp', () => 0, { ordinal: 2 }], GetExpandedNameW: ['pp', () => 0, { ordinal: 3 }],
      LZClose: ['p', () => 0, { ordinal: 4 }], LZCopy: ['pp', () => 0, { ordinal: 5 }], LZDone: ['', () => 0, { ordinal: 6 }], LZInit: ['p', () => 0, { ordinal: 7 }],
      LZOpenFileA: ['ppu', () => -1, { ordinal: 8 }], LZOpenFileW: ['ppu', () => -1, { ordinal: 9 }], LZRead: ['ppi', () => 0, { ordinal: 10 }],
      LZSeek: ['pii', () => 0, { ordinal: 11 }], LZStart: ['', () => 0, { ordinal: 12 }] } },
    { dll: 'user32.dll', fns: user32 },
    { dll: 'gdi32.dll', fns: gdi32 },
    { dll: 'opengl32.dll', fns: numbered(opengl32) },
    { dll: 'glu32.dll', fns: { ...glu32, ...gluTessApis({ send }) } },
    { dll: 'winmm.dll', fns: winmm },
    ...d3d9Apis(st),
    ...glideApis({ st }),                                             // glide2x.dll: 3dfx's Glide on OpenGL (src/win32/glide.js)
    ...dmusicApis(st, (name) => tables.readFile(name)),
    wicApis(st, (name) => tables.readFile(name)),                     // windowscodecs.dll: pictures' files
    dsoundApis(st, send),
    ...dinputApis(st),
    // The Audio Compression Manager with no codec installed: no conversion opens (ACMERR_NOTPOSSIBLE). FMOD and
    // BASS import it for the .WAV formats their own decoders leave.
    { dll: 'msacm32.dll', fns: Object.fromEntries(Object.entries({ acmStreamOpen: 'ppppuuuu', acmStreamClose: 'pu', acmStreamSize: 'pupu', acmStreamConvert: 'ppu',
      acmStreamPrepareHeader: 'ppu', acmStreamUnprepareHeader: 'ppu', acmStreamReset: 'pu', acmFormatSuggest: 'pppuu', acmMetrics: 'pup', acmFormatEnumA: 'pppuu', acmFormatTagDetailsA: 'ppu', acmDriverOpen: 'ppu' }).map(([n, s]) => [n, [s, () => 512]]).concat([
        ['acmDriverEnum', ['ppu', () => 0]], ['acmDriverClose', ['pu', () => 0]], ['acmGetVersion', ['', () => 0x04000000]]])) },   // no driver to call back with
    ddrawApis(st, wm, send),
    { dll: 'wsock32.dll', fns: wsock32 },
    // comctl32: the common controls are registered (InitCommonControls, ordinal 17); none is drawn here.
    { dll: 'comctl32.dll', fns: { InitCommonControls: ['', () => 0, { ordinal: 17 }], InitCommonControlsEx: ['p', () => 1, { ordinal: 81 }], ...imageLists } },
    /*
     * The common dialogs and the printers of a machine with neither: a file dialog, a find or print dialog
     * is cancelled at once (FALSE, CommDlgExtendedError 0: the user cancelled), no printer opens, a print job
     * does not start (SP_ERROR). MFC programs (Half-Life's launcher) import them all.
     */
    { dll: 'comdlg32.dll', fns: { GetOpenFileNameA: ['p', () => 0], GetSaveFileNameA: ['p', () => 0], PrintDlgA: ['p', () => 0], FindTextA: ['p', () => 0], ReplaceTextA: ['p', () => 0],
      ChooseFontA: ['p', () => 0], ChooseColorA: ['p', () => 0],
      CommDlgExtendedError: ['', () => 0],
      GetFileTitleA: ['ppu', (x, path, buf, n) => { const t = x.str(path, 260).split(/[\\/:]/).pop(); if (!buf || n <= t.length) return t.length + 1; x.write(buf, new TextEncoder().encode(t + '\0')); return 0; }] } },
    /*
     * Video for Windows: DrawDib draws a DIB to a DC as StretchDIBits does (a size of -1: the DIB's own) --
     * AVS, Winamp's visualisation, shows its frames so. AVIFile reads the videos avi.js decodes (src/win32/vfw.js).
     */
    { dll: 'msvfw32.dll', fns: { ...vfw.msvfw32,
      DrawDibOpen: ['', () => 0xdd01], DrawDibClose: ['p', () => 1],
      DrawDibDraw: ['ppiiiipppiiiiu', (x, hdd, hdc, dx, dy, dw, dh, bmi, bits, sx, sy, sw, sh) => {
        const w = x.r32(bmi + 4) | 0, h = Math.abs(x.r32(bmi + 8) | 0);
        if (sw === -1 || sh === -1) { sw = w; sh = h; }
        if (dw === -1 || dh === -1) { dw = sw; dh = sh; }
        gdi32.StretchDIBits[1](x, hdc, dx, dy, dw, dh, sx, sy, sw, sh, bits, bmi, 0, 0xcc0020); return 1;
      }] } },
    { dll: 'avifil32.dll', fns: vfw.avifil32 }, { dll: 'avicap32.dll', fns: vfw.avicap32 },
    // CRYPT32: certificates and signed messages, none trusted here -- Flash Player 8 checks its updates'
    // signatures with them; a failure is an unsigned file.
    { dll: 'crypt32.dll', fns: {
      CertCreateCertificateContext: ['upu', () => 0], CertFreeCertificateContext: ['p', () => 1], CertCloseStore: ['pu', () => 1],
      CertFindCertificateInStore: ['puuupp', () => 0], CertVerifySubjectCertificateContext: ['ppp', () => 0],
      CryptGetMessageCertificates: ['uppup', () => 0], CryptVerifyMessageSignature: ['pupupppp', () => 0] } },
    { dll: 'winspool.drv', fns: { OpenPrinterA: ['ppp', (x, name, ph) => { if (ph) x.w32(ph, 0); return 0; }], ClosePrinter: ['p', () => 1], DocumentPropertiesA: ['pppppu', () => -1] } },
    // The registry: empty. A key opens as not found (ERROR_FILE_NOT_FOUND), so nothing is read from it
    // or written to it, as on a machine where the program never ran.
    { dll: 'advapi32.dll', fns: { ...modern.advapi32, ...classic.advapi32 } },
    { dll: 'version.dll', fns: classic.version },
    { dll: 'ole32.dll', fns: { ...modern.ole32, ...classic.ole32, ...streams } },   // a registry in memory (src/win32/classic.js)
    // What SDL 2 and a program of the 2010s reach for beyond them (src/win32/modern.js); Winsock 2 is
    // Winsock 1.1's functions by the same ordinals.
    { dll: 'shell32.dll', fns: { ...modern.shell32, ...classic.shell32 } }, { dll: 'imm32.dll', fns: { ...modern.imm32, ...classic.imm32 } },
    { dll: 'shlwapi.dll', fns: classic.shlwapi }, { dll: 'setupapi.dll', fns: modern.setupapi },
    { dll: 'oleaut32.dll', fns: { ...modern.oleaut32, ...pictures } }, { dll: 'olepro32.dll', fns: { OleLoadPicture: [...pictures.OleLoadPicture.slice(0, 2), { ordinal: 251 }] } },
    { dll: 'ws2_32.dll', fns: wsock32 },
    { dll: 'wldap32.dll', fns: { ldap_initA: ['pi', () => 0, { cdecl: true }] } },   // libcurl links with it: no directory server here
    // The Universal C Runtime and vcruntime140 of Visual C++ 2015 and later (src/win32/ucrt.js).
    // Direct3D 11 and DXGI (src/win32/d3d11.js); wininet, dwmapi, gdiplus, dbghelp (src/win32/modern.js).
    ...d3d11Apis(st), ...modern.dlls,
    ...ucrt,
    // DLLs made in JavaScript in place of the program's own (machine.hle: SDL2.dll, src/win32/sdl2.js): the
    // loader takes a table's DLL before the file beside the program.
    ...hle.flatMap((make) => make({ st, user32, gdi32, target, formatC })),
  ];
  // What Unity's players and their Mono import beyond them (src/win32/mono.js, fontmem.js, unityplayer.js): added to the tables, or a DLL of its own.
  for (const [dll, fns] of [...Object.entries(monoApis({ st, kernel32, user32, gdi32, setError, bstr })), ...Object.entries(fontMemApis(shared)),
    ...Object.entries(unityPlayerApis({ st, kernel32, advapi32: tables.find((e) => e.dll === 'advapi32.dll').fns, setError }))]) {
    const t = tables.find((e) => e.dll === dll); if (!t) { tables.push({ dll, fns }); continue; }
    for (const k in fns) if (!(k in t.fns)) t.fns[k] = fns[k];
  }
  for (const [dll, fns] of Object.entries(modern.into)) { const t = tables.find((e) => e.dll === dll); for (const k in fns) if (!(k in t.fns)) t.fns[k] = fns[k]; }
  // The Universal C Runtime has many of msvcrt's functions under the same names (the wide file calls, wcscpy,
  // _assert, the command line...): msvcrt's, where ucrtbase has none of its own. A program built for the UCRT
  // imports only the UCRT's names. One object serves every api-ms-win-crt-* set and ucrtbase.dll.
  { const ub = tables.find((e) => e.dll === 'ucrtbase.dll').fns, mv = tables.find((e) => e.dll === 'msvcrt.dll').fns;
    for (const k in mv) if (!(k in ub) && !mv[k][2]?.data) ub[k] = mv[k]; }       // functions only: msvcrt's data stays its own
  Object.assign(shared, { tables });
}

export function diagnosticsPart(shared) {
  const { tables, diskFile, st, win, deskMode, screenOrigin, wm, loadIcon, win32Apis, gl, glu, fonts, env, codepage, desk, lang, hle } = shared;
  /** A file of the program's disk, by name (the loader's DLLs of the program's own), or null. */
  tables.readFile = (name) => { const f = diskFile(name); return f && f.bytes ? f.bytes.subarray(0, f.size) : null; };
  /** The disk's files, by their path there (lower case, '/' between the parts, C: its root): tools/win32/run.mjs's MIRAGE_W32DUMPTREE. */
  tables.diskFiles = () => [...st.disk.keys()];
  /** Where WebGL's picture goes on the screen, for a framed window (null: it is the whole screen). */
  // The windows as they are (tools/win32/run.mjs MIRAGE_W32WINS): handle, class, parent, id, place, style, title.
  tables.windows = () => [...st.wins.values()].map((w) => ({ hwnd: w.hwnd.toString(16), cls: w.cls, parent: (w.parent || 0).toString(16), id: w.id, rect: [w.x, w.y, w.w, w.h], style: (w.style >>> 0).toString(16), visible: !!w.visible, title: w.title, image: w.image || undefined }));
  // Where WebGL's picture goes: a dialog application's desktop (deskMode: Delphi's forms) puts it in the
  // window its device was made for (st.glWindow: GameMaker 8's runner form), at its place on the desktop --
  // it went in the hidden TApplication window's client area, of no size, and the form stayed black.
  // Outside that desktop, a device window that is not the main one -- Unreal Tournament's viewport, its main
  // window (to MIRAGE) the hidden start-up dialog -- has the picture in its client area: it went in the
  // dialog's, small and off to one side.
  const glRect = () => {
    const w = st.glWindow && win(st.glWindow); if (!w || w.dead) return null;
    if (!deskMode()) { const r = (st.glWindow >>> 0) !== (st.hwnd >>> 0) && w.visible && st.clientOnScreen(st.glWindow); return r ? { x: r.l, y: r.t, w: r.r - r.l, h: r.b - r.t, screen: st.desk } : null; }
    const o = screenOrigin(st.glWindow); return { x: o.x, y: o.y, w: w.w, h: w.h, screen: st.desk };
  };
  tables.wm = { clientRect: () => glRect() || (wm.framed() ? { ...wm.client(), screen: st.desk } : null), presented: () => wm.presented | 0, version: () => wm.version | 0,
    // The program's icon (its first RT_GROUP_ICON's first image): { w, h, px 0x00RRGGBB, mask 1 transparent }, or null.
    icon: (x) => { try { const b = st.gdi.get(loadIcon(x, x.win.base, null)); return b && b.px ? { w: b.w, h: b.h, px: b.px, mask: b.mask } : null; } catch { return null; } } };   // GDI frames shown
  // The Windows a child process gets (CreateProcess): its own state, on the same disk.
  tables.childApis = () => win32Apis({ gl, glu, fonts, env, codepage, desk, lang, disk: st.disk, hle });
}
