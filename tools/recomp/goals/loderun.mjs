// goals/loderun.mjs -- what tools/recomp/search.mjs needs to know of Lode Runner (Broderbund, 1983, the
// IBM PC's CGA version), found by experiment (memory compared under known keys, checked on the picture).
// The program is a .COM loaded at segment 0814h: its data at DS:xxxx is linear 8140h + xxxx.
//
//   DS:8975  the runner's column (0..25), word      DS:8977  his row (0..15), word
//   DS:8979  the guards' columns, five words (FFFFh: none)    DS:8983  their rows, five words
//   DS:898F  guards on the level  DS:8991  gold left, word  (no level number found: DS:898D stays 1 on
//            level 2; a level done is told by the level as loaded changing, the men not fewer)
//   DS:899B  the score, word      DS:C7FB  the men left (lives), byte
//   DS:85A7  the level as it is (DS:8747: as loaded): 26 columns of 16 rows, a byte a cell, column by column -- 0 empty,
//          1 brick, 2 solid, 3 ladder, 4 rope, 5 trap, 6 the ladder that appears with the last gold,
//          7 gold, 8 a guard, 9 the runner (where they start)
//   DS:C5E1  the same with the actors on it (8, 9) and the bricks dug open (0)
//
// Keys (its table at DS:E88F, keyboard mode): the arrows move -- the runner keeps going until another
// key or a wall -- and F2/F1 dig to the right/left. A key read between two of its steps is lost. From the
// snapshot (its attract mode), any key at 1,050,000 leaves the demo for level 1, which then waits for
// a key: the first one starts the level, and moves.
const DS = 0x8140, W = 26, H = 16;

/** Moves on the map, roughly the game's: along a floor, a rope or a ladder; up a ladder; down where
 *  nothing solid is under; falling where nothing holds; through a brick dug beside and under (a hole
 *  dug, then stepped in: 4 moves; the brick beside first, if it is one: 4 more). The cost to the
 *  nearest cell `goal` accepts, or 99 -- a hole already dug costs a move, so digging it is progress. */
function distance(map, x0, y0, goal, ladder6) {
  const at = (x, y) => (x < 0 || x >= W || y < 0 || y >= H ? 2 : map[x * H + y]);
  const solid = (c) => c === 1 || c === 2;
  const ladder = (c) => c === 3 || (ladder6 && c === 6);
  const holds = (x, y) => ladder(at(x, y)) || at(x, y) === 4 || y === H - 1 || solid(at(x, y + 1)) || ladder(at(x, y + 1));
  const cost = new Int16Array(W * H).fill(999), done = new Uint8Array(W * H);
  cost[x0 * H + y0] = 0;
  for (;;) {
    let k = -1;
    for (let i = 0; i < W * H; i++) if (!done[i] && cost[i] < 999 && (k < 0 || cost[i] < cost[k])) k = i;
    if (k < 0) return 99;
    done[k] = 1;
    const x = k >> 4, y = k & 15, d = cost[k];
    if (goal(x, y)) return Math.min(d, 99);
    const next = [];
    if (!holds(x, y)) next.push([x, y + 1, 1]);
    else {
      next.push([x - 1, y, 1], [x + 1, y, 1]);
      if (ladder(at(x, y)) && !solid(at(x, y - 1))) next.push([x, y - 1, 1]);
      if (!solid(at(x, y + 1))) next.push([x, y + 1, 1]);
      for (const u of [x - 1, x + 1]) if (at(u, y + 1) === 1 && at(u, y) !== 2 && !ladder(at(u, y))) next.push([u, y + 1, at(u, y) === 1 ? 8 : 4, true]);
    }
    for (const [u, v, c, dug] of next) {
      if (u < 0 || u >= W || v < 0 || v >= H || (!dug && solid(at(u, v)))) continue;
      const n = u * H + v;
      if (d + c < cost[n]) cost[n] = d + c;
    }
  }
}

