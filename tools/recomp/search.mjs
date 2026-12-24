// search.mjs -- a game's native translation driven by a program, not a player: states kept and taken up
// again, keys given at frame points, a search over them that knows nothing of the game.
//
//   node tools/recomp/search.mjs <game> [--goal=<observer module>] [--seed=1] [--rounds=N] [--live=200] [--cap=256] [--out=<keys.json>]
//                                [--faster=N] [--best=<keys.json>] [--from=<keys.json> --ready=<count>]
//   node tools/recomp/search.mjs --test     on minisrch.asm: states taken up again run as a straight run does,
//                                           the search solves the maze, and its play is MIRAGE's frame by frame
//
// THE DRIVER (Machine): the C built with RC_SEARCH (rc.h). Each state of the search is a process of
// that build parked at a frame point; forking it copies the whole machine, C stack included, for the
// pages it writes after. The driver speaks to each state through its FIFO and hears every one on one
// pipe; it waits for each answer, so one process runs at a time. At most `cap` states live at once
// (256 by default; a fork beyond it is refused): every state that runs reaps its ended children, and
// all end when the driver does (they watch a pipe from it).
//
// THE SEARCH (search()): an archive of cells, Go-Explore's -- the observer maps a state to a cell key
// and a score; a cell keeps the best state that reached it. Each round picks a cell (seeded: weighted
// toward cells seldom chosen and recently found), forks its state and plays a few actions from it
// (seeded), every frame stretch scored and filed. The game's knowledge -- what a cell is, what is a
// loss, what is the goal, which keys -- is the observer's alone (goals/<game>.mjs).
import { spawn } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { KEYS } from './common.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The parked processes of one RC_SEARCH build: start, fork, keys, go, memory, kill. */
export class Machine {
  constructor(exe, { args = [], cap = 256, boot = [], stuck = 20000 } = {}) {
    this.stuck = stuck;   // ms a run may go without reaching a frame point: then it is ended, as stuck
    this.dir = mkdtempSync(join(tmpdir(), 'rcs-'));
    // keys given before the start (boot: expanded keys): a program may wait for one before any frame point
    this.booted = boot.length > 0;
    if (this.booted) writeFileSync(join(this.dir, 'keys0'), boot.map((k) => `${k.at} ${k.scan}${k.ascii !== undefined && k.ascii !== null ? ` ${(k.scan << 8) | k.ascii}` : ''}\n`).join(''));
    this.next = 1;
    this.cap = cap;
    this.live = new Set([0]);
    this.peak = 1;
    this.at = new Map([[0, 0]]);   // each state's count, where it is parked
    this.pid = new Map();
    this.waiters = [];
    this.lines = [];
    this.out = '';
    this.p = spawn('nice', ['-n', '10', exe, '--quiet', '--mute', '--frames=2000000000', ...args],
      { env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', RC_SEARCH: this.dir, ...(this.booted ? { RC_SEARCH_KEYS: join(this.dir, 'keys0') } : {}) }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    let buf = '';
    this.p.stdio[3].on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const w = this.waiters.shift(); if (w) w(l); else this.lines.push(l); }
    });
    this.p.stdout.on('data', (d) => { this.out += d; });
    this.p.stderr.on('data', (d) => { this.out += d; });
  }
  answer() { return new Promise((res) => { if (this.lines.length) res(this.lines.shift()); else this.waiters.push(res); }); }
  send(id, cmd) { writeFileSync(join(this.dir, `s${id}`), cmd); }
  /** The reason a run ended, as the C printed it (the stdout lines since the last call). */
  said() { const o = this.out; this.out = ''; return o.trim(); }
  static parse(l) {
    const [w, id, frame, ic] = l.split(' ');
    return { end: w === 'end', id: +id, frame: +frame, ic: +ic };
  }
  /** A state's answer to a run: an ended state is no longer live. */
  async ran(id) {
    // A program may loop with no frame point (a title waiting for a key, a game over): past `stuck`
    // ms the state is killed and its run ends, stuck.
    let timer;
    const l = await Promise.race([this.answer(), new Promise((res) => { timer = setTimeout(() => res(null), this.stuck); })]);
    clearTimeout(timer);
    if (l === null) {
      this.waiters.pop();   // (the answer that will not come; the first state's end closes the pipe)
      try { process.kill(id ? this.pid.get(id) : this.p.pid, 'SIGKILL'); } catch {}
      this.live.delete(id); this.at.delete(id);
      return { end: true, stuck: true, id, frame: 0, ic: 0 };
    }
    const a = Machine.parse(l);
    if (a.end) this.live.delete(a.id); else this.at.set(a.id, a.ic);
    return a;
  }
  async start() { return this.ran(0); }
  async fork(id) {
    if (this.live.size >= this.cap) throw new Error(`fork: ${this.live.size} states live, the cap`);
    const n = this.next++; this.send(id, `f ${n}\n`); const l = await this.answer(); if (!l.startsWith(`ok ${n} `)) throw new Error(`fork: ${l}`);
    this.pid.set(n, +l.split(' ')[2]);
    this.live.add(n); this.at.set(n, this.at.get(id)); this.peak = Math.max(this.peak, this.live.size); return n;
  }
  /** Expanded keys (common.mjs expandKeys: scan, ascii, at), each at or after the state's count. */
  keys(id, list) {
    // A key behind the state's count would be read at its next poll, not at its own count: a script
    // given at once would not replay it. Refused.
    for (const k of list) if (k.at <= this.at.get(id)) throw new Error(`key at ${k.at}, state ${id} at ${this.at.get(id)}`);
    if (list.length) this.send(id, list.map((k) => `k ${k.at} ${k.scan}${k.ascii !== undefined && k.ascii !== null ? ` ${(k.scan << 8) | k.ascii}` : ''}\n`).join('')); }
  async go(id, n) { this.send(id, `g ${n}\n`); return this.ran(id); }
  /** To the first frame point at or after the count `ic`. */
  async until(id, ic) { this.send(id, `G ${ic}\n`); return this.ran(id); }
  async mem(id, addr, len) { this.send(id, `m ${addr} ${len}\n`); const l = await this.answer(); return Buffer.from(l.slice(2), 'hex'); }
  async dump(id, path) { this.send(id, `d ${path}\n`); await this.answer(); }
  /** A state ends -- not the first: its process is the one Node spawned, whose end closes the pipe all answer on. */
  kill(id) { if (id && this.live.delete(id)) { this.at.delete(id); this.pid.delete(id); this.send(id, 'q\n'); } }
  /** Every state ends: the pipe they watch closes. */
  close() { try { this.p.stdin.end(); this.p.kill('SIGKILL'); } catch {} this.live.clear(); setTimeout(() => rmSync(this.dir, { recursive: true, force: true }), 200); }
}

