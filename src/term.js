// term.js — a terminal in the page's own text: what a program writes to the tty, drawn as lines of the
// document, so the browser selects, copies, searches (Ctrl+F) and reads it aloud as any text; what is
// typed while it has the focus goes to the tty (lx.ttyInput, src/linux.js: echo, line editing, ^C).
//
// The screen of an xterm as programs expect it -- UTF-8, colours (16, 256 and RGB), the cursor moves and
// erases readline, npm's progress line and ls --color use -- over a scrollback of past lines. Its size
// follows the element's, as TIOCGWINSZ reports it (lx.ttySize).

const PALETTE = ['#1b2229', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#c8d3cc',
  '#5c6370', '#ff7b86', '#b5e890', '#ffd68a', '#82c4ff', '#de98f5', '#7fd8e3', '#ffffff'];
const xterm256 = (n) => {
  if (n < 16) return PALETTE[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  n -= 16; const c = (x) => (x ? 55 + x * 40 : 0);
  return `rgb(${c(Math.floor(n / 36))},${c(Math.floor(n / 6) % 6)},${c(n % 6)})`;
};
const BLANK = { fg: null, bg: null, b: false, d: false, i: false, u: false, r: false };
const SCROLLBACK = 5000;

export class Term {
  constructor(el, { onInput = () => {} } = {}) {
    this.el = el; this.onInput = onInput;
    el.classList.add('term'); el.tabIndex = 0;
    el.setAttribute('role', 'log'); el.setAttribute('aria-label', 'Terminal');
    this.lines = [[]]; this.top = 0;                   // lines[top..] is the screen; above, the scrollback
    this.row = 0; this.col = 0; this.style = { ...BLANK }; this.saved = [0, 0];
    this.state = 0; this.params = ''; this.dec = new TextDecoder('utf-8');
    this.dirty = new Set(); this.drawn = []; this.frame = 0;
    this.measure();
    new ResizeObserver(() => this.measure()).observe(el);
    el.addEventListener('keydown', (e) => this.key(e));
    el.addEventListener('paste', (e) => { e.preventDefault(); this.send(e.clipboardData.getData('text').replace(/\r?\n/g, '\r')); });
    // A click gives the keyboard to the terminal; a drag selects, as in any text.
    el.addEventListener('mouseup', () => { if (!String(getSelection())) el.focus({ preventScroll: true }); });
  }
  /** The grid from the element's size and its font's cell. */
  measure() {
    // A line as drawn: a <div>'s height is the line-height (a span's is only the font's), a span's width the cell's.
    const probe = document.createElement('div'), m = probe.appendChild(document.createElement('span'));
    m.textContent = 'M'.repeat(10); probe.style.visibility = 'hidden'; probe.style.position = 'absolute';
    this.el.append(probe);
    const cw = m.getBoundingClientRect().width / 10 || 8, ch = probe.getBoundingClientRect().height || 16; probe.remove();
    const cs = getComputedStyle(this.el);
    const w = this.el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), h = this.el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    this.cols = Math.max(20, Math.floor(w / cw)); this.rows = Math.max(5, Math.floor(h / ch));
  }
  send(text) { this.onInput(new TextEncoder().encode(text)); }
  key(e) {
    if (e.metaKey) return;                                           // Cmd+C, Cmd+V: the browser's
    const k = e.key, ctrl = e.ctrlKey && !e.altKey;
    if (ctrl && k === 'c' && String(getSelection())) return;          // Ctrl+C over a selection copies it
    if (ctrl && k === 'v') return;                                    // Ctrl+V pastes (the paste event)
    const SEQ = { Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D',
      Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~' };
    let s = null;
    if (SEQ[k]) s = SEQ[k];
    else if (ctrl && k.length === 1 && /[a-z@\[\\\]^_]/i.test(k)) s = String.fromCharCode(k.toUpperCase().charCodeAt(0) & 31);
    else if (k.length === 1 && !e.ctrlKey) s = k;
    if (s === null) return;
    e.preventDefault();
    this.send(s);
    this.follow = true;
  }

  // ---- the screen ----------------------------------------------------------------------------------
  line(r) { const i = this.top + r; while (this.lines.length <= i) this.lines.push([]); this.dirty.add(i); return this.lines[i]; }
  lf() {
    if (this.row < this.rows - 1) { this.row++; this.line(this.row); return; }
    this.top++; this.line(this.row);
    const over = this.lines.length - SCROLLBACK;
    if (over > 0) { this.lines.splice(0, over); this.top -= over; this.drawn.splice(0, over); for (const n of [...this.el.children].slice(0, over)) n.remove(); this.dirty = new Set([...this.dirty].map((i) => i - over).filter((i) => i >= 0)); }
  }
  put(ch) {
    if (this.col >= this.cols) { this.col = 0; this.lf(); }
    const l = this.line(this.row);
    while (l.length < this.col) l.push({ ch: ' ', s: BLANK });
    l[this.col++] = { ch, s: this.style };
  }
  erase(r, from, to) { const l = this.line(r); for (let c = from; c < Math.min(to, l.length); c++) l[c] = { ch: ' ', s: this.style }; if (to >= this.cols) l.length = Math.min(l.length, from); }
  write(bytes) {
    const text = this.dec.decode(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes), { stream: true });
    for (const ch of text) this.char(ch);
    this.line(this.row);
    if (!this.frame) this.frame = requestAnimationFrame(() => this.draw());
  }
  char(ch) {
    const c = ch.codePointAt(0);
    if (this.state === 1) {                                           // after ESC
      if (ch === '[') { this.state = 2; this.params = ''; } else if (ch === ']') { this.state = 3; }
      else { this.state = 0; if (ch === '7') this.saved = [this.row, this.col]; else if (ch === '8') [this.row, this.col] = this.saved; else if (ch === 'M') this.row = Math.max(0, this.row - 1); }
      return;
    }
    if (this.state === 2) {                                           // CSI: parameters, then the final byte
      if (c >= 0x40 && c <= 0x7e) { this.state = 0; this.csi(ch, this.params); } else this.params += ch;
      return;
    }
    if (this.state === 3) { if (c === 7) this.state = 0; else if (c === 0x1b) this.state = 4; return; }   // OSC (a title): to BEL or ST
    if (this.state === 4) { this.state = 0; return; }
    if (c === 0x1b) { this.state = 1; return; }
    if (c === 13) { this.col = 0; return; }
    if (c === 10 || c === 11 || c === 12) { this.lf(); return; }
    if (c === 8) { this.col = Math.max(0, this.col - 1); return; }
    if (c === 9) { this.col = Math.min(this.cols - 1, (this.col + 8) & ~7); return; }
    if (c < 32 || c === 0x7f) return;
    this.put(ch);
  }
  csi(f, p) {
    const priv = p.startsWith('?'), a = (priv ? p.slice(1) : p).split(';').map((x) => (x === '' ? undefined : +x)), n = a[0] ?? 1;
    switch (f) {
      case 'A': this.row = Math.max(0, this.row - n); break;
      case 'B': this.row = Math.min(this.rows - 1, this.row + n); break;
      case 'C': this.col = Math.min(this.cols - 1, this.col + n); break;
      case 'D': this.col = Math.max(0, this.col - n); break;
      case 'E': this.row = Math.min(this.rows - 1, this.row + n); this.col = 0; break;
      case 'F': this.row = Math.max(0, this.row - n); this.col = 0; break;
      case 'G': case '`': this.col = Math.min(this.cols - 1, n - 1); break;
      case 'd': this.row = Math.min(this.rows - 1, n - 1); break;
      case 'H': case 'f': this.row = Math.min(this.rows - 1, (a[0] ?? 1) - 1); this.col = Math.min(this.cols - 1, (a[1] ?? 1) - 1); break;
      case 'J': {
        const m = a[0] ?? 0;
        if (m === 0) { this.erase(this.row, this.col, this.cols); for (let r = this.row + 1; r < this.rows; r++) this.erase(r, 0, this.cols); }
        else if (m === 1) { for (let r = 0; r < this.row; r++) this.erase(r, 0, this.cols); this.erase(this.row, 0, this.col + 1); }
        else if (m === 3) { this.lines.splice(0, this.top); this.top = 0; this.drawn = []; this.el.replaceChildren(); this.cursorAt = undefined; this.dirty = new Set(this.lines.keys()); }  // the scrollback
        else { for (let r = 0; r < this.rows; r++) this.erase(r, 0, this.cols); }
        break;
      }
      case 'K': { const m = a[0] ?? 0; if (m === 0) this.erase(this.row, this.col, this.cols); else if (m === 1) this.erase(this.row, 0, this.col + 1); else this.erase(this.row, 0, this.cols); break; }
      case 'X': this.erase(this.row, this.col, this.col + n); break;
      case 'P': { const l = this.line(this.row); l.splice(this.col, n); break; }
      case '@': { const l = this.line(this.row); if (l.length > this.col) l.splice(this.col, 0, ...Array.from({ length: n }, () => ({ ch: ' ', s: this.style }))); break; }
      case 's': this.saved = [this.row, this.col]; break;
      case 'u': [this.row, this.col] = this.saved; break;
      case 'm': this.sgr(p === '' ? [0] : a.map((x) => x ?? 0)); break;
      default: break;                                                 // modes (?25h, ?2004h...): accepted, ignored
    }
  }
  sgr(a) {
    const s = { ...this.style };
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (v === 0) Object.assign(s, BLANK);
      else if (v === 1) s.b = true; else if (v === 2) s.d = true; else if (v === 3) s.i = true; else if (v === 4) s.u = true; else if (v === 7) s.r = true;
      else if (v === 22) s.b = s.d = false; else if (v === 23) s.i = false; else if (v === 24) s.u = false; else if (v === 27) s.r = false;
      else if (v >= 30 && v <= 37) s.fg = PALETTE[v - 30]; else if (v >= 90 && v <= 97) s.fg = PALETTE[v - 82]; else if (v === 39) s.fg = null;
      else if (v >= 40 && v <= 47) s.bg = PALETTE[v - 40]; else if (v >= 100 && v <= 107) s.bg = PALETTE[v - 92]; else if (v === 49) s.bg = null;
      else if ((v === 38 || v === 48) && a[i + 1] === 5) { s[v === 38 ? 'fg' : 'bg'] = xterm256(a[i + 2] ?? 0); i += 2; }
      else if ((v === 38 || v === 48) && a[i + 1] === 2) { s[v === 38 ? 'fg' : 'bg'] = `rgb(${a[i + 2] ?? 0},${a[i + 3] ?? 0},${a[i + 4] ?? 0})`; i += 4; }
    }
    this.style = s;
  }

  // ---- the page ------------------------------------------------------------------------------------
  /** The lines that changed, each a <div> of spans; the cursor's line drawn with it. */
  draw() {
    this.frame = 0;
    const atEnd = this.follow || this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 4;
    this.follow = false;
    const cur = this.top + this.row;
    if (this.cursorAt !== undefined && this.cursorAt !== cur) this.dirty.add(this.cursorAt);
    this.dirty.add(cur); this.cursorAt = cur;
    const kids = this.el.children;
    for (const i of [...this.dirty].sort((x, y) => x - y)) {
      while (kids.length <= i) this.el.append(document.createElement('div'));
      kids[i].replaceChildren(...this.spans(this.lines[i] || [], i === cur ? this.col : -1));
    }
    this.dirty.clear();
    if (atEnd) this.el.scrollTop = this.el.scrollHeight;
  }
  spans(l, cursor) {
    const out = []; let run = '', st = null;
    const flush = () => { if (!run) return; const e = document.createElement('span'); e.textContent = run; style(e, st); out.push(e); run = ''; };
    const n = Math.max(l.length, cursor + 1);
    for (let c = 0; c < n; c++) {
      const cell = l[c] || { ch: ' ', s: BLANK };
      if (c === cursor) { flush(); const e = document.createElement('span'); e.className = 'cur'; e.textContent = cell.ch; style(e, cell.s); out.push(e); st = null; continue; }
      if (cell.s !== st) { flush(); st = cell.s; }
      run += cell.ch;
    }
    flush();
    return out;
  }
  clear() { this.lines = [[]]; this.top = 0; this.row = this.col = 0; this.el.replaceChildren(); this.dirty = new Set([0]); this.cursorAt = undefined; this.write(new Uint8Array(0)); }
}
function style(e, s) {
  if (!s || s === BLANK) return;
  let fg = s.fg, bg = s.bg;
  if (s.r) [fg, bg] = [bg || '#0b0f14', fg || '#d6e2dc'];
  if (fg) e.style.color = fg; if (bg) e.style.background = bg;
  if (s.b) e.style.fontWeight = '600'; if (s.d) e.style.opacity = '.65'; if (s.i) e.style.fontStyle = 'italic'; if (s.u) e.style.textDecoration = 'underline';
}
