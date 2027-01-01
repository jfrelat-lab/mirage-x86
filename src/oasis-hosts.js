// oasis-hosts.js — the hosts an OASIS image's remote layers come from, and the one rule of the relay
// that lets a page read them (tools/oasis.mjs serve's /oasis-fetch, functions/oasis-fetch.js on
// Cloudflare Pages): an http(s) URL on one of these hosts, nothing else. A relay that took any URL
// would be an open proxy. The list is what oasis/images/ and examples/manifest.json use; tools/test.js
// holds it to that.

// yolp.omgwtf.ru: YOLP's Linux intros of 2011-2012 (examples/manifest.json `url`), which state no
// licence and so are fetched from their authors' site rather than kept here. An entry with a path is a
// host AND a path prefix: Desire's releases (attraction & decay, Outline 2026) are on GitHub, and the
// whole of raw.githubusercontent.com would make the relay a proxy for every repository there.
// ftp.scene.org/pub/ and ftp.untergrund.net/users/parapete/: the party archives of the Linux OpenGL
// intros of 2003-2010 (oasis/images/linux/*-20xx.json), fetched as scene.org keeps them.
// conspiracy.hu/files/: Conspiracy's own downloads, where its 2023 repack of luxo4k (2007) is.
export const OASIS_HOSTS = ['archive.debian.org', 'ftp.fu-berlin.de', 'busybox.net', 'yolp.omgwtf.ru',
  'raw.githubusercontent.com/dominikfhnw/demoscene_releases/', 'ftp.scene.org/pub/', 'ftp.untergrund.net/users/parapete/', 'conspiracy.hu/files/',
  'archive.org/download/official-jj-2/',
  // Abuse (Crack dot Com, 1996): Xenoveritas' GPL port, its Windows build a release of its GitHub repository.
  'github.com/Xenoveritas/abuse/releases/download/',
  // OpenTyrian (GPL): its Windows build a release of its GitHub repository; Tyrian 2.1's data, freeware since
  // 2004, where OpenTyrian's README sends for it.
  'github.com/opentyrian/opentyrian/releases/download/', 'www.camanis.net/tyrian/',
  // CPython built for WASI (wasm32-wasip1), the builds the CPython project links to: a release of its GitHub repository.
  'github.com/brettcannon/cpython-wasi-build/releases/download/',
  // Bunker Era 64k (MIT, 2026): a 64-bit Windows intro, its exe a release of its GitHub repository.
  'github.com/Smcculloch/bunker-era-64k/releases/download/',
  // MIRAGE's own builds (MIRAGE Linux's bzImage, pc/linux), each release holding its binary with its sources.
  'github.com/jfrelat-lab/mirage-sources/releases/download/',
  // Boot sectors and floppies in their authors' repositories (pc/tetros, pc/floppybird, pc/bootrogue, pc/bootbasic,
  // pc/sectorlisp), and BootChess's archive on its author's own site.
  'raw.githubusercontent.com/daniel-e/tetros/', 'raw.githubusercontent.com/icebreaker/floppybird/', 'raw.githubusercontent.com/nanochess/bootRogue/',
  'raw.githubusercontent.com/nanochess/bootBASIC/', 'raw.githubusercontent.com/jart/sectorlisp/', 'olivier.poudade.free.fr/arc/',
  // sectorforth's source, which pc/sectorforth assembles in the page with Debian's nasm.
  'raw.githubusercontent.com/cesarblum/sectorforth/',
  // Craft's source at a commit, which PRISM compiles (linux/craft:prism): GitHub's archive, served by codeload.
  'github.com/fogleman/Craft/',
  // ...and its Windows build, on its author's site (win32/craft).
  'www.michaelfogleman.com/static/Craft.zip',
  // v86's image host, which serves only the disk images of v86's own catalogue (pc/kolibri, pc/buildroot):
  // OASIS boots them from there, as v86 does, rather than keeping copies.
  'i.copy.sh/',
  // npm's registry, a package's tarballs only (a path per package: the whole registry would serve any code):
  // TypeScript, the last tsc in JavaScript (linux/oasis-typescript-6.0); npm itself (linux/oasis-npm-11.20).
  'registry.npmjs.org/typescript/-/', 'registry.npmjs.org/npm/-/',
  // Debian's packages from its own CDN's pool, each pinned by its integrity (a point release that replaces one
  // means a new URL; snapshot.debian.org cuts a large download short): bash, git and GNU coreutils of Debian 13,
  // i386 (linux/oasis-node, linux/oasis-npm-11.20).
  'deb.debian.org/debian/pool/',
  // Freeciv 2.6.11 (GPL), the project's release, and the libraries its SDL2 client builds against, each from
  // its authors' own release directory (linux/freeciv).
  'files.freeciv.org/stable/', 'zlib.net/fossils/', 'www.libsdl.org/projects/SDL_ttf/release/',
  // FreeType from Savannah's own main mirror: download.savannah.gnu.org redirects, and times out.
  'download-mirror.savannah.gnu.org/releases/freetype/', 'www.ferzkopp.net/Software/SDL2_gfx/', 'www.chiark.greenend.org.uk/~sgtatham/puzzles/',
  // Tux Rider (GPL), the Android package F-Droid builds from its source (linux/tuxrider).
  'f-droid.org/repo/com.drodin.tuxrider_',
  // Anarch RE (drummyfish's Anarch, CC0, code and data), the Android package F-Droid builds from its source (android/anarch).
  'f-droid.org/repo/dev.serwin.AnarchRE_',
  // Jump 'n Bump (Brainchild Design, 1998), which its authors let anyone put on a site; theirs no longer answers.
  'classicdosgames.com/files/games/brainchild/'];

