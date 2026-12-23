// play.mjs — the native build's PLAY MODE without a person: SDL's keyboard events pushed from a script
// (rc_sdl.c RC_EVENTS: "frame down|up|quit scancode", at the frame shown), the window on SDL's dummy
// driver, and the program's memory at its end (RC_ENDMEM) read back.
//
//   node tools/recomp/play.mjs            (minikbd, minitext and minisnd, the committed programs; exit 1 on a failure)
//
//   minikbd   its own INT 8 (the PIT sixteen times as fast) and INT 9: Right (E0 4Dh), Space and Right
//             pressed and let go -- three presses counted by its handler (E0 is not one), none held
//             at the end, the block moved right, then the window closed; its ticks against
//             the time played, at the PIT's rate of real time (1193182 / 4096 a second), within 10%
//   minitext  INT 16h AH=00h waiting with the window alive: h, Shift+i, then Esc; h and I echoed on its
//             text screen
//   closure   miniclos, profiled with no key: a, a, a, then q -- code MIRAGE never ran (a Jcc's other
//             side, a function never entered, its loop, the program's end), translated by the static
//             closure: three keys counted, their sum, the end by q; built without the closure, it stops
//   tables    miniclos's 0, 1, 2, 2, 3: its switch's jump table, its call table and its pointer,
//             targets never taken under the profile; built without the tables, it stops at the switch
//   stop      miniclos's Esc, a jump into zeros (not code): the C stops naming it, its window kept
//             until closed
//   close     minitext again, the window closed (SDL_QUIT) while it waits: the process ends there
//   sound     minisnd's OPL and speaker to SDL's audio device (dummy driver), at the rate of real time
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { OUT, prepare } from './common.mjs';
import { prepareGame, buildGameNative, gameKeys } from './game.mjs';
import { buildNative } from './native.mjs';

const SC = { right: 79, space: 44, escape: 41, h: 11, i: 12, lshift: 225, a: 4, q: 20, d0: 39, d1: 30, d2: 31, d3: 32 };   // SDL scancodes