/** The moves without digging, from (x0, y0): for every cell reached, the first move toward it (a key,
 *  or null: falling, no key) -- a breadth-first search on the map as it is (the bricks dug open). */
function routes(map, x0, y0, ladder6) {
  const at = (x, y) => (x < 0 || x >= W || y < 0 || y >= H ? 2 : map[x * H + y]);
  const solid = (c) => c === 1 || c === 2;
  const ladder = (c) => c === 3 || (ladder6 && c === 6);
  const holds = (x, y) => ladder(at(x, y)) || at(x, y) === 4 || y === H - 1 || solid(at(x, y + 1)) || ladder(at(x, y + 1));
  const first = new Map([[x0 * H + y0, 'here']]), q = [[x0, y0]];
  while (q.length) {
    const [x, y] = q.shift(), f = first.get(x * H + y);
    const next = [];
    if (!holds(x, y)) next.push([x, y + 1, null]);
    else {
      next.push([x - 1, y, 'left'], [x + 1, y, 'right']);
      if (ladder(at(x, y)) && !solid(at(x, y - 1))) next.push([x, y - 1, 'up']);
      if (!solid(at(x, y + 1))) next.push([x, y + 1, 'down']);
    }
    for (const [u, v, key] of next) {
      if (u < 0 || u >= W || v < 0 || v >= H || solid(at(u, v)) || first.has(u * H + v)) continue;
      first.set(u * H + v, f === 'here' ? key : f);
      q.push([u, v]);
    }
  }
  return first;
}

// The game's times, in instructions, read in its memory (DS:C5E1 sampled every 10,000): a dig key to
// the brick open about 780,000; the hole open about 9,100,000 before it fills again. A cell walked or
// fallen: about 30,000 (two a 60,000 step).
const DIG = 800000, OPEN = 9000000, MOVE = 30000;

/** A dig plan on a model of the rules, guards left out: a state is the runner's cell, the time, and
 *  the holes open with the time each closes; a move is a cell walked, climbed or fallen, or a dig
 *  left or right (the brick under the cell beside, that cell empty). Cheapest in time first, to the
 *  first cell `goal` accepts; the actions there ('left', 'right', 'up', 'down', 'f1', 'f2', null for
 *  a fall), or null when none is found in `budget` states. Several holes open at once make the
 *  staircase down through bricks a single dig cannot. A* on time, digs only toward a goal. */
