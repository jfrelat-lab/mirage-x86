// goals/minisrch.mjs -- the observer of minisrch.asm (committed): its state at 7000:0000, as it copies it.
export default {
  name: 'minisrch',
  boot: [],
  readyAt: 100000,
  actions: [{ key: 'right' }, { key: 'left' }, { key: 'up' }, { key: 'down' }],
  step: 30000,
  repeat: 1,
  hold: 5000,
  async observe(read) {
    const b = await read(0x70000, 6);
    return { x: b[0], y: b[1], dead: b[2], won: b[3], count: b[4] | (b[5] << 8) };
  },
  cell: (o) => `${o.x},${o.y}`,
  progress: (o) => o.x,
  lost: (o) => o.dead !== 0,
  won: (o) => o.won !== 0,
};
