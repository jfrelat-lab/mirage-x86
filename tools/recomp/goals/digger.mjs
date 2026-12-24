// goals/digger.mjs -- what tools/recomp/search.mjs needs to know of Digger (Windmill Software, 1983, CGA),
// found by experiment (memory compared under known keys, checked on the picture). Linear addresses
// (the program is loaded where MIRAGE's DOS puts it, the same each run):
//
//   14F8E  the digger's x (pixels, word)      14F90  its y (word)
//   15F90  the men (lives, the one playing included)      15076  the score (word)
//   20F64  the emeralds left on the level (it reads otherwise while a man is lost)
//   1505D  1 while the digger is alive, 0 from the moment it is caught (the men drop some 4 million
//          instructions later, after its grave): lost at once, or the search files doomed states.
// A win is confirmed 4 million instructions on as well.
//
// Keys: its own INT 9 keeps a table of the keys held -- the arrows move while held, F1 fires. A key
// leaves the title for level 1; the digger moves some 900,000 instructions later.
// The last emerald is not reached as a win yet: the level's end points INT 8 at its tune's handler and
// waits on its ticks, which a translation from a profile that never got there does not deliver (nor
// the oracle): the run has no frame point after, and the search ends it as stuck.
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
    const left = (await read(0x20f64, 1))[0];
    const alive = (await read(0x1505d, 1))[0] === 1;
    return { x: p.readUInt16LE(0), y: p.readUInt16LE(2), men, score, left, alive };
  },
  /** The cell: the digger's square on its 20 by 18 grid, the emeralds left. */
  cell: (o) => `${Math.round(o.x / 20)},${Math.round(o.y / 18)}:${o.left}`,
  // gentle: an emerald more weighs about twice, or the search keeps to the few cells nearest the goal
  progress: (o, o0) => (o0.left - o.left) * 12,
  lost: (o, o0) => !o.alive || o.men < o0.men,
  won: (o, o0) => o.left === 0,
  confirm: 4000000,
};