function play(exe, events, name) {
  const ev = join(OUT, `${name}.events`), mem = join(OUT, `${name}.endmem`);
  writeFileSync(ev, events.map((e) => e.join(' ')).join('\n') + '\n');
  rmSync(mem, { force: true });
  const t0 = performance.now();
  const r = spawnSync(exe, ['--play'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', RC_EVENTS: ev, RC_ENDMEM: mem } });
  const wall = (performance.now() - t0) / 1000;
  let m = null; try { m = readFileSync(mem); } catch { /* none: it did not end by itself */ }
  rmSync(ev, { force: true }); rmSync(mem, { force: true });
  const played = /played ([\d.]+) s/.exec(r.stderr ?? '');
  return { status: r.status, stderr: (r.stderr ?? '').trim(), stdout: r.stdout ?? '', mem: m, played: played ? +played[1] : null, wall };
}

export async function playChecks() {
  const out = [];
  {
    const prep = await prepareGame('minikbd', gameKeys('minikbd'));
    const { exe } = buildGameNative(prep);
    const r = play(exe, [[10, 'down', SC.right], [40, 'up', SC.right], [50, 'down', SC.space], [52, 'up', SC.space], [60, 'down', SC.right], [62, 'up', SC.right], [80, 'quit']], 'minikbd');
    // its variables: the COM's (game.mjs: loaded at the PSP; the labels' offsets from the listing)
    const lst = spawnSync(process.env.NASM ?? 'nasm', ['-f', 'bin', '-o', '/dev/null', '-l', '/dev/stdout', join(OUT, '..', 'minikbd.asm')], { encoding: 'utf8' }).stdout;
    const off = (label) => { const l = lst.split('\n').find((x) => new RegExp(`^\\s*\\d+\\s+([0-9A-F]{8})\\s.*\\s${label}:`).test(x)); return l ? parseInt(/^\s*\d+\s+([0-9A-F]{8})/.exec(l)[1], 16) + 0x100 : null; };
    let why = null;
    if (!r.mem) why = `no end (${r.status}: ${r.stderr.slice(0, 200)})`;
    else {
      // The PSP: the segment whose 0:0 is INT 20h (CD 20) and whose code at 103h is the frame point's MOV AX,[ticks].
      let seg = null;
      for (let s = 0x60; s < 0x9000 && seg === null; s++) if (r.mem[s * 16] === 0xcd && r.mem[s * 16 + 1] === 0x20 && r.mem[s * 16 + 0x100] === 0xe9) seg = s;
      if (seg === null) why = 'its PSP not found';
      else {
        const w = (o) => r.mem.readUInt16LE(seg * 16 + o);
        const keys = w(off('keys')), ticks = w(off('ticks')), pos = w(off('pos')), held = [...r.mem.subarray(seg * 16 + off('held'), seg * 16 + off('held') + 128)].filter(Boolean).length;
        const rate = r.played ? ticks / r.played : 0, want = 1193182 / 4096;
        if (keys !== 3) why = `${keys} presses counted, not 3`;
        else if (!/window closed/.test(r.stderr)) why = `it did not end on the window's close: ${r.stderr.slice(0, 200)}`;
        else if (held) why = `${held} keys still held`;
        else if (pos <= 0x1000) why = `the block did not move right (${pos.toString(16)})`;
        else if (Math.abs(rate / want - 1) > 0.1) why = `${rate.toFixed(1)} ticks a second, not ${want.toFixed(1)}`;
        out.push({ name: 'minikbd', ok: !why, detail: why ?? `3 presses, none held, moved to ${pos.toString(16)}, ${ticks} ticks in ${r.played.toFixed(2)} s (${rate.toFixed(1)}/s, the PIT's ${want.toFixed(1)})` });
      }
    }
    if (why && !out.find((x) => x.name === 'minikbd')) out.push({ name: 'minikbd', ok: false, detail: why });
  }
  {
    // Code the profile never ran: miniclos's keys (the profile pressed none). Its variables after its
    // zeros: ticks, keys, sum (the listing's offsets, as minikbd's).
    const prep = await prepareGame('miniclos', {});
    const lst = spawnSync(process.env.NASM ?? 'nasm', ['-f', 'bin', '-o', '/dev/null', '-l', '/dev/stdout', join(OUT, '..', 'miniclos.asm')], { encoding: 'utf8' }).stdout;
    const off = (label) => { const l = lst.split('\n').find((x) => new RegExp(`^\\s*\\d+\\s+([0-9A-F]{8})\\s.*\\s${label}:`).test(x)); return parseInt(/^\s*\d+\s+([0-9A-F]{8})/.exec(l)[1], 16) + 0x100; };
    const keysAQ = [[10, 'down', SC.a], [11, 'up', SC.a], [20, 'down', SC.a], [21, 'up', SC.a], [30, 'down', SC.a], [31, 'up', SC.a], [40, 'down', SC.q], [41, 'up', SC.q], [200, 'quit']];
    const { exe } = buildGameNative(prep);
    const r = play(exe, keysAQ, 'miniclos');
    let why = null, detail = '';
    if (!r.mem) why = `no end by q (${r.status}: ${(r.stdout + r.stderr).slice(0, 300)})`;
    else {
      let seg = null;
      for (let s = 0x60; s < 0x9000 && seg === null; s++) if (r.mem[s * 16] === 0xcd && r.mem[s * 16 + 1] === 0x20 && r.mem[s * 16 + 0x100] === 0xb8 && r.mem[s * 16 + 0x101] === 0x09 && r.mem[s * 16 + 0x102] === 0x35) seg = s;
      const w = (o) => r.mem.readUInt16LE(seg * 16 + o);
      // three times 3 * 'a' (61h), then 1000h, -100h, 1000h by the parity of the count
      if (seg === null) why = 'its PSP not found';
      else if (w(off('keys')) !== 3 || w(off('sum')) !== 0x2269) why = `keys ${w(off('keys'))}, sum ${w(off('sum')).toString(16)}: not 3 and 2269`;
      // its INT 9, chained to the BIOS's: every make and break seen (q's break may come after its end)
      // (INT 16h's queue is filled as the key comes, its IRQ at the next tick: q may end it before its INT 9 sees q)
      else if (w(off('scans')) < 6 || ![0x1e, 0x10].includes(w(off('scan')) & 0x7f)) why = `its INT 9 saw ${w(off('scans'))} scancodes, the last ${w(off('scan')).toString(16)}`;
      else detail = `three keys counted and summed (2269h) by code MIRAGE never ran, ${w(off('scans'))} scancodes through its INT 9 chained to the BIOS's, ended by q`;
    }
    // 0, 1, 2, 2, 3 then q: the switch's cases (sum +1, +10h), the call table's two functions (sum2 +2, +1),
    // the pointer's function (sum2 +10h).
    const keysT = [[10, 'down', SC.d0], [11, 'up', SC.d0], [20, 'down', SC.d1], [21, 'up', SC.d1], [30, 'down', SC.d2], [31, 'up', SC.d2], [40, 'down', SC.d2], [41, 'up', SC.d2], [45, 'down', SC.d3], [46, 'up', SC.d3], [50, 'down', SC.q], [51, 'up', SC.q], [200, 'quit']];
    const t = play(exe, keysT, 'miniclos-tables');
    let whyT = null;
    if (!t.mem) whyT = `no end by q (${t.status}: ${(t.stdout + t.stderr).slice(0, 300)})`;
    else {
      let seg = null;
      for (let s = 0x60; s < 0x9000 && seg === null; s++) if (t.mem[s * 16] === 0xcd && t.mem[s * 16 + 1] === 0x20 && t.mem[s * 16 + 0x100] === 0xb8 && t.mem[s * 16 + 0x101] === 0x09 && t.mem[s * 16 + 0x102] === 0x35) seg = s;
      const w = (o) => t.mem.readUInt16LE(seg * 16 + o);
      if (seg === null) whyT = 'its PSP not found';
      else if (w(off('sum')) !== 0x11 || w(off('sum2')) !== 0x13) whyT = `sum ${w(off('sum')).toString(16)}, sum2 ${w(off('sum2')).toString(16)}: not 11h and 13h`;
    }
    process.env.RC_NOTABLES = '1';
    const noTables = buildGameNative(prep, { suffix: '-notables' }).exe;
    delete process.env.RC_NOTABLES;
    const nt = play(noTables, keysT, 'miniclos-notables');
    if (!whyT && !/exit 6/.test(nt.stderr)) whyT = `without the tables it did not stop (${nt.status}: ${nt.stderr.slice(0, 200)})`;
    out.push({ name: 'tables', ok: !whyT, detail: whyT ?? `the switch's cases, the call table's functions and the pointer's run (11h, 13h); without the tables: "${/^\S+: jmp.*$/m.exec(nt.stdout)?.[0]}"` });
    process.env.RC_NOCLOSURE = '1';
    const without = buildGameNative(prep, { suffix: '-noclosure' }).exe;
    delete process.env.RC_NOCLOSURE;
    const n = play(without, keysAQ, 'miniclos-noclosure');
    if (!why && !/exit 6/.test(n.stderr)) why = `without the closure it did not stop (${n.status}: ${n.stderr.slice(0, 200)})`;
    out.push({ name: 'closure', ok: !why, detail: why ?? `${detail}; without the closure: "${/^\S+: a path MIRAGE did not take.*$/m.exec(n.stdout)?.[0]}"` });
    // Esc: a jump into zeros -- not code: the C stops there naming it, the window kept until closed.
    const s = play(exe, [[10, 'down', SC.escape], [12, 'up', SC.escape], [60, 'quit']], 'miniclos-stop');
    const stopped = /not code \(zeros\)/.test(s.stdout) && /stopped after [\d.]+ s of play \(exit 6/.test(s.stderr) && /window closed/.test(s.stderr) && s.status === 0;
    out.push({ name: 'stop', ok: stopped, detail: stopped ? `Esc into zeros: "${/^\S+: not code.*$/m.exec(s.stdout)?.[0]}", the window kept until closed` : `not stopped and kept (${s.status}: ${(s.stdout + s.stderr).slice(0, 300)})` });
  }
  {
    const prep = await prepare('minitext');
    const { exe } = buildNative('minitext', prep, {});
    const r = play(exe, [[5, 'down', SC.h], [6, 'up', SC.h], [10, 'down', SC.lshift], [11, 'down', SC.i], [12, 'up', SC.i], [13, 'up', SC.lshift], [20, 'down', SC.escape], [21, 'up', SC.escape]], 'minitext');
    let text = '';
    if (r.mem) for (let i = 0; i < 80 * 25; i++) text += String.fromCharCode(r.mem[0xb8000 + i * 2]);
    const ok = !!r.mem && /h\d+A/.test(text) && /I\d+A/.test(text);   // (each key echoed, then its count and three A's)
    out.push({ name: 'minitext', ok, detail: ok ? `h and Shift+I echoed, ended by its Esc after ${r.played?.toFixed(2)} s` : `not h and I on its screen (${r.status}: ${r.stderr.slice(0, 200)})` });
    const c = play(exe, [[5, 'quit']], 'minitext-close');
    const closed = /window closed/.test(c.stderr) && c.status === 0 && c.wall < 20;
    out.push({ name: 'close', ok: closed, detail: closed ? `ended on the window's close (${c.wall.toFixed(2)} s)` : `did not end on the close (${c.status}: ${c.stderr.slice(0, 200)})` });
  }
  {
    // The sound to SDL's audio device (the dummy driver: the frames given to it counted): as many as the
    // time played at 48000 Hz, within 10% (a fifth of a second of queue), and its OPL and speaker heard.
    const prep = await prepare('minisnd');
    const { exe } = buildNative('minisnd', prep, {});
    const r = play(exe, [[270, 'quit']], 'minisnd');
    const a = /audio: (\d+) frames at (\d+) Hz to the device, (\d+) not silent/.exec(r.stderr);
    let why = null;
    if (!a || !r.played) why = `no audio device (${r.status}: ${r.stderr.slice(0, 200)})`;
    else if (Math.abs(+a[1] / (+a[2] * r.played) - 1) > 0.1) why = `${a[1]} frames in ${r.played.toFixed(2)} s at ${a[2]} Hz`;
    else if (+a[3] < +a[1] / 2) why = `${a[3]} of ${a[1]} frames not silent`;
    out.push({ name: 'sound', ok: !why, detail: why ?? `${a[1]} frames to the audio device in ${r.played.toFixed(2)} s (${(+a[1] / r.played).toFixed(0)}/s at ${a[2]} Hz), ${a[3]} not silent` });
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await playChecks();
  for (const x of r) console.log(`${x.name}  ${x.ok ? 'ok' : 'FAILED'}: ${x.detail}`);
  process.exit(r.every((x) => x.ok) ? 0 : 1);
}
