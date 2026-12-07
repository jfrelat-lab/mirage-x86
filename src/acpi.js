// acpi.js — ACPI for the 32-bit PC: the tables a BIOS leaves in memory (RSDP, RSDT, XSDT, FADT, FACS
// and a DSDT in AML) and the fixed hardware they describe — the PIIX4 power-management function as
// QEMU's `-M pc` has it at 01.3: PM1 status/enable/control, the 3.579545 MHz PM timer, a GPE block,
// SMI_CMD's ACPI enable/disable, the SCI on IRQ 9 through the 8259, and the reset register.
//
// Optional: `installBIOS(machine, { acpi: true })`, MIRAGE_ACPI=1 in the tools, `?acpi=1` on boot.html.
// Off, nothing here exists and the machine is the one every image has always booted on. On, it brings
// the PCI bus with it (src/pci.js), as QEMU's -M pc always has both. Uniprocessor; with the APICs
// (src/apic.js, `apic: true`) a MADT says where they are, otherwise there is none and interrupts go
// through the 8259 pair.
//
// The reference is QEMU 11.1 -M pc with SeaBIOS, read with tools/acpidump.asm and compared with
// tools/acpi-compare.mjs; the DSDT is checked with `iasl -d` (tools/acpi-iasl.sh). The design and
// the measurements are in docs/notes/2026-12-06-acpi.md. Port numbers and the FADT's 1.0 fields are
// QEMU's; the tables are ACPI 2.0 (Windows 2000 follows the RSDT and reads them as 1.0b).

import { snapHook } from './snapshot.js';
import { Fn } from './pci.js';

// ---- the AML encoder --------------------------------------------------------------------------
// Only what the DSDT below needs, each named after its ASL operator. Every function returns an
// array of bytes; a body is a list of such arrays, flattened.
const flat = (parts) => parts.flat(Infinity);
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const le = (v, n) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (8 * i)) & 0xff);

