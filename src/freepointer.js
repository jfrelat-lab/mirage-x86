// freepointer.js — the visitor's pointer, free over the screen, for a guest whose mouse only says how far it moved.
//
// An X server reads a serial mouse: moves, not places. Captured (pointer lock) that is what the page has to give, but
// a desktop -- GIMP's windows -- wants the pointer where the visitor's is. So the guest's pointer is driven there: into
// the screen's top left corner first, where it stops whatever it was, then by moves whose sum is known. X speeds up a
// move of 4 or more (its default, xset m 2/1 4), which would lose the count: none is over 3.
//
// `machine.pointer: "free"` asks for it, for an image whose program does not move the pointer itself.

/**
 * `send(dx, dy, buttons)`: the guest's mouse; `room()`: how many moves it takes now (it reads at its own pace);
 * `size()`: the screen's [width, height]. `at(x, y)` and `button(buttons)` are the visitor's; `pump()` sends what the
 * guest has room for, and is called as time passes. `home()`: the count is not to be trusted, begin at the corner again.
 */
export function freePointer({ send, room, size }) {
  let x = 0, y = 0, known = false, held = 0;
  const todo = [];                                                        // { x, y } and { buttons }, in their order
  const last = () => todo[todo.length - 1];
  const pump = () => {
    let n = room();
    while (todo.length && n > 0) {
      const t = todo[0];
      if (t.buttons !== undefined) { held = t.buttons; send(0, 0, held); todo.shift(); n--; continue; }
      const [w, h] = size();
      if (!known) { send(-2 * w, -2 * h, held); x = y = 0; known = true; n -= 32; continue; }   // 32: the packets of 127 it is cut in
      const X = Math.max(0, Math.min(w - 1, t.x)), Y = Math.max(0, Math.min(h - 1, t.y));
      if (x === X && y === Y) { todo.shift(); continue; }
      const ax = Math.abs(X - x), ay = Math.abs(Y - y);
      const sx = Math.min(ax, ay ? (ax > ay ? 2 : 1) : 3), sy = Math.min(ay, 3 - sx);
      const dx = Math.sign(X - x) * sx, dy = Math.sign(Y - y) * sy;
      send(dx, dy, held); x += dx; y += dy; n--;
    }
  };
  return {
    pump,
    at: (X, Y) => { const l = last(); if (l && l.buttons === undefined && !held) { l.x = X; l.y = Y; } else todo.push({ x: X, y: Y }); pump(); },
    button: (b) => { todo.push({ buttons: b }); pump(); },
    home: () => { known = false; },
  };
}
