// oasis-hub.mjs — where OASIS's images are: the hub (jfrelat-lab/oasis-images), beside this checkout.
//
// MIRAGE runs OASIS images (tools/oasis.mjs, src/oasis-layers.js) and is tested on them; the manifests,
// their pictures and files are the hub's. $OASIS_IMAGES names it; else a checkout of oasis-images beside
// MIRAGE's (a worktree's main checkout counts: git's common directory says where it is). Without one,
// what needs an image says so: git clone https://github.com/jfrelat-lab/oasis-images ../oasis-images
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const common = () => { const r = spawnSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }); return r.status === 0 ? dirname(r.stdout.trim()) : null; };
const has = (d) => d && existsSync(join(d, 'oasis', 'images'));
export const HUB = process.env.OASIS_IMAGES ? resolve(process.env.OASIS_IMAGES)
  : [resolve(ROOT, '..', 'oasis-images'), common() && resolve(common(), '..', 'oasis-images')].find(has) || resolve(ROOT, '..', 'oasis-images');
export const hubThere = has(HUB);
/** A path of the hub's (oasis/images/..., oasis/files/...). */
export const hubPath = (...p) => join(HUB, ...p);
