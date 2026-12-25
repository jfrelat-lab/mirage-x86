// dinput.js — DirectInput (the interfaces of DirectX 3-7) for MIRAGE-WIN32: dinput.dll, its COM objects
// made here as dsound.js makes DirectSound's (a pointer to a vtable of stubs that trap into the functions
// below, `this` first).
//
// A machine with no game controller: DirectInput, asked for its joysticks (EnumDevices), lists none. DirectX 7's and 8's
// open the system keyboard and mouse (src/win32/didevice.js); the older ones' programs get them as window messages. Cave Story (2004) makes
// its DirectInput object at start-up and looks for a pad; without the object it does not start.
// Layouts: dinput.h (Wine's include/ as the oracle).

import { DEVICE, newDevice, deviceMethods } from './didevice.js';

const DI_OK = 0, E_NOINTERFACE = 0x80004002, DIERR_DEVICENOTREG = 0x80040154;

const VTABLES = {
  IDirectInputA: 'QueryInterface:2 AddRef:0 Release:0 CreateDevice:3 EnumDevices:4 GetDeviceStatus:1 RunControlPanel:2 Initialize:2',
  // DirectX 7's, from DirectInputCreateEx
  IDirectInput7A: 'QueryInterface:2 AddRef:0 Release:0 CreateDevice:3 EnumDevices:4 GetDeviceStatus:1 RunControlPanel:2 Initialize:2 FindDevice:3 CreateDeviceEx:4',
  // DirectX 8's and 9's (dinput8.dll)
  IDirectInput8A: 'QueryInterface:2 AddRef:0 Release:0 CreateDevice:3 EnumDevices:4 GetDeviceStatus:1 RunControlPanel:2 Initialize:2 FindDevice:3 EnumDevicesBySemantics:5 ConfigureDevices:4',
  IDirectInputDevice8A: DEVICE,
};
const METHODS = Object.fromEntries(Object.entries(VTABLES).map(([i, s]) => [i, s.trim().split(/\s+/).map((t) => t.split(':'))]));

export function dinputApis(st = {}) {
  const objs = new Map(), vtables = new Map();
  const make = (x, iface, props = {}) => {
    if (!vtables.has(iface)) {
      const mod = x.win.load(/8A$/.test(iface) ? 'dinput8.dll' : 'dinput.dll'), ms = METHODS[iface], v = x.win.heapAlloc(ms.length * 4);
      ms.forEach(([n], i) => x.w32(v + 4 * i, mod.exports.get(`${iface}::${n}`)));
      vtables.set(iface, v);
    }
    const p = x.win.heapAlloc(16);
    x.w32(p, vtables.get(iface));
    objs.set(p, { iface, ref: 1, ...props });
    return p;
  };
  const IMPL = {
    IDirectInputA: {
      QueryInterface: (x, self, riid, pp) => { if (pp) x.w32(pp, 0); return E_NOINTERFACE; },
      AddRef: (x, self) => ++objs.get(self >>> 0).ref,
      Release: (x, self) => { const ob = objs.get(self >>> 0); if (!ob) return 0; if (--ob.ref > 0) return ob.ref; objs.delete(self >>> 0); return 0; },
      // No device by any GUID (the system keyboard and mouse included: a program of its time reads them as messages).
      CreateDevice: (x, self, guid, pp) => { if (pp) x.w32(pp, 0); return DIERR_DEVICENOTREG; },
      EnumDevices: () => DI_OK,                                       // none attached: the callback is never called
      GetDeviceStatus: () => DIERR_DEVICENOTREG,                      // "not attached" for any device
      RunControlPanel: () => DI_OK, Initialize: () => DI_OK,
    },
  };
  // GUID_SysKeyboard, GUID_SysMouse and their emulated twins: 6F1D2B6x-D5A0-11CF-BFC7-444553540000.
  const KIND = { 0x6f1d2b61: 'keyboard', 0x6f1d2b82: 'keyboard', 0x6f1d2b60: 'mouse', 0x6f1d2b80: 'mouse' };
  const { drop, ...device } = deviceMethods(st, (p) => objs.get(p >>> 0));
  IMPL.IDirectInputDevice8A = { ...device, QueryInterface: IMPL.IDirectInputA.QueryInterface, AddRef: IMPL.IDirectInputA.AddRef,
    Release: (x, self) => { const d = objs.get(self >>> 0), n = IMPL.IDirectInputA.Release(x, self); if (d && !n) drop(d); return n; } };
  const CreateDevice = (x, self, guid, pp) => {
    const kind = KIND[x.r32(guid)];
    x.w32(pp, kind ? make(x, 'IDirectInputDevice8A', newDevice(kind)) : 0); return kind ? DI_OK : DIERR_DEVICENOTREG;
  };
  IMPL.IDirectInput8A = { ...IMPL.IDirectInputA, CreateDevice, FindDevice: () => DIERR_DEVICENOTREG, EnumDevicesBySemantics: () => DI_OK, ConfigureDevices: () => DI_OK };
  // DirectX 7's opens the keyboard and the mouse as DirectX 8's does; its device's methods are the first of 8's. Unity 3
  // reads both through it, and nothing without it.
  IMPL.IDirectInput7A = { ...IMPL.IDirectInputA, CreateDevice, FindDevice: () => DIERR_DEVICENOTREG, CreateDeviceEx: (x, self, guid, riid, pp) => CreateDevice(x, self, guid, pp) };
  const fns = {
    // DirectInputCreateEx(instance, version, riid, ppDI, outer)
    DirectInputCreateEx: ['puppp', (x, inst, ver, riid, pp) => { x.w32(pp, make(x, 'IDirectInput7A')); return DI_OK; }, { ordinal: 2 }],
    // DirectInputCreateA/W(instance, version, ppDI, outer): the first object.
    DirectInputCreateA: ['pupp', (x, inst, ver, pp) => { x.w32(pp, make(x, 'IDirectInputA')); return DI_OK; }, { ordinal: 1 }],
    DirectInputCreateW: ['pupp', (x, inst, ver, pp) => { x.w32(pp, make(x, 'IDirectInputA')); return DI_OK; }, { ordinal: 3 }],
  };
  // DirectInput8Create(instance, version, riid, ppDI, outer)
  const fns8 = { DirectInput8Create: ['puppp', (x, inst, ver, riid, pp) => { x.w32(pp, make(x, 'IDirectInput8A')); return DI_OK; }, { ordinal: 1 }] };
  let ord = 1000;
  for (const [iface, ms] of Object.entries(METHODS)) for (const [n, s] of ms) (/8A$/.test(iface) ? fns8 : fns)[`${iface}::${n}`] = ['p' + 'u'.repeat(+s), IMPL[iface][n], { ordinal: ord++ }];
  return [{ dll: 'dinput.dll', fns }, { dll: 'dinput8.dll', fns: fns8 }];
}
