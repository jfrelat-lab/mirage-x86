// acpi-compare.mjs — read the COM1 transcripts of tools/acpidump.asm (one from QEMU, one from MIRAGE)
// and compare what the firmware presents: the E820 map, the tables found, their checksums, the FADT
// field by field, and the fixed hardware's answers (PM1a control before and after ACPI_ENABLE, the
// PM timer over 18 ticks).
//
//   node tools/acpi-compare.mjs <qemu.txt> <mirage.txt>        compare
//   node tools/acpi-compare.mjs <dump.txt> --out <dir>         write each table as <dir>/<sig>.dat,
//                                                                for `iasl -d` (tools/acpi-iasl.sh)
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { FADT_FIELDS } from '../src/acpi.js';

export function parseDump(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out = { e820: [], tables: {}, order: [], hw: {} };
  let cur = null;
  for (const l of lines) {
    let m;
    if ((m = /^E820 ([0-9a-f]{16}) ([0-9a-f]{16}) ([0-9a-f]{2})/.exec(l))) { out.e820.push([m[1], m[2], parseInt(m[3], 16)]); cur = null; }
    else if ((m = /^RSDP ([0-9a-f]{8})/.exec(l))) { cur = { sig: 'RSDP', addr: parseInt(m[1], 16), hex: '' }; out.tables.RSDP = cur; out.order.push('RSDP'); }
    else if ((m = /^TABLE (.{4}) ([0-9a-f]{8}) ([0-9a-f]{8})/.exec(l))) {
      cur = { sig: m[1], addr: parseInt(m[2], 16), len: parseInt(m[3], 16), hex: '' };
      out.tables[m[1]] = cur; out.order.push(m[1]);
    } else if ((m = /^PM1a_CNT ([0-9a-f]{4}) ([0-9a-f]{4}) PM1a_STS\/EN ([0-9a-f]{4}) ([0-9a-f]{4})/.exec(l))) {
      out.hw.cntBefore = parseInt(m[1], 16); out.hw.cntAfter = parseInt(m[2], 16);
      out.hw.sts = parseInt(m[3], 16); out.hw.en = parseInt(m[4], 16); cur = null;
    } else if ((m = /^PM_TMR 18 ticks ([0-9a-f]{8})/.exec(l))) { out.hw.tmr18 = parseInt(m[1], 16); cur = null; }
    else if (cur && /^[0-9a-f]+$/.test(l)) cur.hex += l;
    else cur = null;
  }
  for (const t of Object.values(out.tables)) t.bytes = Uint8Array.from(t.hex.match(/../g) || [], (h) => parseInt(h, 16));
  return out;
}

const sum8 = (b, n = b.length) => { let s = 0; for (let i = 0; i < n; i++) s = (s + b[i]) & 0xff; return s; };