export function plan(map, holes, x0, y0, goal, ladder6, budget = 30000) {
  const brick = (k) => map[k] === 1;
  const ladder = (c) => c === 3 || (ladder6 && c === 6);
  const open0 = new Map(holes.map((k) => [k, OPEN / 2]));   // (a hole seen open: its age unknown, half its time left)
  const start = { x: x0, y: y0, t: 0, open: open0, path: [] };
  const key = (s) => `${s.x},${s.y}:${[...s.open.keys()].sort((a, b) => a - b).join('.')}`;
  // A*: time spent, and a bound on what is left -- the nearest goal cell's distance in cells, walked
  const goals = [];
  for (let k = 0; k < W * H; k++) if (goal(k >> 4, k & 15)) goals.push(k);
  const h = (x, y) => { let d = 99; for (const k of goals) d = Math.min(d, Math.abs((k >> 4) - x) + Math.abs((k & 15) - y)); return d * MOVE; };
  // (a dig only toward a goal: the brick not below it, at most 6 columns aside -- digs anywhere would
  // multiply the states past any budget)
  const near = (u, v) => goals.some((k) => (k & 15) >= v && Math.abs((k >> 4) - u) <= 6);
  const heap = [], f = (s) => s.t + s.h;
  const push = (s) => { s.h = h(s.x, s.y); heap.push(s); for (let i = heap.length - 1; i > 0; ) { const j = (i - 1) >> 1; if (f(heap[j]) <= f(heap[i])) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && f(heap[l]) < f(heap[m])) m = l; if (r < heap.length && f(heap[r]) < f(heap[m])) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; }
    }
    return top;
  };
  const seen = new Map([[key(start), 0]]);
  push(start);
  for (let n = 0; heap.length && n < budget; n++) {
    const s = pop();
    if (goal(s.x, s.y)) return s.path;
    const isOpen = (k, t) => (s.open.get(k) ?? -1) > t;
    const at = (x, y, t) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return 2;
      const k = x * H + y;
      return brick(k) && isOpen(k, t) ? 0 : map[k];
    };
    const solid = (c) => c === 1 || c === 2;
    const holds = ladder(at(s.x, s.y, s.t)) || at(s.x, s.y, s.t) === 4 || s.y === H - 1 || solid(at(s.x, s.y + 1, s.t)) || ladder(at(s.x, s.y + 1, s.t));
    const next = [];
    if (!holds) next.push([s.x, s.y + 1, null, MOVE]);
    else {
      next.push([s.x - 1, s.y, 'left', MOVE], [s.x + 1, s.y, 'right', MOVE]);
      if (ladder(at(s.x, s.y, s.t)) && !solid(at(s.x, s.y - 1, s.t))) next.push([s.x, s.y - 1, 'up', MOVE]);
      if (!solid(at(s.x, s.y + 1, s.t))) next.push([s.x, s.y + 1, 'down', MOVE]);
      for (const [dx, k] of [[-1, 'f1'], [1, 'f2']]) {
        const u = s.x + dx, v = s.y + 1, c = at(u, s.y, s.t);
        if (u >= 0 && u < W && v < H && near(u, v) && at(u, v, s.t) === 1 && map[u * H + v] === 1 && (c === 0 || c === 7)) next.push([s.x, s.y, k, DIG, u * H + v]);
      }
    }
    for (const [u, v, act, dt, dug] of next) {
      const t = s.t + dt;
      if (u < 0 || u >= W || v < 0 || v >= H || solid(at(u, v, t))) continue;
      const open = new Map([...s.open].filter(([, end]) => end > t));
      if (dug !== undefined) open.set(dug, t + OPEN);
      if (open.size > 6) continue;
      const ns = { x: u, y: v, t, open, path: [...s.path, act] }, kk = key(ns);
      if ((seen.get(kk) ?? Infinity) <= t) continue;
      seen.set(kk, t);
      push(ns);
    }
  }
  return null;
}

