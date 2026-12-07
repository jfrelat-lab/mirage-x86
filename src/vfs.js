// vfs.js — an in-memory MS-DOS-style filesystem (drive C:), with 8.3 paths,
// a DOS file-handle table, and ingestion helpers for drag-and-drop / URL loads.
// Pure data — no DOM — so it is testable in Node and serialisable for snapshots.

const ATTR_RO = 0x01, ATTR_HIDDEN = 0x02, ATTR_SYS = 0x04, ATTR_VOL = 0x08,
      ATTR_DIR = 0x10, ATTR_ARCHIVE = 0x20;

// A packed DOS timestamp, (date << 16) | time: 1990-01-01 12:00:00. Fixed rather than taken from
// the host so runs stay reproducible. It must not be 0 -- that decodes as month 0, day 0, which no
// real DOS ever returns, and a guest that validates the date rejects every file it opens.
export const DOS_MTIME = ((((1990 - 1980) << 9) | (1 << 5) | 1) << 16) | (12 << 11);
function dirNode(name) { return { type: 'dir', name, attr: ATTR_DIR, mtime: DOS_MTIME, children: new Map() }; }
function fileNode(name, data) { return { type: 'file', name, attr: ATTR_ARCHIVE, mtime: DOS_MTIME, data: data || new Uint8Array(0) }; }

export class VFS {
  constructor() {
    this.root = dirNode('');
    this.base = [];                // the directory the guest sees as C:\ — see mountAt()
    this.cwd = [];                 // path components from the base, uppercased
    // A global SFT (the open FILE) and a PER-PSP JFT (the numbers a program manipulates), as DOS
    // has. A handle number only means anything inside the current PSP, and closing 7 under one PSP
    // does not close 7 under another: only the file's reference count drops.
    //
    // With a single table, Windows 3.0 lost VGAFIX.FON — KERNEL opens it under its own PSP, a Win16
    // task closes its own handle 7, the file vanished for everyone, and the number was handed to
    // KEYBOARD.DRV. KERNEL then read its fixed font out of the keyboard driver.
    this.sft = new Map();          // id -> { node|device, pos, path, write, refs }
    this.jfts = new Map();         // psp -> Map(fd -> id)
    this.psp = 0;                  // current PSP; dos.js keeps it up to date
    this._nextSft = 0;
    this.extraDevices = new Set(); // names contributed by loaded drivers — see addDevice
    this.openStdHandles();
    this.label = 'MIRAGE';
  }