/** PkgLength for a body of `n` bytes: the encoded length counts its own bytes (ACPI 2.0 §16.2.4). */
function pkgLength(n) {
  if (n + 1 <= 0x3f) return [n + 1];
  for (let k = 1; k <= 3; k++) {
    const t = n + 1 + k;
    if (t < 2 ** (4 + 8 * k)) return [(k << 6) | (t & 0x0f), ...le(Math.floor(t / 16), k)];
  }
  throw new Error('AML package too long');
}
/** A field element's length in bits, in PkgLength's encoding but counting only the bits. */
function bitLength(n) {
  if (n <= 0x3f) return [n];
  for (let k = 1; k <= 3; k++) if (n < 2 ** (4 + 8 * k)) return [(k << 6) | (n & 0x0f), ...le(Math.floor(n / 16), k)];
  throw new Error('field too long');
}
const seg = (s) => ascii(s.padEnd(4, '_'));
/** A NameString: "\_SB.PCI0", "^FOO", "PRQ0". */
export function NameString(path) {
  const out = [];
  let i = 0;
  if (path[0] === '\\') { out.push(0x5c); i = 1; }
  while (path[i] === '^') { out.push(0x5e); i++; }
  const segs = path.slice(i).split('.').filter(Boolean);
  if (segs.length === 0) out.push(0x00);
  else if (segs.length === 2) out.push(0x2e);
  else if (segs.length > 2) out.push(0x2f, segs.length);
  for (const s of segs) out.push(...seg(s));
  return out;
}
export function Integer(v) {
  if (v === 0) return [0x00];
  if (v === 1) return [0x01];
  if (v <= 0xff) return [0x0a, v];
  if (v <= 0xffff) return [0x0b, ...le(v, 2)];
  return [0x0c, ...le(v >>> 0, 4)];
}
const Str = (s) => [0x0d, ...ascii(s), 0x00];
/** EisaId("PNP0A03"): three 5-bit letters and four hex digits, as the DWord iasl makes of it. */
export function EisaId(id) {
  const c = (i) => id.charCodeAt(i) - 0x40;
  const b0 = (c(0) << 2) | (c(1) >> 3), b1 = ((c(1) & 7) << 5) | c(2);
  const v = (b0 | (b1 << 8) | (parseInt(id.slice(3, 5), 16) << 16) | (parseInt(id.slice(5, 7), 16) << 24)) >>> 0;
  return Integer(v);
}
const Scope = (name, ...body) => { const b = flat([NameString(name), body]); return [0x10, ...pkgLength(b.length), ...b]; };
const Device = (name, ...body) => { const b = flat([NameString(name), body]); return [0x5b, 0x82, ...pkgLength(b.length), ...b]; };
const Name = (name, data) => flat([0x08, NameString(name), data]);
const Method = (name, args, serialized, ...body) => {
  const b = flat([NameString(name), args | (serialized ? 8 : 0), body]);
  return [0x14, ...pkgLength(b.length), ...b];
};
const Return = (x) => flat([0xa4, x]);
const Package = (...el) => { const b = flat([el.length, el]); return [0x12, ...pkgLength(b.length), ...b]; };
const Buffer = (bytes) => { const b = flat([Integer(bytes.length), bytes]); return [0x11, ...pkgLength(b.length), ...b]; };
const OperationRegion = (name, space, off, len) => flat([0x5b, 0x80, NameString(name), space, Integer(off), Integer(len)]);
/** Field(region, flags) { name, bits; ... } — a null name is an unnamed (skipped) range. */
const Field = (region, flags, elems) => {
  const b = flat([NameString(region), flags, elems.map(([n, bits]) => (n ? [seg(n), bitLength(bits)] : [0x00, bitLength(bits)]))]);
  return [0x5b, 0x81, ...pkgLength(b.length), ...b];
};
const Processor = (name, id, pblk, plen, ...body) => {
  const b = flat([NameString(name), id, le(pblk, 4), plen, body]);
  return [0x5b, 0x83, ...pkgLength(b.length), ...b];
};
const If = (pred, ...body) => { const b = flat([pred, body]); return [0xa0, ...pkgLength(b.length), ...b]; };
const Store = (src, dst) => flat([0x70, src, dst]);
const Or = (a, b, t = [0x00]) => flat([0x7d, a, b, t]);
const And = (a, b, t = [0x00]) => flat([0x7b, a, b, t]);
const LLess = (a, b) => flat([0x95, a, b]);
const CreateDWordField = (buf, idx, name) => flat([0x8a, buf, Integer(idx), NameString(name)]);
const Arg = (n) => [0x68 + n];
const Ref = NameString;
const Call = (m, ...args) => flat([NameString(m), args]);

// Resource descriptors (ACPI 2.0 §6.4), for ResourceTemplate().
const RT = (...descs) => Buffer(flat([descs, 0x79, 0x00]));      // the end tag, checksum 0 = "valid"
const IO = (min, len, align = 1) => [0x47, 0x01, ...le(min, 2), ...le(min, 2), align, len];
const IRQNoFlags = (...irqs) => [0x22, ...le(irqs.reduce((m, i) => m | (1 << i), 0), 2)];
const DMA = (flags, ...ch) => [0x2a, ch.reduce((m, c) => m | (1 << c), 0), flags];
const Interrupt = (flags, ...ints) => [0x89, ...le(2 + 4 * ints.length, 2), flags, ints.length, ...ints.flatMap((i) => le(i, 4))];
// Word/DWord address spaces, ResourceProducer, MinFixed, MaxFixed, PosDecode (general flags 0Ch).
const WordSpace = (type, tflags, min, max) => [0x88, 0x0d, 0x00, type, 0x0c, tflags, 0, 0, ...le(min, 2), ...le(max, 2), 0, 0, ...le(max - min + 1, 2)];
const DWordMemory = (tflags, min, max) => [0x87, 0x17, 0x00, 0, 0x0c, tflags, 0, 0, 0, 0, ...le(min, 4), ...le(max, 4), 0, 0, 0, 0, ...le(max - min + 1, 4)];

