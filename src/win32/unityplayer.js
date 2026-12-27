// unityplayer.js — what a Unity 2017.3 player and later (UnityPlayer.dll, mono-2.0-bdwgc.dll) imports that the tables
// had not: Windows 7's calls. Those that name a service this machine has none of refuse, as on a system without it.
import { wstr, putW } from './modern.js';
import { localeName } from './common.js';

export function unityPlayerApis({ st, kernel32, advapi32, setError }) {
  const A = (t, name) => t[name][1];
  const refuse = (sig, err = 120, ret = 0) => [sig, (x) => { setError(x, err); return ret; }];
  const E_NOTIMPL = 0x80004001 | 0;
  // DYNAMIC_TIME_ZONE_INFORMATION: a TIME_ZONE_INFORMATION (172 bytes), the zone's key, no daylight time. UTC, as
  // GetTimeZoneInformation says; .NET takes them from the API set's name.
  const zone = (x, p) => { x.write(p, new Uint8Array(432)); putW(x, p + 4, 32, 'UTC'); putW(x, p + 88, 32, 'UTC'); putW(x, p + 172, 128, 'UTC'); x.w16(p + 428, 1); return 0; };
  const zones = {
    GetDynamicTimeZoneInformation: ['p', zone], EnumDynamicTimeZoneInformation: ['up', (x, i, p) => (i ? 259 : zone(x, p))],   // ERROR_NO_MORE_ITEMS
    GetTimeZoneInformationForYear: ['upp', (x, year, from, p) => { x.write(p, new Uint8Array(172)); putW(x, p + 4, 32, 'UTC'); putW(x, p + 88, 32, 'UTC'); return 1; }],
    GetDynamicTimeZoneInformationEffectiveYears: ['ppp', () => 2],                                                          // ERROR_FILE_NOT_FOUND
  };
  return {
    'api-ms-win-core-timezone-l1-1-0.dll': zones,
    'kernel32.dll': {
      GetDynamicTimeZoneInformation: zones.GetDynamicTimeZoneInformation,
      FreeLibraryAndExitThread: ['pu', (x, h, code) => A(kernel32, 'ExitThread')(x, code)],
      // The time zone is UTC (SystemTimeToTzSpecificLocalTime).
      TzSpecificLocalTimeToSystemTime: ['ppp', (x, tz, local, utc) => { x.write(utc, x.bytes(local, 16)); return 1; }],
      // The processor's idle, kernel (idle in it) and user times, in 100 ns: all of it the program's.
      GetSystemTimes: ['ppp', (x, idle, kernel, user) => {
        const t = Math.floor(x.lx.mono() * 1e7);
        for (const [p, v] of [[idle, 0], [kernel, 0], [user, t]]) if (p) { x.w32(p, v >>> 0); x.w32(p + 4, Math.floor(v / 4294967296)); }
        return 1;
      }],
      // Every read and write is done when its call returns: none to cancel (ERROR_NOT_FOUND).
      CancelSynchronousIo: refuse('p', 1168), CancelIoEx: refuse('pp', 1168),
      GetProcessId: ['p', () => 0x100], IsWow64Process: ['pp', (x, h, p) => { x.w32(p, 0); return 1; }],
      OpenFileMappingW: ['uip', (x, acc, inherit, pName) => {
        const name = wstr(x, pName); for (const [k, m] of st.fileMaps || []) if (m.name === name) return k;
        setError(x, 2); return 0;
      }],
      // FileBasicInfo 0 (no times, FILE_ATTRIBUTE_ARCHIVE) and FileStandardInfo 1 (sizes, one link).
      GetFileInformationByHandleEx: ['pupu', (x, h, what, p, n) => {
        if (what > 1 || n < (what ? 24 : 40)) { setError(x, 87); return 0; }
        const size = A(kernel32, 'GetFileSize')(x, h, 0); if (size === 0xffffffff) return 0;
        x.write(p, new Uint8Array(what ? 24 : 40));
        if (what) { x.w32(p, (size + 4095 & ~4095) >>> 0); x.w32(p + 8, size); x.w32(p + 16, 1); } else x.w32(p + 32, 0x20);
        return 1;
      }],
      Thread32First: refuse('pp', 18), Thread32Next: refuse('pp', 18),          // ERROR_NO_MORE_FILES
      // The system's own pool of threads: none.
      RegisterWaitForSingleObject: refuse('ppppuu'), UnregisterWait: refuse('p'), UnregisterWaitEx: refuse('pp'),
      CreateTimerQueue: refuse(''), CreateTimerQueueTimer: refuse('ppppuuu'), ChangeTimerQueueTimer: refuse('ppuu'), DeleteTimerQueueTimer: refuse('ppp'),
      GetNumaHighestNodeNumber: ['p', (x, p) => { x.w32(p, 0); return 1; }],
      // SYSTEM_LOGICAL_PROCESSOR_INFORMATION: one core (RelationProcessorCore 0) of one processor.
      GetLogicalProcessorInformation: ['pp', (x, p, pn) => {
        const n = x.r32(pn); x.w32(pn, 24); if (n < 24) { setError(x, 122); return 0; }
        x.write(p, new Uint8Array(24)); x.w32(p, 1); return 1;
      }],
      // Its longer form: a core (RelationProcessorCore 0), its package (3) and the group of one processor (4), or all
      // (FFFFh). Relationship, Size, then PROCESSOR_RELATIONSHIP with a GROUP_AFFINITY, or GROUP_RELATIONSHIP.
      GetLogicalProcessorInformationEx: ['upp', (x, rel, p, pn) => {
        const kinds = [0, 3, 4].filter((k) => rel === 0xffff || k === rel), size = (k) => (k === 4 ? 76 : 44);
        if (!kinds.length) { setError(x, 87); return 0; }
        const need = kinds.reduce((n, k) => n + size(k), 0), n = x.r32(pn);
        x.w32(pn, need); if (n < need) { setError(x, 122); return 0; }
        x.write(p, new Uint8Array(need));
        for (const k of kinds) {
          x.w32(p, k); x.w32(p + 4, size(k));
          if (k === 4) { x.w16(p + 8, 1); x.w16(p + 10, 1); x.w16(p + 32, 0x101); x.w32(p + 72, 1); } else { x.w16(p + 30, 1); x.w32(p + 32, 1); }
          p += size(k);
        }
        return 1;
      }],
      CreateSemaphoreExW: ['piipuu', (x, sa, initial, max, name) => A(kernel32, 'CreateSemaphoreW')(x, sa, initial, max, name)],
      GetErrorMode: ['', () => 0],
      // The visitor's language by its name ("fr-FR"): how many characters, the 0 counted.
      GetUserDefaultLocaleName: ['pi', (x, p, n) => {
        const name = localeName(st.lang); if (n <= name.length) { setError(x, 122); return 0; }
        putW(x, p, n, name); return name.length + 1;
      }],
      ReadConsoleInputW: ['ppup', (x, h, buf, n, pr) => { if (pr) x.w32(pr, 0); return 1; }],
    },
    'user32.dll': {
      AllowSetForegroundWindow: ['u', () => 1], DragDetect: ['pii', () => 0],
      GetKeyboardLayoutNameW: ['p', (x, p) => { putW(x, p, 9, '00000409'); return 1; }],
    },
    'advapi32.dll': {
      GetSidSubAuthority: ['pu', (x, sid, n) => sid + 8 + 4 * n], CryptEncrypt: refuse('ppiuppu'),
      // Event tracing: a provider nobody listens to.
      EventRegister: ['pppp', (x, guid, cb, ctx, ph) => { x.w32(ph, 1); x.w32(ph + 4, 0); return 0; }], EventUnregister: ['uu', () => 0],
      EventWrite: ['uupup', () => 0], EventWriteTransfer: ['uupppup', () => 0], EventSetInformation: ['uuupu', () => 0], EventEnabled: ['uup', () => 0],
    },
    'bcrypt.dll': { BCryptGenRandom: ['ppuu', (x, h, p, n) => { A(advapi32, 'SystemFunction036')(x, p, n); return 0; }] },
    'ws2_32.dll': {
      // inet_pton(AF_INET, "a.b.c.d", in_addr): 1, or 0 for what is no address; AF_INET6 is not spoken here.
      inet_pton: ['ipp', (x, af, s, p) => {
        if (af !== 2) return -1;
        const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(x.str(s)), b = m && m.slice(1).map(Number);
        if (!b || b.some((v) => v > 255)) return 0;
        x.write(p, Uint8Array.from(b)); return 1;
      }],
      WSASendDisconnect: ['pp', () => -1],
    },
    'shell32.dll': { SHFileOperationW: ['p', () => 120] }, 'shlwapi.dll': { SHDeleteKeyW: ['pp', () => 2] },
    'ole32.dll': { PropVariantCopy: ['pp', (x, to, from) => { x.write(to, x.bytes(from, 16)); return 0; }] },
    'setupapi.dll': { SetupDiGetDeviceInterfaceDetailW: refuse('pppupp', 259) },
    'hid.dll': {
      HidP_SetUsageValue: ['iuuuuppu', () => 0xc0110001], HidP_SetUsages: ['iuuppppu', () => 0xc0110001],
      HidD_GetManufacturerString: ['ppu', () => 0], HidD_GetSerialNumberString: ['ppu', () => 0], HidD_GetAttributes: ['pp', () => 0],
    },
    'crypt32.dll': { CertOpenStore: refuse('pupup', 2), CertEnumCertificatesInStore: ['pp', () => 0],
      CertAddEncodedCertificateToStore: refuse('pupuup', 2), CertGetCertificateChain: refuse('ppppppuu', 2), CertFreeCertificateChain: ['p', () => 0], CertVerifyCertificateChainPolicy: refuse('pppp', 2) },
    'dwmapi.dll': { DwmGetWindowAttribute: ['pupu', () => E_NOTIMPL] },
    'mscoree.dll': { _CorDllMain: ['pup', () => 1] },                           // a managed DLL's entry: Mono's to run
  };
}
