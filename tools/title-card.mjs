// title-card.mjs — the thumbnail of a program whose licence forbids showing its screens (Quake's
// shareware, Quake II's demo): its title, who made it and why there is no picture, in the VGA ROM's
// 8x16 font, on the site's dark background between two rainbow rules. 320x200, as the other thumbnails.
//
//   node tools/title-card.mjs <out.png> <title> <subtitle> [notice]
//   e.g. node tools/title-card.mjs oasis/thumbs/linux-quake-1997.png "Quake" "id Software, 1996 - squake 1.1 for Linux, 1997"
//
// The subtitle and the notice are wrapped at 38 columns and centred; the title is drawn at twice the size.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { writePNG } from './frame.mjs';

const W = 320, H = 200, COLS = 38;
const BG = 0x0b0d11, TITLE = 0xedf1f6, TEXT = 0x7a8594;
const RAINBOW = [0xff6b6b, 0xffa160, 0xffca61, 0xdee177, 0x7ee2a9, 0x70c0ea, 0x84a0ff, 0xaa8cff, 0xd38cff];   // a stop every 40 pixels
export const NOTICE = 'Its shareware licence forbids showing its screens.';

const FONT = readFileSync(fileURLToPath(new URL('../assets/vga-rom-8x16.bin', import.meta.url)));

/** Words into lines of at most `cols` characters. */
export function wrap(text, cols = COLS) {
  const lines = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > cols) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}

/** The card's pixels, RGB. */
export function titleCard(title, subtitle, notice = NOTICE) {
  const rgb = Buffer.alloc(W * H * 3);
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 3; rgb[o] = c >> 16; rgb[o + 1] = (c >> 8) & 255; rgb[o + 2] = c & 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(x, y, BG);
  for (let x = 0; x < W; x++) {
    const i = Math.min(7, (x / 40) | 0), f = (x - 40 * i) / 40, a = RAINBOW[i], b = RAINBOW[i + 1];
    const c = [16, 8, 0].reduce((v, s) => v | Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * f) << s, 0);
    for (const y of [0, 1, H - 2, H - 1]) put(x, y, c);
  }
  const text = (s, y, scale, c) => {
    const x0 = ((W - s.length * 8 * scale) / 2) | 0;
    [...s].forEach((ch, k) => {
      const g = ch.charCodeAt(0) & 255;
      for (let r = 0; r < 16; r++) for (let b = 0; b < 8; b++) if (FONT[g * 16 + r] & (0x80 >> b))
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) put(x0 + (k * 8 + b) * scale + dx, y + r * scale + dy, c);
    });
  };
  text(title, 51, 2, TITLE);
  wrap(subtitle).forEach((l, i) => text(l, 93 + 16 * i, 1, TEXT));
  wrap(notice).forEach((l, i) => text(l, 158 + 16 * i, 1, TEXT));
  return rgb;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [out, title, subtitle, notice] = process.argv.slice(2);
  if (!out || !title || !subtitle) { console.error('usage: node tools/title-card.mjs <out.png> <title> <subtitle> [notice]'); process.exit(2); }
  writePNG(out, titleCard(title, subtitle, notice || NOTICE), W, H, 1);
  console.log(out);
}