// ---- the tables --------------------------------------------------------------------------------
const OEM_ID = 'MIRAGE', OEM_TABLE = 'MIRAGEPC', CREATOR = 'MRGE';
export const PM_BASE = 0x600, GPE0_BASE = 0xafe0, SMI_CMD = 0xb2, ACPI_ENABLE = 0xf1, ACPI_DISABLE = 0xf0;
export const SCI_IRQ = 9, RESET_PORT = 0xcf9, RESET_VALUE = 0x06;
export const RSDP_ADDR = 0xfd100;              // F000:D100, free ROM after the $PIR and "PCI " (src/pci.js)
export const ACPI_BYTES = 0x10000;              // what the tables take from the top of RAM

/** A table's 36-byte header followed by its body, checksummed. */
function table(sig, rev, body) {
  const t = flat([ascii(sig), le(36 + body.length, 4), rev, 0, ascii(OEM_ID.padEnd(6)), ascii(OEM_TABLE.padEnd(8)),
    le(1, 4), ascii(CREATOR), le(1, 4), body]);
  t[9] = (0x100 - (t.reduce((s, x) => s + x, 0) & 0xff)) & 0xff;
  return t;
}
const GAS = (width, addr) => [1, width, 0, 0, ...le(addr, 8)];     // System I/O, ACPI 2.0 (access size reserved)

/** The FADT's fields [name, offset, size], for tools/acpi-compare.mjs and the tests. */
export const FADT_FIELDS = [
  ['FIRMWARE_CTRL', 36, 4], ['DSDT', 40, 4], ['INT_MODEL', 44, 1], ['PM_PROFILE', 45, 1], ['SCI_INT', 46, 2],
  ['SMI_CMD', 48, 4], ['ACPI_ENABLE', 52, 1], ['ACPI_DISABLE', 53, 1], ['S4BIOS_REQ', 54, 1], ['PSTATE_CNT', 55, 1],
  ['PM1a_EVT_BLK', 56, 4], ['PM1b_EVT_BLK', 60, 4], ['PM1a_CNT_BLK', 64, 4], ['PM1b_CNT_BLK', 68, 4],
  ['PM2_CNT_BLK', 72, 4], ['PM_TMR_BLK', 76, 4], ['GPE0_BLK', 80, 4], ['GPE1_BLK', 84, 4],
  ['PM1_EVT_LEN', 88, 1], ['PM1_CNT_LEN', 89, 1], ['PM2_CNT_LEN', 90, 1], ['PM_TMR_LEN', 91, 1],
  ['GPE0_BLK_LEN', 92, 1], ['GPE1_BLK_LEN', 93, 1], ['GPE1_BASE', 94, 1], ['CST_CNT', 95, 1],
  ['P_LVL2_LAT', 96, 2], ['P_LVL3_LAT', 98, 2], ['FLUSH_SIZE', 100, 2], ['FLUSH_STRIDE', 102, 2],
  ['DUTY_OFFSET', 104, 1], ['DUTY_WIDTH', 105, 1], ['DAY_ALRM', 106, 1], ['MON_ALRM', 107, 1], ['CENTURY', 108, 1],
  ['IAPC_BOOT_ARCH', 109, 2], ['FLAGS', 112, 4], ['RESET_REG', 116, 12], ['RESET_VALUE', 128, 1],
  ['X_FIRMWARE_CTRL', 132, 8], ['X_DSDT', 140, 8], ['X_PM1a_EVT_BLK', 148, 12], ['X_PM1a_CNT_BLK', 172, 12],
  ['X_PM_TMR_BLK', 208, 12], ['X_GPE0_BLK', 220, 12],
];