  // ---- path handling ------------------------------------------------------
  /** Components of `path`, relative to the mount base. `..` at the base stays there, as on DOS. */
  _split(path) {
    let p = String(path).toUpperCase().replace(/\//g, '\\');
    let abs = false;
    if (/^[A-Z]:/.test(p)) { p = p.slice(2); abs = true; }
    if (p.startsWith('\\')) { abs = true; p = p.slice(1); }
    const parts = abs ? [] : this.cwd.slice();
    for (let seg of p.split('\\')) {
      if (seg === '.') continue;
      if (seg === '..') { parts.pop(); continue; }
      seg = seg.replace(/\.+$/, '');   // trailing dots are an empty extension: "SKIEGA." ≡ "SKIEGA"
      if (seg === '') continue;
      parts.push(seg);
    }
    return parts;
  }

  /** The node the guest's C:\ points at. Null if the base directory is gone. */
  _baseNode() {
    let cur = this.root;
    for (const seg of this.base) {
      const next = cur.children.get(seg);
      if (!next || next.type !== 'dir') return null;
      cur = next;
    }
    return cur;
  }

  /** Resolve to { parent, name, node }. node is null if the leaf doesn't exist. */
  resolve(path) {
    const parts = this._split(path);
    let cur = this._baseNode();
    if (!cur) return { parent: null, name: '', node: null };
    if (parts.length === 0) return { parent: null, name: '', node: cur };
    for (let i = 0; i < parts.length - 1; i++) {
      const next = cur.children.get(parts[i]);
      if (!next || next.type !== 'dir') return { parent: null, name: parts[i], node: null };
      cur = next;
    }
    const name = parts[parts.length - 1];
    return { parent: cur, name, node: cur.children.get(name) || null };
  }

  /**
   * Make `path` the directory the guest sees as C:\ — DOSBox's `mount c <dir>`, which is how the
   * media a game shipped on was addressed. Returns the previous view so the caller can put it back.
   *
   * The alternative — keeping one flat C: with every title under \GAMES\<TITLE>\ — is a divergence
   * the guest can SEE. Programs reconstruct their own paths from argv0 (the environment's program
   * path), and that string is then part of the program's state: Jazz Jackrabbit derives its
   * extender's path from it, and takes a different branch depending on what it finds. Anything
   * that hard-codes C:\<file>, or scans the root, has no chance at all under a subdirectory mount.
   */
  mountAt(path) {
    const prev = { base: this.base, cwd: this.cwd };
    this.base = this.base.concat(Array.isArray(path) ? path : this._split(path));
    this.cwd = [];
    return prev;
  }

  /** Put back a view returned by mountAt(). */
  restore(view) { this.base = view.base; this.cwd = view.cwd; }

  /** The directory part of `path`, as a base-relative component list (for mountAt). */
  dirOf(path) { const parts = this._split(path); parts.pop(); return parts; }

  /** The last component of `path`, normalised — the name a program sees as its own. */
  leafOf(path) { const parts = this._split(path); return parts[parts.length - 1] || ''; }

  cwdString() { return 'C:\\' + this.cwd.join('\\'); }

  chdir(path) {
    const { node } = this.resolve(path);
    if (node && node.type === 'dir') { this.cwd = this._split(path); return true; }
    return false;
  }

  list(path = '.') {
    const { node } = this.resolve(path);
    if (!node || node.type !== 'dir') return null;
    return [...node.children.values()];
  }

  exists(path) { return this.resolve(path).node !== null; }
  isDir(path) { const n = this.resolve(path).node; return !!n && n.type === 'dir'; }

  mkdir(path) {
    const { parent, name, node } = this.resolve(path);
    if (node || !parent) return false;
    parent.children.set(name, dirNode(name));
    return true;
  }

  /** Remove an empty directory. Refuses the current directory and any ancestor of it — DOS reports
   *  error 16 for that, and letting it through would leave `cwd` pointing at a detached node. */
  rmdir(path) {
    const { parent, name, node } = this.resolve(path);
    if (!parent || !node || node.type !== 'dir' || node.children.size) return false;
    const parts = this._split(path);                  // cwd is a component list: the target is an
    if (parts.every((seg, i) => this.cwd[i] === seg)) return false;   // ancestor iff it prefixes it
    parent.children.delete(name);
    return true;
  }

  // ---- raw file access (used by host ingestion + shell) -------------------
  readFile(path) { const n = this.resolve(path).node; return n && n.type === 'file' ? n.data : null; }

  writeFile(path, data) {
    const { parent, name, node } = this.resolve(path);
    if (!parent) return false;
    const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data);
    if (node && node.type === 'file') node.data = bytes;
    else parent.children.set(name, fileNode(name, bytes));
    (node && node.type === 'file' ? node : parent.children.get(name)).written = true;
    return true;
  }

  unlink(path) {
    const { parent, name, node } = this.resolve(path);
    if (!parent || !node || node.type !== 'file') return false;
    parent.children.delete(name);
    return true;
  }

  rename(from, to) {
    const a = this.resolve(from), b = this.resolve(to);
    if (!a.node || !b.parent || b.node) return false;
    a.parent.children.delete(a.name);
    a.node.name = b.name;
    b.parent.children.set(b.name, a.node);
    return true;
  }

