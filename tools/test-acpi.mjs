// test-acpi.mjs — ACPI on the 32-bit PC (src/acpi.js, docs/notes/2026-12-06-acpi.md).
//
//   node tools/test-acpi.mjs           the tables at several machine sizes, the AML through iasl (Docker,
//                                      skipped without it), tools/acpidump.asm on MIRAGE (nasm, skipped
//                                      without it)
//   node tools/test-acpi.mjs --boot    and the systems, each skipped when its image is absent:
//                                      Linux 5.4 (TinyCore 11) finds the tables, runs on the PM timer and
//                                      powers off through \_S5; ReactOS 0.4.15 gets past "did NOT find
//                                      RSDT" to its desktop
//
// Every run is bounded in guest seconds; the boots take a few minutes of host time each.
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const { Machine } = await import(ROOT + '/src/machine.js');
const { installBIOS } = await import(ROOT + '/src/bios.js');
const { loadFonts } = await import(ROOT + '/tools/harness.mjs');
const { bootCD, bootSector } = await import(ROOT + '/src/boot.js');
const { walkAML, resources, parseDump } = await import(ROOT + '/tools/acpi-compare.mjs');
const BOOT = process.argv.includes('--boot');

let pass = 0, fail = 0, skip = 0;
const eq = (name, got, want) => {
  if (String(got) === String(want)) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}\n       got  ${got}\n       want ${want}`); }
};
const skipped = (name, why) => { skip++; console.log(`  skip ${name} (${why})`); };
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

// ---- the tables, at every size a machine comes in -------------------------------------------------
console.log('tables');
const tables = (mc) => {
  const u8 = mc.mem.u8, r32 = (a) => (u8[a] | (u8[a + 1] << 8) | (u8[a + 2] << 16) | (u8[a + 3] << 24)) >>> 0;
  const sum = (a, n) => u8.subarray(a, a + n).reduce((s, x) => (s + x) & 0xff, 0);
  const rsdp = mc.acpi.rsdp, rsdt = r32(rsdp + 16), fadt = r32(rsdt + 36), dsdt = r32(fadt + 40);
  return { u8, r32, sum, rsdp, rsdt, xsdt: r32(rsdp + 24), fadt, dsdt, facs: r32(fadt + 36) };
};
for (const [mib, opts] of [[4, {}], [16, {}], [64, { serial: true }], [256, {}], [512, {}], [64, { vga: 'cirrus' }]]) {
  const mc = new Machine({ memSize: mib << 20 });
  installBIOS(mc, { ems: false, acpi: true, ...opts });
  const t = tables(mc), base = mc.acpi.base;
  const ok = [t.sum(t.rsdp, 20), t.sum(t.rsdp, 36), ...[t.rsdt, t.xsdt, t.fadt, t.dsdt].map((a) => t.sum(a, t.r32(a + 4)))].every((s) => s === 0);
  const inside = [t.rsdt, t.xsdt, t.fadt, t.dsdt, t.facs].every((a) => a >= base && a + 0x40 <= base + 0x10000);
  let ns = null;
  try { ns = walkAML(t.u8.subarray(t.dsdt, t.dsdt + t.r32(t.dsdt + 4))); } catch (e) { ns = e.message; }
  const top = Math.min(mc.vbeFbBase >>> 0, mc.ramSize || mc.mem.size);
  const win = typeof ns === 'object' ? resources(ns.get('\\_SB_.PCI0._CRS').data).filter(([tag]) => tag === 0x87).pop()[1] : null;
  const winMin = win ? new DataView(win.buffer, win.byteOffset).getUint32(10, true) : -1;
  eq(`${mib} MiB${opts.vga ? ' Cirrus' : ''}${opts.serial ? ' with COM1' : ''}: checksums, the tables under the framebuffer, the DSDT parses, PCI0's window from ${top.toString(16)}h`,
    [ok, inside, base + 0x10000 <= top, typeof ns === 'object', winMin === top, typeof ns === 'object' && ns.has('\\_SB_.PCI0.ISA_.COM1') === !!opts.serial].join(),
    'true,true,true,true,true,true');
}

