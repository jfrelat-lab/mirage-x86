// suite.mjs — the recompiled intros held to MIRAGE, one after another (never in parallel: each run
// is timed in guest instructions, but the machine is shared with other work): each intro translated,
// built natively (native.mjs) and under PRISM (run.mjs), its frames compared with MIRAGE's at the same
// instruction count. Prints one line an intro and exits nonzero if any frame differs.
//
//   node tools/recomp/suite.mjs [--frames=30] [--native-only] [--prism-only] [intro ... | minigame]
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { join } from 'path';
import { HERE } from './common.mjs';

export const INTROS = ['tube', 'lattice', 'kaneda', 'puls', 'plasma13', 'xormunch', 'above', 'chaosequ', 'dirojed', 'endless', 'intoanew',
  'intro256', 'mirrors', 'paralaxa', 'rv256', 'upup', 'warp', 'worm', '256bytef', 'qblove'];

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
  const names = args.filter((a) => !a.startsWith('--'));
  const frames = +opt('frames', 30);
  const tools = [...(args.includes('--prism-only') ? [] : ['native.mjs']), ...(args.includes('--native-only') ? [] : ['run.mjs'])];
  let bad = 0;
  for (const name of names.length ? names.filter((x) => x !== 'minigame') : INTROS) {
    const row = [name];
    for (const tool of tools) {
      const r = spawnSync(process.execPath, [join(HERE, tool), name, `--frames=${frames}`], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 26 });
      const m = /(\d+) frames \(last at instruction \d+\): (\d+) identical/.exec(r.stdout);
      const ok = m && +m[1] >= frames && m[1] === m[2];             // plasma13 and xormunch count their first frame too
      if (!ok) bad++;
      row.push(`${tool === 'run.mjs' ? 'prism' : 'native'} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
    }
    console.log(row.join('  '));
  }
  // The committed game (minigame.asm, game.mjs): the function model, a jump table, DOS files, CGA.
  if (!names.length || names.includes('minigame')) {
    const n = 300, r = spawnSync(process.execPath, [join(HERE, 'game.mjs'), 'minigame', `--frames=${n}`], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 26 });
    const row = ['minigame'];
    for (const label of ['native', 'prism']) {
      const m = new RegExp(`^${label}: (\\d+) frames \\(last at instruction \\d+\\): (\\d+) identical`, 'm').exec(r.stdout);
      const ok = m && +m[1] === n && m[1] === m[2];
      if (!ok) bad++;
      row.push(`${label} ${m ? `${m[2]}/${m[1]}` : `failed (${(r.stderr || r.stdout).trim().split('\n').pop()})`}${ok ? '' : ' !'}`);
    }
    console.log(row.join('  '));
  }
  console.log(bad ? `${bad} runs differ from MIRAGE` : 'all identical to MIRAGE');
  process.exit(bad ? 1 : 0);
}
