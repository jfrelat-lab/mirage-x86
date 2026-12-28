// The databases of Android's applications (src/android/sql.js) against SQLite itself: tools/android/sql.txt holds the
// statements ("sql @@ its arguments", "# new": an empty database), answers.txt.gz what SQLite said to each, and
// kept.db.gz a file it wrote, with rows over several pages, an index, holes and a column added later.
//
//   node tools/test-sql.mjs [--capture]
//
// --capture asks Node's own SQLite again. Left out of sql.txt: a number over 1e15 as text and the words of two errors,
// which SQLite's versions do not agree on, and "x" as a text where no column has that name, which Android still takes.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { Database, opened } from '../src/android/sql.js';

const at = (n) => new URL(`./android/${n}`, import.meta.url), CHANGES = /^\s*(insert|update|delete|replace)/i;
const show = (v) => (v === null ? 'NULL' : typeof v === 'bigint' ? `${v}` : typeof v === 'number' ? `${v}r` : typeof v === 'string' ? JSON.stringify(v) : `x${Buffer.from(v).toString('hex')}`), rows = (l) => l.map((x) => x.map(show).join()).join(' | ');
const cases = () => readFileSync(at('sql.txt'), 'utf8').split('\n').filter((l) => l.trim() && (!l.startsWith('#') || l.startsWith('# new'))).map((l) => { const [sql, a = '[]'] = l.split(' @@ '); return { sql, args: l.startsWith('#') ? [] : JSON.parse(a).map((x) => (Number.isInteger(x) ? BigInt(x) : x)) }; });
const KEPT = ['SELECT * FROM a ORDER BY id', 'SELECT * FROM "my t"', 'PRAGMA user_version'];

/** Every answer of ours, a line each. */
function ours() {
  let d = new Database(); const ask = (sql, args = []) => { try { const q = d.run(sql, args); return q.cols.length ? `${q.cols.join()} ${rows(q.rows)}` : CHANGES.test(sql) ? `changes ${q.changes}` : 'ok'; } catch (e) { return e.constructor.name === 'SqlError' ? `error ${e.message}` : `! ${e.stack}`; } };
  const out = cases().map(({ sql, args }) => (sql.startsWith('#') ? ((d = new Database()), sql) : ask(sql, args))); d = opened(new Uint8Array(gunzipSync(readFileSync(at('kept.db.gz'))))); return [...out, ...KEPT.map((q) => rows(d.run(q).rows))];
}

/** { asked, wrong: ["statement: got, not want"] }. */
export function testSql() {
  const got = ours(), want = gunzipSync(readFileSync(at('answers.txt.gz'))).toString().split('\n'), names = [...cases().map((c) => c.sql), ...KEPT];
  return { asked: want.length, wrong: want.flatMap((w, i) => (w === got[i] ? [] : [`${names[i]}: ${String(got[i]).slice(0, 200)}, not ${w.slice(0, 200)}`])) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--capture')) {
    const { DatabaseSync } = await import('node:sqlite'), file = `${tmpdir()}/mirage-kept-${process.pid}.db`; let d = new DatabaseSync(':memory:');
    const all = (sql, args = []) => { const s = d.prepare(sql); s.setReadBigInts(true); s.setReturnArrays(true); return s.all(...args); };
    const ask = (sql, args) => { try { const s = d.prepare(sql), cols = s.columns().map((c) => c.name); if (cols.length) return `${cols.join()} ${rows(all(sql, args))}`; const q = s.run(...args); return CHANGES.test(sql) ? `changes ${q.changes}` : 'ok'; } catch (e) { return `error ${e.message}`; } };
    const out = cases().map(({ sql, args }) => (sql.startsWith('#') ? ((d = new DatabaseSync(':memory:')), sql) : ask(sql, args)));
    try {
      d = new DatabaseSync(file); d.exec('PRAGMA user_version = 7; CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, n TEXT, r REAL, b BLOB); CREATE INDEX i ON a (n); CREATE TABLE "my t" (x, y UNIQUE);');
      const s = d.prepare('INSERT INTO a (n, r, b) VALUES (?, ?, ?)'); for (let i = 0; i < 600; i++) s.run(i % 7 ? `name ${i} é` : null, i % 3 ? i / 2 : i, i % 200 ? new Uint8Array([i & 255]) : new Uint8Array(9000).fill(i / 200 + 1));
      d.exec('DELETE FROM a WHERE id > 590; INSERT INTO "my t" VALUES (-1, 9e9), (-70000, 1), (5000000000, x\'01\'), (0, \'z\'), (-9223372036854775807, NULL); ALTER TABLE a ADD COLUMN late INTEGER DEFAULT 4;'); out.push(...KEPT.map((q) => rows(all(q)))); d.close();
      writeFileSync(at('kept.db.gz'), gzipSync(readFileSync(file))); writeFileSync(at('answers.txt.gz'), gzipSync(out.join('\n')));
    } finally { rmSync(file, { force: true }); }
  }
  const { asked, wrong } = testSql(); for (const w of wrong) console.log(w); console.log(`sql: ${asked} statements, ${wrong.length} not as SQLite's`); process.exit(wrong.length ? 1 : 0);
}