/** FADT revision 3 (ACPI 2.0), 244 bytes. */
function fadt(facs, dsdt) {
  const b = new Array(244 - 36).fill(0);
  const put = (off, bytes) => bytes.forEach((x, i) => { b[off - 36 + i] = x; });
  put(36, le(facs, 4)); put(40, le(dsdt, 4));
  put(44, [0]);                                  // INT_MODEL: dual PIC (QEMU writes 1, "reserved" since 2.0)
  put(45, [0]);                                  // PM profile: unspecified, as QEMU's
  put(46, le(SCI_IRQ, 2)); put(48, le(SMI_CMD, 4)); put(52, [ACPI_ENABLE, ACPI_DISABLE, 0, 0]);
  put(56, le(PM_BASE, 4)); put(64, le(PM_BASE + 4, 4)); put(76, le(PM_BASE + 8, 4)); put(80, le(GPE0_BASE, 4));
  put(88, [4, 2, 0, 4, 4, 0, 0, 0]);             // PM1_EVT 4, PM1_CNT 2, PM2 0, PM_TMR 4, GPE0 4, GPE1 0
  put(96, le(0x0fff, 2)); put(98, le(0x0fff, 2)); // no C2, no C3
  put(108, [0x32]);                              // the CMOS century register (src/rtc.js)
  // IAPC_BOOT_ARCH: legacy ISA devices, and an 8042. From a revision-2+ FADT that does not set bit 1,
  // Linux concludes there is no keyboard controller and never probes it (x86_platform.legacy.i8042).
  put(109, le(0x0003, 2));
  // WBINVD, PROC_C1, SLP_BUTTON (no fixed sleep button; the power button is fixed), RESET_REG_SUP,
  // USE_PLATFORM_CLOCK — QEMU's 80A5h less RTC_S4 (no S4 here), plus the reset register.
  put(112, le(0x00008425, 4));
  put(116, GAS(8, RESET_PORT)); put(128, [RESET_VALUE]);
  put(132, le(facs, 8)); put(140, le(dsdt, 8));
  put(148, GAS(32, PM_BASE)); put(172, GAS(16, PM_BASE + 4)); put(208, GAS(32, PM_BASE + 8)); put(220, GAS(32, GPE0_BASE));
  return table('FACP', 3, b);
}

function facs() {
  const b = new Array(64).fill(0);
  ascii('FACS').forEach((c, i) => { b[i] = c; });
  le(64, 4).forEach((c, i) => { b[4 + i] = c; });
  b[32] = 1;                                     // version 1 (ACPI 2.0)
  return b;
}

/**
 * The DSDT, as AML. `memLo` is where the PCI memory window starts (the top of RAM, or the
 * framebuffer inside it); `serial` adds COM1.
 */
