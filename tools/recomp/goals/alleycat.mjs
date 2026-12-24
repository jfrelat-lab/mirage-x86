// goals/alleycat.mjs -- what tools/recomp/search.mjs needs to know of Alley Cat (Synapse, 1984, CGA),
// found by experiment (memory compared under known keys, checked on the picture). Linear addresses:
//
//   88B9  the cat's x (pixels, word)       88BB  its y (pixels: 180 on the ground, lower is higher)
//   A2C0  the cats left (the one playing included)
//
// Boot: space, N, K (keyboard), space; the cat walks with the arrows, jumps with up. A cat caught is
// counted some 6 million instructions later, hence `confirm`.
// The stretch: up from the alley to the top clothesline without losing a cat.
export default {
  name: 'alleycat',
  boot: [
    { at: 4000000, key: 'space', hold: 300000 }, { at: 6000000, key: 'n', hold: 300000 },
    { at: 8000000, key: 'k', hold: 300000 }, { at: 10000000, key: 'space', hold: 300000 },
  ],
  readyAt: 12000000,
  actions: [{ key: 'right' }, { key: 'left' }, { key: 'up' }, { key: 'down' }, null],
  step: 500000,
  repeat: 1,
  hold: 450000,
  async observe(read) {
    const p = await read(0x88b9, 3), cats = (await read(0xa2c0, 1))[0];
    return { x: p.readUInt16LE(0), y: p[2], cats };
  },
  cell: (o) => `${Math.round(o.x / 16)},${Math.round(o.y / 8)}`,
  progress: (o) => 180 - o.y,
  lost: (o, o0) => o.cats < o0.cats,
  won: (o) => o.y < 30,
  confirm: 8000000,
};