/** Field values of a FADT (bytes), by FADT_FIELDS. */
export function fadtFields(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.length), o = {};
  for (const [name, off, size] of FADT_FIELDS) {
    if (off + size > b.length) continue;
    o[name] = size === 1 ? b[off] : size === 2 ? dv.getUint16(off, true) : size === 4 ? dv.getUint32(off, true)
      : [...b.subarray(off, off + size)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  return o;
}

/**
 * A small AML walker for the subset a DSDT's declarations use (Scope, Device, Processor, Name, Method,
 * OperationRegion, Field): every object must end exactly where its PkgLength says, and every opcode
 * outside a method body must be one of these. Method bodies are skipped by their length. Returns a
 * Map of absolute paths ("\_SB_.PCI0._CRS") to { kind, data } — data is a Name's object bytes.
 */
export function walkAML(b, start = 36, end = b.length) {
  const out = new Map();
  const pkg = (i) => {
    const lead = b[i], n = lead >> 6;
    if (n === 0) return [lead & 0x3f, i + 1];
    let v = lead & 0x0f;
    for (let k = 0; k < n; k++) v |= b[i + 1 + k] << (4 + 8 * k);
    return [v, i + 1 + n];
  };
  const seg = (i) => String.fromCharCode(...b.subarray(i, i + 4));
  const nameStr = (i, scope) => {
    let path = scope.slice();
    if (b[i] === 0x5c) { path = []; i++; }
    while (b[i] === 0x5e) { path.pop(); i++; }
    let segs = [];
    if (b[i] === 0x00) i++;
    else if (b[i] === 0x2e) { segs = [seg(i + 1), seg(i + 5)]; i += 9; }
    else if (b[i] === 0x2f) { const c = b[i + 1]; for (let k = 0; k < c; k++) segs.push(seg(i + 2 + 4 * k)); i += 2 + 4 * c; }
    else { segs = [seg(i)]; i += 4; }
    for (const s of segs) if (!/^[A-Z_][A-Z0-9_]{3}$/.test(s)) throw new Error(`bad name segment "${s}" at ${i}`);
    return [path.concat(segs), i];
  };
  const data = (i) => {
    const op = b[i];
    if (op === 0x00 || op === 0x01 || op === 0xff) return i + 1;
    if (op === 0x0a) return i + 2;
    if (op === 0x0b) return i + 3;
    if (op === 0x0c) return i + 5;
    if (op === 0x0e) return i + 9;
    if (op === 0x0d) { while (b[i + 1]) i++; return i + 2; }
    if (op === 0x11 || op === 0x12) { const [len] = pkg(i + 1); return i + 1 + len; }
    throw new Error(`unknown data object ${op.toString(16)} at ${i}`);
  };
  const key = (p) => '\\' + p.join('.');
  const list = (i, end, scope) => {
    while (i < end) {
      const op = b[i];
      if (op === 0x10 || op === 0x14 || (op === 0x5b && (b[i + 1] === 0x82 || b[i + 1] === 0x83))) {
        const ext = op === 0x5b ? 1 : 0, [len, p] = pkg(i + 1 + ext), stop = i + 1 + ext + len;
        if (stop > end) throw new Error(`object at ${i} runs past its parent`);
        const [path, q] = nameStr(p, scope);
        const kind = op === 0x10 ? 'Scope' : op === 0x14 ? 'Method' : b[i + 1] === 0x82 ? 'Device' : 'Processor';
        out.set(key(path), { kind, at: i });
        if (kind === 'Scope' || kind === 'Device') list(q, stop, path);
        else if (kind === 'Processor') list(q + 6, stop, path);
        i = stop;
      } else if (op === 0x08) {
        const [path, q] = nameStr(i + 1, scope), e = data(q);
        out.set(key(path), { kind: 'Name', data: b.subarray(q, e) });
        i = e;
      } else if (op === 0x5b && b[i + 1] === 0x80) {
        const [path, q] = nameStr(i + 2, scope);
        out.set(key(path), { kind: 'OperationRegion' });
        i = data(data(q + 1));
      } else if (op === 0x5b && b[i + 1] === 0x81) {
        const [len, p] = pkg(i + 2), stop = i + 2 + len;
        let [, q] = nameStr(p, scope);
        q++;                                              // field flags
        while (q < stop) {
          if (b[q] === 0x00) { q = pkg(q + 1)[1]; continue; }
          out.set(key(scope.concat(seg(q))), { kind: 'Field' });
          q = pkg(q + 4)[1];
        }
        if (q !== stop) throw new Error(`field list at ${i} ends at ${q}, not ${stop}`);
        i = stop;
      } else throw new Error(`unexpected opcode ${op.toString(16)} at ${i}`);
    }
    if (i !== end) throw new Error(`term list overruns: ${i} > ${end}`);
  };
  list(start, end, []);
  return out;
}

/** The descriptors of a ResourceTemplate buffer object (11h PkgLength size bytes): [tag, bytes]... It
 *  must end with the end tag, exactly at the end of the buffer. */
export function resources(obj) {
  let i = 1;
  const lead = obj[i], n = lead >> 6;
  i += 1 + n;
  const sizeOp = obj[i];
  const size = sizeOp === 0x0a ? obj[i + 1] : sizeOp === 0x0b ? obj[i + 1] | (obj[i + 2] << 8) : sizeOp;
  i += sizeOp === 0x0a ? 2 : sizeOp === 0x0b ? 3 : 1;
  const buf = obj.subarray(i, i + size), out = [];
  for (let j = 0; j < buf.length;) {
    const t = buf[j];
    if (t & 0x80) { const len = buf[j + 1] | (buf[j + 2] << 8); out.push([t, buf.subarray(j, j + 3 + len)]); j += 3 + len; }
    else {
      const len = t & 7; out.push([(t >> 3) & 0x0f, buf.subarray(j, j + 1 + len)]); j += 1 + len;
      if (((t >> 3) & 0x0f) === 0x0f) { if (j !== buf.length) throw new Error('end tag before the end of the buffer'); return out; }
    }
  }
  throw new Error('no end tag');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a, b, c] = process.argv.slice(2);
  if (b === '--out') {
    const d = parseDump(readFileSync(a, 'utf8'));
    mkdirSync(c, { recursive: true });
    for (const t of Object.values(d.tables)) writeFileSync(`${c}/${t.sig.toLowerCase()}.dat`, t.bytes);
    console.log(Object.keys(d.tables).join(' '), '->', c);
  } else {
    const q = parseDump(readFileSync(a, 'utf8')), m = parseDump(readFileSync(b, 'utf8'));
    const h = (x) => (typeof x === 'number' ? x.toString(16) : String(x));
    console.log('E820  QEMU:', q.e820.map((e) => `${e[0].slice(8)}+${e[1].slice(8)}:${e[2]}`).join(' '));
    console.log('E820  MIRAGE:', m.e820.map((e) => `${e[0].slice(8)}+${e[1].slice(8)}:${e[2]}`).join(' '));
    console.log('tables QEMU:', q.order.join(' '), ' MIRAGE:', m.order.join(' '));
    for (const [name, d] of [['MIRAGE', m], ['QEMU', q]]) for (const t of Object.values(d.tables)) {
      if (t.sig === 'FACS') continue;                                     // no checksum
      const n = t.sig === 'RSDP' ? 20 : t.bytes.length;
      const ok = sum8(t.bytes, n) === 0 && (t.sig === 'RSDP' || t.bytes.length === t.len);
      if (!ok) console.log(`${name} ${t.sig}: BAD checksum or length`);
    }
    if (q.tables.FACP && m.tables.FACP) {
      const fq = fadtFields(q.tables.FACP.bytes), fm = fadtFields(m.tables.FACP.bytes);
      console.log('FADT field                QEMU        MIRAGE');
      for (const [k] of FADT_FIELDS) if (k in fq || k in fm) {
        const same = h(fq[k]) === h(fm[k]);
        console.log(`${same ? ' ' : '*'} ${k.padEnd(22)} ${h(fq[k] ?? '-').padEnd(11)} ${h(fm[k] ?? '-')}`);
      }
    }
    console.log('PM1a_CNT before/after ACPI_ENABLE  QEMU', h(q.hw.cntBefore), h(q.hw.cntAfter), ' MIRAGE', h(m.hw.cntBefore), h(m.hw.cntAfter));
    console.log('PM1a_STS / EN                      QEMU', h(q.hw.sts), h(q.hw.en), ' MIRAGE', h(m.hw.sts), h(m.hw.en));
    console.log('PM timer over 18 ticks             QEMU', q.hw.tmr18, ' MIRAGE', m.hw.tmr18, ' (ideal', Math.round(18 / 18.2065 * 3579545), ')');
  }
}