export default {
  name: 'loderun',
  // to level 1, waiting for its first key
  boot: [{ at: 1050000, key: 'j', hold: 50000 }],
  readyAt: 2400000,
  // (a dig lasts about 900,000 instructions, the runner still; digs as actions of that length were
  // tried on level 2 and searched slower, so the digs here last a step like the rest)
  actions: [{ key: 'right' }, { key: 'left' }, { key: 'up' }, { key: 'down' }, { key: 'f2' }, { key: 'f1' }, null],
  step: 60000,          // instructions an action lasts: about two cells' walk
  repeat: 6,            // its key pressed that many times: the game takes a key only at some of its polls
  hold: 4000,
  async observe(read) {
    const v = await read(DS + 0x8975, 0x28), men = (await read(DS + 0xc7fb, 1))[0];
    const w = (o) => v[o - 0x8975] | (v[o - 0x8975 + 1] << 8);
    const guards = [];
    for (let i = 0; i < 5; i++) if (w(0x8979 + 2 * i) !== 0xffff) guards.push([w(0x8979 + 2 * i), w(0x8983 + 2 * i)]);
    const loaded = await read(DS + 0x8747, W * H);
    let h = 0;
    for (const b of loaded) h = (Math.imul(h, 31) + b) >>> 0;
    const o = { x: w(0x8975), y: w(0x8977), guards, level: h.toString(36), gold: w(0x8991), score: w(0x899b), men };
    if (o.x < W && o.y < H) {
      const map = await read(DS + 0x85a7, W * H), live = await read(DS + 0xc5e1, W * H);
      o.holes = [];   // bricks dug: open (0) in the map with the actors, a brick in the level's
      o.base = Uint8Array.from(map);   // (the bricks as bricks, the holes in o.holes: the dig plan's)
      for (let k = 0; k < W * H; k++) if (map[k] === 1 && live[k] === 0) { o.holes.push(k); map[k] = 0; }
      o.map = map;
      o.dist = o.gold ? distance(map, o.x, o.y, (x, y) => map[x * H + y] === 7, false) : (o.y === 0 ? 0 : distance(map, o.x, o.y, (x, y) => y === 0, true));
    }
    return o;
  },
  /** The archive's cell: where he is, on which level, with how much gold left, which bricks are dug. */
  cell: (o) => `${o.level}:${o.x},${o.y}:${o.gold}:${(o.holes ?? []).join('.')}`,
  /** Progress: levels done, then gold taken, then nearness (moves on the map) to the next gold, or once
   *  all is taken to the top row, the level's way out. */
  progress: (o, o0) => (o.level !== o0.level) * 10000 + Math.max(0, o0.gold - o.gold) * 100 + (o.gold === 0 ? 100 : 0) + (99 - (o.dist ?? 99)),
  lost: (o, o0) => o.men < o0.men,
  /** MACRO-MOVES (search.mjs): go to a gold, to the top row once the gold is all taken, to a few other
   *  cells he can reach (seeded); dig left or right where a brick is under the cell beside; follow the
   *  dig plan (plan()) to the nearest gold or the way out, made again at every step. */
  macros(o, r) {
    if (!o.map) return [];
    const reach = routes(o.map, o.x, o.y, o.gold === 0), out = [];
    const at = (x, y) => (x < 0 || x >= W || y < 0 || y >= H ? 2 : o.map[x * H + y]);
    const cells = [...reach.keys()].filter((k) => k !== o.x * H + o.y);
    for (const k of cells) if (o.map[k] === 7 || (o.gold === 0 && (k & 15) === 0)) out.push({ name: `go${k >> 4},${k & 15}`, x: k >> 4, y: k & 15 });
    for (let i = 0; i < 6 && cells.length; i++) { const k = cells[Math.floor(r() * cells.length)]; out.push({ name: `go${k >> 4},${k & 15}`, x: k >> 4, y: k & 15 }); }
    // the next gold (or the way out) by the dig plan: the cells a walk does not reach
    out.push({ name: 'plan', plan: true, steps: 80 });
    for (const [dx, key] of [[-1, 'f1'], [1, 'f2']]) {
      const c = at(o.x + dx, o.y);
      if (at(o.x + dx, o.y + 1) === 1 && c !== 1 && c !== 2 && c !== 3) out.push({ name: `dig${key}`, dig: key });
    }
    return out;
  },
  /** A macro's next action: the first move of the way to its cell, planned again each step. */
  steer(o, mac, k) {
    if (mac.dig) return k === 0 ? { key: mac.dig, step: 450000 } : null;
    if (mac.plan) {
      if (!o.base) return null;
      const ladder6 = o.gold === 0, goal = ladder6 ? (x, y) => y === 0 : (x, y) => o.base[x * H + y] === 7;
      const p = plan(o.base, o.holes ?? [], o.x, o.y, goal, ladder6);
      if (!p || !p.length) return p ? null : false;
      const a = p[0];
      // (a cell's walk at a time, the key pressed thrice in it: one read between two polls is lost)
      return a === null ? { step: MOVE } : a === 'f1' || a === 'f2' ? { key: a, step: DIG } : { key: a, step: MOVE, repeat: 3 };
    }
    if (!o.map || (o.x === mac.x && o.y === mac.y)) return null;
    const f = routes(o.map, o.x, o.y, o.gold === 0).get(mac.x * H + mac.y);
    if (f === undefined) return false;
    return f === null ? {} : { key: f };   // (falling: no key, a step)
  },
  macroSteps: 30,
  won: (o, o0) => o.level !== o0.level && o.men >= o0.men,
};
