// x11-keys.js — the keyboard as XFree86 3.3 shows it to an X client: its keycodes (the PC scan code plus
// 8, the extended keys numbered after the keypad), its default keymap and modifier map, and what
// XLookupString makes of a key and the modifiers held. Read from the oracle -- `xmodmap -pke` and `-pm`
// on XF86_SVGA in linux/xcontrib-1997 -- not from PRISM, whose keycodes are the scan codes themselves.

// keycode: its keysyms by name, unshifted then shifted (xmodmap -pke).
const MAP = '9:Escape,10:1 exclam,11:2 at,12:3 numbersign,13:4 dollar,14:5 percent,15:6 asciicircum,16:7 ampersand,17:8 asterisk,' +
  '18:9 parenleft,19:0 parenright,20:minus underscore,21:equal plus,22:BackSpace,23:Tab ISO_Left_Tab,24:q Q,25:w W,26:e E,27:r R,' +
  '28:t T,29:y Y,30:u U,31:i I,32:o O,33:p P,34:bracketleft braceleft,35:bracketright braceright,36:Return,37:Control_L,38:a A,39:s S,' +
  '40:d D,41:f F,42:g G,43:h H,44:j J,45:k K,46:l L,47:semicolon colon,48:apostrophe quotedbl,49:grave asciitilde,50:Shift_L,' +
  '51:backslash bar,52:z Z,53:x X,54:c C,55:v V,56:b B,57:n N,58:m M,59:comma less,60:period greater,61:slash question,62:Shift_R,' +
  '63:KP_Multiply,64:Alt_L Meta_L,65:space,66:Caps_Lock,67:F1,68:F2,69:F3,70:F4,71:F5,72:F6,73:F7,74:F8,75:F9,76:F10,' +
  '77:Num_Lock Pointer_EnableKeys,78:Scroll_Lock,79:KP_Home KP_7,80:KP_Up KP_8,81:KP_Prior KP_9,82:KP_Subtract,83:KP_Left KP_4,' +
  '84:KP_Begin KP_5,85:KP_Right KP_6,86:KP_Add,87:KP_End KP_1,88:KP_Down KP_2,89:KP_Next KP_3,90:KP_Insert KP_0,91:KP_Delete KP_Decimal,' +
  '95:F11,96:F12,97:Home,98:Up,99:Prior,100:Left,102:Right,103:End,104:Down,105:Next,106:Insert,107:Delete,108:KP_Enter,109:Control_R,' +
  '110:Pause Break,111:Print Execute,112:KP_Divide,113:Alt_R Meta_R';
export const MIN_KEYCODE = 8, MAX_KEYCODE = 134;

// <X11/keysymdef.h>'s values for the names above; Latin-1's printable ones are their characters.
const PUNCT = { space: 0x20, exclam: 0x21, quotedbl: 0x22, numbersign: 0x23, dollar: 0x24, percent: 0x25, ampersand: 0x26, apostrophe: 0x27,
  parenleft: 0x28, parenright: 0x29, asterisk: 0x2a, plus: 0x2b, comma: 0x2c, minus: 0x2d, period: 0x2e, slash: 0x2f, colon: 0x3a,
  semicolon: 0x3b, less: 0x3c, equal: 0x3d, greater: 0x3e, question: 0x3f, at: 0x40, bracketleft: 0x5b, backslash: 0x5c,
  bracketright: 0x5d, asciicircum: 0x5e, underscore: 0x5f, grave: 0x60, braceleft: 0x7b, bar: 0x7c, braceright: 0x7d, asciitilde: 0x7e };
const FUNC = { BackSpace: 0xff08, Tab: 0xff09, Return: 0xff0d, Pause: 0xff13, Scroll_Lock: 0xff14, Escape: 0xff1b, Home: 0xff50, Left: 0xff51,
  Up: 0xff52, Right: 0xff53, Down: 0xff54, Prior: 0xff55, Next: 0xff56, End: 0xff57, Print: 0xff61, Execute: 0xff62, Insert: 0xff63,
  Break: 0xff6b, Num_Lock: 0xff7f, KP_Enter: 0xff8d, KP_Home: 0xff95, KP_Left: 0xff96, KP_Up: 0xff97, KP_Right: 0xff98, KP_Down: 0xff99,
  KP_Prior: 0xff9a, KP_Next: 0xff9b, KP_End: 0xff9c, KP_Begin: 0xff9d, KP_Insert: 0xff9e, KP_Delete: 0xff9f, KP_Multiply: 0xffaa,
  KP_Add: 0xffab, KP_Subtract: 0xffad, KP_Decimal: 0xffae, KP_Divide: 0xffaf, Shift_L: 0xffe1, Shift_R: 0xffe2, Control_L: 0xffe3,
  Control_R: 0xffe4, Caps_Lock: 0xffe5, Meta_L: 0xffe7, Meta_R: 0xffe8, Alt_L: 0xffe9, Alt_R: 0xffea, ISO_Left_Tab: 0xfe20,
  Pointer_EnableKeys: 0xfef9, Delete: 0xffff };
for (let i = 0; i < 10; i++) FUNC[`KP_${i}`] = 0xffb0 + i;
for (let i = 1; i <= 12; i++) FUNC[`F${i}`] = 0xffbd + i;