// ---- the AML through iasl (Debian's acpica-tools in Docker) -------------------------------------
console.log('iasl');
const dockerImage = (() => {
  if (!have('docker')) return null;
  try { execFileSync('docker', ['image', 'inspect', 'mirage-iasl'], { stdio: 'ignore' }); return 'mirage-iasl'; } catch { return null; }
})();
if (!dockerImage) skipped('iasl -d and recompile', 'no Docker image mirage-iasl: sh tools/acpi-iasl.sh --build');
else {
  const mc = new Machine({ memSize: 64 << 20 });
  installBIOS(mc, { ems: false, acpi: true, serial: true });
  const t = tables(mc), dir = mkdtempSync(join(tmpdir(), 'mirage-acpi-'));
  writeFileSync(join(dir, 'dsdt.dat'), t.u8.subarray(t.dsdt, t.dsdt + t.r32(t.dsdt + 4)));
  writeFileSync(join(dir, 'facp.dat'), t.u8.subarray(t.fadt, t.fadt + t.r32(t.fadt + 4)));
  const out = execFileSync('docker', ['run', '--rm', '-v', `${dir}:/w`, dockerImage, 'sh', '-c',
    'iasl -d dsdt.dat facp.dat >/dev/null 2>&1; iasl -p /tmp/x dsdt.dsl 2>&1 | tail -1; grep -c "Revision : 03" facp.dsl; grep -o "Reset Register Supported (V2) : 1" facp.dsl'], { encoding: 'utf8' });
  rmSync(dir, { recursive: true, force: true });
  // The two warnings: Processor() (deprecated in ACPI 6, what Windows 2000/XP need) and a Name() in
  // IQCR (QEMU's construction, a remark).
  eq('the DSDT disassembles and recompiles with no error; the FADT decodes as revision 3 with a reset register',
    out.trim().split('\n').map((l) => l.replace(/, \d+ Optimizations/, '')).join(' | '),
    'Compilation successful. 0 Errors, 1 Warnings, 1 Remarks | 1 | Reset Register Supported (V2) : 1');
}

// ---- tools/acpidump.asm on MIRAGE: what an OS finds, and the PM timer against the PIT -------------
console.log('acpidump.asm');
if (!have('nasm')) skipped('acpidump.asm', 'no nasm');
else {
  const dir = mkdtempSync(join(tmpdir(), 'mirage-acpi-'));
  execFileSync('nasm', ['-f', 'bin', join(ROOT, 'tools/acpidump.asm'), '-o', join(dir, 'a.img')]);
  const img = new Uint8Array(1474560); img.set(readFileSync(join(dir, 'a.img')));
  rmSync(dir, { recursive: true, force: true });
  const mc = new Machine({ memSize: 128 << 20 });
  installBIOS(mc, { ems: false, acpi: true, serial: true });
  let text = '', done = false;
  mc.serial.onTx = (b) => { text += String.fromCharCode(b); };
  mc.onPortWrite(0xf4, () => { done = true; });
  mc.disk.attach(0, img);
  bootSector(mc, img, { drive: 0 });
  const end = 30 * 18.2065 * mc.pitBase;
  while (!done && mc.cpu.cycles < end) mc.runSlice(20000);
  const d = parseDump(text);
  eq('the probe finds the RSDP and the tables an OS walks to', d.order.join(' '), 'RSDP XSDT RSDT FACP FACS DSDT');
  eq('...E820 reserves them: the range holding the FADT is type 2', d.e820.some(([b, l, t]) => t === 2 && parseInt(b, 16) <= d.tables.FACP.addr && d.tables.FACP.addr < parseInt(b, 16) + parseInt(l, 16)), true);
  eq('...ACPI_ENABLE to SMI_CMD sets SCI_EN, as on QEMU (0000 -> 0001)', [d.hw.cntBefore, d.hw.cntAfter].join(), '0,1');
  // 18 BIOS ticks are 18 x 65536 PIT clocks; the PM timer runs at three times the PIT's clock.
  eq('...the PM timer over 18 BIOS ticks: 18 x 65536 x 3 counts, exactly (QEMU: 3566848 by the wall clock)', d.hw.tmr18, 18 * 65536 * 3);
}

