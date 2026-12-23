// vtconsole.js — the Linux console's text screen, drawn into the PC's VGA text memory.
//
// What a program writes to /dev/tty1 (after the tty's output processing, src/linux.js) appears on the
// 80x25 text screen at B8000h, with the cursor where the BIOS data area says (0450h/0451h), which is
// where src/video.js draws it — and in the CRTC's cursor location registers (0Eh/0Fh), which is where
// the VGA (and so the picture) takes it from, as the Linux console's vgacon sets them. Control characters and the escape sequences the Linux console answers
// that readline, ls --color and curses programs use: CR LF BS TAB BEL SO SI; ESC 7 8 c D E M ( ); CSI A to H,
// J K L M P X @ a d e f m r ` and ?25 (the cursor); other private modes are accepted and ignored.
import { snapshotClass } from './snapshot.js';

const COLS = 80, ROWS = 25, TEXT = 0xb8000;
const ANSI_TO_VGA = [0, 4, 2, 6, 1, 5, 3, 7];             // ANSI black red green yellow blue magenta cyan white
// The DEC graphics set (ESC ) 0, then SO), as the console's font (code page 437) has it: from '`', and + , - . 0.
const GRAPHICS = [4, 177, 9, 12, 13, 10, 248, 241, 176, 10, 217, 191, 218, 192, 197, 196, 196, 196, 196, 95, 195, 180, 193, 194, 179, 243, 242, 227, 216, 156, 250];
const GRAPHICS_LOW = { 0x2b: 26, 0x2c: 27, 0x2d: 24, 0x2e: 25, 0x30: 219 };

