// goals/digger.mjs -- what tools/recomp/search.mjs needs to know of Digger (Windmill Software, 1983, CGA),
// found by experiment (memory compared under known keys, checked on the picture). Linear addresses
// (the program is loaded where MIRAGE's DOS puts it, the same each run):
//
//   14F8E  the digger's x (pixels, word)      14F90  its y (word)
//   15F90  the men (lives, the one playing included)      15F92  the level (1 first)
//   15076  the score (word)
//   14FC8  the emeralds: 10 rows of 15 bytes, nonzero where one is (the digger's grid: x = 12 + 20 *
//          column, y = 18 + 18 * row)
//   20F64  the game's count of them, made again as it goes (it reads 0 at some frame points, and
//          otherwise while a man is lost): the field is counted instead
//   1505D  1 while the digger is alive, 0 from the moment it is caught (the men drop some 4 million
//          instructions later, after its grave): lost at once, or the search files doomed states.
// The last emerald eaten, the level's tune plays some 11 million instructions with no frame point,
// and the next level comes: the win, confirmed 4 million instructions on (no man lost by then; the
// alive flag reads 0 on the next level, so it counts as a loss on the first level only).
//
// Keys: its own INT 9 keeps a table of the keys held -- the arrows move while held, F1 fires. A key
// leaves the title for level 1; the digger moves some 900,000 instructions later.
// The level's end points INT 8 at its tune's handler and waits on its ticks: modelled since the
// translation takes the timer handler the game last pointed INT 8 at (oracle.mjs), as it does from
// its start (its sound).
export default {
  name: 'digger',
  boot: [{ at: 5000000, key: 'right', hold: 300000 }],
  readyAt: 5800000,
  // held for the whole step (its INT 9's table of the keys held), about ten of its turns
  actions: [{ key: 'right' }, { key: 'left' }, { key: 'up' }, { key: 'down' }, { key: 'f1', step: 100000 }, null],
  step: 200000,
  repeat: 1,
  hold: 190000,
  async observe(read) {
    const p = await read(0x14f8e, 4), men = (await read(0x15f90, 1))[0], score = (await read(0x15076, 2)).readUInt16LE(0);
    const field = await read(0x14fc8, 150);
    let left = 0;
    for (const b of field) if (b) left++;
    const alive = (await read(0x1505d, 1))[0] === 1;
    const x = p.readUInt16LE(0), y = p.readUInt16LE(2), cx = (x - 12) / 20, cy = (y - 18) / 18;
    let near = 99;   // grid steps to the nearest emerald
    for (let k = 0; k < 150; k++) if (field[k]) near = Math.min(near, Math.abs((k % 15) - cx) + Math.abs(Math.floor(k / 15) - cy));
    const level = (await read(0x15f92, 1))[0];
    return { x, y, men, score, left, alive, level, near: Math.round(near) };
  },
  /** The cell: the level, the digger's square on its 20 by 18 grid, the emeralds left. */
  cell: (o) => `${o.level}:${Math.round(o.x / 20)},${Math.round(o.y / 18)}:${o.left}`,
  // gentle: an emerald more weighs about twice, or the search keeps to the few cells nearest the goal
  progress: (o, o0) => (o0.left - o.left) * 12 + Math.max(0, 10 - o.near),
  lost: (o, o0) => (!o.alive && o.level === o0.level) || o.men < o0.men,
  won: (o, o0) => o.level > o0.level,
  confirm: 4000000,
};