/** Where a host above redirects to, for those files only: GitHub serves a release's file from its
 *  storage, under the repository's number (Xenoveritas/abuse: 21053782, brettcannon/cpython-wasi-build: 618564477). */
export const OASIS_REDIRECTS = ['release-assets.githubusercontent.com/github-production-release-asset/21053782/',
  'release-assets.githubusercontent.com/github-production-release-asset/242391791/',   // opentyrian/opentyrian
  'release-assets.githubusercontent.com/github-production-release-asset/618564477/',
  'release-assets.githubusercontent.com/github-production-release-asset/1474700647/',   // Smcculloch/bunker-era-64k
  'release-assets.githubusercontent.com/github-production-release-asset/1505656351/',   // jfrelat-lab/mirage-sources
  'codeload.github.com/fogleman/Craft/tar.gz/'];   // github.com/fogleman/Craft/archive/

/**
 * An archive.org item's file where the archive serves it from, for an item OASIS_HOSTS names
 * (archive.org/download/<item>/): one of its storage servers, <server>.us.archive.org/<n>/items/<item>/...,
 * or, for a file inside a ZIP of the item, that server's view_archive.php?archive=/<n>/items/<item>/....
 * official-jj-2: Epic's freely distributed Jazz Jackrabbit 2 files, its shareware installer among them.
 */
const archiveItem = (u) => {
  // ia600805.us.archive.org, dn710401.ca.archive.org: the archive's storage servers, by datacentre.
  if (!/^[a-z]{2}\d+\.[a-z]{2}\.archive\.org$/.test(u.hostname)) return false;
  const path = u.pathname === '/view_archive.php' ? u.searchParams.get('archive') || '' : u.pathname;
  const m = /^\/\d+\/items\/([^/]+)\//.exec(path);
  return !!m && !path.includes('/../') && OASIS_HOSTS.includes(`archive.org/download/${m[1]}/`);
};

/** The URL to fetch for `?url=`, or null when the relay must refuse it. */
export function relayTarget(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || u.port) return null;
  const at = u.hostname + u.pathname;
  if (archiveItem(u)) return u.href;
  if (OASIS_REDIRECTS.some((h) => at.startsWith(h)) && !u.pathname.includes('/../')) return u.href;
  if (!OASIS_HOSTS.some((h) => (h.includes('/') ? at.startsWith(h) && !u.pathname.includes('/../') : u.hostname === h))) return null;
  return u.href;
}

/*
 * What a program in a machine may fetch itself (an HLE node's FETCH, src/node/host.js, carried by the
 * page's or the tool's own fetch -- not by the relay: these hosts send CORS headers): npm's registry, for
 * `npm install` -- a package's metadata and its tarballs, by GET, over https. Nothing else is reachable
 * from inside a machine.
 */
export const GUEST_HOSTS = ['registry.npmjs.org/'];

/** The URL a guest may fetch, or null. */
export function guestFetchTarget(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.pathname.includes('/../')) return null;
  return GUEST_HOSTS.some((h) => (u.hostname + u.pathname).startsWith(h)) ? u.href : null;
}

/*
 * What a guest may POST (the same FETCH): npm's audit, a package list in, the advisories out --
 * `npm audit`, and the audit `npm install` runs. The registry answers these with no CORS header, so a
 * page sends them through its relay (functions/oasis-fetch.js, tools/oasis.mjs serve: POST
 * /oasis-fetch?url=), which takes these URLs and no other.
 */
export const GUEST_POSTS = ['https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', 'https://registry.npmjs.org/-/npm/v1/security/audits/quick'];
export const MAX_POST = 1 << 20;

/** The URL a guest may POST to, or null: exactly one of GUEST_POSTS (a query string dropped). */
export function guestPostTarget(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password || u.port || u.hash) return null;
  const at = u.origin + u.pathname;
  return GUEST_POSTS.includes(at) ? at : null;
}

/** The relay's POST: the body (at most MAX_POST bytes) to a guestPostTarget URL, its answer as it is. */
export async function relayPost(raw, body, headers) {
  const target = guestPostTarget(raw);
  if (!target) return { status: 403, body: 'oasis-fetch: not a URL a guest may POST to' };
  if (body.byteLength > MAX_POST) return { status: 413, body: 'oasis-fetch: too large' };
  const h = {};
  for (const k of ['content-type', 'content-encoding', 'accept', 'npm-command']) { const v = headers.get(k); if (v) h[k] = v; }
  const r = await fetch(target, { method: 'POST', headers: h, body, redirect: 'manual' });
  return { status: r.status, body: new Uint8Array(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/json' };
}
