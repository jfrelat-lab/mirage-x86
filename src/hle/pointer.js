// pointer.js — the page's pointer as an X program's server has it (src/hle/x11.js): where it is over the
// window, how far it moved while locked, and which buttons are down.
//
// PRISM's x11.js reads the buttons as a level and makes the events of its changes. A tap's press and
// release reach the page a few milliseconds apart, often between two reads, and neither was seen: so each
// change waits its turn, taken by a read and shown for HOLD seconds at least before the next (a
// program that polls XQueryPointer once a frame sees it too).
const HOLD = 0.04;

/** `clock`: seconds, the machine's. The page sets x, y, dx and dy and calls button(mask); `source` is x11.js's `mouse`. */
export function xPointer(clock) {
  const changes = [];
  let shown = 0, since = -Infinity;
  const p = {
    x: 0, y: 0, dx: 0, dy: 0, buttons: 0,
    button(mask) { if (mask !== p.buttons) { p.buttons = mask; changes.push(mask); } },
    /** A change still to be read: the page wakes a program that waits for its events. */
    pending: () => changes.length > 0,
    source: {
      state() {
        const now = clock();
        if (changes.length && now - since >= HOLD) { shown = changes.shift(); since = now; }
        return shown;
      },
      take: () => { const d = { dx: p.dx, dy: p.dy }; p.dx = p.dy = 0; return d; },
      position: () => ({ x: p.x, y: p.y }),
    },
  };
  return p;
}
