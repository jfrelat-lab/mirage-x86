// suite.mjs — the recompiled intros held to MIRAGE, one after another by default (--jobs=N: N at a time,
// each in its own processes -- runs are compared in guest instructions, never in time, so only the
// wall clock changes; an intro's runs, keyed or not, stay in one worker: they share out/): each intro translated,
// built natively (native.mjs) and under PRISM (run.mjs), its frames compared with MIRAGE's at the same
// instruction count. Prints one line an intro and exits nonzero if any frame differs.
//
//   node tools/recomp/suite.mjs [--frames=30] [--jobs=1] [--native-only] [--prism-only] [intro ... | minigame | minikbd | window | play | sound | search]
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { join } from 'path';
import { existsSync } from 'fs';
import { HERE } from './common.mjs';

export const INTROS = ['tube', 'lattice', 'kaneda', 'puls', 'plasma13', 'xormunch', 'above', 'chaosequ', 'dirojed', 'endless', 'intoanew',
  'intro256', 'mirrors', 'paralaxa', 'rv256', 'upup', 'warp', 'worm', '256bytef', 'qblove', 'animate', 'omniscent', 'mini1c', 'minisnd',
  '256b', 'intro', 'nibble', 'symetrie', 'difze', 'revitro', 'paleozoa', 'freality', 'soullost', 'abstract', 'HELIUM', 'HEAVEN', 'mars'];
/** Intros run again with a key script (keys/<name>.json): their own INT 9 handler fed, then ESC -- the
 *  frames identical and the program ending at MIRAGE's count. minitext.asm, committed: a text-mode
 *  program that waits for its keys (INT 16h AH=00h), only run so. */
