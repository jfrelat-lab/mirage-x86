// web.mjs <port> <path,path...> <command...> -- a case's server (a framework's dev or production server)
// started, waited for, asked for each path, then stopped: each answer printed as its status, its type and
// its text (the page with its scripts, styles, comments and tags taken out), what a visitor reads. The
// npm corpus (tools/npm-corpus/cases.mjs) copies it into a case's files; it runs the same on Node and on
// MIRAGE. The server's own output goes to server.log.
import { spawn } from 'child_process';
import { openSync } from 'fs';

const [port, paths, ...cmd] = process.argv.slice(2);
const log = openSync('server.log', 'w');
const c = spawn(cmd[0] === 'node' ? process.execPath : cmd[0], cmd.slice(1), { stdio: ['ignore', log, log], detached: true, env: { ...process.env, PORT: port } });
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();
const base = 'http://127.0.0.1:' + port;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 2400 && !up; i++) { try { await fetch(base + '/', { signal: AbortSignal.timeout(600000) }); up = true; } catch { await sleep(250); } }
if (!up) console.log('no server on port', port);
else {
  for (const p of paths.split(',')) {
    const r = await fetch(base + p);
    console.log(p, r.status, (r.headers.get('content-type') || '').split(';')[0], text(await r.text()));
  }
}
try { process.kill(-c.pid, 'SIGKILL'); } catch { c.kill('SIGKILL'); }
process.exit(0);
