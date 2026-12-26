// mono.js — what a Unity 3 player and the Mono 2.6 runtime beside it (mono.dll) import that no other program here
// did: the wide twins of calls the tables have, PSAPI's modules, the HID parser's, and the system services of a
// machine with none of them (users and their rights, signed web players, sockets that overlap), which refuse.
import { wstr, putW } from './modern.js';

export function monoApis({ st, kernel32, user32, gdi32, setError, bstr }) {
  const A = (t, name) => t[name][1];
  const withA = (x, w, fn) => {
    if (!w) return fn(0);
    const s = wstr(x, w), p = x.win.heapAlloc(s.length + 1);
    x.write(p, Uint8Array.from(s + '\0', (c) => c.charCodeAt(0) & 0xff));
    try { return fn(p); } finally { x.win.heapFree(p); }
  };
  // A service this machine has none of: ERROR_CALL_NOT_IMPLEMENTED (120), or the call's own error, and FALSE.
  const refuse = (sig, err = 120, ret = 0) => [sig, (x) => { setError(x, err); return ret; }];
  const attributes = (x, w) => withA(x, w, (p) => A(kernel32, 'GetFileAttributesA')(x, p)) >>> 0;
  const named = (x, name) => { const h = name && st.kNames.get(wstr(x, name)); if (!h) { setError(x, 2); return 0; } return h; };
  const NOERR = (sig) => [sig, () => 1];
  // The program's module and its DLLs, the program first.
  const modules = (x) => [{ base: x.win.base, size: x.win.size || 0x1000000, name: '' }, ...x.win.modules.values()];
  const moduleOf = (x, h) => modules(x).find((m) => m.base === (h >>> 0)) || (h ? null : modules(x)[0]);
  const path = (x, h, buf, n, whole) => {
    const m = moduleOf(x, h); if (!m) { setError(x, 6); return 0; }
    const t = x.win.heapAlloc(261); let s;
    try { A(kernel32, 'GetModuleFileNameA')(x, h || x.win.base, t, 260); s = x.str(t, 260) || m.name; } finally { x.win.heapFree(t); }
    return putW(x, buf, n, whole ? s : s.replace(/^.*[\\/]/, ''));
  };
  return {
    'kernel32.dll': {
      // The time in a FAT file's two words: the year from 1980, the seconds by twos.
      FileTimeToDosDateTime: ['ppp', (x, ft, pd, pt) => {
        const d = new Date((x.r32(ft + 4) * 4294967296 + x.r32(ft)) / 10000 - 11644473600000), y = d.getUTCFullYear() - 1980;
        if (!(y >= 0 && y < 128)) { setError(x, 87); return 0; }
        x.w16(pd, y << 9 | (d.getUTCMonth() + 1) << 5 | d.getUTCDate()); x.w16(pt, d.getUTCHours() << 11 | d.getUTCMinutes() << 5 | d.getUTCSeconds() >> 1); return 1;
      }],
      InterlockedExchangeAdd: ['pu', (x, p, n) => { const v = x.r32(p); x.w32(p, (v + n) >>> 0); return v; }],
      // The one process there is, this one: its own bytes.
      ReadProcessMemory: ['pppup', (x, proc, at, buf, n, done) => { x.write(buf, x.bytes(at, n)); if (done) x.w32(done, n); return 1; }],
      FlushConsoleInputBuffer: NOERR('p'), SetProcessWorkingSetSize: NOERR('puu'),
      GetPriorityClass: ['p', () => 0x20],                                       // NORMAL_PRIORITY_CLASS
      OpenMutexW: ['uip', (x, acc, inherit, name) => named(x, name)], OpenSemaphoreW: ['uip', (x, acc, inherit, name) => named(x, name)],
      OpenEventW: ['uip', (x, acc, inherit, name) => named(x, name)],
      GetLogicalDriveStringsW: ['up', (x, n, buf) => { if (n >= 5) { putW(x, buf, 4, 'C:\\'); x.w16(buf + 8, 0); } return 4; }],
      GetVolumeInformationW: ['ppupppp' + 'u', (x, root, name, nn, serial, maxlen, flags, fs, nfs) => {
        if (name) putW(x, name, nn, ''); if (serial) x.w32(serial, 0x12345678); if (maxlen) x.w32(maxlen, 255); if (flags) x.w32(flags, 6); if (fs) putW(x, fs, nfs, 'NTFS'); return 1;
      }],
      GetDiskFreeSpaceExW: ['pppp', (x, dir, avail, total, free) => { for (const p of [avail, total, free]) if (p) { x.w32(p, 0x40000000); x.w32(p + 4, 0); } return 1; }],
      GetDiskFreeSpaceExA: ['pppp', (x, dir, avail, total, free) => { for (const p of [avail, total, free]) if (p) { x.w32(p, 0x40000000); x.w32(p + 4, 0); } return 1; }],
      VerLanguageNameW: ['upu', (x, lang, buf, n) => putW(x, buf, n, 'English (United States)')],
      // A thread by its id, as CreateThread's handle names it; none of that id: ERROR_INVALID_PARAMETER.
      OpenThread: ['uiu', (x, access, inherit, tid) => { if (tid === x.lx.pid || x.lx.procs.some((q) => q.pid === tid)) return 0x2000 + tid; setError(x, 87); return 0; }],
      ReplaceFileW: refuse('pppupp'), CreatePipe: refuse('pppu'), SignalObjectAndWait: refuse('ppui', 120, 0xffffffff),
    },
    'user32.dll': {
      GetProcessWindowStation: ['', () => 0x2c], GetThreadDesktop: ['u', () => 0x30],
      // The window station and the desktop by name (UOI_NAME 2): an interactive user's.
      GetUserObjectInformationA: ['pipup', (x, h, what, buf, n, need) => { const s = (h === 0x2c ? 'WinSta0' : 'Default') + '\0'; if (need) x.w32(need, s.length); if (what !== 2 || n < s.length) { setError(x, 122); return 0; } x.write(buf, Uint8Array.from(s, (c) => c.charCodeAt(0))); return 1; }],
      GetUserObjectInformationW: ['pipup', (x, h, what, buf, n, need) => { const s = h === 0x2c ? 'WinSta0' : 'Default', k = 2 * s.length + 2; if (need) x.w32(need, k); if (what !== 2 || n < k) { setError(x, 122); return 0; } putW(x, buf, s.length + 1, s); return 1; }],
      // GA_PARENT 1, GA_ROOT 2, GA_ROOTOWNER 3.
      GetAncestor: ['pu', (x, h, how) => { const up = (w) => A(user32, 'GetParent')(x, w); if (how === 1) return up(h) || 0x10004; let w = h, p; while ((p = up(w))) w = p; return w; }],
      GetRawInputDeviceInfoW: ['pupp', () => -1],
      GetCaretBlinkTime: ['', () => 530], SetMenuDefaultItem: NOERR('puu'),
      SendDlgItemMessageW: ['piuuu', (x, dlg, id, msg, wp, lp) => A(user32, 'SendMessageW')(x, A(user32, 'GetDlgItem')(x, dlg, id), msg, wp, lp, 20)],
      // The flags' MWMO_WAITALL (1) is MsgWaitForMultipleObjects' `all`.
      MsgWaitForMultipleObjectsEx: ['upuuu', (x, n, handles, ms, mask, flags) => A(user32, 'MsgWaitForMultipleObjects')(x, n, handles, flags & 1, ms, mask)],
    },
    'gdi32.dll': {
      // A LOGFONTW is a LOGFONTA with its face in 32 wide characters (92 bytes); any other object is the same in both.
      GetObjectW: ['pip', (x, h, n, p) => {
        const o = st.gdi.get(h); if (!o || o.kind !== 'font') return A(gdi32, 'GetObjectA')(x, h, n, p);
        if (!p) return 92; if (n < 92) return 0;
        const t = x.win.heapAlloc(60); try { A(gdi32, 'GetObjectA')(x, h, 60, t); x.write(p, x.bytes(t, 28)); x.write(p + 28, new Uint8Array(64)); putW(x, p + 28, 32, x.str(t + 28, 32)); } finally { x.win.heapFree(t); } return 92;
      }],
    },
    'advapi32.dll': {
      CryptAcquireContextW: ['pppuu', (x, ph) => { x.w32(ph, 0x7c0001); return 1; }],
      // A signature is checked with these (the web player's): no key is imported, so none is found good.
      CryptImportKey: refuse('ppupup'), CryptCreateHash: refuse('pupup'), CryptHashData: refuse('ppuu'), CryptVerifySignatureA: refuse('ppuppu'), CryptGetHashParam: refuse('puppu'), CryptDestroyHash: NOERR('p'), CryptDestroyKey: NOERR('p'),
      RegisterEventSourceA: refuse('pp'), DeregisterEventSource: NOERR('p'), ReportEventA: refuse('puuupuupp'),
      // One user, no other's rights to take or read. The security calls return their error.
      SetNamedSecurityInfoW: ['puupppp', () => 120], GetNamedSecurityInfoW: ['puuppppp', () => 120], GetEffectiveRightsFromAclW: ['ppp', () => 120], SetEntriesInAclW: ['uppp', () => 120],
      BuildTrusteeWithSidW: ['pp', () => 0], AllocateAndInitializeSid: refuse('puuuuuuuuup'), FreeSid: ['p', () => 0], GetLengthSid: ['p', (x, sid) => 8 + 4 * x.r8(sid + 1)], CopySid: refuse('upp'),
      RevertToSelf: NOERR(''), ImpersonateLoggedOnUser: refuse('p'), OpenThreadToken: refuse('puip', 1008), LookupAccountSidW: refuse('ppppppp', 1332), CreateProcessWithLogonW: refuse('pppupp' + 'upppp'),
    },
    'shell32.dll': { Shell_NotifyIconW: NOERR('up'), ShellExecuteExW: refuse('p') },
    'ole32.dll': { CoSetProxyBlanket: ['puupuupu', () => 0] },
    'shlwapi.dll': {
      PathFileExistsW: ['p', (x, w) => (attributes(x, w) !== 0xffffffff ? 1 : 0)],
      // The path without its "." and ".." (260 wide characters at most).
      PathCanonicalizeW: ['pp', (x, out, w) => {
        const [, root, rest] = /^([a-zA-Z]:\\|\\)?(.*)$/s.exec(wstr(x, w)), parts = [];
        for (const k of rest.split('\\')) if (k === '..') parts.pop(); else if (k !== '.') parts.push(k);
        putW(x, out, 260, ((root || '') + parts.join('\\')) || '\\'); return 1;
      }],
      PathIsDirectoryW: ['p', (x, w) => { const a = attributes(x, w); return a !== 0xffffffff && a & 0x10 ? 0x10 : 0; }],
      SHDeleteKeyA: ['pp', () => 2],
    },
    'oleaut32.dll': {
      SysAllocString: ['p', (x, s) => (s ? bstr(x, s, wstr(x, s).length) : 0), { ordinal: 2 }],
      // Arrays of COM's own kind: none is made.
      SafeArrayCreate: ['uup', () => 0, { ordinal: 15 }], SafeArrayDestroy: ['p', () => 0, { ordinal: 16 }], SafeArrayGetDim: ['p', () => 0, { ordinal: 17 }], SafeArrayGetUBound: ['pup', () => 0x80070057, { ordinal: 19 }],
      SafeArrayGetLBound: ['pup', () => 0x80070057, { ordinal: 20 }], SafeArrayPutElement: ['ppp', () => 0x80070057, { ordinal: 26 }], SafeArrayPtrOfIndex: ['ppp', () => 0x80070057, { ordinal: 148 }],
    },
    // No device to describe: the HID class has none (setupapi finds none either).
    'hid.dll': {
      HidD_GetHidGuid: ['p', (x, p) => { [0x4d1e55b2, 0x11cff16f, 0x1100cb88, 0x30000011].forEach((v, i) => x.w32(p + 4 * i, v)); return 0; }],
      HidP_MaxDataListLength: ['ip', () => 0], HidD_GetPreparsedData: ['pp', () => 0], HidD_FreePreparsedData: ['p', () => 1], HidD_GetProductString: ['ppu', () => 0], HidP_GetCaps: ['pp', () => 0xc0110001],
      HidP_GetData: ['ipppp' + 'u', () => 0xc0110001], HidP_GetValueCaps: ['ippp', () => 0xc0110001], HidP_GetButtonCaps: ['ippp', () => 0xc0110001],
    },
    // No network of its own: no name is found (DNS_ERROR_RCODE_NAME_ERROR), no address held, no proxy set.
    'dnsapi.dll': { DnsQuery_A: ['puuppp', () => 9003], DnsFree: ['pu', () => 0] },
    'iphlpapi.dll': { GetIpAddrTable: ['ppu', () => 232] },
    'winhttp.dll': { WinHttpGetIEProxyConfigForCurrentUser: refuse('p', 2) },
    // Winsock 2's overlapped calls: SOCKET_ERROR; TransmitFile: FALSE.
    'ws2_32.dll': { WSASend: ['ppupupp', () => -1], WSARecv: ['ppupppp', () => -1], WSAIoctl: ['pupupuppp', () => -1], WSASocketW: ['iiipuu', () => -1] },
    'mswsock.dll': { TransmitFile: ['ppuuppu', () => 0] },
    'psapi.dll': {
      EnumProcesses: ['pup', (x, buf, n, need) => { if (n >= 4) x.w32(buf, 0x100); x.w32(need, n >= 4 ? 4 : 0); return 1; }],
      EnumProcessModules: ['ppup', (x, h, buf, n, need) => { const m = modules(x); for (let i = 0; i < m.length && 4 * i + 4 <= n; i++) x.w32(buf + 4 * i, m[i].base); x.w32(need, 4 * m.length); return 1; }],
      GetModuleBaseNameW: ['pppu', (x, proc, h, buf, n) => path(x, h, buf, n, false)], GetModuleFileNameExW: ['pppu', (x, proc, h, buf, n) => path(x, h, buf, n, true)],
      // MODULEINFO: the base, the size, the entry point (not kept: the base).
      GetModuleInformation: ['pppu', (x, proc, h, info, n) => { const m = moduleOf(x, h); if (!m || n < 12) { setError(x, 6); return 0; } x.w32(info, m.base); x.w32(info + 4, m.size || 0x100000); x.w32(info + 8, m.base); return 1; }],
    },
  };
}
