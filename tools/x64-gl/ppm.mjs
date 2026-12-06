// ppm.mjs — the frames of tools/x64-gl as binary PPM files (P6): read, and compared within a tolerance.
import { readFileSync } from 'fs';

/** { w, h, px (RGB, top row first) } of the P6 file at `path`. */
export function readPPM(path) {
  const b = readFileSync(path), f = [];
  let i = 0;
  while (f.length < 4) { let s = ''; while (b[i] > 32) s += String.fromCharCode(b[i++]); i++; if (s) f.push(s); }
  if (f[0] !== 'P6') throw new Error(`${path}: not a P6 PPM`);
  return { w: +f[1], h: +f[2], px: b.subarray(i, i + 3 * f[1] * f[2]) };
}

/** RGB from RGBA, both top row first (PRISM gl.js readPixels: the framebuffer as shown). */
export function rgbOf(rgba, w, h) {
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y * w + x) * 4, d = (y * w + x) * 3; rgb[d] = rgba[s]; rgb[d + 1] = rgba[s + 1]; rgb[d + 2] = rgba[s + 2]; }
  return rgb;
}

/** How two RGB pictures of `w` x `h` differ: { over (pixels off by more than `tol` in a channel), max, share }. */
export function compareRGB(a, b, w, h, tol = 2) {
  let over = 0, max = 0;
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[3 * i + c] - b[3 * i + c]));
    if (d > tol) over++;
    if (d > max) max = d;
  }
  return { over, max, share: over / (w * h) };
}