  // ---- DOS handle layer ---------------------------------------------------
  /** The DOS character devices. They live in every directory at once — `C:\\FOO\\CON` is CON — and
   *  an extension is ignored, which is why `CON.TXT` opens the console rather than creating a file.
   *  Found by tools/dos-oracle.mjs: FreeDOS's shell opens CON, AUX and PRN during a normal boot and
   *  we answered "file not found", so five later closes failed too. */
  static deviceOf(path) {
    const parts = String(path).toUpperCase().replace(/\//g, '\\').split('\\');
    let leaf = parts[parts.length - 1] || '';
    if (/^[A-Z]:$/.test(leaf)) return null;
    leaf = leaf.split('.')[0];
    return ['CON', 'NUL', 'PRN', 'AUX', 'CLOCK$',
            'LPT1', 'LPT2', 'LPT3', 'COM1', 'COM2', 'COM3', 'COM4'].includes(leaf) ? leaf : null;
  }

  /**
   * A driver loaded at boot adds its own name to the device chain, and a program opens that name to
   * test whether the driver is there: Wolf3D opens EMMXXXX0 rather than reading the INT 67h vector.
   * Static `deviceOf` cannot know, since which drivers exist is decided per machine.
   * @param {string} name bare device name, uppercase
   */
  addDevice(name) { this.extraDevices.add(name.toUpperCase()); }

  /** The current PSP's JFT, created empty if that PSP is unknown. */
  _jft(psp = this.psp) { let t = this.jfts.get(psp); if (!t) { t = new Map(); this.jfts.set(psp, t); } return t; }

  /** The SFT entry behind a handle number in the current PSP. */
  entry(fd) { const id = this._jft().get(fd); return id === undefined ? undefined : this.sft.get(id); }

  /** Become PSP `psp`. A PSP not seen before INHERITS the current table, the way a child inherits
   *  its parent's at EXEC — and the way a Win16 task does, since KERNEL builds its PSP by copying
   *  its own, JFT included. Every file thus shared has its reference count raised. */
  setPsp(psp, inherit = true) {
    psp &= 0xffff;
    if (!this.jfts.has(psp)) {
      const t = new Map();
      if (inherit) for (const [fd, id] of this._jft()) { const e = this.sft.get(id); if (e) { e.refs++; t.set(fd, id); } }
      this.jfts.set(psp, t);
    }
    this.psp = psp;
  }

  /** Put a fresh SFT entry on a handle number of the current PSP. */
  _setEntry(fd, e) {
    const id = this._nextSft++;
    e.refs = 1; this.sft.set(id, e); this._jft().set(fd, id);
    return fd;
  }

  /** The lowest free entry, as DOS allocates from its 20-slot handle table. A monotonic counter
   *  instead handed out numbers past the end of that table once a program had opened enough files.
   *  Free means free IN THE CURRENT PSP: two tasks can each hold their own handle 7. */
  _allocFd() { const t = this._jft(); let fd = 0; while (t.has(fd)) fd++; return fd; }

  /** A `Map`-compatible view of the current PSP's JFT: callers pass handle numbers and get SFT
   *  entries back, without having to know about the indirection. */
  get handles() {
    const vfs = this;
    return {
      get: (fd) => vfs.entry(fd),
      has: (fd) => vfs.entry(fd) !== undefined,
      set: (fd, e) => vfs._setEntry(fd, e),
      delete: (fd) => vfs.close(fd),
      get size() { return vfs._jft().size; },
      keys: () => vfs._jft().keys(),
      *values() { for (const id of vfs._jft().values()) yield vfs.sft.get(id); },
      *entries() { for (const [fd, id] of vfs._jft()) yield [fd, vfs.sft.get(id)]; },
      *[Symbol.iterator]() { for (const [fd, id] of vfs._jft()) yield [fd, vfs.sft.get(id)]; },
    };
  }

  /** The five handles DOS opens for every program: 0-2 the console streams, 3 AUX, 4 PRN. They are
   *  real entries, not an implicit range, because a program may CLOSE them and reopen — Windows 3.0's
   *  kernel closes all five and opens CON five times expecting 0,1,2,3,4 back. Starting the allocator
   *  at 5 handed it 5,6,7,8,9 and it kept trying. */
  openStdHandles() {
    for (const [fd, device] of [[0, 'CON'], [1, 'CON'], [2, 'CON'], [3, 'AUX'], [4, 'PRN']]) {
      this._setEntry(fd, { device, pos: 0, path: device });
    }
  }

  /** @param {{create?:boolean, truncate?:boolean}} opts */
  openFile(path, opts = {}) {
    const leaf = String(path).toUpperCase().replace(/\//g, '\\').split('\\').pop().split('.')[0];
    const device = this.extraDevices.has(leaf) ? leaf : VFS.deviceOf(path);
    if (device) {
      const fd = this._allocFd();
      this._setEntry(fd, { device, pos: 0, path });     // no node: reads and writes go to dos.js
      return fd;
    }
    const { parent, name, node } = this.resolve(path);
    let n = node;
    if (!n || n.type !== 'file') {
      if (!opts.create || !parent) return -1;
      n = fileNode(name, new Uint8Array(0)); parent.children.set(name, n);
    } else if (opts.truncate) n.data = new Uint8Array(0);
    if (opts.create || opts.truncate) n.written = true;           // the page offers what a program wrote for download
    const fd = this._allocFd();
    this._setEntry(fd, { node: n, pos: 0, path });
    return fd;
  }
  open(path, write) { return this.openFile(path, { create: !!write, truncate: !!write }); }

  /** Close a handle number in the current PSP. The FILE only goes away once no JFT names it any
   *  more — that is the whole point of the split, and what Windows was missing. */
  close(fd) {
    const t = this._jft(), id = t.get(fd);
    if (id === undefined) return false;
    t.delete(fd);
    const e = this.sft.get(id);
    if (e && --e.refs <= 0) this.sft.delete(id);
    return true;
  }

  read(fd, n) {
    const h = this.entry(fd); if (!h) return null;
    if (h.device) return new Uint8Array(0);            // a device read at end-of-input; dos.js owns CON
    const end = Math.min(h.pos + n, h.node.data.length);
    const out = h.node.data.subarray(h.pos, end);
    h.pos = end; return out;
  }

  writeBytes(fd, bytes) {
    const h = this.entry(fd); if (!h) return 0;
    if (h.device) return bytes.length;                 // consumed; dos.js echoes CON to the screen
    const need = h.pos + bytes.length;
    if (need > h.node.data.length) {
      const grown = new Uint8Array(need); grown.set(h.node.data); h.node.data = grown;
    }
    h.node.written = true;
    h.node.data.set(bytes, h.pos); h.pos += bytes.length; return bytes.length;
  }

  seek(fd, pos, whence) {
    const h = this.entry(fd); if (!h) return -1;
    if (h.device) return 0;                            // a character device has no position
    const len = h.node.data.length;
    h.pos = whence === 1 ? h.pos + pos : whence === 2 ? len + pos : pos;
    if (h.pos < 0) h.pos = 0;
    return h.pos;
  }

  // ---- host ingestion -----------------------------------------------------
  /** Add a file at an absolute-ish DOS path (creating parent dirs). */
  addFile(path, bytes) {
    const parts = this._split(path);
    let cur = this._baseNode();
    if (!cur) return;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = cur.children.get(parts[i]);
      if (!next) { next = dirNode(parts[i]); cur.children.set(parts[i], next); }
      cur = next;
    }
    cur.children.set(parts[parts.length - 1], fileNode(parts[parts.length - 1], bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)));
  }

  /** Normalise a host filename to a DOS 8.3 uppercase name. */
  static dosName(name) {
    name = name.toUpperCase().replace(/[^A-Z0-9._~!@#$%^&(){}'`-]/g, '_');
    const dot = name.lastIndexOf('.');
    let base = dot >= 0 ? name.slice(0, dot) : name;
    let ext = dot >= 0 ? name.slice(dot + 1) : '';
    base = base.replace(/\./g, '').slice(0, 8) || 'FILE';
    ext = ext.slice(0, 3);
    return ext ? base + '.' + ext : base;
  }
}

export { ATTR_RO, ATTR_HIDDEN, ATTR_SYS, ATTR_VOL, ATTR_DIR, ATTR_ARCHIVE };