export const KEYED = ['animate', 'omniscent', 'minitext'];
/** The committed games and the frames each is held to (the local ones, games/, are run by hand). */
const GAMES = { minigame: 300, minikbd: 300, miniexe: 100, minifar: 100, minivga: 99, miniega: 80, minitick: 59, minisnap: 38, minihook: 41, minilate: 40 };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  const names = args.filter((a) => !a.startsWith('--'));
  const frames = +opt('frames', 30), jobs = Math.max(1, +opt('jobs', 1));
  const tools = [...(args.includes('--prism-only') ? [] : ['native.mjs']), ...(args.includes('--native-only') ? [] : ['run.mjs'])];
  // (a child's output whole, as spawnSync gave it; killed at its timeout)
  const run = (argv, timeout) => new Promise((resolve) => {
    const c = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    c.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    c.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), timeout);
    c.on('close', () => { clearTimeout(t); resolve({ stdout, stderr }); });
  });
  // Each row: [its key -- the out/ files it writes --, the work that prints it, how many runs differ].
  const rows = [];
  const runs = (names.length ? names.filter((x) => !(x in GAMES) && x !== 'window' && x !== 'play' && x !== 'sound' && x !== 'search') : INTROS).map((n) => [n, null]);
  if (!names.length) for (const n of KEYED) runs.push([n, join(HERE, 'keys', `${n}.json`)]);
  for (const [name, keys] of runs) rows.push([name, async () => {
    const row = [keys ? `${name}+keys` : name];
    let bad = 0;
    for (const tool of tools) {
      const r = await run([join(HERE, tool), name, `--frames=${frames}`, ...(keys ? [`--keys=${keys}`] : [])], 600000);
      const m = /(\d+) frames \(last at instruction [\d.]+\): (\d+) identical/.exec(r.stdout);
      // plasma13 and xormunch count their first frame too; a keyed run ends at its ESC, where MIRAGE does.
      const ok = m && m[1] === m[2] && (keys ? /\(the same\)/.test(r.stdout) : +m[1] >= frames);
      if (!ok) bad++;
      row.push(`${tool === 'run.mjs' ? 'prism' : 'native'} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
    }
    return [row.join('  '), bad];
  }]);
  // The committed games (game.mjs): minigame.asm -- the function model, a jump table, DOS files, CGA;
  // minikbd.asm -- its own INT 8 and INT 9, played from keys/minikbd.json.
  for (const [game, n] of Object.entries(GAMES)) {
    if (names.length ? !names.includes(game) : !n) continue;
    rows.push([game, async () => {
      const r = await run([join(HERE, 'game.mjs'), game, `--frames=${n}`], 900000);
      const row = [game];
      let bad = 0;
      for (const label of ['native', 'prism']) {
        const m = new RegExp(`^${label}: (\\d+) frames \\(last at instruction [\\d.]+\\): (\\d+) identical`, 'm').exec(r.stdout);
        const ok = m && +m[1] === n && m[1] === m[2];
        if (!ok) bad++;
        row.push(`${label} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
      }
      return [row.join('  '), bad];
    }]);
  }
  // The rows printed in their order, each once it and those before it are done; a worker takes the
  // first row left whose key no other is running, else waits for one to finish.
  const done = new Array(rows.length), left = rows.map((_, k) => k), busy = new Set();
  let bad = 0, printed = 0, wake = () => {};
  const flush = () => { while (printed < rows.length && done[printed]) { console.log(done[printed][0]); bad += done[printed][1]; printed++; } };
  const worker = async () => {
    while (left.length) {
      const j = left.findIndex((k) => !busy.has(rows[k][0]));
      if (j < 0) { await new Promise((r) => { const w = wake; wake = () => { w(); r(); }; }); continue; }
      const [k] = left.splice(j, 1);
      busy.add(rows[k][0]);
      done[k] = await rows[k][1]();
      busy.delete(rows[k][0]);
      flush();
      const w = wake; wake = () => {}; w();
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  flush();
  // The native window and the play mode, after the rest (they build the same programs again): the
  // window's picture against MIRAGE's page for each kind -- mode 13h (tube, minivga), the planar
  // 16 colours then Mode X (miniega), CGA (minigame), text with its cursor (minitext), mode 13h with its CRTC tweaked from a snapshot (minisnd) -- and the play
  // mode's keyboard, clock and close (play.mjs).
  if (!names.length || names.includes('window')) {
    for (const [name, shots] of [['tube', '2,10,30'], ['minivga', '2,30,99'], ['miniega', '2,30,45,60,79'], ['minigame', '2,30,300'], ['minitext', '1,5,17,20'], ['minisnd', '2,30,200']]) {
      const r = await run([join(HERE, 'window.mjs'), name, `--shots=${shots}`], 900000);
      const line = r.stdout.trim().split('\n').find((l) => l.startsWith(`${name}:`)) ?? `${name}: failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`;
      const ok = /^[^:]+: frame/.test(line) && !/ !$/.test(line) && !/wrong|reached/.test(line);
      console.log(`window ${line.replace(/ \(\d+ on a neighbour\)/g, '')}${ok || / !$/.test(line) ? '' : ' !'}`);
      if (!ok) bad++;
    }
  }
  if (!names.length || names.includes('play')) {
    const r = await run([join(HERE, 'play.mjs')], 900000);
    for (const l of r.stdout.trim().split('\n').filter((x) => /^\S+  (ok|FAILED)/.test(x))) { console.log(`play ${l}`); if (/FAILED/.test(l)) bad++; }
    if (!/ok:/.test(r.stdout)) { console.log(`play failed (${(r.stderr || r.stdout).trim().split('\n').pop()}) !`); bad++; }
  }
  // The sound (sound.mjs): minisnd's writes to the OPL and the speaker at MIRAGE's counts, the OPL's
  // samples src/opl.js's and the mix src/audio.js's, PRISM's the native build's; revitro, the corpus's
  // speaker, where its file is.
  if (!names.length || names.includes('sound')) {
    for (const [name, frames] of [['minisnd', 264], ...(existsSync(join(HERE, '..', '..', 'intros', 'revitro.com')) ? [['revitro', 300]] : [])]) {
      const r = await run([join(HERE, 'sound.mjs'), name, `--frames=${frames}`], 900000);
      const line = r.stdout.trim().split('\n').find((l) => l.startsWith(`${name}:`)) ?? `${name}: failed (${(r.stderr || r.stdout).trim().split('\n').pop()}) !`;
      console.log(`sound ${line}`);
      if (/ !$/.test(line) || !/identical to src\/audio\.js pull\(\)/.test(line)) bad++;
    }
  }
  // The search (search.mjs --test): minisrch's states taken up again as a straight run has them, the
  // maze solved by a seeded search, the play MIRAGE's frame by frame.
  if (!names.length || names.includes('search')) {
    const r = await run([join(HERE, 'search.mjs'), '--test'], 900000);
    const lines = r.stdout.trim().split('\n').filter((x) => /^(ok|FAILED):/.test(x));
    for (const l of lines) { console.log(`search ${l}`); if (/^FAILED/.test(l)) bad++; }
    if (lines.length < 7) { console.log(`search failed (${(r.stderr || r.stdout).trim().split('\n').pop()}) !`); bad++; }
  }
  console.log(bad ? `${bad} runs differ from MIRAGE` : 'all identical to MIRAGE');
  process.exit(bad ? 1 : 0);
}
