#!/usr/bin/env node
// oasis.mjs — OASIS: images of the period PC, run on MIRAGE (ROADMAP O1-O2; the format is
// docs/OASIS.md).
//
//   node tools/oasis.mjs list                       the images in oasis/images/
//   node tools/oasis.mjs inspect <image>            its manifest, and which layers are cached
//   node tools/oasis.mjs pull <image>               fetch and unpack its remote layers into the cache
//   node tools/oasis.mjs import docker://[i386/]<name>[:tag] [--as=<image>] [--platform=linux/amd64]
//                                                   an official image of Docker Hub's, pulled from its registry (no Docker):
//                                                   alpine is its amd64 build (cpu64), i386/alpine its 386 one
//   node tools/oasis.mjs import docker-local://<name>[:tag] [--as=<image>]
//                                                   an image the local Docker has (docker image save; nothing
//                                                   fetched): amd64 ones run on cpu64 (src/cpu64/linux64.js).
//                                                   Written as linux/local-docker-<name>-<arch>.json, kept local
//   node tools/oasis.mjs run <image> [args...]      run it (pulls first if needed); --user=<name> names the Linux user
//                                                   (default $OASIS_USER, else this computer's login)
//   node tools/oasis.mjs serve [--open]             every image, for machines.html (Linux images need it)
//   node tools/oasis.mjs serve --static             the files and the oasis-fetch relay only, as a static host
//                                                   with functions/oasis-fetch.js serves them: pages build images themselves
//   node tools/oasis.mjs index                      write oasis/index.json, the list oasis.html reads
//       --window      in a window of its own: the system's Chrome or Edge in app mode, else the browser
//       --terminal    in this terminal: its output on stdout, our stdin as its keyboard
//       --net         a Linux program in the terminal reaches the Internet (TCP, names); --net=all: this machine and its network too
//       --serve       a window's page, served without opening it (prints the URL; for tests)
//       (default: the image's `output`)
//
// <image> is a name under oasis/images/ (dos/c-dogs) or a path to a manifest. The cache is
// $OASIS_CACHE or ~/.cache/oasis: one directory per layer, named by the hash of its source.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, lstatSync, readlinkSync,
  symlinkSync, rmSync, mkdtempSync, copyFileSync, renameSync, chmodSync, cpSync, utimesSync } from 'fs';
import { createHash } from 'crypto';
import { gunzipSync, inflateRawSync } from 'zlib';
import { join, dirname, resolve, relative, basename, extname } from 'path';
import { homedir, tmpdir, platform, userInfo } from 'os';
import { spawn, spawnSync } from 'child_process';
import { createServer } from 'http';
import { fileURLToPath, pathToFileURL } from 'url';
import { imageFrom, imagePath, imageName, RENAMED } from '../src/oasis-components.js';
import { entryWords } from '../src/oasis-docker.js';
import { xzDecompress } from '../src/xz.js';
import { prismKey, prismName, layerJson, prismPlaced } from '../src/prism/layer.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
import { HUB } from './oasis-hub.mjs';
// A page's files: those of a checkout laid over MIRAGE's ($OASIS_OVERLAY: OASIS's pages), the hub's, then MIRAGE's.
const OVERLAY = process.env.OASIS_OVERLAY ? resolve(process.env.OASIS_OVERLAY) : null;
const overlay = (rel) => { for (const b of [OVERLAY, HUB, ROOT]) { if (!b) continue; const p = join(b, rel); if ((p === b || p.startsWith(b + '/')) && existsSync(p)) return p; } return null; };
/** The user's name inside a Linux image: --user=<name>, else $OASIS_USER, else this computer's login. */
const hostUser = () => { const a = process.argv.find((x) => x.startsWith('--user=')); if (a) return a.slice(7); if (process.env.OASIS_USER) return process.env.OASIS_USER; try { return userInfo().username; } catch { return 'player'; } };
const IMAGES = join(HUB, 'oasis', 'images');
const CACHE = process.env.OASIS_CACHE || join(homedir(), '.cache', 'oasis');
let SERVE_ONLY = false, STATIC_ONLY = false;

// ---- images ---------------------------------------------------------------------------------------
// An image by its name (linux/doom:prism, src/oasis-components.js's imagePath) or a manifest's path, its
// `from` base's layers under its own and its { oasis } components laid (imageFrom).
function readImage(name) {
  if (RENAMED[name]) { console.error(`oasis: ${name} is now ${RENAMED[name]}`); name = RENAMED[name]; }
  const p = existsSync(name) && name.endsWith('.json') ? resolve(name) : join(IMAGES, imagePath(name));
  if (!existsSync(p)) {
    const dir = join(IMAGES, name.split(':')[0]), tags = existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : [];
    throw new Error(tags.length && !name.includes(':') ? `oasis: ${name} is a repository of tags: ${tags.map((t) => `${name}:${t}`).join(', ')}` : `oasis: no image "${name}" (looked for ${relative(process.cwd(), p)})`);
  }
  const m = JSON.parse(readFileSync(p, 'utf8'));
  if (m.oasis !== 1) throw new Error(`oasis: ${p} is not an OASIS v1 manifest`);
  return { m: { ...m, name: m.name || name }, p };
}
function findImage(name) {
  const { m, p } = readImage(name);
  return { ...imageFrom(m, (n) => readImage(n).m), path: p };
}
function listImages(dir = IMAGES, pre = '') {
  const out = [];
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...listImages(p, pre + f + '/'));
    else if (f.endsWith('.json')) out.push(imageName(pre + f));
  }
  return out;
}

// ---- layers ---------------------------------------------------------------------------------------
// A layer is a source of files. Local ones (repository paths) are used where they are; remote ones
// (URLs, Debian packages, Docker images) are fetched once and unpacked into the cache.
const isUrl = (s) => /^https?:\/\//.test(s);
// A manifest's path: the hub's (oasis/files/...), else this repository's (vendor/prism/..., examples/...).
const local = (s) => { const p = resolve(HUB, s); return existsSync(p) || s.startsWith('/') ? p : resolve(ROOT, s); };
// gzip by its bytes, not its name, as src/oasis-layers.js decides: a server that sends a .tar.gz with
// Content-Encoding: gzip (ferzkopp.net's SDL2_gfx) has it decoded by fetch on the way, a plain tar.
const gzipped = (b) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
const layerKey = (l) => createHash('sha256').update(layerJson(l)).digest('hex').slice(0, 16);
const cacheDir = (l) => join(CACHE, 'layers', layerKey(l));
const needsPull = (l) => (l.tar || l.deb || l.docker || l.dockerLocal || l.lha || l.wise || l.didi || l.busybox || l.member || ((l.zip || l.file || l.gz) && isUrl(l.zip || l.file || l.gz)));