/** A keysym's value by its name, or 0 (XStringToKeysym's NoSymbol). */
export function keysymOf(name) {
  if (FUNC[name] !== undefined) return FUNC[name];
  if (PUNCT[name] !== undefined) return PUNCT[name];
  return name.length === 1 && name >= '0' && name <= 'z' ? name.charCodeAt(0) : 0;
}
const NAMES = new Map();
for (const [k, v] of [...Object.entries(PUNCT), ...Object.entries(FUNC)]) NAMES.set(v, k);
/** A keysym's name (XKeysymToString), or null. */
export function keysymName(ks) {
  if (NAMES.has(ks)) return NAMES.get(ks);
  return (ks >= 0x30 && ks <= 0x39) || (ks >= 0x41 && ks <= 0x5a) || (ks >= 0x61 && ks <= 0x7a) ? String.fromCharCode(ks) : null;
}

/** keycode -> [unshifted, shifted] keysyms. */
export const KEYMAP = new Map(MAP.split(',').map((e) => { const [k, names] = e.split(':'); return [+k, names.split(' ').map(keysymOf)]; }));

// The extended keys (an E0 prefix): XFree86's own numbers for them, after the keypad (atKeynames.h).
const E0 = { 0x1c: 108, 0x1d: 109, 0x35: 112, 0x37: 111, 0x38: 113, 0x47: 97, 0x48: 98, 0x49: 99, 0x4b: 100, 0x4d: 102, 0x4f: 103,
  0x50: 104, 0x51: 105, 0x52: 106, 0x53: 107 };
/** The keycode of a PC scan code (set 1, its make code), `ext` when an E0 came first; 0 for none. */
export function keycodeOf(scan, ext) {
  if (ext) return E0[scan] || 0;
  return scan >= 1 && scan <= 0x58 ? scan + MIN_KEYCODE : 0;
}

// Modifier bits (X.h), and the modifier map (xmodmap -pm): up to 2 keys per modifier.
export const SHIFT = 1, LOCK = 2, CONTROL = 4, MOD1 = 8, MOD2 = 16;
export const MODMAP = [[50, 62], [66, 0], [37, 109], [64, 113], [77, 0], [0, 0], [0, 0], [78, 0]];
const MODKEY = new Map();
MODMAP.forEach((keys, bit) => keys.forEach((k) => { if (k) MODKEY.set(k, 1 << bit); }));
const LOCKING = new Set([66, 77]);     // Caps_Lock and Num_Lock lock, the others are held

/** The keyboard's state: which keys are down, the modifiers -- a server's, updated by each key event. */
export function keyboardState() {
  const down = new Uint8Array(32);
  let locked = 0, unlock = 0;
  const held = () => { let m = 0; for (const [k, bit] of MODKEY) if (!LOCKING.has(k) && (down[k >> 3] >> (k & 7)) & 1) m |= bit; return m; };
  return {
    down,
    /**
     * The modifiers before this event, then the event taken: what a KeyPress or KeyRelease's state says.
     * A locking key locks as it goes down and unlocks as it comes up the next time (the server's order:
     * xev shows Lock in the state of that second press and of its release).
     */
    key(code, isDown) {
      const before = held() | locked, bit = LOCKING.has(code) ? MODKEY.get(code) : 0;
      if (isDown) {
        if (bit && !((down[code >> 3] >> (code & 7)) & 1)) { if (locked & bit) unlock |= bit; else locked |= bit; }
        down[code >> 3] |= 1 << (code & 7);
      } else {
        down[code >> 3] &= ~(1 << (code & 7));
        if (unlock & bit) { locked &= ~bit; unlock &= ~bit; }
      }
      return before;
    },
    mods: () => held() | locked,
  };
}

/** The keysym of `code` as XLookupString chooses it for the modifiers `state` (Xlib's XTranslateKey). */
export function translate(code, state) {
  const syms = KEYMAP.get(code);
  if (!syms) return 0;
  const [lower, upper = 0] = syms;
  // The keypad with Num_Lock: its second column, Shift taking it back.
  if ((state & MOD2) && upper >= 0xff80 && upper <= 0xffbd) return state & SHIFT ? lower : upper;
  const alpha = (lower >= 0x61 && lower <= 0x7a);
  if (!(state & (SHIFT | LOCK))) return lower;
  if (!(state & SHIFT)) return alpha ? lower - 0x20 : lower;       // Caps Lock: letters only
  return upper || (alpha ? lower - 0x20 : lower);
}

/** The characters XLookupString gives for `ks` under `state` (Xlib's XTranslateKeySym), as a byte array. */
export function lookupChars(ks, state) {
  let c;
  if (ks < 0x100) c = ks;
  else if ((ks >= 0xff08 && ks <= 0xff0b) || ks === 0xff0d || ks === 0xff1b || ks === 0xffff || ks === 0xff80 || ks === 0xff89 ||
    ks === 0xff8d || (ks >= 0xffaa && ks <= 0xffb9) || ks === 0xffbd) c = ks & 0x7f;
  else return [];
  if (state & CONTROL) {
    if ((c >= 0x40 && c < 0x7f) || c === 0x20) c &= 0x1f;
    else if (c === 0x32) c = 0;
    else if (c >= 0x33 && c <= 0x37) c -= 0x33 - 0x1b;
    else if (c === 0x38) c = 0x7f;
    else if (c === 0x2f) c = 0x1f;
  }
  return [c];
}
