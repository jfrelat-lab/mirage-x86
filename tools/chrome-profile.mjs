// chrome-profile.mjs — the profile directory of a headless Chrome a tool starts, and its removal once both are gone:
// some 80 MB each, which filled a disk (98 GB) when the tools left them.
//
// The removal is a shell's of its own session, waiting for the tool to end: it ends Chrome if the tool did not, waits for
// it (Chrome writes until its last moment), then removes the directory -- also when the tool is interrupted or killed.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const AFTER = `while kill -0 "$1" 2>/dev/null; do sleep 0.5; done
kill -9 "$2" 2>/dev/null; while kill -0 "$2" 2>/dev/null; do sleep 0.2; done
for i in 1 2 3 4 5 6 7 8 9 10; do rm -rf "$3" 2>/dev/null; sleep 0.5; [ -e "$3" ] || exit 0; done`;

/** Chrome started with `args` and a profile of its own: its process. */
export function startChrome(exe, args) {
  const dir = mkdtempSync(join(tmpdir(), 'chperf-'));
  const chrome = spawn(exe, [`--user-data-dir=${dir}`, ...args], { stdio: 'ignore' });
  spawn('/bin/sh', ['-c', AFTER, 'chrome-profile', String(process.pid), String(chrome.pid || 0x7fffffff), dir], { detached: true, stdio: 'ignore' }).unref();
  return chrome;
}