async function fetchBytes(src) {
  if (!isUrl(src)) return readFileSync(local(src));
  process.stderr.write(`oasis: fetching ${src}\n`);
  const r = await fetch(src);
  if (!r.ok) throw new Error(`oasis: ${src}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** ustar / GNU tar, as `docker export` and Debian packages write it: files, directories, symbolic
 *  and hard links, long names. Device nodes and FIFOs are skipped (MIRAGE-LINUX provides /dev). */
function untar(buf, dest, { whiteouts = false, strip = 0, skip = null } = {}) {
  let o = 0, longName = null;
  const str = (a, n) => { let s = ''; for (let i = 0; i < n && buf[a + i]; i++) s += String.fromCharCode(buf[a + i]); return s; };
  const oct = (a, n) => parseInt(str(a, n).trim() || '0', 8);
  const hard = [];
  while (o + 512 <= buf.length) {
    if (buf[o] === 0) break;
    let name = longName || (str(o + 345, 155) ? str(o + 345, 155) + '/' : '') + str(o, 100);
    longName = null;
    const size = oct(o + 124, 12), type = String.fromCharCode(buf[o + 156] || 48), link = str(o + 157, 100);
    const mode = oct(o + 100, 8), mtime = oct(o + 136, 12);
    const data = buf.subarray(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = Buffer.from(data).toString('latin1').replace(/\0.*$/s, ''); continue; }   // GNU long name
    if (type === 'x' || type === 'g') continue;                                // pax headers
    name = name.replace(/^\.?\/+/, '');
    if (!name || name.split('/').includes('..')) continue;
    if (strip) { const parts = name.replace(/\/+$/, '').split('/'); if (parts.length <= strip) continue; name = parts.slice(strip).join('/'); }   // tar --strip-components
    if (whiteouts && /(^|\/)\.wh\./.test(name)) continue;            // a Docker layer's whiteouts: applied before (dockerLayer)
    if (skip && skip.some((s) => (s.endsWith('/') ? (name + '/').startsWith(s) : name === s))) continue;   // a deb layer's `skip`
    const to = join(dest, name);
    if (type === '5') { mkdirSync(to, { recursive: true }); continue; }
    mkdirSync(dirname(to), { recursive: true });
    if (existsSync(to) || isLink(to)) rmSync(to, { recursive: true, force: true });
    if (type === '2') { symlinkSync(link, to); continue; }
    if (type === '1') { hard.push([link.replace(/^\.?\/+/, '').split('/').slice(strip).join('/'), to]); continue; }
    if (type !== '0' && type !== '7') continue;                                // 3 4 6: devices, FIFOs
    writeFileSync(to, data, { mode: mode & 0o777 });
    utimesSync(to, mtime, mtime);                                             // the package's date, as a page's tree has it: GIMP's list of plug-ins checks it
  }
  for (const [from, to] of hard) { try { copyFileSync(join(dest, from), to); } catch { /* target outside */ } }
}
const isLink = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** A Debian package: an `ar` archive whose data.tar.{gz,xz} is the file tree. */
function undeb(buf, dest, skip = null) {
  if (buf.toString('latin1', 0, 8) !== '!<arch>\n') throw new Error('oasis: not a .deb');
  let o = 8;
  while (o + 60 <= buf.length) {
    const name = buf.toString('latin1', o, o + 16).trim().replace(/\/$/, ''), size = parseInt(buf.toString('latin1', o + 48, o + 58), 10);
    const data = buf.subarray(o + 60, o + 60 + size);
    if (name === 'data.tar.gz') { untar(gunzipSync(data), dest, { skip }); return; }
    if (name === 'data.tar') { untar(data, dest, { skip }); return; }
    if (name === 'data.tar.xz') { untar(Buffer.from(xzDecompress(data)), dest, { skip }); return; }
    if (name.startsWith('data.tar')) throw new Error(`oasis: ${name} in a .deb is not supported yet`);
    o += 60 + size + (size & 1);
  }
  throw new Error('oasis: no data.tar in the .deb');
}

/**
 * A Docker image's layer over what the layers below it made in `dest`: its whiteouts first -- ".wh.<name>"
 * removes <name>, ".wh..wh..opq" what its directory held -- then its files (src/oasis-docker.js's applyLayer).
 */
async function dockerLayer(buf, dest) {
  const { applyLayer } = await import(join(ROOT, 'src', 'oasis-docker.js'));
  const { tarEntries } = await import(join(ROOT, 'src', 'oasis-layers.js'));
  const zstd = buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd;   // a tar+zstd layer: Node's own zstd
  const tar = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : zstd ? (await import('zlib')).zstdDecompressSync(buf) : buf;
  const inside = (p) => { const to = join(dest, p); return relative(dest, to).startsWith('..') ? null : to; };
  applyLayer(tarEntries(tar), {
    remove: (p) => { const to = inside(p); if (to) rmSync(to, { recursive: true, force: true }); },
    children: (d) => { const to = inside(d || '.'); try { return to && !isLink(to) ? readdirSync(to) : []; } catch { return []; } },
    add: () => untar(tar, dest, { whiteouts: true }),
  });
}

async function pullLayer(l) {
  const dir = cacheDir(l);
  if (existsSync(join(dir, '.oasis-done'))) return dir;
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  if (l.docker) {
    // Pulled from Docker Hub's registry itself (src/oasis-docker.js): no docker command, no daemon.
    const { dockerRef, dockerPull, registryClient } = await import(join(ROOT, 'src', 'oasis-docker.js'));
    const { repo, ref } = dockerRef(l.docker);
    const { layers } = await dockerPull(registryClient(), repo, ref, l.platform || null, (t) => process.stderr.write(`oasis: ${t}\n`), { maxBytes: 0 });   // on disk: no page's cap
    for (const { bytes } of layers) await dockerLayer(Buffer.from(bytes), dir);
  } else if (l.dockerLocal) {
    // An image of the local Docker daemon, by its id: `docker image save` writes its layers (and manifest.json, which
    // orders them), laid over one another as the registry's are. Nothing is fetched; the image must be there.
    const want = l.platform || 'linux/amd64', ref = l.id || l.dockerLocal;
    const plat = spawnSync('docker', ['image', 'inspect', '-f', '{{.Os}}/{{.Architecture}}', ref], { encoding: 'utf8' });
    if (plat.status !== 0) throw new Error(`oasis: the local Docker has no image ${ref} (docker pull --platform ${want} ${l.dockerLocal})`);
    if (plat.stdout.trim() !== want) throw new Error(`oasis: the local ${ref} is ${plat.stdout.trim()}, not ${want}`);
    const tmp = mkdtempSync(join(tmpdir(), 'oasis-save-')), file = join(tmp, 'image.tar');
    try {
      const r = spawnSync('docker', ['image', 'save', '-o', file, ref], { stdio: ['ignore', 'inherit', 'inherit'] });
      if (r.status !== 0) throw new Error(`oasis: docker image save ${ref} failed`);
      const { tarEntries } = await import(join(ROOT, 'src', 'oasis-layers.js'));
      const entries = new Map(tarEntries(readFileSync(file)).map((e) => [e.path, e]));
      const manifest = JSON.parse(Buffer.from(entries.get('manifest.json').data).toString('utf8'));
      process.stderr.write(`oasis: ${l.dockerLocal}: ${manifest[0].Layers.length} layers from the local Docker\n`);
      for (const p of manifest[0].Layers) await dockerLayer(Buffer.from(entries.get(p).data), dir);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } else if (l.deb) { const b = await fetchBytes(l.deb); if (l.integrity) await (await import(join(ROOT, 'src', 'oasis-layers.js'))).checkIntegrity(b, l, l.deb); undeb(b, l.into ? join(dir, l.into) : dir, l.skip); }
  else if (l.tar) { const b = await fetchBytes(l.tar); if (l.integrity) await (await import(join(ROOT, 'src', 'oasis-layers.js'))).checkIntegrity(b, l, l.tar); untar(Buffer.from(await (await import(join(ROOT, 'src', 'oasis-layers.js'))).unpackTar(b)), l.into ? join(dir, l.into) : dir, { strip: l.strip || 0 }); }
  else if (l.busybox) {                // a static busybox, and a link per applet as `busybox --install -s` makes
    const bin = join(dir, l.into || 'bin'); mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'busybox'), isUrl(l.busybox) ? await fetchBytes(l.busybox) : readFileSync(local(l.busybox))); chmodSync(join(bin, 'busybox'), 0o755);
    // The applets are the binary's own answer to --list, run on MIRAGE-LINUX itself.
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'linux', 'run.mjs'), join(bin, 'busybox'), '--list'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`oasis: busybox --list: ${r.stderr}`);
    for (const a of r.stdout.split('\n').map((x) => x.trim()).filter((x) => x && x !== 'busybox' && !x.includes('/'))) {
      try { symlinkSync('busybox', join(bin, a)); } catch { /* already there */ }
    }
  }
  else if (l.zip && l.files && !l.lha) { // files of a ZIP, each put where `files` says (an intro's dropper from its party archive)
    const { unzip, deice } = await import(join(ROOT, 'src', 'zip.js'));
    const zb = isUrl(l.zip) ? await fetchBytes(l.zip) : readFileSync(local(l.zip));
    const entries = await deice(await unzip(new Uint8Array(zb)));   // id's shareware: the files of the archive its installer joins
    for (const [from, to] of Object.entries(l.files)) {
      const f = entries.find((e) => e.path === from);
      if (!f) throw new Error(`oasis: ${from} is not in ${l.zip}`);
      mkdirSync(dirname(join(dir, to)), { recursive: true }); writeFileSync(join(dir, to), f.bytes);
    }
  }
  else if (l.zip && l.unzip) {           // a whole ZIP under `into`, in a Linux tree (CPython's WASI build in /usr/local)
    const { unzip } = await import(join(ROOT, 'src', 'zip.js'));
    const zb = isUrl(l.zip) ? await fetchBytes(l.zip) : readFileSync(local(l.zip));
    if (l.integrity) await (await import(join(ROOT, 'src', 'oasis-layers.js'))).checkIntegrity(zb, l, l.zip);
    const relOf = (path) => path.split('/').slice(l.strip || 0).join('/');   // `strip` and `skip`, as src/oasis-layers.js
    const want = l.skip && l.skip.length ? (path) => !l.skip.some((s) => (s.endsWith('/') ? (relOf(path) + '/').startsWith(s) : relOf(path) === s)) : null;
    for (const f of await unzip(new Uint8Array(zb), { dirs: true, want })) {
      const rel = relOf(f.path); if (!rel) continue;
      const to = join(dir, l.into || '', rel);   // no `into`: at the top (a DOS image's directory)
      if (f.dir) { mkdirSync(to, { recursive: true }); continue; }
      mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.bytes, f.mode ? { mode: f.mode } : {});
    }
  }
  else if (l.zip && l.member) {         // a tar inside a ZIP (id's doomsrc.zip holds linuxdoom-1.10.src.tgz)
    const { unzip } = await import(join(ROOT, 'src', 'zip.js'));
    const zb = isUrl(l.zip) ? await fetchBytes(l.zip) : readFileSync(local(l.zip));
    const inner = (await unzip(new Uint8Array(zb))).find((f) => f.path.toLowerCase() === l.member.toLowerCase());
    if (!inner) throw new Error(`oasis: ${l.member} is not in ${l.zip}`);
    untar(gzipped(inner.bytes) ? gunzipSync(inner.bytes) : Buffer.from(inner.bytes), l.into ? join(dir, l.into) : dir);
  }
  else if (l.lha) {                     // an LHA archive inside a ZIP (Quake's resource.1): the files `files` names, renamed
    const { unzip } = await import(join(ROOT, 'src', 'zip.js')), { unlha } = await import(join(ROOT, 'src', 'lha.js'));
    const zb = isUrl(l.zip) ? await fetchBytes(l.zip) : readFileSync(local(l.zip));
    const inner = (await unzip(new Uint8Array(zb))).find((f) => f.path.toLowerCase() === l.lha.toLowerCase());
    if (!inner) throw new Error(`oasis: ${l.lha} is not in ${l.zip}`);
    const base = l.into ? join(dir, l.into) : dir;
    for (const f of unlha(inner.bytes)) {
      const to = l.files ? l.files[f.path] : f.path;
      if (!to) continue;
      mkdirSync(dirname(join(base, to)), { recursive: true }); writeFileSync(join(base, to), f.bytes);
    }
  }
  else if (l.wise) {                    // a Wise installer's files (Half-Life's Uplink demo), read, not run
    const { wiseLayer } = await import(join(ROOT, 'src', 'wise.js'));
    const wb = isUrl(l.wise) ? await fetchBytes(l.wise) : readFileSync(local(l.wise));
    for (const f of await wiseLayer(new Uint8Array(wb), l, async (d) => new Uint8Array(inflateRawSync(d)))) {
      mkdirSync(dirname(join(dir, f.to)), { recursive: true }); writeFileSync(join(dir, f.to), f.bytes);
    }
  }
  else if (l.didi) {                    // an Epic MegaGames installer's files (Jazz Jackrabbit 2), read, not run
    const { didiLayer } = await import(join(ROOT, 'src', 'didi.js'));
    const db = isUrl(l.didi) ? await fetchBytes(l.didi) : readFileSync(local(l.didi));
    for (const f of didiLayer(new Uint8Array(db), l)) { mkdirSync(dirname(join(dir, f.to)), { recursive: true }); writeFileSync(join(dir, f.to), f.bytes); }
  }
  else {                                                                       // a remote zip, file or gz
    const src = l.zip || l.file || l.gz, b = await fetchBytes(src);
    writeFileSync(join(dir, basename(src.split('?')[0]).replace(/\.gz$/, l.gz ? '' : '.gz')), l.gz ? gunzipSync(b) : b);
  }
  writeFileSync(join(dir, '.oasis-done'), JSON.stringify(l));
  return dir;
}
/** A whole ZIP under `into`, in a Linux tree: unpacked there (a cache of its own: DOS and Win32 read
 *  the archive itself from theirs). */
const unpacked = (l) => (l.zip && (l.into || l.unzip) && !l.member && !l.files && !l.lha ? { ...l, unzip: true } : null);
/** The worlds whose files are a Linux tree: Linux's own, and an Android package's. */
const onLinux = (img) => img.world === 'linux' || img.world === 'android';
async function pull(img) {
  for (const l of img.layers || []) if (!l.build && needsPull(l)) await pullLayer(onLinux(img) && unpacked(l) ? unpacked(l) : l);
  if (onLinux(img) && (img.layers || []).some((l) => l.run)) await linuxRoot(img);   // builds its `run` layers
}

/** A `run` layer: a command run once on MIRAGE-LINUX over the layers before it, what it wrote kept as
 *  a layer — a Dockerfile's RUN. Its cache key covers every layer up to it, local files' bytes too,
 *  so changing anything below builds it again. */
const chainStep = (chain, l) => {
  const h = createHash('sha256').update(chain).update(layerJson(l));
  const src = l.file || l.gz || l.zip;
  if (src && !isUrl(src) && existsSync(local(src))) h.update(readFileSync(local(src)));
  return h.digest('hex');
};
const RUN_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';   // Docker's default PATH for a RUN
const runDir = (chain) => join(CACHE, 'layers', 'run-' + chain.slice(0, 16));
async function runLayer(l, root, dir) {
  if (existsSync(join(dir, '.oasis-done'))) return dir;
  const tmp = dir + '.part';
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const spec = join(CACHE, 'run-' + process.pid + '-build.json');
  writeFileSync(spec, JSON.stringify({ dirs: root.dirs, files: [...root.files], links: [...root.links], mkdirs: [...root.mkdirs] }));
  process.stderr.write(`oasis: building a layer: ${l.run} (in ${l.cwd || '/'})\n`);
  const t0 = Date.now();
  const code = await new Promise((ok) => {
    const p = spawn(process.execPath, [join(ROOT, 'tools', 'linux', 'run.mjs'), '/bin/sh', '-c', l.run], { stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, MIRAGE_LXROOTSPEC: spec, MIRAGE_LXCWD: l.cwd || '/', MIRAGE_LXCOMMIT: tmp, MIRAGE_LXENV: JSON.stringify({ PATH: RUN_PATH, ...(l.env || {}) }), MIRAGE_CPU: l.cpu || '686' } });
    p.on('exit', (c) => ok(c));
  });
  rmSync(spec, { force: true });
  if (code !== 0 || !existsSync(join(tmp, '.oasis-gone'))) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`oasis: the layer "${l.run}" failed (status ${code})`); }
  writeFileSync(join(tmp, '.oasis-done'), JSON.stringify(l));
  rmSync(dir, { recursive: true, force: true }); renameSync(tmp, dir);
  process.stderr.write(`oasis: layer built in ${Math.round((Date.now() - t0) / 1000)} s -> ${dir}\n`);
  return dir;
}

/** The image's file tree as an ordered list of host directories (later layers win), plus the
 *  files, links and directories laid on top — what MIRAGE-LINUX reads lazily through lx.host.
 *  A layer with "build": true is not in it, as a Dockerfile's build stage: only the prism layers above it
 *  (and the build layers) see what it lays, pulled when one of them has to be compiled. */
async function linuxRoot(img) {
  const dirs = [], files = new Map(), links = new Map(), mkdirs = new Set();
  const lay = (to, host) => { links.delete(to); files.set(to, host); }, link = (p, t) => { files.delete(p); links.set(p, t); };   // the later wins
  let chain = '';
  for (const [i, l] of (img.layers || []).entries()) {
    if (l.build) continue;
    chain = chainStep(chain, l);
    if (l.run) dirs.push(await runLayer(l, { dirs: [...dirs], files, links, mkdirs }, runDir(chain)));
    else if (l.dir) dirs.push(local(l.dir));
    else if (l.tar || l.deb || l.docker || l.dockerLocal || l.lha || l.wise || l.didi || l.busybox || (l.zip && (l.member || l.files))) dirs.push(await pullLayer(l));
    else if (unpacked(l)) dirs.push(await pullLayer(unpacked(l)));
    else if (l.gz || l.file) {
      const src = l.gz || l.file;
      let host = needsPull(l) ? join(await pullLayer(l), basename(src.split('?')[0]).replace(/\.gz$/, '')) : local(src);
      if (l.gz && !needsPull(l)) {                                                // a local .gz: unpacked once into the cache
        const out = join(cacheDir(l), basename(src).replace(/\.gz$/, ''));
        if (!existsSync(out)) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, gunzipSync(readFileSync(host))); }
        host = out;
      }
      lay(l.to, host);
    } else if (l.links) for (const [p, t] of Object.entries(l.links)) link(p, t);
    else if (l.mkdir) for (const p of [].concat(l.mkdir)) mkdirs.add(p);
    else if (l.hle) {                                                              // a command MIRAGE makes in JavaScript (src/node: node)
      const out = join(cacheDir(l), l.hle);
      if (!existsSync(out)) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, `\0hle ${l.hle}\n`); chmodSync(out, 0o755); }
      lay(l.to, out);
    } else if (l.prism) {
      const built = await prismBuild(l, () => {
        const below = img.layers.slice(0, i);
        return below.some((b) => b.build) ? linuxRoot({ ...img, layers: below.map((b) => ({ ...b, build: undefined })) }) : { dirs, files, links, mkdirs };
      }, img.layers.slice(0, i));
      // `"dos": true`: the program in PRISM's DOS .EXE (src/prism/layer.js prismPlaced), made beside the bundle (<name>.dos)
      let laid = built;
      if (l.dos) { laid = built + '.dos'; if (!existsSync(laid) || statSync(laid).mtimeMs < statSync(built).mtimeMs) writeFileSync(laid, await prismPlaced(l, readFileSync(built))); }
      lay(l.to, laid);
    }
  }
  return { dirs, files, links, mkdirs };
}

/**
 * An image's prism layers as the site publishes them: [{ l, key, out }], `out` the built
 * bundle, `key` what a page looks for (src/prism/layer.js). A layer with `src` is built with the image's tree.
 */
export async function prismLayers(name) {
  const img = findImage(name), seen = new Map();
  let root = null;
  for (const [i, l] of img.layers.entries()) {
    if (!l.prism) continue;
    const below = img.layers.slice(0, i), key = await prismKey(l, readFileSync(local(l.prism)), below);
    if (seen.has(key)) continue;
    if (l.src && !root) root = await linuxRoot(img);
    const laid = l.src ? root.files.get(l.to) : null;   // with `dos`, the .EXE beside the program (.dos): the program is what is published
    seen.set(key, { l, key, out: laid ? (l.dos ? laid.replace(/\.dos$/, '') : laid) : await prismBuild(l, null, below) });
  }
  return [...seen.values()];
}

/** A directory of an image's tree (linuxRoot's layers so far) copied out to `dest`, later layers over earlier ones. */
function treeCopy(root, src, dest) {
  const rel = src.replace(/^\/+|\/+$/g, '');
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dest, { recursive: true });
  for (const d of root.dirs) if (existsSync(join(d, rel))) cpSync(join(d, rel), dest, { recursive: true, force: true, verbatimSymlinks: true });
  for (const [p, host] of root.files) if (p.replace(/^\/+/, '').startsWith(rel + '/')) { const f = join(dest, p.replace(/^\/+/, '').slice(rel.length + 1)); mkdirSync(dirname(f), { recursive: true }); cpSync(host, f); }
  if (!readdirSync(dest).length) throw new Error(`oasis: ${src} is not in the image's tree (the layers below the prism layer)`);
  return dest;
}

// A target built by PRISM's own code (tools/hle.mjs's buildHleTarget), its variant folded in (src/target.js's
// loadTarget), and the files it read listed with their hashes beside it: its units and the headers it opened.
const TARGET_BUILD = `const [file, variant, out, src] = process.argv.slice(1);
  const fs = await import('node:fs'), { createHash } = await import('node:crypto'), { resolve } = await import('node:path');
  const { loadTarget, targetUnits } = await import('./src/target.js'), { buildHleTarget } = await import('./tools/hle.mjs');
  const target = loadTarget(file, variant || null);
  if (src) target.dir = src;   // the sources the image's layers laid
  const bytes = await buildHleTarget(target);
  fs.writeFileSync(out, bytes);
  const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(11, bytes.indexOf(10, 11))));
  const units = targetUnits(target, process.cwd()).units.filter((u) => u.file && fs.existsSync(u.file)).map((u) => [u.file, sha(u.file)]);
  const headers = (head.headers || []).map(([f, h]) => [resolve(target.dir, f), h]);
  fs.writeFileSync(out + '.reads', JSON.stringify([...units, ...headers]));`;

/**
 * { "prism": "<C source or PRISM target, from the repository's root>", "to": "/usr/bin/x" }: a program compiled by
 * the vendored PRISM (vendor/prism, its tools/hle.mjs build) into its executable (`\0hle prism\n`,
 * src/prism/worker.js runs it), once, cached under its key (src/prism/layer.js: PRISM's revision and the
 * source's bytes) -- a bundle runs only on the PRISM that emitted it, so the submodule moving builds it
 * again, and so does an edit of the source. tools/site.mjs publishes it under the same key.
 */
export async function prismBuild(l, root = null, below = []) {
  if (l.src && !root) throw new Error(`oasis: ${l.prism}: \`src\` is a directory of the image's tree, built with it`);
  const key = await prismKey(l, readFileSync(local(l.prism)), below);
  const out = join(CACHE, 'layers', key, prismName(l)), tmp = join(CACHE, 'layers', key, 'tmp', prismName(l));
  // A target's key is its .json's: the files it reads are named by the build, which wrote each one's hash
  // beside the bundle (out.reads: its units, and the headers PRISM opened). One that changed builds it again.
  const fresh = () => { try { return JSON.parse(readFileSync(out + '.reads', 'utf8')).every(([f, h]) => existsSync(f) && createHash('sha256').update(readFileSync(f)).digest('hex') === h); } catch { return true; } };
  if (existsSync(out) && fresh()) return out;
  if (existsSync(out)) process.stderr.write(`oasis: ${l.prism}: a file it is built from changed\n`);
  mkdirSync(dirname(tmp), { recursive: true });
  // The directory holding `src` is copied out, its siblings with it: a target's include paths may reach them
  // (../zlib-1.1.3 beside freeciv-2.6.11). Kept: out.reads names its files.
  const srcDir = l.src ? join(treeCopy(await root(), dirname(l.src), join(CACHE, 'layers', key, 'tree', dirname(l.src))), basename(l.src)) : '';
  if (l.src && !existsSync(srcDir)) throw new Error(`oasis: ${l.src} is not in the image's tree (the layers below the prism layer)`);
  process.stderr.write(`oasis: PRISM compiles ${l.prism}${l.src ? ` from ${l.src}` : ''}\n`);
  // Large programs recurse deeper than Node's default stack (PRISM's own tools run with this one). A C file is
  // compiled by src/prism/layer.js, the code a page runs; a target by PRISM's tools/hle.mjs (its sources on disk).
  const one = `const [src, out] = process.argv.slice(1); const { prismCompile } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'src', 'prism', 'layer.js')).href)});
    (await import('node:fs')).writeFileSync(out, await prismCompile(${JSON.stringify(l)}, (await import('node:fs')).readFileSync(src)));`;
  const r = /\.c$/.test(l.prism)
    ? spawnSync(process.execPath, ['--stack-size=7000', '--input-type=module', '-e', one, '--', local(l.prism), tmp], { stdio: ['ignore', 'ignore', 'inherit'] })
    : spawnSync(process.execPath, ['--stack-size=7000', '--input-type=module', '-e', TARGET_BUILD, '--', local(l.prism), l.variant || '', tmp, srcDir], { cwd: join(ROOT, 'vendor', 'prism'), stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0 || !existsSync(tmp)) throw new Error(`oasis: PRISM could not compile ${l.prism} (vendor/prism checked out?)`);
  if (existsSync(tmp + '.reads')) renameSync(tmp + '.reads', out + '.reads');
  renameSync(tmp, out); chmodSync(out, 0o755);
  return out;
}

/** lx.host over a linuxRoot: lstat, read, list — in Node directly, and for the browser page. */
function hostOver(root) {
  // A `run` layer lists the paths its run removed (.oasis-gone): they, and what is under them, are
  // not seen in the layers below it.
  const gone = root.dirs.map((d) => { try { return new Set(JSON.parse(readFileSync(join(d, '.oasis-gone'), 'utf8'))); } catch { return null; } });
  const hides = (i, p) => { const g = gone[i]; if (!g) return false; for (let q = p; q !== '/' && q !== '.'; q = dirname(q)) if (g.has(q)) return true; return false; };
  const find = (p) => { for (let i = root.dirs.length - 1; i >= 0; i--) { const q = join(root.dirs[i], p); try { lstatSync(q); return q; } catch { /* next */ } if (hides(i, p)) return null; } return null; };
  const childOf = (p, k) => k !== p && k.startsWith(p === '/' ? '/' : p + '/') && !k.slice(p === '/' ? 1 : p.length + 1).includes('/');
  const parentsOf = (k) => { const out = []; let d = dirname(k); while (d !== '/' && d !== '.') { out.push(d); d = dirname(d); } return out; };
  const synthDirs = new Set([...root.mkdirs, ...[...root.files.keys(), ...root.links.keys(), ...root.mkdirs].flatMap(parentsOf)]);
  return {
    lstat(p) {
      if (root.links.has(p)) return { type: 'link', target: root.links.get(p) };
      if (root.files.has(p)) { const st = statSync(root.files.get(p)); return { type: 'file', size: st.size, mode: st.mode, mtime: Math.floor(st.mtimeMs / 1000) }; }
      const q = find(p);
      if (q) {
        const st = lstatSync(q), meta = { mode: st.mode, mtime: Math.floor(st.mtimeMs / 1000), nlink: st.nlink };
        return st.isSymbolicLink() ? { type: 'link', target: readlinkSync(q), ...meta } : st.isDirectory() ? { type: 'dir', ...meta } : { type: 'file', size: st.size, ...meta };
      }
      return synthDirs.has(p) || p === '/' ? { type: 'dir' } : null;
    },
    read(p) { const f = root.files.get(p); return new Uint8Array(readFileSync(f !== undefined ? f : find(p))); },
    list(p) {
      const names = new Set();
      root.dirs.forEach((d, i) => {
        if (gone[i]) for (const n of [...names]) if (hides(i, p === '/' ? '/' + n : p + '/' + n)) names.delete(n);
        try { for (const n of readdirSync(join(d, p))) if (p !== '/' || !n.startsWith('.oasis-')) names.add(n); } catch { /* absent here */ }
      });
      for (const k of [...root.files.keys(), ...root.links.keys(), ...root.mkdirs, ...synthDirs]) if (childOf(p, k)) names.add(k.slice(p === '/' ? 1 : p.length + 1));
      return [...names];
    },
  };
}

// ---- DOS: the layers as one C: directory --------------------------------------------------------
async function dosDir(img) {
  const { unzip } = await import(join(ROOT, 'src', 'zip.js'));
  const dir = mkdtempSync(join(tmpdir(), 'oasis-'));
  for (const l of img.layers || []) {
    if (l.zip) {
      const b = needsPull(l) ? readFileSync(join(await pullLayer(l), basename(l.zip))) : readFileSync(local(l.zip));
      // unzip is async and gives { path, bytes }, directories left out (src/zip.js).
      for (const f of await unzip(new Uint8Array(b))) {
        const to = join(dir, f.path.toUpperCase()); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.bytes);
      }
    } else if (l.file) copyFileSync(needsPull(l) ? join(await pullLayer(l), basename(l.file)) : local(l.file), join(dir, (l.to || basename(l.file)).toUpperCase()));
    else if (l.dir) spawnSync('cp', ['-R', local(l.dir) + '/.', dir]);
  }
  return dir;
}

// ---- a window -----------------------------------------------------------------------------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.bin': 'application/octet-stream', '.zip': 'application/zip', '.wasm': 'application/wasm' };

/** Serve the repository, and for a Linux image its file tree (lstat/list/read), on a free port.
 *  With no image, every image: /oasis-images.json lists them and ?img=<name> picks a tree. */
const hosts = new Map();
async function hostFor(name) {
  if (!hosts.has(name)) hosts.set(name, (async () => { const m = findImage(name); await pull(m); return hostOver(await linuxRoot(m)); })());
  return hosts.get(name);
}
function serve(img, host, port = 0) {
  return new Promise((ok) => {
    const srv = createServer(async (req, res) => {
      const u = new URL(req.url, 'http://x');
      // Cross-origin isolated as the site is (tools/site.mjs _headers): an HLE node needs SharedArrayBuffer.
      const send = (code, body, type = 'application/octet-stream') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', ...(u.pathname === '/src/node/worker.js' || u.pathname === '/src/prism/worker.js' || u.pathname === '/src/prism/thread.js' ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-eval'" } : {}) }); res.end(body); };
      if (STATIC_ONLY && (u.pathname.startsWith('/oasis-fs/') || u.pathname === '/oasis-image.json' || u.pathname === '/oasis-images.json')) return send(404, 'a static host');
      // A prism layer's program, under the key a page looks for (src/oasis-layers.js), as the site publishes it
      // (tools/site.mjs): here the one built in the cache, when it was (`oasis run`, `oasis build`).
      const lk = /^\/oasis\/layers\/(prism-[0-9a-f]{32})$/.exec(u.pathname);
      if (lk && !STATIC_ONLY) {
        const d = join(CACHE, 'layers', lk[1]), f = existsSync(d) && readdirSync(d).find((n) => !/\.(dos|reads)$/.test(n) && statSync(join(d, n)).isFile());
        if (f) return send(200, readFileSync(join(d, f)));
      }
      if (u.pathname.startsWith('/oasis-fs/')) {
        const p = u.searchParams.get('p') || '/', op = u.pathname.slice(10), want = u.searchParams.get('img');
        try {
          const h = want ? await hostFor(want) : host;
          if (!h) return send(404, 'no file system');
          if (op === 'lstat') return send(200, JSON.stringify(h.lstat(p)), 'application/json');
          if (op === 'list') return send(200, JSON.stringify(h.list(p)), 'application/json');
          if (op === 'read') return send(200, Buffer.from(h.read(p)));
          if (op === 'bytes') return send(200, Buffer.concat([Buffer.alloc(1), h.read(p)]));   // as a page reads them (src/linuxrun.js oasisHost)
        } catch (e) { return send(404, String(e.message)); }
        return send(400, 'unknown');
      }
      if (u.pathname === '/oasis-fetch' && req.method === 'POST') {          // npm's audit, for a page's node (src/oasis-hosts.js relayPost)
        const { relayPost, MAX_POST } = await import(join(ROOT, 'src', 'oasis-hosts.js'));
        const parts = []; let n = 0;
        for await (const c of req) { n += c.length; if (n > MAX_POST) return send(413, 'oasis-fetch: too large'); parts.push(c); }
        try {
          const r = await relayPost(u.searchParams.get('url') || '', Buffer.concat(parts), new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string')));
          return send(r.status, Buffer.from(r.body), r.type || 'text/plain');
        } catch (e) { return send(502, `oasis-fetch: ${e.message}`); }
      }
      if (u.pathname === '/oasis-fetch' && u.searchParams.has('docker')) {   // Docker Hub's official images, for a page (src/oasis-docker.js)
        const { relayDocker } = await import(join(ROOT, 'src', 'oasis-docker.js'));
        const r = await relayDocker(u.searchParams);
        return send(r.status, r.status === 200 ? Buffer.from(r.body) : r.body, r.type);
      }
      if (u.pathname === '/oasis-fetch') {                                    // the relay a page uses to build an image itself (src/oasis-web.js)
        const { relayTarget } = await import(join(ROOT, 'src', 'oasis-hosts.js'));
        const target = relayTarget(u.searchParams.get('url') || '');
        if (!target) return send(403, 'oasis-fetch: not a host OASIS images use');
        try {
          const r = await fetch(target);
          if (!r.ok || !relayTarget(r.url)) return send(502, `oasis-fetch: ${target}: HTTP ${r.status}`);
          return send(200, Buffer.from(await r.arrayBuffer()));
        } catch (e) { return send(502, `oasis-fetch: ${e.message}`); }
      }
      if (u.pathname === '/oasis-image.json') {
        const want = u.searchParams.get('img');
        try { return send(200, JSON.stringify({ ...(want ? { ...findImage(want), name: want } : img), hostUser: hostUser() }), 'application/json'); } catch (e) { return send(404, e.message); }
      }
      // A prism layer's bundle from the cache, under the key a page looks for, as the site publishes it.
      const layer = /^\/oasis\/layers\/(prism-[0-9a-f]{32})$/.exec(u.pathname);
      if (layer && existsSync(join(CACHE, 'layers', layer[1]))) {
        const f = readdirSync(join(CACHE, 'layers', layer[1])).find((n) => !n.endsWith('.reads') && n !== 'tree' && n !== 'src' && n !== 'tmp');
        if (f) return send(200, readFileSync(join(CACHE, 'layers', layer[1], f)));
      }
      if (u.pathname === '/oasis-images.json') return send(200, JSON.stringify(imageIndex()), 'application/json');
      const path = OVERLAY && (u.pathname === '/' || u.pathname === '/index.html') ? '/oasis.html' : u.pathname;   // OASIS's home is its catalogue
      let p = overlay(decodeURIComponent(path).replace(/^\/+/, ''));                // $OASIS_OVERLAY, the hub, then MIRAGE
      if (p && statSync(p).isDirectory()) p = overlay(join(decodeURIComponent(path), 'index.html').replace(/^\/+/, ''));   // the logo's "./", as a static host does
      if (!p || statSync(p).isDirectory()) return send(404, 'not found');
      send(200, readFileSync(p), MIME[extname(p)] || 'application/octet-stream');
    });
    srv.listen(port, '127.0.0.1', () => ok({ srv, port: srv.address().port }));
  });
}

/** The system's Chrome, Edge or Chromium in app mode — a window with no browser around it — with a
 *  profile of its own, so the window is a process we can wait for. Else the default browser. */
function openWindow(url, title) {
  const candidates = platform() === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : platform() === 'win32'
      ? [join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'), join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe')]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const exe = candidates.find((c) => existsSync(c));
  if (!exe) {
    spawn(platform() === 'darwin' ? 'open' : platform() === 'win32' ? 'explorer' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    process.stderr.write(`oasis: no Chrome or Edge found; opened ${url} in the default browser (Ctrl-C to stop)\n`);
    return null;
  }
  const profile = join(CACHE, 'window-profile');
  mkdirSync(profile, { recursive: true });
  process.stderr.write(`oasis: ${title} in a window (close it to stop)\n`);
  return spawn(exe, [`--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1000,720'], { stdio: 'ignore' });
}

// ---- run ----------------------------------------------------------------------------------------
async function run(img, args, out) {
  await pull(img);
  const e0 = img.entry || {}, world = img.world, [run0, ...argv] = entryWords(e0, args), e = { ...e0, run: run0 };
  out = out || img.output || 'terminal';
  if (world === 'dos') {
    // A program PRISM compiled for DOS (a `prism` layer with "dos": true): the page builds the image's tree (machines.html, the DOS
    // machine), and here its files are laid in a directory as linuxRoot lays them.
    const prism = (img.layers || []).some((l) => l.prism);
    if (prism && out === 'window') return window(img, `machines.html?m=dos&run=${encodeURIComponent(img.name)}`);
    if (prism) {
      const root = await linuxRoot(img), dir = mkdtempSync(join(tmpdir(), 'oasis-'));
      // DOS's names, upper case: a later layer's file takes the place of an earlier one whatever their case (the PRISM .EXE
      // over the release's own), on a file system that tells them apart too.
      const put = (rel, host) => { const to = join(dir, rel.toUpperCase()); mkdirSync(dirname(to), { recursive: true }); copyFileSync(host, to); };
      const walk = (base, rel = '') => { for (const n of readdirSync(join(base, rel))) { if (n === '.oasis-done') continue; const r = rel ? `${rel}/${n}` : n; if (statSync(join(base, r)).isDirectory()) walk(base, r); else put(r, join(base, r)); } };
      for (const d of root.dirs) walk(d);
      for (const [p, host] of root.files) put(p.replace(/^\/+/, ''), host);
      return child('tools/dos/run.mjs', [join(dir, e.run.toUpperCase()), ...argv], { MIRAGE_CPU: (img.machine && img.machine.cpu) || '586' }, () => rmSync(dir, { recursive: true, force: true }));
    }
    if (out === 'window') {
      const zip = (img.layers || []).find((l) => l.zip), adds = (img.layers || []).filter((l) => l.file);
      if (!zip || needsPull(zip)) return window(img, `machines.html?m=dos&run=${encodeURIComponent(img.name)}`);   // its tree built in the page
      const q = new URLSearchParams({ zip: zip.zip, run: e.run.replace(/\.(exe|com|bat)$/i, '') });
      if (argv.length) q.set('args', argv.join(' '));
      if (adds.length) q.set('add', adds.map((l) => l.file).join(','));
      if (img.machine && img.machine.mem) q.set('mem', img.machine.mem);
      return window(img, `dos.html?${q}`);
    }
    const dir = await dosDir(img);
    return child('tools/dos/run.mjs', [join(dir, e.run.toUpperCase()), ...argv], { MIRAGE_CPU: (img.machine && img.machine.cpu) || '586' }, () => rmSync(dir, { recursive: true, force: true }));
  }
  if (onLinux(img)) {
    if (world === 'android' && out !== 'window') throw new Error('oasis: an Android game needs a window (--window)');
    const root = await linuxRoot(img);
    if (out === 'window') return window(img, `linux.html`, hostOver(root));
    const spec = join(CACHE, 'run-' + process.pid + '.json');
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(spec, JSON.stringify({ dirs: root.dirs, files: [...root.files], links: [...root.links], mkdirs: [...root.mkdirs] }));
    return child('tools/linux/run.mjs', [e.run, ...argv], { MIRAGE_LXROOTSPEC: spec, MIRAGE_LXCWD: e.cwd || '/', MIRAGE_LXCONSOLE: e.console === true ? '1' : '', MIRAGE_LXRUNAS: e.user || '', MIRAGE_LXMEM: String((img.machine && img.machine.mem) || ''), MIRAGE_CPU: (img.machine && img.machine.cpu) || '686', MIRAGE_LXENV: JSON.stringify(e.env || {}), MIRAGE_LXUSER: hostUser(), MIRAGE_LXHZ: String((img.machine && img.machine.hz) || ''), ...(img.machine && img.machine.vga ? { MIRAGE_VGA: img.machine.vga } : {}), ...(img.machine && img.machine.x87 ? { MIRAGE_X87: img.machine.x87 } : {}), ...(img.machine && img.machine.hle && !process.env.MIRAGE_LXHLE ? { MIRAGE_LXHLE: img.machine.hle.join(',') } : {}) }, () => rmSync(spec, { force: true }));
  }
  throw new Error(`oasis: world "${world}" cannot run yet`);
}
function child(tool, argv, env, done) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(ROOT, tool), ...argv], { stdio: 'inherit', env: { ...process.env, ...env } });
    p.on('exit', (code) => { done && done(); process.exitCode = code ?? 1; ok(); });
  });
}
async function window(img, page, host) {
  const { srv, port } = await serve(img, host);
  if (SERVE_ONLY) { console.log(`http://127.0.0.1:${port}/${page}`); return new Promise(() => {}); }
  const w = openWindow(`http://127.0.0.1:${port}/${page}`, img.title || img.name);
  if (!w) return new Promise(() => {});                                        // until Ctrl-C
  await new Promise((ok) => w.on('exit', ok));
  srv.close();
}

/** What a listing of the images needs, without their layers: the server's /oasis-images.json, and
 *  oasis/index.json for a static host, which cannot list a directory. */
function imageIndex() {
  // A repository's base ("listed": false) is no image of its own: its tags are, laid over it.
  return listImages().map((n) => findImage(n)).filter((m) => m.listed !== false).map((m) => { const n = m.name; return { name: n, title: m.title, world: m.world, year: m.year, author: m.author, thumb: m.thumb, output: m.output, caution: m.caution ? true : undefined, tags: m.tags, sound: m.sound, shelf: m.shelf }; });
}
// A local title (oasis/images/<world>/local-*.json: commercial, kept off the site) is listed only in the
// working copy's index; the committed one is written with --public, without them.
const isLocal = (n) => /(^|\/|:)local-/.test(n);
const indexText = (pub = false) => JSON.stringify(imageIndex().filter((m) => !pub || !isLocal(m.name)), null, 2) + '\n';

/** Whether every layer of `img` is in the cache and every `run` layer built: a test runs it without fetching or building. */
function ready(img) {
  let chain = '', all = '';   // the layers a layer sees: a build layer, every one below it
  for (const l of img.layers || []) {
    all = chainStep(all, l); if (!l.build) chain = chainStep(chain, l);
    if (l.run ? !existsSync(join(runDir(l.build ? all : chain), '.oasis-done')) : needsPull(l) && !existsSync(join(cacheDir(l), '.oasis-done'))) return false;
  }
  return true;
}

// ---- command line ---------------------------------------------------------------------------------
export { findImage, listImages, linuxRoot, hostOver, untar, undeb, indexText, isLocal, dosDir, dockerLayer, ready, cacheDir };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, name, ...rest] = process.argv.slice(2);
  const flags = rest.filter((a) => a === '--window' || a === '--terminal' || a === '--serve' || a === '--net' || a === '--net=all'), args = rest.filter((a) => !flags.includes(a) && !a.startsWith('--user='));
  try {
    if (cmd === 'list') for (const n of listImages()) { const m = findImage(n); console.log(`${n.padEnd(28)} ${m.world.padEnd(6)} ${m.title || ''}`); }
    else if (cmd === 'inspect') {
      const m = findImage(name); console.log(JSON.stringify(m, null, 2));
      let chain = '';
      for (const l of m.layers || []) {
        chain = chainStep(chain, l);
        if (l.run) console.log((existsSync(join(runDir(chain), '.oasis-done')) ? 'built   ' : 'to build') + JSON.stringify(l));
        else if (needsPull(l)) console.log((existsSync(join(cacheDir(l), '.oasis-done')) ? 'cached  ' : 'remote  ') + JSON.stringify(l));
      }
    }
    else if (cmd === 'pull') { await pull(findImage(name)); console.error('oasis: pulled'); }
    // import docker://<name>[:tag] (an official image, amd64) or docker://i386/<name>[:tag]: an OASIS image of a
    // Docker Hub image, pinned by its digest, its entry the image's own (Entrypoint and Cmd, WorkingDir, Env),
    // then pulled -- no Docker needed.
    else if (cmd === 'import' && !name.startsWith('docker-local://')) {
      const { dockerRef, dockerPull, registryClient, dockerEntry } = await import(join(ROOT, 'src', 'oasis-docker.js'));
      const r0 = dockerRef(name), { repo, ref } = r0, platform = (rest.find((a) => a.startsWith('--platform=')) || `--platform=${r0.platform}`).slice(11);
      const arch = platform === 'linux/386' ? '' : `-${platform.split('/')[1]}`;   // linux/docker-alpine is i386's; amd64's linux/docker-alpine-amd64
      const as = (rest.find((a) => a.startsWith('--as=')) || '').slice(5) || `linux/docker-${repo.split('/')[1]}${ref === 'latest' || ref.startsWith('sha256:') ? '' : '-' + ref.replace(/[^A-Za-z0-9_.-]/g, '-')}${arch}`;
      const { config, digest } = await dockerPull(registryClient(), repo, ref, platform, (t) => process.stderr.write(`oasis: ${t}\n`), { withLayers: false, maxBytes: 0 });
      const year = Number(String(config.created || '').slice(0, 4)) || new Date().getFullYear();
      const img = { oasis: 1, title: `${repo}:${ref} from Docker Hub (${platform})`, year, author: `Docker Hub, ${repo}`, world: 'linux', machine: { cpu: 'pentium4', mem: 256 },
        layers: [{ docker: `${repo}@${digest}`, platform }], entry: { ...dockerEntry(config), console: 'page' }, output: 'window',
        notes: `Imported by node tools/oasis.mjs import docker://${repo}:${ref}: the image's layers pulled from Docker Hub's registry (pinned by ${digest}) and laid over one another, its whiteouts applied; no Docker.` };
      const p = join(IMAGES, as + '.json');
      mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(img, null, 2) + '\n');
      console.error(`oasis: wrote ${relative(HUB, p)}`);
      await pull(findImage(as));
      // A command named without its path is found as Docker finds it: on the image's PATH, in its layers.
      if (!img.entry.run.startsWith('/')) {
        const root = cacheDir(img.layers[0]), dirs = (img.entry.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin').split(':');
        const hit = dirs.map((d) => `${d.replace(/\/$/, '')}/${img.entry.run}`).find((f) => existsSync(join(root, f)) || isLink(join(root, f)));
        if (!hit) throw new Error(`oasis: ${img.entry.run} is not on the image's PATH`);
        img.entry.run = hit;
      }
      if (!img.entry.env.TERM) img.entry.env.TERM = 'linux';              // the console it is shown on (the VGA text screen)
      writeFileSync(p, JSON.stringify(img, null, 2) + '\n');
      console.error(`oasis: pulled; run it with node tools/oasis.mjs run ${as}`);
    }
    // import docker-local://<name>[:tag]: an OASIS image of one the local Docker has (any architecture it runs:
    // amd64 on cpu64), its entry the image's own, pinned by the local image id. Nothing is fetched.
    else if (cmd === 'import' && name.startsWith('docker-local://')) {
      const { dockerEntry } = await import(join(ROOT, 'src', 'oasis-docker.js'));
      const ref = name.slice(15), r = spawnSync('docker', ['image', 'inspect', ref], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`oasis: the local Docker has no image ${ref}`);
      const info = JSON.parse(r.stdout)[0], platform = `${info.Os}/${info.Architecture}`;
      const base = ref.replace(/^.*\//, '').replace(/[^A-Za-z0-9_.-]/g, '-').replace(/-latest$/, '');
      const as = (rest.find((a) => a.startsWith('--as=')) || '').slice(5) || `linux/local-docker-${base}-${info.Architecture}`;
      const entry = { ...dockerEntry({ config: info.Config }), console: 'page' };
      if (!entry.env.TERM) entry.env.TERM = 'linux';
      const img = { oasis: 1, title: `${ref} from the local Docker (${platform})`, year: Number(String(info.Created || '').slice(0, 4)) || new Date().getFullYear(),
        author: `Docker, ${ref}`, world: 'linux', machine: { cpu: 'pentium4', mem: 256 }, layers: [{ dockerLocal: ref, id: info.Id, platform }], entry, output: 'window',
        notes: `Imported by node tools/oasis.mjs import docker-local://${ref}: the local Docker's image ${info.Id} (docker image save), its layers laid over one another; nothing fetched. Local only: not for the published index.` };
      const p = join(IMAGES, as + '.json');
      mkdirSync(dirname(p), { recursive: true });
      await pull(img);
      if (!img.entry.run.startsWith('/')) {                                  // a command found on the image's PATH, as Docker finds it
        const root = cacheDir(img.layers[0]), dirs = (img.entry.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin').split(':');
        const hit = dirs.map((d) => `${d.replace(/\/$/, '')}/${img.entry.run}`).find((f) => existsSync(join(root, f)) || isLink(join(root, f)));
        if (!hit) throw new Error(`oasis: ${img.entry.run} is not on the image's PATH`);
        img.entry.run = hit;
      }
      writeFileSync(p, JSON.stringify(img, null, 2) + '\n');
      console.error(`oasis: wrote ${relative(HUB, p)}; run it with node tools/oasis.mjs run ${as}`);
    }
    else if (cmd === 'index' && [name, ...rest].includes('--check')) {   // the hub's index is the public one of its manifests (OASIS's CI); nothing written
      if (readFileSync(join(HUB, 'oasis', 'index.json'), 'utf8') !== indexText(true)) { console.error('oasis: oasis/index.json is not the public index of the manifests: node tools/oasis.mjs index --public'); process.exitCode = 1; }
      else console.error('oasis: oasis/index.json is up to date');
    }
    else if (cmd === 'index') { const pub = [name, ...rest].includes('--public'); writeFileSync(join(HUB, 'oasis', 'index.json'), indexText(pub)); console.error(`oasis: wrote oasis/index.json${pub ? ', local titles left out' : ''}`); }
    else if (cmd === 'serve') {
      const port = Number(process.env.OASIS_PORT) || 0;
      STATIC_ONLY = [name, ...rest].includes('--static');
      const { port: p } = await serve(null, null, port);
      const url = `http://127.0.0.1:${p}/machines.html`;
      console.log(url);
      if ([name, ...rest].includes('--open')) openWindow(url, 'MIRAGE');
      await new Promise(() => {});
    }
    else if (cmd === 'run') { const net = flags.find((a) => a.startsWith('--net')); if (net) process.env.MIRAGE_LXNET = net === '--net' ? '1' : 'all'; SERVE_ONLY = flags.includes('--serve'); await run(findImage(name), args, flags.includes('--window') || SERVE_ONLY ? 'window' : flags.includes('--terminal') ? 'terminal' : null); }
    else { console.error('usage: node tools/oasis.mjs list | inspect <image> | pull <image> | import docker://[i386/]<name>[:tag] [--as=<image>] | run <image> [--window|--terminal] [--net|--net=all] [args...]'); process.exitCode = 2; }
  } catch (e) { console.error(String(e.message || e)); process.exitCode = 1; }
}
