// tools/node/image.mjs -- linux/oasis-node's own tools, run in the image on the command line (tools/oasis.mjs
// run): bash is the shell, GNU coreutils answer before BusyBox, and git makes a repository -- init, add,
// status, diff, two commits, log. Git's answers are checked against git's own object format: the blob,
// tree and commit hashes are computed here from the same bytes (SHA-1 over "<type> <size>\0<body>"), so
// the commits' ids are those any git on any host gives for that content, author and date.
//
//   node tools/node/image.mjs [image]          default linux/oasis-node (also linux/oasis-npm-11.20, whose npm
//                                              scripts bash runs); the first run fetches its Debian packages
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const image = process.argv[2] || 'linux/oasis-node';
const npm = /npm/.test(image);       // linux/oasis-npm-11.20: npm's scripts run by bash too (BusyBox's sh has no $BASH_VERSION)
const script = `
echo "shell $0 $BASH_VERSION"
ls --version | head -1
mkdir -p /tmp/repo && cd /tmp/repo
printf 'hello\\n' > a.txt
git init -q -b main . && git config user.name Test && git config user.email t@example.com
git add a.txt && GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z' git commit -q -m first
printf 'hello\\nworld\\n' > a.txt
git status --short
git diff --stat
git add -A && GIT_AUTHOR_DATE='2026-01-02T00:00:00Z' GIT_COMMITTER_DATE='2026-01-02T00:00:00Z' git commit -q -m second
git log --format='%H %an <%ae> %s'
` + (npm ? `mkdir -p /tmp/p && cd /tmp/p && echo '{"scripts":{"b":"echo npm runs its scripts with bash $BASH_VERSION"}}' > package.json && npm run -s b
` : '');

// What git writes for that history.
const sha = (type, body) => createHash('sha1').update(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body])).digest();
const tree = (content) => sha('tree', Buffer.concat([Buffer.from('100644 a.txt\0'), sha('blob', Buffer.from(content))]));
const commit = (content, parent, when, msg) => sha('commit', Buffer.from(`tree ${tree(content).toString('hex')}\n${parent ? `parent ${parent.toString('hex')}\n` : ''}` +
  `author Test <t@example.com> ${when} +0000\ncommitter Test <t@example.com> ${when} +0000\n\n${msg}\n`));
const first = commit('hello\n', null, Date.parse('2026-01-01T00:00:00Z') / 1000, 'first');
const second = commit('hello\nworld\n', first, Date.parse('2026-01-02T00:00:00Z') / 1000, 'second');
const want = ['shell /bin/bash 5.2.37(1)-release', 'ls (GNU coreutils) 9.7', ' M a.txt', ' a.txt | 1 +', ' 1 file changed, 1 insertion(+)',
  `${second.toString('hex')} Test <t@example.com> second`, `${first.toString('hex')} Test <t@example.com> first`, ...(npm ? ['npm runs its scripts with bash 5.2.37(1)-release'] : [])].join('\n');

const t0 = Date.now();
const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'oasis.mjs'), 'run', image, '--terminal', '-c', script], { encoding: 'utf8', timeout: 900000, stdio: ['ignore', 'pipe', 'pipe'] });
const got = (r.stdout || '').replace(/\r/g, '').trim();
const same = got === want;
console.log(same ? `image: the same (${((Date.now() - t0) / 1000).toFixed(1)} s)` : `image: differs\n--- want\n${want}\n--- got\n${got}\n${(r.stderr || '').slice(-2000)}`);
process.exit(same ? 0 : 1);
