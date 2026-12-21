// disk-keep.js — what a guest wrote on its disks, kept between visits.
//
// The PC world's images (src/machines.js runOasis) boot a disk made in the page -- a publisher's, a FAT disk
// of an image's layers -- and the guest writes on it: FreeDOS's C:, a game's high scores, a file saved in
// EDIT. The sectors it wrote (src/disk.js markWritten, on INT 13h and on the IDE port alike) are kept as a
// delta of that disk: at the next visit they are laid over the same disk, made again from the same image.
// Each drive is named by its size and the SHA-256 of what it held before the guest ran: a disk that is no
// longer the one the sectors were written on (the image changed, its recipe made another) takes none of them.
//
// The delta, little-endian: "MRDK", version 1, the drive count; per drive its BIOS number, its sector count,
// its 32-byte digest, the count of sectors kept, their numbers (ascending), then their 512 bytes each.

const MAGIC = 0x4b44524d, SECTOR = 512;

/** The digest that names a disk's content before the guest runs: 32 bytes of SHA-256. */
export async function diskId(data) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

/**
 * The delta of `disks` ([{ drive, data, id, written }]), each drive's written sectors with their bytes now;
 * null when no drive has any.
 */
export function diskDelta(disks) {
  const kept = disks.map((d) => ({ ...d, sectors: [...d.written].filter((s) => (s + 1) * SECTOR <= d.data.length).sort((a, b) => a - b) }))
    .filter((d) => d.sectors.length);
  if (!kept.length) return null;
  let size = 12;
  for (const d of kept) size += 1 + 4 + 32 + 4 + d.sectors.length * (4 + SECTOR);
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, 1, true); dv.setUint32(8, kept.length, true);
  let p = 12;
  for (const d of kept) {
    out[p] = d.drive; dv.setUint32(p + 1, d.data.length / SECTOR, true); out.set(d.id, p + 5); dv.setUint32(p + 37, d.sectors.length, true); p += 41;
    for (const s of d.sectors) { dv.setUint32(p, s, true); p += 4; }
    for (const s of d.sectors) { out.set(d.data.subarray(s * SECTOR, (s + 1) * SECTOR), p); p += SECTOR; }
  }
  return out;
}

/**
 * Lay a delta over `disks` (as diskDelta's, before the guest runs): a drive takes its sectors when its
 * number, size and digest are the delta's, and notes them written, so the next delta still has them.
 * Returns { applied: [{ drive, sectors }], refused: [drive] }; a delta that is not one, nothing.
 */
export function applyDelta(disks, delta) {
  const r = { applied: [], refused: [] };
  if (!delta || delta.length < 12) return r;
  const dv = new DataView(delta.buffer, delta.byteOffset, delta.byteLength);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== 1) return r;
  let p = 12;
  for (let k = dv.getUint32(8, true); k > 0 && p + 41 <= delta.length; k--) {
    const drive = delta[p], count = dv.getUint32(p + 1, true), id = delta.subarray(p + 5, p + 37), n = dv.getUint32(p + 37, true);
    const nums = p + 41, bytes = nums + n * 4, end = bytes + n * SECTOR;
    if (end > delta.length) break;
    const d = disks.find((x) => x.drive === drive);
    if (d && d.data.length === count * SECTOR && d.id.length === 32 && d.id.every((b, i) => b === id[i])) {
      for (let i = 0; i < n; i++) {
        const s = dv.getUint32(nums + i * 4, true);
        if ((s + 1) * SECTOR > d.data.length) continue;
        d.data.set(delta.subarray(bytes + i * SECTOR, bytes + (i + 1) * SECTOR), s * SECTOR); d.written.add(s);
      }
      r.applied.push({ drive, sectors: n });
    } else r.refused.push(drive);
    p = end;
  }
  return r;
}
