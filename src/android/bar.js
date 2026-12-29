/*
 * bar.js — Android's navigation bar for a game's screen, as Android 4 to 6 drew it for the games of the time: black,
 * 48 pixels, white outlines, a disc of light under the finger. Back at its start, the three dots of Menu at its end (a
 * phone with no Menu button showed them there to the games that knew one), and between, a
 * level that shows how the phone leans: dragged, it leans the phone; let go, the phone is held straight again. The
 * level shows only while the game listens to the accelerometer.
 *
 * Under the screen; on its right when the screen is wide and low, a phone held on its side, as Android moves it. It lies
 * inside the screen's own box (`stage`), the canvas shortened by it, so it stays in full screen, clear of a phone's notch.
 *
 * Out of full screen, in a box large enough, the screen and its bar sit in a phone's body (`.phone`): dark, rounded, on
 * the page's own colour, so that a game's black ends where the phone's screen does.
 */
const BACK = 0x01, MENU = 0x3b, SIZE = 48, REACH = 90, EDGE = 12, ROOM = 10;     // Escape's and F1's scan codes (framework.js KEYCODES); a full lean, in pixels
const CSS = `.navbar{position:absolute;display:flex;align-items:center;justify-content:space-between;background:#000;color:#fff;box-sizing:border-box;
  user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:none;z-index:2;left:0;right:0;bottom:0;height:calc(${SIZE}px + env(safe-area-inset-bottom,0px));
  padding:0 max(6px,env(safe-area-inset-right,0px)) env(safe-area-inset-bottom,0px) max(6px,env(safe-area-inset-left,0px))}
.navbar.side{flex-direction:column-reverse;left:auto;top:0;height:auto;width:calc(${SIZE}px + env(safe-area-inset-right,0px));padding:6px env(safe-area-inset-right,0px) 6px 0}
.navbar button{all:unset;box-sizing:border-box;position:relative;flex:none;width:64px;height:${SIZE}px;display:grid;place-items:center;cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent}
.navbar.side button{width:${SIZE}px;height:56px}
.navbar button::before{content:"";position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px;border-radius:50%;background:#fff;opacity:0;transform:scale(.6);transition:opacity .3s,transform .15s}
.navbar button.down::before{opacity:.24;transform:scale(1);transition:transform .15s}
.navbar button:focus-visible{outline:2px solid #fff;outline-offset:-6px;border-radius:24px}
.navbar svg{width:24px;height:24px;fill:none;stroke:#fff;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;opacity:.9;pointer-events:none}
.navbar .end{display:flex;flex:none}.navbar.side .end{flex-direction:column-reverse}
.navbar .level{position:relative;flex:0 1 168px;min-width:60px;height:${SIZE}px;cursor:grab;touch-action:none}
.navbar .level::before{content:"";position:absolute;left:0;right:0;top:50%;height:24px;margin-top:-12px;box-sizing:border-box;border:2px solid #fff;border-radius:12px;opacity:.35}
.navbar .level i{position:absolute;left:50%;top:50%;width:12px;height:12px;margin:-6px;border-radius:50%;background:#fff;pointer-events:none}
.navbar.side .level{flex:none;min-width:0;width:${SIZE}px}.navbar.side .level::before{left:4px;right:4px;top:4px;bottom:4px;height:auto;margin:0;border-radius:50%}
.navbar [hidden]{display:none!important}
.navbar.framed{background:transparent;padding:0 2px}
.phone{position:absolute;box-sizing:border-box;border-radius:30px;background:#1c2128;box-shadow:inset 0 0 0 1px #3d4652,0 6px 24px rgba(0,0,0,.45);pointer-events:none;z-index:0}`;
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONS = { back: icon('<path d="M18 4.5v15L5 12z"/>'), menu: icon('<g fill="#fff" stroke="none"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></g>'), full: icon('<path d="M9 5v4H5M19 9h-4V5M15 19v-4h4M5 15h4v4"/>') };

/** How far the phone leans when its level, whose box is `r`, is dragged to (x, y): -1 to 1 to the right, and towards you. */
export const leanAt = (r, x, y) => { const f = (v, reach) => Math.max(-1, Math.min(1, v / reach)); return [f(x - (r.left + r.width / 2), Math.max(REACH, r.width / 2)), f(y - (r.top + r.height / 2), REACH / 2)]; };
/** Beside the screen rather than under it: a box wide and low, where 48 pixels of height are dear. */
export const beside = (width, height) => height < 480 && width > height * 1.4;

/**
 * Where a phone's body, its screen and its bar go in a `w` by `h` box, for a screen of `cw` by `ch` pixels, its bar
 * under it or, `side`, on its right: boxes [left, top, width, height] in CSS pixels; null when the box is too small to
 * spare a body's edges, and the screen fills it as before.
 */
export function phoneFrame(w, h, cw, ch, side) {
  if (!cw || !ch || Math.min(w, h) < 360) return null;
  const sw = w - 2 * ROOM - 2 * EDGE - (side ? SIZE : 0), sh = h - 2 * ROOM - (side ? 2 * EDGE : EDGE + SIZE), k = Math.min(sw / cw, sh / ch);
  if (!(k > 0)) return null;
  const x = Math.round(cw * k), y = Math.round(ch * k), bw = x + (side ? EDGE + SIZE : 2 * EDGE), bh = y + (side ? 2 * EDGE : EDGE + SIZE);
  const l = Math.round((w - bw) / 2), t = Math.round((h - bh) / 2);
  return { body: [l, t, bw, bh], screen: [l + EDGE, t + EDGE, x, y], bar: side ? [l + EDGE + x, t + EDGE, SIZE, y] : [l + EDGE, t + EDGE + y, x, SIZE] };
}

