// didevice.js — DirectInput 8's system keyboard and mouse (dinput8.dll, src/win32/dinput.js). A program that opens
// them reads the keys and the mouse there and not in window messages, and some leave when they do not open
// (.the .popular .demo). The page's events, the ones user32 turns into messages (src/win32/input.js), are told to
// `st.di` as they come: { key(down, scan, ext), move(dx, dy), button(b, down) }.
//
// The state is the standard one of c_dfDIKeyboard (256 bytes by DIK code) or c_dfDIMouse and c_dfDIMouse2 (three
// relative axes, then the buttons' bytes); a program's own data format is taken for the standard one of its size.
// Layouts and codes: dinput.h (Wine's include/ as the oracle).
const DI_OK = 0, DI_NOEFFECT = 1, E_NOTIMPL = 0x80004001, NOTACQUIRED = 0x8007000c, NOTBUFFERED = 0x80040207, INVALIDPARAM = 0x80070057;
const PRESSED = 0x80, ATTACHED = 1;

export const DEVICE = 'QueryInterface:2 AddRef:0 Release:0 GetCapabilities:1 EnumObjects:3 GetProperty:2 SetProperty:2 Acquire:0 Unacquire:0 ' +
  'GetDeviceState:2 GetDeviceData:4 SetDataFormat:1 SetEventNotification:1 SetCooperativeLevel:2 GetObjectInfo:3 GetDeviceInfo:1 RunControlPanel:2 ' +
  'Initialize:3 CreateEffect:4 EnumEffects:3 GetEffectInfo:2 GetForceFeedbackState:1 SendForceFeedbackCommand:1 EnumCreatedEffectObjects:3 Escape:1 ' +
  'Poll:0 SendDeviceData:4 EnumEffectsInFile:4 WriteEffectToFile:4 BuildActionMap:3 SetActionMap:3 GetImageInfo:1';

/** What a new device holds, `kind` 'keyboard' or 'mouse'. */
export const newDevice = (kind) => ({ kind, acquired: false, axes: [0, 0, 0], max: 0, events: [] });

/** The methods, over `o(self)` (newDevice's object), its devices fed from `st.di`. */
export function deviceMethods(st, o) {
  const open = new Set(), down = new Set(); let seq = 0, now = () => 0;
  // An event of the hardware: into every acquired device's buffer; full, the newest are lost, as Windows does.
  const put = (kind, ofs, data) => { seq++; for (const d of open) if (d.kind === kind && d.acquired && d.events.length < d.max) d.events.push([ofs, data >>> 0, Math.floor(now() * 1000) >>> 0, seq]); };
  st.di = {
    key(on, scan, ext) { const k = (scan & 0x7f) | (ext ? 0x80 : 0); if (on === down.has(k)) return; if (on) down.add(k); else down.delete(k); put('keyboard', k, on ? PRESSED : 0); },
    move(dx, dy) { for (const d of open) if (d.kind === 'mouse' && d.acquired) { d.axes[0] += dx; d.axes[1] += dy; } if (dx) put('mouse', 0, dx); if (dy) put('mouse', 4, dy); },
    button(b, on) { put('mouse', 12 + b, on ? PRESSED : 0); },
    /** A mouse held for itself alone: the page locks the pointer. */
    exclusive: () => [...open].some((d) => d.kind === 'mouse' && d.acquired && d.exclusive),
  };
  const no = () => E_NOTIMPL;
  return {
    GetCapabilities: (x, self, p) => { const m = o(self).kind === 'mouse'; [ATTACHED, m ? 0x112 : 0x413, m ? 3 : 0, m ? 3 : 101, 0].forEach((v, i) => x.w32(p + 4 + 4 * i, v)); return DI_OK; },
    EnumObjects: () => DI_OK,
    GetProperty: (x, self, id, p) => { if (id !== 1) return E_NOTIMPL; x.w32(p + 16, o(self).max); return DI_OK; },
    // DIPROP_BUFFERSIZE (1): how many events GetDeviceData may keep; DIPROP_AXISMODE (2): relative, the only one here.
    SetProperty: (x, self, id, p) => { const v = x.r32(p + 16); if (id === 1) { o(self).max = Math.min(v, 1024); return DI_OK; } return id === 2 && v !== 1 ? E_NOTIMPL : DI_OK; },
    Acquire: (x, self) => { const d = o(self); if (d.acquired) return DI_NOEFFECT; now = () => x.lx.mono(); d.acquired = true; d.axes = [0, 0, 0]; open.add(d); return DI_OK; },
    Unacquire: (x, self) => { const d = o(self); if (!d.acquired) return DI_NOEFFECT; d.acquired = false; open.delete(d); return DI_OK; },
    GetDeviceState: (x, self, size, p) => {
      const d = o(self); if (!d.acquired) return NOTACQUIRED;
      const b = new Uint8Array(size);
      if (d.kind === 'keyboard') for (const k of down) { if (k < size) b[k] = PRESSED; }
      else {
        if (size < 16) return INVALIDPARAM;
        const v = new DataView(b.buffer); d.axes.forEach((a, i) => v.setInt32(4 * i, a, true)); d.axes = [0, 0, 0];
        [1, 2, 0x10].forEach((bit, i) => { if ((st.buttons | 0) & bit) b[12 + i] = PRESSED; });
      }
      x.write(p, b); return DI_OK;
    },
    // GetDeviceData(size of an entry, entries or NULL, count in and out, DIGDD_PEEK): the buffered events, oldest first.
    GetDeviceData: (x, self, cb, p, pn, flags) => {
      const d = o(self); if (!d.acquired) return NOTACQUIRED; if (!d.max) return NOTBUFFERED;
      const n = Math.min(x.r32(pn), d.events.length);
      if (p) for (let i = 0; i < n; i++) { x.write(p + cb * i, new Uint8Array(cb)); d.events[i].forEach((v, k) => x.w32(p + cb * i + 4 * k, v)); }
      if (!(flags & 1)) d.events.splice(0, n);
      x.w32(pn, n); return DI_OK;
    },
    SetDataFormat: () => DI_OK,
    SetEventNotification: (x, self, h) => (h ? E_NOTIMPL : DI_OK),    // no event set here: a program told so asks for the state
    SetCooperativeLevel: (x, self, hwnd, flags) => { o(self).exclusive = !!(flags & 1); return DI_OK; },
    GetObjectInfo: no, GetDeviceInfo: no, RunControlPanel: () => DI_OK, Initialize: () => DI_OK, CreateEffect: no, EnumEffects: () => DI_OK, GetEffectInfo: no,
    GetForceFeedbackState: no, SendForceFeedbackCommand: no, EnumCreatedEffectObjects: () => DI_OK, Escape: no, Poll: (x, self) => (o(self).acquired ? DI_NOEFFECT : NOTACQUIRED),
    SendDeviceData: no, EnumEffectsInFile: no, WriteEffectToFile: no, BuildActionMap: no, SetActionMap: no, GetImageInfo: no,
    /** The device gone (its last Release). */
    drop: (d) => open.delete(d),
  };
}
