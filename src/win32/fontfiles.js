// fontfiles.js — the machine's fonts as the files Windows keeps in C:\WINDOWS\Fonts (arial.ttf, arialbd.ttf...), for a
// program that reads them itself: Unity 4 lists that folder, opens what it finds with its own FreeType and looks for the
// family by the name written in the file. A free font standing in for a face (src/win32/fonts.js: Arimo for Arial)
// therefore carries that face's name there. Layout: the OpenType specification, "name" and the table directory.
import { parseTrueType } from './truetype.js';

// Windows' own file names, regular and bold; another face's is its name without spaces, and "bd".
const FILES = {
  'times new roman': ['times', 'timesbd'], 'courier new': ['cour', 'courbd'], verdana: ['verdana', 'verdanab'], georgia: ['georgia', 'georgiab'],
  'trebuchet ms': ['trebuc', 'trebucbd'], 'comic sans ms': ['comic', 'comicbd'], 'lucida console': ['lucon', 'lucon'], 'microsoft sans serif': ['micross', 'micross'],
};
/** "times new roman" as the file writes it: "Times New Roman"; two letters are initials ("Trebuchet MS"). */
const written = (key) => key.replace(/\S+/g, (w) => (w.length < 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));

/** The font file `bytes` with a "name" table of its own: `family`, regular or bold. */
export function renamedFont(bytes, family, bold) {
  const style = bold ? 'Bold' : 'Regular', full = bold ? `${family} Bold` : family;
  const names = [[1, family], [2, style], [3, full], [4, full], [6, family.replace(/\s+/g, '') + (bold ? '-Bold' : '')]];
  const text = names.map(([, s]) => s).join(''), table = new Uint8Array(6 + 12 * names.length + 2 * text.length), tv = new DataView(table.buffer);
  tv.setUint16(2, names.length); tv.setUint16(4, 6 + 12 * names.length);
  let at = 0;
  names.forEach(([id, s], i) => { [3, 1, 0x409, id, 2 * s.length, at].forEach((v, k) => tv.setUint16(6 + 12 * i + 2 * k, v)); at += 2 * s.length; });   // Windows, UTF-16, English (United States)
  for (let i = 0; i < text.length; i++) tv.setUint16(6 + 12 * names.length + 2 * i, text.charCodeAt(i));
  const start = (bytes.length + 3) & ~3, out = new Uint8Array(start + table.length); out.set(bytes); out.set(table, start);
  const dv = new DataView(out.buffer);
  for (let i = 0, n = dv.getUint16(4); i < n; i++) {
    const p = 12 + 16 * i; if (String.fromCharCode(...out.subarray(p, p + 4)) !== 'name') continue;
    let sum = 0; for (let k = 0; k < table.length; k++) sum = (sum + table[k] * 2 ** (24 - 8 * (k & 3))) % 0x100000000;
    dv.setUint32(p + 4, sum); dv.setUint32(p + 8, start); dv.setUint32(p + 12, table.length);
  }
  return out;
}

/** `fonts` ({ arial: bytes, "arial:bold": bytes }) as files of the disk: [path there, bytes]. */
export function fontFiles(fonts = {}) {
  return Object.entries(fonts).flatMap(([k, bytes]) => {
    const [key, bold] = k.split(':'), family = written(key), stem = key.replace(/\s+/g, ''), [r, b] = FILES[key] || [stem, `${stem}bd`];
    try { return [[`windows/fonts/${bold ? b : r}.ttf`, parseTrueType(bytes).family.toLowerCase() === key ? bytes : renamedFont(bytes, family, !!bold)]]; } catch { return []; }
  });
}
