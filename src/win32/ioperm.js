// ioperm.js — the "ioperm" kernel driver (Cygwin's ioperm.sys, which Chocolate Doom's Windows builds install
// to reach the AdLib's ports on Windows NT), made in JavaScript: its service, its device \\.\ioperm and the
// one request it answers, a range of I/O ports opened to the process. IN and OUT then reach MIRAGE's own
// devices -- the OPL at 388h (src/opl.js), the same chip DOS games play their music on -- through the
// I/O permission bitmap a Linux process's ioperm(2) opens (src/linux.js, lx.ioperm).
//
// The service manager answers the Unicode calls only, and only for this driver: the ANSI ones keep refusing
// (src/win32/classic.js: Quake III's setup asks and goes on without). Another service is not there
// (ERROR_SERVICE_DOES_NOT_EXIST) and cannot be made (ERROR_ACCESS_DENIED); the driver file named by
// CreateServiceW need not exist, as nothing of it is loaded.
import { wstr } from './modern.js';

const SCM = 0x7d0001, SVC = 0x7d0010, DEVICE = 0x7d0100;
// CTL_CODE(FILE_DEVICE_UNKNOWN, 0xA00, METHOD_BUFFERED, FILE_ANY_ACCESS), input { from, num, turn_on }.
const IOCTL_IOPERM = 0x222800;

/** The advapi32 calls and the device's: { advapi32, open(x, name) -> handle or null, ioctl(x, h, ...) -> result or null }. */
export function iopermApis({ setError }) {
  const svc = { made: false, running: false };
  const status = (x, p) => { if (p) { x.write(p, new Uint8Array(28)); x.w32(p, 1); x.w32(p + 4, svc.running ? 4 : 1); } };   // SERVICE_KERNEL_DRIVER, RUNNING or STOPPED
  const ours = (x, p) => p && wstr(x, p).toLowerCase() === 'ioperm';
  const fail = (x, e) => { setError(x, e); return 0; };
  const advapi32 = {
    OpenSCManagerW: ['ppu', () => SCM],
    OpenServiceW: ['ppu', (x, scm, name) => (ours(x, name) && svc.made ? SVC : fail(x, 1060))],
    // CreateServiceW(scm, name, display name, access, type, start, error control, binary path, group, tag, dependencies, user, password)
    CreateServiceW: ['pppuuuupppppp', (x, scm, name) => {
      if (!ours(x, name)) return fail(x, 5);
      if (svc.made) return fail(x, 1073);                               // ERROR_SERVICE_EXISTS
      svc.made = true; return SVC;
    }],
    StartServiceW: ['pup', (x, h) => {
      if (h !== SVC || !svc.made) return fail(x, 6);
      if (svc.running) return fail(x, 1056);                            // ERROR_SERVICE_ALREADY_RUNNING
      svc.running = true; return 1;
    }],
    ControlService: ['pup', (x, h, ctl, st) => {
      if (h !== SVC) return fail(x, 6);
      if (ctl === 1) svc.running = false;                                // SERVICE_CONTROL_STOP
      status(x, st); return 1;
    }],
    QueryServiceStatus: ['pp', (x, h, st) => { if (h !== SVC) return fail(x, 6); status(x, st); return 1; }],
    DeleteService: ['p', (x, h) => { if (h !== SVC) return fail(x, 6); svc.made = svc.running = false; return 1; }],
  };
  return {
    advapi32,
    /** CreateFile of \\.\ioperm while the driver runs: its device's handle. */
    open: (name) => (/^\\\\\.\\ioperm$/i.test(name) && svc.running ? DEVICE : null),
    /** DeviceIoControl on that device: IOCTL_IOPERM opens or closes the ports; anything else is refused. */
    ioctl(x, h, code, inp, inSize, out, outSize, pRet) {
      if (h !== DEVICE) return null;
      if (pRet) x.w32(pRet, 0);
      if (code !== IOCTL_IOPERM || inSize < 12) return fail(x, 1);      // ERROR_INVALID_FUNCTION
      // Opened eight ports at a time (whole bytes of the bitmap), not port by port: Chocolate Doom asks for
      // 388h-389h, then reads 38Ah to tell an OPL3 from an OPL2 -- which a Windows 9x, with no bitmap, lets it.
      const from = x.r32(inp), num = x.r32(inp + 4), on = x.r32(inp + 8), lo = from & ~7, hi = (from + num + 7) & ~7;
      return num && x.lx.ioperm(lo, hi - lo, on) === 0 ? 1 : fail(x, 87);
    },
  };
}
