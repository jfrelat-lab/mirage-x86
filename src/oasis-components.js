// oasis-components.js — what MIRAGE itself puts in an image: OASIS's components, named as Docker
// names an image (oasis/node beside i386/busybox), whatever world they run in.
//
// A layer { "oasis": "<name>" } stands for the component's own layers, laid where they always go
// (`to` moves the command elsewhere). An image is then named for where its contents come from:
// <world>/docker-* from Docker Hub, <world>/oasis-* with a component of MIRAGE's -- linux/oasis-node
// today, win32/oasis-node the same component as node.exe tomorrow.
//
// A component made of someone's release carries its version as a tag, as Docker's do (oasis/python:3.15):
// another version is another component, so an image that names one never changes under it. MIRAGE's
// own (oasis/node) has none -- its version is MIRAGE's, and the Node it answers as is one at a time.
//
//   oasis/node         Node's API made in JavaScript (src/node), run by the host's engine: `\0hle node\n`
//   oasis/python:3.15  CPython 3.15 built for WASI by the CPython project, run by the host's WebAssembly engine
export const COMPONENTS = {
  node: { what: "MIRAGE's node: Node's API in JavaScript (src/node), run by the host's own engine",
    layers: (l) => [{ hle: 'node', to: l.to || '/usr/local/bin/node' }] },
  'python:3.15': { what: "CPython 3.15 built for WASI by the CPython project, run by the host's WebAssembly engine (src/wasi.js)",
    layers: () => [
      { zip: 'https://github.com/brettcannon/cpython-wasi-build/releases/download/v3.15.2/python-3.15.2-wasi_sdk-33.zip', into: '/usr/local' },
      { links: { '/usr/local/bin/python3': '/usr/local/python.wasm', '/usr/local/bin/python': 'python3' } }] },
};

/** An image's layers with each { oasis } layer replaced by its component's own. */
export function withComponents(layers) {
  return (layers || []).flatMap((l) => {
    if (!l.oasis) return [l];
    const c = COMPONENTS[String(l.oasis).replace(/^oasis\//, '')];
    if (!c) throw new Error(`oasis: no component "${l.oasis}" (${Object.keys(COMPONENTS).map((k) => 'oasis/' + k).join(', ')})`);
    return c.layers(l);
  });
}

/**
 * An image's name and its manifest: `world/name` is oasis/images/world/name.json; a repository of tags is a
 * directory, `world/repo:tag` its oasis/images/world/repo/tag.json (linux/doom:prism, linux/doom:gcc-1997),
 * as Docker names an image's variants. imageName is the other way, from the path under oasis/images.
 */
export const imagePath = (name) => { const [n, tag] = String(name).split(':'); return tag ? `${n}/${tag}.json` : `${n}.json`; };
export function imageName(rel) {
  const p = String(rel).replace(/\.json$/, '').split('/');
  return p.length === 3 ? `${p[0]}/${p[1]}:${p[2]}` : p.join('/');
}

/**
 * An image with its base's layers under its own: `from` names another image (a repository's base, "listed":
 * false, no entry: the layers its tags share), whose layers -- its own `from`'s first -- are laid first.
 * Nothing else is taken from the base: the image says its own entry, machine and title. `load(name)` gives a
 * manifest, or a promise of one (a page fetches it); the image comes back the same way, its components laid.
 */
export function imageFrom(img, load = null, seen = []) {
  // A booted PC's image (world "pc") takes its base's system too: the disk it boots and the machine it boots on,
  // as a Dockerfile's FROM gives the base's file system -- pc/freedos-doom is pc/freedos-1.4 and a layer.
  const sys = (base) => (base && img.world === 'pc' ? { boot: img.boot || base.boot, machine: img.machine || base.machine } : {});
  const done = (base) => ({ ...img, ...sys(base), layers: withComponents([...(base ? base.layers : []), ...(img.layers || [])]) });
  if (!img.from) return done(null);
  const name = img.name || 'this image';
  if (!load) throw new Error(`oasis: ${name} is from ${img.from}, and nothing here loads it`);
  if ([img.name, ...seen].includes(img.from)) throw new Error(`oasis: ${name} is from ${img.from}, which is from it`);
  const go = (m) => {
    if (!m || m.oasis !== 1) throw new Error(`oasis: ${name} is from ${img.from}, not an OASIS v1 manifest`);
    const r = imageFrom({ ...m, name: img.from }, load, [...seen, img.name]);
    return r instanceof Promise ? r.then(done) : done(r);
  };
  const b = load(img.from);
  return b instanceof Promise ? b.then(go) : go(b);
}

/** Images renamed: the old name -> the new, so a link or a command made before still finds it. */
export const RENAMED = { 'linux/node-hle': 'linux/oasis-node', 'linux/python-wasi': 'linux/oasis-python-3.15', 'linux/oasis-python': 'linux/oasis-python-3.15', 'linux/doom-twin': 'linux/doom:prism', 'linux/freeciv': 'linux/freeciv:prism',
  'linux/heretic:prism': 'dos/heretic:prism', 'linux/jumpnbump:prism': 'dos/jumpnbump:prism',   // PRISM's DOS games, run by MIRAGE's DOS
  'linux/tuxrider': 'android/tuxrider' };
