// cover.mjs -- the coverage loop: a program played level after level by search.mjs, each level's play
// joining the profile the next translation is made from. No interpreter behind the C: what MIRAGE's
// profile never ran is reached by play, profiled in MIRAGE, and translated.
//
//   node tools/recomp/cover.mjs <game> [--goal=<observer module>] [--levels=10] [--rounds=20000]
//                               [--tries=3] [--from=<keys.json> --ready=<count> --first=<its level>] [--dir=<where the plays go>]
//
// A LEVEL: the C translated from the profile of the chain so far (MIRAGE run with the chain's keys,
// to its end and beyond: the game's own limit, or the chain's end and 20 million more), built for the
// search; search.mjs's goExplore plays from the state the chain ends in until the goal's `won` (the
// next level). The won play is the chain from then on.
// A PATH THE C DOES NOT KNOW: a run of the search that stops on code or an indirect target MIRAGE's
// profile never took (the C's exit 6, the address named) is kept; a level not won is tried again
// after those runs' plays are profiled in MIRAGE too and their code merged into the translation's.
// Up to `tries` searches a level (other seeds), then the loop stops and says why.
// It stops as well after `levels` levels, or when two levels running bring no code the profile had
// not run: that is a result too.
//
// For each level: rounds and seconds, the goal's observation at the win, the instruction count at
// its end, the instructions translated, and those a run has covered (profiled) before and after.
// The chain is written to <dir>/chain.json, each level's play to <dir>/level<N>.json; the whole
// chain is to be held to MIRAGE frame by frame after (game.mjs <game> --keys=<dir>/chain.json).
import { writeFileSync, readFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { HERE, expandKeys } from './common.mjs';
import { prepareGame, buildGameNative, GAMES } from './game.mjs';
import { Machine, goExplore } from './search.mjs';

const NEW_PATH = /a target MIRAGE was not seen to take|never run|did not take in the profile/;

const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const name = args.find((a) => !a.startsWith('--'));
if (!GAMES[name]) { console.error(`no game ${name}`); process.exit(2); }
const goal = (await import(opt('goal', join(HERE, 'goals', `${name}.mjs`)))).default;
const dir = opt('dir', join(HERE, 'out', `${name}-cover`));
mkdirSync(dir, { recursive: true });
const LEVELS = +opt('levels', 10), FIRST = +opt('first', 1), ROUNDS = +opt('rounds', 20000), TRIES = +opt('tries', 3);
const log = (x) => console.error(JSON.stringify(x));

let chain = opt('from') ? JSON.parse(readFileSync(opt('from'), 'utf8')) : goal.boot;
let ready = opt('from') ? +opt('ready') : goal.readyAt;
const lastAt = (script) => script.reduce((a, k) => Math.max(a, k.at + (k.hold ?? 0)), 0);

/** The profile of a script: MIRAGE run with its keys, past its end. */
const profileOf = async (script, tag, end) => {
  writeFileSync(join(dir, `${tag}.json`), JSON.stringify(script));
  return prepareGame(name, { keys: expandKeys(script), keysName: `cover-${tag}`, limit: Math.max(GAMES[name].limit, end + 20e6) });
};
const ipsOf = (p) => new Set(p.profile.ipsAfter ?? p.profile.ips);
/** Another run's profile merged into a translation's: its code run, its indirect targets. */
const merge = (prep, extra) => {
  const k = prep.profile.ipsAfter ? 'ipsAfter' : 'ips';
  prep.profile[k] = [...new Set([...prep.profile[k], ...(extra.profile.ipsAfter ?? extra.profile.ips)])].sort((x, y) => x - y);
  for (const [a, ts] of Object.entries(extra.profile.ind)) prep.profile.ind[a] = [...new Set([...(prep.profile.ind[a] ?? []), ...ts])].sort((x, y) => x - y);
};

const levels = [];
let dry = 0, extras = [];
for (let level = FIRST; level < FIRST + LEVELS; level++) {
  const t0 = performance.now();
  let prep = await profileOf(chain, 'chain', lastAt(chain));
  for (const e of extras) merge(prep, e);
  const before = ipsOf(prep).size;
  let res = null, built = null, newPaths = 0, tries = 0;
  for (; tries < TRIES && !res?.won; tries++) {
    built = buildGameNative(prep, { defines: ['RC_SEARCH'], suffix: '-search' });
    const g = { ...goal, boot: chain, readyAt: ready };
    const m = new Machine(built.exe, { boot: expandKeys(chain) });
    res = await goExplore(m, g, { seed: 1 + tries, rounds: ROUNDS, log: (x) => { if (x.round % 2000 === 0 || x.won) log({ level, try: tries + 1, ...x }); }, newPath: NEW_PATH });
    m.close();
    const ends = res.newPaths ?? [];
    newPaths += ends.length;
    log({ level, try: tries + 1, won: !!res.won, rounds: res.rounds, s: +(res.ms / 1000).toFixed(1), newPaths: ends.map((e) => e.said.split('\n').find((l) => NEW_PATH.test(l))) });
    if (!res.won && ends.length) {   // the plays that reached what the C does not know: profiled, merged, translated again
      for (const [i, e] of ends.slice(0, 4).entries()) {
        const p = await profileOf(e.script, `l${level}-path${tries}-${i}`, e.ic);
        extras.push(p); merge(prep, p);
      }
    }
  }
  if (!res.won) {
    levels.push({ level, won: false, tries, newPaths, translated: built.tr.nInsns, covered: before });
    log({ level, stop: `not won in ${tries} searches`, best: res.best?.key });
    writeFileSync(join(dir, `level${level}-best.json`), JSON.stringify([...chain, ...res.best.script]));
    break;
  }
  const play = [...chain, ...res.won.script];
  writeFileSync(join(dir, `level${level}.json`), JSON.stringify(play).replace(/},{/g, '},\n{') + '\n');
  const after = await profileOf(play, 'chain', lastAt(play));
  for (const e of extras) merge(after, e);
  const covered = ipsOf(after).size;
  const row = { level, rounds: res.rounds, tries, s: +((performance.now() - t0) / 1000).toFixed(0), searchS: +(res.ms / 1000).toFixed(1), o: Object.fromEntries(Object.entries(res.won.o).filter(([, v]) => typeof v !== 'object')), ic: res.won.ic,
    translated: built.tr.nInsns, coveredBefore: before, coveredAfter: covered, newPaths };
  levels.push(row);
  console.log(JSON.stringify(row));
  chain = play; ready = res.won.ic;
  writeFileSync(join(dir, 'chain.json'), JSON.stringify(chain).replace(/},{/g, '},\n{') + '\n');
  dry = covered > before ? 0 : dry + 1;
  if (dry >= 2) { log({ stop: 'two levels running brought no code the profile had not run' }); break; }
}
console.log(JSON.stringify({ levels: levels.length, won: levels.filter((l) => l.won !== false).length, end: ready }));
