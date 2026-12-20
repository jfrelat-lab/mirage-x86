// fatfs.js — a FAT16 hard disk made from a file tree: an OASIS image's layers as a PC's second disk.
//
// A booted system (FreeDOS, MS-DOS, a Linux with vfat) reads its files from disks, not from MIRAGE's
// HLE file systems. This writes the disk a PC would have had: a master boot record with one partition
// (type 06h, FAT16, from track 1 as DOS's FDISK puts it), the FAT16 volume in it -- BIOS parameter
// block, two FATs, a 512-entry root, the clusters -- and every file of the tree, in one contiguous run
// of clusters each. Names that are not 8.3 get Windows 95's long names (VFAT: the entries before the
// short one, its checksum) and a short alias (PROGRA~1), which DOS sees and Linux's vfat and Windows read
// back whole; an 8.3 name all in lower case is kept as Windows NT keeps it (the case bits of byte 12).
//
// The volume is at least 32 MiB (FAT16's 4085 clusters with room to write), sized to what it holds,
// clusters as Microsoft's table gives them for the size (2 KiB to 32 KiB), at most 2 GiB. The geometry
// is 16 heads of 63 sectors (FDISK's for a disk under 504 MiB), 255 heads past that; the BIOS is told the
// same (`geom`). Nothing depends on the clock: the dates are the files' own, or 1 January 1980.

const SPT = 63;
const VALID = /^[A-Z0-9!#$%&'()\-@^_`{}~\x80-\xff]+$/;

/** DOS's date and time words for a Unix time in seconds (local time is what DOS keeps; UTC here). */
function dosTime(sec) {
  const d = new Date(Math.max(315532800, Math.min(4354819199, (sec || 0) | 0) || 315532800) * 1000);
  return { date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1) };
}

/** A name as 8.3, or null: base 1-8 characters, extension 0-3, DOS's characters only (case aside). */
function shortOf(name) {
  if (name === '.' || name === '..') return null;
  const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot + 1) : '';
  if (dot === 0 || !base || base.length > 8 || ext.length > 3 || (dot > 0 && !ext)) return null;
  const B = base.toUpperCase(), E = ext.toUpperCase();
  if (!VALID.test(B) || (E && !VALID.test(E))) return null;
  const uniform = (s) => s === s.toUpperCase() || s === s.toLowerCase();
  if (!uniform(base) || !uniform(ext)) return null;   // mixed case in one part: a long name keeps it
  const flags = (base !== B ? 0x08 : 0) | (ext && ext !== E ? 0x10 : 0);
  return { raw: B.padEnd(8) + E.padEnd(3), flags };
}