export function dsdt({ memLo, serial }) {
  const link = (n) => {
    const prq = `\\_SB.PCI0.ISA.PRQ${n}`;
    return Device(`LNK${'ABCD'[n]}`,
      Name('_HID', EisaId('PNP0C0F')), Name('_UID', Integer(n)),
      Name('_PRS', RT(Interrupt(0x09, 5, 10, 11))),               // Level, ActiveHigh, Shared, consumer
      Method('_STA', 0, false, Return(Call('\\_SB.IQST', Ref(prq)))),
      Method('_DIS', 0, false, Or(Ref(prq), Integer(0x80), Ref(prq))),
      Method('_CRS', 0, false, Return(Call('\\_SB.IQCR', Ref(prq)))),
      Method('_SRS', 1, false, CreateDWordField(Arg(0), 5, 'PRRI'), Store(Ref('PRRI'), Ref(prq))));
  };
  // _PRT: QEMU's rotation, the $PIR's (src/pci.js): slot s pin p on link (s + p + 3) mod 4; 01.3's
  // pin A is the SCI's (LNKS).
  const prt = [];
  for (let s = 0; s < 32; s++) for (let p = 0; p < 4; p++) {
    const lnk = s === 1 && p === 0 ? 'LNKS' : `LNK${'ABCD'[(s + p + 3) & 3]}`;
    prt.push(Package(Integer(((s << 16) | 0xffff) >>> 0), Integer(p), Ref(`\\_SB.${lnk}`), Integer(0)));
  }
  const isaDev = (name, hid, crs, ...extra) => Device(name, Name('_HID', EisaId(hid)), ...extra, Name('_CRS', RT(...crs)));
  const isa = Device('ISA',
    Name('_ADR', Integer(0x00010000)),
    OperationRegion('PIRQ', 0x02, 0x60, 4),                       // PCI_Config: the PIIX3's PIRQRC[A-D]
    Field('PIRQ', 0x01, [['PRQ0', 8], ['PRQ1', 8], ['PRQ2', 8], ['PRQ3', 8]]),   // ByteAcc, NoLock, Preserve
    isaDev('PIC', 'PNP0000', [IO(0x20, 2), IO(0xa0, 2), IRQNoFlags(2)]),
    isaDev('DMA', 'PNP0200', [IO(0x00, 0x10), IO(0x81, 0x0f), IO(0xc0, 0x20), DMA(0x01, 4)]),
    isaDev('TMR', 'PNP0100', [IO(0x40, 4), IRQNoFlags(0)]),
    isaDev('SPKR', 'PNP0800', [IO(0x61, 1)]),
    isaDev('RTC', 'PNP0B00', [IO(0x70, 2), IRQNoFlags(8)]),
    isaDev('KBD', 'PNP0303', [IO(0x60, 1), IO(0x64, 1), IRQNoFlags(1)], Name('_STA', Integer(0x0f))),
    isaDev('MOU', 'PNP0F13', [IRQNoFlags(12)], Name('_STA', Integer(0x0f))),
    isaDev('FPU', 'PNP0C04', [IO(0xf0, 0x10), IRQNoFlags(13)]),
    ...(serial ? [isaDev('COM1', 'PNP0501', [IO(0x3f8, 8), IRQNoFlags(4)], Name('_UID', Integer(1)), Name('_STA', Integer(0x0f)))] : []),
    // Motherboard resources: what the ACPI hardware decodes, so no PnP allocator hands it out.
    isaDev('SYS', 'PNP0C02', [IO(PM_BASE, 0x40), IO(GPE0_BASE, 4), IO(SMI_CMD, 2), IO(0x4d0, 2), IO(0x92, 1)], Name('_UID', Integer(1))));
  const pci0 = Device('PCI0',
    Name('_HID', EisaId('PNP0A03')), Name('_UID', Integer(0)), Name('_BBN', Integer(0)),
    Name('_CRS', RT(
      WordSpace(2, 0x00, 0x0000, 0x00ff),                         // bus numbers 0-FFh
      IO(0xcf8, 8),
      WordSpace(1, 0x03, 0x0000, 0x0cf7),                         // I/O, EntireRange
      WordSpace(1, 0x03, 0x0d00, 0xffff),
      DWordMemory(0x03, 0x000a0000, 0x000bffff),                  // the VGA window, cacheable read-write
      DWordMemory(0x01, memLo, 0xfebfffff))),                     // above RAM, non-cacheable
    Name('_PRT', Package(...prt)),
    isa,
    Device('IDE', Name('_ADR', Integer(0x00010001))),
    Device('PM', Name('_ADR', Integer(0x00010003))));
  const body = flat([
    Scope('\\_PR', Processor('CPU0', 0, 0, 0)),
    Name('\\_S5', Package(Integer(0), Integer(0), Integer(0), Integer(0))),   // SLP_TYP 0: the PIIX4's soft-off
    Name('\\PICF', Integer(0)),
    Method('\\_PIC', 1, false, Store(Arg(0), Ref('\\PICF'))),
    Scope('\\_SB',
      pci0,
      Method('IQST', 1, false, If(And(Integer(0x80), Arg(0)), Return(Integer(0x09))), Return(Integer(0x0b))),
      Method('IQCR', 1, true,
        Name('PRR0', RT(Interrupt(0x09, 0))),
        CreateDWordField(Ref('PRR0'), 5, 'PRRI'),
        If(LLess(Arg(0), Integer(0x80)), Store(Arg(0), Ref('PRRI'))),
        Return(Ref('PRR0'))),
      link(0), link(1), link(2), link(3),
      Device('LNKS', Name('_HID', EisaId('PNP0C0F')), Name('_UID', Integer(4)),
        Name('_PRS', RT(Interrupt(0x09, SCI_IRQ))),
        Method('_STA', 0, false, Return(Integer(0x0b))),
        Method('_DIS', 0, false),
        Method('_CRS', 0, false, Return(Ref('_PRS'))),
        Method('_SRS', 1, false))),
  ]);
  return table('DSDT', 1, body);
}

