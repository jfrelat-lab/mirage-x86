// suite.mjs — the recompiled intros held to MIRAGE, one after another (never in parallel: each run
// is timed in guest instructions, but the machine is shared with other work): each intro translated,
// built natively (native.mjs) and under PRISM (run.mjs), its frames compared with MIRAGE's at the same
// instruction count. Prints one line an intro and exits nonzero if any frame differs.
//
//   node tools/recomp/suite.mjs [--frames=30] [--native-only] [--prism-only] [intro ... | minigame | minikbd]
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { join } from 'path';
import { HERE } from './common.mjs';

export const INTROS = ['tube', 'lattice', 'kaneda', 'puls', 'plasma13', 'xormunch', 'above', 'chaosequ', 'dirojed', 'endless', 'intoanew',
  'intro256', 'mirrors', 'paralaxa', 'rv256', 'upup', 'warp', 'worm', '256bytef', 'qblove', 'animate', 'omniscent', 'mini1c',
  '256b', 'intro', 'nibble', 'symetrie', 'difze', 'revitro', 'paleozoa', 'freality', 'soullost', 'abstract', 'HELIUM', 'HEAVEN', 'mars'];
/** Intros run again with a key script (keys/<name>.json): their own INT 9 handler fed, then ESC -- the
 *  frames identical and the program ending at MIRAGE's count. minitext.asm, committed: a text-mode
 *  program that waits for its keys (INT 16h AH=00h), only run so. */
export const KEYED = ['animate', 'omniscent', 'minitext'];
/** The committed games and the frames each is held to (the local ones, games/, are run by hand). */
const GAMES = { minigame: 300, minikbd: 300, miniexe: 100, minifar: 100, minivga: 99, miniega: 80, minitick: 59 };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  const names = args.filter((a) => !a.startsWith('--'));
  const frames = +opt('frames', 30);
  const tools = [...(args.includes('--prism-only') ? [] : ['native.mjs']), ...(args.includes('--native-only') ? [] : ['run.mjs'])];
  let bad = 0;
  const runs = (names.length ? names.filter((x) => !(x in GAMES)) : INTROS).map((n) => [n, null]);
  if (!names.length) for (const n of KEYED) runs.push([n, join(HERE, 'keys', `${n}.json`)]);
  for (const [name, keys] of runs) {
    const row = [keys ? `${name}+keys` : name];
    for (const tool of tools) {
      const r = spawnSync(process.execPath, [join(HERE, tool), name, `--frames=${frames}`, ...(keys ? [`--keys=${keys}`] : [])], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 26 });
      const m = /(\d+) frames \(last at instruction [\d.]+\): (\d+) identical/.exec(r.stdout);
      // plasma13 and xormunch count their first frame too; a keyed run ends at its ESC, where MIRAGE does.
      const ok = m && m[1] === m[2] && (keys ? /\(the same\)/.test(r.stdout) : +m[1] >= frames);
      if (!ok) bad++;
      row.push(`${tool === 'run.mjs' ? 'prism' : 'native'} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
    }
    console.log(row.join('  '));
  }
  // The committed games (game.mjs): minigame.asm -- the function model, a jump table, DOS files, CGA;
  // minikbd.asm -- its own INT 8 and INT 9, played from keys/minikbd.json.
  for (const [game, n] of Object.entries(GAMES)) {
    if (names.length ? !names.includes(game) : !n) continue;
    const r = spawnSync(process.execPath, [join(HERE, 'game.mjs'), game, `--frames=${n}`], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26 });
    const row = [game];
    for (const label of ['native', 'prism']) {
      const m = new RegExp(`^${label}: (\\d+) frames \\(last at instruction [\\d.]+\\): (\\d+) identical`, 'm').exec(r.stdout);
      const ok = m && +m[1] === n && m[1] === m[2];
      if (!ok) bad++;
      row.push(`${label} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
    }
    console.log(row.join('  '));
  }
  console.log(bad ? `${bad} runs differ from MIRAGE` : 'all identical to MIRAGE');
  process.exit(bad ? 1 : 0);
}