// ---- the systems -------------------------------------------------------------------------------
const run = (mc, secs, until) => {
  const c = mc.cpu, end = c.cycles + secs * 18.2065 * mc.pitBase;
  while (c.cycles < end && !(c.halted && !(c.flags & 0x200))) { mc.runSlice(20000); mc.pumpKeyboard(); if (until && until()) return true; }
  return !!(until && until());
};
if (!BOOT) console.log('systems: --boot to run them');
else {
  console.log('Linux 5.4 (TinyCore 11)');
  const tcIso = join(ROOT, 'boot/v86/TinyCore-11.0.iso');
  if (!existsSync(tcIso)) skipped('TinyCore', 'boot/v86/TinyCore-11.0.iso absent');
  else {
    const mc = new Machine({ memSize: 256 << 20, cpu: '686' });
    installBIOS(mc, { ems: false, acpi: true, serial: true });
    loadFonts(mc);
    let log = '';
    mc.serial.onTx = (b) => { log += String.fromCharCode(b); };
    bootCD(mc, new Uint8Array(readFileSync(tcIso)));
    // Its boot menu (menu.c32, through INT 16h): Tab edits the command line. The console on COM1 and
    // busybox's shell as init: TinyCore's own init waits minutes on udev's modprobes here (COMPATIBILITY).
    run(mc, 3); mc.keyQueue.push({ scan: 0x0f, ascii: 9 }); run(mc, 1);
    for (const ch of ' rdinit=/bin/sh console=ttyS0 loglevel=8') mc.keyQueue.push({ scan: 0, ascii: ch.charCodeAt(0) });
    mc.keyQueue.push({ scan: 0x1c, ascii: 13 });
    const shell = run(mc, 900, () => /# $/.test(log.slice(-20)));
    const lines = log.replace(/\r/g, '').split('\n');
    const has = (re) => lines.some((l) => re.test(l));
    eq('the kernel lists MIRAGE\'s RSDP, XSDT, FACP (v03), DSDT and FACS',
      ['RSDP 0x00000000000FD100', 'XSDT', 'FACP .*\\(v03 MIRAGE', 'DSDT', 'FACS'].map((s) => has(new RegExp(`^ACPI: ${s}`))).join(), 'true,true,true,true,true');
    eq('...enables the interpreter, sees S0 and S5, the PCI root bridge, the five links, routes through them',
      [/ACPI: Interpreter enabled/, /ACPI: \(supports S0 S5\)/, /ACPI: PCI Root Bridge \[PCI0\]/, /PCI Interrupt Link \[LNKS\] \(IRQs \*9\)/, /PCI: Using ACPI for IRQ routing/].map(has).join(), 'true,true,true,true,true');
    eq('...finds the keyboard, the mouse, COM1 and the RTC through ACPI PnP, registers the acpi_pm clocksource',
      [/PNP0303 \(active\)/, /PNP0f13 \(active\)/, /PNP0501 \(active\)/, /PNP0b00 \(active\)/, /clocksource: acpi_pm/].map(has).join(), 'true,true,true,true,true');
    eq('...and reports no ACPI error or warning', lines.filter((l) => /ACPI (BIOS )?(Error|Warning)/i.test(l)).join(' | ') || 'none', 'none');
    if (!shell) eq('the shell on COM1', 'not within 900 guest s', 'a prompt');
    else {
      mc.serial.receive('poweroff -f\n');
      run(mc, 60, () => !!mc.acpi.off);
      eq('`poweroff -f` at the shell: "entering S5", and the machine is off', [/system sleep state S5/.test(log), mc.acpi.off].join(), 'true,S5');
    }
    mc.rec.reset();   // one machine per process at a time: the next one runs at full speed
  }

  console.log('ReactOS 0.4.15');
  const rosImg = join(ROOT, 'boot/v86/reactos-v3.img');
  if (!existsSync(rosImg)) skipped('ReactOS', 'boot/v86/reactos-v3.img absent');
  else {
    const mc = new Machine({ memSize: 256 << 20, cpu: 'pentiumpro' });
    installBIOS(mc, { ems: false, acpi: true });
    loadFonts(mc);
    const bytes = new Uint8Array(readFileSync(rosImg));
    const dv = new DataView(bytes.buffer), e = 0x1be, lba = dv.getUint32(e + 8, true), n = dv.getUint32(e + 12, true);
    const sh = bytes[e + 1], ss = bytes[e + 2] & 63, eh = bytes[e + 5], es = bytes[e + 6] & 63, ec = bytes[e + 7] | ((bytes[e + 6] & 0xc0) << 2);
    const spt = sh ? (lba - (ss - 1)) / sh : 63, hd = Math.round(((lba + n - 1 - (es - 1)) / spt - eh) / ec);
    mc.disk.attach(0x80, bytes, { cyl: Math.floor(bytes.length / (hd * spt * 512)), heads: hd, spt, type: 3 });
    bootSector(mc, bytes, { drive: 0x80 });
    // Its desktop: the 1024x768 frame of its background (3A6EA5h, ReactOS's blue), drawn by win32k.
    const { Video } = await import(ROOT + '/src/video.js');
    const canvas = { width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) };
    const v = new Video(mc, canvas); v.font = mc.font;
    const desktop = () => { v.frame = 16; v.render(); if (v.imgW !== 1024) return false; const p = v.u32[100 * 1024 + 100] & 0xffffff; return p === 0xa56e3a; };
    let seen = false;
    for (let t = 0; t < 400 && !seen && !(mc.cpu.halted && !(mc.cpu.flags & 0x200)); t += 20) { run(mc, 20); seen = desktop(); }
    eq('ReactOS passes "did NOT find RSDT" and draws its desktop at 1024x768 within 400 guest s', seen, true);
    mc.rec.reset();
  }
}

console.log(`\ntest-acpi: ${pass} passed, ${fail} failed, ${skip} skipped`);
process.exit(fail ? 1 : 0);