/**
 * The MADT (ACPI 2.0 §5.2.10.4), as SeaBIOS writes it for one CPU: the local APIC, the I/O APIC with
 * global interrupts from 0, the PIT's IRQ 0 on GSI 2, the SCI level-triggered and active high, and
 * LINT1 as the NMI. PCAT_COMPAT: the 8259 pair is there too.
 */
export function madt() {
  const entries = flat([
    [0, 8, 0, 0, le(1, 4)],                                       // processor 0, APIC ID 0, enabled
    [1, 12, 0, 0, le(0xfec00000, 4), le(0, 4)],                   // I/O APIC 0
    [2, 10, 0, 0, le(2, 4), le(0, 2)],                            // ISA IRQ 0 -> GSI 2, bus-conforming
    [2, 10, 0, SCI_IRQ, le(SCI_IRQ, 4), le(0x000d, 2)],          // the SCI: level, active high
    [4, 6, 0xff, le(0, 2), 1],                                    // every processor's LINT1 is NMI
  ]);
  return table('APIC', 1, flat([le(0xfee00000, 4), le(1, 4), entries]));
}

/**
 * Every table, laid out from `base` (64-byte aligned): FACS, DSDT, FADT, RSDT, XSDT; and the RSDP.
 * Returns { blobs: [[address, bytes]...], rsdp, addr: {FACS, DSDT, FACP, RSDT, XSDT} }.
 */
export function buildTables({ base, memLo, serial, apic }) {
  const addr = {}, blobs = [];
  let at = base;
  const place = (sig, bytes) => { addr[sig] = at; blobs.push([at, bytes]); at = (at + bytes.length + 15) & ~15; };
  place('FACS', facs());
  const d = dsdt({ memLo, serial });
  place('DSDT', d);
  place('FACP', fadt(addr.FACS, addr.DSDT));
  if (apic) place('APIC', madt());
  const list = apic ? [addr.FACP, addr.APIC] : [addr.FACP];
  place('RSDT', table('RSDT', 1, flat(list.map((a) => le(a, 4)))));
  place('XSDT', table('XSDT', 1, flat(list.map((a) => le(a, 8)))));
  if (at > base + ACPI_BYTES) throw new Error('ACPI tables overflow their region');
  const rsdp = flat([ascii('RSD PTR '), 0, ascii(OEM_ID.padEnd(6)), 2, le(addr.RSDT, 4), le(36, 4), le(addr.XSDT, 8), 0, 0, 0, 0]);
  const sum = (n) => rsdp.slice(0, n).reduce((s, x) => s + x, 0) & 0xff;
  rsdp[8] = (0x100 - sum(20)) & 0xff;
  rsdp[32] = (0x100 - sum(36)) & 0xff;
  return { blobs, rsdp, addr };
}

// ---- the machine -------------------------------------------------------------------------------
// PM1 status bits (ACPI 2.0 §4.7.3.1) and the enables that make them an SCI.
const TMR = 0x0001, GBL = 0x0020, PWRBTN = 0x0100, RTC = 0x0400, WAK = 0x8000;
const SCI_EN = 0x0001, SLP_EN = 0x2000;