export class VtConsole {
  constructor(u8, vga = null) {
    this.u8 = u8; this.vga = vga; this.fg = 7; this.bg = 0; this.bold = false; this.rev = false;
    this.state = 0; this.params = ''; this.saved = [0, 0];
  }
  get attr() {
    let fg = this.fg | (this.bold ? 8 : 0), bg = this.bg;
    if (this.rev) [fg, bg] = [bg, fg & 7];
    return (bg << 4) | fg;
  }
  get col() { return this.u8[0x450]; } set col(v) { this.u8[0x450] = Math.max(0, Math.min(COLS - 1, v)); }
  get row() { return this.u8[0x451]; } set row(v) { this.u8[0x451] = Math.max(0, Math.min(ROWS - 1, v)); }
  cell(r, c, ch, a = this.attr) { const at = TEXT + (r * COLS + c) * 2; this.u8[at] = ch; this.u8[at + 1] = a; }
  clear(from = 0, to = COLS * ROWS) { for (let i = from; i < to; i++) { this.u8[TEXT + i * 2] = 32; this.u8[TEXT + i * 2 + 1] = this.attr; } }
  /** Lines `from` to `to` move up by `n` (down when negative), blank ones coming in. */
  scroll(from = this.top, to = this.bottom, n = 1) {
    const at = (r) => TEXT + r * COLS * 2, k = Math.min(Math.abs(n), to - from + 1);
    if (n > 0) { this.u8.copyWithin(at(from), at(from + k), at(to + 1)); this.clear(COLS * (to + 1 - k), COLS * (to + 1)); }
    else { this.u8.copyWithin(at(from + k), at(from), at(to + 1 - k)); this.clear(COLS * from, COLS * (from + k)); }
  }
  lf() { if (this.row === this.bottom) this.scroll(); else this.row = this.row + 1; }
  write(bytes) { for (const b of bytes) this.put(b); this.syncCursor(); }
  /** Where the cursor is drawn: the CRTC's location registers, relative to the display start. */
  syncCursor() {
    const v = this.vga; if (!v || !v.crtc) return;
    const loc = (v.startAddr ? v.startAddr() : 0) + this.row * COLS + Math.min(this.col, COLS - 1);
    v.crtc[0x0a] = (v.crtc[0x0a] & ~0x20) | (this.hidden ? 0x20 : 0);
    v.crtc[0x0e] = (loc >> 8) & 0xff; v.crtc[0x0f] = loc & 0xff;
  }
  put(b) {
    if (this.state === 1) {                                              // after ESC
      if (b === 0x5b) { this.state = 2; this.params = ''; return; }      // CSI
      this.state = b === 0x28 || b === 0x29 ? b : 0;                      // ESC ( and ): the set's name follows
      if (b === 0x44) this.lf();
      else if (b === 0x45) { this.col = 0; this.lf(); }
      else if (b === 0x4d) { if (this.row === this.top) this.scroll(this.top, this.bottom, -1); else this.row = this.row - 1; }
      else if (b === 0x37) this.saved = [this.row, this.col];                 // ESC 7 / ESC 8: save, restore
      else if (b === 0x38) [this.row, this.col] = this.saved;
      else if (b === 0x63) { this.fg = 7; this.bg = 0; this.bold = this.rev = this.hidden = false; this.g0 = this.g1 = this.shift = 0; this.top = 0; this.bottom = ROWS - 1; this.clear(); this.row = 0; this.col = 0; }   // ESC c
      return;
    }
    if (this.state === 0x28 || this.state === 0x29) { this[this.state === 0x28 ? 'g0' : 'g1'] = b === 0x30 ? 1 : 0; this.state = 0; return; }
    if (this.state === 2) {                                              // in a CSI sequence
      if ((b >= 0x30 && b <= 0x3f)) { this.params += String.fromCharCode(b); return; }
      this.state = 0; this.csi(String.fromCharCode(b), this.params); return;
    }
    switch (b) {
      case 0x1b: this.state = 1; return;
      case 13: this.col = 0; return;
      case 10: case 11: case 12: this.lf(); return;
      case 8: if (this.col > 0) this.col = this.col - 1; return;
      case 9: this.col = Math.min(COLS - 1, (this.col & ~7) + 8); return;
      case 7: return;
      case 14: this.shift = 1; return;
      case 15: this.shift = 0; return;
      default:
        if (b < 32) return;
        if (this.col >= COLS) { this.col = 0; this.lf(); }
        if (this.shift ? this.g1 : this.g0) b = b >= 0x60 && b < 0x7f ? GRAPHICS[b - 0x60] : GRAPHICS_LOW[b] ?? b;
        this.cell(this.row, this.col, b);
        if (this.col === COLS - 1) { this.u8[0x450] = COLS; return; }    // pending wrap, as a VT does
        this.col = this.col + 1;
    }
  }
  csi(f, p) {
    if (p === '?25') this.hidden = f === 'l';
    if (p.startsWith('?')) return;                                       // the other private modes: wrap, mouse...
    const n = p.split(';').map((x) => parseInt(x, 10));
    const a = Number.isNaN(n[0]) ? 0 : n[0], a1 = a || 1;
    const here = this.row * COLS + Math.min(this.col, COLS - 1);
    switch (f) {
      case 'A': this.row = this.row - a1; break;
      case 'B': case 'e': this.row = this.row + a1; break;
      case 'C': case 'a': this.col = Math.min(this.col, COLS - 1) + a1; break;
      case 'D': this.col = Math.min(this.col, COLS - 1) - a1; break;
      case 'E': this.row = this.row + a1; this.col = 0; break;
      case 'F': this.row = this.row - a1; this.col = 0; break;
      case 'G': case '`': this.col = a1 - 1; break;
      case 'd': this.row = a1 - 1; break;
      case 'H': case 'f': this.row = (a || 1) - 1; this.col = (n[1] || 1) - 1; break;
      case 'J': if (a === 2 || a === 3) this.clear(); else if (a === 1) this.clear(0, here + 1); else this.clear(here); break;
      case 'K': { const s = this.row * COLS; if (a === 2) this.clear(s, s + COLS); else if (a === 1) this.clear(s, here + 1); else this.clear(here, s + COLS); break; }
      case 'X': this.clear(here, Math.min(here + a1, (this.row + 1) * COLS)); break;   // erase characters
      case 'L': case 'M': if (this.row >= this.top && this.row <= this.bottom) { this.scroll(this.row, this.bottom, f === 'M' ? a1 : -a1); this.col = 0; } break;   // insert, delete lines
      case 'r': { const t = a1 - 1, b = Math.min(n[1] || ROWS, ROWS) - 1; if (t < b) { this.top = t; this.bottom = b; this.row = 0; this.col = 0; } break; }
      case 'P': { const s = this.row * COLS, c = Math.min(this.col, COLS - 1);   // delete characters
        this.u8.copyWithin(TEXT + (s + c) * 2, TEXT + (s + c + a1) * 2, TEXT + (s + COLS) * 2); this.clear(Math.max(s + c, s + COLS - a1), s + COLS); break; }
      case '@': { const s = this.row * COLS, c = Math.min(this.col, COLS - 1);   // insert blanks
        this.u8.copyWithin(TEXT + (s + c + a1) * 2, TEXT + (s + c) * 2, TEXT + (s + COLS - a1) * 2); this.clear(s + c, Math.min(s + c + a1, s + COLS)); break; }
      case 'm':
        for (const v of (p ? n : [0]).map((x) => (Number.isNaN(x) ? 0 : x))) {
          if (v === 0) { this.fg = 7; this.bg = 0; this.bold = this.rev = false; }
          else if (v === 1) this.bold = true; else if (v === 22) this.bold = false;
          else if (v === 7) this.rev = true; else if (v === 27) this.rev = false;
          else if (v >= 30 && v <= 37) this.fg = ANSI_TO_VGA[v - 30]; else if (v === 39) this.fg = 7;
          else if (v >= 40 && v <= 47) this.bg = ANSI_TO_VGA[v - 40]; else if (v === 49) this.bg = 0;
          else if (v >= 90 && v <= 97) { this.fg = ANSI_TO_VGA[v - 90]; this.bold = true; }
        }
        break;
      default: break;
    }
  }
}
// G0 and G1 graphics or not, which is on, the scrolling region, the cursor hidden (?25l): on the prototype, so a console
// kept before they were here has them.
Object.assign(VtConsole.prototype, { g0: 0, g1: 0, shift: 0, top: 0, bottom: ROWS - 1, hidden: false });
// Kept with the machine it draws for (src/snapshot.js): its colours, its escape sequence half read.
snapshotClass(VtConsole);