/** The short alias of a long name, as Windows 95 makes it: BASIS~N.EXT, unique in its directory. */
function aliasOf(name, taken) {
  const clean = (s) => s.toUpperCase().replace(/[ .]/g, '').replace(/[^A-Z0-9!#$%&'()\-@^_`{}~]/g, '_');
  const dot = name.lastIndexOf('.'), base = clean(dot > 0 ? name.slice(0, dot) : name) || '_', ext = dot > 0 ? clean(name.slice(dot + 1)).slice(0, 3) : '';
  for (let n = 1; n < 1000000; n++) {
    const tail = '~' + n, raw = (base.slice(0, 8 - tail.length) + tail).padEnd(8) + ext.padEnd(3);
    if (!taken.has(raw)) return raw;
  }
  throw new Error(`fatfs: no alias left for ${name}`);
}

const checksum = (raw) => { let s = 0; for (let i = 0; i < 11; i++) s = (((s & 1) << 7) + (s >> 1) + raw.charCodeAt(i)) & 0xff; return s; };

/** The 32-byte entries of one name: its long-name entries (if any), then the short one. */
function entriesFor(name, taken, attr, cluster, size, mtime) {
  let s = shortOf(name), lfn = null;
  if (!s || taken.has(s.raw)) { s = { raw: aliasOf(name, taken), flags: 0 }; lfn = name; }
  taken.add(s.raw);
  const out = [];
  if (lfn) {
    const u = [...lfn].flatMap((c) => { const p = c.codePointAt(0); return p > 0xffff ? [0xd800 + ((p - 0x10000) >> 10), 0xdc00 + ((p - 0x10000) & 0x3ff)] : [p]; });
    if (u.length > 255) throw new Error(`fatfs: ${name}: a long name is at most 255 characters`);
    const n = Math.ceil(u.length / 13), sum = checksum(s.raw);
    for (let k = n; k >= 1; k--) {
      const e = new Uint8Array(32), at = [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30];
      e[0] = k | (k === n ? 0x40 : 0); e[11] = 0x0f; e[13] = sum;
      for (let j = 0; j < 13; j++) {
        const i = (k - 1) * 13 + j, v = i < u.length ? u[i] : i === u.length ? 0 : 0xffff;
        e[at[j]] = v & 0xff; e[at[j] + 1] = v >> 8;
      }
      out.push(e);
    }
  }
  const e = new Uint8Array(32), dv = new DataView(e.buffer), t = dosTime(mtime);
  for (let i = 0; i < 11; i++) e[i] = s.raw.charCodeAt(i);
  e[11] = attr; e[12] = s.flags;
  dv.setUint16(14, t.time, true); dv.setUint16(16, t.date, true); dv.setUint16(18, t.date, true);
  dv.setUint16(22, t.time, true); dv.setUint16(24, t.date, true);
  dv.setUint16(26, cluster, true); dv.setUint32(28, size, true);
  out.push(e);
  return out;
}

/**
 * The disk image of `files`: [{ path: '/GAMES/DOOM.EXE', type: 'file' | 'dir', data, mtime }] (a file's
 * folders need not be listed). Returns { bytes, geom: { cyl, heads, spt }, skipped } -- `skipped` the paths
 * left out, with why (a name that clashes with another but for case, a link).
 */
export function fatDisk(files, { label = 'OASIS', minMiB = 32 } = {}) {
  // The tree: folders, their children in the order given.
  const root = { dir: true, kids: new Map(), mtime: 0 }, skipped = [];
  const dirAt = (parts, mtime) => {
    let d = root;
    for (const p of parts) {
      const k = p.toUpperCase(), n = d.kids.get(k);
      if (n && !n.dir) return null;
      d = n || (d.kids.set(k, { name: p, dir: true, kids: new Map(), mtime }), d.kids.get(k));
    }
    return d;
  };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    if (!parts.length) continue;
    if (f.type === 'dir') { if (!dirAt(parts, f.mtime)) skipped.push(`${f.path}: a file has its name`); continue; }
    if (f.type !== 'file') { skipped.push(`${f.path}: a ${f.type || 'node'} (FAT has files and folders only)`); continue; }
    const d = dirAt(parts.slice(0, -1), f.mtime), name = parts[parts.length - 1], k = name.toUpperCase();
    if (!d || d.kids.has(k)) { skipped.push(`${f.path}: another has its name but for case`); continue; }
    d.kids.set(k, { name, dir: false, data: f.data || new Uint8Array(0), mtime: f.mtime });
  }
  // Each folder's entries, counted before the layout: a long name takes ceil(length / 13) more.
  const slotsOf = (d) => { let n = d === root ? 1 : 2; for (const c of d.kids.values()) n += 1 + Math.ceil(c.name.length / 13); return n; };   // as if each had a long name: an alias may
  const dirs = [], walk = (d) => { dirs.push(d); for (const c of d.kids.values()) if (c.dir) walk(c); };
  walk(root);
  if (slotsOf(root) > 512) throw new Error('fatfs: more than 512 entries at the root (FAT16\'s fixed root); put them in a folder');

  // The volume's size and its clusters (Microsoft's FAT16 table: 2 KiB clusters up to 128 MiB...).
  const clusterSizes = (spc) => {
    let n = 0;
    for (const d of dirs) if (d !== root) n += Math.max(1, Math.ceil(slotsOf(d) * 32 / (spc * 512)));
    const each = (d) => { for (const c of d.kids.values()) if (c.dir) each(c); else n += Math.ceil(c.data.length / (spc * 512)); };
    each(root);
    return n;
  };
  const spcFor = (sectors) => (sectors <= 262144 ? 4 : sectors <= 524288 ? 8 : sectors <= 1048576 ? 16 : sectors <= 2097152 ? 32 : 64);
  let sectors = Math.max(minMiB << 11, 65536);
  for (;;) {
    const spc = spcFor(sectors), need = clusterSizes(spc) * spc + 1 + 32 + 2 * Math.ceil((sectors / spc + 2) * 2 / 512);
    if (need * 1.05 + 2048 <= sectors) break;
    sectors = Math.ceil(need * 1.25 + 8192);
    if (sectors > 4194304) throw new Error('fatfs: more than 2 GiB (FAT16\'s most)');
  }
  const heads = sectors + SPT > 1024 * 16 * SPT ? 255 : 16, cylSec = heads * SPT;
  const cyl = Math.ceil((sectors + SPT) / cylSec), total = cyl * cylSec, part = total - SPT;
  const spc = spcFor(part), rootSec = 32;
  let fatSec = 1;
  for (;;) { const clusters = Math.floor((part - 1 - 2 * fatSec - rootSec) / spc); const need = Math.ceil((clusters + 2) * 2 / 512); if (need <= fatSec) break; fatSec = need; }
  const clusters = Math.floor((part - 1 - 2 * fatSec - rootSec) / spc);
  if (clusters < 4085 || clusters > 65524) throw new Error(`fatfs: ${clusters} clusters is not FAT16`);

  const bytes = new Uint8Array(total * 512), dv = new DataView(bytes.buffer);
  const P = SPT * 512, fat0 = P + 512, rootAt = fat0 + 2 * fatSec * 512, data0 = rootAt + rootSec * 512, csize = spc * 512;
  // The master boot record: no code (INT 18h: "no system here"), one partition.
  const chs = (lba) => { const c = Math.floor(lba / cylSec), h = Math.floor(lba / SPT) % heads, s = (lba % SPT) + 1, cc = Math.min(c, 1023); return [h, s | ((cc >> 2) & 0xc0), cc & 0xff]; };
  bytes.set([0xcd, 0x18, 0xeb, 0xfe], 0);
  bytes.set([0x00, ...chs(SPT), 0x06, ...chs(total - 1)], 0x1be);
  dv.setUint32(0x1be + 8, SPT, true); dv.setUint32(0x1be + 12, part, true);
  bytes[510] = 0x55; bytes[511] = 0xaa;
  // The volume's boot sector: its BIOS parameter block.
  const b = P, serial = [...label].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, (2166136261 ^ part) >>> 0);
  bytes.set([0xeb, 0x3c, 0x90, ...new TextEncoder().encode('MIRAGE  ')], b);
  dv.setUint16(b + 11, 512, true); bytes[b + 13] = spc; dv.setUint16(b + 14, 1, true); bytes[b + 16] = 2;
  dv.setUint16(b + 17, rootSec * 16, true); dv.setUint16(b + 19, part < 65536 ? part : 0, true); bytes[b + 21] = 0xf8;
  dv.setUint16(b + 22, fatSec, true); dv.setUint16(b + 24, SPT, true); dv.setUint16(b + 26, heads, true);
  dv.setUint32(b + 28, SPT, true); dv.setUint32(b + 32, part < 65536 ? 0 : part, true);
  bytes[b + 36] = 0x80; bytes[b + 38] = 0x29; dv.setUint32(b + 39, serial, true);
  const vol = label.toUpperCase().replace(/[^A-Z0-9 _\-]/g, '_').slice(0, 11).padEnd(11);
  bytes.set(new TextEncoder().encode(vol + 'FAT16   '), b + 43);
  bytes.set([0xcd, 0x18, 0xeb, 0xfe], b + 62); bytes[b + 510] = 0x55; bytes[b + 511] = 0xaa;

  // The clusters, handed out in order: each folder's, then each file's, contiguous.
  const fat = new Uint16Array(clusters + 2); fat[0] = 0xfff8; fat[1] = 0xffff;
  let next = 2;
  const take = (n) => {
    if (!n) return 0;
    if (next + n > clusters + 2) throw new Error('fatfs: the disk is full');
    const first = next;
    for (let i = 0; i < n; i++) fat[next + i] = i === n - 1 ? 0xffff : next + i + 1;
    next += n; return first;
  };
  for (const d of dirs) if (d !== root) { d.n = Math.max(1, Math.ceil(slotsOf(d) * 32 / csize)); d.cluster = take(d.n); }
  const place = (d) => { for (const c of d.kids.values()) if (c.dir) place(c); else { c.cluster = take(Math.ceil(c.data.length / csize)); if (c.cluster) bytes.set(c.data, data0 + (c.cluster - 2) * csize); } };
  place(root);
  // Each folder's entries.
  const writeDir = (d, parent) => {
    const at = d === root ? rootAt : data0 + (d.cluster - 2) * csize, taken = new Set(), rows = [];
    if (d === root) { const e = new Uint8Array(32); e.set(new TextEncoder().encode(vol)); e[11] = 0x08; const t = dosTime(0); new DataView(e.buffer).setUint16(22, t.time, true); new DataView(e.buffer).setUint16(24, t.date, true); rows.push(e); }
    else {
      for (const [n, c] of [['.', d.cluster], ['..', parent === root ? 0 : parent.cluster]]) {
        const e = entriesFor('X', new Set(), 0x10, c, 0, d.mtime).pop(); e.set(new TextEncoder().encode(n.padEnd(11)), 0); e[12] = 0; rows.push(e);
      }
    }
    for (const c of d.kids.values()) rows.push(...entriesFor(c.name, taken, c.dir ? 0x10 : 0x20, c.cluster, c.dir ? 0 : c.data.length, c.mtime));
    rows.forEach((e, i) => bytes.set(e, at + i * 32));
    for (const c of d.kids.values()) if (c.dir) writeDir(c, d);
  };
  writeDir(root, null);
  for (let k = 0; k < 2; k++) for (let i = 0; i < fat.length; i++) dv.setUint16(fat0 + k * fatSec * 512 + 2 * i, fat[i], true);
  return { bytes, geom: { cyl, heads, spt: SPT }, skipped };
}

/** fatDisk of an OASIS tree (src/oasis-layers.js Tree): its files and folders; links are left out. */
export function fatDiskOfTree(tree, opts) {
  const files = [];
  for (const [path, n] of tree.nodes) if (path !== '/') files.push({ path, type: n.type, mtime: n.mtime, get data() { return n.data; } });
  return fatDisk(files, opts);
}