export function installACPI(machine) {
  const mem = machine.mem, cpu = machine.cpu;
  const RAM = machine.ramSize || mem.size;
  const fb = machine.vbeFbBase >>> 0;
  const top = fb && fb < RAM ? fb : RAM;
  const base = (top - ACPI_BYTES) & ~0xffff;
  const { blobs, rsdp, addr } = buildTables({ base, memLo: top, serial: !!machine.serial, apic: !!machine.lapic });
  for (const [a, bytes] of blobs) mem.u8.set(bytes, a);
  mem.u8.set(rsdp, RSDP_ADDR);

  // ---- the PIIX4 power-management function, 00:01.3, as QEMU shows it (tools/pcidump.asm) ----
  if (machine.pci) {
    const pm = new Fn(0x0b, [0x71138086, 0x02800103, 0x06800003, 0, 0, 0, 0, 0, 0, 0, 0, 0x11001af4, 0, 0, 0, 0x00000109]);
    const dv = new DataView(pm.cfg.buffer);
    dv.setUint32(0x40, PM_BASE | 1, true);       // PMBA (fixed here: the ports below do not move)
    dv.setUint32(0x58, 0x02000000, true); dv.setUint32(0x5c, 0x10000000, true);
    dv.setUint32(0x60, 0x60000000, true); dv.setUint32(0x64, 0x08000000, true);
    pm.cfg[0x80] = 0x01;                         // PMREGMISC: the PM I/O space enabled, as SeaBIOS leaves it
    machine.pci.fns.push(pm);
  }

  // ---- registers ----
  let sts = 0, en = 0, cnt = 0, gsts = 0, gen = 0, tmrSeen = 0, sci = false;
  const acpi = { base, addr, rsdp: RSDP_ADDR, off: null };
  // The PM timer: three PIT clocks per count (3.579545 MHz = 3 x 1.193182), from the same guest clock
  // as the PIT — cpu.cycles at pitBase cycles per 65536 PIT clocks headless, the wall clock when the
  // page runs in real time (machine.wallClockMs, as the PIT's counter read).
  const ticks = () => (machine.wallClockMs ? machine.wallClockMs() * 3579.545
    : cpu.cycles * (196608 / (machine.pitBase || 0x10000)));
  acpi.timer = () => Math.floor(ticks()) % 0x1000000;
  // TMR_STS: set whenever bit 23 of the count changes, i.e. once per 2^23 counts.
  const tmrEpoch = () => Math.floor(ticks() / 0x800000);
  tmrSeen = tmrEpoch();
  const status = () => { if (tmrEpoch() !== tmrSeen) sts |= TMR; return sts; };
  const update = () => {
    const on = !!(cnt & SCI_EN) && !!((status() & en & (TMR | GBL | PWRBTN | RTC)) || (gsts & gen));
    if (on && !sci) machine.raiseIRQ(SCI_IRQ);
    else if (!on && sci) machine.lowerIRQ(SCI_IRQ);
    sci = on;
  };
  const stop = (why) => {
    acpi.off = why;
    cpu.halted = true; cpu.flags &= ~0x200;      // HLT with IF clear: the run loops stop (and say so)
    if (machine.onPowerOff) machine.onPowerOff(why);
  };
  acpi.powerButton = () => { sts |= PWRBTN; update(); };

  // PM1a block: STS 0-1, EN 2-3, CNT 4-5, TMR 8-11. Byte-addressed, so any access width works.
  let tmrSnap = 0;
  const pmRead = (o) => {
    switch (o) {
      case 0: return status() & 0xff;
      case 1: return status() >> 8;
      case 2: return en & 0xff;
      case 3: return en >> 8;
      case 4: return cnt & 0xff;
      case 5: return (cnt >> 8) & 0x1f;          // SLP_EN reads 0
      case 8: case 9: case 10: return (tmrSnap >> (8 * (o - 8))) & 0xff;
      default: return 0;
    }
  };
  const pmWrite = (o, b) => {
    switch (o) {
      case 0: if (b & TMR) tmrSeen = tmrEpoch(); sts &= ~(b & 0xff); break;   // write 1 to clear
      case 1: sts &= ~(b << 8); break;
      case 2: en = (en & 0xff00) | (b & 0x21); break;                        // TMR_EN, GBL_EN
      case 3: en = (en & 0x00ff) | ((b & 0x05) << 8); break;                 // PWRBTN_EN, RTC_EN
      case 4: cnt = (cnt & ~0x06) | (b & 0x02); break;                       // BM_RLD (GBL_RLS: no BIOS to tell)
      case 5: {
        cnt = (cnt & 0x00ff) | ((b & 0x1c) << 8);                            // SLP_TYP
        if (b & (SLP_EN >> 8)) {
          const typ = (b >> 2) & 7;
          if (typ === 0) return stop('S5');                                  // \_S5: soft off
          sts |= WAK;                                                        // a sleep state we lack: awake at once
        }
        break;
      }
    }
    update();
  };
  for (let o = 0; o < 12; o++) {
    machine.onPortRead(PM_BASE + o, (p, size) => {
      tmrSnap = acpi.timer();
      let v = 0;
      for (let i = 0; i < size; i++) v |= pmRead(p - PM_BASE + i) << (8 * i);
      return v >>> 0;
    });
    machine.onPortWrite(PM_BASE + o, (p, size, v) => { for (let i = 0; i < size; i++) pmWrite(p - PM_BASE + i, (v >>> (8 * i)) & 0xff); });
  }
  // GPE0: STS 0-1 (write 1 to clear), EN 2-3. No event source drives it.
  for (let o = 0; o < 4; o++) {
    machine.onPortRead(GPE0_BASE + o, (p, size) => {
      let v = 0;
      for (let i = 0; i < size; i++) { const r = p - GPE0_BASE + i; v |= ((r < 2 ? gsts : gen) >> (8 * (r & 1)) & 0xff) << (8 * i); }
      return v >>> 0;
    });
    machine.onPortWrite(GPE0_BASE + o, (p, size, v) => {
      for (let i = 0; i < size; i++) {
        const r = p - GPE0_BASE + i, b = ((v >>> (8 * i)) & 0xff) << (8 * (r & 1));
        if (r < 2) gsts &= ~b; else gen = (gen & ~(0xff << (8 * (r & 1)))) | b;
      }
      update();
    });
  }
  // SMI_CMD: there is no SMM, so the "BIOS" answers the OS's request at once.
  machine.onPortWrite(SMI_CMD, (_p, _s, v) => {
    if ((v & 0xff) === ACPI_ENABLE) cnt |= SCI_EN;
    else if ((v & 0xff) === ACPI_DISABLE) cnt &= ~SCI_EN;
    update();
  });
  // The reset register (the PIIX's reset control, CF9h): bit 2 resets. A 32-bit access to CF8h is
  // the PCI address register's, and never reaches here.
  machine.onPortRead(RESET_PORT, () => 0);
  machine.onPortWrite(RESET_PORT, (_p, size, v) => { if (size === 1 && (v & 0x04)) stop('reset'); });

  // The timer's overflow interrupt, for a guest that enables it, checked from the run loop's poll.
  const prevPoll = machine.rtcPoll;
  machine.rtcPoll = prevPoll
    ? () => { prevPoll(); if ((en & TMR) && (cnt & SCI_EN)) update(); }
    : () => { if ((en & TMR) && (cnt & SCI_EN)) update(); };

  snapHook(machine, 'acpi', () => ({ sts, en, cnt, gsts, gen, tmrSeen, sci, off: acpi.off }),
    (o) => { ({ sts, en, cnt, gsts, gen, tmrSeen, sci } = o); acpi.off = o.off; });
  acpi.regs = () => ({ sts: status(), en, cnt, gsts, gen, sci });
  machine.acpi = acpi;
  return acpi;
}
