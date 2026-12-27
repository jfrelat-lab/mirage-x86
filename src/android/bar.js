/*
 * bar.js — Android's navigation bar for a game's screen, as Android 4 to 6 drew it for the games of the time: black,
 * 48 pixels, white outlines, a disc of light under the finger. Back at its start, the three dots of Menu at its end (a
 * phone with no Menu button showed them there to the games that knew one), and between, a
 * level that shows how the phone leans: dragged, it leans the phone; let go, the phone is held straight again. The
 * level shows only while the game listens to the accelerometer.
 *
 * Under the screen; on its right when the screen is wide and low, a phone held on its side, as Android moves it. It lies
 * inside the screen's own box (`stage`), the canvas shortened by it, so it stays in full screen, clear of a phone's notch.
 */
const BACK = 0x01, MENU = 0x3b, SIZE = 48, REACH = 90;     // Escape's and F1's scan codes (framework.js KEYCODES); a full lean, in pixels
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
.navbar [hidden]{display:none!important}`;
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONS = { back: icon('<path d="M18 4.5v15L5 12z"/>'), menu: icon('<g fill="#fff" stroke="none"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></g>'), full: icon('<path d="M9 5v4H5M19 9h-4V5M15 19v-4h4M5 15h4v4"/>') };

/** How far the phone leans when its level, whose box is `r`, is dragged to (x, y): -1 to 1 to the right, and towards you. */
export const leanAt = (r, x, y) => { const f = (v, reach) => Math.max(-1, Math.min(1, v / reach)); return [f(x - (r.left + r.width / 2), Math.max(REACH, r.width / 2)), f(y - (r.top + r.height / 2), REACH / 2)]; };
/** Beside the screen rather than under it: a box wide and low, where 48 pixels of height are dear. */
export const beside = (width, height) => height < 480 && width > height * 1.4;

/** The bar of `canvas` for `input` (loadAndroid's); `full` leaves full screen. The answer takes it away. */
export function phoneBar(canvas, input, full = null) {
  const stage = canvas.parentElement, doc = canvas.ownerDocument, bar = doc.createElement('div'), css = doc.createElement('style');
  css.textContent = CSS; bar.className = 'navbar'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'The phone\'s buttons');
  bar.innerHTML = `<button type="button" title="Back (Esc)" aria-label="Back">${ICONS.back}</button><div class="level" title="How the phone leans: drag it, or use the arrow keys" hidden><i></i></div>
    <div class="end"><button type="button" title="Leave full screen (Alt+Enter)" aria-label="Leave full screen" hidden>${ICONS.full}</button><button type="button" title="Menu (F1)" aria-label="Menu">${ICONS.menu}</button></div>`;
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
  const place = () => {
    wide.hidden = !full || !(doc.fullscreenElement === stage || doc.webkitFullscreenElement === stage || stage.classList.contains('filled'));
    const side = beside(stage.clientWidth, stage.clientHeight), s = canvas.style; bar.classList.toggle('side', side);
    s.top = s.left = '0'; s.right = s.bottom = 'auto';
    s.width = side ? `calc(100% - ${SIZE}px - env(safe-area-inset-right,0px))` : '100%'; s.height = side ? '100%' : `calc(100% - ${SIZE}px - env(safe-area-inset-bottom,0px))`;
  };
  // Full screen on a phone: turned the way the game is drawn, where the browser lets a page ask.
  const turn = () => { place(); const o = globalThis.screen && screen.orientation; if (doc.fullscreenElement === stage && o && o.lock) Promise.resolve().then(() => o.lock(canvas.width >= canvas.height ? 'landscape' : 'portrait')).catch(() => {}); };
  doc.addEventListener('fullscreenchange', turn);
  stage.append(css, bar); place(); const watch = new ResizeObserver(place); watch.observe(stage);
  return {
    /** Called at each picture of the page. */
    show() {
      const t = input.tilt(); level.hidden = !t; if (!t) return;
      const side = bar.classList.contains('side'); dot.style.transform = `translate(${t[0] * (side ? 12 : level.clientWidth / 2 - 12)}px,${t[1] * (side ? 12 : 5)}px)`;
    },
    remove() { watch.disconnect(); doc.removeEventListener('fullscreenchange', turn); bar.remove(); css.remove(); for (const k of ['top', 'left', 'right', 'bottom', 'width', 'height']) canvas.style[k] = ''; },
  };
}