/** A seeded generator (xorshift32): the only randomness of a search. */
export function rng(seed) {
  let x = (seed * 2654435761) >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

/** A key press as a script has it ({at, key, hold}) and as the C takes it (expanded). */
export function press(key, at, hold = 100000) {
  const k = KEYS[key];
  if (!k) throw new Error(`no key ${key}`);
  return { script: { at, key, hold }, expanded: [{ at, scan: k[0], ascii: k[1] }, { at: at + hold, scan: k[0] | 0x80 }] };
}

/** An action of the goal's (a key name or a raw scancode, null: no key) as the script's entry. */
const entry = (a, at, hold) => (a.key ? { at, key: a.key, hold } : { at, scan: a.scan, ascii: a.ascii ?? 0, hold });
const expand = (e) => (e.key ? press(e.key, e.at, e.hold).expanded : [{ at: e.at, scan: e.scan, ascii: e.ascii }, { at: e.at + e.hold, scan: e.scan | 0x80 }]);

/**
 * GO-EXPLORE: an archive of cells (goal.cell), each the best state found to reach it (most progress,
 * then fewest instructions). A round picks a cell -- seeded, weighted to the most progress and to cells
 * seldom picked -- takes up its state again, and plays random actions from it (seeded; the last one
 * repeated half the time), each `goal.step` instructions long, filing every state it passes. A state
 * where goal.lost holds is dropped; the first where goal.won holds ends the search -- or, `faster`
 * rounds more, the search goes on for a win in fewer instructions (each cell keeping its quickest).
 * At most `live` cells keep a parked process (those of most progress, most recently found); the
 * others keep their keys, replayed from the start state when picked -- the same state, keys given
 * ahead read as keys given at their count (the check: the replayed state files under the same cell).
 */
export async function goExplore(m, goal, { seed = 1, rounds = 20000, live = 200, faster = 0, log = () => {}, onBest = () => {}, newPath = null } = {}) {
  const r = rng(seed);
  let s = await m.start();
  if (!m.booted) m.keys(0, goal.boot.flatMap(expand));
  s = await m.until(0, goal.readyAt);
  const read = (id) => (a, n) => m.mem(id, a, n);
  const o0 = await goal.observe(read(0));
  const archive = new Map(), kept = new Set();
  const bestOf = () => { const b = [...archive.values()].reduce((a, c) => (c.p > a.p || (c.p === a.p && c.ic < a.ic) ? c : a)); return { key: b.key, ic: b.ic, script: b.script }; };
  let round = 0, won = null, replays = 0, mismatches = 0;
  // Runs that ended on what the C does not know (`newPath` matches what it said: code or a target
  // MIRAGE's profile never took), one play each such stop -- for cover.mjs to profile and translate.
  const newPaths = [], stops = new Set();
  const file = async (id, st, o, script, last) => {
    const k = goal.cell(o), p = goal.progress(o, o0), old = archive.get(k);
    if (old && (old.p > p || (old.p === p && old.ic <= st.ic))) return;
    if (old?.id) { m.kill(old.id); kept.delete(old); }
    const c = { key: k, id: 0, ic: st.ic, p, script, last, chosen: old?.chosen ?? 0, found: round };
    archive.set(k, c);
    if (kept.size >= live) {   // the parked cell least worth its process: least progress, then oldest
      let worst = null;
      for (const v of kept) if (!worst || v.p < worst.p || (v.p === worst.p && v.found < worst.found)) worst = v;
      if (worst.p > p || (worst.p === p && worst.found >= round)) return;
      m.kill(worst.id); worst.id = 0; kept.delete(worst);
    }
    c.id = await m.fork(id); kept.add(c);
  };
  // A win is taken once a copy of its state, run `goal.confirm` instructions on with no key, has not
  // lost (a game may take a while to count a man lost: a grave, a fall).
  const confirmed = async (id, st) => {
    if (!goal.confirm) return true;
    const t = await m.fork(id), e = await m.until(t, st.ic + goal.confirm);
    const ok = !e.end && !goal.lost(await goal.observe(read(t)), o0);
    m.kill(t);
    return ok;
  };
  const take = async (c) => {
    if (c.id) return m.fork(c.id);
    const id = await m.fork(0);
    m.keys(id, c.script.flatMap(expand));
    const st = await m.until(id, c.ic);
    replays++;
    if (st.end || goal.cell(await goal.observe(read(id))) !== c.key) { mismatches++; log({ round, mismatch: c.key, ic: st.ic }); }
    return id;
  };
  await file(0, s, o0, [], null);
  const t0 = performance.now();
  let stop = rounds;
  for (; round < stop; round++) {
    const cells = [...archive.values()], top = Math.max(...cells.map((c) => c.p));
    const wts = cells.map((c) => Math.pow(3, (c.p - top) / 20) / Math.sqrt(1 + c.chosen));
    let x = r() * wts.reduce((a, b) => a + b, 0), c = cells[0];
    for (let i = 0; i < cells.length; i++) { x -= wts[i]; if (x <= 0) { c = cells[i]; break; } }
    c.chosen++;
    const id = await take(c);
    let st = { ic: c.ic }, script = c.script, last = c.last, o = goal.macros ? await goal.observe(read(id)) : null;
    // One action of the goal's -- its keys appended at the state's count, run its step, the state
    // observed and filed: 'lost', 'won', 'end' or the observation.
    const one = async (act, a) => {
      // (an action may have a step and a repeat of its own: a dig lasts longer than a walk)
      const step = act?.step ?? goal.step, repeat = act?.repeat ?? goal.repeat ?? 1;
      let until = st.ic + step;
      if (act?.key || act?.scan) {   // pressed `repeat` times over the step: a game may read its keys only at some of its polls
        const prev = script.at(-1), at = Math.max(Math.floor(st.ic) + 1, prev ? prev.at + prev.hold + 1 : 0);
        const es = [];
        for (let k = 0; k < repeat; k++) es.push(entry(act, at + Math.floor((k * Math.min(step, goal.step)) / repeat), act?.hold ?? goal.hold));
        m.keys(id, es.flatMap(expand)); script = [...script, ...es]; until = Math.max(until, at + step);
      }
      st = await m.until(id, until);
      if (st.end) {
        const said = m.said();
        log({ round, end: st, said, script });
        const stop = newPath && said.split('\n').find((l) => newPath.test(l));
        if (stop && !stops.has(stop)) { stops.add(stop); newPaths.push({ said, script, ic: Math.max(st.ic, ...script.map((k) => k.at + (k.hold ?? 0))) }); }
        return 'end';
      }
      const ob = await goal.observe(read(id));
      if (process.env.RC_SDEBUG) log({ round, a, ic: st.ic, o: ob });
      if (goal.lost(ob, o0)) return 'lost';
      if (goal.won(ob, o0) && await confirmed(id, st)) {
        if (!won || st.ic < won.ic) { won = { script, o: ob, ic: st.ic, round }; log({ round, won: st.ic }); }
        stop = Math.min(stop, won.round + faster + 1);
        return 'won';
      }
      await file(id, st, ob, script, a);
      return ob;
    };
    if (goal.macros) {
      // MACRO-MOVES (goal.macros): what the observer offers from a state -- "go to that cell", "dig
      // there" -- each steered a step at a time (goal.steer: the next action, null once done, false
      // when it cannot go on), the plan made again on the state each step finds. Every step is keys at
      // instruction counts, as an action's: the play stays a script MIRAGE replays.
      for (let n = 1 + Math.floor(r() * 4); n > 0; n--) {
        const offer = goal.macros(o, r);
        // (a third of the time one of the plain actions instead: what the macros cannot say)
        if (!offer.length || (goal.actions && r() < 1 / 3)) {
          const a = Math.floor(r() * goal.actions.length);
          const res = await one(goal.actions[a], a);
          if (typeof res === 'string') break;
          o = res;
          continue;
        }
        const mac = offer[Math.floor(r() * offer.length)];
        let res = o;
        for (let k = 0; k < (mac.steps ?? goal.macroSteps ?? 40); k++) {
          const act = goal.steer(o, mac, k);
          if (act === null || act === false) break;
          res = await one(act, mac.name);
          if (typeof res === 'string') break;
          o = res;
        }
        if (typeof res === 'string') break;
      }
    } else for (let n = 1 + Math.floor(r() * 8); n > 0; n--) {
      const a = last !== null && r() < 0.5 ? last : Math.floor(r() * goal.actions.length);
      last = a;
      if (typeof await one(goal.actions[a], a) === 'string') break;
    }
    m.kill(id);
    if (round % 500 === 0) onBest(bestOf());
    if (round % 500 === 0) log({ round, cells: archive.size, top, best: cells.filter((c) => c.p === top).slice(0, 8).map((c) => c.key).join(' '), live: m.live.size, peak: m.peak, replays, mismatches, ms: Math.round(performance.now() - t0) });
  }
  for (const v of kept) m.kill(v.id);
  return { won, best: bestOf(), rounds: round, cells: archive.size, peak: m.peak, replays, mismatches, ms: performance.now() - t0, newPaths };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  if (args.includes('--test')) process.exit(await selfTest());
  const name = args.find((a) => !a.startsWith('--'));
  const goal = (await import(opt('goal', join(HERE, 'goals', `${name}.mjs`)))).default;
  // --from=<keys.json> --ready=<count>: from where a play left off (a level done), its keys the boot
  if (opt('from')) { goal.boot = JSON.parse(readFileSync(opt('from'), 'utf8')); goal.readyAt = +opt('ready'); }
  const { prepareGame, buildGameNative, gameKeys } = await import('./game.mjs');
  const prep = await prepareGame(name, gameKeys(name));
  const { exe } = buildGameNative(prep, { defines: ['RC_SEARCH'], suffix: '-search' });
  const m = new Machine(exe, { cap: +opt('cap', 256), boot: goal.boot.flatMap(expand) });
  const saveBest = (b) => opt('best') && writeFileSync(opt('best'), JSON.stringify([...goal.boot, ...b.script]).replace(/},{/g, '},\n{') + '\n');
  const res = await goExplore(m, goal, { onBest: saveBest, seed: +opt('seed', 1), rounds: +opt('rounds', 20000), faster: +opt('faster', 0), live: +opt('live', 200), log: (x) => console.error(JSON.stringify(x)) });
  m.close();
  console.log(JSON.stringify({ won: !!res.won, rounds: res.rounds, cells: res.cells, peak: res.peak, replays: res.replays, mismatches: res.mismatches, s: +(res.ms / 1000).toFixed(1), o: res.won?.o, ic: res.won?.ic }));
  if (!res.won) saveBest(res.best);
  if (res.won && opt('out')) writeFileSync(opt('out'), JSON.stringify([...goal.boot, ...res.won.script], null, 0).replace(/},{/g, '},\n{') + '\n');
  process.exit(res.won ? 0 : 1);
}

/** The committed test (suite.mjs runs it): minisrch.asm, its observer goals/minisrch.mjs. */
async function selfTest() {
  const { prepareGame, buildGameNative } = await import('./game.mjs');
  const goal = (await import('./goals/minisrch.mjs')).default;
  const prep = await prepareGame('minisrch', {});
  const { exe } = buildGameNative(prep, { defines: ['RC_SEARCH'], suffix: '-search' });
  let bad = 0;
  const say = (ok, what) => { console.log(`${ok ? 'ok' : 'FAILED'}: ${what}`); if (!ok) bad++; };
  // 1. A play given at once, run straight, against the same keys given a step at a time, each step in
  //    a fork of the last (its parent run on with other keys): the screen and the state at each step.
  // (a frame point comes every ~47,000 instructions: a state parks between two keys, before the next)
  const plan = ['down', 'right', 'right', 'down', 'right', 'up', 'left', 'right'];
  const at0 = 150000, step = 120000, script = plan.map((key, i) => ({ at: at0 + i * step, key, hold: 5000 }));
  const look = async (m, id) => Buffer.concat([await m.mem(id, 0xb8000, 0x4000), await m.mem(id, 0x70000, 6)]).toString('hex');
  const a = new Machine(exe), b = new Machine(exe);
  await a.start(); await b.start();
  a.keys(0, script.flatMap(expand));
  let id = await b.fork(0), same = 0;
  for (let i = 0; i < plan.length; i++) {
    const t = at0 + i * step;
    const child = await b.fork(id);   // (parked before t: the key is ahead of both)
    b.keys(id, expand({ at: t, key: plan[i] === 'left' ? 'right' : 'left', hold: 5000 }));   // the parent: another key
    await b.until(id, t + step - 60000);
    b.kill(id);
    id = child;
    b.keys(id, expand(script[i]));
    const sa = await a.until(0, t + step - 60000), sb = await b.until(id, t + step - 60000);
    if (sa.ic === sb.ic && (await look(a, 0)) === (await look(b, id))) same++;
  }
  say(same === plan.length, `states forked and given keys as they go: ${same}/${plan.length} steps as the straight run`);
  a.close(); b.close();
  // 2. The search (seeded): it solves the maze, twice the same.
  const m1 = new Machine(exe), r1 = await goExplore(m1, goal, { seed: 7, rounds: 3000 }); m1.close();
  const m2 = new Machine(exe), r2 = await goExplore(m2, goal, { seed: 7, rounds: 3000 }); m2.close();
  say(!!r1.won, `the search reaches the goal: ${r1.won ? `${r1.won.script.length} keys, ${r1.rounds} rounds, ${r1.won.ic} instructions` : 'not found'}`);
  say(JSON.stringify(r1.won?.script) === JSON.stringify(r2.won?.script), 'the same seed, the same play');
  // 3. That play given at once to a straight run, then to MIRAGE (game.mjs --with): the goal, and every
  //    frame MIRAGE's at the same count.
  if (r1.won) {
    const c = new Machine(exe);
    await c.start(); c.keys(0, r1.won.script.flatMap(expand));
    await c.until(0, r1.won.ic);
    const o = await goal.observe((x, n) => c.mem(0, x, n));
    c.close();
    say(goal.won(o), `the play run straight reaches it (x ${o.x}, y ${o.y})`);
    const file = join(mkdtempSync(join(tmpdir(), 'rcs-play-')), 'play.json');
    writeFileSync(file, JSON.stringify(r1.won.script));
    const frames = Math.ceil(o.count * 1.1);
    const { spawnSync } = await import('child_process');
    const g = spawnSync(process.execPath, [join(HERE, 'game.mjs'), 'minisrch', `--with=${file}`, `--frames=${frames}`, '--native-only'], { encoding: 'utf8' });
    const mm = /native: (\d+) frames .*?: (\d+) identical/.exec(g.stdout);
    say(mm && mm[1] === mm[2] && +mm[1] === frames, `the play in MIRAGE: ${mm ? `${mm[2]}/${mm[1]} frames identical` : (g.stderr || g.stdout).trim().split('\n').pop()}`);
    rmSync(dirname(file), { recursive: true, force: true });
    // 4. The same play given before the start (a program may wait for a key before any frame point).
    const d = new Machine(exe, { boot: r1.won.script.flatMap(expand) });
    await d.start(); await d.until(0, r1.won.ic);
    const od = await goal.observe((x, n) => d.mem(0, x, n));
    d.close();
    say(goal.won(od) && od.count === o.count, `the play given before the start reaches it (count ${od.count})`);
  }
  // 5. A run that reaches no frame point in time is ended as stuck, and the machine goes on.
  const e = new Machine(exe);
  await e.start();
  const f = await e.fork(0);
  e.stuck = 1;
  const sf = await e.until(f, 5e8);
  e.stuck = 20000;
  const g0 = await e.until(0, 200000);
  e.close();
  say(sf.end && sf.stuck && !g0.end && g0.ic >= 200000, `a run with no frame point in time ends as stuck (${JSON.stringify(sf)}), the others go on`);
  return bad ? 1 : 0;
}
