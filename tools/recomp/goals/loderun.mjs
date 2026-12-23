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
//
// Keys (its table at DS:E88F, keyboard mode): the arrows move -- the runner keeps going until another
// key or a wall -- and F2/F1 dig to the right/left. A key read between two of its steps is lost. From the
// snapshot (its attract mode), any key at 1,050,000 leaves the demo for level 1, which then waits for
// a key: the first one starts the level, and moves.
const DS = 0x8140, W = 26, H = 16;

/** Moves on the map, roughly the game's: along a floor, a rope or a ladder; up a ladder; down where
 *  nothing solid is under; falling where nothing holds; through a brick dug beside and under (a hole
 *  dug, then stepped in; the brick beside too, if it is one). The distance (in moves) to the nearest cell `goal` accepts, or 99. */
function distance(map, x0, y0, goal, ladder6) {
  const at = (x, y) => (x < 0 || x >= W || y < 0 || y >= H ? 2 : map[x * H + y]);
  const solid = (c) => c === 1 || c === 2;
  const ladder = (c) => c === 3 || (ladder6 && c === 6);
  const holds = (x, y) => ladder(at(x, y)) || at(x, y) === 4 || y === H - 1 || solid(at(x, y + 1)) || ladder(at(x, y + 1));
  const seen = new Int16Array(W * H).fill(-1), q = [[x0, y0]];
  seen[x0 * H + y0] = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i], d = seen[x * H + y];
    if (goal(x, y)) return d;
    const next = [];
    if (!holds(x, y)) next.push([x, y + 1]);
    else {
      next.push([x - 1, y], [x + 1, y]);
      if (ladder(at(x, y)) && !solid(at(x, y - 1))) next.push([x, y - 1]);
      if (!solid(at(x, y + 1))) next.push([x, y + 1]);
      for (const u of [x - 1, x + 1]) if (at(u, y + 1) === 1 && at(u, y) !== 2 && !ladder(at(u, y))) next.push([u, y + 1, 1]);   // (a brick beside dug first)
    }
    for (const [u, v, dug] of next) if (u >= 0 && u < W && v >= 0 && v < H && (dug || !solid(at(u, v))) && seen[u * H + v] < 0) { seen[u * H + v] = d + 1; q.push([u, v]); }
  }
  return 99;
}

export default {
  name: 'loderun',
  // to level 1, waiting for its first key
  boot: [{ at: 1050000, key: 'j', hold: 50000 }],
  readyAt: 2400000,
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
      const map = await read(DS + 0x85a7, W * H);
      o.dist = o.gold ? distance(map, o.x, o.y, (x, y) => map[x * H + y] === 7, false) : (o.y === 0 ? 0 : distance(map, o.x, o.y, (x, y) => y === 0, true));
    }
    return o;
  },
  /** The archive's cell: where he is, on which level, with how much gold left. */
  cell: (o) => `${o.level}:${o.x},${o.y}:${o.gold}`,
  /** Progress: levels done, then gold taken, then nearness (moves on the map) to the next gold, or once
   *  all is taken to the top row, the level's way out. */
  progress: (o, o0) => (o.level !== o0.level) * 10000 + Math.max(0, o0.gold - o.gold) * 100 + (o.gold === 0 ? 100 : 0) + (99 - (o.dist ?? 99)),
  lost: (o, o0) => o.men < o0.men,
  won: (o, o0) => o.level !== o0.level && o.men >= o0.men,
};