/** The bar of `canvas` for `input` (loadAndroid's); `full` leaves full screen. The answer takes it away. */
export function phoneBar(canvas, input, full = null) {
  const stage = canvas.parentElement, doc = canvas.ownerDocument, bar = doc.createElement('div'), css = doc.createElement('style');
  css.textContent = CSS; bar.className = 'navbar'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'The phone\'s buttons');
  bar.innerHTML = `<button type="button" title="Back (Esc)" aria-label="Back">${ICONS.back}</button><div class="level" title="How the phone leans: drag it, or use the arrow keys" hidden><i></i></div>
    <div class="end"><button type="button" title="Leave full screen (Alt+Enter)" aria-label="Leave full screen" hidden>${ICONS.full}</button><button type="button" title="Menu (F1)" aria-label="Menu">${ICONS.menu}</button></div>`;
  const body = doc.createElement('div'); body.className = 'phone'; body.hidden = true;
  const [back, wide, menu] = bar.querySelectorAll('button'), level = bar.querySelector('.level'), dot = level.firstElementChild;
  bar.addEventListener('mousedown', (e) => e.preventDefault());               // the keyboard stays the canvas's: a press here takes no focus
  bar.addEventListener('contextmenu', (e) => e.preventDefault());
  const press = (b, down, up) => {
    b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); b.classList.add('down'); down(); });
    for (const end of ['pointerup', 'pointercancel']) b.addEventListener(end, () => { b.classList.remove('down'); up(); });
  };
  for (const [b, scan] of [[back, BACK], [menu, MENU]]) {
    const down = () => input.key(true, scan, false), up = () => input.key(false, scan, false);
    press(b, down, up); b.addEventListener('click', (e) => { if (e.detail === 0) { down(); up(); } });     // from the keyboard, or a screen reader
  }
  press(wide, () => {}, () => {}); wide.addEventListener('click', () => full && full());
  let held = null; const lean = (e) => input.lean(leanAt(level.getBoundingClientRect(), e.clientX, e.clientY)), let_go = (e) => { if (e.pointerId === held) { held = null; input.lean(null); } };
  level.addEventListener('pointerdown', (e) => { held = e.pointerId; level.setPointerCapture(held); lean(e); });
  level.addEventListener('pointermove', (e) => { if (e.pointerId === held) lean(e); });
  level.addEventListener('pointerup', let_go); level.addEventListener('pointercancel', let_go);
  // In full screen the page's own button is out of sight, and a phone has no Esc: the way out is here, then only.
  const box = (e, [l, t, w, h]) => Object.assign(e.style, { left: `${l}px`, top: `${t}px`, width: `${w}px`, height: `${h}px`, right: 'auto', bottom: 'auto' });
  let drawn = '';
  const place = () => {
    const whole = doc.fullscreenElement === stage || doc.webkitFullscreenElement === stage || stage.classList.contains('filled');
    wide.hidden = !full || !whole;
    // In a phone's body the bar goes where the phone's own is: on the right of a screen wider than tall.
    const f = whole ? null : phoneFrame(stage.clientWidth, stage.clientHeight, canvas.width, canvas.height, canvas.width > canvas.height);
    const side = f ? canvas.width > canvas.height : beside(stage.clientWidth, stage.clientHeight), s = canvas.style; bar.classList.toggle('side', side);
    drawn = `${canvas.width}x${canvas.height}`; body.hidden = !f; bar.classList.toggle('framed', !!f); stage.style.background = f ? 'transparent' : '';
    if (f) { box(body, f.body); box(canvas, f.screen); box(bar, f.bar); return; }
    for (const k of ['left', 'top', 'width', 'height', 'right', 'bottom']) bar.style[k] = '';
    s.top = s.left = '0'; s.right = s.bottom = 'auto';
    s.width = side ? `calc(100% - ${SIZE}px - env(safe-area-inset-right,0px))` : '100%'; s.height = side ? '100%' : `calc(100% - ${SIZE}px - env(safe-area-inset-bottom,0px))`;
  };
  // Full screen on a phone: turned the way the game is drawn, where the browser lets a page ask.
  const turn = () => { place(); const o = globalThis.screen && screen.orientation; if (doc.fullscreenElement === stage && o && o.lock) Promise.resolve().then(() => o.lock(canvas.width >= canvas.height ? 'landscape' : 'portrait')).catch(() => {}); };
  doc.addEventListener('fullscreenchange', turn);
  stage.insertBefore(body, canvas);                                    // the body under the screen
  stage.append(css, bar); place(); const watch = new ResizeObserver(place); watch.observe(stage);
  return {
    /** Called at each picture of the page. */
    show() {
      if (drawn !== `${canvas.width}x${canvas.height}`) place();               // the game's screen turned, or sized anew
      const t = input.tilt(); level.hidden = !t; if (!t) return;
      const side = bar.classList.contains('side'); dot.style.transform = `translate(${t[0] * (side ? 12 : level.clientWidth / 2 - 12)}px,${t[1] * (side ? 12 : 5)}px)`;
    },
    remove() { watch.disconnect(); doc.removeEventListener('fullscreenchange', turn); bar.remove(); body.remove(); css.remove(); stage.style.background = ''; for (const k of ['top', 'left', 'right', 'bottom', 'width', 'height']) canvas.style[k] = ''; },
  };
}
