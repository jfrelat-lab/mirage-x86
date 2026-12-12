// privacy.mjs — nothing of the builder's machine leaves in a deployed site: its home directory, its user name,
// its host name, the e-mail addresses its git knows, in any file, text or binary. tools/deploy.mjs (and
// OASIS's) refuses to upload a directory where one is found.
//
//   node tools/privacy.mjs <dir>        the files that name one, and where; exit 1 if any
//
// Each word is looked for as written and as a build mangles it: a path's separators turned into `_`
// (/Users/me/.cache -> _Users_me__cache, a C++ static constructor's symbol), `.` and `-` too, and in
// any case for the user name. More words: PRIVATE_WORDS="a,b". A word shorter than 5 characters is
// left out (it would be found everywhere).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, userInfo, hostname } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The words this machine would leak: as found, and mangled the ways a compiler or a bundler writes them. */
export function privateWords(extra = []) {
  const git = (k) => spawnSync('git', ['config', '--get-all', k], { encoding: 'utf8' }).stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  const user = (() => { try { return userInfo().username; } catch { return ''; } })();
  const host = hostname().replace(/\.local$/, '');
  const emails = git('user.email').filter((e) => !/noreply/i.test(e));
  const base = [homedir(), user, host, ...emails, ...emails.map((e) => e.split('@')[0]), ...extra, ...String(process.env.PRIVATE_WORDS || '').split(',')]
    .map((s) => s.trim()).filter((s) => s.length >= 5);
  const out = new Set();
  for (const w of base) {
    out.add(w); out.add(w.replace(/[/\\.\-@]/g, '_'));
    if (w.startsWith('/')) out.add(w.slice(1)), out.add(w.slice(1).replace(/[/\\.\-@]/g, '_'));
  }
  return [...out].filter((w) => w.length >= 5);
}

/** [{ file, word, at, context }] for every file under `dir` that names one of `words` (the user name in any case). */
export function privateHits(dir, words = privateWords()) {
  const needles = words.flatMap((w) => [...new Set([w, w.toLowerCase(), w.toUpperCase()])].map((s) => ({ w, b: Buffer.from(s, 'latin1') })));
  const hits = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f), st = statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      const b = readFileSync(p);
      for (const { w, b: n } of needles) {
        const at = b.indexOf(n);
        if (at < 0) continue;
        const ctx = b.subarray(Math.max(0, at - 30), at + n.length + 30).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
        hits.push({ file: relative(dir, p), word: w, at, context: ctx });
        break;
      }
    }
  };
  walk(dir);
  return hits;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node tools/privacy.mjs <dir>'); process.exit(2); }
  const hits = privateHits(dir);
  for (const h of hits) console.log(`${h.file} @${h.at}: ${h.context}`);
  console.error(hits.length ? `privacy: ${hits.length} file(s) name this machine` : 'privacy: nothing of this machine');
  process.exit(hits.length ? 1 : 0);
}
